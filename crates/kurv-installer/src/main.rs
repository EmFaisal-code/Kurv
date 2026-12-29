#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

use std::env;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::thread;
use std::time::Duration;

#[cfg(windows)]
use std::os::windows::fs::MetadataExt;
#[cfg(windows)]
use std::os::windows::process::CommandExt;

const PAYLOAD: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/payload.bin"));
const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
const EXT_FOLDER_NAME: &str = "com.kurv.panel";
const LEGACY_FOLDER_NAME: &str = "com.graphframe.panel";

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
#[cfg(windows)]
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;

struct CliOpts {
    is_update: bool,
    silent: bool,
    uninstall: bool,
    skip_registry: bool,
    install_dir: Option<PathBuf>,
}

impl CliOpts {
    fn parse() -> Self {
        let args: Vec<String> = env::args().skip(1).collect();
        let mut opts = Self {
            is_update: false,
            silent: false,
            uninstall: false,
            skip_registry: false,
            install_dir: None,
        };
        let mut i = 0;
        while i < args.len() {
            match args[i].as_str() {
                "--update" => opts.is_update = true,
                "--silent" | "/S" | "-s" => opts.silent = true,
                "--uninstall" => opts.uninstall = true,
                "--skip-registry" => opts.skip_registry = true,
                "--install-dir" if i + 1 < args.len() => {
                    opts.install_dir = Some(PathBuf::from(&args[i + 1]));
                    i += 1;
                }
                _ => {}
            }
            i += 1;
        }
        opts
    }
}

struct PackedFile<'a> {
    rel_path: &'a str,
    data: &'a [u8],
}

fn unpack_payload(blob: &[u8]) -> Result<Vec<PackedFile<'_>>, String> {
    if blob.len() < 12 || &blob[0..8] != b"KURVPK01" {
        return Err("Payload installer rusak atau format tidak valid.".to_string());
    }
    let count = u32::from_le_bytes(blob[8..12].try_into().unwrap()) as usize;
    let mut pos = 12usize;
    let mut out = Vec::with_capacity(count);
    for _ in 0..count {
        if pos + 2 > blob.len() {
            return Err("Payload terpotong (path length).".to_string());
        }
        let plen = u16::from_le_bytes(blob[pos..pos + 2].try_into().unwrap()) as usize;
        pos += 2;
        if pos + plen + 4 > blob.len() {
            return Err("Payload terpotong (path/data header).".to_string());
        }
        let rel_path = std::str::from_utf8(&blob[pos..pos + plen])
            .map_err(|_| "Nama file payload bukan UTF-8 valid.".to_string())?;
        validate_rel_path(rel_path)?;
        pos += plen;
        let dlen = u32::from_le_bytes(blob[pos..pos + 4].try_into().unwrap()) as usize;
        pos += 4;
        if pos + dlen > blob.len() {
            return Err(format!("Data terpotong untuk {rel_path}."));
        }
        let data = &blob[pos..pos + dlen];
        pos += dlen;
        out.push(PackedFile { rel_path, data });
    }
    Ok(out)
}

fn validate_rel_path(rel: &str) -> Result<(), String> {
    if rel.is_empty() || rel.starts_with('/') || rel.starts_with('\\') {
        return Err(format!("Path tidak valid: {rel}"));
    }
    for comp in Path::new(rel).components() {
        match comp {
            Component::Normal(_) => {}
            _ => return Err(format!("Path tidak aman di payload: {rel}")),
        }
    }
    Ok(())
}

fn extract_manifest_version(xml: &str) -> Option<String> {
    let needle = "ExtensionBundleVersion=\"";
    let start = xml.find(needle)? + needle.len();
    let rest = &xml[start..];
    let end = rest.find('"')?;
    let ver = rest[..end].trim();
    if ver.is_empty() {
        None
    } else {
        Some(ver.to_string())
    }
}

fn read_installed_version(ext_dir: &Path) -> Option<String> {
    let xml = fs::read_to_string(ext_dir.join("CSXS").join("manifest.xml")).ok()?;
    extract_manifest_version(&xml)
}

fn is_reparse_point(path: &Path) -> bool {
    #[cfg(windows)]
    {
        fs::symlink_metadata(path)
            .map(|m| (m.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0)
            .unwrap_or(false)
    }
    #[cfg(not(windows))]
    {
        fs::symlink_metadata(path)
            .map(|m| m.file_type().is_symlink())
            .unwrap_or(false)
    }
}

fn remove_dir_or_junction(path: &Path) -> Result<(), String> {
    if !path.exists() && fs::symlink_metadata(path).is_err() {
        return Ok(());
    }
    if is_reparse_point(path) {
        fs::remove_dir(path)
            .or_else(|_| fs::remove_file(path))
            .map_err(|e| format!("Gagal melepas junction {}: {e}", path.display()))?;
    } else if path.is_dir() {
        fs::remove_dir_all(path)
            .map_err(|e| format!("Gagal menghapus folder lama {}: {e}", path.display()))?;
    } else {
        fs::remove_file(path)
            .map_err(|e| format!("Gagal menghapus file {}: {e}", path.display()))?;
    }
    Ok(())
}

fn stop_running_kurv_server() {
    #[cfg(windows)]
    {
        let _ = Command::new("taskkill")
            .args(["/F", "/IM", "kurv-server.exe"])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
        thread::sleep(Duration::from_millis(250));
    }
}

fn is_after_effects_running() -> bool {
    #[cfg(windows)]
    {
        if let Ok(out) = Command::new("tasklist")
            .args(["/FI", "IMAGENAME eq AfterFX.exe", "/NH"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        {
            let text = String::from_utf8_lossy(&out.stdout).to_ascii_lowercase();
            return text.contains("afterfx.exe");
        }
    }
    false
}

fn default_cep_extensions_dir() -> Result<PathBuf, String> {
    let appdata = env::var("APPDATA")
        .map_err(|_| "Environment variable APPDATA tidak ditemukan.".to_string())?;
    Ok(PathBuf::from(appdata)
        .join("Adobe")
        .join("CEP")
        .join("extensions"))
}

fn write_payload_to(target_dir: &Path, files: &[PackedFile<'_>]) -> Result<(), String> {
    if is_reparse_point(target_dir) {
        remove_dir_or_junction(target_dir)?;
    }
    fs::create_dir_all(target_dir)
        .map_err(|e| format!("Gagal membuat folder {}: {e}", target_dir.display()))?;

    // Clean stale .old binaries if present
    let _ = fs::remove_file(target_dir.join("bin").join("kurv-server.exe.old"));
    let _ = fs::remove_file(target_dir.join("bin").join("graphframe-server.exe.old"));
    let _ = fs::remove_file(target_dir.join(".debug"));

    for pf in files {
        let dst = target_dir.join(pf.rel_path.replace('/', std::path::MAIN_SEPARATOR_STR));
        if let Some(parent) = dst.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Gagal membuat subfolder {}: {e}", parent.display()))?;
        }
        if let Err(err) = fs::write(&dst, pf.data) {
            // Handle locked executable on live update by renaming old binary first
            let backup = dst.with_extension("exe.old");
            let _ = fs::remove_file(&backup);
            if fs::rename(&dst, &backup).is_ok() {
                fs::write(&dst, pf.data).map_err(|e2| {
                    format!("Gagal menulis {} setelah rename: {e2}", dst.display())
                })?;
            } else {
                return Err(format!(
                    "Gagal menulis {} ({err}). Tutup After Effects dulu lalu coba lagi.",
                    dst.display()
                ));
            }
        }
    }
    Ok(())
}

#[cfg(windows)]
mod win32 {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr;

    type HKEY = isize;
    type DWORD = u32;
    type LONG = i32;

    const HKEY_CURRENT_USER: HKEY = 0x8000_0001u32 as isize;
    const KEY_WRITE: DWORD = 0x20006;
    const REG_SZ: DWORD = 1;
    const ERROR_SUCCESS: LONG = 0;

    pub const MB_OK: u32 = 0x0000_0000;
    pub const MB_ICONINFORMATION: u32 = 0x0000_0040;
    pub const MB_ICONERROR: u32 = 0x0000_0010;

    #[link(name = "advapi32")]
    extern "system" {
        fn RegCreateKeyExW(
            hKey: HKEY,
            lpSubKey: *const u16,
            Reserved: DWORD,
            lpClass: *const u16,
            dwOptions: DWORD,
            samDesired: DWORD,
            lpSecurityAttributes: *const core::ffi::c_void,
            phkResult: *mut HKEY,
            lpdwDisposition: *mut DWORD,
        ) -> LONG;

        fn RegSetValueExW(
            hKey: HKEY,
            lpValueName: *const u16,
            Reserved: DWORD,
            dwType: DWORD,
            lpData: *const u8,
            cbData: DWORD,
        ) -> LONG;

        fn RegCloseKey(hKey: HKEY) -> LONG;
    }

    #[link(name = "user32")]
    extern "system" {
        fn MessageBoxW(
            hWnd: isize,
            lpText: *const u16,
            lpCaption: *const u16,
            uType: u32,
        ) -> i32;
    }

    fn to_wide(s: &str) -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(Some(0)).collect()
    }

    pub fn enable_player_debug_mode() -> Result<(), String> {
        let versions = ["CSXS.9", "CSXS.10", "CSXS.11", "CSXS.12", "CSXS.13"];
        let val_name = to_wide("PlayerDebugMode");
        let val_data = to_wide("1");
        let val_bytes = (val_data.len() * 2) as DWORD;

        for ver in &versions {
            let subkey = to_wide(&format!("Software\\Adobe\\{ver}"));
            let mut hkey: HKEY = 0;
            let rc = unsafe {
                RegCreateKeyExW(
                    HKEY_CURRENT_USER,
                    subkey.as_ptr(),
                    0,
                    ptr::null(),
                    0,
                    KEY_WRITE,
                    ptr::null(),
                    &mut hkey,
                    ptr::null_mut(),
                )
            };
            if rc != ERROR_SUCCESS {
                return Err(format!("Gagal membuka registry HKCU\\Software\\Adobe\\{ver} (code {rc})"));
            }
            let rc2 = unsafe {
                RegSetValueExW(
                    hkey,
                    val_name.as_ptr(),
                    0,
                    REG_SZ,
                    val_data.as_ptr() as *const u8,
                    val_bytes,
                )
            };
            unsafe {
                RegCloseKey(hkey);
            }
            if rc2 != ERROR_SUCCESS {
                return Err(format!(
                    "Gagal menulis PlayerDebugMode pada {ver} (code {rc2})"
                ));
            }
        }
        Ok(())
    }

    pub fn show_message(title: &str, body: &str, flags: u32) {
        let w_title = to_wide(title);
        let w_body = to_wide(body);
        unsafe {
            MessageBoxW(0, w_body.as_ptr(), w_title.as_ptr(), flags);
        }
    }
}

fn run(opts: &CliOpts) -> Result<String, String> {
    if opts.is_update {
        thread::sleep(Duration::from_millis(350));
    }

    let (ext_root, target_dir) = if let Some(custom) = &opts.install_dir {
        (custom.parent().map(Path::to_path_buf), custom.clone())
    } else {
        let root = default_cep_extensions_dir()?;
        let dst = root.join(EXT_FOLDER_NAME);
        (Some(root), dst)
    };

    if opts.uninstall {
        stop_running_kurv_server();
        remove_dir_or_junction(&target_dir)?;
        return Ok(format!(
            "Kurv berhasil dihapus dari:\n{}\n\nPreset & pengaturan kamu tetap tersimpan di %APPDATA%\\Kurv.",
            target_dir.display()
        ));
    }

    let files = unpack_payload(PAYLOAD)?;
    let prev_ver = read_installed_version(&target_dir);

    stop_running_kurv_server();

    if let Some(root) = &ext_root {
        let legacy = root.join(LEGACY_FOLDER_NAME);
        if legacy.exists() || is_reparse_point(&legacy) {
            let _ = remove_dir_or_junction(&legacy);
        }
    }

    write_payload_to(&target_dir, &files)?;

    if !opts.skip_registry {
        #[cfg(windows)]
        win32::enable_player_debug_mode()?;
    }

    let ae_running = is_after_effects_running();
    let header = match prev_ver {
        Some(old) if old == APP_VERSION => format!("Kurv v{APP_VERSION} berhasil diperbarui (reinstall)."),
        Some(old) => format!("Kurv berhasil diupdate: v{old} -> v{APP_VERSION}!"),
        None => format!("Kurv v{APP_VERSION} berhasil diinstall!"),
    };
    let next_step = if ae_running {
        "After Effects sedang berjalan — silakan RESTART After Effects, lalu buka:\nWindow -> Extensions -> Kurv"
    } else {
        "Buka After Effects, lalu pilih:\nWindow -> Extensions -> Kurv"
    };

    Ok(format!(
        "{header}\n\n{next_step}\n\nLokasi: {}\nPreset & pengaturan tetap aman di %APPDATA%\\Kurv.",
        target_dir.display()
    ))
}

fn main() {
    let opts = CliOpts::parse();
    match run(&opts) {
        Ok(msg) => {
            if !opts.silent {
                #[cfg(windows)]
                win32::show_message(
                    &format!("Kurv Installer v{APP_VERSION}"),
                    &msg,
                    win32::MB_OK | win32::MB_ICONINFORMATION,
                );
            }
        }
        Err(err) => {
            if !opts.silent {
                #[cfg(windows)]
                win32::show_message(
                    &format!("Kurv Installer v{APP_VERSION} - Gagal"),
                    &err,
                    win32::MB_OK | win32::MB_ICONERROR,
                );
            }
            eprintln!("Kurv-Setup error: {err}");
            std::process::exit(1);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn payload_unpacks_and_contains_required_files() {
        let files = unpack_payload(PAYLOAD).expect("payload should unpack cleanly");
        assert!(files.iter().any(|f| f.rel_path == "CSXS/manifest.xml"));
        assert!(files.iter().any(|f| f.rel_path == "bin/kurv-server.exe"));
        assert!(files.iter().any(|f| f.rel_path == "host/index.jsx"));
        assert!(files.iter().any(|f| f.rel_path == "release.json"));
        assert!(files.iter().any(|f| f.rel_path == "LICENSE"));
        assert!(!files.iter().any(|f| f.rel_path.contains(".debug")));
        assert!(!files.iter().any(|f| f.rel_path.ends_with(".old")));
    }

    #[test]
    fn extracts_manifest_bundle_version() {
        let xml = r#"<ExtensionManifest ExtensionBundleId="com.kurv.panel" ExtensionBundleVersion="1.0.0">"#;
        assert_eq!(extract_manifest_version(xml).as_deref(), Some("1.0.0"));
    }

    #[test]
    fn rejects_path_traversal() {
        assert!(validate_rel_path("../evil.exe").is_err());
        assert!(validate_rel_path("/abs/file").is_err());
        assert!(validate_rel_path("bin/kurv-server.exe").is_ok());
    }
}

use std::env;
use std::fs::{self, File};
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};

const REQUIRED_FILES: &[&str] = &[
    "CSXS/manifest.xml",
    "host/index.jsx",
    "bin/kurv-server.exe",
    "index.html",
    "app.js",
    "motion-lab.js",
    "rel-presets.js",
    "styles.css",
    "csinterface-lite.js",
    "release.json",
    "LICENSE",
];

fn main() {
    println!("cargo:rerun-if-env-changed=KURV_PAYLOAD_DIR");

    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    let payload_dir = env::var("KURV_PAYLOAD_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| manifest_dir.join("..").join("..").join("cep"));

    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR"));
    let out_path = out_dir.join("payload.bin");

    let mut files: Vec<(String, Vec<u8>)> = Vec::new();
    for rel in REQUIRED_FILES {
        let src = payload_dir.join(rel);
        println!("cargo:rerun-if-changed={}", src.display());
        if !src.exists() {
            panic!(
                "Missing required extension payload file: {} (run ui build & kurv-server release build first)",
                src.display()
            );
        }
        let data = fs::read(&src).unwrap_or_else(|e| panic!("Failed reading {}: {e}", src.display()));
        files.push((rel.to_string(), data));
    }

    // Also include optional assets folder if present in future releases
    let assets_dir = payload_dir.join("assets");
    if assets_dir.is_dir() {
        collect_dir(&assets_dir, &payload_dir, &mut files);
    }

    let mut w = BufWriter::new(File::create(&out_path).expect("create payload.bin"));
    w.write_all(b"KURVPK01").expect("write magic");
    w.write_all(&(files.len() as u32).to_le_bytes())
        .expect("write file count");
    for (rel, data) in &files {
        let path_bytes = rel.as_bytes();
        assert!(path_bytes.len() <= u16::MAX as usize);
        w.write_all(&(path_bytes.len() as u16).to_le_bytes())
            .expect("write path len");
        w.write_all(path_bytes).expect("write path");
        w.write_all(&(data.len() as u32).to_le_bytes())
            .expect("write data len");
        w.write_all(data).expect("write data");
    }
    w.flush().expect("flush payload.bin");
}

fn collect_dir(dir: &Path, root: &Path, out: &mut Vec<(String, Vec<u8>)>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut paths: Vec<PathBuf> = entries.flatten().map(|e| e.path()).collect();
    paths.sort();
    for path in paths {
        if path.is_dir() {
            collect_dir(&path, root, out);
        } else if path.is_file() {
            let name = path.file_name().and_then(|s| s.to_str()).unwrap_or("");
            if name.ends_with(".old") || name.ends_with(".pdb") || name == ".debug" || name == "Thumbs.db" {
                continue;
            }
            println!("cargo:rerun-if-changed={}", path.display());
            if let Ok(rel) = path.strip_prefix(root) {
                let norm = rel.to_string_lossy().replace('\\', "/");
                if let Ok(data) = fs::read(&path) {
                    out.push((norm, data));
                }
            }
        }
    }
}

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::ae_ease::EaseDirection;

/// Policy when applying a curve to a property that already has an AE expression.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ExistingExprPolicy {
    Overwrite,
    Prompt,
    Append,
    Skip,
}

/// Policy when a curve has overshoot outside `[0, 1]` on properties that clamp `KeyframeEase`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OvershootPolicy {
    Clip,
    Expression,
    Skip,
}

/// Atmospheric Glazzed theme preset for the panel backdrop.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BackdropTheme {
    Glazzed,
    Midnight,
    Slate,
}

/// Wide preset panel layout mode.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PresetDockMode {
    Auto,
    Split,
    Hover,
    RightClick,
}

impl Default for PresetDockMode {
    fn default() -> Self {
        Self::Auto
    }
}

/// Left navigation rail layout mode (`fixed` stays pinned, `hover` reveals as a drawer).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum SidebarMode {
    #[default]
    Fixed,
    Hover,
}

/// Property group scopes included when `apply_layer_all_keys` falls back to layer selection.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct LayerFallbackScopes {
    pub transform: bool,
    pub effects: bool,
    pub time_remap: bool,
    pub masks: bool,
    pub text: bool,
    pub shapes: bool,
    pub other: bool,
}

impl Default for LayerFallbackScopes {
    fn default() -> Self {
        Self {
            transform: true,
            effects: true,
            time_remap: true,
            masks: true,
            text: true,
            shapes: true,
            other: true,
        }
    }
}

/// User configuration persisted for the Graphframe panel (`Config` page).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AppSettings {
    pub auto_apply_on_release: bool,
    #[serde(default)]
    pub auto_apply_preset: bool,
    #[serde(default)]
    pub apply_layer_all_keys: bool,
    #[serde(default)]
    pub layer_fallback_scopes: LayerFallbackScopes,
    pub live_playhead_sync: bool,
    pub existing_expr: ExistingExprPolicy,
    pub invalid_overshoot: OvershootPolicy,
    pub backdrop_theme: BackdropTheme,
    pub glass_blur_opacity: u8,
    pub default_direction: EaseDirection,
    #[serde(default)]
    pub preset_dock_mode: PresetDockMode,
    #[serde(default)]
    pub sidebar_mode: SidebarMode,
    #[serde(default)]
    pub low_resource_mode: bool,
    #[serde(default)]
    pub settings_version: u8,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            auto_apply_on_release: false,
            auto_apply_preset: false,
            apply_layer_all_keys: false,
            layer_fallback_scopes: LayerFallbackScopes::default(),
            live_playhead_sync: true,
            existing_expr: ExistingExprPolicy::Overwrite,
            invalid_overshoot: OvershootPolicy::Skip,
            backdrop_theme: BackdropTheme::Glazzed,
            glass_blur_opacity: 65,
            default_direction: EaseDirection::Both,
            preset_dock_mode: PresetDockMode::Auto,
            sidebar_mode: SidebarMode::Fixed,
            low_resource_mode: false,
            settings_version: 2,
        }
    }
}

impl AppSettings {
    /// Loads settings from disk or returns defaults if missing or invalid.
    pub fn load_or_default(path: &Path) -> Self {
        match fs::read_to_string(path) {
            Ok(raw) => {
                let mut s = serde_json::from_str::<Self>(&raw)
                    .unwrap_or_default()
                    .sanitized();
                if s.settings_version < 2 {
                    if s.invalid_overshoot == OvershootPolicy::Clip {
                        s.invalid_overshoot = OvershootPolicy::Skip;
                    }
                    s.settings_version = 2;
                    let _ = s.save(path);
                }
                s
            }
            Err(_) => Self::default(),
        }
    }

    /// Clamps numeric fields within safe UI bounds.
    pub fn sanitized(mut self) -> Self {
        self.glass_blur_opacity = self.glass_blur_opacity.clamp(0, 100);
        self
    }

    /// Atomically saves settings JSON to disk.
    pub fn save(&self, path: &Path) -> std::io::Result<()> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let body = serde_json::to_string_pretty(&self.clone().sanitized())
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
        let tmp_path: PathBuf = path.with_extension("json.tmp");
        fs::write(&tmp_path, body)?;
        fs::rename(tmp_path, path)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_sanitize_bounds() {
        let mut s = AppSettings::default();
        s.glass_blur_opacity = 0;
        assert_eq!(s.clone().sanitized().glass_blur_opacity, 0);
        s.glass_blur_opacity = 120;
        assert_eq!(s.sanitized().glass_blur_opacity, 100);
    }

    #[test]
    fn preset_dock_mode_rightclick_serde_roundtrip() {
        let encoded = serde_json::to_string(&PresetDockMode::RightClick).unwrap();
        assert_eq!(encoded, "\"rightclick\"");
        let decoded: PresetDockMode = serde_json::from_str(&encoded).unwrap();
        assert_eq!(decoded, PresetDockMode::RightClick);
    }

    #[test]
    fn low_resource_mode_defaults_false_and_roundtrips() {
        let mut s = AppSettings::default();
        assert!(!s.low_resource_mode);
        s.low_resource_mode = true;
        let encoded = serde_json::to_string(&s).unwrap();
        let decoded: AppSettings = serde_json::from_str(&encoded).unwrap();
        assert!(decoded.low_resource_mode);
    }
}

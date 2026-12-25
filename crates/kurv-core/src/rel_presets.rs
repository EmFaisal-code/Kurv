use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

/// Reference point treated as the target layer's resting/original value (`1.0x` / `0`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum RelBaseRef {
    Start,
    #[default]
    End,
    Neutral,
}

/// How a relative transform preset is applied in After Effects.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum RelTargetMode {
    #[default]
    AutoNull,
    Direct,
}

/// Timing window used when placing relative keyframes onto a layer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum RelTimingMode {
    #[default]
    Original,
    Layer,
    Marker,
    Beat,
}

/// Segment easing captured directly from After Effects / Kurv.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct RelEasingSeg {
    pub out_inf: f64,
    pub out_slope: f64,
    pub in_inf: f64,
    pub in_slope: f64,
    pub out_interp: String,
    pub in_interp: String,
}

impl Default for RelEasingSeg {
    fn default() -> Self {
        Self {
            out_inf: 33.3,
            out_slope: 0.0,
            in_inf: 33.3,
            in_slope: 0.0,
            out_interp: "bezier".to_string(),
            in_interp: "bezier".to_string(),
        }
    }
}

impl RelEasingSeg {
    pub fn sanitized(mut self) -> Self {
        self.out_inf = finite_or(self.out_inf, 33.3).clamp(0.1, 100.0);
        self.in_inf = finite_or(self.in_inf, 33.3).clamp(0.1, 100.0);
        self.out_slope = finite_or(self.out_slope, 0.0).clamp(-20.0, 20.0);
        self.in_slope = finite_or(self.in_slope, 0.0).clamp(-20.0, 20.0);
        self.out_interp = match self.out_interp.as_str() {
            "linear" | "hold" => self.out_interp,
            _ => "bezier".to_string(),
        };
        self.in_interp = match self.in_interp.as_str() {
            "linear" | "hold" => self.in_interp,
            _ => "bezier".to_string(),
        };
        self
    }
}

/// Single keyframe sample stored in relative coordinates (`ratio` or `delta`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct RelKeyframeSample {
    pub t_norm: f64,
    pub t_sec: f64,
    pub vals: Vec<f64>,
    #[serde(default)]
    pub delta_px: Vec<f64>,
}

impl Default for RelKeyframeSample {
    fn default() -> Self {
        Self {
            t_norm: 0.0,
            t_sec: 0.0,
            vals: vec![1.0],
            delta_px: Vec::new(),
        }
    }
}

/// Animated transform track stored independently of the source layer's starting numbers.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct RelPropTrack {
    pub kind: String,
    pub label: String,
    pub match_name: String,
    pub dims: usize,
    /// `"ratio"` for multiplicative Scale/Opacity, `"comp_delta"` for comp-normalized Position,
    /// `"delta"` for Rotation degrees / Anchor Point px.
    pub mode: String,
    #[serde(default)]
    pub separated_dim: Option<i32>,
    #[serde(default)]
    pub is_spatial: bool,
    #[serde(default)]
    pub base_raw: Vec<f64>,
    pub keys: Vec<RelKeyframeSample>,
    pub eases: Vec<RelEasingSeg>,
}

impl Default for RelPropTrack {
    fn default() -> Self {
        Self {
            kind: "scale".to_string(),
            label: "Scale".to_string(),
            match_name: "ADBE Scale".to_string(),
            dims: 2,
            mode: "ratio".to_string(),
            separated_dim: None,
            is_spatial: false,
            base_raw: vec![100.0, 100.0],
            keys: Vec::new(),
            eases: Vec::new(),
        }
    }
}

impl RelPropTrack {
    pub fn sanitized(mut self) -> Self {
        self.kind = match self.kind.as_str() {
            "scale" | "position" | "rotation" | "anchor" | "opacity" => self.kind,
            _ => "scale".to_string(),
        };
        self.mode = match self.mode.as_str() {
            "ratio" | "delta" | "comp_delta" => self.mode,
            _ => if self.kind == "scale" || self.kind == "opacity" {
                "ratio".to_string()
            } else if self.kind == "position" {
                "comp_delta".to_string()
            } else {
                "delta".to_string()
            },
        };
        self.dims = self.dims.clamp(1, 3);
        let is_ratio = self.mode == "ratio";
        for k in &mut self.keys {
            k.t_norm = finite_or(k.t_norm, 0.0).clamp(0.0, 1.0);
            k.t_sec = finite_or(k.t_sec, 0.0).max(0.0);
            for v in &mut k.vals {
                let cleaned = finite_or(*v, if is_ratio { 1.0 } else { 0.0 });
                *v = if is_ratio {
                    cleaned.clamp(0.0, 20.0)
                } else {
                    cleaned.clamp(-20_000.0, 20_000.0)
                };
            }
            for d in &mut k.delta_px {
                *d = finite_or(*d, 0.0).clamp(-20_000.0, 20_000.0);
            }
        }
        self.keys.sort_by(|a, b| a.t_norm.total_cmp(&b.t_norm));
        self.eases = self.eases.into_iter().map(|e| e.sanitized()).collect();
        self
    }
}

/// Complete saved relative motion preset.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct RelMotionPreset {
    pub id: String,
    pub name: String,
    pub category: String,
    pub accent_hex: String,
    pub is_favorite: bool,
    pub is_builtin: bool,
    pub duration_sec: f64,
    pub src_comp_w: f64,
    pub src_comp_h: f64,
    pub base_ref: RelBaseRef,
    pub default_target: RelTargetMode,
    pub default_intensity: f64,
    pub tracks: Vec<RelPropTrack>,
    pub created_at: u64,
}

impl Default for RelMotionPreset {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: "Untitled Motion".to_string(),
            category: "Custom".to_string(),
            accent_hex: "#38BDF8".to_string(),
            is_favorite: false,
            is_builtin: false,
            duration_sec: 0.6,
            src_comp_w: 1080.0,
            src_comp_h: 1920.0,
            base_ref: RelBaseRef::End,
            default_target: RelTargetMode::AutoNull,
            default_intensity: 100.0,
            tracks: Vec::new(),
            created_at: 0,
        }
    }
}

/// User preferences for applying relative motion presets.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct RelApplyPrefs {
    pub target_mode: RelTargetMode,
    pub base_ref: RelBaseRef,
    pub timing_mode: RelTimingMode,
    pub intensity_pct: f64,
    pub pos_scale_comp: bool,
    pub selected_id: String,
}

impl Default for RelApplyPrefs {
    fn default() -> Self {
        Self {
            target_mode: RelTargetMode::AutoNull,
            base_ref: RelBaseRef::End,
            timing_mode: RelTimingMode::Original,
            intensity_pct: 100.0,
            pos_scale_comp: true,
            selected_id: "rel_builtin_zoom_in_punch".to_string(),
        }
    }
}

impl RelApplyPrefs {
    pub fn sanitized(mut self) -> Self {
        self.intensity_pct = finite_or(self.intensity_pct, 100.0).clamp(0.0, 200.0);
        self
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct RelPresetUserData {
    pub custom_presets: Vec<RelMotionPreset>,
    pub favorites: Vec<String>,
    pub prefs: RelApplyPrefs,
}

#[derive(Debug, Clone, Serialize)]
pub struct RelPresetSnapshot {
    pub presets: Vec<RelMotionPreset>,
    pub prefs: RelApplyPrefs,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SaveRelPresetInput {
    pub name: String,
    #[serde(default)]
    pub category: Option<String>,
    #[serde(default)]
    pub accent_hex: Option<String>,
    #[serde(default)]
    pub duration_sec: Option<f64>,
    #[serde(default)]
    pub src_comp_w: Option<f64>,
    #[serde(default)]
    pub src_comp_h: Option<f64>,
    #[serde(default)]
    pub base_ref: Option<RelBaseRef>,
    #[serde(default)]
    pub default_target: Option<RelTargetMode>,
    #[serde(default)]
    pub default_intensity: Option<f64>,
    pub tracks: Vec<RelPropTrack>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(default)]
pub struct RelPrefsPatch {
    pub target_mode: Option<RelTargetMode>,
    pub base_ref: Option<RelBaseRef>,
    pub timing_mode: Option<RelTimingMode>,
    pub intensity_pct: Option<f64>,
    pub pos_scale_comp: Option<bool>,
    pub selected_id: Option<String>,
}

fn finite_or(v: f64, fallback: f64) -> f64 {
    if v.is_finite() { v } else { fallback }
}

fn now_epoch_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn ease_seg(out_inf: f64, out_slope: f64, in_inf: f64, in_slope: f64) -> RelEasingSeg {
    RelEasingSeg {
        out_inf,
        out_slope,
        in_inf,
        in_slope,
        out_interp: "bezier".to_string(),
        in_interp: "bezier".to_string(),
    }
}

pub fn builtin_rel_presets() -> Vec<RelMotionPreset> {
    vec![
        RelMotionPreset {
            id: "rel_builtin_zoom_in_punch".to_string(),
            name: "Zoom In Punch".to_string(),
            category: "Zoom".to_string(),
            accent_hex: "#38BDF8".to_string(),
            is_favorite: true,
            is_builtin: true,
            duration_sec: 0.55,
            src_comp_w: 1080.0,
            src_comp_h: 1920.0,
            base_ref: RelBaseRef::End,
            default_target: RelTargetMode::AutoNull,
            default_intensity: 100.0,
            created_at: 0,
            tracks: vec![RelPropTrack {
                kind: "scale".to_string(),
                label: "Scale".to_string(),
                match_name: "ADBE Scale".to_string(),
                dims: 2,
                mode: "ratio".to_string(),
                separated_dim: None,
                is_spatial: false,
                base_raw: vec![100.0, 100.0],
                keys: vec![
                    RelKeyframeSample { t_norm: 0.0, t_sec: 0.0, vals: vec![0.72, 0.72], delta_px: vec![] },
                    RelKeyframeSample { t_norm: 1.0, t_sec: 0.55, vals: vec![1.0, 1.0], delta_px: vec![] },
                ],
                eases: vec![ease_seg(18.0, 0.0, 82.0, 0.0)],
            }],
        },
        RelMotionPreset {
            id: "rel_builtin_zoom_out_settle".to_string(),
            name: "Zoom Out Settle".to_string(),
            category: "Zoom".to_string(),
            accent_hex: "#A855F7".to_string(),
            is_favorite: false,
            is_builtin: true,
            duration_sec: 0.60,
            src_comp_w: 1080.0,
            src_comp_h: 1920.0,
            base_ref: RelBaseRef::End,
            default_target: RelTargetMode::AutoNull,
            default_intensity: 100.0,
            created_at: 0,
            tracks: vec![RelPropTrack {
                kind: "scale".to_string(),
                label: "Scale".to_string(),
                match_name: "ADBE Scale".to_string(),
                dims: 2,
                mode: "ratio".to_string(),
                separated_dim: None,
                is_spatial: false,
                base_raw: vec![100.0, 100.0],
                keys: vec![
                    RelKeyframeSample { t_norm: 0.0, t_sec: 0.0, vals: vec![1.38, 1.38], delta_px: vec![] },
                    RelKeyframeSample { t_norm: 1.0, t_sec: 0.60, vals: vec![1.0, 1.0], delta_px: vec![] },
                ],
                eases: vec![ease_seg(16.0, 0.0, 86.0, 0.0)],
            }],
        },
        RelMotionPreset {
            id: "rel_builtin_zoom_out_to_in".to_string(),
            name: "Zoom Out → In".to_string(),
            category: "Zoom".to_string(),
            accent_hex: "#F59E0B".to_string(),
            is_favorite: true,
            is_builtin: true,
            duration_sec: 0.80,
            src_comp_w: 1080.0,
            src_comp_h: 1920.0,
            base_ref: RelBaseRef::End,
            default_target: RelTargetMode::AutoNull,
            default_intensity: 100.0,
            created_at: 0,
            tracks: vec![RelPropTrack {
                kind: "scale".to_string(),
                label: "Scale".to_string(),
                match_name: "ADBE Scale".to_string(),
                dims: 2,
                mode: "ratio".to_string(),
                separated_dim: None,
                is_spatial: false,
                base_raw: vec![100.0, 100.0],
                keys: vec![
                    RelKeyframeSample { t_norm: 0.0, t_sec: 0.0, vals: vec![0.74, 0.74], delta_px: vec![] },
                    RelKeyframeSample { t_norm: 0.48, t_sec: 0.384, vals: vec![1.22, 1.22], delta_px: vec![] },
                    RelKeyframeSample { t_norm: 1.0, t_sec: 0.80, vals: vec![1.0, 1.0], delta_px: vec![] },
                ],
                eases: vec![
                    ease_seg(25.0, 0.0, 72.0, 0.0),
                    ease_seg(28.0, 0.0, 78.0, 0.0),
                ],
            }],
        },
        RelMotionPreset {
            id: "rel_builtin_whip_pan_left".to_string(),
            name: "Whip Pan Left".to_string(),
            category: "Pan".to_string(),
            accent_hex: "#22C55E".to_string(),
            is_favorite: false,
            is_builtin: true,
            duration_sec: 0.48,
            src_comp_w: 1080.0,
            src_comp_h: 1920.0,
            base_ref: RelBaseRef::End,
            default_target: RelTargetMode::AutoNull,
            default_intensity: 100.0,
            created_at: 0,
            tracks: vec![
                RelPropTrack {
                    kind: "position".to_string(),
                    label: "Position".to_string(),
                    match_name: "ADBE Position".to_string(),
                    dims: 2,
                    mode: "comp_delta".to_string(),
                    separated_dim: None,
                    is_spatial: true,
                    base_raw: vec![540.0, 960.0],
                    keys: vec![
                        RelKeyframeSample { t_norm: 0.0, t_sec: 0.0, vals: vec![0.28, 0.0], delta_px: vec![302.4, 0.0] },
                        RelKeyframeSample { t_norm: 1.0, t_sec: 0.48, vals: vec![0.0, 0.0], delta_px: vec![0.0, 0.0] },
                    ],
                    eases: vec![ease_seg(14.0, 0.0, 88.0, 0.0)],
                },
                RelPropTrack {
                    kind: "rotation".to_string(),
                    label: "Rotation".to_string(),
                    match_name: "ADBE Rotate Z".to_string(),
                    dims: 1,
                    mode: "delta".to_string(),
                    separated_dim: None,
                    is_spatial: false,
                    base_raw: vec![0.0],
                    keys: vec![
                        RelKeyframeSample { t_norm: 0.0, t_sec: 0.0, vals: vec![4.5], delta_px: vec![] },
                        RelKeyframeSample { t_norm: 1.0, t_sec: 0.48, vals: vec![0.0], delta_px: vec![] },
                    ],
                    eases: vec![ease_seg(16.0, 0.0, 86.0, 0.0)],
                },
            ],
        },
        RelMotionPreset {
            id: "rel_builtin_zoom_bump".to_string(),
            name: "Zoom Bump Loop".to_string(),
            category: "Impact".to_string(),
            accent_hex: "#EC4899".to_string(),
            is_favorite: false,
            is_builtin: true,
            duration_sec: 0.50,
            src_comp_w: 1080.0,
            src_comp_h: 1920.0,
            base_ref: RelBaseRef::Start,
            default_target: RelTargetMode::AutoNull,
            default_intensity: 100.0,
            created_at: 0,
            tracks: vec![RelPropTrack {
                kind: "scale".to_string(),
                label: "Scale".to_string(),
                match_name: "ADBE Scale".to_string(),
                dims: 2,
                mode: "ratio".to_string(),
                separated_dim: None,
                is_spatial: false,
                base_raw: vec![100.0, 100.0],
                keys: vec![
                    RelKeyframeSample { t_norm: 0.0, t_sec: 0.0, vals: vec![1.0, 1.0], delta_px: vec![] },
                    RelKeyframeSample { t_norm: 0.30, t_sec: 0.15, vals: vec![1.20, 1.20], delta_px: vec![] },
                    RelKeyframeSample { t_norm: 1.0, t_sec: 0.50, vals: vec![1.0, 1.0], delta_px: vec![] },
                ],
                eases: vec![
                    ease_seg(18.0, 0.0, 75.0, 0.0),
                    ease_seg(24.0, 0.0, 82.0, 0.0),
                ],
            }],
        },
    ]
}

/// Persistent store for Relative Transform Motion Presets (`rel_presets.json`).
pub struct RelPresetStore {
    pub data: RelPresetUserData,
}

impl RelPresetStore {
    pub fn load_or_default(path: &Path) -> Self {
        let data = match fs::read_to_string(path) {
            Ok(raw) => {
                let mut parsed = serde_json::from_str::<RelPresetUserData>(&raw).unwrap_or_default();
                parsed.prefs = parsed.prefs.sanitized();
                for p in &mut parsed.custom_presets {
                    p.duration_sec = finite_or(p.duration_sec, 0.6).clamp(0.05, 60.0);
                    p.default_intensity = finite_or(p.default_intensity, 100.0).clamp(0.0, 200.0);
                    p.tracks = std::mem::take(&mut p.tracks)
                        .into_iter()
                        .map(|t| t.sanitized())
                        .filter(|t| t.keys.len() >= 2)
                        .collect();
                }
                parsed
            }
            Err(_) => RelPresetUserData::default(),
        };
        Self { data }
    }

    pub fn save(&self, path: &Path) -> std::io::Result<()> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let body = serde_json::to_string_pretty(&self.data)
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
        let tmp_path: PathBuf = path.with_extension("json.tmp");
        fs::write(&tmp_path, body)?;
        fs::rename(tmp_path, path)
    }

    pub fn all_presets(&self) -> Vec<RelMotionPreset> {
        let mut items = builtin_rel_presets();
        items.extend(self.data.custom_presets.iter().cloned());
        for item in &mut items {
            item.is_favorite = self.data.favorites.iter().any(|id| id == &item.id)
                || (item.is_builtin && item.is_favorite && self.data.favorites.is_empty());
        }
        items
    }

    pub fn snapshot(&self) -> RelPresetSnapshot {
        let presets = self.all_presets();
        let mut prefs = self.data.prefs.clone().sanitized();
        if !presets.iter().any(|p| p.id == prefs.selected_id) {
            if let Some(first) = presets.first() {
                prefs.selected_id = first.id.clone();
            }
        }
        RelPresetSnapshot { presets, prefs }
    }

    pub fn save_preset(&mut self, input: SaveRelPresetInput) -> Option<RelMotionPreset> {
        let tracks: Vec<RelPropTrack> = input
            .tracks
            .into_iter()
            .map(|t| t.sanitized())
            .filter(|t| t.keys.len() >= 2)
            .collect();
        if tracks.is_empty() {
            return None;
        }
        let name = input.name.trim();
        let safe_name = if name.is_empty() {
            "Relative Motion".to_string()
        } else {
            name.chars().take(48).collect()
        };
        let cat = input
            .category
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("Custom")
            .chars()
            .take(24)
            .collect();
        let accent = input
            .accent_hex
            .as_deref()
            .map(str::trim)
            .filter(|s| s.starts_with('#') && (s.len() == 4 || s.len() == 7))
            .unwrap_or("#38BDF8")
            .to_string();
        let ts = now_epoch_secs();
        let seq = self.data.custom_presets.len() + 1;
        let id = format!("rel_custom_{ts}_{seq}");
        let preset = RelMotionPreset {
            id: id.clone(),
            name: safe_name,
            category: cat,
            accent_hex: accent,
            is_favorite: false,
            is_builtin: false,
            duration_sec: finite_or(input.duration_sec.unwrap_or(0.6), 0.6).clamp(0.05, 60.0),
            src_comp_w: finite_or(input.src_comp_w.unwrap_or(1080.0), 1080.0).max(16.0),
            src_comp_h: finite_or(input.src_comp_h.unwrap_or(1920.0), 1920.0).max(16.0),
            base_ref: input.base_ref.unwrap_or(RelBaseRef::End),
            default_target: input.default_target.unwrap_or(RelTargetMode::AutoNull),
            default_intensity: finite_or(input.default_intensity.unwrap_or(100.0), 100.0).clamp(0.0, 200.0),
            tracks,
            created_at: ts,
        };
        self.data.custom_presets.push(preset.clone());
        self.data.prefs.selected_id = id;
        Some(preset)
    }

    pub fn delete_preset(&mut self, id: &str) -> bool {
        let before = self.data.custom_presets.len();
        self.data.custom_presets.retain(|p| p.id != id);
        let removed = self.data.custom_presets.len() < before;
        if removed {
            self.data.favorites.retain(|f| f != id);
            if self.data.prefs.selected_id == id {
                self.data.prefs.selected_id = "rel_builtin_zoom_in_punch".to_string();
            }
        }
        removed
    }

    pub fn rename_preset(&mut self, id: &str, new_name: &str) -> bool {
        let trimmed = new_name.trim();
        if trimmed.is_empty() {
            return false;
        }
        if let Some(p) = self.data.custom_presets.iter_mut().find(|p| p.id == id) {
            p.name = trimmed.chars().take(48).collect();
            return true;
        }
        false
    }

    pub fn toggle_favorite(&mut self, id: &str) -> bool {
        // Materialize initial builtin favorites on first explicit toggle so builtins can be unfavorited.
        if self.data.favorites.is_empty() {
            for b in builtin_rel_presets() {
                if b.is_favorite {
                    self.data.favorites.push(b.id);
                }
            }
        }
        if let Some(pos) = self.data.favorites.iter().position(|x| x == id) {
            self.data.favorites.remove(pos);
            false
        } else {
            self.data.favorites.push(id.to_string());
            true
        }
    }

    pub fn patch_prefs(&mut self, patch: RelPrefsPatch) {
        if let Some(t) = patch.target_mode {
            self.data.prefs.target_mode = t;
        }
        if let Some(b) = patch.base_ref {
            self.data.prefs.base_ref = b;
        }
        if let Some(tm) = patch.timing_mode {
            self.data.prefs.timing_mode = tm;
        }
        if let Some(i) = patch.intensity_pct {
            self.data.prefs.intensity_pct = finite_or(i, 100.0).clamp(0.0, 200.0);
        }
        if let Some(sc) = patch.pos_scale_comp {
            self.data.prefs.pos_scale_comp = sc;
        }
        if let Some(sid) = patch.selected_id {
            if !sid.trim().is_empty() {
                self.data.prefs.selected_id = sid;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builtin_rel_presets_load_and_sanitize() {
        let store = RelPresetStore {
            data: RelPresetUserData::default(),
        };
        let snap = store.snapshot();
        assert!(snap.presets.len() >= 5);
        assert!(snap.presets.iter().all(|p| !p.tracks.is_empty()));
    }

    #[test]
    fn save_favorite_rename_and_delete_rel_preset() {
        let mut store = RelPresetStore {
            data: RelPresetUserData::default(),
        };
        let saved = store
            .save_preset(SaveRelPresetInput {
                name: "Test Zoom".to_string(),
                category: Some("Zoom".to_string()),
                accent_hex: Some("#38BDF8".to_string()),
                duration_sec: Some(0.45),
                src_comp_w: Some(1080.0),
                src_comp_h: Some(1920.0),
                base_ref: Some(RelBaseRef::End),
                default_target: Some(RelTargetMode::AutoNull),
                default_intensity: Some(110.0),
                tracks: vec![RelPropTrack {
                    kind: "scale".to_string(),
                    label: "Scale".to_string(),
                    match_name: "ADBE Scale".to_string(),
                    dims: 2,
                    mode: "ratio".to_string(),
                    separated_dim: None,
                    is_spatial: false,
                    base_raw: vec![70.0, 70.0],
                    keys: vec![
                        RelKeyframeSample { t_norm: 1.0, t_sec: 0.45, vals: vec![1.0, 1.0], delta_px: vec![] },
                        RelKeyframeSample { t_norm: 0.0, t_sec: 0.0, vals: vec![f64::NAN, 0.7], delta_px: vec![] },
                    ],
                    eases: vec![RelEasingSeg::default()],
                }],
            })
            .expect("should save preset");
        // Keys sorted by t_norm and NaN sanitized to 1.0 for ratio mode.
        assert_eq!(saved.tracks[0].keys[0].t_norm, 0.0);
        assert_eq!(saved.tracks[0].keys[0].vals[0], 1.0);
        assert!(store.toggle_favorite(&saved.id));
        assert!(store.rename_preset(&saved.id, "Renamed Zoom"));
        assert!(store.delete_preset(&saved.id));
    }
}

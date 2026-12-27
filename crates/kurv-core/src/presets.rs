use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::bezier::CubicBezier;
use crate::custom::{CustomCurve, CustomNode, CustomSegment};
use crate::parametric::{ElasticParams, ParamDirection, ParametricConfig, ParametricKind};

/// Filter tabs supported by the scrollable Preset Library page.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PresetFilterTab {
    All,
    Fav,
    Mine,
}

/// Single Bezier preset entry stored in the library.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PresetItem {
    pub id: String,
    pub name: String,
    pub tag: String,
    pub accent_hex: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub category: Option<String>,
    pub bezier: CubicBezier,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub custom: Option<CustomCurve>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parametric: Option<ParametricConfig>,
    pub is_builtin: bool,
    pub is_favorite: bool,
}

/// Persistent preset store managing built-in curves, favorites, and user-created presets.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PresetStore {
    pub items: Vec<PresetItem>,
    #[serde(default)]
    pub accent_migrated: bool,
}

impl Default for PresetStore {
    fn default() -> Self {
        Self {
            items: default_presets(),
            accent_migrated: true,
        }
    }
}

impl PresetStore {
    /// Loads presets from a JSON file if present; otherwise falls back to defaults.
    pub fn load_or_default(path: &Path) -> Self {
        let mut store = match fs::read_to_string(path) {
            Ok(raw) => match serde_json::from_str::<Self>(&raw) {
                Ok(store) if !store.items.is_empty() => store,
                _ => Self::default(),
            },
            Err(_) => Self::default(),
        };
        if !store.accent_migrated {
            store.migrate_legacy_accents();
            store.accent_migrated = true;
            let _ = store.save(path);
        }
        store
    }

    /// Upgrades legacy saved presets whose default accent was blue to the white default.
    fn migrate_legacy_accents(&mut self) {
        let defaults = default_presets();
        for item in &mut self.items {
            if item.is_builtin {
                if let Some(def) = defaults.iter().find(|d| d.id == item.id) {
                    item.accent_hex = def.accent_hex.clone();
                }
            } else if item.parametric.is_none()
                && item.custom.is_none()
                && matches!(
                    item.accent_hex.to_uppercase().as_str(),
                    "#2589FF" | "#38BDF8"
                )
            {
                item.accent_hex = "#E5ECF6".to_string();
            }
        }
    }

    /// Persists the preset store to disk, creating parent directories if needed.
    pub fn save(&self, path: &Path) -> std::io::Result<()> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let body = serde_json::to_string_pretty(self)
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
        let tmp_path: PathBuf = path.with_extension("json.tmp");
        fs::write(&tmp_path, body)?;
        fs::rename(tmp_path, path)
    }

    /// Filters presets by tab (`All`, `Fav`, `Mine`) and case-insensitive search query.
    pub fn query(&self, tab: PresetFilterTab, search: &str) -> Vec<PresetItem> {
        let needle = search.trim().to_lowercase();
        self.items
            .iter()
            .filter(|item| match tab {
                PresetFilterTab::All => true,
                PresetFilterTab::Fav => item.is_favorite,
                PresetFilterTab::Mine => !item.is_builtin,
            })
            .filter(|item| {
                if needle.is_empty() {
                    true
                } else {
                    item.name.to_lowercase().contains(&needle)
                        || item.tag.to_lowercase().contains(&needle)
                        || item
                            .category
                            .as_deref()
                            .map(|c| c.to_lowercase().contains(&needle))
                            .unwrap_or(false)
                }
            })
            .cloned()
            .collect()
    }

    /// Toggles `is_favorite` for the preset matching `id`, returning its updated record.
    pub fn toggle_favorite(&mut self, id: &str) -> Option<PresetItem> {
        let item = self.items.iter_mut().find(|p| p.id == id)?;
        item.is_favorite = !item.is_favorite;
        Some(item.clone())
    }

    /// Adds a custom user preset generated from the current curve handles.
    pub fn add_custom(&mut self, name: String, bezier: CubicBezier) -> PresetItem {
        let clean_name = if name.trim().is_empty() {
            format!("Custom {}", self.items.iter().filter(|i| !i.is_builtin).count() + 1)
        } else {
            name.trim().to_string()
        };
        let out_pct = (bezier.p1x * 100.0).round() as i32;
        let in_pct = ((1.0 - bezier.p2x) * 100.0).round() as i32;
        let id = format!(
            "usr_{}_{}",
            slugify(&clean_name),
            self.items.len() + 1
        );
        let item = PresetItem {
            id,
            name: clean_name,
            tag: format!("{out_pct}% · {in_pct}%"),
            accent_hex: if bezier.has_overshoot() {
                "#F5B82E".to_string()
            } else {
                "#E5ECF6".to_string()
            },
            category: None,
            bezier,
            custom: None,
            parametric: None,
            is_builtin: false,
            is_favorite: true,
        };
        self.items.insert(0, item.clone());
        item
    }

    /// Adds a custom user preset generated from a multi-segment `CustomCurve`.
    pub fn add_custom_curve(&mut self, name: String, custom: CustomCurve) -> PresetItem {
        let clean_name = if name.trim().is_empty() {
            format!("Custom {}", self.items.iter().filter(|i| !i.is_builtin).count() + 1)
        } else {
            name.trim().to_string()
        };
        let keys = custom.nodes.len();
        let id = format!(
            "usr_{}_{}",
            slugify(&clean_name),
            self.items.len() + 1
        );
        let first_bezier = custom
            .segments
            .first()
            .map(|s| s.bezier)
            .unwrap_or_else(|| CubicBezier::clamped(0.42, 0.0, 0.58, 1.0));
        let item = PresetItem {
            id,
            name: clean_name,
            tag: format!("Custom · {keys}k"),
            accent_hex: "#5CE052".to_string(),
            category: None,
            bezier: first_bezier,
            custom: Some(custom),
            parametric: None,
            is_builtin: false,
            is_favorite: true,
        };
        self.items.insert(0, item.clone());
        item
    }

    /// Adds a custom user preset generated from a `ParametricConfig` (Elastic, Bounce, Wave, Ripple, Steps).
    pub fn add_parametric(&mut self, name: String, parametric: ParametricConfig) -> PresetItem {
        let pm = parametric.sanitized();
        let (kind_lbl, accent_hex) = match pm.kind {
            ParametricKind::Elastic => ("Elastic", "#38BDF8"),
            ParametricKind::Bounce => ("Bounce", "#F5B82E"),
            ParametricKind::Wave => ("Wave", "#F43F5E"),
            ParametricKind::Ripple => ("Ripple", "#C084FC"),
            ParametricKind::Steps => ("Steps", "#5CE052"),
        };
        let dir_lbl = match pm.direction {
            ParamDirection::Out => "Out",
            ParamDirection::In => "In",
            ParamDirection::InOut => "I/O",
        };
        let clean_name = if name.trim().is_empty() {
            let n = self
                .items
                .iter()
                .filter(|i| !i.is_builtin && i.parametric.is_some())
                .count()
                + 1;
            format!("{kind_lbl} {dir_lbl} {n}")
        } else {
            name.trim().to_string()
        };
        let id = self.unique_usr_id(&clean_name);
        let item = PresetItem {
            id,
            name: clean_name,
            tag: format!("{kind_lbl} · {dir_lbl}"),
            accent_hex: accent_hex.to_string(),
            category: Some("Parametric".to_string()),
            bezier: CubicBezier::clamped(0.42, 0.0, 0.58, 1.0),
            custom: None,
            parametric: Some(pm),
            is_builtin: false,
            is_favorite: true,
        };
        self.items.insert(0, item.clone());
        item
    }

    /// Exports presets as a Graphframe `.gfpresets` JSON bundle.
    pub fn export_json(&self, include_builtin: bool) -> String {
        let presets: Vec<PresetItem> = if include_builtin {
            self.items.clone()
        } else {
            self.items.iter().filter(|i| !i.is_builtin).cloned().collect()
        };
        let bundle = GraphframePresetBundle {
            format: "graphframe-presets".to_string(),
            version: 1,
            presets,
        };
        serde_json::to_string_pretty(&bundle).unwrap_or_else(|_| "{}".to_string())
    }

    /// Imports presets from Graphframe `.gfpresets`/`.json`, Flow `.flow`, or NeuCurve `.json`.
    pub fn import_from_str(&mut self, raw: &str) -> Result<usize, String> {
        let parsed: Value = serde_json::from_str(raw.trim())
            .map_err(|e| format!("Invalid preset JSON: {e}"))?;

        if let Some(obj) = parsed.as_object() {
            if let Some(arr) = obj.get("presets").and_then(Value::as_array) {
                return self.import_graphframe_array(arr);
            }
            return Err("Unsupported preset object format (missing 'presets' array)".to_string());
        }

        if let Some(arr) = parsed.as_array() {
            if arr.is_empty() {
                return Ok(0);
            }
            let first = &arr[0];
            if first.get("bezier").is_some() && first.get("is_builtin").is_some() {
                return self.import_graphframe_array(arr);
            }
            return self.import_external_array(arr);
        }

        Err("Expected a JSON object or array of presets".to_string())
    }

    fn import_graphframe_array(&mut self, arr: &[Value]) -> Result<usize, String> {
        let mut imported = 0usize;
        for val in arr {
            let mut item: PresetItem = match serde_json::from_value(val.clone()) {
                Ok(p) => p,
                Err(_) => continue,
            };
            if item.is_builtin {
                if let Some(existing) = self.items.iter_mut().find(|p| p.id == item.id) {
                    existing.is_favorite = item.is_favorite;
                }
                continue;
            }
            item.is_builtin = false;
            item.id = self.unique_usr_id(&item.name);
            self.items.insert(0, item);
            imported += 1;
        }
        Ok(imported)
    }

    fn import_external_array(&mut self, arr: &[Value]) -> Result<usize, String> {
        let mut imported = 0usize;
        // Reverse iterate so the first item in the external file stays near the top when inserted at 0.
        for val in arr.iter().rev() {
            let Some(obj) = val.as_object() else { continue };
            let name = obj
                .get("name")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("Imported Preset")
                .to_string();

            // 1. Flow `.flow` format: `{ name, value: [p1x, p1y, p2x, p2y] }`
            if let Some(vals) = obj.get("value").and_then(Value::as_array) {
                if vals.len() >= 4 {
                    let p1x = vals[0].as_f64().unwrap_or(0.42);
                    let p1y = vals[1].as_f64().unwrap_or(0.0);
                    let p2x = vals[2].as_f64().unwrap_or(0.58);
                    let p2y = vals[3].as_f64().unwrap_or(1.0);
                    let bezier = CubicBezier::clamped(p1x, p1y, p2x, p2y);
                    let out_pct = (bezier.p1x * 100.0).round() as i32;
                    let in_pct = ((1.0 - bezier.p2x) * 100.0).round() as i32;
                    let item = PresetItem {
                        id: self.unique_usr_id(&name),
                        name,
                        tag: format!("Flow · {out_pct}% · {in_pct}%"),
                        accent_hex: if bezier.has_overshoot() {
                            "#F5B82E".to_string()
                        } else {
                            "#E5ECF6".to_string()
                        },
                        category: None,
                        bezier,
                        custom: None,
                        parametric: None,
                        is_builtin: false,
                        is_favorite: false,
                    };
                    self.items.insert(0, item);
                    imported += 1;
                }
                continue;
            }

            // 2. NeuCurve `.json` format: `{ name, model, params }`
            let Some(model) = obj.get("model").and_then(Value::as_i64) else {
                continue;
            };
            let params = obj.get("params").and_then(Value::as_object);
            match model {
                0 => {
                    let p1x = params.and_then(|p| p.get("p1x")).and_then(Value::as_f64).unwrap_or(0.42);
                    let p1y = params.and_then(|p| p.get("p1y")).and_then(Value::as_f64).unwrap_or(0.0);
                    let p2x = params.and_then(|p| p.get("p2x")).and_then(Value::as_f64).unwrap_or(0.58);
                    let p2y = params.and_then(|p| p.get("p2y")).and_then(Value::as_f64).unwrap_or(1.0);
                    let bezier = CubicBezier::clamped(p1x, p1y, p2x, p2y);
                    let out_pct = (bezier.p1x * 100.0).round() as i32;
                    let in_pct = ((1.0 - bezier.p2x) * 100.0).round() as i32;
                    let item = PresetItem {
                        id: self.unique_usr_id(&name),
                        name,
                        tag: format!("{out_pct}% · {in_pct}%"),
                        accent_hex: if bezier.has_overshoot() {
                            "#F5B82E".to_string()
                        } else {
                            "#E5ECF6".to_string()
                        },
                        category: None,
                        bezier,
                        custom: None,
                        parametric: None,
                        is_builtin: false,
                        is_favorite: false,
                    };
                    self.items.insert(0, item);
                    imported += 1;
                }
                1 => {
                    let amplitude = params
                        .and_then(|p| p.get("amplitude"))
                        .and_then(Value::as_f64)
                        .unwrap_or(1.0);
                    let frequency = params
                        .and_then(|p| p.get("frequency"))
                        .and_then(Value::as_f64)
                        .unwrap_or(2.5);
                    let decay = params
                        .and_then(|p| p.get("decay"))
                        .and_then(Value::as_f64)
                        .unwrap_or(5.0);
                    let ramp = params
                        .and_then(|p| p.get("ramp"))
                        .and_then(Value::as_f64)
                        .unwrap_or(0.0);
                    let cfg = ParametricConfig {
                        kind: ParametricKind::Elastic,
                        elastic: ElasticParams {
                            amplitude,
                            frequency,
                            decay,
                            ramp,
                        },
                        ..ParametricConfig::default()
                    }
                    .sanitized();
                    let item = PresetItem {
                        id: self.unique_usr_id(&name),
                        name,
                        tag: format!("Elastic · {:.2} / {:.1}Hz", cfg.elastic.amplitude, cfg.elastic.frequency),
                        accent_hex: "#38BDF8".to_string(),
                        category: None,
                        bezier: CubicBezier::clamped(0.16, 1.0, 0.30, 1.0),
                        custom: None,
                        parametric: Some(cfg),
                        is_builtin: false,
                        is_favorite: false,
                    };
                    self.items.insert(0, item);
                    imported += 1;
                }
                4 => {
                    let Some(pts) = params.and_then(|p| p.get("points")).and_then(Value::as_array) else {
                        continue;
                    };
                    if pts.len() < 2 {
                        continue;
                    }
                    let mut nodes = Vec::with_capacity(pts.len());
                    let mut raw_handles = Vec::with_capacity(pts.len());
                    for pt in pts {
                        let x = pt.get("x").and_then(Value::as_f64).unwrap_or(0.0).clamp(0.0, 1.0);
                        let y = pt.get("y").and_then(Value::as_f64).unwrap_or(0.0);
                        let cx1 = pt.get("cx1").and_then(Value::as_f64).unwrap_or(x);
                        let cy1 = pt.get("cy1").and_then(Value::as_f64).unwrap_or(y);
                        let cx2 = pt.get("cx2").and_then(Value::as_f64).unwrap_or(x);
                        let cy2 = pt.get("cy2").and_then(Value::as_f64).unwrap_or(y);
                        nodes.push(CustomNode { x, y });
                        raw_handles.push((cx1, cy1, cx2, cy2));
                    }
                    let mut segments = Vec::with_capacity(nodes.len() - 1);
                    for i in 0..(nodes.len() - 1) {
                        let (x0, y0) = (nodes[i].x, nodes[i].y);
                        let (x1, y1) = (nodes[i + 1].x, nodes[i + 1].y);
                        let dx = (x1 - x0).abs().max(1e-6);
                        let p1x = ((raw_handles[i].2 - x0) / dx).clamp(0.0, 1.0);
                        let p2x = ((raw_handles[i + 1].0 - x0) / dx).clamp(0.0, 1.0);
                        let dy = y1 - y0;
                        let (p1y, p2y) = if dy.abs() >= 1e-6 {
                            (
                                ((raw_handles[i].3 - y0) / dy).clamp(-1.5, 2.5),
                                ((raw_handles[i + 1].1 - y0) / dy).clamp(-1.5, 2.5),
                            )
                        } else {
                            (0.0, 1.0)
                        };
                        segments.push(CustomSegment {
                            bezier: CubicBezier::clamped(p1x, p1y, p2x, p2y),
                        });
                    }
                    let first_bezier = segments
                        .first()
                        .map(|s| s.bezier)
                        .unwrap_or_else(|| CubicBezier::clamped(0.42, 0.0, 0.58, 1.0));
                    let keys = nodes.len();
                    let custom = CustomCurve {
                        nodes,
                        segments,
                        focused_segment: None,
                    };
                    let item = PresetItem {
                        id: self.unique_usr_id(&name),
                        name,
                        tag: format!("Custom · {keys}k"),
                        accent_hex: "#5CE052".to_string(),
                        category: None,
                        bezier: first_bezier,
                        custom: Some(custom),
                        parametric: None,
                        is_builtin: false,
                        is_favorite: false,
                    };
                    self.items.insert(0, item);
                    imported += 1;
                }
                _ => {}
            }
        }
        Ok(imported)
    }

    fn unique_usr_id(&self, name: &str) -> String {
        let base = format!("usr_{}", slugify(name));
        let mut n = self.items.len() + 1;
        loop {
            let candidate = format!("{base}_{n}");
            if !self.items.iter().any(|p| p.id == candidate) {
                return candidate;
            }
            n += 1;
        }
    }

    /// Removes a user preset by `id`. Built-in presets cannot be deleted.
    pub fn delete_custom(&mut self, id: &str) -> bool {
        let before = self.items.len();
        self.items.retain(|item| !(item.id == id && !item.is_builtin));
        self.items.len() != before
    }

    /// Renames a preset matching `id`.
    pub fn rename_preset(&mut self, id: &str, name: String) -> Option<PresetItem> {
        let clean = name.trim().to_string();
        if clean.is_empty() {
            return None;
        }
        let item = self.items.iter_mut().find(|p| p.id == id)?;
        item.name = clean;
        Some(item.clone())
    }

    /// Duplicates a preset as a new custom preset inserted right after the source (or at front).
    pub fn duplicate_preset(&mut self, id: &str) -> Option<PresetItem> {
        let idx = self.items.iter().position(|p| p.id == id)?;
        let src = self.items[idx].clone();
        let copy_name = format!("{} Copy", src.name);
        let new_id = self.unique_usr_id(&copy_name);
        let copy = PresetItem {
            id: new_id,
            name: copy_name,
            tag: src.tag,
            accent_hex: src.accent_hex,
            category: src.category,
            bezier: src.bezier,
            custom: src.custom,
            parametric: src.parametric,
            is_builtin: false,
            is_favorite: src.is_favorite,
        };
        self.items.insert(idx + 1, copy.clone());
        Some(copy)
    }

    /// Updates the accent color hex of a preset matching `id`.
    pub fn set_preset_color(&mut self, id: &str, accent_hex: String) -> Option<PresetItem> {
        let clean = accent_hex.trim().to_string();
        if !clean.starts_with('#') || (clean.len() != 4 && clean.len() != 7 && clean.len() != 9) {
            return None;
        }
        let item = self.items.iter_mut().find(|p| p.id == id)?;
        item.accent_hex = clean;
        Some(item.clone())
    }

    /// Assigns or clears the category of a preset matching `id`.
    pub fn set_preset_category(&mut self, id: &str, category: Option<String>) -> Option<PresetItem> {
        let clean = category
            .map(|c| c.trim().to_string())
            .filter(|c| !c.is_empty());
        let item = self.items.iter_mut().find(|p| p.id == id)?;
        item.category = clean;
        Some(item.clone())
    }

    /// Moves preset `drag_id` to the position of `target_id`.
    pub fn move_preset(&mut self, drag_id: &str, target_id: &str) -> bool {
        if drag_id == target_id {
            return false;
        }
        let Some(from_idx) = self.items.iter().position(|p| p.id == drag_id) else {
            return false;
        };
        let Some(to_idx) = self.items.iter().position(|p| p.id == target_id) else {
            return false;
        };
        let item = self.items.remove(from_idx);
        self.items.insert(to_idx, item);
        true
    }
}

#[derive(Serialize, Deserialize)]
struct GraphframePresetBundle {
    format: String,
    version: u32,
    presets: Vec<PresetItem>,
}

fn slugify(s: &str) -> String {
    let out: String = s
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() {
                c.to_ascii_lowercase()
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = out.trim_matches('_');
    if trimmed.is_empty() {
        "preset".to_string()
    } else {
        trimmed.to_string()
    }
}

fn default_presets() -> Vec<PresetItem> {
    vec![
        mk("bi_ease", "Ease", "42% · 58%", "#E5ECF6", (0.42, 0.0, 0.58, 1.0), true),
        mk("bi_ease_out", "Ease Out", "0% · 58%", "#E5ECF6", (0.0, 0.0, 0.58, 1.0), true),
        mk("bi_ease_in", "Ease In", "42% · 0%", "#E5ECF6", (0.42, 0.0, 1.0, 1.0), false),
        mk("bi_cubic_io", "Cubic IO", "65% · 65%", "#E5ECF6", (0.65, 0.0, 0.35, 1.0), true),
        mk("bi_expo_out", "Expo Out", "16% · 100%", "#E5ECF6", (0.16, 1.0, 0.30, 1.0), true),
        mk("bi_quint_io", "Quint IO", "83% · 17%", "#E5ECF6", (0.83, 0.0, 0.17, 1.0), false),
        mk("bi_sharp_in", "Sharp In", "90% · 0%", "#E5ECF6", (0.90, 0.0, 1.0, 1.0), false),
        mk("bi_sharp_out", "Sharp Out", "0% · 90%", "#E5ECF6", (0.0, 0.0, 0.10, 1.0), false),
        mk("bi_snap", "Snap", "85% · 15%", "#E5ECF6", (0.85, 0.0, 0.15, 1.0), false),
        mk("bi_back_out", "Back Out", "34% · y 1.35", "#F5B82E", (0.34, 0.0, 0.64, 1.35), true),
        mk("bi_back_io", "Back IO", "y -0.3 · 1.3", "#F5B82E", (0.68, -0.35, 0.32, 1.35), false),
        mk("bi_linear", "Linear", "0% · 0%", "#E5ECF6", (0.0, 0.0, 1.0, 1.0), false),
    ]
}

fn mk(
    id: &str,
    name: &str,
    tag: &str,
    accent: &str,
    pts: (f64, f64, f64, f64),
    fav: bool,
) -> PresetItem {
    PresetItem {
        id: id.to_string(),
        name: name.to_string(),
        tag: tag.to_string(),
        accent_hex: accent.to_string(),
        category: None,
        bezier: CubicBezier::clamped(pts.0, pts.1, pts.2, pts.3),
        custom: None,
        parametric: None,
        is_builtin: true,
        is_favorite: fav,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filter_and_custom_preset_lifecycle() {
        let mut store = PresetStore::default();
        assert_eq!(store.query(PresetFilterTab::All, "").len(), 12);
        assert_eq!(store.query(PresetFilterTab::Mine, "").len(), 0);

        let added = store.add_custom("Hero Pop".into(), CubicBezier::clamped(0.2, 0.0, 0.4, 1.25));
        assert_eq!(added.accent_hex, "#F5B82E");
        assert_eq!(store.query(PresetFilterTab::Mine, "hero").len(), 1);

        assert!(!store.delete_custom("bi_ease"));
        assert!(store.delete_custom(&added.id));
        assert_eq!(store.query(PresetFilterTab::Mine, "").len(), 0);
    }

    #[test]
    fn import_export_graphframe_flow_and_neucurve() {
        let mut store = PresetStore::default();
        store.add_custom("Pop".into(), CubicBezier::clamped(0.2, 0.0, 0.4, 1.2));
        let exported = store.export_json(false);

        let mut target = PresetStore::default();
        let gf_count = target.import_from_str(&exported).expect("gf import");
        assert_eq!(gf_count, 1);

        let flow_raw = r#"[
            {"_id":"a","name":"Start M","value":[0,0,0.142,1]},
            {"_id":"b","name":"End N","value":[0.842,0,1,1]}
        ]"#;
        assert_eq!(target.import_from_str(flow_raw).expect("flow import"), 2);

        let neucurve_raw = r#"[
            {"name":"Snap","model":0,"params":{"p1x":0.2,"p1y":0.8,"p2x":0.8,"p2y":0.2}},
            {"name":"BounceEl","model":1,"params":{"amplitude":1.1,"frequency":2.4,"decay":5.5}},
            {"name":"Timeremap","model":4,"params":{"points":[
                {"x":0,"y":0,"cx1":0,"cy1":0,"cx2":0.05,"cy2":0.7},
                {"x":0.56,"y":1,"cx1":0.37,"cy1":1,"cx2":0.71,"cy2":0.98},
                {"x":1,"y":0,"cx1":0.91,"cy1":0.8,"cx2":1,"cy2":0}
            ]}}
        ]"#;
        assert_eq!(target.import_from_str(neucurve_raw).expect("neucurve import"), 3);
        let custom_item = target
            .items
            .iter()
            .find(|p| p.name == "Timeremap")
            .expect("Timeremap imported");
        assert_eq!(custom_item.custom.as_ref().map(|c| c.nodes.len()), Some(3));

        let elastic_item = target
            .items
            .iter()
            .find(|p| p.name == "BounceEl")
            .expect("BounceEl imported");
        assert!(elastic_item.parametric.is_some());

        let custom_id = custom_item.id.clone();
        let renamed = target
            .rename_preset(&custom_id, "Time Remap Hero".into())
            .expect("rename");
        assert_eq!(renamed.name, "Time Remap Hero");

        let colored = target
            .set_preset_color(&custom_id, "#EC4899".into())
            .expect("color");
        assert_eq!(colored.accent_hex, "#EC4899");

        let cat = target
            .set_preset_category(&custom_id, Some("Motion".into()))
            .expect("category");
        assert_eq!(cat.category.as_deref(), Some("Motion"));
        assert_eq!(target.query(PresetFilterTab::All, "motion").len(), 1);

        let dup = target.duplicate_preset(&custom_id).expect("duplicate");
        assert_eq!(dup.name, "Time Remap Hero Copy");
        assert_eq!(dup.category.as_deref(), Some("Motion"));
        assert!(!dup.is_builtin);

        let first_id = target.items[0].id.clone();
        let third_id = target.items[2].id.clone();
        assert!(target.move_preset(&first_id, &third_id));
        assert_eq!(target.items[2].id, first_id);
    }

    #[test]
    fn preset_colors_persist_across_reload() {
        let dir = std::env::temp_dir().join("kurv_test_preset_colors");
        let _ = fs::remove_dir_all(&dir);
        let path = dir.join("presets.json");

        let mut store = PresetStore::default();
        let builtin_id = store.items[0].id.clone();
        store.set_preset_color(&builtin_id, "#EF4444".into());
        let custom = store.add_custom("Blue Custom".into(), CubicBezier::default());
        store.set_preset_color(&custom.id, "#38BDF8".into());
        store.save(&path).unwrap();

        let reloaded = PresetStore::load_or_default(&path);
        let b_after = reloaded.items.iter().find(|p| p.id == builtin_id).unwrap();
        let c_after = reloaded.items.iter().find(|p| p.id == custom.id).unwrap();
        assert_eq!(b_after.accent_hex, "#EF4444");
        assert_eq!(c_after.accent_hex, "#38BDF8");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn add_parametric_preset_persists_and_loads() {
        let dir = std::env::temp_dir().join("kurv_test_param_preset");
        let _ = fs::remove_dir_all(&dir);
        let path = dir.join("presets.json");

        let mut store = PresetStore::default();
        let mut cfg = ParametricConfig::default();
        cfg.kind = ParametricKind::Bounce;
        cfg.direction = ParamDirection::InOut;
        cfg.bounce.bounces = 5;
        let saved = store.add_parametric("My Bounce".into(), cfg);
        assert_eq!(saved.name, "My Bounce");
        assert_eq!(saved.category.as_deref(), Some("Parametric"));
        assert_eq!(saved.tag, "Bounce · I/O");
        assert_eq!(saved.accent_hex, "#F5B82E");
        assert!(saved.parametric.is_some());
        assert!(!saved.is_builtin);
        store.save(&path).unwrap();

        let reloaded = PresetStore::load_or_default(&path);
        let found = reloaded.items.iter().find(|p| p.id == saved.id).unwrap();
        assert_eq!(found.parametric.as_ref().unwrap().bounce.bounces, 5);
        let _ = fs::remove_dir_all(&dir);
    }
}

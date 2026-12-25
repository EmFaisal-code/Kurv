use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const RAW_BUILTIN_PRESETS: &str = include_str!("motion_lab_presets.json");

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum MotionDirection {
    #[default]
    #[serde(alias = "intro")]
    Normal,
    #[serde(alias = "outro")]
    Reverse,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum MotionTimingMode {
    #[default]
    Layer,
    Marker,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum MotionOutputMode {
    #[default]
    Expression,
    Bake,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct AnimatorOptions {
    pub order_mode: String,
    pub based_on: u8,
    pub shape: u8,
    pub per_char_3d: bool,
    pub wiggly: bool,
    pub blur: f64,
}

impl Default for AnimatorOptions {
    fn default() -> Self {
        Self {
            order_mode: "forward".to_string(),
            based_on: 1,
            shape: 0,
            per_char_3d: false,
            wiggly: false,
            blur: 0.0,
        }
    }
}

impl AnimatorOptions {
    pub fn sanitized(mut self) -> Self {
        self.order_mode = match self.order_mode.as_str() {
            "reverse" | "center_out" | "random" => self.order_mode,
            _ => "forward".to_string(),
        };
        self.based_on = self.based_on.clamp(1, 4);
        self.shape = self.shape.min(6);
        self.blur = if self.blur.is_finite() {
            self.blur.clamp(0.0, 60.0)
        } else {
            0.0
        };
        self
    }
}

pub fn classify_bake_profile(base_cat: &str, template: &str, base_name: &str) -> &'static str {
    let t = template.to_ascii_lowercase();
    let n = base_name.to_ascii_lowercase();
    if base_cat == "textanimator" {
        if t == "overshoot_rise" || n.contains("overshoot") {
            "overshoot"
        } else if t == "wave_float" || n.contains("wave") {
            "wave"
        } else if t == "smooth_fade" || t == "tracking_expand" || n.contains("smooth") || n.contains("tracking") {
            "linear"
        } else {
            "bounce"
        }
    } else {
        "exact"
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct MotionParamDef {
    pub name: String,
    pub label: String,
    pub min: f64,
    pub max: f64,
    pub default: f64,
    pub step: f64,
    #[serde(default)]
    pub unit: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AnimatorPropDef {
    pub prop_type: String,
    #[serde(default)]
    pub axis: Option<String>,
    #[serde(default)]
    pub param: Option<String>,
    #[serde(default = "default_one")]
    pub param_sign: f64,
    #[serde(default)]
    pub value: Value,
}

fn default_one() -> f64 {
    1.0
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AnimatorDef {
    pub name: String,
    pub expression: String,
    #[serde(default)]
    pub props: Vec<AnimatorPropDef>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct MotionPresetRecord {
    pub uid: String,
    pub cat: String,
    #[serde(default)]
    pub base_cat: Option<String>,
    #[serde(default)]
    pub base_name: Option<String>,
    pub name: String,
    #[serde(default)]
    pub desc: String,
    #[serde(default)]
    pub targets: Vec<String>,
    #[serde(default)]
    pub blend_mode: Option<String>,
    #[serde(default = "default_order_mode")]
    pub order_mode: String,
    #[serde(default)]
    pub params: Vec<MotionParamDef>,
    #[serde(default)]
    pub saved_params: BTreeMap<String, f64>,
    #[serde(default)]
    pub animator_props: Vec<AnimatorPropDef>,
    #[serde(default)]
    pub animators: Vec<AnimatorDef>,
    #[serde(default)]
    pub template: String,
    #[serde(default)]
    pub is_custom: bool,
}

fn default_order_mode() -> String {
    "forward".to_string()
}

#[derive(Debug, Clone, Serialize)]
pub struct MotionPresetView {
    pub uid: String,
    pub cat: String,
    pub base_cat: String,
    pub base_name: String,
    pub name: String,
    pub desc: String,
    pub targets: Vec<String>,
    pub tags: String,
    pub blend_mode: Option<String>,
    pub order_mode: String,
    pub bake_support: String,
    pub params: Vec<MotionParamDef>,
    pub saved_params: BTreeMap<String, f64>,
    pub animator_props: Vec<AnimatorPropDef>,
    pub animators: Vec<AnimatorDef>,
    pub is_custom: bool,
    pub is_favorite: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct CompiledMotionPreset {
    pub uid: String,
    pub name: String,
    pub cat: String,
    pub base_cat: String,
    pub base_name: String,
    pub template_kind: String,
    pub order_mode: String,
    pub bake_profile: String,
    pub bake_support: String,
    pub direction: MotionDirection,
    pub timing_mode: MotionTimingMode,
    pub layer_fit_pct: f64,
    pub animator_options: AnimatorOptions,
    pub targets: Vec<String>,
    pub blend_mode: Option<String>,
    pub params: BTreeMap<String, f64>,
    pub expression: String,
    pub animator_props: Vec<AnimatorPropDef>,
    pub animators: Vec<AnimatorDef>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct MotionUserData {
    pub favorites: Vec<String>,
    pub recents: Vec<String>,
    pub custom_presets: Vec<MotionPresetRecord>,
    pub selected_uid: String,
    pub direction: MotionDirection,
    #[serde(default)]
    pub timing_mode: MotionTimingMode,
    #[serde(default = "default_fit_pct")]
    pub layer_fit_pct: f64,
    #[serde(default)]
    pub output_mode: MotionOutputMode,
    #[serde(default)]
    pub animator_options: AnimatorOptions,
    pub active_params: BTreeMap<String, f64>,
}

fn default_fit_pct() -> f64 {
    100.0
}

impl Default for MotionUserData {
    fn default() -> Self {
        Self {
            favorites: Vec::new(),
            recents: Vec::new(),
            custom_presets: Vec::new(),
            selected_uid: "textanimator:Bounce Drop".to_string(),
            direction: MotionDirection::Normal,
            timing_mode: MotionTimingMode::Layer,
            layer_fit_pct: 100.0,
            output_mode: MotionOutputMode::Expression,
            animator_options: AnimatorOptions::default(),
            active_params: BTreeMap::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct MotionLabSnapshot {
    pub direction: MotionDirection,
    pub timing_mode: MotionTimingMode,
    pub layer_fit_pct: f64,
    pub output_mode: MotionOutputMode,
    pub animator_options: AnimatorOptions,
    pub selected_uid: String,
    pub category_counts: BTreeMap<String, usize>,
    pub favorites: Vec<String>,
    pub recents: Vec<String>,
    pub presets: Vec<MotionPresetView>,
    pub active_params: BTreeMap<String, f64>,
    pub active_compiled: Option<CompiledMotionPreset>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SampledPresetInput {
    pub name: String,
    pub cat: Option<String>,
    pub layer_name: Option<String>,
    pub expression: String,
    #[serde(default)]
    pub targets: Vec<String>,
    #[serde(default)]
    pub animator_props: Vec<AnimatorPropDef>,
    #[serde(default)]
    pub animators: Vec<AnimatorDef>,
}

fn infer_param_unit(name: &str, label: &str) -> &'static str {
    let n = name.to_ascii_lowercase();
    let l = label.to_ascii_lowercase();
    if n.contains("delay") || n.contains("dur") || n.contains("time") || l.contains("stagger") {
        return "s";
    }
    if n.contains("freq") || l.contains("freq") || n.contains("hz") || n.contains("speed") {
        return "hz";
    }
    if n.contains("fps") {
        return "fps";
    }
    if n == "bpm" {
        return "bpm";
    }
    if n.contains("scale")
        || n.contains("overshoot")
        || n.contains("minop")
        || l.contains('%')
    {
        return "%";
    }
    if n.contains("rot") || l.contains("angle") {
        return "°";
    }
    if n.contains("pos") || n.contains("height") || n.contains("track") {
        return "px";
    }
    ""
}

pub fn builtin_motion_presets() -> &'static [MotionPresetRecord] {
    static CACHE: OnceLock<Vec<MotionPresetRecord>> = OnceLock::new();
    CACHE.get_or_init(|| {
        let mut items: Vec<MotionPresetRecord> =
            serde_json::from_str(RAW_BUILTIN_PRESETS).expect("valid motion_lab_presets.json");
        for item in &mut items {
            for p in &mut item.params {
                if p.unit.is_empty() {
                    p.unit = infer_param_unit(&p.name, &p.label).to_string();
                }
            }
        }
        items
    })
}

fn fmt_num(val: f64) -> String {
    let clean = if val.is_finite() { val } else { 0.0 };
    let rounded = (clean * 1000.0).round() / 1000.0;
    if (rounded - rounded.round()).abs() < 1e-6 {
        format!("{}", rounded.round() as i64)
    } else {
        let mut s = format!("{rounded:.3}");
        while s.ends_with('0') {
            s.pop();
        }
        if s.ends_with('.') {
            s.pop();
        }
        s
    }
}

pub struct MotionLabStore {
    pub data: MotionUserData,
}

impl MotionLabStore {
    pub fn load_or_default(path: &Path) -> Self {
        let mut data = match fs::read_to_string(path) {
            Ok(raw) => serde_json::from_str::<MotionUserData>(&raw).unwrap_or_default(),
            Err(_) => MotionUserData::default(),
        };
        data.animator_options = data.animator_options.sanitized();
        let builtins = builtin_motion_presets();
        let exists = |uid: &str| {
            data.custom_presets.iter().any(|p| p.uid == uid)
                || builtins.iter().any(|p| p.uid == uid)
        };

        data.favorites.retain(|u| exists(u));
        data.recents.retain(|u| exists(u));

        let mut fell_back = false;
        if data.selected_uid.is_empty() || !exists(&data.selected_uid) {
            if let Some(first) = builtins.first() {
                data.selected_uid = first.uid.clone();
                fell_back = true;
            }
        }
        let mut store = Self { data };
        store.sync_active_params_with_selected(fell_back);
        store
    }

    pub fn save(&self, path: &Path) -> std::io::Result<()> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let raw = serde_json::to_string_pretty(&self.data)?;
        fs::write(path, raw)
    }

    pub fn find_preset(&self, uid: &str) -> Option<MotionPresetRecord> {
        if let Some(c) = self.data.custom_presets.iter().find(|p| p.uid == uid) {
            return Some(c.clone());
        }
        builtin_motion_presets()
            .iter()
            .find(|p| p.uid == uid)
            .cloned()
    }

    fn sync_active_params_with_selected(&mut self, reset_to_preset: bool) {
        let Some(preset) = self.find_preset(&self.data.selected_uid) else {
            return;
        };
        if reset_to_preset || self.data.active_params.is_empty() {
            let mut next = BTreeMap::new();
            for p in &preset.params {
                let v = preset.saved_params.get(&p.name).copied().unwrap_or(p.default);
                next.insert(p.name.clone(), v);
            }
            self.data.active_params = next;
        } else {
            for p in &preset.params {
                self.data
                    .active_params
                    .entry(p.name.clone())
                    .or_insert_with(|| preset.saved_params.get(&p.name).copied().unwrap_or(p.default));
            }
        }
    }

    pub fn select_preset(&mut self, uid: &str) -> bool {
        if self.find_preset(uid).is_none() {
            return false;
        }
        self.data.selected_uid = uid.to_string();
        self.sync_active_params_with_selected(true);
        self.record_recent(uid);
        true
    }

    pub fn set_direction(&mut self, dir: MotionDirection) {
        self.data.direction = dir;
    }

    pub fn set_timing(&mut self, mode: MotionTimingMode, fit_pct: Option<f64>) {
        self.data.timing_mode = mode;
        if let Some(pct) = fit_pct {
            if pct.is_finite() {
                self.data.layer_fit_pct = pct.clamp(5.0, 100.0);
            }
        }
    }

    pub fn set_output_mode(&mut self, mode: MotionOutputMode) {
        self.data.output_mode = mode;
    }

    pub fn set_animator_options(&mut self, opts: AnimatorOptions) {
        self.data.animator_options = opts.sanitized();
    }

    pub fn set_param(&mut self, name: &str, value: f64) -> bool {
        if !value.is_finite() {
            return false;
        }
        let Some(preset) = self.find_preset(&self.data.selected_uid) else {
            return false;
        };
        if let Some(def) = preset.params.iter().find(|p| p.name == name) {
            let clamped = value.clamp(def.min, def.max);
            self.data.active_params.insert(name.to_string(), clamped);
            true
        } else {
            false
        }
    }

    pub fn reset_active_params(&mut self) {
        self.sync_active_params_with_selected(true);
    }

    pub fn toggle_favorite(&mut self, uid: &str) -> bool {
        if let Some(idx) = self.data.favorites.iter().position(|x| x == uid) {
            self.data.favorites.remove(idx);
            false
        } else {
            self.data.favorites.push(uid.to_string());
            true
        }
    }

    pub fn record_recent(&mut self, uid: &str) {
        self.data.recents.retain(|x| x != uid);
        self.data.recents.insert(0, uid.to_string());
        if self.data.recents.len() > 24 {
            self.data.recents.truncate(24);
        }
    }

    pub fn save_custom_from_current(&mut self, name: Option<&str>) -> Option<MotionPresetRecord> {
        let base = self.find_preset(&self.data.selected_uid)?;
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let uid = format!("custom:{ts}_{}", self.data.custom_presets.len() + 1);
        let clean_name = name
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| format!("{} Custom", base.name));

        let rec = MotionPresetRecord {
            uid: uid.clone(),
            cat: "custom".to_string(),
            base_cat: Some(base.base_cat.clone().unwrap_or_else(|| base.cat.clone())),
            base_name: Some(base.base_name.clone().unwrap_or_else(|| base.name.clone())),
            name: clean_name,
            desc: format!("Saved from {}", base.name),
            targets: base.targets.clone(),
            blend_mode: base.blend_mode.clone(),
            order_mode: self.data.animator_options.order_mode.clone(),
            params: base.params.clone(),
            saved_params: self.data.active_params.clone(),
            animator_props: base.animator_props.clone(),
            animators: base.animators.clone(),
            template: base.template.clone(),
            is_custom: true,
        };
        self.data.custom_presets.insert(0, rec.clone());
        self.data.selected_uid = uid;
        Some(rec)
    }

    pub fn save_sampled_preset(&mut self, input: SampledPresetInput) -> MotionPresetRecord {
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let uid = format!("custom:{ts}_{}", self.data.custom_presets.len() + 1);
        let base_cat = input.cat.unwrap_or_else(|| "motion".to_string());
        let targets = if input.targets.is_empty() {
            vec!["position".to_string()]
        } else {
            input.targets
        };
        let layer_desc = input
            .layer_name
            .map(|l| format!("Sampled from AE layer '{l}'"))
            .unwrap_or_else(|| "Sampled from AE layer".to_string());

        let rec = MotionPresetRecord {
            uid: uid.clone(),
            cat: "custom".to_string(),
            base_cat: Some(base_cat),
            base_name: Some(input.name.clone()),
            name: input.name,
            desc: layer_desc,
            targets,
            blend_mode: None,
            order_mode: "forward".to_string(),
            params: Vec::new(),
            saved_params: BTreeMap::new(),
            animator_props: input.animator_props,
            animators: input.animators,
            template: input.expression,
            is_custom: true,
        };
        self.data.custom_presets.insert(0, rec.clone());
        self.data.selected_uid = uid;
        self.data.active_params.clear();
        rec
    }

    pub fn delete_custom_preset(&mut self, uid: &str) -> bool {
        let before = self.data.custom_presets.len();
        self.data.custom_presets.retain(|p| p.uid != uid);
        if self.data.custom_presets.len() == before {
            return false;
        }
        self.data.favorites.retain(|f| f != uid);
        self.data.recents.retain(|r| r != uid);
        if self.data.selected_uid == uid {
            if let Some(first) = self
                .data
                .custom_presets
                .first()
                .or_else(|| builtin_motion_presets().first())
            {
                self.data.selected_uid = first.uid.clone();
                self.sync_active_params_with_selected(true);
            }
        }
        true
    }

    pub fn compile_preset(
        &self,
        uid: &str,
        overrides: Option<&BTreeMap<String, f64>>,
        dir: MotionDirection,
        timing_mode: MotionTimingMode,
        layer_fit_pct: f64,
    ) -> Option<CompiledMotionPreset> {
        let preset = self.find_preset(uid)?;
        let base_cat = preset
            .base_cat
            .clone()
            .unwrap_or_else(|| preset.cat.clone());
        let base_name = preset
            .base_name
            .clone()
            .unwrap_or_else(|| preset.name.clone());

        let mut param_vals = BTreeMap::new();
        for p in &preset.params {
            let v = overrides
                .and_then(|m| m.get(&p.name).copied())
                .or_else(|| {
                    if uid == self.data.selected_uid {
                        self.data.active_params.get(&p.name).copied()
                    } else {
                        None
                    }
                })
                .or_else(|| preset.saved_params.get(&p.name).copied())
                .unwrap_or(p.default);
            param_vals.insert(p.name.clone(), if v.is_finite() { v } else { p.default });
        }

        let fit = if layer_fit_pct.is_finite() {
            layer_fit_pct.clamp(5.0, 100.0)
        } else {
            100.0
        };
        let anim_opts = self.data.animator_options.clone().sanitized();
        let is_animator = base_cat == "textanimator"
            || preset.targets.iter().any(|t| t.eq_ignore_ascii_case("animator"));
        let effective_order = if is_animator {
            anim_opts.order_mode.clone()
        } else {
            preset.order_mode.clone()
        };

        let expression = compile_expression(
            &preset,
            &base_cat,
            dir,
            timing_mode,
            fit,
            &param_vals,
            &effective_order,
        );

        let resolved_animator_props = resolve_animator_props(&preset, &param_vals);
        let bake_profile = classify_bake_profile(&base_cat, &preset.template, &base_name).to_string();
        let bake_support = "exact".to_string();

        Some(CompiledMotionPreset {
            uid: preset.uid,
            name: preset.name,
            cat: preset.cat,
            base_cat,
            base_name,
            template_kind: preset.template,
            order_mode: effective_order,
            bake_profile,
            bake_support,
            direction: dir,
            timing_mode,
            layer_fit_pct: fit,
            animator_options: anim_opts,
            targets: preset.targets,
            blend_mode: preset.blend_mode,
            params: param_vals,
            expression,
            animator_props: resolved_animator_props,
            animators: preset.animators,
        })
    }

    pub fn snapshot(&self, cat_filter: &str, search: &str) -> MotionLabSnapshot {
        let builtins = builtin_motion_presets();
        let all_records: Vec<&MotionPresetRecord> = self
            .data
            .custom_presets
            .iter()
            .chain(builtins.iter())
            .collect();

        let mut counts = BTreeMap::new();
        counts.insert("all".to_string(), builtins.len());
        counts.insert("custom".to_string(), self.data.custom_presets.len());
        counts.insert("fav".to_string(), self.data.favorites.len());
        counts.insert("recent".to_string(), self.data.recents.len());
        for c in [
            "textanimator",
            "text",
            "motion",
            "physics",
            "transform",
            "effects",
            "glitch",
        ] {
            counts.insert(c.to_string(), builtins.iter().filter(|p| p.cat == c).count());
        }

        let q = search.trim().to_ascii_lowercase();
        let filter = if cat_filter.is_empty() { "all" } else { cat_filter };

        let to_view = |rec: &MotionPresetRecord| -> MotionPresetView {
            let base_cat = rec.base_cat.clone().unwrap_or_else(|| rec.cat.clone());
            let base_name = rec.base_name.clone().unwrap_or_else(|| rec.name.clone());
            let is_fav = self.data.favorites.iter().any(|f| f == &rec.uid);
            let is_anim = base_cat == "textanimator"
                || rec.targets.iter().any(|t| t.eq_ignore_ascii_case("animator"));
            let tags = if rec.is_custom && !rec.animators.is_empty() {
                if rec.animators.len() > 1 {
                    format!("{} animators", rec.animators.len())
                } else {
                    "animator".to_string()
                }
            } else {
                rec.targets.join(" · ")
            };
            MotionPresetView {
                uid: rec.uid.clone(),
                cat: rec.cat.clone(),
                base_cat,
                base_name,
                name: rec.name.clone(),
                desc: rec.desc.clone(),
                targets: rec.targets.clone(),
                tags,
                blend_mode: rec.blend_mode.clone(),
                order_mode: rec.order_mode.clone(),
                bake_support: if is_anim { "range" } else { "exact" }.to_string(),
                params: rec.params.clone(),
                saved_params: rec.saved_params.clone(),
                animator_props: rec.animator_props.clone(),
                animators: rec.animators.clone(),
                is_custom: rec.is_custom,
                is_favorite: is_fav,
            }
        };

        let mut presets = Vec::new();
        if filter == "recent" {
            for r_uid in &self.data.recents {
                if let Some(rec) = all_records.iter().find(|r| &r.uid == r_uid) {
                    presets.push(to_view(rec));
                }
            }
        } else {
            for rec in &all_records {
                let matches_cat = match filter {
                    "all" => true,
                    "custom" => rec.is_custom || rec.cat == "custom",
                    "fav" => self.data.favorites.iter().any(|f| f == &rec.uid),
                    other => rec.cat == other || rec.base_cat.as_deref() == Some(other),
                };
                if matches_cat {
                    presets.push(to_view(rec));
                }
            }
        }

        if !q.is_empty() {
            presets.retain(|p| {
                p.name.to_ascii_lowercase().contains(&q)
                    || p.desc.to_ascii_lowercase().contains(&q)
                    || p.tags.to_ascii_lowercase().contains(&q)
                    || p.cat.to_ascii_lowercase().contains(&q)
            });
        }

        let active_compiled = self.compile_preset(
            &self.data.selected_uid,
            None,
            self.data.direction,
            self.data.timing_mode,
            self.data.layer_fit_pct,
        );

        MotionLabSnapshot {
            direction: self.data.direction,
            timing_mode: self.data.timing_mode,
            layer_fit_pct: self.data.layer_fit_pct,
            output_mode: self.data.output_mode,
            animator_options: self.data.animator_options.clone().sanitized(),
            selected_uid: self.data.selected_uid.clone(),
            category_counts: counts,
            favorites: self.data.favorites.clone(),
            recents: self.data.recents.clone(),
            presets,
            active_params: self.data.active_params.clone(),
            active_compiled,
        }
    }
}

/// Bind dynamic UI parameter values directly into AE Text Animator properties.
fn resolve_animator_props(
    preset: &MotionPresetRecord,
    params: &BTreeMap<String, f64>,
) -> Vec<AnimatorPropDef> {
    if preset.animator_props.is_empty() {
        return Vec::new();
    }
    preset
        .animator_props
        .iter()
        .map(|ap| {
            let mut out = ap.clone();
            if let Some(param_name) = &ap.param {
                if let Some(&raw_val) = params.get(param_name) {
                    let signed = raw_val * ap.param_sign;
                    let pt = ap.prop_type.to_ascii_lowercase();
                    if pt.contains("pos") {
                        match ap.axis.as_deref() {
                            Some("x") => out.value = json!([signed, 0.0]),
                            Some("y") => out.value = json!([0.0, signed]),
                            Some("spiral") => out.value = json!([signed, -signed * 0.5]),
                            Some("shatter") => out.value = json!([signed * 0.7, -signed * 0.4]),
                            _ => out.value = json!([signed, signed]),
                        }
                    } else if pt.contains("scale") {
                        out.value = json!([signed, signed]);
                    } else {
                        out.value = json!(signed);
                    }
                }
            }
            out
        })
        .collect()
}

fn p_get(params: &BTreeMap<String, f64>, key: &str, fallback: f64) -> f64 {
    params.get(key).copied().unwrap_or(fallback)
}

fn timing_preamble(dir: MotionDirection, timing_mode: MotionTimingMode, fit_pct: f64) -> String {
    let fit_frac = (fit_pct / 100.0).clamp(0.05, 1.0);
    let base = format!(
        "var _fd = thisComp.frameDuration;\nvar _len = Math.max(_fd, outPoint - inPoint);\nvar _win = Math.max(_fd, _len * {fit_frac:.3});\n"
    );
    match (timing_mode, dir) {
        (MotionTimingMode::Layer, MotionDirection::Normal) => {
            format!("{base}var _start = inPoint;\nvar _end = inPoint + _win;")
        }
        (MotionTimingMode::Layer, MotionDirection::Reverse) => {
            format!("{base}var _end = outPoint;\nvar _start = outPoint - _win;")
        }
        (MotionTimingMode::Marker, MotionDirection::Normal) => format!(
            "{base}var _start = inPoint;\nvar _end = inPoint + _win;\ntry {{\n  if (marker.numKeys >= 1) {{\n    var _m1 = marker.key(1).time;\n    if (_m1 - inPoint <= _fd * 2 && marker.numKeys >= 2) {{\n      _start = _m1;\n      _end = Math.max(_start + _fd, marker.key(2).time);\n    }} else {{\n      _end = Math.max(_start + _fd, _m1);\n    }}\n    _win = Math.max(_fd, _end - _start);\n  }}\n}} catch(_em) {{}}"
        ),
        (MotionTimingMode::Marker, MotionDirection::Reverse) => format!(
            "{base}var _end = outPoint;\nvar _start = outPoint - _win;\ntry {{\n  if (marker.numKeys >= 1) {{\n    var _ml = marker.key(marker.numKeys).time;\n    if (outPoint - _ml <= _fd * 2 && marker.numKeys >= 2) {{\n      _end = _ml;\n      _start = Math.min(_end - _fd, marker.key(marker.numKeys - 1).time);\n    }} else {{\n      _start = Math.min(_end - _fd, _ml);\n    }}\n    _win = Math.max(_fd, _end - _start);\n  }}\n}} catch(_em) {{}}"
        ),
    }
}

fn animator_rank_code(order_mode: &str) -> &'static str {
    match order_mode {
        "reverse" => "var _rIdx = (textTotal > 1) ? ((textTotal - textIndex) / (textTotal - 1)) : 0;",
        "center_out" => "var _mid = (textTotal - 1) / 2;\nvar _rIdx = (_mid > 0) ? (Math.abs((textIndex - 1) - _mid) / _mid) : 0;",
        "random" => "seedRandom(textIndex, true);\nvar _rIdx = random(0, 1);",
        _ => "var _rIdx = (textTotal > 1) ? ((textIndex - 1) / (textTotal - 1)) : 0;",
    }
}

fn window_env_code(dir: MotionDirection, timing_mode: MotionTimingMode, fit_pct: f64, immediate: bool) -> String {
    let bounded = timing_mode == MotionTimingMode::Marker || fit_pct < 99.0;
    match dir {
        MotionDirection::Reverse => {
            if immediate {
                if bounded {
                    "var _inE = (time < _start || time > _end) ? 0 : (time < _start + Math.min(0.18, _win * 0.25) ? Math.max(0, (time - _start) / Math.min(0.18, _win * 0.25)) : 1);".to_string()
                } else {
                    "var _inE = (time > _end) ? 0 : 1;".to_string()
                }
            } else if bounded {
                "var _fade = Math.min(0.15, _win * 0.2);\nvar _inK = (time < _start || time > _end) ? 0 : Math.min(Math.min(1, (time - _start) / Math.max(_fd, _fade)), Math.min(1, (_end - time) / Math.max(_fd, _fade)));\nvar _inE = _inK * _inK * (3 - 2 * _inK);".to_string()
            } else {
                "var _inK = (time > _end) ? 0 : Math.min(1, (_end - time) / Math.max(_fd, Math.min(_win, 0.14)));\nvar _inE = _inK * _inK * (3 - 2 * _inK);".to_string()
            }
        }
        MotionDirection::Normal => {
            if immediate {
                if bounded {
                    "var _inE = (time < _start || time > _end) ? 0 : (time > _end - Math.min(0.18, _win * 0.25) ? Math.max(0, (_end - time) / Math.min(0.18, _win * 0.25)) : 1);".to_string()
                } else {
                    "var _inE = (time < _start) ? 0 : 1;".to_string()
                }
            } else if bounded {
                "var _fade = Math.min(0.15, _win * 0.2);\nvar _inK = (time < _start || time > _end) ? 0 : Math.min(Math.min(1, (time - _start) / Math.max(_fd, _fade)), Math.min(1, (_end - time) / Math.max(_fd, _fade)));\nvar _inE = _inK * _inK * (3 - 2 * _inK);".to_string()
            } else {
                "var _inK = (time < _start) ? 0 : Math.min(1, (time - _start) / Math.max(_fd, Math.min(_win, 0.14)));\nvar _inE = _inK * _inK * (3 - 2 * _inK);".to_string()
            }
        }
    }
}

fn compile_expression(
    preset: &MotionPresetRecord,
    _base_cat: &str,
    dir: MotionDirection,
    timing_mode: MotionTimingMode,
    fit_pct: f64,
    params: &BTreeMap<String, f64>,
    order_mode: &str,
) -> String {
    let pre = timing_preamble(dir, timing_mode, fit_pct);
    let rank = animator_rank_code(order_mode);
    let is_rev = dir == MotionDirection::Reverse;
    let bounded = timing_mode == MotionTimingMode::Marker || fit_pct < 99.0;
    // Exact time-reversed normalized progress _u in [0, 1]: Normal goes 0 -> 1, Reverse goes 1 -> 0
    let u_expr = if is_rev {
        "1 - Math.max(0, Math.min(1, (time - _start) / _win))"
    } else {
        "Math.max(0, Math.min(1, (time - _start) / _win))"
    };
    let el_expr = if is_rev {
        "Math.max(0, _end - time)"
    } else {
        "Math.max(0, time - _start)"
    };
    let wt_expr = if is_rev {
        "_start + _end - time"
    } else {
        "time"
    };

    match preset.template.as_str() {
        // ── 1. TEXT ANIMATORS ────────────────────────────────────────────────
        "bounce_spring" => {
            let delay = fmt_num(p_get(params, "delay", 0.03));
            let freq = fmt_num(p_get(params, "freq", 2.5));
            let decay = fmt_num(p_get(params, "decay", 4.5));
            format!(
                "{pre}\n{rank}\nvar _u = {u_expr};\nvar _sFrac = (textTotal > 1) ? Math.min(0.50, Math.max(0, ({delay} * (textTotal - 1)) / Math.max(0.15, _win))) : 0;\nvar _cp = (_u - _rIdx * _sFrac) / Math.max(0.10, 1 - _sFrac);\nif (_cp <= 0) {{\n  100;\n}} else if (_cp >= 1) {{\n  0;\n}} else {{\n  var _vt = _cp * 1.5;\n  var _tail = 1 - Math.pow(_cp, 5);\n  Math.max(-100, Math.min(100, 100 * Math.cos(_vt * {freq} * 2 * Math.PI) * Math.exp(-{decay} * _vt) * _tail));\n}}"
            )
        }
        "overshoot_rise" => {
            let delay = fmt_num(p_get(params, "delay", 0.03));
            let ovr = fmt_num(p_get(params, "overshoot", 30.0) / 100.0);
            format!(
                "{pre}\n{rank}\nvar _u = {u_expr};\nvar _sFrac = (textTotal > 1) ? Math.min(0.50, Math.max(0, ({delay} * (textTotal - 1)) / Math.max(0.15, _win))) : 0;\nvar _cp = (_u - _rIdx * _sFrac) / Math.max(0.10, 1 - _sFrac);\nif (_cp <= 0) {{\n  100;\n}} else if (_cp >= 1) {{\n  0;\n}} else if (_cp < 0.38) {{\n  var _q = _cp / 0.38;\n  var _e = _q * _q * (3 - 2 * _q);\n  Math.max(-100, Math.min(100, 100 * (1 - (1 + {ovr}) * _e)));\n}} else {{\n  var _el = (_cp - 0.38) / 0.62;\n  Math.max(-100, Math.min(100, -100 * {ovr} * Math.cos(_el * Math.PI * 2.5) * Math.exp(-4.5 * _el) * (1 - _el)));\n}}"
            )
        }
        "smooth_fade" => {
            let delay = fmt_num(p_get(params, "delay", 0.03));
            format!(
                "{pre}\n{rank}\nvar _u = {u_expr};\nvar _sFrac = (textTotal > 1) ? Math.min(0.50, Math.max(0, ({delay} * (textTotal - 1)) / Math.max(0.15, _win))) : 0;\nvar _cp = (_u - _rIdx * _sFrac) / Math.max(0.10, 1 - _sFrac);\nif (_cp <= 0) {{\n  100;\n}} else if (_cp >= 1) {{\n  0;\n}} else {{\n  var _e = _cp < 0.5 ? 2 * _cp * _cp : 1 - Math.pow(-2 * _cp + 2, 2) / 2;\n  (1 - _e) * 100;\n}}"
            )
        }
        "tracking_expand" => {
            let delay = fmt_num(p_get(params, "delay", 0.02));
            format!(
                "{pre}\n{rank}\nvar _u = {u_expr};\nvar _sFrac = (textTotal > 1) ? Math.min(0.45, Math.max(0, ({delay} * (textTotal - 1)) / Math.max(0.15, _win))) : 0;\nvar _cp = (_u - _rIdx * _sFrac) / Math.max(0.10, 1 - _sFrac);\nif (_cp <= 0) {{\n  100;\n}} else if (_cp >= 1) {{\n  0;\n}} else {{\n  Math.pow(1 - _cp, 3) * 100;\n}}"
            )
        }
        "wave_float" => {
            let delay = fmt_num(p_get(params, "delay", 0.08));
            let spd = fmt_num(p_get(params, "waveSpeed", 1.8));
            let env = window_env_code(dir, timing_mode, fit_pct, false);
            format!(
                "{pre}\n{rank}\n{env}\nvar _el = {el_expr};\nvar _off = _rIdx * Math.max(0, textTotal - 1) * {delay};\nMath.sin((_el - _off) * {spd} * Math.PI * 2) * 100 * _inE;"
            )
        }
        "gravity_drop" => {
            let delay = fmt_num(p_get(params, "delay", 0.03));
            format!(
                "{pre}\n{rank}\nvar _u = {u_expr};\nvar _sFrac = (textTotal > 1) ? Math.min(0.50, Math.max(0, ({delay} * (textTotal - 1)) / Math.max(0.15, _win))) : 0;\nvar _cp = (_u - _rIdx * _sFrac) / Math.max(0.10, 1 - _sFrac);\nif (_cp <= 0) {{\n  100;\n}} else if (_cp >= 1) {{\n  0;\n}} else if (_cp < 0.52) {{\n  var _q = _cp / 0.52;\n  (1 - _q * _q) * 100;\n}} else {{\n  var _el = (_cp - 0.52) / 0.48;\n  Math.max(-100, Math.min(100, 18 * Math.cos(_el * Math.PI * 3.5) * Math.exp(-5.5 * _el) * (1 - _el)));\n}}"
            )
        }
        "stutter_pop" => {
            let delay = fmt_num(p_get(params, "delay", 0.03));
            let spd = fmt_num(p_get(params, "speed", 18.0));
            format!(
                "{pre}\n{rank}\nvar _u = {u_expr};\nvar _sFrac = (textTotal > 1) ? Math.min(0.48, Math.max(0, ({delay} * (textTotal - 1)) / Math.max(0.15, _win))) : 0;\nvar _cp = (_u - _rIdx * _sFrac) / Math.max(0.10, 1 - _sFrac);\nif (_cp <= 0) {{\n  100;\n}} else if (_cp >= 1) {{\n  0;\n}} else if (_cp < 0.55) {{\n  (Math.floor((_cp / 0.55) * 0.35 * {spd}) % 2 === 0) ? 80 : 20;\n}} else {{\n  var _el = (_cp - 0.55) / 0.45;\n  Math.max(0, 20 * Math.exp(-6 * _el) * (1 - _el));\n}}"
            )
        }
        "jelly_pop" => {
            let delay = fmt_num(p_get(params, "delay", 0.03));
            let freq = fmt_num(p_get(params, "freq", 3.5));
            let decay = fmt_num(p_get(params, "decay", 4.5));
            format!(
                "{pre}\n{rank}\nvar _u = {u_expr};\nvar _sFrac = (textTotal > 1) ? Math.min(0.48, Math.max(0, ({delay} * (textTotal - 1)) / Math.max(0.15, _win))) : 0;\nvar _cp = (_u - _rIdx * _sFrac) / Math.max(0.10, 1 - _sFrac);\nif (_cp <= 0) {{\n  100;\n}} else if (_cp >= 1) {{\n  0;\n}} else {{\n  var _vt = _cp * 1.4;\n  var _tail = 1 - Math.pow(_cp, 4);\n  Math.max(-100, Math.min(100, 100 * Math.sin(_vt * {freq} * 2 * Math.PI) * Math.exp(-{decay} * _vt) * _tail));\n}}"
            )
        }
        "shatter_out" => {
            let delay = fmt_num(p_get(params, "delay", 0.03));
            format!(
                "{pre}\n{rank}\nvar _u = {u_expr};\nvar _sFrac = (textTotal > 1) ? Math.min(0.48, Math.max(0, ({delay} * (textTotal - 1)) / Math.max(0.15, _win))) : 0;\nvar _cp = (_u - _rIdx * _sFrac) / Math.max(0.10, 1 - _sFrac);\nif (_cp <= 0) {{\n  0;\n}} else if (_cp >= 1) {{\n  100;\n}} else {{\n  _cp * _cp * 100;\n}}"
            )
        }

        // ── 2. SOURCE TEXT ───────────────────────────────────────────────────
        "typewriter" => {
            let style = p_get(params, "cursorStyle", 1.0).round() as i64;
            let blink = fmt_num(p_get(params, "blinkHz", 2.5));
            let cursor_code = match style {
                1 => format!("var _cur = (Math.sin(time * {blink} * 2 * Math.PI) >= 0 && _p > 0 && _p < 1) ? \"|\" : \"\";\n_txt.substr(0, _n) + _cur;"),
                2 => format!("var _cur = (Math.sin(time * {blink} * 2 * Math.PI) >= 0 && _p > 0 && _p < 1) ? \"█\" : \"\";\n_txt.substr(0, _n) + _cur;"),
                _ => "_txt.substr(0, _n);".to_string(),
            };
            format!("{pre}\nvar _txt = \"\" + value;\nvar _p = {u_expr};\nvar _n = Math.round(_p * _txt.length);\n{cursor_code}")
        }
        "number_counter" => {
            let sv = fmt_num(p_get(params, "startVal", 0.0));
            let ev = fmt_num(p_get(params, "endVal", 1000.0));
            let dec = p_get(params, "decimals", 0.0).round().clamp(0.0, 4.0) as usize;
            format!("{pre}\nvar _u = {u_expr};\nvar _e = 1 - Math.pow(1 - _u, 3);\n({sv} + ({ev} - {sv}) * _e).toFixed({dec});")
        }
        "percentage" => {
            let pw = fmt_num(p_get(params, "easePower", 2.5).max(1.0));
            format!("{pre}\nvar _u = {u_expr};\nvar _e = 1 - Math.pow(1 - _u, {pw});\nMath.round(_e * 100) + \"%\";")
        }
        "text_decode" => {
            let fps = fmt_num(p_get(params, "scrambleFps", 24.0).max(1.0));
            format!(
                "{pre}\nvar _src = \"\" + value;\nvar _p = {u_expr};\nvar _keep = Math.round(_p * _src.length);\nvar _pool = \"01XYZ@#%$&\";\nvar _out = _src.substr(0, _keep);\nfor (var i = _keep; i < _src.length; i++) {{\n  if (_src[i] === \" \") {{ _out += \" \"; }}\n  else {{\n    seedRandom(Math.floor(({el_expr}) * {fps}) + i * 13, true);\n    _out += _pool.charAt(Math.floor(random(0, _pool.length)));\n  }}\n}}\n_out;"
            )
        }
        "word_by_word" => {
            let pw = fmt_num(p_get(params, "easePower", 1.0).max(1.0));
            format!(
                "{pre}\nvar _txt = \"\" + value;\nvar _words = _txt.split(\" \");\nvar _u = {u_expr};\nvar _e = 1 - Math.pow(1 - _u, {pw});\nvar _n = Math.round(_e * _words.length);\n_words.slice(0, _n).join(\" \");"
            )
        }
        "currency_counter" => {
            let ev = fmt_num(p_get(params, "endVal", 10000.0));
            let sym = match p_get(params, "prefix", 1.0).round() as i64 {
                2 => "€",
                3 => "£",
                _ => "$",
            };
            format!(
                "{pre}\nvar _u = {u_expr};\nvar _e = 1 - Math.pow(1 - _u, 3);\nvar _val = Math.round(_e * {ev});\nvar _str = Math.abs(_val).toString();\nvar _res = \"\";\nfor (var i = _str.length - 1, c = 0; i >= 0; i--, c++) {{\n  if (c > 0 && c % 3 === 0) _res = \",\" + _res;\n  _res = _str[i] + _res;\n}}\n(_val < 0 ? \"-\" : \"\") + \"{sym}\" + _res;"
            )
        }
        "bounce_counter" => {
            let ev = fmt_num(p_get(params, "endVal", 500.0));
            let ovr = fmt_num(p_get(params, "overshoot", 25.0) / 100.0);
            format!(
                "{pre}\nvar _u = {u_expr};\nvar _f = 0;\nif (_u < 0.45) {{ var _q = _u / 0.45; _f = (1 + {ovr}) * (_q * _q * (3 - 2 * _q)); }}\nelse {{ var _el = (_u - 0.45) / 0.55; _f = 1 + {ovr} * Math.cos(_el * Math.PI * 3) * Math.exp(-4.5 * _el) * (1 - _el); }}\nMath.round({ev} * _f).toString();"
            )
        }
        "countdown_timer" => {
            let tot = fmt_num(p_get(params, "totalSec", 60.0).max(1.0));
            format!(
                "{pre}\nvar _u = {u_expr};\nvar _rem = Math.max(0, Math.ceil({tot} * (1 - _u)));\nvar _mn = Math.floor(_rem / 60);\nvar _sc = _rem % 60;\n(_mn < 10 ? \"0\" : \"\") + _mn + \":\" + (_sc < 10 ? \"0\" : \"\") + _sc;"
            )
        }
        "stopwatch" => {
            let stop_at = fmt_num(p_get(params, "stopAt", 10.0).max(0.5));
            format!(
                "{pre}\nvar _d = {stop_at} * ({u_expr});\nvar _mn = Math.floor(_d / 60);\nvar _sc = Math.floor(_d % 60);\nvar _ms = Math.floor((_d % 1) * 100);\n(_mn < 10 ? \"0\" : \"\") + _mn + \":\" + (_sc < 10 ? \"0\" : \"\") + _sc + \".\" + (_ms < 10 ? \"0\" : \"\") + _ms;"
            )
        }
        "redacted_reveal" => {
            let sym = match p_get(params, "symbol", 1.0).round() as i64 {
                2 => "*",
                3 => "/",
                4 => "&",
                _ => "#",
            };
            format!(
                "{pre}\nvar _src = \"\" + value;\nvar _keep = Math.round(({u_expr}) * _src.length);\nvar _out = \"\";\nfor (var i = 0; i < _src.length; i++) {{\n  if (_src[i] === \" \") _out += \" \";\n  else if (i < _keep) _out += _src[i];\n  else _out += \"{sym}\";\n}}\n_out;"
            )
        }
        "slot_machine" => {
            let fps = fmt_num(p_get(params, "spinFps", 22.0).max(1.0));
            format!(
                "{pre}\nvar _src = \"\" + value;\nvar _keep = Math.round(({u_expr}) * _src.length);\nvar _reel = \"ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789\";\nvar _out = _src.substr(0, _keep);\nfor (var i = _keep; i < _src.length; i++) {{\n  if (_src[i] === \" \") {{ _out += \" \"; }}\n  else {{ _out += _reel.charAt((Math.floor(({el_expr}) * {fps}) + i * 7) % _reel.length); }}\n}}\n_out;"
            )
        }
        "ellipsis_loader" => {
            let spd = fmt_num(p_get(params, "speed", 3.0).max(0.2));
            let n_expr = if is_rev {
                format!("3 - (Math.floor(Math.max(0, time - _start) * {spd}) % 4)")
            } else {
                format!("Math.floor(Math.max(0, time - _start) * {spd}) % 4")
            };
            format!(
                "{pre}\nvar _base = \"\" + value;\nvar _n = {n_expr};\nvar _dots = \"\";\nfor (var i = 0; i < _n; i++) _dots += \".\";\n_base + _dots;"
            )
        }

        // ── 3. MOTION ────────────────────────────────────────────────────────
        "wiggle_clean" => {
            let freq = fmt_num(p_get(params, "freq", 3.0));
            let amp = fmt_num(p_get(params, "amp", 28.0));
            let env = window_env_code(dir, timing_mode, fit_pct, false);
            format!(
                "{pre}\n{env}\nvar _w = wiggle({freq}, {amp}, 1, 0.5, {wt_expr});\nif (value instanceof Array) {{\n  var _o = [];\n  for (var i = 0; i < value.length; i++) _o.push(value[i] + (_w[i] - value[i]) * _inE);\n  _o;\n}} else {{\n  value + (_w - value) * _inE;\n}}"
            )
        }
        "impact_shake" => {
            let freq = fmt_num(p_get(params, "freq", 14.0));
            let amp = fmt_num(p_get(params, "amp", 45.0));
            let decay = fmt_num(p_get(params, "decay", 4.0));
            let env = window_env_code(dir, timing_mode, fit_pct, true);
            format!(
                "{pre}\n{env}\nvar _el = {el_expr};\nvar _a = {amp} * Math.exp(-{decay} * _el) * _inE;\nwiggle({freq}, _a, 1, 0.5, {wt_expr});"
            )
        }
        "float_hover" => {
            let freq = fmt_num(p_get(params, "freq", 0.8));
            let amp = fmt_num(p_get(params, "amp", 22.0));
            let env = window_env_code(dir, timing_mode, fit_pct, false);
            format!(
                "{pre}\n{env}\nvar _el = {el_expr};\nvar _s = Math.sin(_el * {freq} * Math.PI * 2) * {amp} * _inE;\nif (value instanceof Array) {{\n  value.length > 2 ? [value[0], value[1] + _s, value[2]] : [value[0], value[1] + _s];\n}} else {{\n  value + _s;\n}}"
            )
        }
        "wiggle_x" => {
            let freq = fmt_num(p_get(params, "freq", 3.5));
            let amp = fmt_num(p_get(params, "amp", 35.0));
            let env = window_env_code(dir, timing_mode, fit_pct, false);
            format!(
                "{pre}\n{env}\nvar _w = wiggle({freq}, {amp}, 1, 0.5, {wt_expr});\nvar _dx = (_w[0] - value[0]) * _inE;\nvalue.length > 2 ? [value[0] + _dx, value[1], value[2]] : [value[0] + _dx, value[1]];"
            )
        }
        "wiggle_y" => {
            let freq = fmt_num(p_get(params, "freq", 3.5));
            let amp = fmt_num(p_get(params, "amp", 35.0));
            let env = window_env_code(dir, timing_mode, fit_pct, false);
            format!(
                "{pre}\n{env}\nvar _w = wiggle({freq}, {amp}, 1, 0.5, {wt_expr});\nvar _dy = (_w[1] - value[1]) * _inE;\nvalue.length > 2 ? [value[0], value[1] + _dy, value[2]] : [value[0], value[1] + _dy];"
            )
        }
        "wiggle_jumpy" => {
            let fps = fmt_num(p_get(params, "fps", 8.0).max(1.0));
            let freq = fmt_num(p_get(params, "freq", 4.0));
            let amp = fmt_num(p_get(params, "amp", 32.0));
            let env = window_env_code(dir, timing_mode, fit_pct, false);
            format!(
                "posterizeTime({fps});\n{pre}\n{env}\nvar _w = wiggle({freq}, {amp}, 1, 0.5, {wt_expr});\nif (value instanceof Array) {{\n  var _o = [];\n  for (var i = 0; i < value.length; i++) _o.push(value[i] + (_w[i] - value[i]) * _inE);\n  _o;\n}} else {{\n  value + (_w - value) * _inE;\n}}"
            )
        }
        "wiggle_grid" => {
            let freq = fmt_num(p_get(params, "freq", 4.0));
            let grid = fmt_num(p_get(params, "gridSize", 24.0).max(1.0));
            let env = window_env_code(dir, timing_mode, fit_pct, false);
            format!(
                "{pre}\n{env}\nvar _w = wiggle({freq}, {grid} * 2, 1, 0.5, {wt_expr});\nvar _gx = Math.round((_w[0] - value[0]) / {grid}) * {grid} * _inE;\nvar _gy = Math.round((_w[1] - value[1]) / {grid}) * {grid} * _inE;\nvalue.length > 2 ? [value[0] + _gx, value[1] + _gy, value[2]] : [value[0] + _gx, value[1] + _gy];"
            )
        }
        "handheld_cam" => {
            let spd = fmt_num(p_get(params, "speed", 1.0));
            let amp = fmt_num(p_get(params, "amp", 24.0));
            let env = window_env_code(dir, timing_mode, fit_pct, false);
            format!(
                "{pre}\n{env}\nvar _slow = wiggle(0.7 * {spd}, {amp}, 1, 0.5, {wt_expr});\nvar _fast = wiggle(3.8 * {spd}, {amp} * 0.22, 1, 0.5, {wt_expr});\nif (value instanceof Array) {{\n  var _o = [];\n  for (var i = 0; i < value.length; i++) _o.push(value[i] + ((_slow[i] - value[i]) + (_fast[i] - value[i])) * _inE);\n  _o;\n}} else {{\n  value + ((_slow - value) + (_fast - value)) * 0.25 * _inE;\n}}"
            )
        }
        "friction_slide" => {
            let dist = fmt_num(p_get(params, "distance", -260.0));
            let fric = fmt_num(p_get(params, "friction", 5.0).max(0.5));
            format!(
                "{pre}\nvar _u = {u_expr};\nvar _rem = Math.exp(-{fric} * _u) * (1 - _u);\nvar _dx = {dist} * _rem;\nvalue.length > 2 ? [value[0] + _dx, value[1], value[2]] : [value[0] + _dx, value[1]];"
            )
        }
        "wind_sway" => {
            let spd = fmt_num(p_get(params, "speed", 1.1));
            let amp = fmt_num(p_get(params, "amp", 18.0));
            let env = window_env_code(dir, timing_mode, fit_pct, false);
            format!(
                "{pre}\n{env}\nvar _el = {el_expr};\nvar _sw = (Math.sin(_el * {spd} * 2.1) * 0.65 + Math.sin(_el * {spd} * 4.7 + 1.2) * 0.35) * {amp} * _inE;\nif (value instanceof Array) {{\n  value.length > 2 ? [value[0] + _sw * 1.4, value[1], value[2]] : [value[0] + _sw * 1.4, value[1]];\n}} else {{\n  value + _sw;\n}}"
            )
        }

        // ── 4. PHYSICS ───────────────────────────────────────────────────────
        "auto_bounce" => {
            let amp = fmt_num(p_get(params, "amp", 140.0));
            let freq = fmt_num(p_get(params, "freq", 2.5));
            let decay = fmt_num(p_get(params, "decay", 2.8));
            let env = window_env_code(dir, timing_mode, fit_pct, true);
            format!(
                "{pre}\n{env}\nvar _el = {el_expr};\nvar _dy = -Math.abs(Math.sin(_el * {freq} * Math.PI)) * {amp} * Math.exp(-{decay} * _el) * _inE;\nvalue.length > 2 ? [value[0], value[1] + _dy, value[2]] : [value[0], value[1] + _dy];"
            )
        }
        "squash_stretch" => {
            let amp = fmt_num(p_get(params, "amp", 32.0) / 100.0);
            let freq = fmt_num(p_get(params, "freq", 3.5));
            let decay = fmt_num(p_get(params, "decay", 3.8));
            let env = window_env_code(dir, timing_mode, fit_pct, true);
            format!(
                "{pre}\n{env}\nvar _el = {el_expr};\nvar _w = Math.sin(_el * {freq} * Math.PI * 2) * {amp} * Math.exp(-{decay} * _el) * _inE;\nvar _fx = Math.max(0.05, 1 + _w);\nvar _fy = Math.max(0.05, 1 - _w);\nvalue.length > 2 ? [value[0] * _fx, value[1] * _fy, value[2]] : [value[0] * _fx, value[1] * _fy];"
            )
        }
        "pendulum_swing" => {
            let amp = fmt_num(p_get(params, "amp", 38.0));
            let freq = fmt_num(p_get(params, "freq", 1.6));
            let decay = fmt_num(p_get(params, "decay", 1.8));
            let env = window_env_code(dir, timing_mode, fit_pct, true);
            format!(
                "{pre}\n{env}\nvar _el = {el_expr};\nvalue + Math.sin(_el * {freq} * Math.PI * 2) * {amp} * Math.exp(-{decay} * _el) * _inE;"
            )
        }
        "elastic_overshoot" => {
            let amp = fmt_num(p_get(params, "amp", -140.0));
            let freq = fmt_num(p_get(params, "freq", 3.0));
            let decay = fmt_num(p_get(params, "decay", 4.2));
            format!(
                "{pre}\nvar _u = {u_expr};\nvar _vt = _u * 1.5;\nvar _k = Math.cos(_vt * {freq} * Math.PI * 2) * Math.exp(-{decay} * _vt) * (1 - Math.pow(_u, 5));\nvar _d = {amp} * _k;\nif (value instanceof Array) {{\n  value.length > 2 ? [value[0], value[1] + _d, value[2]] : [value[0], value[1] + _d];\n}} else {{\n  value + _d * 0.45;\n}}"
            )
        }
        "arrive_settle" => {
            let amp = fmt_num(p_get(params, "amp", -220.0));
            let ovr = fmt_num(p_get(params, "overshoot", 18.0) / 100.0);
            format!(
                "{pre}\nvar _u = {u_expr};\nvar _k = 0;\nif (_u < 0.42) {{ var _q = _u / 0.42; _k = 1 - (1 + {ovr}) * (_q * _q * (3 - 2 * _q)); }}\nelse {{ var _el = (_u - 0.42) / 0.58; _k = -{ovr} * Math.cos(_el * Math.PI * 2.5) * Math.exp(-4.5 * _el) * (1 - _el); }}\nif (value instanceof Array) {{\n  value.length > 2 ? [value[0] + {amp} * _k, value[1], value[2]] : [value[0] + {amp} * _k, value[1]];\n}} else {{\n  value + {amp} * _k * 0.25;\n}}"
            )
        }
        "whip_settle" => {
            let amp = fmt_num(p_get(params, "amp", 90.0));
            let freq = fmt_num(p_get(params, "freq", 4.0));
            format!(
                "{pre}\nvar _u = {u_expr};\nvar _k = _u < 0.26 ? (1 - Math.pow(_u / 0.26, 2)) : -0.24 * Math.sin(((_u - 0.26) / 0.74) * {freq} * Math.PI) * Math.exp(-4.5 * ((_u - 0.26) / 0.74)) * (1 - _u);\nvar _d = {amp} * _k;\nif (value instanceof Array) {{\n  value.length > 2 ? [value[0] + _d * 2.2, value[1], value[2]] : [value[0] + _d * 2.2, value[1]];\n}} else {{\n  value + _d;\n}}"
            )
        }
        "anticipation" => {
            let amp = fmt_num(p_get(params, "amp", 180.0));
            let pull = fmt_num(p_get(params, "pullback", 28.0) / 100.0);
            format!(
                "{pre}\nvar _u = {u_expr};\nvar _k = _u < 0.32 ? (1 + {pull} * Math.sin((_u / 0.32) * Math.PI)) : Math.pow(1 - (_u - 0.32) / 0.68, 3);\nvar _d = {amp} * _k;\nif (value instanceof Array) {{\n  value.length > 2 ? [value[0] + _d, value[1], value[2]] : [value[0] + _d, value[1]];\n}} else {{\n  value + _d * 0.35;\n}}"
            )
        }
        "inertial_key_bounce" => {
            let amp = fmt_num(p_get(params, "amp", 8.0) / 100.0);
            let freq = fmt_num(p_get(params, "freq", 2.5));
            let decay = fmt_num(p_get(params, "decay", 4.5));
            if is_rev {
                format!(
                    "var _n = 0;\nif (numKeys > 0) {{\n  _n = nearestKey(time).index;\n  if (key(_n).time < time) _n++;\n}}\nif (_n <= 0 || _n > numKeys) {{\n  value;\n}} else {{\n  var _t = key(_n).time - time;\n  if (_t > 0 && _t < 1.5) {{\n    var _v = velocityAtTime(key(_n).time + thisComp.frameDuration / 10);\n    value - _v * {amp} * Math.sin({freq} * _t * 2 * Math.PI) / Math.exp({decay} * _t);\n  }} else {{\n    value;\n  }}\n}}"
                )
            } else {
                format!(
                    "var _n = 0;\nif (numKeys > 0) {{\n  _n = nearestKey(time).index;\n  if (key(_n).time > time) _n--;\n}}\nif (_n <= 0) {{\n  value;\n}} else {{\n  var _t = time - key(_n).time;\n  if (_t > 0 && _t < 1.5) {{\n    var _v = velocityAtTime(key(_n).time - thisComp.frameDuration / 10);\n    value + _v * {amp} * Math.sin({freq} * _t * 2 * Math.PI) / Math.exp({decay} * _t);\n  }} else {{\n    value;\n  }}\n}}"
                )
            }
        }

        // ── 5. TRANSFORM ─────────────────────────────────────────────────────
        "pop_in" => {
            let ovr = fmt_num(p_get(params, "overshoot", 28.0) / 100.0);
            let freq = fmt_num(p_get(params, "freq", 3.0));
            let decay = fmt_num(p_get(params, "decay", 5.5));
            format!(
                "{pre}\nvar _u = {u_expr};\nif (_u <= 0) {{\n  value * 0;\n}} else if (_u < 0.35) {{\n  var _q = _u / 0.35;\n  var _e = _q * _q * (3 - 2 * _q);\n  value * ((1 + {ovr}) * _e);\n}} else if (_u >= 1) {{\n  value;\n}} else {{\n  var _el = (_u - 0.35) / 0.65;\n  var _tail = 1 - Math.pow(_el, 3);\n  var _f = 1 + {ovr} * Math.cos(_el * {freq} * Math.PI * 2) * Math.exp(-{decay} * _el) * _tail;\n  value * Math.max(0.01, _f);\n}}"
            )
        }
        "heartbeat" => {
            let bpm = fmt_num(p_get(params, "bpm", 75.0));
            let amp = fmt_num(p_get(params, "amp", 22.0) / 100.0);
            let env = window_env_code(dir, timing_mode, fit_pct, false);
            format!(
                "{pre}\n{env}\nvar _el = {el_expr};\nvar _tb = (_el * {bpm} / 60) % 1;\nvar _b1 = Math.pow(Math.max(0, Math.sin(_tb * Math.PI)), 10);\nvar _b2 = Math.pow(Math.max(0, Math.sin(((_tb + 0.22) % 1) * Math.PI)), 12) * 0.6;\nvar _f = 1 + Math.max(_b1, _b2) * {amp} * _inE;\nvalue * _f;"
            )
        }
        "spin_loop" => {
            let spd = fmt_num(p_get(params, "speed", 120.0));
            let span_el = if bounded {
                "Math.max(0, Math.min(_win, time - _start))"
            } else {
                "Math.max(0, time - _start)"
            };
            let sign = if is_rev { "-" } else { "+" };
            format!("{pre}\nvar _el = {span_el};\nvalue {sign} _el * {spd};")
        }
        "orbit_path" => {
            let r = fmt_num(p_get(params, "radius", 90.0));
            let spd = fmt_num(p_get(params, "speed", 0.8));
            let env = window_env_code(dir, timing_mode, fit_pct, false);
            format!(
                "{pre}\n{env}\nvar _a = ({el_expr}) * {spd} * Math.PI * 2;\nvar _dx = Math.cos(_a) * {r} * _inE;\nvar _dy = Math.sin(_a) * {r} * _inE;\nvalue.length > 2 ? [value[0] + _dx, value[1] + _dy, value[2]] : [value[0] + _dx, value[1] + _dy];"
            )
        }
        "figure8_path" => {
            let r = fmt_num(p_get(params, "radius", 110.0));
            let spd = fmt_num(p_get(params, "speed", 0.7));
            let env = window_env_code(dir, timing_mode, fit_pct, false);
            format!(
                "{pre}\n{env}\nvar _a = ({el_expr}) * {spd} * Math.PI * 2;\nvar _dx = Math.sin(_a) * {r} * _inE;\nvar _dy = Math.sin(_a * 2) * ({r} * 0.5) * _inE;\nvalue.length > 2 ? [value[0] + _dx, value[1] + _dy, value[2]] : [value[0] + _dx, value[1] + _dy];"
            )
        }
        "breathing" => {
            let rate = fmt_num(p_get(params, "rate", 0.5));
            let amt = fmt_num(p_get(params, "amount", 12.0));
            let env = window_env_code(dir, timing_mode, fit_pct, false);
            format!(
                "{pre}\n{env}\nvar _el = {el_expr};\nvar _br = (0.5 - 0.5 * Math.cos(_el * {rate} * Math.PI * 2)) * _inE;\nif (value instanceof Array) {{\n  var _f = 1 + _br * ({amt} / 100);\n  value * _f;\n}} else {{\n  value + _br * {amt};\n}}"
            )
        }
        "scale_pulse" => {
            let freq = fmt_num(p_get(params, "freq", 1.6));
            let amp = fmt_num(p_get(params, "amp", 18.0) / 100.0);
            let env = window_env_code(dir, timing_mode, fit_pct, false);
            format!(
                "{pre}\n{env}\nvar _el = {el_expr};\nvar _p = Math.pow(Math.max(0, Math.sin(_el * {freq} * Math.PI)), 4);\nvalue * (1 + _p * {amp} * _inE);"
            )
        }
        "jelly_loop" => {
            let freq = fmt_num(p_get(params, "freq", 2.2));
            let amp = fmt_num(p_get(params, "amp", 18.0) / 100.0);
            let env = window_env_code(dir, timing_mode, fit_pct, false);
            format!(
                "{pre}\n{env}\nvar _el = {el_expr};\nvar _w = Math.sin(_el * {freq} * Math.PI * 2) * {amp} * _inE;\nvar _fx = Math.max(0.05, 1 + _w);\nvar _fy = Math.max(0.05, 1 - _w);\nvalue.length > 2 ? [value[0] * _fx, value[1] * _fy, value[2]] : [value[0] * _fx, value[1] * _fy];"
            )
        }

        // ── 6. EFFECTS ───────────────────────────────────────────────────────
        "smooth_opacity" => {
            let pw = fmt_num(p_get(params, "easePower", 2.0).max(1.0));
            format!("{pre}\nvar _u = {u_expr};\nvar _e = 1 - Math.pow(1 - _u, {pw});\nMath.max(0, Math.min(100, value * _e));")
        }
        "auto_fade" => {
            let fp = fmt_num((p_get(params, "fadePct", 25.0) / 100.0).clamp(0.05, 0.45));
            let f_expr = if is_rev {
                "1 - Math.min(_fIn, _fOut)"
            } else {
                "Math.min(_fIn, _fOut)"
            };
            format!(
                "{pre}\nvar _fw = Math.max(_fd, _len * {fp});\nvar _fIn = Math.max(0, Math.min(1, (time - inPoint) / _fw));\nvar _fOut = Math.max(0, Math.min(1, (outPoint - time) / _fw));\nMath.max(0, Math.min(100, value * ({f_expr})));"
            )
        }
        "pulse_wave" => {
            let freq = fmt_num(p_get(params, "freq", 1.5));
            let amp = fmt_num(p_get(params, "amp", 35.0));
            let env = window_env_code(dir, timing_mode, fit_pct, false);
            format!(
                "{pre}\n{env}\nvar _el = {el_expr};\nvar _s = Math.sin(_el * {freq} * Math.PI * 2) * _inE;\nif (value instanceof Array) {{\n  var _f = Math.max(0.05, 1 + _s * ({amp} / 100));\n  value * _f;\n}} else {{\n  value + _s * {amp};\n}}"
            )
        }
        "square_wave" => {
            let freq = fmt_num(p_get(params, "freq", 2.0));
            let amp = fmt_num(p_get(params, "amp", 30.0));
            let duty = fmt_num((p_get(params, "duty", 50.0) / 100.0).clamp(0.05, 0.95));
            let env = window_env_code(dir, timing_mode, fit_pct, false);
            format!(
                "{pre}\n{env}\nvar _el = {el_expr};\nvar _sq = (((_el * {freq}) % 1) < {duty} ? 1 : -1) * _inE;\nif (value instanceof Array) {{\n  value * Math.max(0.05, 1 + _sq * ({amp} / 100));\n}} else {{\n  value + _sq * {amp};\n}}"
            )
        }
        "triangle_wave" => {
            let freq = fmt_num(p_get(params, "freq", 1.5));
            let amp = fmt_num(p_get(params, "amp", 35.0));
            let env = window_env_code(dir, timing_mode, fit_pct, false);
            format!(
                "{pre}\n{env}\nvar _ph = (({el_expr}) * {freq}) % 1;\nvar _tri = (_ph < 0.5 ? (_ph * 4 - 1) : (3 - _ph * 4)) * _inE;\nif (value instanceof Array) {{\n  value.length > 2 ? [value[0], value[1] + _tri * {amp}, value[2]] : [value[0], value[1] + _tri * {amp}];\n}} else {{\n  value + _tri * {amp};\n}}"
            )
        }
        "sawtooth_wave" => {
            let freq = fmt_num(p_get(params, "freq", 1.5));
            let amp = fmt_num(p_get(params, "amp", 45.0));
            let env = window_env_code(dir, timing_mode, fit_pct, false);
            format!(
                "{pre}\n{env}\nvar _ph = (({el_expr}) * {freq}) % 1;\nvar _saw = (_ph * 2 - 1) * _inE;\nif (value instanceof Array) {{\n  value.length > 2 ? [value[0] + _saw * {amp}, value[1], value[2]] : [value[0] + _saw * {amp}, value[1]];\n}} else {{\n  value + _saw * {amp};\n}}"
            )
        }

        // ── 7. GLITCH ────────────────────────────────────────────────────────
        "glitch_snap" => {
            let intensity = fmt_num(p_get(params, "intensity", 40.0));
            let fps = fmt_num(p_get(params, "fps", 14.0).max(1.0));
            let env = window_env_code(dir, timing_mode, fit_pct, true);
            format!(
                "{pre}\n{env}\nvar _seg = Math.floor(({el_expr}) * {fps});\nseedRandom(_seg, true);\nvar _hit = (random(0, 1) > 0.60) ? 1 : 0;\nvar _rx = random(-1, 1) * {intensity} * _hit * _inE;\nvar _ry = random(-0.45, 0.45) * {intensity} * _hit * _inE;\nif (value instanceof Array) {{\n  value.length > 2 ? [value[0] + _rx, value[1] + _ry, value[2]] : [value[0] + _rx, value[1] + _ry];\n}} else {{\n  value + _rx * 0.5;\n}}"
            )
        }
        "strobe_flicker" => {
            let freq = fmt_num(p_get(params, "freq", 12.0).max(1.0));
            let min_op = fmt_num(p_get(params, "minOp", 15.0));
            let env = window_env_code(dir, timing_mode, fit_pct, true);
            format!(
                "{pre}\n{env}\nif (_inE <= 0.01) {{\n  value;\n}} else {{\n  var _on = (Math.floor(({el_expr}) * {freq}) % 2 === 0);\n  _on ? value : Math.min(value, {min_op});\n}}"
            )
        }
        "signal_noise" => {
            let intensity = fmt_num(p_get(params, "intensity", 28.0));
            let fps = fmt_num(p_get(params, "fps", 24.0).max(1.0));
            let env = window_env_code(dir, timing_mode, fit_pct, true);
            format!(
                "{pre}\n{env}\nvar _seg = Math.floor(({el_expr}) * {fps});\nseedRandom(_seg, true);\nvar _nx = random(-1, 1) * {intensity} * _inE;\nvar _ny = random(-0.6, 0.6) * {intensity} * _inE;\nif (value instanceof Array) {{\n  value.length > 2 ? [value[0] + _nx, value[1] + _ny, value[2]] : [value[0] + _nx, value[1] + _ny];\n}} else {{\n  Math.max(0, Math.min(100, value - Math.abs(_nx) * 2));\n}}"
            )
        }
        "heat_shimmer" => {
            let intensity = fmt_num(p_get(params, "intensity", 12.0));
            let spd = fmt_num(p_get(params, "speed", 14.0));
            let env = window_env_code(dir, timing_mode, fit_pct, false);
            format!(
                "{pre}\n{env}\nvar _el = {el_expr};\nvar _dx = Math.sin(_el * {spd} * 3.1) * {intensity} * _inE;\nvar _dy = Math.cos(_el * {spd} * 2.3) * ({intensity} * 0.55) * _inE;\nvalue.length > 2 ? [value[0] + _dx, value[1] + _dy, value[2]] : [value[0] + _dx, value[1] + _dy];"
            )
        }

        // Fallback for custom AE expressions sampled directly from After Effects layers
        raw => raw.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loads_68_curated_signature_presets() {
        let presets = builtin_motion_presets();
        assert_eq!(presets.len(), 68);
    }

    #[test]
    fn all_68_presets_compile_cleanly_across_modes_directions_and_orders() {
        let mut store = MotionLabStore {
            data: MotionUserData::default(),
        };
        for order in ["forward", "reverse", "center_out", "random"] {
            store.set_animator_options(AnimatorOptions {
                order_mode: order.to_string(),
                ..AnimatorOptions::default()
            });
            for p in builtin_motion_presets() {
                for mode in [MotionTimingMode::Layer, MotionTimingMode::Marker] {
                    for dir in [MotionDirection::Normal, MotionDirection::Reverse] {
                        let compiled = store
                            .compile_preset(&p.uid, None, dir, mode, 80.0)
                            .unwrap_or_else(|| panic!("missing compiled preset for {}", p.uid));
                        assert!(!compiled.expression.trim().is_empty(), "empty expr for {}", p.uid);
                        assert_ne!(
                            compiled.expression.trim(),
                            p.template.trim(),
                            "preset {} fell through to raw template key!",
                            p.uid
                        );
                        assert!(
                            !compiled.expression.contains("{{") && !compiled.expression.contains("}}"),
                            "unsubstituted placeholder in {}",
                            p.uid
                        );
                        assert!(
                            !compiled.expression.contains("NaN") && !compiled.expression.contains("undefined"),
                            "invalid token in {}: {}",
                            p.uid,
                            compiled.expression
                        );
                        assert_eq!(compiled.bake_support, "exact");
                        if compiled.base_cat == "textanimator" {
                            assert_eq!(compiled.order_mode, order);
                            assert!(!compiled.template_kind.is_empty());
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn bounce_scale_uses_true_ae_target_scale_and_wave_binds_height() {
        let store = MotionLabStore {
            data: MotionUserData::default(),
        };
        let bs = store
            .compile_preset("textanimator:Bounce Scale", None, MotionDirection::Normal, MotionTimingMode::Layer, 100.0)
            .unwrap();
        let sc = bs.animator_props.iter().find(|p| p.prop_type == "scale").unwrap();
        assert_eq!(sc.value, json!([0.0, 0.0]));

        let mut ovr = BTreeMap::new();
        ovr.insert("waveHeight".to_string(), 52.0);
        let wf = store
            .compile_preset("textanimator:Wave Float", Some(&ovr), MotionDirection::Normal, MotionTimingMode::Layer, 100.0)
            .unwrap();
        assert_eq!(wf.animator_props[0].value, json!([0.0, 52.0]));
        assert!(wf.expression.contains("* 100 * _inE"));
    }

    #[test]
    fn reverse_direction_differs_from_normal_for_all_68_presets_and_accepts_legacy_aliases() {
        let legacy_intro: MotionDirection = serde_json::from_str("\"intro\"").unwrap();
        let legacy_outro: MotionDirection = serde_json::from_str("\"outro\"").unwrap();
        assert_eq!(legacy_intro, MotionDirection::Normal);
        assert_eq!(legacy_outro, MotionDirection::Reverse);
        assert_eq!(serde_json::to_string(&MotionDirection::Normal).unwrap(), "\"normal\"");
        assert_eq!(serde_json::to_string(&MotionDirection::Reverse).unwrap(), "\"reverse\"");

        let store = MotionLabStore {
            data: MotionUserData::default(),
        };
        for p in builtin_motion_presets() {
            let norm = store
                .compile_preset(&p.uid, None, MotionDirection::Normal, MotionTimingMode::Layer, 100.0)
                .unwrap();
            let rev = store
                .compile_preset(&p.uid, None, MotionDirection::Reverse, MotionTimingMode::Layer, 100.0)
                .unwrap();
            assert_ne!(
                norm.expression, rev.expression,
                "preset {} produced identical expression in Normal and Reverse!",
                p.uid
            );
        }
    }

    #[test]
    fn animator_options_sanitize_and_custom_save_works() {
        let mut store = MotionLabStore {
            data: MotionUserData::default(),
        };
        store.set_animator_options(AnimatorOptions {
            order_mode: "invalid".to_string(),
            based_on: 9,
            shape: 99,
            per_char_3d: true,
            wiggly: true,
            blur: 140.0,
        });
        let snap = store.snapshot("all", "");
        assert_eq!(snap.animator_options.order_mode, "forward");
        assert_eq!(snap.animator_options.based_on, 4);
        assert_eq!(snap.animator_options.shape, 6);
        assert_eq!(snap.animator_options.blur, 60.0);

        assert!(store.select_preset("textanimator:Bounce Drop"));
        assert!(store.set_param("freq", 4.2));
        let created = store.save_custom_from_current(Some("My Drop")).unwrap();
        assert!(created.uid.starts_with("custom:"));
        assert_eq!(created.saved_params.get("freq").copied(), Some(4.2));
        assert!(store.toggle_favorite(&created.uid));
        assert!(store.delete_custom_preset(&created.uid));
    }
}

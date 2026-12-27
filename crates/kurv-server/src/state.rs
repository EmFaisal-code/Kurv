use std::collections::BTreeMap;
use std::path::PathBuf;

use kurv_core::{
    from_ae_keyframe_ease, influence_summary, to_ae_expression, to_ae_keyframe_ease,
    update_from_influence, AeInfluenceSummary, AeKeyframeEasePair, AeSegmentReadInput,
    AnimatorOptions, AppSettings, BounceParams, CompiledMotionPreset, CubicBezier, CurveEngine,
    CustomAeSegment, CustomCurve, CustomNode, CustomSegment, EaseDirection, ElasticParams,
    GraphViewMode, HistoryStack, HistoryStatus, MotionDirection, MotionLabSnapshot,
    MotionLabStore, MotionOutputMode, MotionPresetRecord, MotionTimingMode, MotionUserData,
    ParamDirection, ParamOutputMode, ParametricConfig, ParametricHandle, ParametricKind,
    PresetFilterTab, PresetItem, PresetStore, RelMotionPreset, RelPrefsPatch, RelPresetSnapshot,
    RelPresetStore, RippleParams, SampledCurve, SampledPresetInput, SaveRelPresetInput,
    StepsParams, WaveParams,
};
use serde::{Deserialize, Serialize};

/// Unified undoable editor state across Bezier (2-key), Custom (multi-key), and Parametric engines.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EditorStateData {
    pub engine: CurveEngine,
    pub bezier: CubicBezier,
    pub custom: CustomCurve,
    #[serde(default)]
    pub parametric: ParametricConfig,
}

/// Complete application snapshot sent to the HTML/Tailwind UI after state updates.
#[derive(Debug, Clone, Serialize)]
pub struct WorkspaceSnapshot {
    pub engine: CurveEngine,
    pub bezier: CubicBezier,
    pub previous_bezier: CubicBezier,
    pub custom: CustomCurve,
    pub view_mode: GraphViewMode,
    pub direction: EaseDirection,
    pub influence: AeInfluenceSummary,
    pub sampled: SampledCurve,
    pub speed_sampled: SampledCurve,
    pub css_string: String,
    pub expression: String,
    pub history: HistoryStatus,
    pub active_preset_id: Option<String>,
    pub settings: AppSettings,
    pub presets: Vec<PresetItem>,
    pub parametric: ParametricConfig,
    pub parametric_sampled: SampledCurve,
    pub parametric_handles: Vec<ParametricHandle>,
    pub parametric_expression: String,
}

/// Persisted files directory and live runtime state owned by Rust.
pub struct EngineState {
    pub data_dir: PathBuf,
    pub history: HistoryStack<EditorStateData>,
    pub previous_bezier: CubicBezier,
    pub view_mode: GraphViewMode,
    pub direction: EaseDirection,
    pub active_preset_id: Option<String>,
    pub presets: PresetStore,
    pub motion_lab: MotionLabStore,
    pub rel_presets: RelPresetStore,
    pub settings: AppSettings,
}

impl EngineState {
    pub fn new(data_dir: PathBuf) -> Self {
        let presets_path = data_dir.join("presets.json");
        let motion_lab_path = data_dir.join("motion_lab.json");
        let rel_presets_path = data_dir.join("rel_presets.json");
        let settings_path = data_dir.join("settings.json");
        let settings = AppSettings::load_or_default(&settings_path);
        let presets = PresetStore::load_or_default(&presets_path);
        let motion_lab = MotionLabStore::load_or_default(&motion_lab_path);
        let rel_presets = RelPresetStore::load_or_default(&rel_presets_path);
        let initial = presets
            .items
            .first()
            .map(|p| p.bezier)
            .unwrap_or_default();
        let active_preset_id = presets.items.first().map(|p| p.id.clone());
        let direction = settings.default_direction;

        let init_data = EditorStateData {
            engine: CurveEngine::Bezier,
            bezier: initial,
            custom: CustomCurve::default(),
            parametric: ParametricConfig::default(),
        };

        Self {
            data_dir,
            history: HistoryStack::new(init_data, 100),
            previous_bezier: initial,
            view_mode: GraphViewMode::Val,
            direction,
            active_preset_id,
            presets,
            motion_lab,
            rel_presets,
            settings,
        }
    }

    pub fn rel_presets_path(&self) -> PathBuf {
        self.data_dir.join("rel_presets.json")
    }

    pub fn rel_presets_snapshot(&self) -> RelPresetSnapshot {
        self.rel_presets.snapshot()
    }

    pub fn rel_presets_save(&mut self, input: SaveRelPresetInput) -> Option<RelMotionPreset> {
        let created = self.rel_presets.save_preset(input)?;
        let _ = self.rel_presets.save(&self.rel_presets_path());
        Some(created)
    }

    pub fn rel_presets_delete(&mut self, id: &str) -> bool {
        let ok = self.rel_presets.delete_preset(id);
        if ok {
            let _ = self.rel_presets.save(&self.rel_presets_path());
        }
        ok
    }

    pub fn rel_presets_rename(&mut self, id: &str, new_name: &str) -> bool {
        let ok = self.rel_presets.rename_preset(id, new_name);
        if ok {
            let _ = self.rel_presets.save(&self.rel_presets_path());
        }
        ok
    }

    pub fn rel_presets_toggle_fav(&mut self, id: &str) -> bool {
        let fav = self.rel_presets.toggle_favorite(id);
        let _ = self.rel_presets.save(&self.rel_presets_path());
        fav
    }

    pub fn rel_presets_patch_prefs(&mut self, patch: RelPrefsPatch) {
        self.rel_presets.patch_prefs(patch);
        let _ = self.rel_presets.save(&self.rel_presets_path());
    }

    pub fn motion_lab_path(&self) -> PathBuf {
        self.data_dir.join("motion_lab.json")
    }

    pub fn motion_lab_snapshot(&self, cat: &str, search: &str) -> MotionLabSnapshot {
        self.motion_lab.snapshot(cat, search)
    }

    pub fn motion_lab_select(&mut self, uid: &str) -> bool {
        let ok = self.motion_lab.select_preset(uid);
        if ok {
            let _ = self.motion_lab.save(&self.motion_lab_path());
        }
        ok
    }

    pub fn motion_lab_direction(&mut self, dir: MotionDirection) {
        self.motion_lab.set_direction(dir);
        let _ = self.motion_lab.save(&self.motion_lab_path());
    }

    pub fn motion_lab_timing(&mut self, mode: MotionTimingMode, fit_pct: Option<f64>) {
        self.motion_lab.set_timing(mode, fit_pct);
        let _ = self.motion_lab.save(&self.motion_lab_path());
    }

    pub fn motion_lab_output_mode(&mut self, mode: MotionOutputMode) {
        self.motion_lab.set_output_mode(mode);
        let _ = self.motion_lab.save(&self.motion_lab_path());
    }

    pub fn motion_lab_animator_options(&mut self, opts: AnimatorOptions) {
        self.motion_lab.set_animator_options(opts);
        let _ = self.motion_lab.save(&self.motion_lab_path());
    }

    pub fn motion_lab_set_param(&mut self, name: &str, value: f64) -> bool {
        let ok = self.motion_lab.set_param(name, value);
        if ok {
            let _ = self.motion_lab.save(&self.motion_lab_path());
        }
        ok
    }

    pub fn motion_lab_reset_params(&mut self) {
        self.motion_lab.reset_active_params();
        let _ = self.motion_lab.save(&self.motion_lab_path());
    }

    pub fn motion_lab_toggle_fav(&mut self, uid: &str) -> bool {
        let state = self.motion_lab.toggle_favorite(uid);
        let _ = self.motion_lab.save(&self.motion_lab_path());
        state
    }

    pub fn motion_lab_save_custom(&mut self, name: Option<&str>) -> Option<MotionPresetRecord> {
        let created = self.motion_lab.save_custom_from_current(name);
        if created.is_some() {
            let _ = self.motion_lab.save(&self.motion_lab_path());
        }
        created
    }

    pub fn motion_lab_save_sampled(&mut self, input: SampledPresetInput) -> MotionPresetRecord {
        let created = self.motion_lab.save_sampled_preset(input);
        let _ = self.motion_lab.save(&self.motion_lab_path());
        created
    }

    pub fn motion_lab_delete_custom(&mut self, uid: &str) -> bool {
        let ok = self.motion_lab.delete_custom_preset(uid);
        if ok {
            let _ = self.motion_lab.save(&self.motion_lab_path());
        }
        ok
    }

    pub fn motion_lab_compile(
        &self,
        uid: Option<&str>,
        dir: Option<MotionDirection>,
        timing_mode: Option<MotionTimingMode>,
        layer_fit_pct: Option<f64>,
        overrides: Option<&BTreeMap<String, f64>>,
    ) -> Option<CompiledMotionPreset> {
        let target_uid = uid.unwrap_or(&self.motion_lab.data.selected_uid);
        let target_dir = dir.unwrap_or(self.motion_lab.data.direction);
        let target_mode = timing_mode.unwrap_or(self.motion_lab.data.timing_mode);
        let target_fit = layer_fit_pct.unwrap_or(self.motion_lab.data.layer_fit_pct);
        self.motion_lab
            .compile_preset(target_uid, overrides, target_dir, target_mode, target_fit)
    }

    pub fn presets_path(&self) -> PathBuf {
        self.data_dir.join("presets.json")
    }

    pub fn settings_path(&self) -> PathBuf {
        self.data_dir.join("settings.json")
    }

    fn current_bezier(&self) -> CubicBezier {
        let cur = self.history.current();
        match cur.engine {
            CurveEngine::Bezier => cur.bezier,
            CurveEngine::Custom => cur.custom.active_bezier(),
        }
    }

    pub fn snapshot(&self, tab: PresetFilterTab, search: &str) -> WorkspaceSnapshot {
        let cur = self.history.current();
        let active_b = self.current_bezier();
        let (sampled, speed_sampled) = match cur.engine {
            CurveEngine::Bezier => (
                active_b.sample_for_graph(self.view_mode, 160),
                active_b.sample_for_graph(GraphViewMode::Spd, 160),
            ),
            CurveEngine::Custom => (
                cur.custom.sample_for_graph(self.view_mode, 160),
                cur.custom.sample_for_graph(GraphViewMode::Spd, 160),
            ),
        };

        WorkspaceSnapshot {
            engine: cur.engine,
            bezier: active_b,
            previous_bezier: self.previous_bezier,
            custom: cur.custom.clone(),
            view_mode: self.view_mode,
            direction: self.direction,
            influence: influence_summary(active_b),
            sampled,
            speed_sampled,
            css_string: active_b.css_string(),
            expression: to_ae_expression(active_b),
            history: self.history.status(),
            active_preset_id: self.active_preset_id.clone(),
            settings: self.settings.clone(),
            presets: self.presets.query(tab, search),
            parametric: cur.parametric.clone(),
            parametric_sampled: cur.parametric.sample_for_graph(GraphViewMode::Val, 360),
            parametric_handles: cur.parametric.handles(),
            parametric_expression: cur.parametric.to_ae_expression(),
        }
    }

    fn commit_or_replace(&mut self, next_data: EditorStateData, commit: bool) {
        if commit {
            self.previous_bezier = self.current_bezier();
            self.history.push(next_data);
            self.active_preset_id = None;
        } else {
            self.history.replace_transient(next_data);
        }
    }

    pub fn set_engine(&mut self, engine: CurveEngine) {
        let mut next = self.history.current().clone();
        if next.engine == engine {
            return;
        }
        next.engine = engine;
        self.commit_or_replace(next, true);
    }

    pub fn set_focus_segment(&mut self, focus: Option<usize>) {
        let mut next = self.history.current().clone();
        next.custom.set_focus(focus);
        self.history.replace_transient(next);
    }

    pub fn set_bezier(&mut self, next_b: CubicBezier, commit: bool) {
        let clean = CubicBezier::clamped(next_b.p1x, next_b.p1y, next_b.p2x, next_b.p2y);
        let mut next = self.history.current().clone();
        match next.engine {
            CurveEngine::Bezier => next.bezier = clean,
            CurveEngine::Custom => {
                let seg_idx = next.custom.valid_focus().unwrap_or(0);
                next.custom.set_segment_bezier(seg_idx, clean);
            }
        }
        self.commit_or_replace(next, commit);
    }

    pub fn commit_drag(&mut self, start_bezier: CubicBezier, end_bezier: CubicBezier) {
        let start_clean = CubicBezier::clamped(
            start_bezier.p1x,
            start_bezier.p1y,
            start_bezier.p2x,
            start_bezier.p2y,
        );
        let end_clean = CubicBezier::clamped(
            end_bezier.p1x,
            end_bezier.p1y,
            end_bezier.p2x,
            end_bezier.p2y,
        );

        let mut base = self.history.current().clone();
        let mut final_data = base.clone();
        match base.engine {
            CurveEngine::Bezier => {
                base.bezier = start_clean;
                final_data.bezier = end_clean;
            }
            CurveEngine::Custom => {
                let seg_idx = base.custom.valid_focus().unwrap_or(0);
                base.custom.set_segment_bezier(seg_idx, start_clean);
                final_data.custom.set_segment_bezier(seg_idx, end_clean);
            }
        }
        self.history.replace_transient(base);
        self.previous_bezier = start_clean;
        self.history.push(final_data);
        self.active_preset_id = None;
    }

    pub fn set_custom(&mut self, next_custom: CustomCurve, commit: bool) {
        let mut next = self.history.current().clone();
        next.engine = CurveEngine::Custom;
        next.custom = next_custom;
        self.commit_or_replace(next, commit);
    }

    pub fn commit_custom_drag(&mut self, start_custom: CustomCurve, end_custom: CustomCurve) {
        let mut base = self.history.current().clone();
        base.engine = CurveEngine::Custom;
        base.custom = start_custom;
        let mut final_data = base.clone();
        final_data.custom = end_custom;
        self.history.replace_transient(base);
        self.history.push(final_data);
        self.active_preset_id = None;
    }

    pub fn insert_custom_node(&mut self, x: Option<f64>) {
        let mut next = self.history.current().clone();
        next.engine = CurveEngine::Custom;
        if next.custom.insert_node(x).is_some() {
            self.commit_or_replace(next, true);
        }
    }

    pub fn remove_custom_node(&mut self, index: usize) -> bool {
        let mut next = self.history.current().clone();
        next.engine = CurveEngine::Custom;
        if next.custom.remove_node(index) {
            self.commit_or_replace(next, true);
            true
        } else {
            false
        }
    }

    pub fn invert(&mut self) {
        let mut next = self.history.current().clone();
        match next.engine {
            CurveEngine::Bezier => {
                next.bezier = next.bezier.invert();
            }
            CurveEngine::Custom => {
                if let Some(idx) = next.custom.valid_focus() {
                    let b = next.custom.segments[idx].bezier.invert();
                    next.custom.set_segment_bezier(idx, b);
                } else {
                    let nodes: Vec<CustomNode> = next
                        .custom
                        .nodes
                        .iter()
                        .rev()
                        .map(|n| CustomNode {
                            x: 1.0 - n.x,
                            y: 1.0 - n.y,
                        })
                        .collect();
                    let segments: Vec<CustomSegment> = next
                        .custom
                        .segments
                        .iter()
                        .rev()
                        .map(|s| CustomSegment {
                            bezier: s.bezier.invert(),
                        })
                        .collect();
                    next.custom.nodes = nodes;
                    next.custom.segments = segments;
                }
            }
        }
        self.commit_or_replace(next, true);
    }

    pub fn flip_speed(&mut self) {
        let mut next = self.history.current().clone();
        match next.engine {
            CurveEngine::Bezier => {
                next.bezier = next.bezier.flip_speed();
            }
            CurveEngine::Custom => {
                if let Some(idx) = next.custom.valid_focus() {
                    let b = next.custom.segments[idx].bezier.flip_speed();
                    next.custom.set_segment_bezier(idx, b);
                } else {
                    for seg in &mut next.custom.segments {
                        seg.bezier = seg.bezier.flip_speed();
                    }
                }
            }
        }
        self.commit_or_replace(next, true);
    }

    pub fn reset_bezier(&mut self) {
        let mut next = self.history.current().clone();
        match next.engine {
            CurveEngine::Bezier => next.bezier = CubicBezier::default(),
            CurveEngine::Custom => {
                if let Some(idx) = next.custom.valid_focus() {
                    next.custom.set_segment_bezier(idx, CubicBezier::default());
                } else {
                    next.custom = CustomCurve::default();
                }
            }
        }
        self.commit_or_replace(next, true);
    }

    pub fn update_influence(&mut self, out_pct: Option<f64>, in_pct: Option<f64>) {
        let cur = self.current_bezier();
        let next = update_from_influence(cur, out_pct, in_pct);
        self.set_bezier(next, true);
    }

    pub fn apply_preset(&mut self, id: &str) -> bool {
        let Some(found) = self.presets.items.iter().find(|p| p.id == id).cloned() else {
            return false;
        };
        let mut next = self.history.current().clone();
        if let Some(param) = found.parametric {
            next.parametric = param.sanitized();
            self.history.push(next);
            self.active_preset_id = Some(found.id);
            return true;
        }
        if let Some(custom) = found.custom {
            next.engine = CurveEngine::Custom;
            next.custom = custom;
        } else {
            match next.engine {
                CurveEngine::Bezier => next.bezier = found.bezier,
                CurveEngine::Custom => {
                    if let Some(idx) = next.custom.valid_focus() {
                        next.custom.set_segment_bezier(idx, found.bezier);
                    } else {
                        for seg in &mut next.custom.segments {
                            seg.bezier = found.bezier;
                        }
                    }
                }
            }
        }
        self.commit_or_replace(next, true);
        self.active_preset_id = Some(found.id);
        true
    }

    pub fn add_custom_preset(&mut self, name: String, kind: Option<&str>) -> PresetItem {
        let item = if kind == Some("parametric") {
            let param = self.history.current().parametric.clone();
            self.presets.add_parametric(name, param)
        } else if self.history.current().engine == CurveEngine::Custom {
            let custom = self.history.current().custom.clone();
            self.presets.add_custom_curve(name, custom)
        } else {
            let bezier = self.current_bezier();
            self.presets.add_custom(name, bezier)
        };
        self.active_preset_id = Some(item.id.clone());
        let _ = self.presets.save(&self.presets_path());
        item
    }

    pub fn toggle_favorite(&mut self, id: &str) -> Option<PresetItem> {
        let res = self.presets.toggle_favorite(id);
        let _ = self.presets.save(&self.presets_path());
        res
    }

    pub fn delete_custom_preset(&mut self, id: &str) -> bool {
        let ok = self.presets.delete_custom(id);
        if ok {
            if self.active_preset_id.as_deref() == Some(id) {
                self.active_preset_id = None;
            }
            let _ = self.presets.save(&self.presets_path());
        }
        ok
    }

    pub fn export_presets(&self) -> String {
        self.presets.export_json(true)
    }

    pub fn import_presets(&mut self, raw: &str) -> Result<usize, String> {
        let count = self.presets.import_from_str(raw)?;
        let _ = self.presets.save(&self.presets_path());
        Ok(count)
    }

    pub fn export_bundle(&self) -> serde_json::Value {
        serde_json::json!({
            "format": "kurvpack",
            "version": 1,
            "presets": self.presets.items,
            "motion_lab": self.motion_lab.data,
            "settings": self.settings,
        })
    }

    pub fn import_bundle(&mut self, val: serde_json::Value) -> Result<(usize, usize, bool), String> {
        let fmt = val.get("format").and_then(|v| v.as_str()).unwrap_or("");
        if fmt != "kurvpack" {
            return Err("Invalid .kurvpack bundle file".to_string());
        }
        let mut imported_presets = 0usize;
        if let Some(presets_val) = val.get("presets") {
            if let Ok(items) = serde_json::from_value::<Vec<PresetItem>>(presets_val.clone()) {
                let custom_only: Vec<PresetItem> = items.iter().filter(|p| !p.is_builtin).cloned().collect();
                if !custom_only.is_empty() {
                    if let Ok(raw) = serde_json::to_string(&custom_only) {
                        imported_presets = self.presets.import_from_str(&raw).unwrap_or(0);
                    }
                }
                for item in &items {
                    if item.is_builtin && item.is_favorite {
                        if let Some(target) = self.presets.items.iter_mut().find(|p| p.id == item.id) {
                            target.is_favorite = true;
                        }
                    }
                }
                let _ = self.presets.save(&self.presets_path());
            }
        }

        let mut imported_rigs = 0usize;
        if let Some(ml_val) = val.get("motion_lab") {
            if let Ok(ml) = serde_json::from_value::<MotionUserData>(ml_val.clone()) {
                for rig in ml.custom_presets {
                    if !self.motion_lab.data.custom_presets.iter().any(|r| r.uid == rig.uid) {
                        self.motion_lab.data.custom_presets.push(rig);
                        imported_rigs += 1;
                    }
                }
                for fav in ml.favorites {
                    if !self.motion_lab.data.favorites.contains(&fav) {
                        self.motion_lab.data.favorites.push(fav);
                    }
                }
                self.motion_lab.set_animator_options(ml.animator_options);
                let _ = self.motion_lab.save(&self.motion_lab_path());
            }
        }

        let mut applied_settings = false;
        if let Some(st_val) = val.get("settings") {
            if let Ok(s) = serde_json::from_value::<AppSettings>(st_val.clone()) {
                self.update_settings(s);
                applied_settings = true;
            }
        }

        Ok((imported_presets, imported_rigs, applied_settings))
    }

    pub fn rename_preset(&mut self, id: &str, name: String) -> Option<PresetItem> {
        let res = self.presets.rename_preset(id, name);
        if res.is_some() {
            let _ = self.presets.save(&self.presets_path());
        }
        res
    }

    pub fn duplicate_preset(&mut self, id: &str) -> Option<PresetItem> {
        let res = self.presets.duplicate_preset(id);
        if let Some(ref copy) = res {
            self.active_preset_id = Some(copy.id.clone());
            let _ = self.presets.save(&self.presets_path());
        }
        res
    }

    pub fn set_preset_color(&mut self, id: &str, accent_hex: String) -> Option<PresetItem> {
        let res = self.presets.set_preset_color(id, accent_hex);
        if res.is_some() {
            let _ = self.presets.save(&self.presets_path());
        }
        res
    }

    pub fn set_preset_category(&mut self, id: &str, category: Option<String>) -> Option<PresetItem> {
        let res = self.presets.set_preset_category(id, category);
        if res.is_some() {
            let _ = self.presets.save(&self.presets_path());
        }
        res
    }

    pub fn move_preset(&mut self, drag_id: &str, target_id: &str) -> bool {
        let ok = self.presets.move_preset(drag_id, target_id);
        if ok {
            let _ = self.presets.save(&self.presets_path());
        }
        ok
    }

    pub fn update_settings(&mut self, next: AppSettings) {
        self.settings = next.sanitized();
        let _ = self.settings.save(&self.settings_path());
    }

    pub fn reset_settings(&mut self) {
        self.settings = AppSettings::default();
        self.direction = self.settings.default_direction;
        let _ = self.settings.save(&self.settings_path());
    }

    pub fn compute_ae_ease(&self, dt: f64, dv: f64, stretch: f64) -> AeApplyPayload {
        let bezier = self.current_bezier();
        let pair: AeKeyframeEasePair = to_ae_keyframe_ease(
            bezier,
            dt,
            dv,
            stretch,
            self.settings.invalid_overshoot,
        );
        AeApplyPayload {
            pair,
            direction: self.direction,
            expression: to_ae_expression(bezier),
            existing_expr_policy: self.existing_expr_str(),
            overshoot_policy: self.overshoot_str(),
        }
    }

    pub fn compute_custom_ae_ease(&self, total_dt: f64, total_dv: f64, stretch: f64) -> CustomAeApplyPayload {
        let cur = self.history.current();
        let segments = cur.custom.to_ae_segments(
            total_dt,
            total_dv,
            stretch,
            self.settings.invalid_overshoot,
        );
        CustomAeApplyPayload {
            segments,
            focused_segment: cur.custom.valid_focus(),
            direction: self.direction,
            existing_expr_policy: self.existing_expr_str(),
            overshoot_policy: self.overshoot_str(),
        }
    }

    pub fn solve_from_ae(
        &mut self,
        out_influence: f64,
        out_speed: f64,
        in_influence: f64,
        in_speed: f64,
        dt: f64,
        dv: f64,
        stretch: f64,
    ) {
        let solved = from_ae_keyframe_ease(
            out_influence,
            out_speed,
            in_influence,
            in_speed,
            dt,
            dv,
            stretch,
        );
        let mut next = self.history.current().clone();
        next.engine = CurveEngine::Bezier;
        next.bezier = solved;
        self.commit_or_replace(next, true);
    }

    pub fn solve_custom_from_ae(&mut self, segs: &[AeSegmentReadInput]) -> bool {
        let Some(custom) = CustomCurve::from_ae_segments(segs) else {
            return false;
        };
        let mut next = self.history.current().clone();
        next.engine = CurveEngine::Custom;
        next.custom = custom;
        self.commit_or_replace(next, true);
        true
    }

    fn existing_expr_str(&self) -> String {
        serde_json::to_value(self.settings.existing_expr)
            .ok()
            .and_then(|v| v.as_str().map(str::to_string))
            .unwrap_or_else(|| "overwrite".to_string())
    }

    pub fn set_parametric(&mut self, req: UpdateParametricReq) {
        if let Some(prev_param) = req.prev {
            let mut base = self.history.current().clone();
            base.parametric = prev_param.sanitized();
            self.history.replace_transient(base);
        }
        let mut next = self.history.current().clone();
        if let Some(k) = req.kind {
            next.parametric.kind = k;
        }
        if let Some(d) = req.direction {
            next.parametric.direction = d;
        }
        if let Some(m) = req.output_mode {
            next.parametric.output_mode = m;
        }
        if let Some(e) = req.elastic {
            next.parametric.elastic = e;
        }
        if let Some(b) = req.bounce {
            next.parametric.bounce = b;
        }
        if let Some(w) = req.wave {
            next.parametric.wave = w;
        }
        if let Some(r) = req.ripple {
            next.parametric.ripple = r;
        }
        if let Some(s) = req.steps {
            next.parametric.steps = s;
        }
        next.parametric = next.parametric.sanitized();
        self.commit_or_replace(next, req.commit);
    }

    pub fn reset_parametric(&mut self) {
        let mut next = self.history.current().clone();
        match next.parametric.kind {
            ParametricKind::Elastic => next.parametric.elastic = ElasticParams::default(),
            ParametricKind::Bounce => next.parametric.bounce = BounceParams::default(),
            ParametricKind::Wave => next.parametric.wave = WaveParams::default(),
            ParametricKind::Ripple => next.parametric.ripple = RippleParams::default(),
            ParametricKind::Steps => next.parametric.steps = StepsParams::default(),
        }
        self.commit_or_replace(next, true);
    }

    pub fn compute_parametric_ae(&self) -> ParametricAePayload {
        let param = &self.history.current().parametric;
        ParametricAePayload {
            kind: param.kind,
            output_mode: param.output_mode,
            expression: param.to_ae_expression(),
            segments: param.to_baked_segments(),
            existing_expr_policy: self.existing_expr_str(),
        }
    }

    fn overshoot_str(&self) -> String {
        serde_json::to_value(self.settings.invalid_overshoot)
            .ok()
            .and_then(|v| v.as_str().map(str::to_string))
            .unwrap_or_else(|| "clip".to_string())
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct AeApplyPayload {
    #[serde(flatten)]
    pub pair: AeKeyframeEasePair,
    pub direction: EaseDirection,
    pub expression: String,
    pub existing_expr_policy: String,
    pub overshoot_policy: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct CustomAeApplyPayload {
    pub segments: Vec<CustomAeSegment>,
    pub focused_segment: Option<usize>,
    pub direction: EaseDirection,
    pub existing_expr_policy: String,
    pub overshoot_policy: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ParametricAePayload {
    pub kind: ParametricKind,
    pub output_mode: ParamOutputMode,
    pub expression: String,
    pub segments: Vec<CustomAeSegment>,
    pub existing_expr_policy: String,
}

#[derive(Debug, Deserialize)]
pub struct UpdateParametricReq {
    pub kind: Option<ParametricKind>,
    pub direction: Option<ParamDirection>,
    pub output_mode: Option<ParamOutputMode>,
    pub elastic: Option<ElasticParams>,
    pub bounce: Option<BounceParams>,
    pub wave: Option<WaveParams>,
    pub ripple: Option<RippleParams>,
    pub steps: Option<StepsParams>,
    #[serde(default = "default_true")]
    pub commit: bool,
    #[serde(default)]
    pub prev: Option<ParametricConfig>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateBezierReq {
    pub p1x: f64,
    pub p1y: f64,
    pub p2x: f64,
    pub p2y: f64,
    #[serde(default = "default_true")]
    pub commit: bool,
}

#[derive(Debug, Deserialize)]
pub struct CommitDragReq {
    pub start: CubicBezier,
    pub end: CubicBezier,
}

#[derive(Debug, Deserialize)]
pub struct UpdateCustomReq {
    pub custom: CustomCurve,
    #[serde(default = "default_true")]
    pub commit: bool,
}

#[derive(Debug, Deserialize)]
pub struct CommitCustomDragReq {
    pub start: CustomCurve,
    pub end: CustomCurve,
}

#[derive(Debug, Deserialize)]
pub struct InsertNodeReq {
    pub x: Option<f64>,
}

#[derive(Debug, Deserialize)]
pub struct RemoveNodeReq {
    pub index: usize,
}

#[derive(Debug, Deserialize)]
pub struct UpdateInfluenceReq {
    pub out_pct: Option<f64>,
    pub in_pct: Option<f64>,
}

#[derive(Debug, Deserialize)]
pub struct ModeReq {
    pub engine: Option<CurveEngine>,
    pub view_mode: Option<GraphViewMode>,
    pub direction: Option<EaseDirection>,
    pub focus_segment: Option<i32>,
}

#[derive(Debug, Deserialize)]
pub struct PresetQuery {
    #[serde(default = "default_tab")]
    pub tab: PresetFilterTab,
    #[serde(default)]
    pub search: String,
}

#[derive(Debug, Deserialize)]
pub struct AddPresetReq {
    pub name: String,
    #[serde(default)]
    pub kind: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct ImportCssReq {
    pub input: String,
}

#[derive(Debug, Deserialize)]
pub struct AeSolveReq {
    pub out_influence: f64,
    pub out_speed: f64,
    pub in_influence: f64,
    pub in_speed: f64,
    pub dt: f64,
    pub dv: f64,
    #[serde(default = "default_one")]
    pub stretch: f64,
}

#[derive(Debug, Deserialize)]
pub struct AeSolveCustomReq {
    pub segments: Vec<AeSegmentReadInput>,
}

#[derive(Debug, Deserialize)]
pub struct AeEaseReq {
    #[serde(default = "default_one")]
    pub dt: f64,
    #[serde(default = "default_hundred")]
    pub dv: f64,
    #[serde(default = "default_one")]
    pub stretch: f64,
}

#[derive(Debug, Deserialize)]
pub struct MotionQueryReq {
    #[serde(default = "default_all_str")]
    pub cat: String,
    #[serde(default)]
    pub search: String,
}

#[derive(Debug, Deserialize)]
pub struct MotionParamReq {
    pub name: String,
    pub value: f64,
}

#[derive(Debug, Deserialize)]
pub struct MotionCompileReq {
    pub uid: Option<String>,
    pub direction: Option<MotionDirection>,
    pub timing_mode: Option<MotionTimingMode>,
    pub layer_fit_pct: Option<f64>,
    pub params: Option<BTreeMap<String, f64>>,
}

fn default_all_str() -> String {
    "all".to_string()
}

fn default_true() -> bool {
    true
}

fn default_tab() -> PresetFilterTab {
    PresetFilterTab::All
}

fn default_one() -> f64 {
    1.0
}

fn default_hundred() -> f64 {
    100.0
}

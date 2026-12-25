pub mod ae_ease;
pub mod bezier;
pub mod custom;
pub mod history;
pub mod motion_lab;
pub mod parametric;
pub mod presets;
pub mod rel_presets;
pub mod settings;

pub use ae_ease::{
    from_ae_keyframe_ease, influence_summary, to_ae_expression, to_ae_keyframe_ease,
    update_from_influence, AeInfluenceSummary, AeKeyframeEasePair, EaseDirection,
};
pub use bezier::{CubicBezier, CurvePoint, GraphViewMode, SampledCurve};
pub use custom::{
    AeSegmentReadInput, CurveEngine, CustomAeSegment, CustomCurve, CustomNode, CustomSegment,
};
pub use history::{HistoryStack, HistoryStatus};
pub use motion_lab::{
    builtin_motion_presets, AnimatorDef, AnimatorOptions, AnimatorPropDef, CompiledMotionPreset,
    MotionDirection, MotionLabSnapshot, MotionLabStore, MotionOutputMode, MotionParamDef,
    MotionPresetRecord, MotionPresetView, MotionTimingMode, MotionUserData, SampledPresetInput,
};
pub use parametric::{
    BounceParams, ElasticParams, ParamDirection, ParamOutputMode, ParametricConfig,
    ParametricHandle, ParametricKind, RippleParams, StepsParams, WaveParams,
};
pub use presets::{PresetFilterTab, PresetItem, PresetStore};
pub use rel_presets::{
    builtin_rel_presets, RelApplyPrefs, RelBaseRef, RelEasingSeg, RelKeyframeSample,
    RelMotionPreset, RelPrefsPatch, RelPresetSnapshot, RelPresetStore, RelPresetUserData,
    RelPropTrack, RelTargetMode, RelTimingMode, SaveRelPresetInput,
};
pub use settings::{AppSettings, BackdropTheme, ExistingExprPolicy, OvershootPolicy, PresetDockMode};

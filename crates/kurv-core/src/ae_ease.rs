use serde::{Deserialize, Serialize};

use crate::bezier::CubicBezier;
use crate::settings::OvershootPolicy;

/// Target side when applying easing to selected AE keyframes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EaseDirection {
    Out,
    Both,
    In,
}

impl Default for EaseDirection {
    fn default() -> Self {
        Self::Both
    }
}

/// AE-native human-readable influence summary shown in the `OUT (START)` and `IN (END)` cards.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct AeInfluenceSummary {
    pub out_influence_pct: f64,
    pub in_influence_pct: f64,
    pub out_y: f64,
    pub in_y: f64,
    pub has_overshoot: bool,
}

/// Computed `KeyframeEase` pair for one segment between keyframe `k` and `k + 1`.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct AeKeyframeEasePair {
    pub out_speed: f64,
    pub out_influence: f64,
    pub out_slope: f64,
    pub in_speed: f64,
    pub in_influence: f64,
    pub in_slope: f64,
    pub requires_expression: bool,
    pub clipped_overshoot: bool,
}

/// Computes the AE-native percentage readout (`0.1%..=100%`) displayed below the graph.
pub fn influence_summary(bezier: CubicBezier) -> AeInfluenceSummary {
    AeInfluenceSummary {
        out_influence_pct: (bezier.p1x * 100.0).clamp(0.0, 100.0),
        in_influence_pct: ((1.0 - bezier.p2x) * 100.0).clamp(0.0, 100.0),
        out_y: bezier.p1y,
        in_y: bezier.p2y,
        has_overshoot: bezier.has_overshoot(),
    }
}

/// Updates a Bezier curve from edited AE `OUT %` / `IN %` percentages while keeping `y` slopes.
pub fn update_from_influence(
    current: CubicBezier,
    out_pct: Option<f64>,
    in_pct: Option<f64>,
) -> CubicBezier {
    let p1x = out_pct
        .map(|v| (v / 100.0).clamp(0.0, 1.0))
        .unwrap_or(current.p1x);
    let p2x = in_pct
        .map(|v| (1.0 - v / 100.0).clamp(0.0, 1.0))
        .unwrap_or(current.p2x);
    CubicBezier::clamped(p1x, current.p1y, p2x, current.p2y)
}

/// Converts normalized `CubicBezier` handles into After Effects `KeyframeEase` parameters
/// for a segment with duration `dt_sec`, scalar value delta `dv`, and layer `stretch_factor`.
pub fn to_ae_keyframe_ease(
    bezier: CubicBezier,
    dt_sec: f64,
    dv: f64,
    stretch_factor: f64,
    overshoot_policy: OvershootPolicy,
) -> AeKeyframeEasePair {
    let safe_dt = dt_sec.abs().max(1e-5);
    let safe_stretch = if stretch_factor.abs() < 1e-4 {
        1.0
    } else {
        stretch_factor
    };
    let avg_speed = (dv / safe_dt) * safe_stretch;

    let overshoot = bezier.has_overshoot();
    let mut clipped = false;
    let mut requires_expression = false;

    let (p1y, p2y) = if overshoot {
        match overshoot_policy {
            OvershootPolicy::Clip => {
                clipped = true;
                (bezier.p1y.clamp(0.0, 1.0), bezier.p2y.clamp(0.0, 1.0))
            }
            OvershootPolicy::Expression => {
                requires_expression = true;
                (bezier.p1y, bezier.p2y)
            }
            OvershootPolicy::Skip => (bezier.p1y, bezier.p2y),
        }
    } else {
        (bezier.p1y, bezier.p2y)
    };

    let out_dx = bezier.p1x.max(1e-3);
    let in_dx = (1.0 - bezier.p2x).max(1e-3);

    let out_slope = p1y / out_dx;
    let in_slope = (1.0 - p2y) / in_dx;

    AeKeyframeEasePair {
        out_speed: out_slope * avg_speed,
        out_influence: (bezier.p1x * 100.0).clamp(0.1, 100.0),
        out_slope,
        in_speed: in_slope * avg_speed,
        in_influence: ((1.0 - bezier.p2x) * 100.0).clamp(0.1, 100.0),
        in_slope,
        requires_expression,
        clipped_overshoot: clipped,
    }
}

/// Reconstructs normalized `CubicBezier` handles from AE keyframe ease values.
pub fn from_ae_keyframe_ease(
    out_influence: f64,
    out_speed: f64,
    in_influence: f64,
    in_speed: f64,
    dt_sec: f64,
    dv: f64,
    stretch_factor: f64,
) -> CubicBezier {
    let p1x = (out_influence / 100.0).clamp(0.0, 1.0);
    let p2x = (1.0 - in_influence / 100.0).clamp(0.0, 1.0);

    let safe_dt = dt_sec.abs().max(1e-5);
    let safe_stretch = if stretch_factor.abs() < 1e-4 {
        1.0
    } else {
        stretch_factor
    };
    let avg_speed = (dv / safe_dt) * safe_stretch;

    if avg_speed.abs() < 1e-7 {
        return CubicBezier::clamped(p1x, 0.0, p2x, 1.0);
    }

    let out_slope = out_speed / avg_speed;
    let in_slope = in_speed / avg_speed;

    let p1y = (out_slope * p1x).clamp(-2.0, 3.0);
    let p2y = (1.0 - in_slope * (1.0 - p2x)).clamp(-2.0, 3.0);
    CubicBezier::clamped(p1x, p1y, p2x, p2y)
}

/// Generates an ES3-compatible After Effects expression implementing the given `CubicBezier`
/// across adjacent keyframes so overshoot curves work natively on any keyframed property.
pub fn to_ae_expression(bezier: CubicBezier) -> String {
    format!(
        "// Graphframe Cubic Bezier ({p1x:.4}, {p1y:.4}, {p2x:.4}, {p2y:.4})\n\
        (function() {{\n\
        \x20 if (numKeys < 2) return value;\n\
        \x20 var n = nearestKey(time).index;\n\
        \x20 if (key(n).time > time) n--;\n\
        \x20 if (n <= 0) return key(1).value;\n\
        \x20 if (n >= numKeys) return key(numKeys).value;\n\
        \x20 var k1 = key(n), k2 = key(n + 1);\n\
        \x20 var dt = k2.time - k1.time;\n\
        \x20 if (dt <= 0) return k1.value;\n\
        \x20 var x = Math.max(0, Math.min(1, (time - k1.time) / dt));\n\
        \x20 var p1x = {p1x:.4}, p1y = {p1y:.4}, p2x = {p2x:.4}, p2y = {p2y:.4};\n\
        \x20 var lo = 0, hi = 1, t = x, i;\n\
        \x20 for (i = 0; i < 16; i++) {{\n\
        \x20   var u = 1 - t;\n\
        \x20   var sx = 3 * u * u * t * p1x + 3 * u * t * t * p2x + t * t * t;\n\
        \x20   if (Math.abs(sx - x) < 1e-5) break;\n\
        \x20   if (sx < x) lo = t; else hi = t;\n\
        \x20   t = 0.5 * (lo + hi);\n\
        \x20 }}\n\
        \x20 var u2 = 1 - t;\n\
        \x20 var y = 3 * u2 * u2 * t * p1y + 3 * u2 * t * t * p2y + t * t * t;\n\
        \x20 return k1.value + (k2.value - k1.value) * y;\n\
        }})();",
        p1x = bezier.p1x,
        p1y = bezier.p1y,
        p2x = bezier.p2x,
        p2y = bezier.p2y,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_ae_keyframe_ease() {
        let orig = CubicBezier::clamped(0.42, 0.0, 0.58, 1.0);
        let pair = to_ae_keyframe_ease(orig, 1.0, 100.0, 1.0, OvershootPolicy::Clip);
        let back = from_ae_keyframe_ease(
            pair.out_influence,
            pair.out_speed,
            pair.in_influence,
            pair.in_speed,
            1.0,
            100.0,
            1.0,
        );
        assert!((back.p1x - orig.p1x).abs() < 1e-4);
        assert!((back.p1y - orig.p1y).abs() < 1e-4);
        assert!((back.p2x - orig.p2x).abs() < 1e-4);
        assert!((back.p2y - orig.p2y).abs() < 1e-4);
    }

    #[test]
    fn stretch_factor_compensated_on_roundtrip() {
        let orig = CubicBezier::clamped(0.35, 0.15, 0.65, 0.85);
        let pair = to_ae_keyframe_ease(orig, 2.0, 200.0, 0.5, OvershootPolicy::Clip);
        let back = from_ae_keyframe_ease(
            pair.out_influence,
            pair.out_speed,
            pair.in_influence,
            pair.in_speed,
            2.0,
            200.0,
            0.5,
        );
        assert!((back.p1x - orig.p1x).abs() < 1e-3);
        assert!((back.p1y - orig.p1y).abs() < 1e-3);
        assert!((back.p2x - orig.p2x).abs() < 1e-3);
        assert!((back.p2y - orig.p2y).abs() < 1e-3);
    }

    #[test]
    fn overshoot_above_one_preserved_by_default_policy() {
        let orig = CubicBezier::clamped(0.64, 0.05, 0.63, 1.17);
        let pair = to_ae_keyframe_ease(orig, 1.0, 50.0, 1.0, OvershootPolicy::Skip);
        assert!(pair.in_slope < 0.0);
        assert!(!pair.clipped_overshoot);
        let back = from_ae_keyframe_ease(
            pair.out_influence,
            pair.out_speed,
            pair.in_influence,
            pair.in_speed,
            1.0,
            50.0,
            1.0,
        );
        assert!((back.p2y - 1.17).abs() < 1e-3);
    }
}

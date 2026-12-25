use serde::{Deserialize, Serialize};

use crate::ae_ease::{from_ae_keyframe_ease, to_ae_keyframe_ease, AeKeyframeEasePair};
use crate::bezier::{CubicBezier, CurvePoint, GraphViewMode, SampledCurve};
use crate::settings::OvershootPolicy;

/// Curve engine currently active in the editor.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CurveEngine {
    Bezier,
    Custom,
}

impl Default for CurveEngine {
    fn default() -> Self {
        Self::Bezier
    }
}

/// Anchor keyframe node inside a multi-segment `CustomCurve`.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct CustomNode {
    pub x: f64,
    pub y: f64,
}

/// Segment easing between `nodes[i]` and `nodes[i + 1]`, stored as normalized `CubicBezier`.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct CustomSegment {
    pub bezier: CubicBezier,
}

/// Multi-keyframe piecewise cubic Bezier curve supporting 2 to 16 anchor keyframes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CustomCurve {
    pub nodes: Vec<CustomNode>,
    pub segments: Vec<CustomSegment>,
    /// `None` edits/displays all keyframes; `Some(i)` focuses on the 2-keyframe pair `(i, i + 1)`.
    pub focused_segment: Option<usize>,
}

/// Keyframe segment payload read from After Effects (`k` -> `k + 1`).
#[derive(Debug, Clone, Deserialize)]
pub struct AeSegmentReadInput {
    pub x_start: f64,
    pub y_start: f64,
    pub x_end: f64,
    pub y_end: f64,
    pub out_influence: f64,
    pub out_speed: f64,
    pub in_influence: f64,
    pub in_speed: f64,
    pub dt: f64,
    pub dv: f64,
    #[serde(default = "default_one")]
    pub stretch: f64,
}

/// Computed AE apply instructions for one segment of a `CustomCurve`.
#[derive(Debug, Clone, Serialize)]
pub struct CustomAeSegment {
    pub index: usize,
    pub x_start: f64,
    pub y_start: f64,
    pub x_end: f64,
    pub y_end: f64,
    #[serde(flatten)]
    pub ease: AeKeyframeEasePair,
}

impl Default for CustomCurve {
    fn default() -> Self {
        Self {
            nodes: vec![
                CustomNode { x: 0.0, y: 0.0 },
                CustomNode { x: 0.5, y: 0.65 },
                CustomNode { x: 1.0, y: 1.0 },
            ],
            segments: vec![
                CustomSegment {
                    bezier: CubicBezier::default(),
                },
                CustomSegment {
                    bezier: CubicBezier::default(),
                },
            ],
            focused_segment: None,
        }
    }
}

impl CustomCurve {
    /// Returns the currently focused segment index if valid, else `None`.
    pub fn valid_focus(&self) -> Option<usize> {
        self.focused_segment
            .filter(|&idx| idx < self.segments.len())
    }

    /// Returns the active `CubicBezier` (focused segment, or segment 0 if overview).
    pub fn active_bezier(&self) -> CubicBezier {
        let idx = self.valid_focus().unwrap_or(0);
        self.segments
            .get(idx)
            .map(|s| s.bezier)
            .unwrap_or_default()
    }

    /// Updates a specific segment's normalized Bezier handles.
    pub fn set_segment_bezier(&mut self, seg_idx: usize, next: CubicBezier) {
        if let Some(seg) = self.segments.get_mut(seg_idx) {
            seg.bezier = CubicBezier::clamped(next.p1x, next.p1y, next.p2x, next.p2y);
        }
    }

    /// Sets which 2-keyframe segment `(idx, idx + 1)` to focus on, or `None` for all keyframes.
    pub fn set_focus(&mut self, seg_idx: Option<usize>) {
        self.focused_segment = seg_idx.filter(|&i| i < self.segments.len());
    }

    /// Moves an interior anchor node while preventing overlap with neighbors.
    pub fn move_node(&mut self, node_idx: usize, x: f64, y: f64) {
        if node_idx >= self.nodes.len() {
            return;
        }
        let clean_y = if y.is_nan() { 0.0 } else { y.clamp(-1.5, 2.5) };
        if node_idx == 0 {
            self.nodes[0].x = 0.0;
            self.nodes[0].y = clean_y;
            return;
        }
        let last = self.nodes.len() - 1;
        if node_idx == last {
            self.nodes[last].x = 1.0;
            self.nodes[last].y = clean_y;
            return;
        }
        let min_x = self.nodes[node_idx - 1].x + 0.03;
        let max_x = self.nodes[node_idx + 1].x - 0.03;
        let clean_x = if x.is_nan() {
            0.5 * (min_x + max_x)
        } else {
            x.clamp(min_x, max_x.max(min_x))
        };
        self.nodes[node_idx] = CustomNode {
            x: clean_x,
            y: clean_y,
        };
    }

    /// Inserts a new keyframe node at global `x` (or splits the focused/longest segment).
    pub fn insert_node(&mut self, target_x: Option<f64>) -> Option<usize> {
        if self.nodes.len() >= 16 {
            return None;
        }
        let split_seg = if let Some(x) = target_x {
            let cx = x.clamp(0.03, 0.97);
            self.segments
                .iter()
                .enumerate()
                .find(|(i, _)| cx >= self.nodes[*i].x && cx <= self.nodes[*i + 1].x)
                .map(|(i, _)| (i, cx))
                .unwrap_or((0, cx))
        } else if let Some(foc) = self.valid_focus() {
            let x0 = self.nodes[foc].x;
            let x1 = self.nodes[foc + 1].x;
            (foc, 0.5 * (x0 + x1))
        } else {
            let (best_i, _) = self
                .segments
                .iter()
                .enumerate()
                .max_by(|(a, _), (b, _)| {
                    let wa = self.nodes[*a + 1].x - self.nodes[*a].x;
                    let wb = self.nodes[*b + 1].x - self.nodes[*b].x;
                    wa.partial_cmp(&wb).unwrap_or(std::cmp::Ordering::Equal)
                })
                .unwrap_or((0, &self.segments[0]));
            (best_i, 0.5 * (self.nodes[best_i].x + self.nodes[best_i + 1].x))
        };

        let (seg_idx, x_mid) = split_seg;
        let n0 = self.nodes[seg_idx];
        let n1 = self.nodes[seg_idx + 1];
        let span = (n1.x - n0.x).max(1e-4);
        if x_mid - n0.x < 0.025 || n1.x - x_mid < 0.025 {
            return None;
        }

        let local_x = ((x_mid - n0.x) / span).clamp(0.05, 0.95);
        let b = self.segments[seg_idx].bezier;
        let t = b.t_from_x(local_x);
        let local_y = b.sample_y(t);
        let y_mid = n0.y + local_y * (n1.y - n0.y);

        // De Casteljau split in parameter `t` normalized to the two child boxes.
        let (left_b, right_b) = split_cubic_bezier(b, t, local_x, local_y);
        self.nodes.insert(
            seg_idx + 1,
            CustomNode {
                x: x_mid,
                y: y_mid.clamp(-1.5, 2.5),
            },
        );
        self.segments[seg_idx] = CustomSegment { bezier: left_b };
        self.segments
            .insert(seg_idx + 1, CustomSegment { bezier: right_b });
        if let Some(f) = self.focused_segment {
            if f > seg_idx {
                self.focused_segment = Some(f + 1);
            }
        }
        Some(seg_idx + 1)
    }

    /// Removes an interior node (cannot remove start `0` or end `last`).
    pub fn remove_node(&mut self, node_idx: usize) -> bool {
        if self.nodes.len() <= 2 || node_idx == 0 || node_idx >= self.nodes.len() - 1 {
            return false;
        }
        let left_b = self.segments[node_idx - 1].bezier;
        let right_b = self.segments[node_idx].bezier;
        let merged = CubicBezier::clamped(left_b.p1x, left_b.p1y, right_b.p2x, right_b.p2y);
        self.nodes.remove(node_idx);
        self.segments.remove(node_idx);
        self.segments[node_idx - 1] = CustomSegment { bezier: merged };
        if let Some(f) = self.focused_segment {
            if f >= self.segments.len() {
                self.focused_segment = Some(self.segments.len() - 1);
            }
        }
        true
    }

    /// Evaluates normalized global `y` at global `x` in `[0, 1]`.
    pub fn eval_global_y(&self, x: f64) -> f64 {
        let cx = x.clamp(0.0, 1.0);
        for (i, seg) in self.segments.iter().enumerate() {
            let n0 = self.nodes[i];
            let n1 = self.nodes[i + 1];
            if cx <= n1.x + 1e-9 || i == self.segments.len() - 1 {
                let dx = (n1.x - n0.x).max(1e-6);
                let lx = ((cx - n0.x) / dx).clamp(0.0, 1.0);
                let ly = seg.bezier.eval_y(lx);
                return n0.y + ly * (n1.y - n0.y);
            }
        }
        1.0
    }

    /// Evaluates speed magnitude (`|dy/dx|`) at global `x` in `[0, 1]`.
    pub fn eval_global_speed(&self, x: f64) -> f64 {
        let cx = x.clamp(0.0, 1.0);
        for (i, seg) in self.segments.iter().enumerate() {
            let n0 = self.nodes[i];
            let n1 = self.nodes[i + 1];
            if cx <= n1.x + 1e-9 || i == self.segments.len() - 1 {
                let dx = (n1.x - n0.x).max(1e-6);
                let dy = n1.y - n0.y;
                let lx = ((cx - n0.x) / dx).clamp(0.0, 1.0);
                let local_spd = seg.bezier.speed_at_x(lx);
                return (local_spd * (dy / dx)).abs().clamp(0.0, 20.0);
            }
        }
        0.0
    }

    /// Samples either the focused 2-keyframe segment or the full multi-keyframe curve.
    pub fn sample_for_graph(&self, mode: GraphViewMode, samples: usize) -> SampledCurve {
        if let Some(foc) = self.valid_focus() {
            return self.segments[foc].bezier.sample_for_graph(mode, samples);
        }

        let count = samples.max(32);
        match mode {
            GraphViewMode::Val => {
                let mut points = Vec::with_capacity(count + 1);
                let mut min_y = 0.0_f64;
                let mut max_y = 1.0_f64;
                for i in 0..=count {
                    let x = i as f64 / count as f64;
                    let y = self.eval_global_y(x);
                    min_y = min_y.min(y);
                    max_y = max_y.max(y);
                    points.push(CurvePoint { x, y });
                }
                SampledCurve {
                    mode,
                    points,
                    min_y,
                    max_y,
                    peak_speed: self.estimate_global_peak_speed(count),
                }
            }
            GraphViewMode::Spd => {
                let mut raw = Vec::with_capacity(count + 1);
                let mut peak = 0.01_f64;
                for i in 0..=count {
                    let x = i as f64 / count as f64;
                    let s = self.eval_global_speed(x);
                    peak = peak.max(s);
                    raw.push((x, s));
                }
                let points = raw
                    .into_iter()
                    .map(|(x, s)| CurvePoint { x, y: s / peak })
                    .collect();
                SampledCurve {
                    mode,
                    points,
                    min_y: 0.0,
                    max_y: 1.0,
                    peak_speed: peak,
                }
            }
        }
    }

    fn estimate_global_peak_speed(&self, samples: usize) -> f64 {
        let mut peak = 0.0_f64;
        for i in 0..=samples {
            let x = i as f64 / samples as f64;
            peak = peak.max(self.eval_global_speed(x));
        }
        peak
    }

    /// Reconstructs a `CustomCurve` from N keyframe segments read from After Effects.
    pub fn from_ae_segments(segs: &[AeSegmentReadInput]) -> Option<Self> {
        if segs.is_empty() {
            return None;
        }
        let mut nodes = Vec::with_capacity(segs.len() + 1);
        let mut segments = Vec::with_capacity(segs.len());
        nodes.push(CustomNode {
            x: segs[0].x_start.clamp(0.0, 1.0),
            y: segs[0].y_start.clamp(-1.5, 2.5),
        });
        for seg in segs {
            nodes.push(CustomNode {
                x: seg.x_end.clamp(0.0, 1.0),
                y: seg.y_end.clamp(-1.5, 2.5),
            });
            let bezier = from_ae_keyframe_ease(
                seg.out_influence,
                seg.out_speed,
                seg.in_influence,
                seg.in_speed,
                seg.dt,
                seg.dv,
                seg.stretch,
            );
            segments.push(CustomSegment { bezier });
        }
        Some(Self {
            nodes,
            segments,
            focused_segment: None,
        })
    }

    /// Computes AE `KeyframeEase` parameters for each segment of the Custom curve.
    pub fn to_ae_segments(
        &self,
        total_dt: f64,
        total_dv: f64,
        stretch: f64,
        overshoot_policy: OvershootPolicy,
    ) -> Vec<CustomAeSegment> {
        self.segments
            .iter()
            .enumerate()
            .map(|(i, seg)| {
                let n0 = self.nodes[i];
                let n1 = self.nodes[i + 1];
                let seg_dt = ((n1.x - n0.x) * total_dt).max(1e-4);
                let seg_dv = (n1.y - n0.y) * total_dv;
                let pair: AeKeyframeEasePair =
                    to_ae_keyframe_ease(seg.bezier, seg_dt, seg_dv, stretch, overshoot_policy);
                CustomAeSegment {
                    index: i,
                    x_start: n0.x,
                    y_start: n0.y,
                    x_end: n1.x,
                    y_end: n1.y,
                    ease: pair,
                }
            })
            .collect()
    }
}

fn split_cubic_bezier(b: CubicBezier, t: f64, local_x: f64, local_y: f64) -> (CubicBezier, CubicBezier) {
    let q0x = b.p1x * t;
    let q0y = b.p1y * t;
    let q1x = b.p1x + (b.p2x - b.p1x) * t;
    let q1y = b.p1y + (b.p2y - b.p1y) * t;
    let q2x = b.p2x + (1.0 - b.p2x) * t;
    let q2y = b.p2y + (1.0 - b.p2y) * t;

    let r0x = q0x + (q1x - q0x) * t;
    let r0y = q0y + (q1y - q0y) * t;
    let r1x = q1x + (q2x - q1x) * t;
    let r1y = q1y + (q2y - q1y) * t;

    let lx = local_x.max(1e-4);
    let ly = if local_y.abs() < 1e-4 { 1.0 } else { local_y };
    let left = CubicBezier::clamped(
        q0x / lx,
        if local_y.abs() < 1e-4 { 0.0 } else { q0y / ly },
        r0x / lx,
        if local_y.abs() < 1e-4 { 1.0 } else { r0y / ly },
    );

    let rx = (1.0 - local_x).max(1e-4);
    let ry = 1.0 - local_y;
    let right = CubicBezier::clamped(
        (r1x - local_x) / rx,
        if ry.abs() < 1e-4 { 0.0 } else { (r1y - local_y) / ry },
        (q2x - local_x) / rx,
        if ry.abs() < 1e-4 { 1.0 } else { (q2y - local_y) / ry },
    );
    (left, right)
}

fn default_one() -> f64 {
    1.0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn insert_and_focus_preserve_shape() {
        let mut curve = CustomCurve::default();
        assert_eq!(curve.nodes.len(), 3);
        assert_eq!(curve.segments.len(), 2);

        let before = curve.eval_global_y(0.25);
        let new_idx = curve.insert_node(Some(0.25)).unwrap();
        assert_eq!(new_idx, 1);
        assert_eq!(curve.nodes.len(), 4);
        assert!((curve.eval_global_y(0.25) - before).abs() < 1e-3);

        curve.set_focus(Some(2));
        assert_eq!(curve.valid_focus(), Some(2));
        let sampled = curve.sample_for_graph(GraphViewMode::Val, 32);
        assert!((sampled.points[0].y).abs() < 1e-9);
        assert!((sampled.points[32].y - 1.0).abs() < 1e-9);

        assert!(curve.remove_node(1));
        assert_eq!(curve.nodes.len(), 3);
        assert!(!curve.remove_node(0));
    }
}

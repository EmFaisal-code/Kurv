use serde::{Deserialize, Serialize};

/// Graph visualization mode in the main Curve page.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum GraphViewMode {
    Val,
    Spd,
}

/// 2D point on an evaluated curve canvas.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct CurvePoint {
    pub x: f64,
    pub y: f64,
}

/// Sampled curve payload ready for SVG path rendering.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SampledCurve {
    pub mode: GraphViewMode,
    pub points: Vec<CurvePoint>,
    pub min_y: f64,
    pub max_y: f64,
    pub peak_speed: f64,
}

/// Normalized cubic Bezier ease curve defined by handles `P1(p1x, p1y)` and `P2(p2x, p2y)`.
///
/// Endpoints are fixed at `P0(0, 0)` and `P3(1, 1)`. Handle `x` values stay in `[0, 1]`,
/// while `y` values may overshoot outside `[0, 1]` for anticipate/overshoot motion.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct CubicBezier {
    pub p1x: f64,
    pub p1y: f64,
    pub p2x: f64,
    pub p2y: f64,
}

impl Default for CubicBezier {
    fn default() -> Self {
        Self {
            p1x: 0.42,
            p1y: 0.0,
            p2x: 0.58,
            p2y: 1.0,
        }
    }
}

impl CubicBezier {
    /// Creates a new `CubicBezier` with handle X coordinates clamped to `[0.0, 1.0]`
    /// and Y coordinates clamped safely to `[-2.0, 3.0]`.
    pub fn clamped(p1x: f64, p1y: f64, p2x: f64, p2y: f64) -> Self {
        Self {
            p1x: clamp_unit(p1x),
            p1y: clamp_y(p1y),
            p2x: clamp_unit(p2x),
            p2y: clamp_y(p2y),
        }
    }

    /// Evaluates `x(t)` along the cubic Bezier for parameter `t` in `[0, 1]`.
    #[inline]
    pub fn sample_x(self, t: f64) -> f64 {
        let u = 1.0 - t;
        3.0 * u * u * t * self.p1x + 3.0 * u * t * t * self.p2x + t * t * t
    }

    /// Evaluates `y(t)` along the cubic Bezier for parameter `t` in `[0, 1]`.
    #[inline]
    pub fn sample_y(self, t: f64) -> f64 {
        let u = 1.0 - t;
        3.0 * u * u * t * self.p1y + 3.0 * u * t * t * self.p2y + t * t * t
    }

    /// Derivative `dx/dt` at parameter `t`.
    #[inline]
    pub fn dx_dt(self, t: f64) -> f64 {
        let u = 1.0 - t;
        3.0 * u * u * self.p1x
            + 6.0 * u * t * (self.p2x - self.p1x)
            + 3.0 * t * t * (1.0 - self.p2x)
    }

    /// Derivative `dy/dt` at parameter `t`.
    #[inline]
    pub fn dy_dt(self, t: f64) -> f64 {
        let u = 1.0 - t;
        3.0 * u * u * self.p1y
            + 6.0 * u * t * (self.p2y - self.p1y)
            + 3.0 * t * t * (1.0 - self.p2y)
    }

    /// Solves parameter `t` for a normalized time `x` in `[0, 1]` using
    /// Newton-Raphson iteration with deterministic bisection fallback.
    pub fn t_from_x(self, x: f64) -> f64 {
        if x <= 0.0 {
            return 0.0;
        }
        if x >= 1.0 {
            return 1.0;
        }

        let mut t = x;
        for _ in 0..8 {
            let err = self.sample_x(t) - x;
            if err.abs() < 1e-8 {
                return clamp_unit(t);
            }
            let d = self.dx_dt(t);
            if d.abs() < 1e-6 {
                break;
            }
            let next = t - err / d;
            if !(0.0..=1.0).contains(&next) {
                break;
            }
            t = next;
        }

        let mut lo = 0.0;
        let mut hi = 1.0;
        for _ in 0..56 {
            let mid = 0.5 * (lo + hi);
            let xm = self.sample_x(mid);
            if (xm - x).abs() < 1e-9 {
                return mid;
            }
            if xm < x {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        0.5 * (lo + hi)
    }

    /// Returns normalized progress `y` for normalized time `x` (`Value Graph`).
    pub fn eval_y(self, x: f64) -> f64 {
        self.sample_y(self.t_from_x(x))
    }

    /// Returns instantaneous normalized velocity `dy/dx` at normalized time `x`.
    pub fn speed_at_x(self, x: f64) -> f64 {
        let t = self.t_from_x(x);
        let dx = self.dx_dt(t);
        if dx.abs() < 1e-5 {
            let eps = 1e-4;
            let x0 = (x - eps).max(0.0);
            let x1 = (x + eps).min(1.0);
            let span = (x1 - x0).max(1e-6);
            return (self.eval_y(x1) - self.eval_y(x0)) / span;
        }
        self.dy_dt(t) / dx
    }

    /// Time- and value-inverted Bezier (`1 - P2`, `1 - P1`), preserving shape symmetry.
    pub fn invert(self) -> Self {
        Self::clamped(1.0 - self.p2x, 1.0 - self.p2y, 1.0 - self.p1x, 1.0 - self.p1y)
    }

    /// Flips handle Y values (`1 - p1y`, `1 - p2y`) to invert the speed profile
    /// between Slow-Fast-Slow (`^` mountain) and Fast-Slow-Fast (`U` valley).
    pub fn flip_speed(self) -> Self {
        if self.p1x <= 1e-4 && self.p2x >= 1.0 - 1e-4 {
            return Self::clamped(0.35, 0.9, 0.65, 0.1);
        }
        Self::clamped(self.p1x, 1.0 - self.p1y, self.p2x, 1.0 - self.p2y)
    }

    /// Returns `true` if either handle `y` overshoots outside `[0.0, 1.0]`.
    pub fn has_overshoot(self) -> bool {
        self.p1y < -1e-4 || self.p1y > 1.0 + 1e-4 || self.p2y < -1e-4 || self.p2y > 1.0 + 1e-4
    }

    /// Formats standard CSS `cubic-bezier(x1, y1, x2, y2)`.
    pub fn css_string(self) -> String {
        format!(
            "cubic-bezier({:.2}, {:.2}, {:.2}, {:.2})",
            self.p1x, self.p1y, self.p2x, self.p2y
        )
    }

    /// Parses CSS `cubic-bezier(...)` or 4 comma/space-separated numbers.
    pub fn parse_css(input: &str) -> Option<Self> {
        let trimmed = input.trim();
        let inner = if let Some(rest) = trimmed
            .strip_prefix("cubic-bezier(")
            .or_else(|| trimmed.strip_prefix("CUBIC-BEZIER("))
        {
            rest.strip_suffix(')')?.trim()
        } else {
            trimmed.trim_matches(|c| c == '(' || c == ')')
        };

        let nums: Vec<f64> = inner
            .split(|c: char| c == ',' || c.is_whitespace())
            .filter(|s| !s.is_empty())
            .filter_map(|s| s.parse::<f64>().ok())
            .collect();

        if nums.len() != 4 || nums.iter().any(|v| !v.is_finite()) {
            return None;
        }
        Some(Self::clamped(nums[0], nums[1], nums[2], nums[3]))
    }

    /// Samples the curve for SVG rendering in either Value or Speed graph mode.
    pub fn sample_for_graph(self, mode: GraphViewMode, samples: usize) -> SampledCurve {
        let count = samples.max(16);
        match mode {
            GraphViewMode::Val => {
                let mut points = Vec::with_capacity(count + 1);
                let mut min_y: f64 = 0.0;
                let mut max_y: f64 = 1.0;
                for i in 0..=count {
                    let x = i as f64 / count as f64;
                    let y = self.eval_y(x);
                    min_y = min_y.min(y);
                    max_y = max_y.max(y);
                    points.push(CurvePoint { x, y });
                }
                SampledCurve {
                    mode,
                    points,
                    min_y,
                    max_y,
                    peak_speed: self.estimate_peak_speed(count),
                }
            }
            GraphViewMode::Spd => {
                let mut raw = Vec::with_capacity(count + 1);
                let mut peak = 0.01_f64;
                let mut min_s = 0.0_f64;
                for i in 0..=count {
                    let t = i as f64 / count as f64;
                    let x = self.sample_x(t).clamp(0.0, 1.0);
                    let dx = self.dx_dt(t);
                    let dy = self.dy_dt(t);
                    let denom = if dx >= 0.0 { dx.max(1e-3) } else { dx.min(-1e-3) };
                    let s = (dy / denom).clamp(-60.0, 60.0);
                    peak = peak.max(s.abs());
                    min_s = min_s.min(s);
                    raw.push((x, s));
                }
                let points = raw
                    .into_iter()
                    .map(|(x, s)| CurvePoint { x, y: s / peak })
                    .collect();
                SampledCurve {
                    mode,
                    points,
                    min_y: (min_s / peak).min(0.0),
                    max_y: 1.0,
                    peak_speed: peak,
                }
            }
        }
    }

    fn estimate_peak_speed(self, samples: usize) -> f64 {
        let count = samples.max(16);
        let mut peak = 0.0_f64;
        for i in 0..=count {
            let t = i as f64 / count as f64;
            let dx = self.dx_dt(t);
            let dy = self.dy_dt(t);
            let denom = if dx >= 0.0 { dx.max(1e-3) } else { dx.min(-1e-3) };
            peak = peak.max((dy / denom).abs().clamp(0.0, 60.0));
        }
        peak
    }
}

#[inline]
fn clamp_unit(v: f64) -> f64 {
    if v.is_nan() {
        0.5
    } else {
        v.clamp(0.0, 1.0)
    }
}

#[inline]
fn clamp_y(v: f64) -> f64 {
    if v.is_nan() {
        0.0
    } else {
        v.clamp(-2.0, 3.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn endpoints_and_ease_symmetry() {
        let ease = CubicBezier::default();
        assert!((ease.eval_y(0.0) - 0.0).abs() < 1e-9);
        assert!((ease.eval_y(1.0) - 1.0).abs() < 1e-9);
        assert!((ease.eval_y(0.5) - 0.5).abs() < 1e-3);
    }

    #[test]
    fn invert_ease_in_gives_ease_out() {
        let ease_in = CubicBezier::clamped(0.42, 0.0, 1.0, 1.0);
        let inv = ease_in.invert();
        assert!((inv.p1x - 0.0).abs() < 1e-9);
        assert!((inv.p1y - 0.0).abs() < 1e-9);
        assert!((inv.p2x - 0.58).abs() < 1e-9);
        assert!((inv.p2y - 1.0).abs() < 1e-9);
    }

    #[test]
    fn parse_css_formats() {
        let b = CubicBezier::parse_css("cubic-bezier(0.16, 1, 0.30, 1)").unwrap();
        assert!((b.p1x - 0.16).abs() < 1e-9);
        assert!((b.p2y - 1.0).abs() < 1e-9);

        let b2 = CubicBezier::parse_css("0.85, -0.2, 0.15, 1.2").unwrap();
        assert!((b2.p1y + 0.2).abs() < 1e-9);
        assert!(b2.has_overshoot());
    }

    #[test]
    fn speed_graph_peaks_at_midpoint_for_symmetric_ease() {
        let ease = CubicBezier::default();
        let sampled = ease.sample_for_graph(GraphViewMode::Spd, 64);
        assert!((sampled.points[0].y).abs() < 1e-3);
        assert!((sampled.points[32].y - 1.0).abs() < 1e-2);
        assert!((sampled.points[64].y).abs() < 1e-3);
    }

    #[test]
    fn flip_speed_toggles_valley_and_mountain() {
        let ease = CubicBezier::default();
        let u_curve = ease.flip_speed();
        assert!((u_curve.p1y - 1.0).abs() < 1e-9);
        assert!((u_curve.p2y - 0.0).abs() < 1e-9);
        assert!(u_curve.speed_at_x(0.0) > u_curve.speed_at_x(0.5));
        assert_eq!(u_curve.flip_speed(), ease);
    }
}

use std::f64::consts::PI;

use serde::{Deserialize, Serialize};

use crate::ae_ease::to_ae_keyframe_ease;
use crate::bezier::{CubicBezier, CurvePoint, GraphViewMode, SampledCurve};
use crate::custom::CustomAeSegment;
use crate::settings::OvershootPolicy;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ParametricKind {
    Elastic,
    Bounce,
    Wave,
    Ripple,
    Steps,
}

impl Default for ParametricKind {
    fn default() -> Self {
        Self::Elastic
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ParamDirection {
    Out,
    In,
    InOut,
}

impl Default for ParamDirection {
    fn default() -> Self {
        Self::Out
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ParamOutputMode {
    Expression,
    Bake,
}

impl Default for ParamOutputMode {
    fn default() -> Self {
        Self::Expression
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct ElasticParams {
    pub amplitude: f64,
    pub frequency: f64,
    pub decay: f64,
    #[serde(default)]
    pub ramp: f64,
}

impl Default for ElasticParams {
    fn default() -> Self {
        Self {
            amplitude: 1.0,
            frequency: 2.5,
            decay: 5.0,
            ramp: 0.0,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct BounceParams {
    pub bounces: u32,
    pub gravity: f64,
    pub squash: f64,
}

impl Default for BounceParams {
    fn default() -> Self {
        Self {
            bounces: 4,
            gravity: 2.4,
            squash: 0.0,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct WaveParams {
    pub amplitude: f64,
    pub frequency: f64,
    pub damping: f64,
}

impl Default for WaveParams {
    fn default() -> Self {
        Self {
            amplitude: 1.0,
            frequency: 2.0,
            damping: 0.0,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct RippleParams {
    pub amplitude: f64,
    pub frequency: f64,
    pub damping: f64,
}

impl Default for RippleParams {
    fn default() -> Self {
        Self {
            amplitude: 0.55,
            frequency: 3.0,
            damping: 1.5,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct StepsParams {
    pub steps: u32,
    pub bias: f64,
    pub smoothness: f64,
}

impl Default for StepsParams {
    fn default() -> Self {
        Self {
            steps: 5,
            bias: 0.5,
            smoothness: 0.0,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct ParametricHandle {
    pub id: String,
    pub label: String,
    pub x: f64,
    pub y: f64,
    pub stem_x: f64,
    pub stem_y: f64,
    pub color: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ParametricConfig {
    pub kind: ParametricKind,
    pub direction: ParamDirection,
    pub output_mode: ParamOutputMode,
    pub elastic: ElasticParams,
    pub bounce: BounceParams,
    #[serde(default)]
    pub wave: WaveParams,
    #[serde(default)]
    pub ripple: RippleParams,
    #[serde(default)]
    pub steps: StepsParams,
}

impl Default for ParametricConfig {
    fn default() -> Self {
        Self {
            kind: ParametricKind::Elastic,
            direction: ParamDirection::Out,
            output_mode: ParamOutputMode::Expression,
            elastic: ElasticParams::default(),
            bounce: BounceParams::default(),
            wave: WaveParams::default(),
            ripple: RippleParams::default(),
            steps: StepsParams::default(),
        }
    }
}

impl ParametricConfig {
    pub fn sanitized(mut self) -> Self {
        self.elastic.amplitude = self.elastic.amplitude.clamp(0.1, 3.0);
        self.elastic.frequency = self.elastic.frequency.clamp(0.5, 30.0);
        self.elastic.decay = self.elastic.decay.clamp(1.0, 12.0);
        self.elastic.ramp = self.elastic.ramp.clamp(0.0, 0.85);
        self.bounce.bounces = self.bounce.bounces.clamp(1, 32);
        self.bounce.gravity = self.bounce.gravity.clamp(1.2, 5.0);
        self.bounce.squash = self.bounce.squash.clamp(0.0, 0.45);
        self.wave.amplitude = self.wave.amplitude.clamp(0.1, 2.0);
        self.wave.frequency = self.wave.frequency.clamp(0.5, 30.0);
        self.wave.damping = self.wave.damping.clamp(0.0, 5.0);
        self.ripple.amplitude = self.ripple.amplitude.clamp(0.05, 2.0);
        self.ripple.frequency = self.ripple.frequency.clamp(0.5, 30.0);
        self.ripple.damping = self.ripple.damping.clamp(0.0, 6.0);
        self.steps.steps = self.steps.steps.clamp(2, 48);
        self.steps.bias = self.steps.bias.clamp(0.1, 0.9);
        self.steps.smoothness = self.steps.smoothness.clamp(0.0, 0.85);
        self
    }

    fn eval_elastic_out(&self, t: f64) -> f64 {
        if t <= 0.0 {
            return 0.0;
        }
        if t >= 1.0 {
            return 1.0;
        }
        let amp = self.elastic.amplitude.clamp(0.1, 3.0);
        let freq = self.elastic.frequency.clamp(0.5, 30.0);
        let decay = self.elastic.decay.clamp(1.0, 12.0);
        let ramp = self.elastic.ramp.clamp(0.0, 0.85);
        let u = if ramp > 1e-4 {
            t.powf(1.0 + ramp * 2.0)
        } else {
            t
        };
        let env = (-decay * u).exp() * (1.0 - u * u * u);
        1.0 - env * (1.0 - amp + amp * (freq * 2.0 * PI * u).cos())
    }

    fn bounce_segments(&self) -> Vec<(f64, f64, f64)> {
        // Returns (t_start, t_end, peak_drop_height) for each parabolic arc
        let n = self.bounce.bounces.clamp(1, 32) as usize;
        let e = (1.0 / self.bounce.gravity.clamp(1.2, 5.0)).clamp(0.15, 0.85);
        let mut weights = Vec::with_capacity(n);
        weights.push(1.0_f64);
        for k in 1..n {
            weights.push(2.0 * e.powi(k as i32));
        }
        let total: f64 = weights.iter().sum();
        let mut acc = 0.0;
        let mut arcs = Vec::with_capacity(n);
        for (k, w) in weights.into_iter().enumerate() {
            let t0 = acc / total;
            acc += w;
            let t1 = if k + 1 == n { 1.0 } else { acc / total };
            let h = if k == 0 { 1.0 } else { e.powi((2 * k) as i32) };
            arcs.push((t0, t1, h));
        }
        arcs
    }

    fn eval_bounce_out(&self, t: f64) -> f64 {
        if t <= 0.0 {
            return 0.0;
        }
        if t >= 1.0 {
            return 1.0;
        }
        let squash = self.bounce.squash.clamp(0.0, 0.45);
        for (idx, (t0, t1, h)) in self.bounce_segments().into_iter().enumerate() {
            if t <= t1 + 1e-9 {
                let span = (t1 - t0).max(1e-6);
                let mut u = ((t - t0) / span).clamp(0.0, 1.0);
                if squash > 0.0 && idx > 0 {
                    // Cushion slightly near impact edges (u=0 and u=1)
                    let edge = squash * 0.45;
                    if u < edge {
                        u = 0.0;
                    } else if u > 1.0 - edge {
                        u = 1.0;
                    } else {
                        u = (u - edge) / (1.0 - 2.0 * edge);
                    }
                }
                if idx == 0 {
                    return u * u;
                }
                return 1.0 - h * 4.0 * u * (1.0 - u);
            }
        }
        1.0
    }

    fn eval_wave(&self, t: f64) -> f64 {
        let t = t.clamp(0.0, 1.0);
        let amp = self.wave.amplitude.clamp(0.1, 2.0);
        let omega = self.wave.frequency.clamp(0.5, 30.0) * 2.0 * PI;
        let damp = self.wave.damping.clamp(0.0, 5.0);
        match self.direction {
            ParamDirection::Out => {
                let raw = 0.5 * (1.0 - (omega * t).cos());
                amp * raw * (-damp * t).exp()
            }
            ParamDirection::In => {
                let raw = 0.5 * (1.0 - (omega * t).cos());
                amp * raw * (-damp * (1.0 - t)).exp()
            }
            ParamDirection::InOut => {
                let env = (-damp * (t - 0.5).abs() * 2.0).exp();
                0.5 + 0.5 * amp * (omega * t).sin() * env
            }
        }
    }

    fn eval_ripple_out(&self, t: f64) -> f64 {
        if t <= 0.0 {
            return 0.0;
        }
        if t >= 1.0 {
            return 1.0;
        }
        let amp = self.ripple.amplitude.clamp(0.05, 2.0);
        let omega = self.ripple.frequency.clamp(0.5, 30.0) * 2.0 * PI;
        let damp = self.ripple.damping.clamp(0.0, 6.0);
        let env = (-damp * t).exp() * (1.0 - (-14.0 * t).exp()) * (1.0 - t).powf(0.35);
        t + amp * 0.55 * env * (omega * t).sin()
    }

    fn eval_steps_out(&self, t: f64) -> f64 {
        if t <= 0.0 {
            return 0.0;
        }
        if t >= 1.0 {
            return 1.0;
        }
        let n = self.steps.steps.clamp(2, 48);
        let bias = self.steps.bias.clamp(0.1, 0.9);
        let smooth = self.steps.smoothness.clamp(0.0, 0.85);
        let pow_exp = (0.5 / bias).clamp(0.35, 3.0);
        let u = t.powf(pow_exp);
        let scaled = u * (n as f64 - 0.001);
        let k = scaled.floor() as u32;
        if k >= n - 1 {
            return 1.0;
        }
        let denom = (n - 1) as f64;
        if smooth > 0.001 {
            let frac = scaled - k as f64;
            let edge = 1.0 - smooth;
            let s = ((frac - edge) / smooth).clamp(0.0, 1.0);
            let ss = s * s * (3.0 - 2.0 * s);
            return (k as f64 + ss) / denom;
        }
        k as f64 / denom
    }

    fn eval_out(&self, t: f64) -> f64 {
        match self.kind {
            ParametricKind::Elastic => self.eval_elastic_out(t),
            ParametricKind::Bounce => self.eval_bounce_out(t),
            ParametricKind::Wave => self.eval_wave(t),
            ParametricKind::Ripple => self.eval_ripple_out(t),
            ParametricKind::Steps => self.eval_steps_out(t),
        }
    }

    pub fn eval(&self, x: f64) -> f64 {
        let t = x.clamp(0.0, 1.0);
        if self.kind == ParametricKind::Wave {
            return self.eval_wave(t);
        }
        match self.direction {
            ParamDirection::Out => self.eval_out(t),
            ParamDirection::In => 1.0 - self.eval_out(1.0 - t),
            ParamDirection::InOut => {
                if t < 0.5 {
                    0.5 * (1.0 - self.eval_out(1.0 - 2.0 * t))
                } else {
                    0.5 + 0.5 * self.eval_out(2.0 * t - 1.0)
                }
            }
        }
    }

    fn map_dir_x(&self, tx: f64) -> Vec<f64> {
        match self.direction {
            ParamDirection::Out => vec![tx],
            ParamDirection::In => vec![1.0 - tx],
            ParamDirection::InOut => vec![0.5 * (1.0 - tx), 0.5 + 0.5 * tx],
        }
    }

    pub fn sample_for_graph(&self, view_mode: GraphViewMode, samples: usize) -> SampledCurve {
        let n = samples.max(48);
        match view_mode {
            GraphViewMode::Val => {
                let mut xs = Vec::with_capacity(n + 48);
                for i in 0..=n {
                    xs.push(i as f64 / n as f64);
                }
                // Insert exact cusp / riser coordinates so Bounce & Steps never look blunted
                match self.kind {
                    ParametricKind::Bounce => {
                        for (t0, t1, _) in self.bounce_segments() {
                            for mx in self.map_dir_x(t0) {
                                xs.push(mx.clamp(0.0, 1.0));
                            }
                            for mx in self.map_dir_x(t1) {
                                xs.push(mx.clamp(0.0, 1.0));
                            }
                        }
                    }
                    ParametricKind::Steps => {
                        let count = self.steps.steps.clamp(2, 24);
                        let bias = self.steps.bias.clamp(0.1, 0.9);
                        let pow_exp = (0.5 / bias).clamp(0.35, 3.0);
                        for k in 1..count {
                            let u = k as f64 / (count as f64 - 0.001);
                            let tx = u.clamp(0.0, 1.0).powf(1.0 / pow_exp);
                            for mx in self.map_dir_x(tx) {
                                xs.push((mx - 1e-4).clamp(0.0, 1.0));
                                xs.push((mx + 1e-4).clamp(0.0, 1.0));
                            }
                        }
                    }
                    _ => {}
                }
                xs.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
                xs.dedup_by(|a, b| (*a - *b).abs() < 1e-6);

                let mut points = Vec::with_capacity(xs.len());
                let mut min_y = 0.0_f64;
                let mut max_y = 1.0_f64;
                for x in xs {
                    let y = self.eval(x);
                    min_y = min_y.min(y);
                    max_y = max_y.max(y);
                    points.push(CurvePoint { x, y });
                }
                SampledCurve {
                    mode: GraphViewMode::Val,
                    points,
                    min_y,
                    max_y,
                    peak_speed: 1.0,
                }
            }
            GraphViewMode::Spd => {
                let eps = 1.0 / (n as f64 * 4.0);
                let mut raw = Vec::with_capacity(n + 1);
                let mut peak = 0.01_f64;
                let mut min_s = 0.0_f64;
                for i in 0..=n {
                    let x = i as f64 / n as f64;
                    let x0 = (x - eps).max(0.0);
                    let x1 = (x + eps).min(1.0);
                    let s = ((self.eval(x1) - self.eval(x0)) / (x1 - x0).max(1e-6))
                        .clamp(-16.0, 16.0);
                    peak = peak.max(s.abs());
                    min_s = min_s.min(s);
                    raw.push((x, s));
                }
                let points = raw
                    .into_iter()
                    .map(|(x, s)| CurvePoint { x, y: s / peak })
                    .collect();
                SampledCurve {
                    mode: GraphViewMode::Spd,
                    points,
                    min_y: (min_s / peak).min(0.0),
                    max_y: 1.0,
                    peak_speed: peak,
                }
            }
        }
    }

    pub fn to_ae_expression(&self) -> String {
        let dir_idx = match self.direction {
            ParamDirection::Out => 0,
            ParamDirection::In => 1,
            ParamDirection::InOut => 2,
        };
        let core_body = match self.kind {
            ParametricKind::Elastic => {
                let amp = self.elastic.amplitude;
                let freq = self.elastic.frequency;
                let decay = self.elastic.decay;
                let ramp = self.elastic.ramp.clamp(0.0, 0.85);
                format!(
                    "function gfOut(t) {{\n  if (t <= 0) return 0;\n  if (t >= 1) return 1;\n  var u = ({ramp:.4} > 0.0001) ? Math.pow(t, 1 + {ramp:.4} * 2) : t;\n  var env = Math.exp(-{decay:.4} * u) * (1 - u * u * u);\n  return 1 - env * (1 - {amp:.4} + {amp:.4} * Math.cos({freq:.4} * Math.PI * 2 * u));\n}}"
                )
            }
            ParametricKind::Bounce => {
                let n = self.bounce.bounces.clamp(1, 32);
                let e = (1.0 / self.bounce.gravity.clamp(1.2, 5.0)).clamp(0.15, 0.85);
                let squash = self.bounce.squash;
                format!(
                    "function gfOut(t) {{\n  if (t <= 0) return 0;\n  if (t >= 1) return 1;\n  var n = {n};\n  var e = {e:.5};\n  var squash = {squash:.4};\n  var w = [1], tot = 1;\n  for (var k = 1; k < n; k++) {{ var wk = 2 * Math.pow(e, k); w.push(wk); tot += wk; }}\n  var acc = 0;\n  for (var k = 0; k < n; k++) {{\n    var t0 = acc / tot; acc += w[k]; var t1 = (k + 1 === n) ? 1 : acc / tot;\n    if (t <= t1 + 1e-6) {{\n      var u = Math.max(0, Math.min(1, (t - t0) / Math.max(1e-6, t1 - t0)));\n      if (squash > 0 && k > 0) {{\n        var edge = squash * 0.45;\n        u = (u < edge) ? 0 : (u > 1 - edge ? 1 : (u - edge) / (1 - 2 * edge));\n      }}\n      if (k === 0) return u * u;\n      var h = Math.pow(e, 2 * k);\n      return 1 - h * 4 * u * (1 - u);\n    }}\n  }}\n  return 1;\n}}"
                )
            }
            ParametricKind::Wave => {
                let amp = self.wave.amplitude.clamp(0.1, 2.0);
                let freq = self.wave.frequency.clamp(0.5, 30.0);
                let damp = self.wave.damping.clamp(0.0, 5.0);
                format!(
                    "function gfWave(t, dir) {{\n  var omega = {freq:.4} * 2 * Math.PI;\n  if (dir === 2) return 0.5 + 0.5 * {amp:.4} * Math.sin(omega * t) * Math.exp(-{damp:.4} * Math.abs(t - 0.5) * 2);\n  var raw = 0.5 * (1 - Math.cos(omega * t));\n  var env = (dir === 1) ? Math.exp(-{damp:.4} * (1 - t)) : Math.exp(-{damp:.4} * t);\n  return {amp:.4} * raw * env;\n}}"
                )
            }
            ParametricKind::Ripple => {
                let amp = self.ripple.amplitude;
                let freq = self.ripple.frequency;
                let damp = self.ripple.damping;
                format!(
                    "function gfOut(t) {{\n  if (t <= 0) return 0;\n  if (t >= 1) return 1;\n  var omega = {freq:.4} * 2 * Math.PI;\n  var env = Math.exp(-{damp:.4} * t) * (1 - Math.exp(-14 * t)) * Math.pow(1 - t, 0.35);\n  return t + {amp:.4} * 0.55 * env * Math.sin(omega * t);\n}}"
                )
            }
            ParametricKind::Steps => {
                let n = self.steps.steps.clamp(2, 48);
                let bias = self.steps.bias.clamp(0.1, 0.9);
                let smooth = self.steps.smoothness.clamp(0.0, 0.85);
                let pow_exp = (0.5 / bias).clamp(0.35, 3.0);
                format!(
                    "function gfOut(t) {{\n  if (t <= 0) return 0;\n  if (t >= 1) return 1;\n  var n = {n}, smooth = {smooth:.4};\n  var u = Math.pow(t, {pow_exp:.5});\n  var scaled = u * (n - 0.001);\n  var k = Math.floor(scaled);\n  if (k >= n - 1) return 1;\n  if (smooth > 0.001) {{\n    var frac = scaled - k, edge = 1 - smooth;\n    var s = Math.max(0, Math.min(1, (frac - edge) / smooth));\n    return (k + s * s * (3 - 2 * s)) / (n - 1);\n  }}\n  return k / (n - 1);\n}}"
                )
            }
        };

        let dir_fn = if self.kind == ParametricKind::Wave {
            match dir_idx {
                0 => "var p = gfWave(t, 0);",
                1 => "var p = gfWave(t, 1);",
                _ => "var p = gfWave(t, 2);",
            }
        } else {
            match dir_idx {
                0 => "var p = gfOut(t);",
                1 => "var p = 1 - gfOut(1 - t);",
                _ => "var p = (t < 0.5) ? 0.5 * (1 - gfOut(1 - 2 * t)) : 0.5 + 0.5 * gfOut(2 * t - 1);",
            }
        };

        let dir_str = match self.direction {
            ParamDirection::Out => "out",
            ParamDirection::In => "in",
            ParamDirection::InOut => "inout",
        };
        let meta_tag = match self.kind {
            ParametricKind::Elastic => format!(
                r#"// @gf-param {{"kind":"elastic","direction":"{dir_str}","a":{:.4},"b":{:.4},"c":{:.4},"d":{:.4}}}"#,
                self.elastic.amplitude, self.elastic.frequency, self.elastic.decay, self.elastic.ramp
            ),
            ParametricKind::Bounce => format!(
                r#"// @gf-param {{"kind":"bounce","direction":"{dir_str}","a":{},"b":{:.4},"c":{:.4}}}"#,
                self.bounce.bounces, self.bounce.gravity, self.bounce.squash
            ),
            ParametricKind::Wave => format!(
                r#"// @gf-param {{"kind":"wave","direction":"{dir_str}","a":{:.4},"b":{:.4},"c":{:.4}}}"#,
                self.wave.amplitude, self.wave.frequency, self.wave.damping
            ),
            ParametricKind::Ripple => format!(
                r#"// @gf-param {{"kind":"ripple","direction":"{dir_str}","a":{:.4},"b":{:.4},"c":{:.4}}}"#,
                self.ripple.amplitude, self.ripple.frequency, self.ripple.damping
            ),
            ParametricKind::Steps => format!(
                r#"// @gf-param {{"kind":"steps","direction":"{dir_str}","a":{},"b":{:.4},"c":{:.4}}}"#,
                self.steps.steps, self.steps.bias, self.steps.smoothness
            ),
        };

        format!(
            "{meta_tag}\n// Graphframe Parametric ({:?} {:?})\n{core_body}\nvar ki = 0;\nif (numKeys > 0) {{\n  ki = nearestKey(time).index;\n  if (key(ki).time > time) ki--;\n}}\nif (ki <= 0 || ki >= numKeys) {{\n  value;\n}} else {{\n  var t1 = key(ki).time, t2 = key(ki + 1).time;\n  var t = Math.max(0, Math.min(1, (time - t1) / Math.max(1e-5, t2 - t1)));\n  {dir_fn}\n  var v1 = key(ki).value, v2 = key(ki + 1).value;\n  if (v1 instanceof Array) {{\n    var out = [];\n    for (var i = 0; i < v1.length; i++) out.push(v1[i] + (v2[i] - v1[i]) * p);\n    out;\n  }} else {{\n    v1 + (v2 - v1) * p;\n  }}\n}}",
            self.kind, self.direction
        )
    }

    pub fn to_baked_segments(&self) -> Vec<CustomAeSegment> {
        // Sample cleanly into editable AE keyframe segments
        let steps: usize = match self.kind {
            ParametricKind::Elastic => ((self.elastic.frequency * 4.0).round() as usize).clamp(8, 36),
            ParametricKind::Bounce => (self.bounce.bounces as usize * 3).clamp(6, 36),
            ParametricKind::Wave => ((self.wave.frequency * 4.0).round() as usize).clamp(8, 36),
            ParametricKind::Ripple => ((self.ripple.frequency * 4.0).round() as usize).clamp(8, 36),
            ParametricKind::Steps => (self.steps.steps as usize * 2).clamp(6, 36),
        };
        let mut xs = Vec::with_capacity(steps + 1);
        for i in 0..=steps {
            xs.push(i as f64 / steps as f64);
        }

        let mut segs = Vec::with_capacity(steps);
        for i in 0..steps {
            let x0 = xs[i];
            let x1 = xs[i + 1];
            let y0 = self.eval(x0);
            let y1 = self.eval(x1);
            let dx = (x1 - x0).max(1e-5);
            let dy = y1 - y0;
            let eps = dx * 0.05;
            let s0 = (self.eval((x0 + eps).min(1.0)) - y0) / eps;
            let s1 = (y1 - self.eval((x1 - eps).max(0.0))) / eps;
            let avg = if dy.abs() < 1e-4 { 1.0 } else { dy / dx };
            let slope_out = if dy.abs() < 1e-4 { 0.0 } else { (s0 / avg).clamp(-4.0, 4.0) };
            let slope_in = if dy.abs() < 1e-4 { 0.0 } else { (s1 / avg).clamp(-4.0, 4.0) };

            let b = CubicBezier::clamped(
                0.33,
                (slope_out * 0.33).clamp(-1.5, 2.5),
                0.67,
                (1.0 - slope_in * 0.33).clamp(-1.5, 2.5),
            );
            let ease = to_ae_keyframe_ease(b, dx, dy, 1.0, OvershootPolicy::Skip);
            segs.push(CustomAeSegment {
                index: i,
                x_start: x0,
                y_start: y0,
                x_end: x1,
                y_end: y1,
                ease,
            });
        }
        segs
    }

    /// Clean 2-handle NeuCurve-style control points.
    pub fn handles(&self) -> Vec<ParametricHandle> {
        if self.kind == ParametricKind::Wave {
            // Exact NeuCurve Wave crosshair handles (Screenshot 3):
            // - Center pivot at (0.5, mid_y)
            // - h1 at (0.5 / freq, mid_y) right under Peak 1 -> controls Frequency
            // - h2 at (0.5 + damp_offset, top_y) at wave ceiling -> controls Amplitude (Y) & Damping (X)
            let freq = self.wave.frequency.clamp(0.5, 8.0);
            let amp = self.wave.amplitude.clamp(0.1, 2.0);
            let damp = self.wave.damping.clamp(0.0, 5.0);
            let mid_y = if self.direction == ParamDirection::InOut {
                0.5
            } else {
                0.5 * amp
            };
            let top_y = if self.direction == ParamDirection::InOut {
                0.5 + 0.5 * amp
            } else {
                amp
            };
            let x_freq = (0.5 / freq).clamp(0.0625, 0.92);
            let x_damp = 0.5 + (damp / 5.0) * 0.42;
            return vec![
                ParametricHandle {
                    id: "h1".to_string(),
                    label: "Freq".to_string(),
                    x: x_freq,
                    y: mid_y,
                    stem_x: 0.5,
                    stem_y: mid_y,
                    color: "#F5B82E".to_string(),
                },
                ParametricHandle {
                    id: "h2".to_string(),
                    label: "Amp·Damp".to_string(),
                    x: x_damp,
                    y: top_y,
                    stem_x: 0.5,
                    stem_y: mid_y,
                    color: "#F5B82E".to_string(),
                },
            ];
        }

        let (hx1, hy1, sx1, sy1, hx2, hy2, sx2, sy2, lbl1, lbl2) = match self.kind {
            ParametricKind::Elastic => {
                let freq = self.elastic.frequency.clamp(0.5, 8.0);
                let amp = self.elastic.amplitude.clamp(0.1, 3.0);
                let decay = self.elastic.decay.clamp(1.0, 12.0);
                let x1 = 0.08 + (1.0 - (freq - 0.5) / 7.5) * 0.65;
                let y1 = (amp / 3.0) * 1.15;
                let x2 = 0.25 + ((decay - 1.0) / 11.0) * 0.68;
                (x1, y1, 0.0, 0.0, x2, 1.0, 1.0, 1.0, "Amp·Freq", "Decay")
            }
            ParametricKind::Bounce => {
                let bounces = (self.bounce.bounces.clamp(1, 8)) as f64;
                let grav = self.bounce.gravity.clamp(1.2, 5.0);
                let squash = self.bounce.squash.clamp(0.0, 0.45);
                let x1 = 0.08 + (1.0 - (bounces - 1.0) / 7.0) * 0.65;
                let y1 = 0.08 + ((5.0 - grav) / 3.8) * 0.85;
                let x2 = 0.94 - (squash / 0.45) * 0.55;
                (x1, y1, 0.0, 0.0, x2, 1.0, 1.0, 1.0, "Bounce·Grav", "Squash")
            }
            ParametricKind::Ripple => {
                let freq = self.ripple.frequency.clamp(0.5, 8.0);
                let amp = self.ripple.amplitude.clamp(0.05, 2.0);
                let damp = self.ripple.damping.clamp(0.0, 6.0);
                let x1 = 0.08 + (1.0 - (freq - 0.5) / 7.5) * 0.65;
                let y1 = (amp / 2.0) * 1.15;
                let x2 = 0.25 + (damp / 6.0) * 0.68;
                (x1, y1, 0.0, 0.0, x2, 1.0, 1.0, 1.0, "Amp·Freq", "Damp")
            }
            ParametricKind::Steps => {
                let count = (self.steps.steps.clamp(2, 24)) as f64;
                let bias = self.steps.bias.clamp(0.1, 0.9);
                let smooth = self.steps.smoothness.clamp(0.0, 0.85);
                let x1 = 0.08 + (1.0 - (count - 2.0) / 22.0) * 0.65;
                let y1 = 0.08 + ((bias - 0.1) / 0.8) * 0.85;
                let x2 = 0.94 - (smooth / 0.85) * 0.65;
                (x1, y1, 0.0, 0.0, x2, 1.0, 1.0, 1.0, "Steps·Bias", "Smooth")
            }
            ParametricKind::Wave => unreachable!(),
        };

        let (mx1, my1, msx1, msy1, mx2, my2, msx2, msy2) = match self.direction {
            ParamDirection::Out => (hx1, hy1, sx1, sy1, hx2, hy2, sx2, sy2),
            ParamDirection::In => (
                1.0 - hx1,
                1.0 - hy1,
                1.0 - sx1,
                1.0 - sy1,
                1.0 - hx2,
                1.0 - hy2,
                1.0 - sx2,
                1.0 - sy2,
            ),
            ParamDirection::InOut => (
                0.5 * hx1,
                0.5 * hy1,
                0.0,
                0.0,
                1.0 - 0.5 * (1.0 - hx2),
                1.0 - 0.5 * (1.0 - hy2),
                1.0,
                1.0,
            ),
        };

        vec![
            ParametricHandle {
                id: "h1".to_string(),
                label: lbl1.to_string(),
                x: mx1,
                y: my1,
                stem_x: msx1,
                stem_y: msy1,
                color: "#FFFFFF".to_string(),
            },
            ParametricHandle {
                id: "h2".to_string(),
                label: lbl2.to_string(),
                x: mx2,
                y: my2,
                stem_x: msx2,
                stem_y: msy2,
                color: "#FFFFFF".to_string(),
            },
        ]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn elastic_bounce_steps_endpoints_exact() {
        for kind in [
            ParametricKind::Elastic,
            ParametricKind::Bounce,
            ParametricKind::Ripple,
            ParametricKind::Steps,
        ] {
            for dir in [ParamDirection::Out, ParamDirection::In, ParamDirection::InOut] {
                let mut cfg = ParametricConfig::default();
                cfg.kind = kind;
                cfg.direction = dir;
                assert!((cfg.eval(0.0) - 0.0).abs() < 1e-6);
                assert!((cfg.eval(1.0) - 1.0).abs() < 1e-6);
            }
        }
    }

    #[test]
    fn wave_oscillates_zero_to_one_like_cosine() {
        let mut cfg = ParametricConfig::default();
        cfg.kind = ParametricKind::Wave;
        assert!((cfg.eval(0.00) - 0.0).abs() < 1e-6);
        assert!((cfg.eval(0.25) - 1.0).abs() < 1e-6);
        assert!((cfg.eval(0.50) - 0.0).abs() < 1e-6);
        assert!((cfg.eval(0.75) - 1.0).abs() < 1e-6);
        assert!((cfg.eval(1.00) - 0.0).abs() < 1e-6);
    }

    #[test]
    fn elastic_overshoots_past_one() {
        let cfg = ParametricConfig::default();
        let sampled = cfg.sample_for_graph(GraphViewMode::Val, 80);
        assert!(sampled.max_y > 1.02, "expected overshoot, got {}", sampled.max_y);
    }

    #[test]
    fn bounce_stays_between_zero_and_one() {
        let mut cfg = ParametricConfig::default();
        cfg.kind = ParametricKind::Bounce;
        let sampled = cfg.sample_for_graph(GraphViewMode::Val, 80);
        assert!(sampled.min_y >= -1e-6);
        assert!(sampled.max_y <= 1.0 + 1e-6);
    }
}

/**
 * Kurv x Schwi v2 — Relative Transform Motion Presets ("Clips")
 * Only visible & accessible while Kurv is actively connected to Schwi v2.
 * Stores Scale (multiplier), Position (comp-normalized delta), Rotation (delta deg),
 * Anchor Point (delta px), and Opacity (ratio) with exact Kurv easing.
 */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);

  const PROP_LABELS = {
    scale: "S",
    position: "P",
    rotation: "R",
    anchor: "A",
    opacity: "O",
  };

  const PROP_FULL = {
    scale: "Scale",
    position: "Pos",
    rotation: "Rot",
    anchor: "Anchor",
    opacity: "Opac",
  };

  const ACCENT_PALETTE = ["#38BDF8", "#A855F7", "#F59E0B", "#22C55E", "#EC4899", "#06B6D4"];
  const TILE_WIDTH_KEY = "gf_rel_tile_w";
  const TILE_MIN_W = 64;
  const TILE_MAX_W = 136;
  const TILE_DEFAULT_W = 82;

  function loadTileWidth() {
    try {
      const n = Number(localStorage.getItem(TILE_WIDTH_KEY));
      if (Number.isFinite(n) && n >= TILE_MIN_W && n <= TILE_MAX_W) return Math.round(n);
    } catch (_) {}
    return TILE_DEFAULT_W;
  }

  function prefersReducedMotion() {
    try {
      return Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    } catch (_) {
      return false;
    }
  }

  const state = {
    snap: null,
    loadState: "loading",
    loadError: "",
    cat: "all",
    tileW: loadTileWidth(),
    paused: prefersReducedMotion(),
    isPageActive: false,
    isConnected: false,
    propMask: {
      scale: true,
      position: true,
      rotation: true,
      anchor: true,
      opacity: true,
    },
    captureOpen: false,
    captureBaseRef: "end",
    rafId: null,
    lastFrameTs: 0,
    startTime: performance.now(),
    prefsTimer: null,
  };

  function isLowRes() {
    const b = bridge();
    return Boolean(b && typeof b.isLowResource === "function" && b.isLowResource());
  }

  function effectiveDpr() {
    return isLowRes() ? 1 : Math.min(window.devicePixelRatio || 1, 2.5);
  }

  const dom = {};

  function bridge() {
    return window.kurvBridge;
  }

  function cacheDom() {
    dom.page = $("page-rel");
    dom.btnCaptureToggle = $("btn-rel-capture-toggle");
    dom.captureBar = $("rel-capture-bar");
    dom.captureName = $("input-rel-name");
    dom.captureCat = $("sel-rel-cat");
    dom.captureBaseBtns = Array.from(document.querySelectorAll("[data-rel-capbase]"));
    dom.btnCaptureSave = $("btn-rel-capture-save");
    dom.btnCaptureCancel = $("btn-rel-capture-cancel");
    dom.canvas = $("rel-preview-canvas");
    dom.hudDot = $("rel-hud-dot");
    dom.hudName = $("rel-hud-name");
    dom.hudDur = $("rel-hud-dur");
    dom.hudProps = $("rel-hud-props");
    dom.hudBase = $("rel-hud-base");
    dom.btnReplay = $("btn-rel-replay");
    dom.btnPause = $("btn-rel-pause");
    dom.pauseIcon = $("rel-pause-icon");
    dom.btnZoomOut = $("btn-rel-zoom-out");
    dom.btnZoomIn = $("btn-rel-zoom-in");
    dom.targetBtns = Array.from(document.querySelectorAll("[data-rel-target]"));
    dom.baseBtns = Array.from(document.querySelectorAll("[data-rel-base]"));
    dom.intensitySlider = $("rel-intensity-slider");
    dom.intensityVal = $("rel-intensity-val");
    dom.intensityReset = $("rel-intensity-reset");
    dom.selTiming = $("sel-rel-timing");
    dom.propChips = $("rel-prop-chips");
    dom.catPills = $("rel-cat-pills");
    dom.presetList = $("rel-preset-list");
    dom.statusLine = $("rel-status-line");
    dom.btnApply = $("btn-rel-apply");
  }

  function relStatus(msg, isError) {
    const text = String(msg || "");
    if (dom.statusLine) {
      dom.statusLine.textContent = text;
      dom.statusLine.title = text;
      dom.statusLine.classList.toggle("text-[#FCA5A5]", Boolean(isError));
      dom.statusLine.classList.toggle("text-[#86EFAC]", !isError && /^(Saved|Applied)/.test(text));
      dom.statusLine.classList.toggle("text-[#CBD5E1]", !isError && !/^(Saved|Applied)/.test(text));
    }
    const b = bridge();
    if (b && typeof b.setStatus === "function") b.setStatus(text, Boolean(isError));
  }

  function buildTrackSparkPath(track, baseRef) {
    const samples = 18;
    const pts = [];
    let maxAbs = 0.05;
    for (let i = 0; i <= samples; i++) {
      const u = i / samples;
      const vals = sampleTrackAt(track, u, baseRef, 100);
      let yNorm = 0;
      if (vals && vals.length > 0) {
        if (track.mode === "ratio") {
          yNorm = (vals[0] !== undefined ? vals[0] : 1) - 1;
        } else if (track.kind === "position") {
          const dx = vals[0] || 0;
          const dy = vals[1] || 0;
          yNorm = Math.abs(dx) >= Math.abs(dy) ? dx * 1.4 : -dy * 1.4;
        } else if (track.kind === "rotation") {
          yNorm = (vals[0] || 0) / 18;
        } else {
          yNorm = (vals[0] || 0) / 120;
        }
      }
      if (!Number.isFinite(yNorm)) yNorm = 0;
      if (Math.abs(yNorm) > maxAbs) maxAbs = Math.abs(yNorm);
      pts.push({ u, yNorm });
    }
    const x0 = 5;
    const x1 = 59;
    const yMid = 13;
    const amp = 9;
    const coords = pts.map((p) => {
      const x = x0 + p.u * (x1 - x0);
      const y = yMid - (p.yNorm / maxAbs) * amp;
      return { x: Number(x.toFixed(1)), y: Number(Math.max(2.5, Math.min(23.5, y)).toFixed(1)) };
    });
    const d = coords.map((c, idx) => `${idx === 0 ? "M" : "L"}${c.x} ${c.y}`).join(" ");
    const end = coords[coords.length - 1];
    const start = coords[0];
    const areaD = `${d} L${end.x} ${yMid} L${start.x} ${yMid} Z`;
    return { d, areaD, start, end };
  }

  function renderPresetSparkSvg(preset, baseRef) {
    const tracks = (preset && Array.isArray(preset.tracks) ? preset.tracks : []).filter(
      (t) => t && Array.isArray(t.keys) && t.keys.length >= 2
    );
    const accent = escapeHtml((preset && preset.accent_hex) || "#38BDF8");
    const baseline = `<line x1="4" y1="13" x2="60" y2="13" stroke="rgba(255,255,255,0.16)" stroke-width="0.9" stroke-dasharray="2 2" />`;
    if (tracks.length === 0) {
      return `<svg viewBox="0 0 64 26" class="gf-rel-spark" aria-hidden="true">${baseline}</svg>`;
    }
    const refMode = preset.base_ref || baseRef || "end";
    const primary = buildTrackSparkPath(tracks[0], refMode);
    let secondarySvg = "";
    if (tracks.length > 1) {
      const sec = buildTrackSparkPath(tracks[1], refMode);
      secondarySvg = `<path d="${sec.d}" fill="none" stroke="rgba(226,232,240,0.58)" stroke-width="1.15" stroke-linecap="round" stroke-linejoin="round" />`;
    }
    return `<svg viewBox="0 0 64 26" class="gf-rel-spark" aria-hidden="true">
      ${baseline}
      <path d="${primary.areaD}" fill="${accent}" fill-opacity="0.14" />
      ${secondarySvg}
      <path d="${primary.d}" fill="none" stroke="${accent}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" />
      <circle cx="${primary.start.x}" cy="${primary.start.y}" r="1.4" fill="rgba(255,255,255,0.75)" />
      <circle cx="${primary.end.x}" cy="${primary.end.y}" r="2.1" fill="#0B1220" stroke="${accent}" stroke-width="1.35" />
    </svg>`;
  }

  function setTileWidth(nextW) {
    const clamped = Math.max(TILE_MIN_W, Math.min(TILE_MAX_W, Math.round(nextW)));
    state.tileW = clamped;
    try {
      localStorage.setItem(TILE_WIDTH_KEY, String(clamped));
    } catch (_) {}
    if (dom.presetList) {
      dom.presetList.style.setProperty("--gf-rel-tile-w", `${clamped}px`);
    }
    renderAll();
  }

  function parseEvalResult(raw) {
    const s = String(raw === undefined || raw === null ? "" : raw).trim();
    if (!s || s === "EvalScript error.") {
      return { ok: false, error: "Host script error. Restart After Effects." };
    }
    try {
      return JSON.parse(s);
    } catch (_) {
      return { ok: false, error: s.slice(0, 120) };
    }
  }

  async function ensureRelHostLoaded(b) {
    if (!b || !b.isCep || !b.cs) return { ok: true, reloaded: false };
    const check = await b.cs.evalScript("typeof gf_captureRelMotion + ',' + typeof gf_applyRelMotion");
    if (check === "function,function") return { ok: true, reloaded: false };
    const extPath = typeof b.cs.getExtensionPath === "function" ? b.cs.getExtensionPath() : "";
    let clean = String(extPath || "").replace(/^file:\/\/\//, "").replace(/^file:\/\//, "");
    try { clean = decodeURIComponent(clean); } catch (_) {}
    if (clean && !/^[A-Za-z]:/.test(clean) && clean.charAt(0) !== "/") clean = "/" + clean;
    const jsxPath = clean ? clean.replace(/\\/g, "/").replace(/\/+$/, "") + "/host/index.jsx" : "";
    if (!jsxPath) return { ok: false, error: "Host script lama. Restart After Effects." };
    const reloadRes = await b.cs.evalScript(
      `(function(){try{var f=new File(${JSON.stringify(jsxPath)});if(!f.exists)return "missing";$.evalFile(f);return (typeof gf_captureRelMotion==="function"&&typeof gf_applyRelMotion==="function")?"ok":"incomplete";}catch(e){return "err:"+e.toString();}})()`
    );
    if (reloadRes === "ok") return { ok: true, reloaded: true };
    return { ok: false, error: `Reload host gagal (${reloadRes}). Restart After Effects.` };
  }

  function escapeHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function getSelectedPreset() {
    if (!state.snap || !Array.isArray(state.snap.presets) || state.snap.presets.length === 0) {
      return null;
    }
    const id = state.snap.prefs && state.snap.prefs.selected_id;
    return state.snap.presets.find((p) => p.id === id) || state.snap.presets[0];
  }

  function getEffectivePrefs() {
    return (
      (state.snap && state.snap.prefs) || {
        target_mode: "autonull",
        base_ref: "end",
        timing_mode: "original",
        intensity_pct: 100,
        pos_scale_comp: true,
        selected_id: "",
      }
    );
  }

  function evalCubicEase(t, outInf, inInf) {
    const u = Math.max(0, Math.min(1, t));
    const p1x = Math.max(0.01, Math.min(1, (outInf || 33.3) / 100));
    const p2x = Math.max(0, Math.min(0.99, 1 - (inInf || 33.3) / 100));
    let lo = 0;
    let hi = 1;
    let s = u;
    for (let i = 0; i < 12; i++) {
      const m = 1 - s;
      const x = 3 * m * m * s * p1x + 3 * m * s * s * p2x + s * s * s;
      if (Math.abs(x - u) < 1e-4) break;
      if (x < u) lo = s;
      else hi = s;
      s = 0.5 * (lo + hi);
    }
    const m = 1 - s;
    return 3 * m * s * s + s * s * s;
  }

  function sampleTrackAt(track, u, baseRef, intensityPct) {
    if (!track || !track.keys || track.keys.length === 0) return null;
    const keys = track.keys;
    const kInt = (typeof intensityPct === "number" ? intensityPct : 100) / 100;
    const refIdx = baseRef === "start" ? 0 : baseRef === "end" ? keys.length - 1 : -1;
    const refVals = refIdx >= 0 ? keys[refIdx].vals : null;

    let i = 0;
    while (i < keys.length - 2 && u > keys[i + 1].t_norm) i++;
    const k0 = keys[i];
    const k1 = keys[Math.min(keys.length - 1, i + 1)];
    const span = Math.max(1e-5, k1.t_norm - k0.t_norm);
    const localT = Math.max(0, Math.min(1, (u - k0.t_norm) / span));
    const ease = (track.eases && track.eases[i]) || null;
    let eT = localT;
    if (ease) {
      if (ease.out_interp === "hold") eT = localT < 1 ? 0 : 1;
      else if (ease.out_interp === "linear" && ease.in_interp === "linear") eT = localT;
      else eT = evalCubicEase(localT, ease.out_inf, ease.in_inf);
    }

    const out = [];
    const dims = Math.max(1, k0.vals.length);
    for (let d = 0; d < dims; d++) {
      const v0 = k0.vals[d] !== undefined ? k0.vals[d] : 0;
      const v1 = k1.vals[d] !== undefined ? k1.vals[d] : v0;
      const raw = v0 + (v1 - v0) * eT;
      if (track.mode === "ratio") {
        const refR = refVals && refVals[d] !== undefined && Math.abs(refVals[d]) >= 0.01 ? refVals[d] : 1;
        const relR = baseRef === "neutral" ? raw : raw / refR;
        out.push(1 + (relR - 1) * kInt);
      } else {
        const refD = refVals && refVals[d] !== undefined ? refVals[d] : 0;
        const relD = baseRef === "neutral" ? raw : raw - refD;
        out.push(relD * kInt);
      }
    }
    return out;
  }

  function syncCanvasSize() {
    if (!dom.canvas) return;
    const rect = dom.canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    const dpr = effectiveDpr();
    const tw = Math.round(rect.width * dpr);
    const th = Math.round(rect.height * dpr);
    if (dom.canvas.width !== tw || dom.canvas.height !== th) {
      dom.canvas.width = tw;
      dom.canvas.height = th;
    }
  }

  function drawFrame(singleShot, nowTs) {
    if (!singleShot && (!state.isPageActive || !state.isConnected || state.paused || document.hidden)) {
      state.rafId = null;
      return;
    }
    if (!singleShot && isLowRes() && typeof nowTs === "number" && nowTs - state.lastFrameTs < 48) {
      state.rafId = requestAnimationFrame((ts) => drawFrame(false, ts));
      return;
    }
    state.lastFrameTs = typeof nowTs === "number" ? nowTs : performance.now();
    if (!dom.canvas) return;
    syncCanvasSize();
    const ctx = dom.canvas.getContext("2d");
    const dpr = effectiveDpr();
    const w = dom.canvas.width / dpr;
    const h = dom.canvas.height / dpr;
    if (w < 10 || h < 10) {
      if (!singleShot) state.rafId = requestAnimationFrame((ts) => drawFrame(false, ts));
      return;
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    // Subtle coordinate grid
    ctx.strokeStyle = "rgba(255, 255, 255, 0.045)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let gx = 16; gx < w; gx += 16) {
      ctx.moveTo(gx + 0.5, 0);
      ctx.lineTo(gx + 0.5, h);
    }
    for (let gy = 16; gy < h; gy += 16) {
      ctx.moveTo(0, gy + 0.5);
      ctx.lineTo(w, gy + 0.5);
    }
    ctx.stroke();

    const preset = getSelectedPreset();
    const prefs = getEffectivePrefs();
    const accent = (preset && preset.accent_hex) || "#38BDF8";
    const dur = Math.max(0.25, Math.min(2.2, (preset && preset.duration_sec) || 0.6));
    const hold = 0.55;
    const cycle = dur + hold;
    const elapsed = (performance.now() - state.startTime) / 1000;
    const tLocal = elapsed % cycle;
    const u = state.paused && singleShot ? 0.35 : Math.max(0, Math.min(1, tLocal / dur));

    let scX = 1;
    let scY = 1;
    let dx = 0;
    let dy = 0;
    let rotDeg = 0;
    let alpha = 1;

    if (preset && Array.isArray(preset.tracks)) {
      for (const tr of preset.tracks) {
        if (state.propMask[tr.kind] === false) continue;
        const vals = sampleTrackAt(tr, u, prefs.base_ref, prefs.intensity_pct);
        if (!vals) continue;
        if (tr.kind === "scale") {
          scX *= Math.max(0.12, Math.min(3.0, vals[0] !== undefined ? vals[0] : 1));
          scY *= Math.max(0.12, Math.min(3.0, vals[1] !== undefined ? vals[1] : vals[0] || 1));
        } else if (tr.kind === "position") {
          if (tr.separated_dim === 0) dx += (vals[0] || 0) * w * 0.65;
          else if (tr.separated_dim === 1) dy += (vals[0] || 0) * h * 0.65;
          else {
            dx += (vals[0] || 0) * w * 0.65;
            dy += (vals[1] || 0) * h * 0.65;
          }
        } else if (tr.kind === "rotation") {
          rotDeg += vals[0] || 0;
        } else if (tr.kind === "opacity") {
          alpha *= Math.max(0.05, Math.min(1, vals[0] !== undefined ? vals[0] : 1));
        } else if (tr.kind === "anchor") {
          dx -= (vals[0] || 0) * 0.08;
          dy -= (vals[1] || 0) * 0.08;
        }
      }
    }

    const baseW = Math.min(82, w * 0.36);
    const baseH = Math.min(44, h * 0.44);

    // Dashed resting frame reference (shows exact 100% landing/base target)
    ctx.save();
    ctx.translate(w / 2, h / 2 + 2);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = 1;
    ctx.strokeRect(-baseW / 2, -baseH / 2, baseW, baseH);
    ctx.restore();

    // Animated clip card
    ctx.save();
    ctx.translate(w / 2 + dx, h / 2 + 2 + dy);
    if (rotDeg) ctx.rotate((rotDeg * Math.PI) / 180);
    ctx.scale(scX, scY);
    ctx.globalAlpha = alpha;

    ctx.fillStyle = `${accent}24`;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.5;
    roundRectPath(ctx, -baseW / 2, -baseH / 2, baseW, baseH, 5);
    ctx.fill();
    ctx.stroke();

    // Subtle anchor crosshair
    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.arc(0, 0, 2, 0, Math.PI * 2);
    ctx.fill();

    ctx.font = '700 8.5px "IBM Plex Sans", "Segoe UI", sans-serif';
    ctx.fillStyle = "#F8FAFC";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(prefs.target_mode === "autonull" ? "NULL" : "CLIP", 0, -10);
    ctx.restore();

    // Thin progress bar along bottom edge
    ctx.fillStyle = "rgba(255,255,255,0.08)";
    ctx.fillRect(0, h - 2, w, 2);
    ctx.fillStyle = accent;
    ctx.fillRect(0, h - 2, w * u, 2);

    ctx.restore();
    if (!singleShot && !state.paused && state.isPageActive && state.isConnected && !document.hidden) {
      state.rafId = requestAnimationFrame((ts) => drawFrame(false, ts));
    } else {
      state.rafId = null;
    }
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function syncPauseButton() {
    if (!dom.btnPause || !dom.pauseIcon) return;
    dom.btnPause.setAttribute("aria-pressed", state.paused ? "true" : "false");
    dom.btnPause.setAttribute("aria-label", state.paused ? "Lanjutkan preview" : "Jeda preview");
    dom.pauseIcon.innerHTML = state.paused
      ? '<path d="M3.2 2.2 L9.8 6 L3.2 9.8 Z" />'
      : '<rect x="3" y="2.2" width="2" height="7.6" rx="0.4" /><rect x="7" y="2.2" width="2" height="7.6" rx="0.4" />';
  }

  function startLoop() {
    syncPauseButton();
    if (state.paused || document.hidden) {
      stopLoop();
      if (!document.hidden && state.isPageActive && state.isConnected) drawFrame(true);
      return;
    }
    if (!state.rafId && state.isPageActive && state.isConnected) {
      state.lastFrameTs = 0;
      state.rafId = requestAnimationFrame((ts) => drawFrame(false, ts));
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopLoop();
    else if (state.isPageActive && state.isConnected) startLoop();
  });

  function stopLoop() {
    if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
  }

  function renderAll() {
    const preset = getSelectedPreset();
    const prefs = getEffectivePrefs();

    if (dom.captureBar) {
      dom.captureBar.classList.toggle("hidden", !state.captureOpen);
      dom.captureBar.classList.toggle("flex", state.captureOpen);
    }
    dom.captureBaseBtns.forEach((b) => {
      const act = b.dataset.relCapbase === state.captureBaseRef;
      b.className = act
        ? "gf-btn-active flex-1 cursor-pointer rounded-[3px] text-[8px] font-semibold"
        : "flex-1 cursor-pointer rounded-[3px] text-[8px] text-[#CBD5E1] hover:text-white";
    });

    if (dom.hudDot) dom.hudDot.style.backgroundColor = (preset && preset.accent_hex) || "#38BDF8";
    if (dom.hudName) dom.hudName.textContent = preset ? preset.name : "No Preset";
    if (dom.hudDur) dom.hudDur.textContent = preset ? `${Number(preset.duration_sec).toFixed(2)}s` : "";
    if (dom.hudBase) {
      dom.hudBase.textContent =
        prefs.base_ref === "start" ? "Base: Start" : prefs.base_ref === "neutral" ? "Base: 100%/0°" : "Base: End";
    }
    if (dom.hudProps) {
      const kinds = preset ? Array.from(new Set(preset.tracks.map((t) => t.kind))) : [];
      dom.hudProps.textContent = kinds.map((k) => PROP_FULL[k] || k).join(" · ");
    }

    dom.targetBtns.forEach((b) => {
      const act = b.dataset.relTarget === prefs.target_mode;
      b.className = act
        ? "gf-btn-active flex-1 cursor-pointer whitespace-nowrap rounded-[3px] px-1 text-[8px] font-semibold transition"
        : "flex-1 cursor-pointer whitespace-nowrap rounded-[3px] px-1 text-[8px] text-[#CBD5E1] hover:text-white transition";
    });
    dom.baseBtns.forEach((b) => {
      const act = b.dataset.relBase === prefs.base_ref;
      b.className = act
        ? "gf-btn-active flex-1 cursor-pointer whitespace-nowrap rounded-[3px] px-1 text-[8px] font-semibold transition"
        : "flex-1 cursor-pointer whitespace-nowrap rounded-[3px] px-1 text-[8px] text-[#CBD5E1] hover:text-white transition";
    });

    if (dom.intensitySlider) dom.intensitySlider.value = String(Math.round(prefs.intensity_pct));
    if (dom.intensityVal) dom.intensityVal.textContent = `${Math.round(prefs.intensity_pct)}%`;
    if (dom.selTiming) dom.selTiming.value = prefs.timing_mode || "original";

    if (dom.propChips) {
      const present = new Set(preset ? preset.tracks.map((t) => t.kind) : []);
      const allKinds = ["scale", "position", "rotation", "anchor", "opacity"];
      dom.propChips.innerHTML = allKinds
        .map((k) => {
          const has = present.has(k);
          const on = has && state.propMask[k] !== false;
          const cls = !has
            ? "cursor-not-allowed border-white/5 bg-white/[0.02] text-white/30"
            : on
              ? "cursor-pointer border-[#38BDF8]/60 bg-[#38BDF8]/18 text-[#E0F2FE]"
              : "cursor-pointer border-white/15 bg-black/20 text-[#CBD5E1] hover:text-white";
          return `<button type="button" data-rel-prop="${k}" ${has ? "" : "disabled"} class="flex-1 rounded-[3px] border py-[3px] text-[8px] font-semibold transition ${cls}">${PROP_FULL[k]}</button>`;
        })
        .join("");
    }

    if (dom.btnApply) {
      if (!preset) {
        dom.btnApply.disabled = true;
        dom.btnApply.textContent = "No Preset";
      } else {
        dom.btnApply.disabled = false;
        const prefix = prefs.target_mode === "autonull" ? "Apply Null" : "Apply Direct";
        dom.btnApply.textContent = `${prefix} · ${preset.name}`;
      }
    }

    if (dom.catPills) {
      Array.from(dom.catPills.querySelectorAll("[data-rel-cat]")).forEach((pill) => {
        pill.classList.toggle("is-active", pill.dataset.relCat === state.cat);
      });
    }

    if (dom.presetList) {
      dom.presetList.style.setProperty("--gf-rel-tile-w", `${state.tileW}px`);
      if (state.loadState === "loading" && !state.snap) {
        dom.presetList.innerHTML = `<div class="gf-rel-state gf-glass-inset flex h-[76px] items-center justify-center rounded-[5px] px-3 text-center text-[9px] text-[#CBD5E1]">Memuat preset gerak...</div>`;
        return;
      }
      if (state.loadState === "error" && !state.snap) {
        dom.presetList.innerHTML = `<div class="gf-rel-state gf-glass-inset flex h-[86px] flex-col items-center justify-center gap-1.5 rounded-[5px] px-3 text-center">
          <span class="text-[9px] text-[#FCA5A5]">Gagal memuat preset: ${escapeHtml(state.loadError || "Error")}</span>
          <button type="button" data-rel-retry class="gf-glass-card cursor-pointer rounded-[3px] px-2 py-1 text-[8.5px] font-semibold text-white hover:border-[#38BDF8]/60">Coba Lagi</button>
        </div>`;
        return;
      }
      if (!state.snap) return;

      const all = state.snap.presets || [];
      const filtered = all.filter((p) => {
        if (state.cat === "all") return true;
        if (state.cat === "fav") return Boolean(p.is_favorite);
        return (p.category || "").toLowerCase() === state.cat.toLowerCase();
      });
      if (filtered.length === 0) {
        const isFiltered = state.cat !== "all";
        dom.presetList.innerHTML = `<div class="gf-rel-state gf-glass-inset flex h-[86px] flex-col items-center justify-center gap-1.5 rounded-[5px] px-3 text-center">
          <span class="text-[9px] text-[#CBD5E1]">Belum ada preset di kategori ini.</span>
          <div class="flex items-center gap-1.5">
            ${isFiltered ? `<button type="button" data-rel-reset-cat class="gf-glass-card cursor-pointer rounded-[3px] px-2 py-1 text-[8.5px] font-semibold text-white hover:border-[#38BDF8]/60">Lihat All</button>` : ""}
            <button type="button" data-rel-open-capture class="gf-btn-primary cursor-pointer rounded-[3px] px-2 py-1 text-[8.5px] font-semibold">+ Capture</button>
          </div>
        </div>`;
        return;
      }

      const compact = state.tileW <= 72;
      dom.presetList.innerHTML = filtered
        .map((p) => {
          const sel = preset && p.id === preset.id;
          const badgeLetters = Array.from(new Set((p.tracks || []).map((t) => PROP_LABELS[t.kind] || "?"))).join("");
          const propNames = Array.from(new Set((p.tracks || []).map((t) => PROP_FULL[t.kind] || t.kind))).join(" · ");
          const baseLbl = p.base_ref === "start" ? "Start" : p.base_ref === "neutral" ? "100%" : "End";
          const tip = `${p.name} · ${Number(p.duration_sec).toFixed(2)}s · ${propNames} (Base: ${baseLbl}) · Klik 2× untuk Apply`;
          const favFill = p.is_favorite ? "#FBBF24" : "none";
          const favStroke = p.is_favorite ? "#FBBF24" : "#CBD5E1";
          const canDelete = !p.is_builtin;
          return `<div class="gf-rel-tile ${sel ? "is-selected" : ""} ${compact ? "is-compact" : ""} ${canDelete ? "has-delete" : ""}" style="--tile-accent:${escapeHtml(p.accent_hex || "#38BDF8")}">
            <button type="button" data-rel-id="${escapeHtml(p.id)}" class="gf-rel-tile-btn" aria-pressed="${sel ? "true" : "false"}" title="${escapeHtml(tip)}">
              <div class="gf-rel-tile-top">
                <span class="gf-rel-tile-dot" aria-hidden="true"></span>
                <span class="gf-rel-tile-dur">${Number(p.duration_sec).toFixed(2)}s</span>
              </div>
              <div class="gf-rel-tile-stage">
                ${renderPresetSparkSvg(p, prefs.base_ref)}
              </div>
              <div class="gf-rel-tile-meta">
                <span class="gf-rel-tile-name">${escapeHtml(p.name)}</span>
                <span class="gf-rel-tile-badges">${escapeHtml(badgeLetters)}</span>
              </div>
            </button>
            <div class="gf-rel-tile-actions">
              ${canDelete ? `<button type="button" data-rel-del="${escapeHtml(p.id)}" class="gf-rel-icon-btn is-danger" aria-label="Hapus ${escapeHtml(p.name)}" title="Hapus preset">×</button>` : ""}
              <button type="button" data-rel-fav="${escapeHtml(p.id)}" class="gf-rel-icon-btn ${p.is_favorite ? "is-fav" : ""}" aria-label="${p.is_favorite ? "Hapus favorit" : "Favoritkan"} ${escapeHtml(p.name)}" aria-pressed="${p.is_favorite ? "true" : "false"}" title="Favorit">
                <svg viewBox="0 0 16 16" class="h-[10px] w-[10px]" fill="${favFill}" stroke="${favStroke}" stroke-width="1.45" stroke-linejoin="round" aria-hidden="true">
                  <path d="M8 2 L9.8 5.7 L13.9 6.3 L10.9 9.2 L11.6 13.3 L8 11.4 L4.4 13.3 L5.1 9.2 L2.1 6.3 L6.2 5.7 Z" />
                </svg>
              </button>
            </div>
          </div>`;
        })
        .join("");
    }
  }

  async function refresh() {
    const b = bridge();
    if (!b) return;
    if (!state.snap) {
      state.loadState = "loading";
      state.loadError = "";
      renderAll();
    }
    try {
      const snap = await b.rust.call("relPresets.list", "GET", "/api/rel-presets");
      state.snap = snap;
      state.loadState = "ready";
      state.loadError = "";
      renderAll();
    } catch (err) {
      state.loadState = "error";
      state.loadError = err && err.message ? err.message : "Server error";
      renderAll();
    }
  }

  function pushPrefs(patch, debounce = false) {
    if (state.snap && state.snap.prefs) {
      Object.assign(state.snap.prefs, patch);
    }
    renderAll();
    const run = async () => {
      const b = bridge();
      if (!b) return;
      try {
        state.snap = await b.rust.call("relPresets.prefs", "POST", "/api/rel-presets/prefs", patch);
        renderAll();
      } catch (_) {}
    };
    if (state.prefsTimer) clearTimeout(state.prefsTimer);
    if (debounce) state.prefsTimer = setTimeout(run, 120);
    else run();
  }

  async function captureAndSave() {
    const b = bridge();
    if (!b) return;
    if (!b.isCep) {
      relStatus("Capture membutuhkan seleksi keyframe di After Effects", true);
      return;
    }
    try {
      const host = await ensureRelHostLoaded(b);
      if (!host.ok) {
        relStatus(host.error, true);
        return;
      }
      const opt = JSON.stringify({ baseRef: state.captureBaseRef });
      const raw = await b.cs.evalScript(`gf_captureRelMotion(${JSON.stringify(opt)})`);
      const res = parseEvalResult(raw);
      if (!res.ok) {
        relStatus(res.error || "Could not capture Transform keyframes", true);
        return;
      }
      const nameInput = dom.captureName && dom.captureName.value.trim();
      const presetName = nameInput || `Clip Motion ${(state.snap?.presets?.length || 0) + 1}`;
      const category = (dom.captureCat && dom.captureCat.value) || "Custom";
      const accent = ACCENT_PALETTE[(state.snap?.presets?.length || 0) % ACCENT_PALETTE.length];
      const saved = await b.rust.call("relPresets.save", "POST", "/api/rel-presets/save", {
        name: presetName,
        category,
        accent_hex: accent,
        duration_sec: res.duration_sec,
        src_comp_w: res.src_comp_w,
        src_comp_h: res.src_comp_h,
        base_ref: state.captureBaseRef,
        default_target: getEffectivePrefs().target_mode,
        default_intensity: getEffectivePrefs().intensity_pct,
        tracks: res.tracks,
      });
      state.snap = saved.snapshot;
      state.captureOpen = false;
      if (dom.captureName) dom.captureName.value = "";
      state.startTime = performance.now();
      renderAll();
      relStatus(`Saved '${presetName}' (${res.tracks.length} track)`);
    } catch (err) {
      relStatus(err.message || "Capture failed", true);
    }
  }

  async function applySelectedPreset() {
    const b = bridge();
    const preset = getSelectedPreset();
    if (!b || !preset) return;
    const prefs = getEffectivePrefs();
    if (!b.isCep) {
      relStatus(`Preview ${prefs.target_mode === "autonull" ? "Auto-Null" : "Direct"} '${preset.name}' (${Math.round(prefs.intensity_pct)}%)`);
      return;
    }
    try {
      const host = await ensureRelHostLoaded(b);
      if (!host.ok) {
        relStatus(host.error, true);
        return;
      }
      const bpmObj = typeof b.getSyncedBpm === "function" ? b.getSyncedBpm() : b.syncedBpm;
      const beatSec = bpmObj && Number.isFinite(bpmObj.beatSec) && bpmObj.beatSec > 0 ? bpmObj.beatSec : null;
      const arg = JSON.stringify({
        preset,
        targetMode: prefs.target_mode,
        baseRef: prefs.base_ref,
        intensityPct: prefs.intensity_pct,
        timingMode: prefs.timing_mode,
        beatSec,
        posScaleComp: prefs.pos_scale_comp !== false,
        propMask: state.propMask,
      });
      const raw = await b.cs.evalScript(`gf_applyRelMotion(${JSON.stringify(arg)})`);
      const res = parseEvalResult(raw);
      if (res.ok) {
        const nullMsg = res.createdNulls > 0 ? ` via ${res.createdNulls} Null` : "";
        relStatus(`Applied '${res.name}'${nullMsg} (${res.appliedLayers} layer · ${res.appliedTracks} track)`);
      } else {
        relStatus(res.error || "Failed applying relative motion preset", true);
      }
    } catch (err) {
      relStatus(err.message || "Apply failed", true);
    }
  }

  function wireEvents() {
    if (dom.btnCaptureToggle) {
      dom.btnCaptureToggle.addEventListener("click", () => {
        state.captureOpen = !state.captureOpen;
        renderAll();
        if (state.captureOpen && dom.captureName) dom.captureName.focus();
      });
    }
    if (dom.btnCaptureCancel) {
      dom.btnCaptureCancel.addEventListener("click", () => {
        state.captureOpen = false;
        renderAll();
      });
    }
    if (dom.btnCaptureSave) {
      dom.btnCaptureSave.addEventListener("click", captureAndSave);
    }
    if (dom.captureName) {
      dom.captureName.addEventListener("keydown", (e) => {
        if (e.key === "Enter") captureAndSave();
        if (e.key === "Escape") {
          state.captureOpen = false;
          renderAll();
        }
      });
    }
    dom.captureBaseBtns.forEach((b) =>
      b.addEventListener("click", () => {
        state.captureBaseRef = b.dataset.relCapbase || "end";
        renderAll();
      })
    );

    if (dom.btnReplay) {
      dom.btnReplay.addEventListener("click", () => {
        state.startTime = performance.now();
        if (state.paused) {
          state.paused = false;
          startLoop();
        }
      });
    }
    if (dom.btnPause) {
      dom.btnPause.addEventListener("click", () => {
        state.paused = !state.paused;
        startLoop();
      });
    }
    if (dom.btnZoomOut) {
      dom.btnZoomOut.addEventListener("click", () => setTileWidth(state.tileW - 14));
    }
    if (dom.btnZoomIn) {
      dom.btnZoomIn.addEventListener("click", () => setTileWidth(state.tileW + 14));
    }
    if (dom.presetList) {
      dom.presetList.addEventListener(
        "wheel",
        (e) => {
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            setTileWidth(state.tileW + (e.deltaY < 0 ? 10 : -10));
          }
        },
        { passive: false }
      );
    }

    dom.targetBtns.forEach((b) =>
      b.addEventListener("click", () => {
        pushPrefs({ target_mode: b.dataset.relTarget });
        if (state.paused && state.isPageActive) drawFrame(true);
      })
    );
    dom.baseBtns.forEach((b) =>
      b.addEventListener("click", () => {
        state.startTime = performance.now();
        pushPrefs({ base_ref: b.dataset.relBase });
        if (state.paused && state.isPageActive) drawFrame(true);
      })
    );

    if (dom.intensitySlider) {
      dom.intensitySlider.addEventListener("input", () => {
        pushPrefs({ intensity_pct: Number(dom.intensitySlider.value) || 0 }, true);
        if (state.paused && state.isPageActive) drawFrame(true);
      });
    }
    if (dom.intensityReset) {
      dom.intensityReset.addEventListener("dblclick", () => {
        pushPrefs({ intensity_pct: 100 });
        if (state.paused && state.isPageActive) drawFrame(true);
      });
    }
    if (dom.selTiming) {
      dom.selTiming.addEventListener("change", () => {
        pushPrefs({ timing_mode: dom.selTiming.value || "original" });
      });
    }

    if (dom.propChips) {
      dom.propChips.addEventListener("click", (e) => {
        const chip = e.target.closest("[data-rel-prop]");
        if (!chip || chip.disabled) return;
        const k = chip.dataset.relProp;
        state.propMask[k] = state.propMask[k] === false;
        renderAll();
        if (state.paused && state.isPageActive) drawFrame(true);
      });
    }

    if (dom.catPills) {
      dom.catPills.addEventListener("click", (e) => {
        const pill = e.target.closest("[data-rel-cat]");
        if (!pill) return;
        state.cat = pill.dataset.relCat || "all";
        renderAll();
      });
    }

    if (dom.presetList) {
      dom.presetList.addEventListener("click", async (e) => {
        if (e.target.closest("[data-rel-retry]")) {
          refresh();
          return;
        }
        if (e.target.closest("[data-rel-reset-cat]")) {
          state.cat = "all";
          renderAll();
          return;
        }
        if (e.target.closest("[data-rel-open-capture]")) {
          state.captureOpen = true;
          renderAll();
          if (dom.captureName) dom.captureName.focus();
          return;
        }
        const b = bridge();
        if (!b) return;
        const favBtn = e.target.closest("[data-rel-fav]");
        if (favBtn) {
          e.stopPropagation();
          try {
            const res = await b.rust.call("relPresets.favorite", "POST", "/api/rel-presets/favorite", {
              id: favBtn.dataset.relFav,
            });
            state.snap = res.snapshot;
            renderAll();
          } catch (err) {
            relStatus(err.message || "Gagal update favorit", true);
          }
          return;
        }
        const delBtn = e.target.closest("[data-rel-del]");
        if (delBtn) {
          e.stopPropagation();
          try {
            state.snap = await b.rust.call("relPresets.delete", "POST", "/api/rel-presets/delete", {
              id: delBtn.dataset.relDel,
            });
            renderAll();
            relStatus("Preset dihapus");
          } catch (err) {
            relStatus(err.message || "Gagal hapus preset", true);
          }
          return;
        }
        const card = e.target.closest("[data-rel-id]");
        if (!card) return;
        state.startTime = performance.now();
        pushPrefs({ selected_id: card.dataset.relId });
        if (state.paused) drawFrame(true);
      });

      dom.presetList.addEventListener("dblclick", (e) => {
        if (e.target.closest("[data-rel-fav], [data-rel-del]")) return;
        const card = e.target.closest("[data-rel-id]");
        if (!card) return;
        applySelectedPreset();
      });
    }

    if (dom.btnApply) {
      dom.btnApply.addEventListener("click", applySelectedPreset);
    }
  }

  window.kurvRelPresets = {
    async init() {
      cacheDom();
      if (!dom.page) return;
      wireEvents();
      syncPauseButton();
      const b = bridge();
      state.isConnected = Boolean(b && b.schwi && b.schwi.isConnected());
      await refresh();
    },
    onPageChange(active) {
      state.isPageActive = Boolean(active);
      if (state.isPageActive && state.isConnected) {
        state.startTime = performance.now();
        refresh().catch(() => {});
        startLoop();
      } else {
        stopLoop();
      }
    },
    onSchwiConnectionChange(connected) {
      state.isConnected = Boolean(connected);
      if (!state.isConnected) stopLoop();
      else if (state.isPageActive) startLoop();
    },
    onLowResourceChange() {
      if (state.isPageActive && state.isConnected) {
        syncCanvasSize();
        state.lastFrameTs = 0;
        if (state.paused) drawFrame(true);
      }
    },
  };
})();

/**
 * Kurv Motion Lab (Phase 2)
 * Kinetic Expression & Text Animator Studio powered by kurv-core / kurv-server (Rust).
 */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);

  const CAT_META = {
    all: { label: "All Presets", short: "All", color: "#38BDF8" },
    textanimator: { label: "Text Animator", short: "Animator", color: "#38BDF8" },
    text: { label: "Source Text", short: "Text", color: "#22D3EE" },
    motion: { label: "Motion", short: "Motion", color: "#34D399" },
    physics: { label: "Physics", short: "Physics", color: "#F59E0B" },
    transform: { label: "Transform", short: "Transform", color: "#EC4899" },
    effects: { label: "Effects", short: "Effects", color: "#818CF8" },
    glitch: { label: "Glitch", short: "Glitch", color: "#F87171" },
    custom: { label: "Saved Rigs", short: "Saved", color: "#38BDF8" },
    fav: { label: "Favorites", short: "Fav", color: "#FBBF24" },
    recent: { label: "Recent Used", short: "Recent", color: "#94A3B8" },
  };

  const TARGET_LABELS = {
    animator: "Animator",
    sourceText: "Text",
    position: "Pos",
    rotation: "Rot",
    scale: "Scl",
    opacity: "Opac",
    color: "Color",
    selected: "Sel Prop",
  };

  // Exact 1:1 Text Animator curve evaluators matching crates/kurv-core/src/motion_lab.rs & cep/host/index.jsx
  const TEXT_ANIM_MATH = {
    "Bounce Drop": {
      kind: "bounce_spring",
      animProps: (p) => ({ posX: 0, posY: p.posY ?? -140, rot: 0, targetScaleX: 100, targetScaleY: 100, opacity: 1 }),
    },
    "Bounce Slide": {
      kind: "bounce_spring",
      animProps: (p) => ({ posX: p.posX ?? -160, posY: 0, rot: 0, targetScaleX: 100, targetScaleY: 100, opacity: 1 }),
    },
    "Bounce Scale": {
      kind: "bounce_spring",
      animProps: (p) => { const s = p.startScale ?? 0; return { posX: 0, posY: 0, rot: 0, targetScaleX: s, targetScaleY: s, opacity: 1 }; },
    },
    "Bounce Rotation": {
      kind: "bounce_spring",
      animProps: (p) => ({ posX: 0, posY: 0, rot: p.rotation ?? 65, targetScaleX: 100, targetScaleY: 100, opacity: 1 }),
    },
    "Bounce Skew": {
      kind: "bounce_spring",
      animProps: (p) => ({ posX: 0, posY: 0, rot: 0, skew: p.skew ?? 34, targetScaleX: 100, targetScaleY: 100, opacity: 1 }),
    },
    "Bounce Diagonal": {
      kind: "bounce_spring",
      animProps: (p) => { const v = p.pos ?? -110; return { posX: v, posY: v, rot: 0, targetScaleX: 100, targetScaleY: 100, opacity: 1 }; },
    },
    "Bounce Spin": {
      kind: "bounce_spring",
      animProps: (p) => ({ posX: 0, posY: p.posY ?? -100, rot: p.rotation ?? 45, targetScaleX: 100, targetScaleY: 100, opacity: 1 }),
    },
    "Bounce Full": {
      kind: "bounce_spring",
      animProps: (p) => ({ posX: 0, posY: p.posY ?? 90, rot: 30, targetScaleX: 0, targetScaleY: 0, opacity: 1 }),
    },
    "Elastic Snap": {
      kind: "bounce_spring",
      animProps: (p) => ({ posX: 0, posY: p.posY ?? -140, rot: 0, targetScaleX: 100, targetScaleY: 100, opacity: 1 }),
    },
    "Overshoot Rise": {
      kind: "overshoot_rise",
      animProps: (p) => ({ posX: 0, posY: p.posY ?? 120, rot: 0, targetScaleX: 100, targetScaleY: 100, opacity: 1 }),
    },
    "Gravity Drop": {
      kind: "gravity_drop",
      animProps: (p) => ({ posX: 0, posY: -(p.dropHeight ?? 160), rot: 0, targetScaleX: 100, targetScaleY: 100, opacity: 1 }),
    },
    "Smooth Fade": {
      kind: "smooth_fade",
      animProps: (p) => ({ posX: 0, posY: p.posY ?? 35, rot: 0, targetScaleX: 100, targetScaleY: 100, opacity: 1 }),
    },
    "Tracking Expand": {
      kind: "tracking_expand",
      animProps: (p) => ({ posX: 0, posY: 0, rot: 0, targetScaleX: 100, targetScaleY: 100, tracking: p.tracking ?? 45, opacity: 1 }),
    },
    "Spiral Reveal": {
      kind: "smooth_fade",
      animProps: (p) => { const r = p.radius ?? 140; return { posX: r, posY: -r * 0.5, rot: 360, targetScaleX: 0, targetScaleY: 0, opacity: 1 }; },
    },
    "Roll In": {
      kind: "tracking_expand",
      animProps: (p) => ({ posX: -(p.distance ?? 240), posY: 0, rot: -360, targetScaleX: 100, targetScaleY: 100, opacity: 1 }),
    },
    "Stomp Impact": {
      kind: "tracking_expand",
      animProps: (p) => { const s = p.startScale ?? 260; return { posX: 0, posY: 0, rot: 0, targetScaleX: s, targetScaleY: s, opacity: 1 }; },
    },
    "Cyber Stutter": {
      kind: "stutter_pop",
      animProps: (p) => ({ posX: 0, posY: p.posY ?? -80, rot: 0, targetScaleX: 50, targetScaleY: 50, opacity: 1 }),
    },
    "Liquid Jelly": {
      kind: "jelly_pop",
      animProps: () => ({ posX: 0, posY: 0, rot: 0, targetScaleX: 160, targetScaleY: 40, opacity: 1 }),
    },
    "Shatter Out": {
      kind: "shatter_out",
      animProps: (p) => { const f = p.force ?? 200; return { posX: f * 0.7, posY: -f * 0.4, rot: 45, targetScaleX: 100, targetScaleY: 100, opacity: 1 }; },
    },
    "Wave Float": {
      kind: "wave_float",
      animProps: (p) => ({ posX: 0, posY: p.waveHeight ?? 36, rot: 0, targetScaleX: 100, targetScaleY: 100, opacity: 0 }),
    },
  };

  function evalTextAnimatorAmount(kind, cp, p) {
    if (kind === "shatter_out") {
      if (cp <= 0) return 0;
      if (cp >= 1) return 100;
      return cp * cp * 100;
    }
    if (cp <= 0) return 100;
    if (cp >= 1) return 0;
    if (kind === "bounce_spring") {
      const freq = p.freq ?? 2.5;
      const decay = p.decay ?? 4.5;
      const vt = cp * 1.5;
      const tail = 1 - Math.pow(cp, 5);
      return Math.max(-100, Math.min(100, 100 * Math.cos(vt * freq * 2 * Math.PI) * Math.exp(-decay * vt) * tail));
    }
    if (kind === "overshoot_rise") {
      const ovr = (p.overshoot ?? 30) / 100;
      if (cp < 0.38) {
        const q = cp / 0.38;
        const e = q * q * (3 - 2 * q);
        return Math.max(-100, Math.min(100, 100 * (1 - (1 + ovr) * e)));
      }
      const el = (cp - 0.38) / 0.62;
      return Math.max(-100, Math.min(100, -100 * ovr * Math.cos(el * Math.PI * 2.5) * Math.exp(-4.5 * el) * (1 - el)));
    }
    if (kind === "gravity_drop") {
      if (cp < 0.52) {
        const q = cp / 0.52;
        return (1 - q * q) * 100;
      }
      const el = (cp - 0.52) / 0.48;
      return Math.max(-100, Math.min(100, 18 * Math.cos(el * Math.PI * 3.5) * Math.exp(-5.5 * el) * (1 - el)));
    }
    if (kind === "stutter_pop") {
      const spd = p.speed ?? 18;
      if (cp < 0.55) {
        return (Math.floor((cp / 0.55) * 0.35 * spd) % 2 === 0) ? 80 : 20;
      }
      const el = (cp - 0.55) / 0.45;
      return Math.max(0, 20 * Math.exp(-6 * el) * (1 - el));
    }
    if (kind === "jelly_pop") {
      const freq = p.freq ?? 3.5;
      const decay = p.decay ?? 4.5;
      const vt = cp * 1.4;
      const tail = 1 - Math.pow(cp, 4);
      return Math.max(-100, Math.min(100, 100 * Math.sin(vt * freq * 2 * Math.PI) * Math.exp(-decay * vt) * tail));
    }
    if (kind === "smooth_fade") {
      const e = cp < 0.5 ? 2 * cp * cp : 1 - Math.pow(-2 * cp + 2, 2) / 2;
      return (1 - e) * 100;
    }
    if (kind === "tracking_expand") {
      return Math.pow(1 - cp, 3) * 100;
    }
    return (1 - cp) * 100;
  }

  const state = {
    snap: null,
    cat: "all",
    search: "",
    activeTargets: [],
    isPageActive: false,
    rafId: null,
    lastFrameTs: 0,
    startTime: performance.now(),
    paramTimer: null,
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
    dom.btnCat = $("btn-rig-cat");
    dom.hdrDot = $("rig-hdr-dot");
    dom.hdrCat = $("rig-hdr-cat");
    dom.catMenu = $("rig-cat-menu");
    dom.catWrap = $("rig-cat-dropdown-wrap");
    dom.btnIntro = $("btn-rig-intro");
    dom.btnOutro = $("btn-rig-outro");
    dom.btnTimeLayer = $("btn-rig-time-layer");
    dom.btnTimeMarker = $("btn-rig-time-marker");
    dom.layerFitWrap = $("rig-layer-fit-wrap");
    dom.fitVal = $("rig-fit-val");
    dom.markerToolsWrap = $("rig-marker-tools-wrap");
    dom.btnAddMarker = $("btn-rig-add-marker");
    dom.animOptsBar = $("rig-anim-options-bar");
    dom.selOrder = $("sel-rig-order");
    dom.selBasedOn = $("sel-rig-based-on");
    dom.selShape = $("sel-rig-shape");
    dom.btnOpt3d = $("btn-rig-opt-3d");
    dom.btnOptWiggly = $("btn-rig-opt-wiggly");
    dom.btnOptBlur = $("btn-rig-opt-blur");
    dom.savePopover = $("rig-save-popover");
    dom.saveNameInput = $("input-rig-save-name");
    dom.btnSaveConfirm = $("btn-rig-save-confirm");
    dom.btnSaveCancel = $("btn-rig-save-cancel");
    dom.canvas = $("rig-preview-canvas");
    dom.hudDot = $("rig-hud-dot");
    dom.hudName = $("rig-hud-name");
    dom.btnSample = $("btn-rig-sample");
    dom.btnCopy = $("btn-rig-copy");
    dom.btnReplay = $("btn-rig-replay");
    dom.inputSampleText = $("input-rig-sample-text");
    dom.targetChips = $("rig-target-chips");
    dom.paramsGrid = $("rig-params-grid");
    dom.statusLine = $("rig-status-line");
    dom.btnSave = $("btn-rig-save");
    dom.btnReset = $("btn-rig-reset");
    dom.btnOutExpr = $("btn-rig-out-expr");
    dom.btnOutBake = $("btn-rig-out-bake");
    dom.btnApply = $("btn-rig-apply");
    dom.btnClear = $("btn-rig-clear");
    dom.searchInput = $("input-rig-search");
    dom.searchClear = $("btn-rig-search-clear");
    dom.catPills = $("rig-cat-pills");
    dom.presetList = $("rig-preset-list");
  }

  function getActivePreset() {
    if (!state.snap || !state.snap.presets) return null;
    const found = state.snap.presets.find((p) => p.uid === state.snap.selected_uid);
    if (found) return found;
    return state.snap.active_compiled || null;
  }

  function syncDefaultTargets(compiled) {
    if (!compiled || !compiled.targets) {
      state.activeTargets = ["position"];
      return;
    }
    const ts = compiled.targets;
    if (ts.length === 1) {
      state.activeTargets = [ts[0]];
    } else if (ts.length >= 3 && !ts.includes("animator")) {
      // Avoid blasting all 3-4 channels simultaneously by default on broad FX like Wiggle
      state.activeTargets = [ts[0]];
    } else {
      state.activeTargets = ts.slice();
    }
  }

  function formatCompactNum(v, step) {
    if (!Number.isFinite(v)) return "0";
    if (step >= 1 && Math.abs(v - Math.round(v)) < 1e-6) return String(Math.round(v));
    const r = Math.round(v * 1000) / 1000;
    return String(r);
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

  function applyMotionSnap(nextSnap, resetTargets = false) {
    if (!nextSnap) return;
    const prevUid = state.snap ? state.snap.selected_uid : "";
    state.snap = nextSnap;
    const compiled = nextSnap.active_compiled;
    if (resetTargets || prevUid !== nextSnap.selected_uid) {
      syncDefaultTargets(compiled);
      state.startTime = performance.now();
    }
    renderHeader(nextSnap, compiled);
    renderTargetChips(compiled);
    renderParamsGrid(compiled, nextSnap.active_params || {});
    renderCatMenu(nextSnap.category_counts || {});
    renderPresetList(nextSnap.presets || [], nextSnap.selected_uid);
  }

  function renderHeader(snap, compiled) {
    const meta = CAT_META[state.cat] || CAT_META.all;
    const counts = snap.category_counts || {};
    const cnt = counts[state.cat] !== undefined ? counts[state.cat] : snap.presets.length;
    if (dom.hdrDot) dom.hdrDot.style.backgroundColor = meta.color;
    if (dom.hdrCat) dom.hdrCat.textContent = `${meta.short} (${cnt})`;

    const isReverse = snap.direction === "reverse" || snap.direction === "outro";
    if (dom.btnIntro) {
      dom.btnIntro.classList.toggle("gf-btn-active", !isReverse);
      dom.btnIntro.classList.toggle("text-[#94A3B8]", isReverse);
    }
    if (dom.btnOutro) {
      dom.btnOutro.classList.toggle("gf-btn-active", isReverse);
      dom.btnOutro.classList.toggle("text-[#94A3B8]", !isReverse);
    }
    const isBake = snap.output_mode === "bake";
    if (dom.btnOutExpr) {
      dom.btnOutExpr.classList.toggle("gf-btn-active", !isBake);
      dom.btnOutExpr.classList.toggle("text-[#94A3B8]", isBake);
    }
    if (dom.btnOutBake) {
      dom.btnOutBake.classList.toggle("gf-btn-active", isBake);
      dom.btnOutBake.classList.toggle("text-[#94A3B8]", !isBake);
      dom.btnOutBake.title = "Exact 1:1 Keyframe Bake (zero expressions on AE layer)";
    }
    if (dom.btnApply) {
      dom.btnApply.textContent = isBake
        ? (isReverse ? "Bake Reverse" : "Bake Normal")
        : (isReverse ? "Apply Reverse" : "Apply Normal");
    }

    if (compiled) {
      const cMeta = CAT_META[compiled.base_cat] || CAT_META[compiled.cat] || CAT_META.all;
      if (dom.hudDot) dom.hudDot.style.backgroundColor = cMeta.color;
      if (dom.hudName) dom.hudName.textContent = compiled.name;
      if (dom.statusLine) {
        const tSummary = state.activeTargets.map((t) => TARGET_LABELS[t] || t).join(" + ");
        const tMode = snap.timing_mode === "marker" ? "marker" : `layer ${Math.round(snap.layer_fit_pct || 100)}%`;
        const dirTag = isReverse ? "reverse" : "normal";
        const bakeTag = isBake
          ? (compiled.bake_support === "range" ? " · range bake" : " · exact 1:1 bake")
          : "";
        dom.statusLine.textContent = `${compiled.base_cat} · ${dirTag} · ${tMode} · ${tSummary}${bakeTag}`;
      }
    }

    const isMarker = snap.timing_mode === "marker";
    if (dom.btnTimeLayer) {
      dom.btnTimeLayer.classList.toggle("gf-btn-active", !isMarker);
      dom.btnTimeLayer.classList.toggle("text-[#94A3B8]", isMarker);
    }
    if (dom.btnTimeMarker) {
      dom.btnTimeMarker.classList.toggle("gf-btn-active", isMarker);
      dom.btnTimeMarker.classList.toggle("text-[#94A3B8]", !isMarker);
    }
    if (dom.layerFitWrap) {
      dom.layerFitWrap.classList.toggle("hidden", isMarker);
      dom.layerFitWrap.classList.toggle("flex", !isMarker);
    }
    if (dom.markerToolsWrap) {
      dom.markerToolsWrap.classList.toggle("hidden", !isMarker);
      dom.markerToolsWrap.classList.toggle("flex", isMarker);
    }
    if (dom.fitVal) {
      dom.fitVal.textContent = `${Math.round(snap.layer_fit_pct ?? 100)}%`;
    }

    const isAnimPreset = Boolean(
      compiled &&
        ((compiled.targets && compiled.targets.includes("animator")) ||
          compiled.base_cat === "textanimator")
    );
    const animOpts = snap.animator_options || {
      order_mode: "forward",
      based_on: 1,
      shape: 0,
      per_char_3d: false,
      wiggly: false,
      blur: 0,
    };
    if (dom.animOptsBar) {
      dom.animOptsBar.classList.toggle("hidden", !isAnimPreset);
      dom.animOptsBar.classList.toggle("flex", isAnimPreset);
    }
    if (dom.selOrder) dom.selOrder.value = String(animOpts.order_mode || "forward");
    if (dom.selBasedOn) dom.selBasedOn.value = String(animOpts.based_on || 1);
    if (dom.selShape) dom.selShape.value = String(animOpts.shape || 0);
    if (dom.btnOpt3d) {
      const on3d = Boolean(animOpts.per_char_3d);
      dom.btnOpt3d.classList.toggle("gf-btn-active", on3d);
      dom.btnOpt3d.classList.toggle("text-[#94A3B8]", !on3d);
    }
    if (dom.btnOptWiggly) {
      const onWig = Boolean(animOpts.wiggly);
      dom.btnOptWiggly.classList.toggle("gf-btn-active", onWig);
      dom.btnOptWiggly.classList.toggle("text-[#94A3B8]", !onWig);
    }
    if (dom.btnOptBlur) {
      const onBlur = Number(animOpts.blur || 0) > 0;
      dom.btnOptBlur.classList.toggle("gf-btn-active", onBlur);
      dom.btnOptBlur.classList.toggle("text-[#94A3B8]", !onBlur);
      dom.btnOptBlur.textContent = onBlur ? `Blur ${Math.round(animOpts.blur)}` : "Blur";
    }

    if (dom.catPills) {
      dom.catPills.querySelectorAll("[data-rcat]").forEach((btn) => {
        btn.classList.toggle("is-active", btn.getAttribute("data-rcat") === state.cat);
      });
    }
  }

  function renderCatMenu(counts) {
    if (!dom.catMenu) return;
    const keys = [
      "all",
      "textanimator",
      "text",
      "motion",
      "physics",
      "transform",
      "effects",
      "glitch",
      "fav",
      "custom",
      "recent",
    ];
    dom.catMenu.innerHTML = keys
      .map((k) => {
        const m = CAT_META[k];
        const c = counts[k] ?? 0;
        const activeCls = state.cat === k ? "is-active" : "";
        return `<button type="button" data-menu-rcat="${k}" class="gf-rig-cat-opt ${activeCls}">
          <span class="flex items-center">
            <span class="mr-2 h-[5px] w-[5px] rounded-full" style="background:${m.color}"></span>
            <span>${m.label}</span>
          </span>
          <span class="font-mono-gf text-[8.5px] opacity-70">(${c})</span>
        </button>`;
      })
      .join("");
  }

  function renderTargetChips(compiled) {
    if (!dom.targetChips || !compiled) return;
    const baseTargets = compiled.targets && compiled.targets.length > 0 ? compiled.targets : ["position"];
    const isAnimOrText = baseTargets.length === 1 && (baseTargets[0] === "animator" || baseTargets[0] === "sourceText");
    const choices = isAnimOrText
      ? baseTargets
      : Array.from(new Set([...baseTargets, "selected"]));

    dom.targetChips.innerHTML = choices
      .map((t) => {
        const active = state.activeTargets.includes(t);
        const lbl = TARGET_LABELS[t] || t;
        return `<button type="button" data-rtarget="${t}" class="gf-rig-target-chip ${active ? "is-active" : ""}"
          title="${t === "selected" ? "Apply directly to selected property in AE" : "Apply to layer " + t}">${lbl}</button>`;
      })
      .join("");
  }

  function renderParamsGrid(compiled, activeParams) {
    if (!dom.paramsGrid) return;
    const preset = getActivePreset();
    const defs = (preset && preset.params) || [];
    if (defs.length === 0) {
      dom.paramsGrid.innerHTML = `<div class="gf-glass-card col-span-2 flex h-[34px] items-center justify-between rounded-[4px] px-2.5 text-[9px] text-[#94A3B8]">
        <span>No tunable parameters for this rig</span>
        <span class="font-mono-gf text-[#38BDF8]">Ready</span>
      </div>`;
      return;
    }

    dom.paramsGrid.className = defs.length === 3
      ? "grid grid-cols-3 gap-1.5 shrink-0"
      : defs.length === 1
        ? "grid grid-cols-1 gap-1.5 shrink-0"
        : "grid grid-cols-2 gap-1.5 shrink-0";

    dom.paramsGrid.innerHTML = "";
    defs.forEach((def) => {
      const val = activeParams[def.name] !== undefined ? activeParams[def.name] : def.default;
      const card = document.createElement("div");
      card.className = "gf-glass-card gf-scrub-card flex h-[38px] cursor-ew-resize flex-col justify-between rounded-[4px] px-2 py-1";
      card.title = `${def.label} (${def.min}..${def.max}) · Drag or scroll to adjust`;

      const topRow = document.createElement("div");
      topRow.className = "flex items-center justify-between gap-1";
      const lbl = document.createElement("span");
      lbl.className = "flex items-center truncate text-[7.5px] font-semibold uppercase tracking-wider text-[#CBD5E1]";
      lbl.innerHTML = `<span class="mr-1 h-[4px] w-[4px] shrink-0 rounded-full bg-[#CBD5E1]/75"></span>${escapeHtml(def.label)}`;
      topRow.appendChild(lbl);
      if (def.unit) {
        const unitEl = document.createElement("span");
        unitEl.className = "font-mono-gf shrink-0 text-[7.5px] text-[#94A3B8]";
        unitEl.textContent = def.unit;
        topRow.appendChild(unitEl);
      }

      const inp = document.createElement("input");
      inp.type = "text";
      inp.ariaLabel = def.label;
      inp.value = formatCompactNum(val, def.step);
      inp.className = "font-mono-gf w-full bg-transparent text-[12px] font-medium leading-none text-white outline-none";

      card.appendChild(topRow);
      card.appendChild(inp);

      const pushValue = (rawNum, immediate) => {
        if (!Number.isFinite(rawNum)) return;
        let num = rawNum;
        if (def.min >= 0 && num < 0) num = 0;
        if (!immediate) {
          if (num < def.min) num = def.min;
          if (num > def.max) num = def.max;
        }
        num = def.step >= 1 ? Math.round(num) : Math.round(num * 1000) / 1000;
        inp.value = formatCompactNum(num, def.step);
        if (state.snap && state.snap.active_params) {
          state.snap.active_params[def.name] = num;
        }
        clearTimeout(state.paramTimer);
        state.paramTimer = setTimeout(async () => {
          const b = bridge();
          if (!b) return;
          const next = await b.rust.call("motionLab.param", "POST", "/api/motion-lab/param", {
            name: def.name,
            value: num,
            cat: state.cat,
            search: state.search,
          });
          if (state.snap) {
            state.snap.active_compiled = next.active_compiled;
          }
        }, immediate ? 0 : 75);
      };

      inp.addEventListener("change", () => {
        const parsed = parseFloat(inp.value);
        if (Number.isFinite(parsed)) pushValue(parsed, true);
        else inp.value = formatCompactNum(def.default, def.step);
      });
      inp.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          inp.blur();
        }
      });

      card.addEventListener("mousedown", (e) => {
        if (e.target === inp || e.button !== 0) return;
        e.preventDefault();
        const startX = e.clientX;
        const startY = e.clientY;
        const startVal = parseFloat(inp.value) || def.default || 0;
        const step = def.step || 0.1;

        const onMove = (ev) => {
          const deltaPx = (ev.clientX - startX) - (ev.clientY - startY) * 0.5;
          let mult = step;
          if (ev.shiftKey) mult *= 5;
          if (ev.altKey) mult *= 0.2;
          pushValue(startVal + deltaPx * mult * 0.25, false);
        };
        const onUp = () => {
          window.removeEventListener("mousemove", onMove);
          window.removeEventListener("mouseup", onUp);
          const parsed = parseFloat(inp.value);
          if (Number.isFinite(parsed)) pushValue(parsed, true);
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
      });

      card.addEventListener(
        "wheel",
        (e) => {
          e.preventDefault();
          const cur = parseFloat(inp.value) || def.default || 0;
          let step = def.step || 0.1;
          if (e.shiftKey) step *= 5;
          if (e.altKey) step *= 0.2;
          pushValue(cur + (e.deltaY < 0 ? step : -step), false);
        },
        { passive: false }
      );

      dom.paramsGrid.appendChild(card);
    });
  }

  function renderPresetList(presets, selectedUid) {
    if (!dom.presetList) return;
    if (!presets || presets.length === 0) {
      dom.presetList.innerHTML = `<div class="gf-glass-inset flex h-[72px] items-center justify-center rounded-[4px] px-3 text-center text-[9px] text-[#94A3B8]">
        ${state.cat === "custom" ? "No saved rigs yet. Click Save or Sample to create one." : "No matching kinetic rigs found."}
      </div>`;
      return;
    }

    const html = presets
      .map((item) => {
        const selected = item.uid === selectedUid;
        const meta = CAT_META[item.base_cat] || CAT_META[item.cat] || CAT_META.all;
        const favFill = item.is_favorite ? "#FBBF24" : "none";
        const favStroke = item.is_favorite ? "#FBBF24" : "#94A3B8";
        return `<div data-ruid="${escapeAttr(item.uid)}" class="gf-glass-card gf-rig-card ${selected ? "is-selected" : ""} flex min-h-[34px] shrink-0 cursor-pointer items-center justify-between rounded-[4px] px-2 py-1"
          style="border-left-color:${meta.color}">
          <div class="min-w-0 flex-1 pr-1.5">
            <div class="flex items-center gap-1.5">
              <span class="truncate text-[10px] font-semibold text-white">${escapeHtml(item.name)}</span>
              <span class="shrink-0 rounded-[2px] px-1 py-[0.5px] text-[7.5px] font-semibold" style="background:${meta.color}22;color:${meta.color}">${escapeHtml(meta.short)}</span>
            </div>
            <div class="truncate text-[8.5px] text-[#94A3B8]">${escapeHtml(item.desc || item.tags)}</div>
          </div>
          <div class="flex shrink-0 items-center gap-1">
            ${item.is_custom ? `<button type="button" data-rdel="${escapeAttr(item.uid)}" class="flex h-[18px] w-[16px] cursor-pointer items-center justify-center rounded-[3px] text-[10px] text-[#F87171]/80 hover:bg-white/10 hover:text-[#F87171]" title="Delete saved rig">×</button>` : ""}
            <button type="button" data-rfav="${escapeAttr(item.uid)}" class="flex h-[18px] w-[18px] cursor-pointer items-center justify-center rounded-[3px] hover:bg-white/10" title="${item.is_favorite ? "Remove favorite" : "Favorite"}">
              <svg viewBox="0 0 16 16" class="h-[10px] w-[10px]" fill="${favFill}" stroke="${favStroke}" stroke-width="1.4" stroke-linejoin="round">
                <path d="M8 2 L9.8 5.7 L13.9 6.3 L10.9 9.2 L11.6 13.3 L8 11.4 L4.4 13.3 L5.1 9.2 L2.1 6.3 L6.2 5.7 Z" />
              </svg>
            </button>
          </div>
        </div>`;
      })
      .join("");
    dom.presetList.innerHTML = html;
  }

  function escapeHtml(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function escapeAttr(s) {
    return escapeHtml(s).replace(/'/g, "&#39;");
  }

  // ── Preview Simulation (60fps normal, ~20fps + 1x DPR in Low Resource Mode) ──
  function drawFrame(nowTs) {
    if (!state.isPageActive || document.hidden) {
      state.rafId = null;
      return;
    }
    if (isLowRes() && typeof nowTs === "number" && nowTs - state.lastFrameTs < 48) {
      state.rafId = requestAnimationFrame(drawFrame);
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
      state.rafId = requestAnimationFrame(drawFrame);
      return;
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    // Subtle canvas crosshair & grid (matches SVG Graph views cleanly)
    ctx.save();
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
    ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
    ctx.beginPath();
    ctx.moveTo(0, Math.round(h / 2) + 0.5);
    ctx.lineTo(w, Math.round(h / 2) + 0.5);
    ctx.moveTo(Math.round(w / 2) + 0.5, 0);
    ctx.lineTo(Math.round(w / 2) + 0.5, h);
    ctx.stroke();
    ctx.restore();

    const preset = getActivePreset();
    const p = (state.snap && state.snap.active_params) || {};
    const isReverse = Boolean(state.snap && (state.snap.direction === "reverse" || state.snap.direction === "outro"));
    const baseTextRaw = (dom.inputSampleText && dom.inputSampleText.value.trim()) || "Kurv";
    const baseText = baseTextRaw.slice(0, 20);
    const elapsed = (performance.now() - state.startTime) / 1000;
    const fitFrac = Math.max(0.1, Math.min(1, ((state.snap && state.snap.layer_fit_pct) || 100) / 100));
    const winDur = Math.max(0.4, 1.8 * fitFrac);
    const holdDur = 0.65;
    const cycleDur = winDur + holdDur;
    const tLocal = elapsed % cycleDur;
    const u = Math.max(0, Math.min(1, tLocal / winDur));
    const uEff = isReverse ? (1 - u) : u;
    const tActive = Math.min(tLocal, winDur);
    const tPhase = isReverse ? Math.max(0, winDur - tActive) : tActive;

    const catName = preset ? (preset.base_cat || preset.cat || "") : "textanimator";
    const baseName = preset ? (preset.base_name || preset.name || "") : "Bounce Drop";
    const pName = baseName.toLowerCase();

    let rawText = baseText;
    let globDx = 0;
    let globDy = 0;
    let globRot = 0;
    let globScale = 1;
    let globScaleX = 1;
    let globScaleY = 1;
    let globAlpha = 1;

    const graphAccent =
      getComputedStyle(document.documentElement).getPropertyValue("--gf-graph-color").trim() || "#38BDF8";

    const tgs = (state.activeTargets && state.activeTargets.length > 0)
      ? state.activeTargets
      : (preset && preset.targets) || ["position"];
    const hasPos = tgs.includes("position");
    const hasRot = tgs.includes("rotation");
    const hasScale = tgs.includes("scale");
    const hasOpac = tgs.includes("opacity");

    const winEnv = (immediate) => {
      if (immediate) return tLocal > winDur ? 0 : 1;
      if (isReverse) {
        if (tLocal >= winDur) return 0;
        const k = Math.max(0, Math.min(1, (winDur - tActive) / Math.min(winDur, 0.14)));
        return k * k * (3 - 2 * k);
      }
      const k = Math.min(1, tActive / Math.min(winDur, 0.14));
      return k * k * (3 - 2 * k);
    };

    if (catName === "text") {
      const prog = uEff;
      if (pName === "typewriter") {
        const style = Math.round(p.cursorStyle ?? 1);
        const blink = p.blinkHz ?? 2.5;
        const n = Math.round(prog * baseText.length);
        const curOn = Math.sin(elapsed * blink * 2 * Math.PI) >= 0 && prog > 0 && prog < 1;
        const sym = style === 2 ? "█" : (style === 1 ? "|" : "");
        rawText = baseText.slice(0, n) + (curOn ? sym : "");
      } else if (pName === "word by word") {
        const pw = Math.max(1, p.easePower ?? 1);
        const ep = 1 - Math.pow(1 - uEff, pw);
        const words = (baseText.includes(" ") ? baseText : "Kurv Motion Lab").split(" ");
        rawText = words.slice(0, Math.round(ep * words.length)).join(" ");
      } else if (pName === "number counter") {
        const sv = p.startVal ?? 0;
        const ev = p.endVal ?? 1000;
        const dec = Math.max(0, Math.min(4, Math.round(p.decimals ?? 0)));
        const e = 1 - Math.pow(1 - uEff, 3);
        rawText = (sv + (ev - sv) * e).toFixed(dec);
      } else if (pName === "currency counter") {
        const ev = p.endVal ?? 10000;
        const sym = Math.round(p.prefix ?? 1) === 2 ? "€" : (Math.round(p.prefix ?? 1) === 3 ? "£" : "$");
        const e = 1 - Math.pow(1 - uEff, 3);
        rawText = sym + Math.round(e * ev).toLocaleString();
      } else if (pName === "bounce counter") {
        const ev = p.endVal ?? 500;
        const ovr = (p.overshoot ?? 25) / 100;
        let f = 0;
        if (uEff < 0.45) {
          const q = uEff / 0.45;
          f = (1 + ovr) * (q * q * (3 - 2 * q));
        } else {
          const el = (uEff - 0.45) / 0.55;
          f = 1 + ovr * Math.cos(el * Math.PI * 3) * Math.exp(-4.5 * el) * (1 - el);
        }
        rawText = String(Math.round(ev * f));
      } else if (pName === "percentage") {
        const pw = Math.max(1, p.easePower ?? 2.5);
        const e = 1 - Math.pow(1 - uEff, pw);
        rawText = Math.round(e * 100) + "%";
      } else if (pName === "countdown timer") {
        const tot = Math.max(1, p.totalSec ?? 60);
        const rem = Math.max(0, Math.ceil(tot * (1 - uEff)));
        const mn = Math.floor(rem / 60);
        const sc = rem % 60;
        rawText = `${String(mn).padStart(2, "0")}:${String(sc).padStart(2, "0")}`;
      } else if (pName === "stopwatch") {
        const stopAt = Math.max(0.5, p.stopAt ?? 10);
        const d = stopAt * prog;
        const mn = Math.floor(d / 60);
        const sc = Math.floor(d % 60);
        const ms = Math.floor((d % 1) * 100);
        rawText = `${String(mn).padStart(2, "0")}:${String(sc).padStart(2, "0")}.${String(ms).padStart(2, "0")}`;
      } else if (pName === "text decode") {
        const fps = Math.max(1, p.scrambleFps ?? 24);
        const keep = Math.round(prog * baseText.length);
        const pool = "01XYZ@#%$&";
        let out = baseText.slice(0, keep);
        for (let i = keep; i < baseText.length; i++) {
          if (baseText[i] === " ") out += " ";
          else {
            const idx = Math.abs(Math.floor(Math.sin((Math.floor(tPhase * fps) + i * 13) * 91.7) * 10000)) % pool.length;
            out += pool[idx];
          }
        }
        rawText = out;
      } else if (pName === "redacted reveal") {
        const sIdx = Math.round(p.symbol ?? 1);
        const sym = sIdx === 2 ? "*" : (sIdx === 3 ? "/" : (sIdx === 4 ? "&" : "#"));
        const keep = Math.round(prog * baseText.length);
        let out = "";
        for (let i = 0; i < baseText.length; i++) {
          if (baseText[i] === " ") out += " ";
          else out += i < keep ? baseText[i] : sym;
        }
        rawText = out;
      } else if (pName === "slot machine") {
        const fps = Math.max(1, p.spinFps ?? 22);
        const keep = Math.round(prog * baseText.length);
        const reel = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
        let out = baseText.slice(0, keep);
        for (let i = keep; i < baseText.length; i++) {
          if (baseText[i] === " ") out += " ";
          else out += reel[(Math.floor(tPhase * fps) + i * 7) % reel.length];
        }
        rawText = out;
      } else if (pName === "ellipsis loader") {
        const spd = Math.max(0.2, p.speed ?? 3);
        const dotCount = isReverse ? (3 - (Math.floor(tActive * spd) % 4)) : (Math.floor(tActive * spd) % 4);
        rawText = baseText + ".".repeat(dotCount);
      }
    } else if (catName === "motion") {
      if (pName === "wiggle" || pName === "wiggle_clean") {
        const f = p.freq ?? 3;
        const amp = p.amp ?? 28;
        const e = winEnv(false);
        const n1 = (Math.sin(tPhase * f * 2.7) * 0.65 + Math.sin(tPhase * f * 6.1 + 1.3) * 0.35) * e;
        const n2 = (Math.cos(tPhase * f * 2.3 + 0.7) * 0.65 + Math.cos(tPhase * f * 5.7) * 0.35) * e;
        if (hasPos) { globDx = n1 * Math.min(28, amp * 0.45); globDy = n2 * Math.min(22, amp * 0.4); }
        if (hasRot) globRot = (n1 * Math.min(45, amp) * Math.PI) / 180;
        if (hasScale) globScale = Math.max(0.2, 1 + n1 * Math.min(0.45, amp / 100));
        if (hasOpac) globAlpha = Math.max(0.1, Math.min(1, 0.75 + n1 * Math.min(0.4, amp / 100)));
      } else if (pName === "x-axis wiggle") {
        const f = p.freq ?? 3.5;
        const amp = p.amp ?? 35;
        const e = winEnv(false);
        globDx = (Math.sin(tPhase * f * 2.7) * 0.65 + Math.sin(tPhase * f * 6.1 + 1.3) * 0.35) * Math.min(30, amp * 0.45) * e;
      } else if (pName === "y-axis wiggle") {
        const f = p.freq ?? 3.5;
        const amp = p.amp ?? 35;
        const e = winEnv(false);
        globDy = (Math.cos(tPhase * f * 2.5) * 0.65 + Math.cos(tPhase * f * 5.9 + 0.9) * 0.35) * Math.min(24, amp * 0.4) * e;
      } else if (pName === "jumpy wiggle") {
        const fps = Math.max(1, p.fps ?? 8);
        const qt = Math.floor(tPhase * fps) / fps;
        const f = p.freq ?? 4;
        const amp = p.amp ?? 32;
        const e = winEnv(false);
        const n1 = Math.sin(qt * f * 5.3) * e;
        const n2 = Math.cos(qt * f * 4.7 + 1.1) * e;
        if (hasPos) { globDx = n1 * Math.min(28, amp * 0.45); globDy = n2 * Math.min(22, amp * 0.4); }
        if (hasRot) globRot = (n1 * Math.min(45, amp) * Math.PI) / 180;
        if (hasScale) globScale = Math.max(0.2, 1 + n1 * Math.min(0.4, amp / 100));
      } else if (pName === "snapping wiggle") {
        const f = p.freq ?? 4;
        const gs = Math.max(4, (p.gridSize ?? 24) * 0.35);
        const e = winEnv(false);
        const rx = Math.sin(tPhase * f * 3.1) * gs * 2;
        const ry = Math.cos(tPhase * f * 2.7) * gs * 2;
        globDx = Math.round(rx / gs) * gs * e;
        globDy = Math.round(ry / gs) * gs * e;
      } else if (pName === "impact shake") {
        const f = p.freq ?? 14;
        const amp = p.amp ?? 45;
        const decay = p.decay ?? 4;
        const env = Math.exp(-decay * tPhase) * winEnv(true);
        const sx = Math.sin(tPhase * f * 5.1) * env;
        const sy = Math.cos(tPhase * f * 4.3 + 1.1) * env;
        if (hasPos) { globDx = sx * Math.min(28, amp * 0.4); globDy = sy * Math.min(20, amp * 0.35); }
        if (hasRot) globRot = (sx * Math.min(35, amp * 0.5) * Math.PI) / 180;
      } else if (pName === "handheld camera") {
        const spd = p.speed ?? 1;
        const amp = p.amp ?? 24;
        const e = winEnv(false);
        const dx = (Math.sin(tPhase * spd * 1.9) * 0.8 + Math.sin(tPhase * spd * 11.3) * 0.2) * Math.min(24, amp * 0.5) * e;
        const dy = (Math.cos(tPhase * spd * 1.5 + 0.6) * 0.8 + Math.cos(tPhase * spd * 9.7) * 0.2) * Math.min(18, amp * 0.4) * e;
        if (hasPos) { globDx = dx; globDy = dy; }
        if (hasRot) globRot = (dx * 0.35 * Math.PI) / 180;
      } else if (pName === "float hover") {
        const f = p.freq ?? 0.8;
        const amp = p.amp ?? 22;
        const s = Math.sin(tPhase * f * Math.PI * 2) * winEnv(false);
        if (hasPos) globDy = s * Math.min(26, amp * 0.5);
        if (hasRot) globRot = (s * Math.min(45, amp) * Math.PI) / 180;
      } else if (pName === "friction slide") {
        const dist = p.distance ?? -260;
        const fric = Math.max(0.5, p.friction ?? 5);
        const k = Math.exp(-fric * uEff) * (1 - uEff);
        globDx = Math.max(-65, Math.min(65, dist * 0.22 * k));
      } else if (pName === "wind sway") {
        const spd = p.speed ?? 1.1;
        const amp = p.amp ?? 18;
        const sw = (Math.sin(tPhase * spd * 2.1) * 0.65 + Math.sin(tPhase * spd * 4.7 + 1.2) * 0.35) * amp * winEnv(false);
        if (hasRot) globRot = (sw * Math.PI) / 180;
        if (hasPos) globDx = sw * 1.1;
      }
    } else if (catName === "physics") {
      const e = winEnv(true);
      if (pName === "auto bounce") {
        const amp = p.amp ?? 140;
        const f = p.freq ?? 2.5;
        const d = p.decay ?? 2.8;
        globDy = -Math.abs(Math.sin(tPhase * f * Math.PI)) * Math.min(34, amp * 0.24) * Math.exp(-d * tPhase) * e;
      } else if (pName === "squash & stretch") {
        const amp = (p.amp ?? 32) / 100;
        const f = p.freq ?? 3.5;
        const d = p.decay ?? 3.8;
        const wv = Math.sin(tPhase * f * Math.PI * 2) * amp * Math.exp(-d * tPhase) * e;
        globScaleX = Math.max(0.1, 1 + wv);
        globScaleY = Math.max(0.1, 1 - wv);
      } else if (pName === "pendulum swing") {
        const amp = p.amp ?? 38;
        const f = p.freq ?? 1.6;
        const d = p.decay ?? 1.8;
        globRot = (Math.sin(tPhase * f * Math.PI * 2) * amp * Math.exp(-d * tPhase) * e * Math.PI) / 180;
      } else if (pName === "elastic overshoot") {
        const amp = p.amp ?? -140;
        const f = p.freq ?? 3;
        const d = p.decay ?? 4.2;
        const k = Math.cos(uEff * 1.5 * f * Math.PI * 2) * Math.exp(-d * uEff * 1.5) * (1 - Math.pow(uEff, 5));
        if (hasPos) globDy = Math.max(-42, Math.min(42, amp * 0.25 * k));
        if (hasRot) globRot = (amp * 0.35 * k * Math.PI) / 180;
      } else if (pName === "arrive & settle") {
        const amp = p.amp ?? -220;
        const ovr = (p.overshoot ?? 18) / 100;
        let k = 0;
        if (uEff < 0.42) {
          const q = uEff / 0.42;
          k = 1 - (1 + ovr) * (q * q * (3 - 2 * q));
        } else {
          const elA = (uEff - 0.42) / 0.58;
          k = -ovr * Math.cos(elA * Math.PI * 2.5) * Math.exp(-4.5 * elA) * (1 - elA);
        }
        if (hasPos) globDx = Math.max(-56, Math.min(56, amp * 0.22 * k));
        if (hasScale) globScale = Math.max(0.2, 1 - k * 0.35);
      } else if (pName === "whip & settle") {
        const amp = p.amp ?? 90;
        const f = p.freq ?? 4;
        const k = uEff < 0.26
          ? 1 - Math.pow(uEff / 0.26, 2)
          : -0.24 * Math.sin(((uEff - 0.26) / 0.74) * f * Math.PI) * Math.exp(-4.5 * ((uEff - 0.26) / 0.74)) * (1 - uEff);
        if (hasRot) globRot = (amp * k * Math.PI) / 180;
        if (hasPos) globDx = Math.max(-55, Math.min(55, amp * 0.45 * k));
      } else if (pName === "anticipation") {
        const amp = p.amp ?? 180;
        const pull = (p.pullback ?? 28) / 100;
        const k = uEff < 0.32
          ? 1 + pull * Math.sin((uEff / 0.32) * Math.PI)
          : Math.pow(1 - (uEff - 0.32) / 0.68, 3);
        if (hasPos) globDx = Math.max(-56, Math.min(56, amp * 0.24 * k));
        if (hasRot) globRot = (amp * 0.22 * k * Math.PI) / 180;
      } else if (pName === "key bounce") {
        const amp = (p.amp ?? 8) / 100;
        const f = p.freq ?? 2.5;
        const d = p.decay ?? 4.5;
        // Visualize a 2-keyframe move followed by exact inertial bounce (exact mirror in Reverse)
        if (uEff < 0.30) {
          const q = uEff / 0.30;
          if (hasPos) globDx = -38 * (1 - q);
          if (hasScale) globScale = 0.55 + 0.45 * q;
          if (hasRot) globRot = (-28 * (1 - q) * Math.PI) / 180;
        } else {
          const kt = (uEff - 0.30) * winDur;
          const b = Math.sin(f * kt * 2 * Math.PI) / Math.exp(d * kt);
          if (hasPos) globDx = 120 * amp * b;
          if (hasScale) globScale = Math.max(0.2, 1 + 1.8 * amp * b);
          if (hasRot) globRot = (90 * amp * b * Math.PI) / 180;
        }
      }
    } else if (catName === "transform") {
      if (pName === "pop in") {
        const ovr = (p.overshoot ?? 28) / 100;
        const f = p.freq ?? 3.0;
        const d = p.decay ?? 5.5;
        if (uEff <= 0) globScale = 0.001;
        else if (uEff < 0.35) {
          const q = uEff / 0.35;
          globScale = Math.max(0.001, (1 + ovr) * (q * q * (3 - 2 * q)));
        } else if (uEff >= 1) {
          globScale = 1;
        } else {
          const el = (uEff - 0.35) / 0.65;
          const tail = 1 - Math.pow(el, 3);
          globScale = Math.max(0.01, 1 + ovr * Math.cos(el * f * Math.PI * 2) * Math.exp(-d * el) * tail);
        }
      } else if (pName === "heartbeat") {
        const bpm = p.bpm ?? 75;
        const amp = (p.amp ?? 22) / 100;
        const tb = ((tPhase * bpm) / 60) % 1;
        const b1 = Math.pow(Math.max(0, Math.sin(tb * Math.PI)), 10);
        const b2 = Math.pow(Math.max(0, Math.sin(((tb + 0.22) % 1) * Math.PI)), 12) * 0.6;
        globScale = 1 + Math.max(b1, b2) * amp * winEnv(false);
      } else if (pName === "spin loop") {
        const spd = p.speed ?? 120;
        globRot = ((isReverse ? -tActive : tActive) * spd * Math.PI) / 180;
      } else if (pName === "orbit path") {
        const r = Math.min(28, (p.radius ?? 90) * 0.28);
        const spd = p.speed ?? 0.8;
        const a = tPhase * spd * Math.PI * 2;
        const e = winEnv(false);
        globDx = Math.cos(a) * r * e;
        globDy = Math.sin(a) * r * 0.65 * e;
      } else if (pName === "figure 8 path") {
        const r = Math.min(34, (p.radius ?? 110) * 0.28);
        const spd = p.speed ?? 0.7;
        const a = tPhase * spd * Math.PI * 2;
        const e = winEnv(false);
        globDx = Math.sin(a) * r * e;
        globDy = Math.sin(a * 2) * r * 0.5 * e;
      } else if (pName === "breathing") {
        const rate = p.rate ?? 0.5;
        const amt = p.amount ?? 12;
        const br = (0.5 - 0.5 * Math.cos(tPhase * rate * Math.PI * 2)) * winEnv(false);
        if (hasScale) globScale = 1 + br * (amt / 100) * 1.4;
        if (hasPos) globDy = -br * Math.min(18, amt * 0.9);
      } else if (pName === "scale pulse") {
        const f = p.freq ?? 1.6;
        const amp = (p.amp ?? 18) / 100;
        const pv = Math.pow(Math.max(0, Math.sin(tPhase * f * Math.PI)), 4);
        globScale = 1 + pv * amp * winEnv(false);
      } else if (pName === "jelly loop") {
        const f = p.freq ?? 2.2;
        const amp = (p.amp ?? 18) / 100;
        const wv = Math.sin(tPhase * f * Math.PI * 2) * amp * winEnv(false);
        globScaleX = Math.max(0.1, 1 + wv);
        globScaleY = Math.max(0.1, 1 - wv);
      }
    } else if (catName === "effects") {
      if (pName === "smooth opacity") {
        const pw = Math.max(1, p.easePower ?? 2);
        globAlpha = 1 - Math.pow(1 - uEff, pw);
      } else if (pName === "auto fade") {
        const fp = Math.max(0.05, Math.min(0.45, (p.fadePct ?? 25) / 100));
        const fadeEnv = Math.min(Math.min(1, u / fp), Math.min(1, (1 - u) / fp));
        globAlpha = isReverse ? (1 - fadeEnv) : fadeEnv;
      } else if (pName === "pulse wave") {
        const f = p.freq ?? 1.5;
        const amp = p.amp ?? 35;
        const s = Math.sin(tPhase * f * Math.PI * 2) * winEnv(false);
        if (hasOpac) globAlpha = Math.max(0.05, Math.min(1, 0.7 + s * (amp / 100) * 0.6));
        if (hasScale) globScale = Math.max(0.2, 1 + s * (amp / 100) * 0.5);
        if (hasRot) globRot = (s * amp * Math.PI) / 180;
      } else if (pName === "square wave") {
        const f = p.freq ?? 2;
        const amp = p.amp ?? 30;
        const duty = Math.max(0.05, Math.min(0.95, (p.duty ?? 50) / 100));
        const sq = (((tPhase * f) % 1) < duty ? 1 : -1) * winEnv(false);
        if (hasRot) globRot = (sq * amp * Math.PI) / 180;
        if (hasOpac) globAlpha = sq > 0 ? 1 : Math.max(0.08, 1 - (amp / 100));
        if (hasScale) globScale = Math.max(0.2, 1 + sq * (amp / 100) * 0.4);
      } else if (pName === "triangle wave") {
        const f = p.freq ?? 1.5;
        const amp = p.amp ?? 35;
        const ph = (tPhase * f) % 1;
        const tri = (ph < 0.5 ? ph * 4 - 1 : 3 - ph * 4) * winEnv(false);
        if (hasRot) globRot = (tri * Math.min(45, amp) * Math.PI) / 180;
        if (hasPos) globDy = tri * Math.min(26, amp * 0.4);
        if (hasOpac) globAlpha = Math.max(0.1, Math.min(1, 0.65 + tri * 0.35));
      } else if (pName === "sawtooth wave") {
        const f = p.freq ?? 1.5;
        const amp = p.amp ?? 45;
        const ph = (tPhase * f) % 1;
        const saw = (ph * 2 - 1) * winEnv(false);
        if (hasRot) globRot = (saw * Math.min(50, amp) * Math.PI) / 180;
        if (hasPos) globDx = saw * Math.min(30, amp * 0.4);
        if (hasOpac) globAlpha = Math.max(0.1, Math.min(1, 0.5 + ph * 0.5));
      }
    } else if (catName === "glitch") {
      if (pName === "glitch snap") {
        const intensity = p.intensity ?? 40;
        const fps = Math.max(1, p.fps ?? 14);
        const e = winEnv(true);
        const seg = Math.floor(tPhase * fps);
        const rGate = Math.abs(Math.sin(seg * 437.3) * 10000) % 1;
        if (rGate > 0.6 && e > 0.01) {
          const rx = ((Math.sin(seg * 831.2) * 10000) % 1) * Math.min(26, intensity * 0.45) * e;
          const ry = ((Math.cos(seg * 319.7) * 10000) % 1) * Math.min(14, intensity * 0.25) * e;
          if (hasPos) { globDx = rx; globDy = ry; }
          if (hasRot) globRot = (rx * 0.7 * Math.PI) / 180;
          if (hasScale) globScale = Math.max(0.4, 1 + (rx / 60));
        }
      } else if (pName === "strobe flicker") {
        const f = Math.max(1, p.freq ?? 12);
        const minOp = (p.minOp ?? 15) / 100;
        const e = winEnv(true);
        if (e > 0.01) {
          globAlpha = Math.floor(tPhase * f) % 2 === 0 ? 1 : minOp;
        }
      } else if (pName === "signal noise") {
        const intensity = p.intensity ?? 28;
        const fps = Math.max(1, p.fps ?? 24);
        const e = winEnv(true);
        const seg = Math.floor(tPhase * fps);
        const nx = ((Math.sin(seg * 719.3) * 10000) % 1) * Math.min(22, intensity * 0.45) * e;
        const ny = ((Math.cos(seg * 491.7) * 10000) % 1) * Math.min(14, intensity * 0.35) * e;
        if (hasPos) { globDx = nx; globDy = ny; }
        if (hasOpac) globAlpha = Math.max(0.15, 1 - Math.abs(nx) * 0.04);
      } else if (pName === "heat shimmer") {
        const intensity = p.intensity ?? 12;
        const spd = p.speed ?? 14;
        const e = winEnv(false);
        globDx = Math.sin(tPhase * spd * 3.1) * Math.min(16, intensity * 0.7) * e;
        globDy = Math.cos(tPhase * spd * 2.3) * Math.min(10, intensity * 0.45) * e;
      }
    }

    const fontSize = Math.min(26, Math.max(15, Math.floor(210 / Math.max(rawText.length, 5))));
    ctx.font = `700 ${fontSize}px "IBM Plex Sans", "Segoe UI", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    const isAnimPreset = preset && (preset.base_cat === "textanimator" || preset.cat === "textanimator" || (preset.targets && preset.targets.includes("animator")));
    if (isAnimPreset) {
      const m = TEXT_ANIM_MATH[baseName] || TEXT_ANIM_MATH["Bounce Drop"];
      const animPropsDef = m.animProps(p);
      const animOpts = (state.snap && state.snap.animator_options) || {};
      const orderMode = animOpts.order_mode || "forward";
      const basedOn = animOpts.based_on || 1;
      const shapeVal = animOpts.shape || 0;
      const usePerChar3d = Boolean(animOpts.per_char_3d);
      const useWiggly = Boolean(animOpts.wiggly);
      const optBlur = Number(animOpts.blur || 0);

      const chars = Array.from(rawText);
      const widths = chars.map((ch) => ctx.measureText(ch).width);
      const len = chars.length;

      const unitMap = [];
      let totalUnits = 1;
      if (basedOn === 4) {
        for (let k = 0; k < len; k++) unitMap.push(0);
      } else if (basedOn === 3) {
        let wIdx = 0;
        let inWord = false;
        for (let k = 0; k < len; k++) {
          if (chars[k] === " ") {
            if (inWord) wIdx++;
            inWord = false;
            unitMap.push(wIdx);
          } else {
            inWord = true;
            unitMap.push(wIdx);
          }
        }
        totalUnits = Math.max(1, wIdx + (inWord ? 1 : 0));
      } else if (basedOn === 2) {
        let nsIdx = 0;
        for (let k = 0; k < len; k++) {
          if (chars[k] === " ") unitMap.push(-1);
          else unitMap.push(nsIdx++);
        }
        totalUnits = Math.max(1, nsIdx);
      } else {
        for (let k = 0; k < len; k++) unitMap.push(k);
        totalUnits = Math.max(1, len);
      }

      const delay = p.delay ?? 0.03;
      const sFrac = totalUnits > 1
        ? Math.min(0.50, Math.max(0, (delay * (totalUnits - 1)) / Math.max(0.15, winDur)))
        : 0;

      const unitRatios = [];
      for (let i = 0; i < len; i++) {
        const rawU = unitMap[i];
        if (rawU < 0) {
          unitRatios.push(0);
          continue;
        }
        let rIdx = 0;
        if (totalUnits > 1) {
          if (orderMode === "reverse") {
            rIdx = (totalUnits - 1 - rawU) / (totalUnits - 1);
          } else if (orderMode === "center_out") {
            const mid = (totalUnits - 1) / 2;
            rIdx = mid > 0 ? Math.abs(rawU - mid) / mid : 0;
          } else if (orderMode === "random") {
            let pr = (Math.sin((rawU + 1) * 997.1) * 10000) % 1;
            if (pr < 0) pr += 1;
            rIdx = pr;
          } else {
            rIdx = rawU / (totalUnits - 1);
          }
        }

        let amount = 0;
        if (m.kind === "wave_float") {
          const spd = p.waveSpeed ?? 1.8;
          const env = winEnv(false);
          const off = rIdx * Math.max(0, totalUnits - 1) * (p.delay ?? 0.08);
          amount = Math.sin((tPhase - off) * spd * Math.PI * 2) * 100 * env;
        } else {
          const cp = (uEff - rIdx * sFrac) / Math.max(0.10, 1 - sFrac);
          amount = evalTextAnimatorAmount(m.kind, cp, p);
        }

        if (shapeVal === 1) {
          amount = Math.abs(amount) > 50 ? Math.sign(amount) * 100 : 0;
        }
        unitRatios.push(Number.isFinite(amount) ? amount / 100 : 0);
      }

      const trackPxArr = unitRatios.map((r) => (animPropsDef.tracking || 0) * r * 0.28);
      const totalW = widths.reduce((a, b) => a + b, 0) + trackPxArr.reduce((a, b) => a + b, 0);
      let cx = (w - totalW) / 2;

      for (let i = 0; i < len; i++) {
        const ch = chars[i];
        const cw = widths[i] + trackPxArr[i];
        const ratio = unitRatios[i];
        let dx = (animPropsDef.posX || 0) * ratio * 0.26;
        let dy = (animPropsDef.posY || 0) * ratio * 0.26;
        let rotRad = ((animPropsDef.rot || 0) * ratio * Math.PI) / 180;
        if (useWiggly && ch !== " ") {
          dx += Math.sin(elapsed * 22 + i * 7.1) * 3.5;
          dy += Math.cos(elapsed * 19 + i * 5.3) * 3.5;
          rotRad += Math.sin(elapsed * 17 + i * 3.7) * 0.08;
        }
        const targetScX = animPropsDef.targetScaleX !== undefined ? animPropsDef.targetScaleX : 100;
        const targetScY = animPropsDef.targetScaleY !== undefined ? animPropsDef.targetScaleY : targetScX;
        const scX = Math.max(0.01, 1 + ((targetScX - 100) / 100) * ratio);
        let scY = Math.max(0.01, 1 + ((targetScY - 100) / 100) * ratio);
        const skewDeg = (animPropsDef.skew || 0) * ratio;
        if (usePerChar3d && rotRad) {
          scY *= Math.max(0.25, Math.abs(Math.cos(rotRad * 0.45)));
        }
        const alpha = Math.max(0, Math.min(1, 1 - (animPropsDef.opacity || 0) * ratio));

        ctx.save();
        ctx.translate(cx + cw / 2 + dx, h / 2 + 2 + dy);
        if (rotRad) ctx.rotate(rotRad);
        if (skewDeg) ctx.transform(1, 0, Math.tan((-skewDeg * Math.PI) / 180), 1, 0, 0);
        if (scX !== 1 || scY !== 1) ctx.scale(scX, scY);
        if (optBlur > 0 && Math.abs(ratio) > 0.03) {
          ctx.filter = `blur(${Math.min(7, Math.abs(ratio) * optBlur * 0.18).toFixed(1)}px)`;
        }
        ctx.globalAlpha = alpha;
        ctx.fillStyle = "#F8FAFC";
        ctx.fillText(ch, 0, 0);
        ctx.restore();
        cx += cw;
      }
    } else {
      ctx.save();
      ctx.translate(w / 2 + globDx, h / 2 + 2 + globDy);
      if (globRot) ctx.rotate(globRot);
      ctx.scale(globScale * globScaleX, globScale * globScaleY);
      ctx.globalAlpha = Math.max(0, Math.min(1, globAlpha));
      ctx.fillStyle = catName === "text" ? graphAccent : "#F8FAFC";
      ctx.fillText(rawText, 0, 0);
      ctx.restore();
    }

    ctx.restore();
    state.rafId = requestAnimationFrame(drawFrame);
  }

  function startAnimationLoop() {
    if (!state.rafId && state.isPageActive && !document.hidden) {
      state.lastFrameTs = 0;
      state.rafId = requestAnimationFrame(drawFrame);
    }
  }

  function stopAnimationLoop() {
    if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopAnimationLoop();
    else if (state.isPageActive) startAnimationLoop();
  });

  // ── Actions ──────────────────────────────────────────────────────────────────
  async function reloadCategory(nextCat) {
    state.cat = nextCat;
    const b = bridge();
    if (!b) return;
    const snap = await b.rust.call("motionLab.get", "GET", "/api/motion-lab", {
      cat: state.cat,
      search: state.search,
    });
    applyMotionSnap(snap, false);
  }

  async function applyRigToAe() {
    const b = bridge();
    if (!b || !state.snap) return;
    try {
      const resp = await b.rust.call("motionLab.compile", "POST", "/api/motion-lab/compile", {
        uid: state.snap.selected_uid,
        direction: state.snap.direction,
        timing_mode: state.snap.timing_mode || "layer",
        layer_fit_pct: state.snap.layer_fit_pct || 100,
        params: state.snap.active_params,
      });
      const compiled = resp.compiled;
      const targets = state.activeTargets.length > 0 ? state.activeTargets : compiled.targets;
      const isBake = state.snap.output_mode === "bake";
      if (!b.isCep) {
        b.setStatus(`Preview ${isBake ? "Bake" : "Expr"} ${compiled.name} (${compiled.direction} · ${targets.join("+")})`);
        return;
      }
      const jsxArg = JSON.stringify({
        name: compiled.name,
        expression: compiled.expression,
        targets,
        animator_props: compiled.animator_props,
        animators: compiled.animators,
        blendMode: compiled.blend_mode,
        outputMode: state.snap.output_mode || "expression",
        direction: compiled.direction,
        timingMode: compiled.timing_mode || "layer",
        layerFitPct: compiled.layer_fit_pct || 100,
        orderMode: compiled.order_mode || "forward",
        bakeProfile: compiled.bake_profile || "linear",
        templateKind: compiled.template_kind || "",
        animatorOptions: compiled.animator_options || state.snap.animator_options || {},
        params: compiled.params || state.snap.active_params || {},
        existingExprPolicy: resp.existing_expr_policy || b.getExistingExprPolicy(),
      });
      const raw = await b.cs.evalScript(`gf_applyMotionRig(${JSON.stringify(jsxArg)})`);
      const res = JSON.parse(raw);
      if (res.ok) {
        b.setStatus(
          res.mode === "bake"
            ? `${res.bakeSupport === "range" ? "Range-baked" : "Exact-baked"} ${res.name} (${res.bakedKeys} keys) in ${res.compName}`
            : `Applied ${res.name} (${res.appliedCount} target) in ${res.compName}`
        );
      } else {
        b.setStatus(res.error || "Failed applying Motion Rig", true);
      }
    } catch (err) {
      b.setStatus(err.message, true);
    }
  }

  async function sampleRigFromAe() {
    const b = bridge();
    if (!b) return;
    if (!b.isCep) {
      b.setStatus("Sample requires active After Effects selection");
      return;
    }
    try {
      const raw = await b.cs.evalScript("gf_sampleMotionRig()");
      const sampled = JSON.parse(raw);
      if (!sampled.ok) {
        b.setStatus(sampled.error || "No expression found on selected layer", true);
        return;
      }
      const resp = await b.rust.call("motionLab.sample", "POST", "/api/motion-lab/sample", {
        name: sampled.name,
        cat: sampled.cat,
        layer_name: sampled.layer_name,
        expression: sampled.expression,
        targets: sampled.targets,
        animator_props: sampled.animator_props,
        animators: sampled.animators,
      });
      state.cat = "custom";
      applyMotionSnap(resp.motion_lab, true);
      b.setStatus(`Sampled & saved '${sampled.name}'`);
    } catch (err) {
      b.setStatus(err.message, true);
    }
  }

  async function clearRigInAe() {
    const b = bridge();
    if (!b || !state.snap) return;
    if (!b.isCep) {
      b.setStatus("Clear Rig ready (requires AE selection)");
      return;
    }
    try {
      const jsxArg = JSON.stringify({ targets: state.activeTargets });
      const raw = await b.cs.evalScript(`gf_clearMotionRig(${JSON.stringify(jsxArg)})`);
      const res = JSON.parse(raw);
      if (res.ok) b.setStatus(`Cleared ${res.cleared} rig expression(s) in ${res.compName}`);
      else b.setStatus(res.error || "Nothing to clear", true);
    } catch (err) {
      b.setStatus(err.message, true);
    }
  }

  async function copyCompiledExpression() {
    const b = bridge();
    if (!b || !state.snap) return;
    const resp = await b.rust.call("motionLab.compile", "POST", "/api/motion-lab/compile", {
      uid: state.snap.selected_uid,
      direction: state.snap.direction,
      timing_mode: state.snap.timing_mode || "layer",
      layer_fit_pct: state.snap.layer_fit_pct || 100,
      params: state.snap.active_params,
    });
    const ok = await b.copyText(resp.compiled.expression);
    b.setStatus(ok ? `Copied ${resp.compiled.name} expression` : "Clipboard unavailable", !ok);
  }

  function wireEvents() {
    if (dom.btnCat) {
      dom.btnCat.addEventListener("click", (e) => {
        e.stopPropagation();
        if (!dom.catMenu) return;
        const hidden = dom.catMenu.classList.contains("hidden");
        dom.catMenu.classList.toggle("hidden", !hidden);
        dom.catMenu.classList.toggle("flex", hidden);
      });
    }

    if (dom.catMenu) {
      dom.catMenu.addEventListener("click", async (e) => {
        const opt = e.target.closest("[data-menu-rcat]");
        if (!opt) return;
        dom.catMenu.classList.add("hidden");
        dom.catMenu.classList.remove("flex");
        await reloadCategory(opt.getAttribute("data-menu-rcat"));
      });
    }

    document.addEventListener("click", (e) => {
      if (dom.catWrap && !dom.catWrap.contains(e.target) && dom.catMenu) {
        dom.catMenu.classList.add("hidden");
        dom.catMenu.classList.remove("flex");
      }
    });

    if (dom.catPills) {
      dom.catPills.addEventListener("click", async (e) => {
        const pill = e.target.closest("[data-rcat]");
        if (!pill) return;
        await reloadCategory(pill.getAttribute("data-rcat"));
      });
      dom.catPills.addEventListener(
        "wheel",
        (e) => {
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
            e.preventDefault();
            dom.catPills.scrollLeft += e.deltaY;
          }
        },
        { passive: false }
      );
    }

    const switchDir = async (dir) => {
      const b = bridge();
      if (!b) return;
      const snap = await b.rust.call("motionLab.direction", "POST", "/api/motion-lab/direction", {
        direction: dir,
        cat: state.cat,
        search: state.search,
      });
      applyMotionSnap(snap, false);
      state.startTime = performance.now();
    };
    if (dom.btnIntro) dom.btnIntro.addEventListener("click", () => switchDir("normal"));
    if (dom.btnOutro) dom.btnOutro.addEventListener("click", () => switchDir("reverse"));

    const switchOutput = async (mode) => {
      const b = bridge();
      if (!b) return;
      const snap = await b.rust.call("motionLab.output", "POST", "/api/motion-lab/output", {
        output_mode: mode,
        cat: state.cat,
        search: state.search,
      });
      applyMotionSnap(snap, false);
    };
    if (dom.btnOutExpr) dom.btnOutExpr.addEventListener("click", () => switchOutput("expression"));
    if (dom.btnOutBake) dom.btnOutBake.addEventListener("click", () => switchOutput("bake"));

    const pushAnimOpts = async (patch, replayPreview = false) => {
      const b = bridge();
      if (!b || !state.snap) return;
      const cur = state.snap.animator_options || {
        order_mode: "forward",
        based_on: 1,
        shape: 0,
        per_char_3d: false,
        wiggly: false,
        blur: 0,
      };
      const nextOpts = { ...cur, ...patch };
      const snap = await b.rust.call(
        "motionLab.animatorOptions",
        "POST",
        "/api/motion-lab/animator-options",
        {
          animator_options: nextOpts,
          cat: state.cat,
          search: state.search,
        }
      );
      applyMotionSnap(snap, false);
      if (replayPreview) state.startTime = performance.now();
    };
    if (dom.selOrder) {
      dom.selOrder.addEventListener("change", () => {
        pushAnimOpts({ order_mode: dom.selOrder.value || "forward" }, true);
      });
    }
    if (dom.selBasedOn) {
      dom.selBasedOn.addEventListener("change", () => {
        pushAnimOpts({ based_on: Number(dom.selBasedOn.value) || 1 }, true);
      });
    }
    if (dom.selShape) {
      dom.selShape.addEventListener("change", () => {
        pushAnimOpts({ shape: Number(dom.selShape.value) || 0 });
      });
    }
    if (dom.btnOpt3d) {
      dom.btnOpt3d.addEventListener("click", () => {
        const cur = (state.snap && state.snap.animator_options) || {};
        pushAnimOpts({ per_char_3d: !cur.per_char_3d });
      });
    }
    if (dom.btnOptWiggly) {
      dom.btnOptWiggly.addEventListener("click", () => {
        const cur = (state.snap && state.snap.animator_options) || {};
        pushAnimOpts({ wiggly: !cur.wiggly });
      });
    }
    if (dom.btnOptBlur) {
      dom.btnOptBlur.addEventListener("click", () => {
        const cur = (state.snap && state.snap.animator_options) || {};
        pushAnimOpts({ blur: Number(cur.blur || 0) > 0 ? 0 : 16 });
      });
    }

    const pushTiming = async (mode, fitPct) => {
      const b = bridge();
      if (!b) return;
      const snap = await b.rust.call("motionLab.timing", "POST", "/api/motion-lab/timing", {
        timing_mode: mode,
        layer_fit_pct: fitPct,
        cat: state.cat,
        search: state.search,
      });
      applyMotionSnap(snap, false);
    };

    if (dom.btnTimeLayer) {
      dom.btnTimeLayer.addEventListener("click", () => {
        pushTiming("layer", (state.snap && state.snap.layer_fit_pct) || 100);
      });
    }
    if (dom.btnTimeMarker) {
      dom.btnTimeMarker.addEventListener("click", () => {
        pushTiming("marker", (state.snap && state.snap.layer_fit_pct) || 100);
      });
    }
    if (dom.layerFitWrap) {
      let fitTimer = null;
      const setLocalFit = (pct, immediate) => {
        const clean = Math.max(5, Math.min(100, Math.round(pct)));
        if (state.snap) state.snap.layer_fit_pct = clean;
        if (dom.fitVal) dom.fitVal.textContent = `${clean}%`;
        clearTimeout(fitTimer);
        fitTimer = setTimeout(() => {
          pushTiming("layer", clean);
        }, immediate ? 0 : 75);
      };
      dom.layerFitWrap.addEventListener("mousedown", (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const startX = e.clientX;
        const startPct = (state.snap && state.snap.layer_fit_pct) || 100;
        const onMove = (ev) => {
          const step = ev.shiftKey ? 2 : 0.6;
          setLocalFit(startPct + (ev.clientX - startX) * step, false);
        };
        const onUp = () => {
          window.removeEventListener("mousemove", onMove);
          window.removeEventListener("mouseup", onUp);
          setLocalFit((state.snap && state.snap.layer_fit_pct) || 100, true);
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
      });
      dom.layerFitWrap.addEventListener("dblclick", () => setLocalFit(100, true));
      dom.layerFitWrap.addEventListener(
        "wheel",
        (e) => {
          e.preventDefault();
          const cur = (state.snap && state.snap.layer_fit_pct) || 100;
          const delta = e.deltaY < 0 ? 5 : -5;
          setLocalFit(cur + delta, false);
        },
        { passive: false }
      );
    }
    if (dom.btnAddMarker) {
      dom.btnAddMarker.addEventListener("click", async () => {
        const b = bridge();
        if (!b || !state.snap) return;
        if (!b.isCep) {
          b.setStatus("Add Marker ready (requires AE layer selection)");
          return;
        }
        try {
          const jsxArg = JSON.stringify({ direction: state.snap.direction });
          const raw = await b.cs.evalScript(`gf_addMotionMarker(${JSON.stringify(jsxArg)})`);
          const res = JSON.parse(raw);
          if (res.ok) {
            b.setStatus(`Added '${res.label}' marker at ${Number(res.time).toFixed(2)}s (${res.count} layer)`);
          } else {
            b.setStatus(res.error || "Failed adding marker", true);
          }
        } catch (err) {
          b.setStatus(err.message, true);
        }
      });
    }

    if (dom.btnReplay) {
      dom.btnReplay.addEventListener("click", () => {
        state.startTime = performance.now();
      });
    }
    if (dom.btnCopy) dom.btnCopy.addEventListener("click", copyCompiledExpression);
    if (dom.statusLine) dom.statusLine.addEventListener("click", copyCompiledExpression);
    if (dom.btnSample) dom.btnSample.addEventListener("click", sampleRigFromAe);
    if (dom.btnApply) dom.btnApply.addEventListener("click", applyRigToAe);
    if (dom.btnClear) dom.btnClear.addEventListener("click", clearRigInAe);

    if (dom.btnReset) {
      dom.btnReset.addEventListener("click", async () => {
        const b = bridge();
        if (!b) return;
        const snap = await b.rust.call("motionLab.reset", "POST", "/api/motion-lab/reset", {
          cat: state.cat,
          search: state.search,
        });
        applyMotionSnap(snap, false);
        state.startTime = performance.now();
        b.setStatus("Reset rig parameters");
      });
    }

    if (dom.targetChips) {
      dom.targetChips.addEventListener("click", (e) => {
        const chip = e.target.closest("[data-rtarget]");
        if (!chip) return;
        const t = chip.getAttribute("data-rtarget");
        if (t === "animator" || t === "sourceText") return;
        if (t === "selected") {
          state.activeTargets = ["selected"];
        } else {
          state.activeTargets = state.activeTargets.filter((x) => x !== "selected");
          const idx = state.activeTargets.indexOf(t);
          if (idx >= 0) {
            if (state.activeTargets.length > 1) state.activeTargets.splice(idx, 1);
          } else {
            state.activeTargets.push(t);
          }
        }
        renderTargetChips(state.snap && state.snap.active_compiled);
        renderHeader(state.snap, state.snap && state.snap.active_compiled);
      });
    }

    if (dom.presetList) {
      dom.presetList.addEventListener("click", async (e) => {
        const b = bridge();
        if (!b) return;
        const delBtn = e.target.closest("[data-rdel]");
        if (delBtn) {
          e.stopPropagation();
          const uid = delBtn.getAttribute("data-rdel");
          const snap = await b.rust.call("motionLab.delete", "POST", "/api/motion-lab/delete", {
            uid,
            cat: state.cat,
            search: state.search,
          });
          applyMotionSnap(snap, true);
          b.setStatus("Deleted custom rig");
          return;
        }
        const favBtn = e.target.closest("[data-rfav]");
        if (favBtn) {
          e.stopPropagation();
          const uid = favBtn.getAttribute("data-rfav");
          const res = await b.rust.call("motionLab.favorite", "POST", "/api/motion-lab/favorite", {
            uid,
            cat: state.cat,
            search: state.search,
          });
          applyMotionSnap(res.motion_lab, false);
          return;
        }
        const card = e.target.closest("[data-ruid]");
        if (card) {
          const uid = card.getAttribute("data-ruid");
          const snap = await b.rust.call("motionLab.select", "POST", "/api/motion-lab/select", {
            uid,
            cat: state.cat,
            search: state.search,
          });
          applyMotionSnap(snap, true);
        }
      });
    }

    if (dom.searchInput) {
      let sTimer = null;
      dom.searchInput.addEventListener("input", () => {
        state.search = dom.searchInput.value;
        if (dom.searchClear) {
          dom.searchClear.classList.toggle("hidden", state.search.length === 0);
          dom.searchClear.classList.toggle("flex", state.search.length > 0);
        }
        clearTimeout(sTimer);
        sTimer = setTimeout(() => reloadCategory(state.cat), 60);
      });
    }
    if (dom.searchClear) {
      dom.searchClear.addEventListener("click", () => {
        if (dom.searchInput) dom.searchInput.value = "";
        state.search = "";
        dom.searchClear.classList.add("hidden");
        dom.searchClear.classList.remove("flex");
        reloadCategory(state.cat);
      });
    }

    if (dom.btnSave) {
      dom.btnSave.addEventListener("click", () => {
        if (!dom.savePopover) return;
        const hidden = dom.savePopover.classList.contains("hidden");
        dom.savePopover.classList.toggle("hidden", !hidden);
        dom.savePopover.classList.toggle("flex", hidden);
        if (hidden && dom.saveNameInput) {
          const cur = getActivePreset();
          dom.saveNameInput.value = `${cur ? (cur.base_name || cur.name) : "Rig"} Custom`;
          dom.saveNameInput.focus();
          dom.saveNameInput.select();
        }
      });
    }
    if (dom.btnSaveCancel) {
      dom.btnSaveCancel.addEventListener("click", () => {
        if (!dom.savePopover) return;
        dom.savePopover.classList.add("hidden");
        dom.savePopover.classList.remove("flex");
      });
    }
    const commitSaveCustom = async () => {
      const b = bridge();
      if (!b) return;
      const name = dom.saveNameInput ? dom.saveNameInput.value.trim() : "";
      const res = await b.rust.call("motionLab.save", "POST", "/api/motion-lab/save", { name });
      state.cat = "custom";
      applyMotionSnap(res.motion_lab, true);
      if (dom.savePopover) {
        dom.savePopover.classList.add("hidden");
        dom.savePopover.classList.remove("flex");
      }
      b.setStatus(`Saved rig '${res.created.name}'`);
    };
    if (dom.btnSaveConfirm) dom.btnSaveConfirm.addEventListener("click", commitSaveCustom);
    if (dom.saveNameInput) {
      dom.saveNameInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commitSaveCustom();
        } else if (e.key === "Escape" && dom.savePopover) {
          dom.savePopover.classList.add("hidden");
          dom.savePopover.classList.remove("flex");
        }
      });
    }
  }

  window.kurvMotionLab = {
    async init() {
      cacheDom();
      wireEvents();
      const b = bridge();
      if (!b) return;
      const snap = await b.rust.call("motionLab.get", "GET", "/api/motion-lab", {
        cat: state.cat,
        search: state.search,
      });
      applyMotionSnap(snap, true);
    },
    onPageChange(active) {
      state.isPageActive = active;
      if (active) {
        state.startTime = performance.now();
        syncCanvasSize();
        startAnimationLoop();
      } else {
        stopAnimationLoop();
      }
    },
    onResize() {
      if (state.isPageActive) syncCanvasSize();
    },
    onLowResourceChange() {
      if (state.isPageActive) {
        syncCanvasSize();
        state.lastFrameTs = 0;
      }
    },
    async refresh(snapOverride) {
      if (snapOverride) {
        applyMotionSnap(snapOverride, false);
        return;
      }
      const b = bridge();
      if (!b) return;
      const snap = await b.rust.call("motionLab.get", "GET", "/api/motion-lab", {
        cat: state.cat,
        search: state.search,
      });
      applyMotionSnap(snap, false);
    },
  };
})();

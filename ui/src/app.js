/**
 * Kurv Phase 1 Frontend Controller
 * Connects the Glazzed HTML/CSS/Tailwind UI to the Rust engine (HTTP or CEP stdio)
 * and After Effects ExtendScript host.
 */
(function () {
  "use strict";

  // CEP Process-Isolation Node.js Shim (allows removing --mixed-context safely)
  try {
    const cn = window.cep_node;
    if (cn) {
      if (typeof window.require !== "function" && typeof cn.require === "function") {
        window.require = cn.require.bind(cn);
      }
      if (typeof window.process === "undefined" && cn.process) {
        window.process = cn.process;
      }
      if (typeof window.Buffer === "undefined") {
        let buf = cn.Buffer || (cn.global && cn.global.Buffer);
        if (!buf && typeof cn.require === "function") {
          try { buf = cn.require("buffer").Buffer; } catch (_) {}
        }
        if (buf) window.Buffer = buf;
      }
    }
    window.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "R" || e.key === "r")) {
        e.preventDefault();
        window.location.reload();
      }
    });
  } catch (_) {}

  const VB = { w: 260, h: 216, padL: 22, padR: 12, padT: 26, padB: 18 };
  let PLOT_W = VB.w - VB.padL - VB.padR;
  let PLOT_H = VB.h - VB.padT - VB.padB;

  const cs = typeof window.CSInterfaceLite === "function" ? new window.CSInterfaceLite() : null;
  const isCep = Boolean(cs && cs.isAvailable());

  // ── RPC Transport (HTTP in browser/dev; stdio child_process in AE CEP Node.js) ──
  class RustBridge {
    constructor() {
      this.proc = null;
      this.pending = new Map();
      this.nextId = 1;
      this.buf = "";
      this.useStdio = false;
      this.lastInitError = "";
      this._initCepStdio();
    }

    _initCepStdio() {
      const nodeRequire =
        typeof window.require === "function"
          ? window.require
          : window.cep_node && typeof window.cep_node.require === "function"
            ? window.cep_node.require
            : null;
      if (!isCep || !nodeRequire) return;
      try {
        const fs = nodeRequire("fs");
        const path = nodeRequire("path");
        const { spawn } = nodeRequire("child_process");
        let extRoot = cs.getExtensionPath() || "";
        if (extRoot.startsWith("file:///")) {
          extRoot = decodeURIComponent(extRoot.replace(/^file:\/+/, ""));
          if (!/^[A-Za-z]:/.test(extRoot)) extRoot = "/" + extRoot;
        } else if (extRoot.startsWith("file://")) {
          extRoot = decodeURIComponent(extRoot.replace(/^file:\/\//, ""));
        }
        extRoot = path.normalize(extRoot);
        const exeName = process.platform === "win32" ? "kurv-server.exe" : "kurv-server";
        const candidates = [
          path.join(extRoot, "bin", exeName),
          path.join(extRoot, "..", "target", "release", exeName),
          path.join(extRoot, "..", "target", "debug", exeName),
        ];
        const binPath = candidates.find((p) => fs.existsSync(p));
        if (!binPath) {
          this.lastInitError = "kurv-server.exe tidak ditemukan. Jalankan ulang Kurv-Setup.exe.";
          return;
        }

        this.proc = spawn(binPath, ["--stdio"], {
          stdio: ["pipe", "pipe", "pipe"],
          windowsHide: true,
        });
        this.useStdio = true;
        window.addEventListener("beforeunload", () => {
          try { if (this.proc) this.proc.kill(); } catch (_) {}
        });
        this.proc.on("error", (err) => {
          this.useStdio = false;
          this.lastInitError = `Gagal menjalankan kurv-server.exe (${err.code || err.message}). Cek antivirus atau install ulang.`;
          for (const waiter of this.pending.values()) waiter.reject(new Error(this.lastInitError));
          this.pending.clear();
        });
        this.proc.on("exit", (code) => {
          this.useStdio = false;
          for (const waiter of this.pending.values()) {
            waiter.reject(new Error(`Rust core exited (${code})`));
          }
          this.pending.clear();
        });
        this.proc.stdout.on("data", (chunk) => {
          this.buf += chunk.toString();
          let nl;
          while ((nl = this.buf.indexOf("\n")) !== -1) {
            const line = this.buf.slice(0, nl).trim();
            this.buf = this.buf.slice(nl + 1);
            if (!line) continue;
            try {
              const msg = JSON.parse(line);
              const waiter = this.pending.get(msg.id);
              if (waiter) {
                this.pending.delete(msg.id);
                if (msg.ok) waiter.resolve(msg.result);
                else waiter.reject(new Error(msg.error || "Rust RPC error"));
              }
            } catch (_) { }
          }
        });
      } catch (err) {
        this.useStdio = false;
        this.lastInitError = err && err.message ? err.message : "Gagal memuat Rust engine";
      }
    }

    async call(rpcMethod, httpMethod, httpPath, body = null) {
      if (this.useStdio && this.proc) {
        const id = this.nextId++;
        return new Promise((resolve, reject) => {
          this.pending.set(id, { resolve, reject });
          this.proc.stdin.write(JSON.stringify({ id, method: rpcMethod, params: body || {} }) + "\n");
        });
      }
      if (isCep && this.lastInitError) {
        throw new Error(this.lastInitError);
      }

      const opts = {
        method: httpMethod,
        headers: { "Content-Type": "application/json" },
      };
      let url = httpPath;
      if (httpMethod === "GET" && body) {
        const qs = new URLSearchParams(body).toString();
        if (qs) url += "?" + qs;
      } else if (body !== null && httpMethod !== "GET") {
        opts.body = JSON.stringify(body);
      }

      const res = await fetch(url, opts);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      return data;
    }
  }

  const rust = new RustBridge();

  // ── Shared theme helpers (module scope so every renderer can use them) ──
  let themeGraphColor = "#38bdf8";
  function getGraphColor() {
    return themeGraphColor;
  }
  function getContrastInk(hex) {
    const clean = String(hex || "").replace("#", "");
    const n = clean.length === 6 ? parseInt(clean, 16) : 0x2589ff;
    const r = (n >> 16) & 255;
    const g = (n >> 8) & 255;
    const b = n & 255;
    const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    return lum > 0.52 ? "#0b1018" : "#ffffff";
  }

  async function copyTextToClipboard(text) {
    const val = String(text || "");
    if (!val) return false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(val);
        return true;
      }
    } catch (_) { }
    try {
      const ta = document.createElement("textarea");
      ta.value = val;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.top = "-9999px";
      ta.style.left = "-9999px";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return Boolean(ok);
    } catch (_) {
      return false;
    }
  }

  function formatParamSetString(pm) {
    if (!pm) return "";
    const k = pm.kind || "elastic";
    const d = pm.direction || "out";
    if (k === "elastic") {
      const ramp = pm.elastic.ramp ?? 0;
      return ramp > 0.005
        ? `elastic(${pm.elastic.amplitude.toFixed(2)}, ${pm.elastic.frequency.toFixed(1)}, ${pm.elastic.decay.toFixed(1)}, ${d}, ${ramp.toFixed(2)})`
        : `elastic(${pm.elastic.amplitude.toFixed(2)}, ${pm.elastic.frequency.toFixed(1)}, ${pm.elastic.decay.toFixed(1)}, ${d})`;
    }
    if (k === "bounce") return `bounce(${pm.bounce.bounces}, ${pm.bounce.gravity.toFixed(2)}, ${pm.bounce.squash.toFixed(2)}, ${d})`;
    if (k === "wave" && pm.wave) return `wave(${pm.wave.amplitude.toFixed(2)}, ${pm.wave.frequency.toFixed(1)}, ${pm.wave.damping.toFixed(1)}, ${d})`;
    if (k === "ripple" && pm.ripple) return `ripple(${pm.ripple.amplitude.toFixed(2)}, ${pm.ripple.frequency.toFixed(1)}, ${pm.ripple.damping.toFixed(1)}, ${d})`;
    if (k === "steps" && pm.steps) return `steps(${pm.steps.steps}, ${pm.steps.bias.toFixed(2)}, ${pm.steps.smoothness.toFixed(2)}, ${d})`;
    return "";
  }

  function parseParamSetString(raw) {
    const s = String(raw || "").trim();
    if (!s) return null;
    try {
      if (s.startsWith("{")) {
        const j = JSON.parse(s);
        if (j && j.kind) {
          const patch = { kind: j.kind };
          if (j.direction) patch.direction = j.direction;
          if (j.elastic) patch.elastic = j.elastic;
          if (j.bounce) patch.bounce = j.bounce;
          if (j.wave) patch.wave = j.wave;
          if (j.ripple) patch.ripple = j.ripple;
          if (j.steps) patch.steps = j.steps;
          if (typeof j.a === "number") {
            if (j.kind === "elastic") patch.elastic = { amplitude: j.a, frequency: j.b, decay: j.c, ramp: typeof j.d === "number" ? j.d : 0 };
            else if (j.kind === "bounce") patch.bounce = { bounces: Math.round(j.a), gravity: j.b, squash: j.c };
            else if (j.kind === "wave") patch.wave = { amplitude: j.a, frequency: j.b, damping: j.c };
            else if (j.kind === "ripple") patch.ripple = { amplitude: j.a, frequency: j.b, damping: j.c };
            else if (j.kind === "steps") patch.steps = { steps: Math.round(j.a), bias: j.b, smoothness: j.c };
          }
          return patch;
        }
      }
    } catch (_) { }
    const m = s.match(/^(elastic|bounce|wave|ripple|steps)\s*\(\s*([^)]+)\)/i);
    if (!m) return null;
    const kind = m[1].toLowerCase();
    const parts = m[2].split(",").map((p) => p.trim());
    if (parts.length < 3) return null;
    const a = Number(parts[0]);
    const b = Number(parts[1]);
    const c = Number(parts[2]);
    if (![a, b, c].every(Number.isFinite)) return null;
    const dirRaw = (parts[3] || "out").toLowerCase();
    const direction = dirRaw === "in" || dirRaw === "inout" ? dirRaw : "out";
    const patch = { kind, direction };
    if (kind === "elastic") {
      const r = Number(parts[4]);
      patch.elastic = { amplitude: a, frequency: b, decay: c, ramp: Number.isFinite(r) ? r : 0 };
    }
    else if (kind === "bounce") patch.bounce = { bounces: Math.round(a), gravity: b, squash: c };
    else if (kind === "wave") patch.wave = { amplitude: a, frequency: b, damping: c };
    else if (kind === "ripple") patch.ripple = { amplitude: a, frequency: b, damping: c };
    else if (kind === "steps") patch.steps = { steps: Math.round(a), bias: b, smoothness: c };
    return patch;
  }

  function parseParamFromAeExpression(expr) {
    const text = String(expr || "");
    const tagMatch = text.match(/\/\/\s*@gf-param\s+(\{[^\n\r]+\})/);
    if (tagMatch) {
      return parseParamSetString(tagMatch[1]);
    }
    const hdr = text.match(/\/\/\s*(?:Kurv|Graphframe) Parametric\s*\((\w+)\s+(\w+)\)/i);
    if (!hdr) return null;
    const kind = hdr[1].toLowerCase();
    const direction = hdr[2].toLowerCase();
    const patch = { kind, direction };
    if (kind === "elastic") {
      const freqM = text.match(/var omega = ([0-9.]+)/);
      const ampM = text.match(/return launch \+ ([0-9.]+)/);
      const decM = text.match(/Math\.exp\(-([0-9.]+) \* t\)/);
      if (freqM && ampM && decM) {
        patch.elastic = { amplitude: Number(ampM[1]), frequency: Number(freqM[1]), decay: Number(decM[1]) };
        return patch;
      }
    } else if (kind === "bounce") {
      const nM = text.match(/var n = (\d+);/);
      const eM = text.match(/var e = ([0-9.]+);/);
      const sqM = text.match(/var squash = ([0-9.]+);/);
      if (nM && eM && sqM) {
        patch.bounce = { bounces: Number(nM[1]), gravity: 1 / Math.max(0.15, Number(eM[1])), squash: Number(sqM[1]) };
        return patch;
      }
    } else if (kind === "wave") {
      const freqM = text.match(/var omega = ([0-9.]+)/);
      const ampM = text.match(/return ([0-9.]+) \* raw \* env;/);
      const dampM = text.match(/Math\.exp\(-([0-9.]+)/);
      if (freqM && ampM && dampM) {
        patch.wave = { amplitude: Number(ampM[1]), frequency: Number(freqM[1]), damping: Number(dampM[1]) };
        return patch;
      }
    } else if (kind === "ripple") {
      const freqM = text.match(/var omega = ([0-9.]+)/);
      const dampM = text.match(/Math\.exp\(-([0-9.]+) \* t\)/);
      const ampM = text.match(/return t \+ ([0-9.]+) \* 0\.55/);
      if (freqM && dampM && ampM) {
        patch.ripple = { amplitude: Number(ampM[1]), frequency: Number(freqM[1]), damping: Number(dampM[1]) };
        return patch;
      }
    } else if (kind === "steps") {
      const nsM = text.match(/var n = (\d+), smooth = ([0-9.]+);/);
      const pwM = text.match(/Math\.pow\(t, ([0-9.]+)\)/);
      if (nsM && pwM) {
        patch.steps = { steps: Number(nsM[1]), bias: 0.5 / Math.max(0.1, Number(pwM[1])), smoothness: Number(nsM[2]) };
        return patch;
      }
    }
    return null;
  }

  // ── App State ──
  const appState = {
    page: "curve",
    presetTab: "all",
    presetCategory: "",
    search: "",
    snapshot: null,
    selectedPresetId: null,
    selectedParamPresetId: null,
    selectedCustomNode: 1,
    draggingHandle: null,
    dragCustom: null,
    dragBounds: null,
    dragStartBezier: null,
    dragStartCustom: null,
    renderedBezier: null,
    dragParam: null,
    hoverParamHandle: null,
    paramDragBounds: null,
    dragParamStart: null,
    morphAnimId: null,
    motionAnimId: null,
    playheadNorm: 0.4,
    playheadVisible: !isCep,
    playheadInRange: true,
    valBoundsLock: false,
    speedBaselineLock: true,
    lowResourceMode: (() => {
      try { return localStorage.getItem("gf_low_resource_mode") === "1"; } catch (_) { return false; }
    })(),
    staggerPresets: true,
    lastPresetSig: "",
    lastToast: "",
  };

  // ── DOM Cache ──
  const $ = (id) => document.getElementById(id);
  const el = {
    root: $("gf-root"),
    wallpaperLayer: $("gf-wallpaper-layer"),
    wpDropzone: $("wp-dropzone"),
    wpFileInput: $("wp-file-input"),
    btnWpChoose: $("btn-wp-choose"),
    btnWpMatchColor: $("btn-wp-match-color"),
    btnWpClear: $("btn-wp-clear"),
    wpZoom: $("wp-zoom"),
    wpZoomVal: $("wp-zoom-val"),
    wpPosX: $("wp-pos-x"),
    wpPosXVal: $("wp-pos-x-val"),
    wpPosY: $("wp-pos-y"),
    wpPosYVal: $("wp-pos-y-val"),
    wpOpacity: $("wp-opacity"),
    wpOpacityVal: $("wp-opacity-val"),
    btnWpReset: $("btn-wp-reset"),
    btnWpApply: $("btn-wp-apply"),
    wpHistoryList: $("wp-history-list"),
    wpCount: $("wp-count"),
    sidebar: $("gf-sidebar"),
    railHoverEdge: $("gf-rail-hover-edge"),
    sidebarNav: $("gf-sidebar-nav"),
    navIndicator: $("gf-nav-indicator"),
    navBtns: Array.from(document.querySelectorAll("[data-nav]")),
    jumpBtns: Array.from(document.querySelectorAll("[data-nav-jump]")),
    pages: {
      curve: $("page-curve"),
      presets: $("page-presets"),
      config: $("page-config"),
      param: $("page-param"),
      rigs: $("page-rigs"),
      rel: $("page-rel"),
    },
    btnUndo: $("btn-undo"),
    btnRedo: $("btn-redo"),
    aeStatusDot: $("ae-status-dot"),
    aeStatusLabel: $("ae-status-label"),
    btnCssPopover: $("btn-css-popover"),
    engineDot: $("engine-dot"),
    engineLabel: $("engine-label"),
    cssPopover: $("css-popover"),
    btnEngineBezier: $("btn-engine-bezier"),
    btnEngineCustom: $("btn-engine-custom"),
    inputCss: $("input-css"),
    btnImportCss: $("btn-import-css"),
    btnCopyCss: $("btn-copy-css"),
    customFocusBar: $("custom-focus-bar"),
    customSegList: $("custom-seg-list"),
    btnCustomAdd: $("btn-custom-add"),
    btnCustomDel: $("btn-custom-del"),
    btnModeVal: $("btn-mode-val"),
    btnModeSpd: $("btn-mode-spd"),
    btnReadAe: $("btn-read-ae"),
    btnInvert: $("btn-invert"),
    btnFlipSpeed: $("btn-flip-speed"),
    btnValLock: $("btn-val-lock"),
    btnSpeedLock: $("btn-speed-lock"),
    btnResetCurve: $("btn-reset-curve"),
    curveGraphSlot: $("curve-graph-slot"),
    curveGraphBox: $("curve-graph-box"),
    curveSvg: $("curve-svg"),
    svgGrid: $("svg-grid"),
    svgGhost: $("svg-ghost"),
    svgArea: $("svg-area"),
    svgCurve: $("svg-curve"),
    svgPlayheadLine: $("svg-playhead-line"),
    svgPlayheadKnob: $("svg-playhead-knob"),
    svgCustomLayer: $("svg-custom-layer"),
    svgHandles: $("svg-handles"),
    handleLine1: $("handle-line-1"),
    handleLine2: $("handle-line-2"),
    cp1: $("cp-1"),
    cp2: $("cp-2"),
    handleHud: $("handle-hud"),
    playheadReadout: $("playhead-readout"),
    btnPlayMotion: $("btn-play-motion"),
    motionFill: $("motion-fill"),
    motionBall: $("motion-ball"),
    inputOutInf: $("input-out-inf"),
    inputInInf: $("input-in-inf"),
    readoutOutY: $("readout-out-y"),
    readoutInY: $("readout-in-y"),
    btnQuickSave: $("btn-quick-save"),
    statusLine: $("status-line"),
    dirBtns: Array.from(document.querySelectorAll(".dir-btn")),
    btnApply: $("btn-apply"),
    btnClearExpr: $("btn-clear-expr"),
    inputSearchPresets: $("input-search-presets"),
    inputWideSearch: $("input-wide-search"),
    btnImportPresets: $("btn-import-presets"),
    btnExportPresets: $("btn-export-presets"),
    inputImportPresets: $("input-import-presets"),
    btnPresetZoomOut: $("btn-preset-zoom-out"),
    btnPresetZoomIn: $("btn-preset-zoom-in"),
    btnWideZoomOut: $("btn-wide-zoom-out"),
    btnWideZoomIn: $("btn-wide-zoom-in"),
    selectPresetCategory: $("select-preset-category"),
    selectWideCategory: $("select-wide-category"),
    presetContextMenu: $("preset-context-menu"),
    ctxPresetDot: $("ctx-preset-dot"),
    ctxPresetName: $("ctx-preset-name"),
    ctxRenameRow: $("ctx-rename-row"),
    ctxRenameInput: $("ctx-rename-input"),
    ctxRenameSave: $("ctx-rename-save"),
    ctxFavLabel: $("ctx-fav-label"),
    ctxCategoryPanel: $("ctx-category-panel"),
    ctxCategoryList: $("ctx-category-list"),
    ctxCategoryInput: $("ctx-category-input"),
    ctxCategorySave: $("ctx-category-save"),
    ctxColorPicker: $("ctx-color-picker"),
    ctxBtnRemove: $("ctx-btn-remove"),
    presetHoverPreview: $("preset-hover-preview"),
    previewDot: $("preview-dot"),
    previewName: $("preview-name"),
    previewCategory: $("preview-category"),
    previewTag: $("preview-tag"),
    previewMeta: $("preview-meta"),
    previewPath: $("preview-path"),
    previewArea: $("preview-area"),
    previewHandles: $("preview-handles"),
    previewGradTop: $("preview-grad-top"),
    previewGradBot: $("preview-grad-bot"),
    previewPlayDot: $("preview-play-dot"),
    previewMotionDot: $("preview-motion-dot"),
    btnAddPresetOpen: $("btn-add-preset-open"),
    addPresetForm: $("add-preset-form"),
    inputNewPresetName: $("input-new-preset-name"),
    btnSavePresetConfirm: $("btn-save-preset-confirm"),
    btnSavePresetCancel: $("btn-save-preset-cancel"),
    presetTabBtns: Array.from(document.querySelectorAll(".ptab-btn")),
    presetGrid: $("preset-grid"),
    widePresetGrid: $("wide-preset-grid"),
    wideSplit: document.querySelector(".gf-wide-split"),
    wideResizer: $("wide-resizer"),
    widePresetsDock: $("wide-presets-dock"),
    presetHoverTrigger: $("preset-hover-trigger"),
    btnApplyPreset: $("btn-apply-preset"),
    cfgAutoApply: $("cfg-auto-apply"),
    cfgAutoApplyPreset: $("cfg-auto-apply-preset"),
    cfgLayerAllKeys: $("cfg-layer-all-keys"),
    cfgLayerScopesWrap: $("cfg-layer-scopes-wrap"),
    cfgLayerScopes: $("cfg-layer-scopes"),
    cfgPlayheadSync: $("cfg-playhead-sync"),
    cfgExistingExpr: $("cfg-existing-expr"),
    cfgOvershoot: $("cfg-overshoot"),
    cfgTheme: $("cfg-theme"),
    cfgPresetDock: $("cfg-preset-dock"),
    cfgSidebarMode: $("cfg-sidebar-mode"),
    cfgLowResource: $("cfg-low-resource"),
    cfgBlurWrap: $("cfg-blur-wrap"),
    cfgBlurSlider: $("cfg-blur-slider"),
    cfgBlurVal: $("cfg-blur-val"),
    cfgAccentColor: $("cfg-accent-color"),
    cfgAccentHex: $("cfg-accent-hex"),
    cfgCardColor: $("cfg-card-color"),
    cfgCardHex: $("cfg-card-hex"),
    cfgGraphColor: $("cfg-graph-color"),
    cfgGraphHex: $("cfg-graph-hex"),
    btnCfgColorsReset: $("btn-cfg-colors-reset"),
    cfgDiagConn: $("cfg-diag-conn"),
    btnResetSettings: $("btn-reset-settings"),
    paramKindBtns: Array.from(document.querySelectorAll(".pkind-btn")),
    paramDirBtns: Array.from(document.querySelectorAll(".pdir-btn")),
    paramOutBtns: Array.from(document.querySelectorAll(".pout-btn")),
    paramBadgeDot: $("param-badge-dot"),
    paramHudBadge: $("param-hud-badge"),
    btnParamCopy: $("btn-param-copy"),
    btnParamRead: $("btn-param-read"),
    btnParamPopover: $("btn-param-popover"),
    paramSetPopover: $("param-set-popover"),
    btnParamCopySet: $("btn-param-copy-set"),
    btnParamCopyExpr: $("btn-param-copy-expr"),
    inputParamSet: $("input-param-set"),
    btnParamImportSet: $("btn-param-import-set"),
    paramStatusLine: $("param-status-line"),
    btnParamSave: $("btn-param-save"),
    paramSaveForm: $("param-save-form"),
    inputParamSaveName: $("input-param-save-name"),
    btnParamSaveConfirm: $("btn-param-save-confirm"),
    btnParamSaveCancel: $("btn-param-save-cancel"),
    btnParamReset: $("btn-param-reset"),
    paramGraphSlot: $("param-graph-slot"),
    paramGraphBox: $("param-graph-box"),
    paramSvg: $("param-svg"),
    paramSvgGrid: $("param-svg-grid"),
    paramSvgArea: $("param-svg-area"),
    paramSvgCurve: $("param-svg-curve"),
    paramSvgHandles: $("param-svg-handles"),
    paramHandleHud: $("param-handle-hud"),
    btnParamPlay: $("btn-param-play"),
    iconParamPlay: $("icon-param-play"),
    paramMotionFill: $("param-motion-fill"),
    paramMotionBall: $("param-motion-ball"),
    paramMotionTarget: $("param-motion-target"),
    paramElasticControls: $("param-elastic-controls"),
    paramBounceControls: $("param-bounce-controls"),
    paramWaveControls: $("param-wave-controls"),
    paramRippleControls: $("param-ripple-controls"),
    paramStepsControls: $("param-steps-controls"),
    paramElAmpInput: $("param-el-amp-input"),
    paramElFreqInput: $("param-el-freq-input"),
    paramElDecayInput: $("param-el-decay-input"),
    paramElRampInput: $("param-el-ramp-input"),
    paramBnCountInput: $("param-bn-count-input"),
    paramBnGravInput: $("param-bn-grav-input"),
    paramBnSquashInput: $("param-bn-squash-input"),
    paramWvAmpInput: $("param-wv-amp-input"),
    paramWvFreqInput: $("param-wv-freq-input"),
    paramWvDampInput: $("param-wv-damp-input"),
    paramRpAmpInput: $("param-rp-amp-input"),
    paramRpFreqInput: $("param-rp-freq-input"),
    paramRpDampInput: $("param-rp-damp-input"),
    paramStCountInput: $("param-st-count-input"),
    paramStBiasInput: $("param-st-bias-input"),
    paramStSmoothInput: $("param-st-smooth-input"),
    btnParamApply: $("btn-param-apply"),
    btnParamClear: $("btn-param-clear"),
  };

  // ── Coordinate Helpers ──
  function yBounds(snap) {
    if ((appState.draggingHandle || appState.dragCustom) && appState.dragBounds) {
      return appState.dragBounds;
    }
    if (snap.view_mode === "spd") {
      return { minY: Math.min(0, snap.sampled.min_y), maxY: 1.0 };
    }
    if (snap.engine === "custom" && snap.custom && snap.custom.focused_segment === null) {
      let minY = Math.min(0, snap.sampled.min_y);
      let maxY = Math.max(1, snap.sampled.max_y);
      const nodes = snap.custom.nodes || [];
      const segs = snap.custom.segments || [];
      for (const n of nodes) {
        minY = Math.min(minY, n.y);
        maxY = Math.max(maxY, n.y);
      }
      for (let i = 0; i < segs.length && i + 1 < nodes.length; i++) {
        const y0 = nodes[i].y;
        const dy = nodes[i + 1].y - y0;
        const sb = segs[i].bezier;
        minY = Math.min(minY, y0 + dy * sb.p1y, y0 + dy * sb.p2y);
        maxY = Math.max(maxY, y0 + dy * sb.p1y, y0 + dy * sb.p2y);
      }
      const pad = (maxY - minY) > 1.05 ? 0.08 : 0.0;
      return { minY: minY - pad, maxY: maxY + pad };
    }
    const b = snap.bezier;
    const minY = Math.min(0, snap.sampled.min_y, b.p1y, b.p2y);
    const maxY = Math.max(1, snap.sampled.max_y, b.p1y, b.p2y);
    const pad = (maxY - minY) > 1.05 ? 0.08 : 0.0;
    return { minY: minY - pad, maxY: maxY + pad };
  }

  function toSvgX(nx) {
    return VB.padL + nx * PLOT_W;
  }

  function toSvgY(ny, bounds) {
    const span = Math.max(0.1, bounds.maxY - bounds.minY);
    const norm = (ny - bounds.minY) / span;
    return VB.padT + (1 - norm) * PLOT_H;
  }

  function fromSvgPoint(evt) {
    const rect = el.curveSvg.getBoundingClientRect();
    const sx = ((evt.clientX - rect.left) / rect.width) * VB.w;
    const sy = ((evt.clientY - rect.top) / rect.height) * VB.h;
    const snap = appState.snapshot;
    const bounds = yBounds(snap);
    const span = Math.max(0.1, bounds.maxY - bounds.minY);
    const nx = Math.max(0, Math.min(1, (sx - VB.padL) / PLOT_W));
    const normY = 1 - (sy - VB.padT) / PLOT_H;
    const ny = bounds.minY + normY * span;
    return { nx, ny };
  }

  function buildPathD(points, bounds, closeBottom = false) {
    if (!points || points.length === 0) return "";
    const cmds = points.map((pt, idx) => {
      const x = toSvgX(pt.x).toFixed(2);
      const y = toSvgY(pt.y, bounds).toFixed(2);
      return `${idx === 0 ? "M" : "L"}${x} ${y}`;
    });
    if (closeBottom) {
      const baseY = toSvgY(0, bounds).toFixed(2);
      const x1 = toSvgX(points[points.length - 1].x).toFixed(2);
      const x0 = toSvgX(points[0].x).toFixed(2);
      cmds.push(`L${x1} ${baseY}`, `L${x0} ${baseY}`, "Z");
    }
    return cmds.join(" ");
  }

  // Client-side fast cubic bezier mirror only for smooth 60fps preview strip playback & thumbnails
  function evalBezierClient(b, x) {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let lo = 0;
    let hi = 1;
    let t = x;
    for (let i = 0; i < 14; i++) {
      const u = 1 - t;
      const sx = 3 * u * u * t * b.p1x + 3 * u * t * t * b.p2x + t * t * t;
      if (Math.abs(sx - x) < 1e-4) break;
      if (sx < x) lo = t;
      else hi = t;
      t = 0.5 * (lo + hi);
    }
    const u = 1 - t;
    return 3 * u * u * t * b.p1y + 3 * u * t * t * b.p2y + t * t * t;
  }

  function sampleBezierClient(b, mode, samples = 56) {
    if (mode === "val") {
      const points = [];
      let minY = 0;
      let maxY = 1;
      for (let i = 0; i <= samples; i++) {
        const x = i / samples;
        const y = evalBezierClient(b, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
        points.push({ x, y });
      }
      return { points, min_y: minY, max_y: maxY, peak_speed: 1.0 };
    }
    const count = Math.max(128, samples);
    const raw = [];
    let peak = 0.01;
    let minS = 0;
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      const u = 1 - t;
      const x = Math.max(0, Math.min(1, 3 * u * u * t * b.p1x + 3 * u * t * t * b.p2x + t * t * t));
      const dx = 3 * u * u * b.p1x + 6 * u * t * (b.p2x - b.p1x) + 3 * t * t * (1 - b.p2x);
      const dy = 3 * u * u * b.p1y + 6 * u * t * (b.p2y - b.p1y) + 3 * t * t * (1 - b.p2y);
      const denom = dx >= 0 ? Math.max(1e-3, dx) : Math.min(-1e-3, dx);
      const s = Math.max(-60, Math.min(60, dy / denom));
      peak = Math.max(peak, Math.abs(s));
      minS = Math.min(minS, s);
      raw.push({ x, s });
    }
    return {
      points: raw.map((r) => ({ x: r.x, y: r.s / peak })),
      min_y: Math.min(0, minS / peak),
      max_y: 1.0,
      peak_speed: peak,
    };
  }

  function evalCustomClient(custom, x) {
    if (!custom || !custom.nodes || custom.nodes.length < 2) return x;
    const nodes = custom.nodes;
    const segs = custom.segments || [];
    if (x <= nodes[0].x) return nodes[0].y;
    const last = nodes[nodes.length - 1];
    if (x >= last.x) return last.y;
    for (let i = 0; i < segs.length && i + 1 < nodes.length; i++) {
      const n0 = nodes[i];
      const n1 = nodes[i + 1];
      if (x <= n1.x + 1e-6) {
        const dx = Math.max(1e-5, n1.x - n0.x);
        const lx = Math.max(0, Math.min(1, (x - n0.x) / dx));
        const ly = evalBezierClient(segs[i].bezier, lx);
        return n0.y + (n1.y - n0.y) * ly;
      }
    }
    return last.y;
  }

  function prefersReducedMotion() {
    return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  // ── Renderers ──
  function isInvertedSpeed(b) {
    if (!b) return false;
    return b.p1y + (1.0 - b.p2y) > 1.0;
  }

  function applyEqualTopLock(b) {
    const outDx = Math.max(0.01, b.p1x);
    const inDx = Math.max(0.01, 1.0 - b.p2x);
    const maxDx = Math.max(outDx, inDx);
    b.p1y = Number((outDx / maxDx).toFixed(4));
    b.p2y = Number((1.0 - inDx / maxDx).toFixed(4));
  }

  function renderGrid(bounds) {
    const parts = [];
    for (let i = 0; i <= 4; i++) {
      const fx = VB.padL + (i / 4) * PLOT_W;
      const fy = VB.padT + (i / 4) * PLOT_H;
      const stroke = i === 0 || i === 4 ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.06)";
      parts.push(`<line x1="${fx.toFixed(1)}" y1="${VB.padT}" x2="${fx.toFixed(1)}" y2="${VB.padT + PLOT_H}" stroke="${stroke}" stroke-width="1" />`);
      parts.push(`<line x1="${VB.padL}" y1="${fy.toFixed(1)}" x2="${VB.padL + PLOT_W}" y2="${fy.toFixed(1)}" stroke="${stroke}" stroke-width="1" />`);
    }

    const y0 = toSvgY(0, bounds);
    const y1 = toSvgY(1, bounds);
    parts.push(`<line x1="${VB.padL}" y1="${y1.toFixed(1)}" x2="${VB.padL + PLOT_W}" y2="${y1.toFixed(1)}" stroke="rgba(255,255,255,0.34)" stroke-width="1.1" />`);
    parts.push(`<line x1="${VB.padL}" y1="${y0.toFixed(1)}" x2="${VB.padL + PLOT_W}" y2="${y0.toFixed(1)}" stroke="rgba(255,255,255,0.34)" stroke-width="1.1" />`);
    parts.push(`<line x1="${VB.padL}" y1="${y0.toFixed(1)}" x2="${VB.padL + PLOT_W}" y2="${y1.toFixed(1)}" stroke="rgba(255,255,255,0.12)" stroke-dasharray="3 3" stroke-width="1" />`);
    parts.push(`<text x="16" y="${(y1 + 3).toFixed(1)}" fill="#CBD5E1" font-size="8" font-weight="600" font-family="Liberation Mono, monospace" text-anchor="end">1</text>`);
    parts.push(`<text x="16" y="${(y0 + 3).toFixed(1)}" fill="#CBD5E1" font-size="8" font-weight="600" font-family="Liberation Mono, monospace" text-anchor="end">0</text>`);
    el.svgGrid.innerHTML = parts.join("");
  }

  function renderEngineHeader(snap) {
    const isCustom = snap.engine === "custom";
    const nodes = (snap.custom && snap.custom.nodes) || [];
    const segs = (snap.custom && snap.custom.segments) || [];
    const focused = isCustom && snap.custom ? snap.custom.focused_segment : null;

    if (el.engineDot) {
      el.engineDot.style.backgroundColor = getGraphColor();
    }
    if (el.engineLabel) {
      el.engineLabel.textContent = isCustom
        ? focused !== null
          ? `Custom · K${focused + 1}-${focused + 2}`
          : `Custom (${nodes.length}K)`
        : "Bezier";
    }
    if (el.btnEngineBezier && el.btnEngineCustom) {
      el.btnEngineBezier.className = !isCustom
        ? "gf-btn-active flex-1 cursor-pointer rounded-[2px] py-[3px] text-[9px] transition"
        : "flex-1 cursor-pointer rounded-[2px] py-[3px] text-[9px] font-semibold text-[#94A3B8] hover:text-white transition";
      el.btnEngineCustom.className = isCustom
        ? "gf-btn-active ml-[2px] flex-1 cursor-pointer rounded-[2px] py-[3px] text-[9px] transition"
        : "ml-[2px] flex-1 cursor-pointer rounded-[2px] py-[3px] text-[9px] font-semibold text-[#94A3B8] hover:text-white transition";
    }

    if (el.customFocusBar && el.customSegList) {
      el.customFocusBar.classList.toggle("hidden", !isCustom);
      el.customFocusBar.classList.toggle("flex", isCustom);
      if (isCustom) {
        const pills = [];
        pills.push(
          `<button data-focus-seg="-1" class="gf-seg-pill ${focused === null ? "is-active" : ""}" title="Show entire multi-keyframe curve">All</button>`
        );
        for (let i = 0; i < segs.length; i++) {
          pills.push(
            `<button data-focus-seg="${i}" class="gf-seg-pill ${focused === i ? "is-active" : ""}" title="Focus Keyframes ${i + 1} & ${i + 2}">${i + 1}</button>`
          );
        }
        el.customSegList.innerHTML = pills.join("");
        if (el.btnCustomDel) {
          const canDel = nodes.length > 2;
          el.btnCustomDel.style.opacity = canDel ? "1" : "0.35";
          el.btnCustomDel.disabled = !canDel;
        }
      }
    }
  }

  function renderCustomLayer(snap, bounds, isVal) {
    if (!el.svgCustomLayer) return;
    const custom = snap.custom;
    if (!custom || !custom.nodes || custom.nodes.length < 2) {
      el.svgCustomLayer.innerHTML = "";
      return;
    }
    const nodes = custom.nodes;
    const segs = custom.segments || [];
    const pts = snap.sampled.points || [];
    const parts = [];

    for (let i = 0; i < segs.length && i + 1 < nodes.length; i++) {
      const n0 = nodes[i];
      const n1 = nodes[i + 1];
      const dx = n1.x - n0.x;
      const dy = n1.y - n0.y;
      const sb = segs[i].bezier;

      let sStart = 0;
      let sEnd = 0;
      if (!isVal && pts.length > 1) {
        let bestD0 = 9;
        let bestD1 = 9;
        for (const p of pts) {
          const d0 = Math.abs(p.x - n0.x);
          if (d0 < bestD0) {
            bestD0 = d0;
            sStart = p.y;
          }
          const d1 = Math.abs(p.x - n1.x);
          if (d1 < bestD1) {
            bestD1 = d1;
            sEnd = p.y;
          }
        }
      }

      const x0 = toSvgX(n0.x);
      const y0 = toSvgY(isVal ? n0.y : sStart, bounds);
      const x1 = toSvgX(n1.x);
      const y1 = toSvgY(isVal ? n1.y : sEnd, bounds);
      const hx1 = toSvgX(n0.x + dx * (isVal ? sb.p1x : sb.p1x * 0.5));
      const hy1 = toSvgY(isVal ? n0.y + dy * sb.p1y : sStart, bounds);
      const hx2 = toSvgX(n0.x + dx * (isVal ? sb.p2x : 0.5 + sb.p2x * 0.5));
      const hy2 = toSvgY(isVal ? n0.y + dy * sb.p2y : sEnd, bounds);

      const stemOp = isVal ? "0.45" : "0.9";
      const stemW = isVal ? "1" : "1.6";
      parts.push(`<line x1="${x0.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${hx1.toFixed(1)}" y2="${hy1.toFixed(1)}" stroke="#FFFFFF" stroke-opacity="${stemOp}" stroke-width="${stemW}"/>`);
      parts.push(`<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${hx2.toFixed(1)}" y2="${hy2.toFixed(1)}" stroke="#FFFFFF" stroke-opacity="${stemOp}" stroke-width="${stemW}"/>`);
      parts.push(`<circle data-cseg="${i}" data-ch="p1" cx="${hx1.toFixed(1)}" cy="${hy1.toFixed(1)}" r="4.2" fill="#FFFFFF" stroke="#0F172A" stroke-width="1.2" class="cursor-grab active:cursor-grabbing"/>`);
      parts.push(`<circle data-cseg="${i}" data-ch="p2" cx="${hx2.toFixed(1)}" cy="${hy2.toFixed(1)}" r="4.2" fill="#FFFFFF" stroke="#0F172A" stroke-width="1.2" class="cursor-grab active:cursor-grabbing"/>`);
    }

    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const nx = toSvgX(n.x);
      let nyVal = n.y;
      if (!isVal && pts.length > 0) {
        let bestD = 9;
        for (const p of pts) {
          const d = Math.abs(p.x - n.x);
          if (d < bestD) {
            bestD = d;
            nyVal = p.y;
          }
        }
      }
      const ny = toSvgY(nyVal, bounds);
      const isSelected = i > 0 && i < nodes.length - 1 && i === appState.selectedCustomNode;
      const stroke = isSelected ? "#38BDF8" : "#FFFFFF";
      const fill = isSelected ? getGraphColor() : "#0F172A";
      parts.push(`<rect data-cnode="${i}" x="${(nx - 3.5).toFixed(1)}" y="${(ny - 3.5).toFixed(1)}" width="7" height="7" rx="1.2" fill="${fill}" stroke="${stroke}" stroke-width="1.3" class="cursor-move"/>`);
    }

    el.svgCustomLayer.innerHTML = parts.join("");
  }

  function renderCurvePage(snap) {
    renderEngineHeader(snap);
    syncSvgViewBoxes();
    const isVal = snap.view_mode === "val";
    const isCustomAll = snap.engine === "custom" && snap.custom && snap.custom.focused_segment === null;

    el.btnModeVal.className = isVal
      ? "gf-btn-active flex-1 cursor-pointer rounded-[3px] text-[9.5px] transition"
      : "flex-1 cursor-pointer rounded-[3px] text-[9.5px] text-[#94A3B8] hover:text-white transition";
    el.btnModeSpd.className = !isVal
      ? "gf-btn-active flex-1 cursor-pointer rounded-[3px] text-[9.5px] transition"
      : "flex-1 cursor-pointer rounded-[3px] text-[9.5px] text-[#94A3B8] hover:text-white transition";

    const bounds = yBounds(snap);
    renderGrid(bounds);

    // Ghost curve (previous Bezier) in single-segment Value mode
    if (isVal && !isCustomAll && snap.previous_bezier) {
      const ghostPts = [];
      for (let i = 0; i <= 40; i++) {
        const x = i / 40;
        ghostPts.push({ x, y: evalBezierClient(snap.previous_bezier, x) });
      }
      el.svgGhost.setAttribute("d", buildPathD(ghostPts, bounds, false));
      el.svgGhost.style.display = "";
    } else {
      el.svgGhost.style.display = "none";
    }

    el.svgArea.setAttribute("d", buildPathD(snap.sampled.points, bounds, true));
    el.svgArea.setAttribute("fill", "url(#grad-val)");

    const graphCol = getGraphColor();
    el.svgCurve.setAttribute("d", buildPathD(snap.sampled.points, bounds, false));
    el.svgCurve.setAttribute("stroke", graphCol);

    // Playhead (CTI) indicator synced to selected keyframe span
    updatePlayheadGraphics();

    if (el.btnValLock) {
      if (!isVal) {
        el.btnValLock.classList.add("hidden");
        el.btnValLock.classList.remove("flex");
      } else {
        el.btnValLock.classList.remove("hidden");
        el.btnValLock.classList.add("flex");
        const locked = appState.valBoundsLock;
        el.btnValLock.title = locked
          ? "Locked within y = 0..1 (No overshoot) · Click to unlock"
          : "Free Y overshoot · Click to lock within y = 0..1";
        el.btnValLock.innerHTML = locked
          ? `<svg viewBox="0 0 12 12" class="mr-1 h-[9px] w-[9px]" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="5.5" width="7" height="5" rx="1"/><path d="M4 5.5 V3.8 A2 2 0 0 1 8 3.8 V5.5"/></svg><span>0..1</span>`
          : `<svg viewBox="0 0 12 12" class="mr-1 h-[9px] w-[9px]" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="5.5" width="7" height="5" rx="1"/><path d="M4 5.5 V3.8 A2 2 0 0 1 7.8 2.8"/></svg><span>Free</span>`;
        el.btnValLock.className = locked
          ? "gf-glass-chip mr-1 flex h-[18px] cursor-pointer items-center justify-center !border-[#38BDF8]/70 !bg-[#38BDF8]/20 px-1.5 text-[8.5px] font-semibold text-[#38BDF8] hover:text-white"
          : "gf-glass-chip mr-1 flex h-[18px] cursor-pointer items-center justify-center px-1.5 text-[8.5px] text-[#CBD5E1] hover:text-white";
      }
    }
    if (el.btnSpeedLock) {
      if (isVal) {
        el.btnSpeedLock.classList.add("hidden");
        el.btnSpeedLock.classList.remove("flex");
      } else {
        el.btnSpeedLock.classList.remove("hidden");
        el.btnSpeedLock.classList.add("flex");
        const locked = appState.speedBaselineLock;
        const invSpd = isInvertedSpeed(snap.bezier);
        const lockLabel = invSpd ? "1" : "0";
        el.btnSpeedLock.title = locked
          ? invSpd
            ? "Locked Out/In to top peak baseline (y = 1) · Click to unlock"
            : "Locked Out/In to bottom baseline (y = 0) · Click to unlock"
          : "Free vertical velocity · Click to lock Out/In baseline";
        el.btnSpeedLock.innerHTML = locked
          ? `<svg viewBox="0 0 12 12" class="mr-1 h-[9px] w-[9px]" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="5.5" width="7" height="5" rx="1"/><path d="M4 5.5 V3.8 A2 2 0 0 1 8 3.8 V5.5"/></svg><span>${lockLabel}</span>`
          : `<svg viewBox="0 0 12 12" class="mr-1 h-[9px] w-[9px]" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="5.5" width="7" height="5" rx="1"/><path d="M4 5.5 V3.8 A2 2 0 0 1 7.8 2.8"/></svg><span>Free</span>`;
        el.btnSpeedLock.className = locked
          ? "gf-glass-chip mr-1 flex h-[18px] cursor-pointer items-center justify-center !border-[#38BDF8]/70 !bg-[#38BDF8]/20 px-1.5 text-[8.5px] font-semibold text-[#38BDF8] hover:text-white"
          : "gf-glass-chip mr-1 flex h-[18px] cursor-pointer items-center justify-center px-1.5 text-[8.5px] text-[#CBD5E1] hover:text-white";
      }
    }

    if (isCustomAll) {
      el.svgHandles.style.display = "none";
      if (el.svgCustomLayer) el.svgCustomLayer.style.display = "";
      renderCustomLayer(snap, bounds, isVal);
    } else {
      if (el.svgCustomLayer) {
        el.svgCustomLayer.style.display = "none";
        el.svgCustomLayer.innerHTML = "";
      }
      // Handles (visible & editable in BOTH Value and Speed Graph modes)
      el.svgHandles.style.display = "";
      const b = snap.bezier;
      const pts = snap.sampled.points;
      const s0 = !isVal && pts.length > 0 ? pts[0].y : 0;
      const s1 = !isVal && pts.length > 0 ? pts[pts.length - 1].y : 1;

      const x0 = toSvgX(0);
      const y0 = toSvgY(isVal ? 0 : s0, bounds);
      const x3 = toSvgX(1);
      const y3 = toSvgY(isVal ? 1 : s1, bounds);
      const hx1 = toSvgX(isVal ? b.p1x : b.p1x * 0.5);
      const hy1 = toSvgY(isVal ? b.p1y : s0, bounds);
      const hx2 = toSvgX(isVal ? b.p2x : 0.5 + b.p2x * 0.5);
      const hy2 = toSvgY(isVal ? b.p2y : s1, bounds);

      const stemOp = isVal ? "0.55" : "0.9";
      const stemW = isVal ? "1" : "1.6";
      el.handleLine1.setAttribute("stroke-opacity", stemOp);
      el.handleLine1.setAttribute("stroke-width", stemW);
      el.handleLine2.setAttribute("stroke-opacity", stemOp);
      el.handleLine2.setAttribute("stroke-width", stemW);

      el.handleLine1.setAttribute("x1", x0);
      el.handleLine1.setAttribute("y1", y0);
      el.handleLine1.setAttribute("x2", hx1);
      el.handleLine1.setAttribute("y2", hy1);

      el.handleLine2.setAttribute("x1", x3);
      el.handleLine2.setAttribute("y1", y3);
      el.handleLine2.setAttribute("x2", hx2);
      el.handleLine2.setAttribute("y2", hy2);

      $("anchor-0").setAttribute("x", x0 - 3);
      $("anchor-0").setAttribute("y", y0 - 3);
      $("anchor-1").setAttribute("x", x3 - 3);
      $("anchor-1").setAttribute("y", y3 - 3);

      el.cp1.setAttribute("cx", hx1);
      el.cp1.setAttribute("cy", hy1);
      el.cp2.setAttribute("cx", hx2);
      el.cp2.setAttribute("cy", hy2);
    }

    // Influence Cards & Readouts
    const outPct = Math.round(snap.influence.out_influence_pct);
    const inPct = Math.round(snap.influence.in_influence_pct);
    if (document.activeElement !== el.inputOutInf) el.inputOutInf.value = outPct;
    if (document.activeElement !== el.inputInInf) el.inputInInf.value = inPct;
    el.readoutOutY.textContent = `y ${snap.influence.out_y.toFixed(2)}`;
    el.readoutInY.textContent = `y ${snap.influence.in_y.toFixed(2)}`;
    const focusedSeg = snap.engine === "custom" && snap.custom ? snap.custom.focused_segment : null;
    if (isCustomAll) {
      el.handleHud.textContent = isVal
        ? `${snap.custom.nodes.length} Keys`
        : `Peak ${snap.sampled.peak_speed.toFixed(2)}x`;
    } else if (focusedSeg !== null) {
      el.handleHud.textContent = isVal
        ? `K${focusedSeg + 1}-${focusedSeg + 2} · ${outPct}% · ${inPct}%`
        : `K${focusedSeg + 1}-${focusedSeg + 2} · ${snap.sampled.peak_speed.toFixed(2)}x`;
    } else {
      el.handleHud.textContent = isVal
        ? `${outPct}% · ${inPct}%`
        : `Peak ${snap.sampled.peak_speed.toFixed(2)}x`;
    }

    if (document.activeElement !== el.inputCss) {
      el.inputCss.value = snap.css_string;
    }

    if (!appState.lastToast) {
      el.statusLine.textContent = snap.css_string;
    }

    // Direction symbol pills
    for (const btn of el.dirBtns) {
      const active = btn.dataset.dir === snap.direction;
      const isMiddle = btn.dataset.dir === "both";
      btn.className = active
        ? `dir-btn gf-btn-active flex flex-1 cursor-pointer items-center justify-center ${isMiddle ? "border-x border-white/15" : ""} transition`
        : `dir-btn flex flex-1 cursor-pointer items-center justify-center text-[#94A3B8] hover:text-white ${isMiddle ? "border-x border-white/10" : ""} transition`;
    }

    el.btnUndo.disabled = !snap.history.can_undo;
    el.btnRedo.disabled = !snap.history.can_redo;
    renderParametricPage(snap);
    syncSegmentedIndicators();
  }

  const PARAM_VB = { w: 280, h: 206, padL: 20, padR: 14, padT: 28, padB: 20 };
  let PARAM_PW = PARAM_VB.w - PARAM_VB.padL - PARAM_VB.padR;
  let PARAM_PH = PARAM_VB.h - PARAM_VB.padT - PARAM_VB.padB;

  function syncSvgViewBoxes() {
    if (el.curveSvg) {
      const slot = el.curveGraphSlot || el.curveSvg.parentElement;
      const r = slot ? slot.getBoundingClientRect() : el.curveSvg.getBoundingClientRect();
      if (r.width >= 60 && r.height >= 60) {
        const side = Math.max(100, Math.floor(Math.min(r.width, r.height)));
        if (el.curveGraphBox) {
          el.curveGraphBox.style.width = `${side}px`;
          el.curveGraphBox.style.height = `${side}px`;
        }
        VB.w = side;
        VB.h = side;
        PLOT_W = Math.max(40, side - VB.padL - VB.padR);
        PLOT_H = Math.max(40, side - VB.padT - VB.padB);
        el.curveSvg.setAttribute("viewBox", `0 0 ${side} ${side}`);
      }
    }
    if (el.paramSvg) {
      const slotP = el.paramGraphSlot || el.paramSvg.parentElement;
      const rp = slotP ? slotP.getBoundingClientRect() : el.paramSvg.getBoundingClientRect();
      if (rp.width >= 60 && rp.height >= 60) {
        const sideP = Math.max(100, Math.floor(Math.min(rp.width, rp.height)));
        if (el.paramGraphBox) {
          el.paramGraphBox.style.width = `${sideP}px`;
          el.paramGraphBox.style.height = `${sideP}px`;
        }
        PARAM_VB.w = sideP;
        PARAM_VB.h = sideP;
        PARAM_PW = Math.max(40, sideP - PARAM_VB.padL - PARAM_VB.padR);
        PARAM_PH = Math.max(40, sideP - PARAM_VB.padT - PARAM_VB.padB);
        el.paramSvg.setAttribute("viewBox", `0 0 ${sideP} ${sideP}`);
      }
    }
  }

  function highlightLinkedParamCards() {
    const activeId = (appState.dragParam && appState.dragParam.handleId) || appState.hoverParamHandle;
    const isBoth = activeId === "both";
    const map = {
      "scrub-el-amp": activeId === "h1" || isBoth ? "is-linked-sky" : "",
      "scrub-el-freq": activeId === "h1" || isBoth ? "is-linked-sky" : "",
      "scrub-el-decay": activeId === "h2" || isBoth ? "is-linked-amber" : "",
      "scrub-el-ramp": activeId === "h3" || isBoth ? "is-linked-green" : "",
      "scrub-bn-count": activeId === "h1" || isBoth ? "is-linked-sky" : "",
      "scrub-bn-grav": activeId === "h1" || isBoth ? "is-linked-amber" : "",
      "scrub-bn-squash": activeId === "h2" || isBoth ? "is-linked-green" : "",
      "scrub-wv-amp": activeId === "h2" || isBoth ? "is-linked-amber" : "",
      "scrub-wv-freq": activeId === "h1" || isBoth ? "is-linked-sky" : "",
      "scrub-wv-damp": activeId === "h2" || isBoth ? "is-linked-amber" : "",
      "scrub-rp-amp": activeId === "h1" || isBoth ? "is-linked-sky" : "",
      "scrub-rp-freq": activeId === "h1" || isBoth ? "is-linked-sky" : "",
      "scrub-rp-damp": activeId === "h2" || isBoth ? "is-linked-amber" : "",
      "scrub-st-count": activeId === "h1" || isBoth ? "is-linked-green" : "",
      "scrub-st-bias": activeId === "h1" || isBoth ? "is-linked-amber" : "",
      "scrub-st-smooth": activeId === "h2" || isBoth ? "is-linked-sky" : "",
    };
    for (const [id, cls] of Object.entries(map)) {
      const node = $(id);
      if (!node) continue;
      node.classList.remove("is-linked-sky", "is-linked-amber", "is-linked-green");
      if (cls) node.classList.add(cls);
    }
  }

  function getParamBounds(snap) {
    if (appState.dragParam && appState.paramDragBounds) {
      return appState.paramDragBounds;
    }
    const pm = snap && snap.parametric;
    if (pm && pm.kind === "wave") {
      // Keep [0, 1] scale steady so Wave handles above 1.0 don't immediately shift the grid
      const amp = pm.wave ? pm.wave.amplitude : 1.0;
      if (amp <= 1.25) {
        return { loY: -0.05, hiY: 1.08 };
      }
      return { loY: -0.06, hiY: amp + 0.08 };
    }
    const sampled = (snap && snap.parametric_sampled) || { min_y: 0, max_y: 1 };
    const handles = (snap && snap.parametric_handles) || [];
    let minY = Math.min(0, sampled.min_y);
    let maxY = Math.max(1, sampled.max_y);
    for (const h of handles) {
      minY = Math.min(minY, h.y);
      maxY = Math.max(maxY, h.y);
    }
    const pad = maxY - minY > 1.05 ? 0.08 : 0.05;
    return { loY: minY - pad, hiY: maxY + pad };
  }

  function fromParamSvgPoint(evt) {
    if (!el.paramSvg || !appState.snapshot) return { nx: 0.5, ny: 0.5 };
    const rect = el.paramSvg.getBoundingClientRect();
    const sx = ((evt.clientX - rect.left) / Math.max(1, rect.width)) * PARAM_VB.w;
    const sy = ((evt.clientY - rect.top) / Math.max(1, rect.height)) * PARAM_VB.h;
    const b = getParamBounds(appState.snapshot);
    const spanY = Math.max(0.1, b.hiY - b.loY);
    const nx = Math.max(0, Math.min(1, (sx - PARAM_VB.padL) / PARAM_PW));
    const normY = 1 - (sy - PARAM_VB.padT) / PARAM_PH;
    const ny = b.loY + normY * spanY;
    return { nx, ny };
  }

  const PARAM_META = {
    elastic: { accent: "#38BDF8", hudBg: "rgba(37, 137, 255, 0.92)", grad: "url(#grad-elastic)" },
    bounce: { accent: "#F5B82E", hudBg: "rgba(217, 119, 6, 0.92)", grad: "url(#grad-bounce)" },
    wave: { accent: "#F43F5E", hudBg: "rgba(225, 29, 72, 0.92)", grad: "url(#grad-wave)" },
    ripple: { accent: "#C084FC", hudBg: "rgba(147, 51, 234, 0.92)", grad: "url(#grad-ripple)" },
    steps: { accent: "#5CE052", hudBg: "rgba(25, 145, 66, 0.92)", grad: "url(#grad-steps)" },
  };

  function renderParametricPage(snap) {
    if (!snap || !snap.parametric || !el.paramSvgCurve) return;
    syncSvgViewBoxes();
    const pm = snap.parametric;
    const kind = pm.kind || "elastic";
    const meta = PARAM_META[kind] || PARAM_META.elastic;
    const accent = getGraphColor();

    el.paramKindBtns.forEach((btn, idx) => {
      const active = btn.dataset.pkind === kind;
      const gapCls = idx < el.paramKindBtns.length - 1 ? "mr-[1px]" : "";
      btn.className = active
        ? `pkind-btn gf-btn-active ${gapCls} flex-auto cursor-pointer rounded-[3px] px-0.5 text-[8px] transition`
        : `pkind-btn ${gapCls} flex-auto cursor-pointer rounded-[3px] px-0.5 text-[8px] text-[#94A3B8] hover:text-white transition`;
    });

    el.paramDirBtns.forEach((btn) => {
      const active = btn.dataset.pdir === pm.direction;
      btn.className = active
        ? "pdir-btn gf-btn-active flex-1 cursor-pointer rounded-[3px] text-[8px] transition"
        : "pdir-btn flex-1 cursor-pointer rounded-[3px] text-[8px] text-[#94A3B8] hover:text-white transition";
    });
    el.paramOutBtns.forEach((btn) => {
      const active = btn.dataset.pout === pm.output_mode;
      btn.className = active
        ? "pout-btn gf-btn-active flex-1 cursor-pointer rounded-[3px] text-[9px] transition"
        : "pout-btn flex-1 cursor-pointer rounded-[3px] text-[9px] text-[#94A3B8] hover:text-white transition";
    });

    const controlGroups = {
      elastic: el.paramElasticControls,
      bounce: el.paramBounceControls,
      wave: el.paramWaveControls,
      ripple: el.paramRippleControls,
      steps: el.paramStepsControls,
    };
    for (const [k, container] of Object.entries(controlGroups)) {
      if (!container) continue;
      const show = k === kind;
      container.classList.toggle("hidden", !show);
      container.classList.toggle("flex", show);
    }

    if (document.activeElement !== el.paramElAmpInput) el.paramElAmpInput.value = pm.elastic.amplitude.toFixed(2);
    if (document.activeElement !== el.paramElFreqInput) el.paramElFreqInput.value = pm.elastic.frequency.toFixed(1);
    if (document.activeElement !== el.paramElDecayInput) el.paramElDecayInput.value = pm.elastic.decay.toFixed(1);
    if (el.paramElRampInput && document.activeElement !== el.paramElRampInput) {
      el.paramElRampInput.value = (pm.elastic.ramp ?? 0).toFixed(2);
    }

    if (document.activeElement !== el.paramBnCountInput) el.paramBnCountInput.value = String(pm.bounce.bounces);
    if (document.activeElement !== el.paramBnGravInput) el.paramBnGravInput.value = pm.bounce.gravity.toFixed(2);
    if (document.activeElement !== el.paramBnSquashInput) el.paramBnSquashInput.value = pm.bounce.squash.toFixed(2);

    if (pm.wave) {
      if (document.activeElement !== el.paramWvAmpInput) el.paramWvAmpInput.value = pm.wave.amplitude.toFixed(2);
      if (document.activeElement !== el.paramWvFreqInput) el.paramWvFreqInput.value = pm.wave.frequency.toFixed(1);
      if (document.activeElement !== el.paramWvDampInput) el.paramWvDampInput.value = pm.wave.damping.toFixed(1);
    }
    if (pm.ripple) {
      if (document.activeElement !== el.paramRpAmpInput) el.paramRpAmpInput.value = pm.ripple.amplitude.toFixed(2);
      if (document.activeElement !== el.paramRpFreqInput) el.paramRpFreqInput.value = pm.ripple.frequency.toFixed(1);
      if (document.activeElement !== el.paramRpDampInput) el.paramRpDampInput.value = pm.ripple.damping.toFixed(1);
    }
    if (pm.steps) {
      if (document.activeElement !== el.paramStCountInput) el.paramStCountInput.value = String(pm.steps.steps);
      if (document.activeElement !== el.paramStBiasInput) el.paramStBiasInput.value = pm.steps.bias.toFixed(2);
      if (document.activeElement !== el.paramStSmoothInput) el.paramStSmoothInput.value = pm.steps.smoothness.toFixed(2);
    }

    const dirLabel = pm.direction === "inout" ? "I/O" : pm.direction === "in" ? "In" : "Out";
    const hudTitles = {
      elastic: { top: `Elastic · ${dirLabel}`, bot: `Amp ${pm.elastic.amplitude.toFixed(2)} · ${pm.elastic.frequency.toFixed(1)}Hz` },
      bounce: { top: `Bounce ${pm.bounce.bounces}x · ${dirLabel}`, bot: `${pm.bounce.bounces}x · Grav ${pm.bounce.gravity.toFixed(2)}` },
      wave: pm.wave ? { top: `Wave · ${dirLabel}`, bot: `Amp ${pm.wave.amplitude.toFixed(2)} · ${pm.wave.frequency.toFixed(1)}Hz` } : { top: "Wave", bot: "" },
      ripple: pm.ripple ? { top: `Ripple · ${dirLabel}`, bot: `Amp ${pm.ripple.amplitude.toFixed(2)} · ${pm.ripple.frequency.toFixed(1)}Hz` } : { top: "Ripple", bot: "" },
      steps: pm.steps ? { top: `Steps ${pm.steps.steps} · ${dirLabel}`, bot: `${pm.steps.steps} Steps · Sm ${pm.steps.smoothness.toFixed(2)}` } : { top: "Steps", bot: "" },
    };
    const ht = hudTitles[kind] || hudTitles.elastic;
    if (el.paramBadgeDot) el.paramBadgeDot.style.backgroundColor = accent;
    if (el.paramHudBadge) {
      el.paramHudBadge.textContent = ht.top;
    }
    const paramCfgStr = formatParamSetString(pm);
    if (el.paramStatusLine) {
      el.paramStatusLine.textContent = paramCfgStr;
    }
    if (el.inputParamSet && document.activeElement !== el.inputParamSet) {
      el.inputParamSet.value = paramCfgStr;
    }
    if (el.paramHandleHud) {
      el.paramHandleHud.textContent = ht.bot;
      el.paramHandleHud.style.backgroundColor = accent;
      el.paramHandleHud.style.color = getContrastInk(accent);
    }
    if (el.btnParamApply) {
      el.btnParamApply.textContent = pm.output_mode === "bake" ? "Bake Keys" : "Apply Expr";
    }
    if (el.paramMotionFill) el.paramMotionFill.style.backgroundColor = accent;
    if (el.paramMotionBall) el.paramMotionBall.style.borderColor = accent;

    // Render Parametric SVG
    const sampled = snap.parametric_sampled || { points: [], min_y: 0, max_y: 1 };
    const b = getParamBounds(snap);
    const spanY = Math.max(0.1, b.hiY - b.loY);
    const sx = (nx) => PARAM_VB.padL + nx * PARAM_PW;
    const sy = (ny) => PARAM_VB.padT + (1 - (ny - b.loY) / spanY) * PARAM_PH;

    const gParts = [];
    for (let i = 0; i <= 4; i++) {
      const gx = PARAM_VB.padL + (i / 4) * PARAM_PW;
      const gy = PARAM_VB.padT + (i / 4) * PARAM_PH;
      const stroke = i === 0 || i === 4 ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.06)";
      gParts.push(`<line x1="${gx.toFixed(1)}" y1="${PARAM_VB.padT}" x2="${gx.toFixed(1)}" y2="${PARAM_VB.padT + PARAM_PH}" stroke="${stroke}" stroke-width="1"/>`);
      gParts.push(`<line x1="${PARAM_VB.padL}" y1="${gy.toFixed(1)}" x2="${PARAM_VB.padL + PARAM_PW}" y2="${gy.toFixed(1)}" stroke="${stroke}" stroke-width="1"/>`);
    }
    if (kind === "wave") {
      const yCeil = sy(pm.direction === "inout" ? 0.5 + 0.5 * pm.wave.amplitude : pm.wave.amplitude);
      const yFloor = sy(pm.direction === "inout" ? 0.5 - 0.5 * pm.wave.amplitude : 0);
      gParts.push(`<line x1="${PARAM_VB.padL}" y1="${yCeil.toFixed(1)}" x2="${PARAM_VB.padL + PARAM_PW}" y2="${yCeil.toFixed(1)}" stroke="rgba(255,255,255,0.30)" stroke-dasharray="3 3" stroke-width="1"/>`);
      gParts.push(`<line x1="${PARAM_VB.padL}" y1="${yFloor.toFixed(1)}" x2="${PARAM_VB.padL + PARAM_PW}" y2="${yFloor.toFixed(1)}" stroke="rgba(255,255,255,0.30)" stroke-dasharray="3 3" stroke-width="1"/>`);
      gParts.push(`<text x="${(PARAM_VB.padL + 6).toFixed(1)}" y="${(PARAM_VB.h - 4).toFixed(1)}" fill="#94A3B8" font-size="8" font-family="Liberation Mono, monospace">0</text>`);
      gParts.push(`<text x="${(PARAM_VB.padL + PARAM_PW - 6).toFixed(1)}" y="${(PARAM_VB.h - 4).toFixed(1)}" fill="#94A3B8" font-size="8" font-family="Liberation Mono, monospace" text-anchor="end">1</text>`);
    } else {
      gParts.push(`<line x1="${PARAM_VB.padL}" y1="${sy(1).toFixed(1)}" x2="${PARAM_VB.padL + PARAM_PW}" y2="${sy(1).toFixed(1)}" stroke="rgba(255,255,255,0.34)" stroke-width="1.1"/>`);
      gParts.push(`<line x1="${PARAM_VB.padL}" y1="${sy(0).toFixed(1)}" x2="${PARAM_VB.padL + PARAM_PW}" y2="${sy(0).toFixed(1)}" stroke="rgba(255,255,255,0.34)" stroke-width="1.1"/>`);
      gParts.push(`<line x1="${PARAM_VB.padL}" y1="${sy(0).toFixed(1)}" x2="${PARAM_VB.padL + PARAM_PW}" y2="${sy(1).toFixed(1)}" stroke="rgba(255,255,255,0.12)" stroke-dasharray="3 3" stroke-width="1"/>`);
      gParts.push(`<text x="14" y="${(sy(1) + 3).toFixed(1)}" fill="#CBD5E1" font-size="8" font-weight="600" font-family="Liberation Mono, monospace" text-anchor="end">1</text>`);
      gParts.push(`<text x="14" y="${(sy(0) + 3).toFixed(1)}" fill="#CBD5E1" font-size="8" font-weight="600" font-family="Liberation Mono, monospace" text-anchor="end">0</text>`);
    }
    el.paramSvgGrid.innerHTML = gParts.join("");

    const pts = sampled.points || [];
    if (pts.length > 0) {
      const cmds = pts.map((p, idx) => `${idx === 0 ? "M" : "L"}${sx(p.x).toFixed(2)} ${sy(p.y).toFixed(2)}`);
      el.paramSvgCurve.setAttribute("d", cmds.join(" "));
      el.paramSvgCurve.setAttribute("stroke", accent);
      const baseLine = sy(0).toFixed(2);
      const areaCmds = [...cmds, `L${sx(pts[pts.length - 1].x).toFixed(2)} ${baseLine}`, `L${sx(pts[0].x).toFixed(2)} ${baseLine}`, "Z"];
      el.paramSvgArea.setAttribute("d", areaCmds.join(" "));
      el.paramSvgArea.setAttribute("fill", "url(#grad-elastic)");
    }

    if (el.paramSvgHandles) {
      const handles = snap.parametric_handles || [];
      const hParts = [];
      if (kind === "wave" && handles.length >= 2) {
        const h1 = handles[0];
        const h2 = handles[1];
        const hx1 = sx(h1.x);
        const hy1 = sy(h1.y);
        const hx2 = sx(h2.x);
        const hy2 = sy(h2.y);
        const cx = sx(h1.stem_x);
        const cy = sy(h1.stem_y);
        hParts.push(`<line x1="${hx1.toFixed(1)}" y1="${PARAM_VB.padT}" x2="${hx1.toFixed(1)}" y2="${PARAM_VB.padT + PARAM_PH}" stroke="rgba(255,255,255,0.22)" stroke-dasharray="2 2" stroke-width="1"/>`);
        hParts.push(`<line x1="${cx.toFixed(1)}" y1="${cy.toFixed(1)}" x2="${hx1.toFixed(1)}" y2="${hy1.toFixed(1)}" stroke="#FFFFFF" stroke-opacity="0.45" stroke-width="1"/>`);
        hParts.push(`<line x1="${cx.toFixed(1)}" y1="${cy.toFixed(1)}" x2="${hx2.toFixed(1)}" y2="${hy2.toFixed(1)}" stroke="#FFFFFF" stroke-opacity="0.45" stroke-width="1"/>`);
        hParts.push(`<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4.5" fill="#FFFFFF" stroke="#0F172A" stroke-width="1.2"/>`);
        hParts.push(`<circle data-phandle="h1" cx="${hx1.toFixed(1)}" cy="${hy1.toFixed(1)}" r="5.2" fill="#0F172A" stroke="#FFFFFF" stroke-width="1.8" class="gf-phandle cursor-grab active:cursor-grabbing"/>`);
        hParts.push(`<circle data-phandle="h2" cx="${hx2.toFixed(1)}" cy="${hy2.toFixed(1)}" r="5.2" fill="#FFFFFF" stroke="#0F172A" stroke-width="1.4" class="gf-phandle cursor-grab active:cursor-grabbing"/>`);
      } else {
        const xStart = sx(0);
        const yStart = sy(0);
        const xEnd = sx(1);
        const yEnd = sy(1);

        for (const h of handles) {
          const hx = sx(h.x);
          const hy = sy(h.y);
          const stx = sx(h.stem_x);
          const sty = sy(h.stem_y);
          hParts.push(`<line x1="${stx.toFixed(1)}" y1="${sty.toFixed(1)}" x2="${hx.toFixed(1)}" y2="${hy.toFixed(1)}" stroke="#FFFFFF" stroke-opacity="0.55" stroke-width="1"/>`);
        }

        hParts.push(`<rect x="${(xStart - 3).toFixed(1)}" y="${(yStart - 3).toFixed(1)}" width="6" height="6" rx="1" fill="#0F172A" stroke="#FFFFFF" stroke-width="1.2"/>`);
        hParts.push(`<rect x="${(xEnd - 3).toFixed(1)}" y="${(yEnd - 3).toFixed(1)}" width="6" height="6" rx="1" fill="#0F172A" stroke="#FFFFFF" stroke-width="1.2"/>`);

        for (const h of handles) {
          const hx = sx(h.x);
          const hy = sy(h.y);
          const isDragging = appState.dragParam && (appState.dragParam.handleId === h.id || appState.dragParam.handleId === "both");
          if (isDragging) {
            hParts.push(`<circle cx="${hx.toFixed(1)}" cy="${hy.toFixed(1)}" r="8.5" fill="#FFFFFF" fill-opacity="0.20" stroke="#FFFFFF" stroke-opacity="0.7" stroke-width="1"/>`);
          }
          hParts.push(`<circle data-phandle="${h.id}" cx="${hx.toFixed(1)}" cy="${hy.toFixed(1)}" r="5" fill="#FFFFFF" stroke="#0F172A" stroke-width="1.4" class="gf-phandle cursor-grab active:cursor-grabbing"/>`);
        }
      }
      el.paramSvgHandles.innerHTML = hParts.join("");
      highlightLinkedParamCards();
    }
  }

  function presetThumbSvg(preset) {
    const pts = [];
    if (preset.parametric) {
      const vals = [];
      for (let i = 0; i <= 28; i++) {
        vals.push(evalParamPresetOut(preset.parametric, i / 28));
      }
      const minY = Math.min(0, ...vals);
      const maxY = Math.max(1, ...vals);
      const span = Math.max(0.5, maxY - minY);
      for (let i = 0; i <= 28; i++) {
        const x = i / 28;
        const sx = (4 + x * 28).toFixed(1);
        const sy = (3 + (1 - (vals[i] - minY) / span) * 18).toFixed(1);
        pts.push(`${i === 0 ? "M" : "L"}${sx} ${sy}`);
      }
    } else if (preset.custom && preset.custom.nodes && preset.custom.nodes.length >= 2) {
      const nodes = preset.custom.nodes;
      const segs = preset.custom.segments || [];
      const samples = [];
      for (let s = 0; s < nodes.length - 1; s++) {
        const n0 = nodes[s];
        const n1 = nodes[s + 1];
        const bez = (segs[s] && segs[s].bezier) || { p1x: 0.42, p1y: 0, p2x: 0.58, p2y: 1 };
        const steps = 10;
        for (let i = s === 0 ? 0 : 1; i <= steps; i++) {
          const u = i / steps;
          const x = n0.x + (n1.x - n0.x) * u;
          const y = n0.y + (n1.y - n0.y) * evalBezierClient(bez, u);
          samples.push({ x, y });
        }
      }
      const minY = Math.min(0, ...samples.map((p) => p.y));
      const maxY = Math.max(1, ...samples.map((p) => p.y));
      const span = Math.max(0.5, maxY - minY);
      samples.forEach((p, idx) => {
        const sx = (4 + p.x * 28).toFixed(1);
        const sy = (3 + (1 - (p.y - minY) / span) * 18).toFixed(1);
        pts.push(`${idx === 0 ? "M" : "L"}${sx} ${sy}`);
      });
    } else {
      const b = preset.bezier;
      const minY = Math.min(0, b.p1y, b.p2y);
      const maxY = Math.max(1, b.p1y, b.p2y);
      const span = Math.max(0.5, maxY - minY);
      for (let i = 0; i <= 20; i++) {
        const x = i / 20;
        const y = evalBezierClient(b, x);
        const sx = (4 + x * 28).toFixed(1);
        const sy = (3 + (1 - (y - minY) / span) * 18).toFixed(1);
        pts.push(`${i === 0 ? "M" : "L"}${sx} ${sy}`);
      }
    }
    return `<svg viewBox="0 0 36 24" class="preset-thumb h-[46%] w-[72%] shrink-0"><path d="${pts.join(" ")}" fill="none" stroke="${preset.accent_hex}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }

  const PARAM_PRESETS = [
    { id: "el-pop", name: "Elastic Pop", kind: "elastic", accent: "#38BDF8", direction: "out", elastic: { amplitude: 1.25, frequency: 2.6, decay: 4.5 } },
    { id: "el-soft", name: "Elastic Soft", kind: "elastic", accent: "#38BDF8", direction: "out", elastic: { amplitude: 0.70, frequency: 1.8, decay: 6.2 } },
    { id: "el-whip", name: "Elastic Whip", kind: "elastic", accent: "#38BDF8", direction: "out", elastic: { amplitude: 1.85, frequency: 3.8, decay: 4.2 } },
    { id: "el-ring", name: "Elastic Ring", kind: "elastic", accent: "#38BDF8", direction: "out", elastic: { amplitude: 1.40, frequency: 5.2, decay: 2.8 } },
    { id: "bn-ball", name: "Bounce Ball", kind: "bounce", accent: "#F5B82E", direction: "out", bounce: { bounces: 4, gravity: 2.2, squash: 0.0 } },
    { id: "bn-light", name: "Bounce Light", kind: "bounce", accent: "#F5B82E", direction: "out", bounce: { bounces: 6, gravity: 1.8, squash: 0.0 } },
    { id: "bn-heavy", name: "Bounce Heavy", kind: "bounce", accent: "#F5B82E", direction: "out", bounce: { bounces: 3, gravity: 3.4, squash: 0.0 } },
    { id: "bn-cush", name: "Bounce Cushion", kind: "bounce", accent: "#F5B82E", direction: "out", bounce: { bounces: 4, gravity: 2.4, squash: 0.28 } },
    { id: "wv-sine", name: "Wave 2x", kind: "wave", accent: "#F43F5E", direction: "out", wave: { amplitude: 1.0, frequency: 2.0, damping: 0.0 } },
    { id: "wv-fade", name: "Wave Fade", kind: "wave", accent: "#F43F5E", direction: "out", wave: { amplitude: 1.0, frequency: 3.0, damping: 2.0 } },
    { id: "rp-gentle", name: "Ripple Soft", kind: "ripple", accent: "#C084FC", direction: "out", ripple: { amplitude: 0.55, frequency: 3.0, damping: 1.5 } },
    { id: "rp-trem", name: "Ripple Tremor", kind: "ripple", accent: "#C084FC", direction: "out", ripple: { amplitude: 0.85, frequency: 6.5, damping: 2.2 } },
    { id: "st-stop", name: "Stop Motion", kind: "steps", accent: "#5CE052", direction: "out", steps: { steps: 6, bias: 0.5, smoothness: 0.0 } },
    { id: "st-tick", name: "Steps Clock", kind: "steps", accent: "#5CE052", direction: "out", steps: { steps: 5, bias: 0.5, smoothness: 0.25 } },
  ];

  function evalParamPresetOut(p, t) {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    if (p.kind === "elastic") {
      const { amplitude: amp, frequency: freq, decay } = p.elastic;
      const omega = freq * 2 * Math.PI;
      const launch = 1 - Math.exp(-(t * (8 * freq + 4))) * (1 - t);
      return launch + amp * 0.65 * Math.sin(omega * t) * Math.exp(-decay * t) * Math.pow(1 - t, 0.35);
    }
    if (p.kind === "wave") {
      const { amplitude: amp, frequency: freq, damping: damp } = p.wave;
      const omega = freq * 2 * Math.PI;
      if (p.direction === "inout") {
        return 0.5 + 0.5 * amp * Math.sin(omega * t) * Math.exp(-damp * Math.abs(t - 0.5) * 2);
      }
      const raw = 0.5 * (1 - Math.cos(omega * t));
      return amp * raw * Math.exp(-damp * t);
    }
    if (p.kind === "ripple") {
      const { amplitude: amp, frequency: freq, damping: damp } = p.ripple;
      const env = Math.exp(-damp * t) * (1 - Math.exp(-14 * t)) * Math.pow(1 - t, 0.35);
      return t + amp * 0.55 * env * Math.sin(freq * 2 * Math.PI * t);
    }
    if (p.kind === "steps") {
      const { steps: n, bias, smoothness: smooth } = p.steps;
      const powExp = Math.max(0.35, Math.min(3.0, 0.5 / bias));
      const u = Math.pow(t, powExp);
      const scaled = u * (n - 0.001);
      const k = Math.floor(scaled);
      if (k >= n - 1) return 1;
      if (smooth > 0.001) {
        const frac = scaled - k;
        const edge = 1 - smooth;
        const s = Math.max(0, Math.min(1, (frac - edge) / smooth));
        return (k + s * s * (3 - 2 * s)) / (n - 1);
      }
      return k / (n - 1);
    }
    const { bounces: n, gravity, squash } = p.bounce;
    const e = Math.max(0.15, Math.min(0.85, 1 / gravity));
    const w = [1];
    let tot = 1;
    for (let k = 1; k < n; k++) {
      const wk = 2 * Math.pow(e, k);
      w.push(wk);
      tot += wk;
    }
    let acc = 0;
    for (let k = 0; k < n; k++) {
      const t0 = acc / tot;
      acc += w[k];
      const t1 = k + 1 === n ? 1 : acc / tot;
      if (t <= t1 + 1e-6) {
        let u = Math.max(0, Math.min(1, (t - t0) / Math.max(1e-6, t1 - t0)));
        if (squash > 0 && k > 0) {
          const edge = squash * 0.45;
          u = u < edge ? 0 : u > 1 - edge ? 1 : (u - edge) / (1 - 2 * edge);
        }
        if (k === 0) return u * u;
        return 1 - Math.pow(e, 2 * k) * 4 * u * (1 - u);
      }
    }
    return 1;
  }

  function paramThumbSvg(p) {
    const pts = [];
    let minY = 0;
    let maxY = 1;
    const vals = [];
    for (let i = 0; i <= 28; i++) {
      const x = i / 28;
      const y = evalParamPresetOut(p, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      vals.push({ x, y });
    }
    const span = Math.max(0.5, maxY - minY);
    for (let i = 0; i < vals.length; i++) {
      const sx = (4 + vals[i].x * 28).toFixed(1);
      const sy = (3 + (1 - (vals[i].y - minY) / span) * 18).toFixed(1);
      pts.push(`${i === 0 ? "M" : "L"}${sx} ${sy}`);
    }
    return `<svg viewBox="0 0 36 24" class="preset-thumb h-[22px] w-[32px] shrink-0"><path d="${pts.join(" ")}" fill="none" stroke="${p.accent}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }

  function renderParamWidePresets() {
    if (!el.widePresetGrid) return;
    const q = (appState.search || "").trim().toLowerCase();
    const savedParam = (appState.snapshot?.presets || [])
      .filter((p) => p && p.parametric)
      .filter((p) => !q || p.name.toLowerCase().includes(q) || (p.tag || "").toLowerCase().includes(q) || (p.parametric.kind || "").includes(q));
    const builtinList = q
      ? PARAM_PRESETS.filter((p) => p.name.toLowerCase().includes(q) || p.kind.includes(q))
      : PARAM_PRESETS;

    const savedHtml = savedParam
      .map((p) => {
        const sel = !appState.selectedParamPresetId && p.id === appState.selectedPresetId;
        return `
          <div data-preset-id="${p.id}" title="${escapeHtml(p.name)} (${escapeHtml(p.tag || "Parametric")})&#10;Right-Click: Options" class="preset-card group relative flex h-full w-full cursor-pointer flex-col items-center justify-between rounded-[4px] px-1 pt-1.5 pb-1 transition ${sel ? "border border-[var(--gf-accent)] bg-[var(--gf-accent-soft)]" : "gf-glass-inset hover:border-white/30"
          }">
            <span class="absolute left-1 top-1 h-[4px] w-[4px] rounded-full" style="background:${p.accent_hex}"></span>
            <button data-fav-id="${p.id}" aria-label="Toggle favorite ${escapeHtml(p.name)}" class="absolute right-1 top-1 cursor-pointer ${p.is_favorite ? "text-[#F5B82E]" : "text-white/25 group-hover:text-white/65"
          }" title="Toggle Favorite">
              <svg viewBox="0 0 12 12" class="h-[8px] w-[8px]" fill="currentColor"><path d="M6 1 L7.4 4 L10.7 4.5 L8.3 6.8 L8.9 10.1 L6 8.5 L3.1 10.1 L3.7 6.8 L1.3 4.5 L4.6 4 Z"/></svg>
            </button>
            ${!p.is_builtin
            ? `<button data-del-id="${p.id}" aria-label="Delete preset ${escapeHtml(p.name)}" class="absolute right-1 bottom-2.5 hidden cursor-pointer text-[9px] leading-none text-[#EF4444] group-hover:block" title="Delete Custom Preset">×</button>`
            : ""
          }
            ${presetThumbSvg(p)}
            <div class="preset-name w-full truncate text-center text-[7.5px] leading-tight ${sel ? "font-semibold text-white" : "text-[#CBD5E1]"}">${escapeHtml(p.name)}</div>
          </div>`;
      })
      .join("");

    const builtinHtml = builtinList
      .map((p) => {
        const sel = p.id === appState.selectedParamPresetId;
        return `
          <div data-param-preset-id="${p.id}" title="${escapeHtml(p.name)}" class="preset-card relative flex h-full w-full cursor-pointer flex-col items-center justify-between rounded-[4px] px-1 pt-1.5 pb-1 transition ${sel ? "border border-[var(--gf-accent)] bg-[var(--gf-accent-soft)]" : "gf-glass-inset hover:border-white/30"
          }">
            <span class="absolute left-1 top-1 h-[4px] w-[4px] rounded-full" style="background:${p.accent}"></span>
            ${paramThumbSvg(p)}
            <div class="preset-name w-full truncate text-center text-[7.5px] leading-tight ${sel ? "font-semibold text-white" : "text-[#CBD5E1]"}">${escapeHtml(p.name)}</div>
          </div>`;
      })
      .join("");

    const html = savedHtml + builtinHtml;
    el.widePresetGrid.innerHTML = html
      ? html
      : `<div class="col-span-full flex flex-col items-center justify-center py-6 text-center"><span class="mb-1.5 text-[9.5px] text-[#94A3B8]">No presets match this filter.</span><button data-clear-filter="1" class="cursor-pointer rounded-[3px] border border-white/15 px-2 py-0.5 text-[8.5px] text-[#38BDF8] hover:border-[#38BDF8]">Reset filter</button></div>`;
  }

  function renderPresetContainers(presets, activeId, useStagger = false) {
    const activePreset = presets.find((p) => p.id === activeId);
    el.btnApplyPreset.textContent = activePreset
      ? `Apply · ${activePreset.name}`
      : "Apply Ease";

    const page = appState.page;
    if (page === "param") {
      if (el.presetGrid && el.presetGrid.innerHTML) el.presetGrid.innerHTML = "";
      renderParamWidePresets();
      return;
    }
    if (page !== "presets" && page !== "curve") {
      if (el.presetGrid && el.presetGrid.innerHTML) el.presetGrid.innerHTML = "";
      if (el.widePresetGrid && el.widePresetGrid.innerHTML) el.widePresetGrid.innerHTML = "";
      return;
    }

    const allowStagger = Boolean(useStagger && !appState.lowResourceMode && !prefersReducedMotion());
    const html = presets.length
      ? presets
        .map((p, idx) => {
          const sel = p.id === activeId;
          const animClass = allowStagger && idx < 16 ? "gf-tile-enter" : "";
          const animStyle = allowStagger && idx < 16 ? `style="animation-delay:${idx * 12}ms"` : "";
          const catTitle = p.category ? ` · [${p.category}]` : "";
          return `
            <div data-preset-id="${p.id}" draggable="true" ${animStyle} title="${escapeHtml(p.name)} (${escapeHtml(p.tag)}${escapeHtml(catTitle)})&#10;Drag: Reorder · Right-Click: Options · Ctrl+Click: Both" class="preset-card ${animClass} group relative flex h-full w-full cursor-pointer flex-col items-center justify-between rounded-[4px] px-1 pt-1.5 pb-1 transition ${sel
              ? "border border-[var(--gf-accent)] bg-[var(--gf-accent-soft)]"
              : "gf-glass-inset hover:border-white/30"
            }">
              <span class="absolute left-1 top-1 h-[4px] w-[4px] rounded-full" style="background:${p.accent_hex}"></span>
              <button data-fav-id="${p.id}" aria-label="Toggle favorite ${escapeHtml(p.name)}" class="absolute right-1 top-1 cursor-pointer ${p.is_favorite ? "text-[#F5B82E]" : "text-white/25 group-hover:text-white/65"
            }" title="Toggle Favorite">
                <svg viewBox="0 0 12 12" class="h-[8px] w-[8px]" fill="currentColor"><path d="M6 1 L7.4 4 L10.7 4.5 L8.3 6.8 L8.9 10.1 L6 8.5 L3.1 10.1 L3.7 6.8 L1.3 4.5 L4.6 4 Z"/></svg>
              </button>
              ${!p.is_builtin
              ? `<button data-del-id="${p.id}" aria-label="Delete preset ${escapeHtml(p.name)}" class="absolute right-1 bottom-2.5 hidden cursor-pointer text-[9px] leading-none text-[#EF4444] group-hover:block" title="Delete Custom Preset">×</button>`
              : ""
            }
              ${presetThumbSvg(p)}
              <div class="preset-name w-full truncate text-center text-[7.5px] leading-tight ${sel ? "font-semibold text-white" : "text-[#CBD5E1]"}">${escapeHtml(p.name)}</div>
            </div>`;
        })
        .join("")
      : `<div class="col-span-full flex flex-col items-center justify-center py-6 text-center"><span class="mb-1.5 text-[9.5px] text-[#94A3B8]">No presets match this filter.</span><button data-clear-filter="1" class="cursor-pointer rounded-[3px] border border-white/15 px-2 py-0.5 text-[8.5px] text-[#38BDF8] hover:border-[#38BDF8]">Reset filter</button></div>`;

    if (page === "presets") {
      el.presetGrid.innerHTML = html;
      if (el.widePresetGrid && el.widePresetGrid.innerHTML) el.widePresetGrid.innerHTML = "";
    } else {
      el.widePresetGrid.innerHTML = html;
      if (el.presetGrid && el.presetGrid.innerHTML) el.presetGrid.innerHTML = "";
    }
  }

  function renderSettings(settings) {
    el.cfgAutoApply.checked = Boolean(settings.auto_apply_on_release);
    if (el.cfgAutoApplyPreset) el.cfgAutoApplyPreset.checked = Boolean(settings.auto_apply_preset);
    if (el.cfgLayerAllKeys) el.cfgLayerAllKeys.checked = Boolean(settings.apply_layer_all_keys);
    if (el.cfgLayerScopesWrap) {
      const showScopes = Boolean(settings.apply_layer_all_keys);
      el.cfgLayerScopesWrap.classList.toggle("hidden", !showScopes);
      el.cfgLayerScopesWrap.classList.toggle("flex", showScopes);
    }
    if (el.cfgLayerScopes) {
      const scopes = settings.layer_fallback_scopes || {};
      el.cfgLayerScopes.querySelectorAll(".gf-scope-pill").forEach((btn) => {
        const key = btn.getAttribute("data-scope");
        const on = scopes[key] !== false;
        btn.classList.toggle("gf-btn-active", on);
        btn.classList.toggle("border-[#38BDF8]/60", on);
        btn.classList.toggle("text-white", on);
        btn.classList.toggle("border-white/15", !on);
        btn.classList.toggle("text-[#94A3B8]", !on);
      });
    }
    el.cfgPlayheadSync.checked = Boolean(settings.live_playhead_sync);
    el.cfgExistingExpr.value = settings.existing_expr;
    el.cfgOvershoot.value = settings.invalid_overshoot;
    el.cfgTheme.value = settings.backdrop_theme;
    if (el.cfgPresetDock) el.cfgPresetDock.value = settings.preset_dock_mode || "auto";
    if (el.cfgSidebarMode) el.cfgSidebarMode.value = settings.sidebar_mode || "fixed";
    const lowRes =
      typeof settings.low_resource_mode === "boolean"
        ? settings.low_resource_mode
        : Boolean(appState.lowResourceMode);
    applyLowResourceMode(lowRes);
    el.cfgBlurSlider.value = settings.glass_blur_opacity;
    el.cfgBlurVal.textContent = lowRes ? "Off" : `${settings.glass_blur_opacity}%`;

    // Live apply visual Glazzed tokens from Rust settings
    el.root.setAttribute("data-theme", settings.backdrop_theme);
    const rawDock = settings.preset_dock_mode || "auto";
    const dockMode = rawDock === "auto" ? (window.innerWidth >= 420 ? "split" : "hover") : rawDock;
    el.root.setAttribute("data-preset-dock", dockMode);
    if (dockMode !== "hover" && dockMode !== "rightclick") {
      el.root.classList.remove("is-preset-drawer-open");
    }
    if (dockMode !== "rightclick" && el.widePresetsDock) {
      el.widePresetsDock.style.left = "";
      el.widePresetsDock.style.top = "";
      el.widePresetsDock.style.transformOrigin = "";
    }
    const sbMode = settings.sidebar_mode || "fixed";
    const prevSbMode = el.root.getAttribute("data-sidebar-mode") || "fixed";
    el.root.setAttribute("data-sidebar-mode", sbMode);
    if (sbMode !== "hover") {
      el.root.classList.remove("is-sidebar-drawer-open");
    }
    if (sbMode !== prevSbMode) {
      requestAnimationFrame(() => {
        syncSvgViewBoxes();
        if (appState.snapshot) renderCurvePage(appState.snapshot);
      });
    }
    const ratio = settings.glass_blur_opacity / 100;
    const blurPx = ratio <= 0 ? 0 : Math.round(ratio * 24);
    document.documentElement.style.setProperty("--gf-blur", `${blurPx}px`);
    document.documentElement.style.setProperty("--gf-card-alpha", (0.06 + ratio * 0.48).toFixed(2));
    document.documentElement.style.setProperty("--gf-inset-alpha", (0.05 + ratio * 0.40).toFixed(2));
    document.documentElement.style.setProperty("--gf-sidebar-alpha", (0.12 + ratio * 0.50).toFixed(2));
    syncGlassSelects();
  }

  function applySnapshot(snap, opts) {
    const animate = Boolean(opts && opts.animate);
    appState.snapshot = snap;
    appState.selectedPresetId = snap.active_preset_id;
    const isCustomAll = snap.engine === "custom" && snap.custom && snap.custom.focused_segment === null;
    if (snap.custom && snap.custom.nodes) {
      const maxInt = Math.max(1, snap.custom.nodes.length - 2);
      appState.selectedCustomNode = Math.max(1, Math.min(maxInt, appState.selectedCustomNode));
    }
    renderSettings(snap.settings);
    syncCategorySelects(snap.presets || []);
    if (!appState.draggingHandle && !appState.dragCustom) {
      refreshFilteredPresets();
    }

    if (
      animate &&
      !isCustomAll &&
      !appState.lowResourceMode &&
      !prefersReducedMotion() &&
      appState.renderedBezier &&
      !appState.draggingHandle &&
      !appState.dragCustom
    ) {
      const from = { ...appState.renderedBezier };
      const to = { ...snap.bezier };
      const diff =
        Math.abs(from.p1x - to.p1x) +
        Math.abs(from.p1y - to.p1y) +
        Math.abs(from.p2x - to.p2x) +
        Math.abs(from.p2y - to.p2y);
      if (diff > 1e-3) {
        if (appState.morphAnimId) cancelAnimationFrame(appState.morphAnimId);
        const start = performance.now();
        const duration = 220;
        const step = (now) => {
          const raw = Math.min(1, (now - start) / duration);
          const k = 1 - Math.pow(1 - raw, 3);
          const cur = {
            p1x: from.p1x + (to.p1x - from.p1x) * k,
            p1y: from.p1y + (to.p1y - from.p1y) * k,
            p2x: from.p2x + (to.p2x - from.p2x) * k,
            p2y: from.p2y + (to.p2y - from.p2y) * k,
          };
          appState.renderedBezier = cur;
          const sampled = sampleBezierClient(cur, snap.view_mode, 128);
          renderCurvePage({
            ...snap,
            bezier: cur,
            sampled,
            influence: {
              out_influence_pct: cur.p1x * 100,
              in_influence_pct: (1 - cur.p2x) * 100,
              out_y: cur.p1y,
              in_y: cur.p2y,
            },
          });
          if (raw < 1) {
            appState.morphAnimId = requestAnimationFrame(step);
          } else {
            appState.morphAnimId = null;
            appState.renderedBezier = { ...snap.bezier };
            renderCurvePage(snap);
          }
        };
        appState.morphAnimId = requestAnimationFrame(step);
        return;
      }
    }

    if (appState.morphAnimId) {
      cancelAnimationFrame(appState.morphAnimId);
      appState.morphAnimId = null;
    }
    appState.renderedBezier = { ...snap.bezier };
    renderCurvePage(snap);
    if (typeof broadcastCurveToSchwi === "function") {
      broadcastCurveToSchwi(snap);
    }
  }

  function syncCategorySelects(presets) {
    const allPresets = presets || [];
    const cats = Array.from(
      new Set(allPresets.map((p) => p.category).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b));
    if (
      allPresets.length > 0 &&
      appState.presetCategory &&
      appState.presetCategory !== "__favorites__" &&
      appState.presetCategory !== "__uncategorized__" &&
      !cats.includes(appState.presetCategory)
    ) {
      appState.presetCategory = "";
    }
    const opts = [
      `<option value="" class="bg-[#101725]">All Categories</option>`,
      `<option value="__favorites__" class="bg-[#101725]">Favorites</option>`,
      ...cats.map(
        (c) => `<option value="${escapeHtml(c)}" class="bg-[#101725]">${escapeHtml(c)}</option>`
      ),
      ...(cats.length
        ? [`<option value="__uncategorized__" class="bg-[#101725]">Uncategorized</option>`]
        : []),
    ].join("");
    [el.selectPresetCategory, el.selectWideCategory].forEach((sel) => {
      if (!sel) return;
      if (sel.innerHTML !== opts) sel.innerHTML = opts;
      sel.value = appState.presetCategory;
    });
    syncGlassSelects();
  }

  async function refreshFilteredPresets() {
    try {
      const rawList = await rust.call("presets.list", "GET", "/api/presets", {
        tab: appState.presetTab,
        search: appState.search,
      });
      const list = rawList.filter((p) => {
        if (!appState.presetCategory) return true;
        if (appState.presetCategory === "__favorites__") return Boolean(p.is_favorite);
        if (appState.presetCategory === "__uncategorized__") return !p.category;
        return p.category === appState.presetCategory;
      });
      const sig = `${appState.presetTab}|${appState.presetCategory}|${appState.search}|${appState.selectedPresetId}|${list
        .map((p) => `${p.id}:${p.is_favorite ? 1 : 0}:${p.name}:${p.accent_hex}:${p.category || ""}`)
        .join(",")}`;
      if (sig === appState.lastPresetSig) return;
      appState.lastPresetSig = sig;
      const shouldStagger = appState.staggerPresets;
      appState.staggerPresets = false;
      renderPresetContainers(list, appState.selectedPresetId, shouldStagger);
    } catch (_) { }
  }

  function setStatus(msg, isError = false) {
    appState.lastToast = msg;
    el.statusLine.textContent = msg;
    el.statusLine.style.color = isError ? "#FF5B5B" : "#5CE052";
    clearTimeout(setStatus._timer);
    setStatus._timer = setTimeout(() => {
      appState.lastToast = "";
      el.statusLine.style.color = "#94A3B8";
      if (appState.snapshot) {
        el.statusLine.textContent = appState.snapshot.css_string;
      }
    }, 2600);
  }

  let syncWallpaperPlayback = null;

  function isLowResourceMode() {
    return Boolean(appState.lowResourceMode);
  }

  function applyLowResourceMode(enabled) {
    const on = Boolean(enabled);
    const changed = appState.lowResourceMode !== on;
    appState.lowResourceMode = on;
    try {
      localStorage.setItem("gf_low_resource_mode", on ? "1" : "0");
    } catch (_) {}
    if (el.root) el.root.classList.toggle("is-low-resource", on);
    if (document.body) document.body.classList.toggle("gf-low-resource", on);
    if (el.cfgLowResource) el.cfgLowResource.checked = on;
    if (el.cfgBlurWrap) el.cfgBlurWrap.classList.toggle("opacity-55", on);
    if (el.cfgBlurSlider) el.cfgBlurSlider.disabled = on;
    if (el.cfgBlurVal) {
      el.cfgBlurVal.textContent = on ? "Off" : `${el.cfgBlurSlider ? el.cfgBlurSlider.value : 65}%`;
    }
    if (typeof syncWallpaperPlayback === "function") {
      syncWallpaperPlayback();
    }
    if (changed) {
      if (window.kurvMotionLab && typeof window.kurvMotionLab.onLowResourceChange === "function") {
        window.kurvMotionLab.onLowResourceChange(on);
      }
      if (window.kurvRelPresets && typeof window.kurvRelPresets.onLowResourceChange === "function") {
        window.kurvRelPresets.onLowResourceChange(on);
      }
    }
  }

  function isSchwiConnectedLive() {
    return typeof schwiLinkState !== "undefined" && Boolean(schwiLinkState.enabled && schwiLinkState.connected);
  }

  function switchPage(pageId) {
    if (pageId === "rel" && !isSchwiConnectedLive()) {
      pageId = "curve";
    }
    appState.page = pageId;
    el.root.setAttribute("data-page", pageId);
    if (pageId === "curve" || pageId === "param") {
      appState.lastPresetSig = "";
      refreshFilteredPresets();
      requestAnimationFrame(() => {
        syncSvgViewBoxes();
        if (appState.snapshot) renderCurvePage(appState.snapshot);
      });
    } else {
      el.root.classList.remove("is-preset-drawer-open");
    }
    if (pageId === "presets") {
      appState.staggerPresets = !appState.lowResourceMode;
      appState.lastPresetSig = "";
      refreshFilteredPresets();
    } else if (pageId !== "curve" && pageId !== "param") {
      if (el.presetGrid && el.presetGrid.innerHTML) el.presetGrid.innerHTML = "";
      if (el.widePresetGrid && el.widePresetGrid.innerHTML) el.widePresetGrid.innerHTML = "";
    }
    if (window.kurvMotionLab && typeof window.kurvMotionLab.onPageChange === "function") {
      window.kurvMotionLab.onPageChange(pageId === "rigs");
    }
    if (window.kurvRelPresets && typeof window.kurvRelPresets.onPageChange === "function") {
      window.kurvRelPresets.onPageChange(pageId === "rel");
    }
    for (const [key, sec] of Object.entries(el.pages)) {
      const visible = key === pageId;
      sec.classList.toggle("hidden", !visible);
      sec.classList.toggle("flex", visible);
      sec.classList.remove("gf-page-enter");
      if (visible) {
        void sec.offsetWidth;
        sec.classList.add("gf-page-enter");
      }
    }
    for (const btn of el.navBtns) {
      const active = btn.dataset.nav === pageId;
      btn.classList.toggle("gf-nav-active", active);
      btn.classList.toggle("text-white", active);
      if (!active) {
        btn.classList.remove("text-white");
      }
    }
    syncNavIndicator(pageId);
    requestAnimationFrame(() => syncSegmentedIndicators());
  }

  const segGroups = [];
  function initSegmentedIndicators() {
    if (segGroups.length > 0) return;
    const candidates = [
      el.btnModeVal && el.btnModeVal.parentElement,
      el.dirBtns[0] && el.dirBtns[0].parentElement,
      el.paramKindBtns[0] && el.paramKindBtns[0].parentElement,
      el.paramDirBtns[0] && el.paramDirBtns[0].parentElement,
      el.paramOutBtns[0] && el.paramOutBtns[0].parentElement,
      el.presetTabBtns[0] && el.presetTabBtns[0].parentElement,
      document.querySelector(".rig-tab-btn") && document.querySelector(".rig-tab-btn").parentElement,
    ];
    for (const container of candidates) {
      if (!container || container.dataset.segInit) continue;
      container.dataset.segInit = "1";
      container.classList.add("gf-seg-group", "has-indicator");
      const ind = document.createElement("div");
      ind.className = "gf-seg-indicator";
      ind.setAttribute("aria-hidden", "true");
      ind.style.opacity = "0";
      container.prepend(ind);
      segGroups.push({ container, ind });
    }
  }

  function syncSegmentedIndicators() {
    for (const { container, ind } of segGroups) {
      const activeBtn = container.querySelector(".gf-btn-active");
      if (!activeBtn || activeBtn.offsetWidth === 0 || activeBtn.offsetHeight === 0) {
        ind.style.opacity = "0";
        continue;
      }
      ind.style.opacity = "1";
      ind.style.width = `${activeBtn.offsetWidth}px`;
      ind.style.height = `${activeBtn.offsetHeight}px`;
      ind.style.transform = `translate3d(${activeBtn.offsetLeft}px, ${activeBtn.offsetTop}px, 0)`;
    }
  }

  const glassSelectMap = new Map();
  let activeGlassMenu = null;
  let activeGlassSelect = null;

  function closeGlassSelectMenu() {
    if (activeGlassMenu) {
      activeGlassMenu.remove();
      activeGlassMenu = null;
    }
    if (activeGlassSelect) {
      const entry = glassSelectMap.get(activeGlassSelect);
      if (entry) entry.trigger.classList.remove("is-open");
      activeGlassSelect = null;
    }
  }

  function syncGlassSelects() {
    for (const [sel, entry] of glassSelectMap.entries()) {
      const opt = sel.options[sel.selectedIndex] || sel.options[0];
      entry.labelEl.textContent = opt ? opt.textContent.trim() : "";
    }
  }

  function initGlassSelects() {
    const selects = Array.from(document.querySelectorAll("select.gf-select"));
    for (const sel of selects) {
      if (glassSelectMap.has(sel)) continue;
      const wrap = sel.parentElement;
      if (!wrap) continue;
      const oldChevron = wrap.querySelector(":scope > svg");
      if (oldChevron) oldChevron.style.display = "none";

      sel.classList.add("pointer-events-none", "opacity-0", "absolute", "inset-0", "w-full", "h-full");
      sel.tabIndex = -1;

      const trigger = document.createElement("button");
      trigger.type = "button";
      trigger.className = "gf-select-trigger";
      trigger.setAttribute("aria-haspopup", "listbox");
      const labelEl = document.createElement("span");
      labelEl.className = "truncate pr-1.5";
      const chevron = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      chevron.setAttribute("viewBox", "0 0 10 6");
      chevron.setAttribute("class", "h-[5px] w-[8px] shrink-0 text-[#94A3B8]");
      chevron.setAttribute("fill", "none");
      chevron.setAttribute("stroke", "currentColor");
      chevron.setAttribute("stroke-width", "1.4");
      chevron.setAttribute("stroke-linecap", "round");
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", "M1 1 L5 5 L9 1");
      chevron.appendChild(path);
      trigger.append(labelEl, chevron);
      wrap.appendChild(trigger);

      glassSelectMap.set(sel, { trigger, labelEl });

      trigger.addEventListener("click", (evt) => {
        evt.stopPropagation();
        if (activeGlassSelect === sel) {
          closeGlassSelectMenu();
          return;
        }
        closeGlassSelectMenu();
        activeGlassSelect = sel;
        trigger.classList.add("is-open");

        const menu = document.createElement("div");
        menu.className = "gf-select-menu";
        menu.setAttribute("role", "listbox");

        Array.from(sel.options).forEach((opt) => {
          const item = document.createElement("button");
          item.type = "button";
          item.className = `gf-select-option ${opt.value === sel.value ? "is-selected" : ""}`;
          const span = document.createElement("span");
          span.textContent = opt.textContent.trim();
          item.appendChild(span);
          if (opt.value === sel.value) {
            const chk = document.createElementNS("http://www.w3.org/2000/svg", "svg");
            chk.setAttribute("viewBox", "0 0 12 12");
            chk.setAttribute("class", "ml-2 h-[9px] w-[9px] shrink-0");
            chk.setAttribute("fill", "none");
            chk.setAttribute("stroke", "currentColor");
            chk.setAttribute("stroke-width", "1.6");
            chk.setAttribute("stroke-linecap", "round");
            chk.setAttribute("stroke-linejoin", "round");
            const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
            p.setAttribute("d", "M2.5 6.5 L5 9 L9.5 3.5");
            chk.appendChild(p);
            item.appendChild(chk);
          }
          item.addEventListener("click", (e2) => {
            e2.stopPropagation();
            if (sel.value !== opt.value) {
              sel.value = opt.value;
              sel.dispatchEvent(new Event("change", { bubbles: true }));
            }
            syncGlassSelects();
            closeGlassSelectMenu();
          });
          menu.appendChild(item);
        });

        document.body.appendChild(menu);
        activeGlassMenu = menu;

        const rect = wrap.getBoundingClientRect();
        const menuRect = menu.getBoundingClientRect();
        const spaceBelow = window.innerHeight - rect.bottom - 8;
        const openAbove = spaceBelow < menuRect.height && rect.top > menuRect.height + 8;
        const top = openAbove ? Math.max(6, rect.top - menuRect.height - 4) : Math.min(window.innerHeight - menuRect.height - 6, rect.bottom + 4);
        const width = Math.max(rect.width, 122);
        const left = Math.max(6, Math.min(window.innerWidth - width - 6, rect.right - width));
        menu.style.top = `${Math.round(top)}px`;
        menu.style.left = `${Math.round(left)}px`;
        menu.style.minWidth = `${Math.round(width)}px`;
      });
    }

    document.addEventListener("click", () => closeGlassSelectMenu());
    window.addEventListener("resize", () => closeGlassSelectMenu());
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeGlassSelectMenu();
    });
    syncGlassSelects();
  }

  function syncNavIndicator(pageId = appState.page) {
    if (!el.sidebarNav || !el.navIndicator) return;
    const activeBtn = el.navBtns.find((b) => b.dataset.nav === pageId);
    if (!activeBtn) return;
    el.sidebarNav.classList.add("has-indicator");
    el.navIndicator.style.height = `${activeBtn.offsetHeight}px`;
    el.navIndicator.style.transform = `translate3d(0, ${activeBtn.offsetTop}px, 0)`;
  }
  requestAnimationFrame(() => {
    syncNavIndicator();
    syncSegmentedIndicators();
  });
  window.addEventListener("resize", () => {
    syncNavIndicator();
    syncSegmentedIndicators();
  });

  // ── After Effects Actions ──
  function directionFromModifiers(e) {
    if (!e) return null;
    if (e.altKey) return "out";
    if (e.shiftKey) return "in";
    if (e.ctrlKey || e.metaKey) return "both";
    return null;
  }

  async function applyToAfterEffects(overrideDirection = null) {
    try {
      el.btnApply.classList.remove("gf-apply-pulse");
      void el.btnApply.offsetWidth;
      el.btnApply.classList.add("gf-apply-pulse");

      if (appState.snapshot && appState.snapshot.engine === "custom") {
        const payload = await rust.call("ae.computeCustomEase", "POST", "/api/ae/custom-ease", {
          dt: 1.0,
          dv: 100.0,
          stretch: 1.0,
        });
        const targetDir = overrideDirection || payload.direction;
        if (!isCep) {
          setStatus(`Preview Apply Custom (${payload.segments.length} seg · ${targetDir})`);
          return;
        }
        const jsxArg = JSON.stringify({
          segments: payload.segments,
          focused_segment: payload.focused_segment,
          direction: targetDir,
          existingExprPolicy: payload.existing_expr_policy,
          applyLayerAllKeys: Boolean(appState.snapshot?.settings?.apply_layer_all_keys),
          layerFallbackScopes: appState.snapshot?.settings?.layer_fallback_scopes || null,
        });
        const raw = await cs.evalScript(`gf_applyCustomCurve(${JSON.stringify(jsxArg)})`);
        const res = JSON.parse(raw);
        if (res.ok) {
          setStatus(`Applied Custom (${res.updatedSegments} seg) in ${res.compName}`);
        } else {
          setStatus(res.error || "AE custom apply failed", true);
        }
        return;
      }

      const payload = await rust.call("ae.computeEase", "POST", "/api/ae/ease", {
        dt: 1.0,
        dv: 100.0,
        stretch: 1.0,
      });
      const targetDir = overrideDirection || payload.direction;
      if (!isCep) {
        setStatus(`Preview Apply (${targetDir}: ${Math.round(payload.out_influence)}% / ${Math.round(payload.in_influence)}%)`);
        return;
      }
      const jsxArg = JSON.stringify({
        outInfluence: payload.out_influence,
        inInfluence: payload.in_influence,
        outSlope: payload.out_slope,
        inSlope: payload.in_slope,
        direction: targetDir,
        expression: payload.expression,
        requiresExpression: payload.requires_expression,
        existingExprPolicy: payload.existing_expr_policy,
        applyLayerAllKeys: Boolean(appState.snapshot?.settings?.apply_layer_all_keys),
        layerFallbackScopes: appState.snapshot?.settings?.layer_fallback_scopes || null,
      });
      const raw = await cs.evalScript(`gf_applyBezier(${JSON.stringify(jsxArg)})`);
      const res = JSON.parse(raw);
      if (res.ok) {
        setStatus(`Applied (${targetDir}) to ${res.updatedSegments} segment(s) in ${res.compName}`);
      } else {
        setStatus(res.error || "AE apply failed", true);
      }
    } catch (err) {
      setStatus(err.message, true);
    }
  }

  async function applyParametricToAfterEffects() {
    try {
      const payload = await rust.call("ae.computeParametric", "POST", "/api/ae/parametric", {});
      if (el.btnParamApply) {
        el.btnParamApply.classList.remove("gf-apply-pulse");
        void el.btnParamApply.offsetWidth;
        el.btnParamApply.classList.add("gf-apply-pulse");
      }
      if (!isCep) {
        setStatus(
          payload.output_mode === "bake"
            ? `Preview Bake (${payload.segments.length} seg · ${payload.kind})`
            : `Preview Expr (${payload.kind})`
        );
        return;
      }
      const jsxArg = JSON.stringify({
        outputMode: payload.output_mode,
        expression: payload.expression,
        segments: payload.segments,
        existingExprPolicy: payload.existing_expr_policy,
        applyLayerAllKeys: Boolean(appState.snapshot?.settings?.apply_layer_all_keys),
        layerFallbackScopes: appState.snapshot?.settings?.layer_fallback_scopes || null,
      });
      const raw = await cs.evalScript(`gf_applyParametric(${JSON.stringify(jsxArg)})`);
      const res = JSON.parse(raw);
      if (res.ok) {
        setStatus(
          payload.output_mode === "bake"
            ? `Baked ${res.updatedSegments} seg(s) in ${res.compName}`
            : `Applied ${payload.kind} expr to ${res.updatedProps} prop(s)`
        );
      } else {
        setStatus(res.error || "Parametric apply failed", true);
      }
    } catch (err) {
      setStatus(err.message, true);
    }
  }

  async function readParametricFromAfterEffects() {
    if (!isCep) {
      const sim = await rust.call("parametric.set", "POST", "/api/parametric", {
        kind: "elastic",
        direction: "out",
        elastic: { amplitude: 1.35, frequency: 3.2, decay: 4.5 },
      });
      applySnapshot(sim);
      setStatus("Simulated Parametric Read from AE");
      return;
    }
    try {
      const raw = await cs.evalScript("gf_readParametric()");
      const res = JSON.parse(raw);
      if (!res.ok) {
        setStatus(res.error || "No Parametric expression on selected property", true);
        return;
      }
      const patch = parseParamFromAeExpression(res.expression);
      if (!patch) {
        setStatus(`No Kurv Parametric expression on ${res.propName}`, true);
        return;
      }
      const snap = await rust.call("parametric.set", "POST", "/api/parametric", patch);
      applySnapshot(snap);
      setStatus(`Read ${patch.kind} from ${res.propName}`);
    } catch (err) {
      setStatus(err.message, true);
    }
  }

  async function readFromAfterEffects() {
    if (!isCep) {
      if (appState.snapshot && appState.snapshot.engine === "custom") {
        const snap = await rust.call("ae.solveCustomFromAe", "POST", "/api/ae/solve-custom", {
          segments: [
            { x_start: 0.0, y_start: 0.0, x_end: 0.35, y_end: 0.45, out_influence: 72, out_speed: 10, in_influence: 60, in_speed: 45, dt: 0.35, dv: 45, stretch: 1.0 },
            { x_start: 0.35, y_start: 0.45, x_end: 0.68, y_end: 0.25, out_influence: 55, out_speed: -20, in_influence: 65, in_speed: -15, dt: 0.33, dv: -20, stretch: 1.0 },
            { x_start: 0.68, y_start: 0.25, x_end: 1.0, y_end: 1.0, out_influence: 78, out_speed: 35, in_influence: 84, in_speed: 0, dt: 0.32, dv: 75, stretch: 1.0 },
          ],
        });
        applySnapshot(snap);
        setStatus("Simulated 4-Key Custom Read from AE");
        return;
      }
      // Dev mode demonstrates full Rust AE inverse solver roundtrip cleanly
      const snap = await rust.call("ae.solveFromAe", "POST", "/api/ae/solve", {
        out_influence: 75.0,
        out_speed: 25.0,
        in_influence: 35.0,
        in_speed: 0.0,
        dt: 1.0,
        dv: 100.0,
        stretch: 1.0,
      });
      applySnapshot(snap, { animate: true });
      setStatus("Simulated AE Read via Rust inverse solver");
      return;
    }

    try {
      const readOpts = JSON.stringify({
        applyLayerAllKeys: Boolean(appState.snapshot?.settings?.apply_layer_all_keys),
        layerFallbackScopes: appState.snapshot?.settings?.layer_fallback_scopes || null,
      });
      const raw = await cs.evalScript(`gf_readBezier(${JSON.stringify(readOpts)})`);
      const res = JSON.parse(raw);
      if (!res.ok) {
        setStatus(res.error || "Could not read AE keyframes", true);
        return;
      }
      if (res.isCustom && Array.isArray(res.segments) && res.segments.length >= 2) {
        const snap = await rust.call("ae.solveCustomFromAe", "POST", "/api/ae/solve-custom", {
          segments: res.segments,
        });
        applySnapshot(snap);
        setStatus(`Read ${res.keyCount} keys from ${res.propertyName} (${res.compName})`);
        return;
      }
      const snap = await rust.call("ae.solveFromAe", "POST", "/api/ae/solve", {
        out_influence: res.outInfluence,
        out_speed: res.outSpeed,
        in_influence: res.inInfluence,
        in_speed: res.inSpeed,
        dt: res.dt,
        dv: res.dv,
        stretch: res.stretch,
      });
      applySnapshot(snap, { animate: true });
      setStatus(`Read ${res.propertyName} (${res.compName})`);
    } catch (err) {
      setStatus(err.message, true);
    }
  }

  async function normalizeAeKeyframes() {
    if (!isCep) {
      setStatus("Normalize Linear ready (requires AE selection)");
      return;
    }
    try {
      const jsxArg = JSON.stringify({
        applyLayerAllKeys: Boolean(appState.snapshot?.settings?.apply_layer_all_keys),
        layerFallbackScopes: appState.snapshot?.settings?.layer_fallback_scopes || null,
      });
      const raw = await cs.evalScript(`gf_normalizeKeyframes(${JSON.stringify(jsxArg)})`);
      const res = JSON.parse(raw);
      if (res.ok) {
        const parts = [];
        if (res.linearKeys > 0) parts.push(`${res.linearKeys} key(s) Linear`);
        if (res.clearedExpr > 0) parts.push(`${res.clearedExpr} expr cleared`);
        setStatus(`Normalized: ${parts.join(", ")}`);
      } else {
        setStatus(res.error || "Failed normalizing keyframes", true);
      }
    } catch (err) {
      setStatus(err.message, true);
    }
  }

  // ── Play Motion Preview ──
  function setPlayIcon(playing) {
    const svg = $("icon-play-motion");
    if (!svg) return;
    svg.innerHTML = playing
      ? `<rect x="2" y="1.5" width="2.2" height="7" rx="0.5"/><rect x="5.8" y="1.5" width="2.2" height="7" rx="0.5"/>`
      : `<path d="M2 1.5 L8.5 5 L2 8.5 Z"/>`;
  }

  function togglePlayMotion() {
    if (appState.motionAnimId) {
      cancelAnimationFrame(appState.motionAnimId);
      appState.motionAnimId = null;
      setPlayIcon(false);
      return;
    }
    const snap = appState.snapshot;
    if (!snap) return;
    const custom = snap.custom;
    const isCustomAll = snap.engine === "custom" && custom && custom.focused_segment === null;
    const segBezier =
      snap.engine === "custom" &&
        custom &&
        custom.focused_segment !== null &&
        custom.segments &&
        custom.segments[custom.focused_segment]
        ? custom.segments[custom.focused_segment].bezier
        : null;
    const bezier = segBezier || snap.bezier || { p1x: 0.42, p1y: 0, p2x: 0.58, p2y: 1 };
    const start = performance.now();
    const syncedBeatMs =
      schwiLinkState.syncedBpm && Number.isFinite(schwiLinkState.syncedBpm.beatSec) && schwiLinkState.syncedBpm.beatSec > 0
        ? Math.round(Math.max(240, Math.min(2400, schwiLinkState.syncedBpm.beatSec * 1000)))
        : 1000;
    const duration = syncedBeatMs;
    if (el.motionFill) el.motionFill.style.width = "0%";
    if (el.motionBall) el.motionBall.style.left = "0%";
    setPlayIcon(true);

    const step = () => {
      const t = Math.max(0, Math.min(1, (performance.now() - start) / duration));
      const rawY = isCustomAll ? evalCustomClient(custom, t) : evalBezierClient(bezier, t);
      const pct = Math.max(0, Math.min(100, rawY * 100));
      if (el.motionFill) el.motionFill.style.width = `${pct.toFixed(1)}%`;
      if (el.motionBall) el.motionBall.style.left = `${pct.toFixed(1)}%`;
      if (t < 1) {
        appState.motionAnimId = requestAnimationFrame(step);
      } else {
        appState.motionAnimId = null;
        setPlayIcon(false);
      }
    };
    appState.motionAnimId = requestAnimationFrame(step);
  }

  // ── Event Wiring ──
  function wireEvents() {
    el.navBtns.forEach((btn) =>
      btn.addEventListener("click", () => switchPage(btn.dataset.nav))
    );
    el.jumpBtns.forEach((btn) =>
      btn.addEventListener("click", () => switchPage(btn.dataset.navJump))
    );

    // Scroll wheel anywhere on the sidebar rail (or hover edge) cycles visible pages
    let lastRailWheelAt = 0;
    const handleRailWheel = (e) => {
      if (Math.abs(e.deltaY) < 4) return;
      e.preventDefault();
      const now = performance.now();
      if (now - lastRailWheelAt < 85) return;
      lastRailWheelAt = now;
      const order = isSchwiConnectedLive()
        ? ["curve", "param", "presets", "config", "rigs", "rel"]
        : ["curve", "param", "presets", "config", "rigs"];
      const curIdx = Math.max(0, order.indexOf(appState.page));
      const step = e.deltaY > 0 ? 1 : -1;
      const nextIdx = (curIdx + step + order.length) % order.length;
      switchPage(order[nextIdx]);
    };
    if (el.sidebar) el.sidebar.addEventListener("wheel", handleRailWheel, { passive: false });
    if (el.railHoverEdge) el.railHoverEdge.addEventListener("wheel", handleRailWheel, { passive: false });

    // Hover Drawer interaction for Sidebar when Sidebar Mode = "hover" (instant open/close)
    const openSidebarDrawer = () => {
      if ((el.root.getAttribute("data-sidebar-mode") || "fixed") !== "hover") return;
      el.root.classList.add("is-sidebar-drawer-open");
    };
    const closeSidebarDrawer = (e) => {
      const to = e && e.relatedTarget;
      if (to && ((el.sidebar && el.sidebar.contains(to)) || (el.railHoverEdge && el.railHoverEdge.contains(to)))) {
        return;
      }
      el.root.classList.remove("is-sidebar-drawer-open");
    };
    if (el.railHoverEdge) {
      el.railHoverEdge.addEventListener("mouseenter", openSidebarDrawer);
      el.railHoverEdge.addEventListener("mouseleave", closeSidebarDrawer);
    }
    if (el.sidebar) {
      el.sidebar.addEventListener("mouseenter", openSidebarDrawer);
      el.sidebar.addEventListener("mouseleave", closeSidebarDrawer);
    }

    el.btnModeVal.addEventListener("click", async () => {
      el.curveSvg.classList.remove("gf-graph-swap");
      void el.curveSvg.offsetWidth;
      el.curveSvg.classList.add("gf-graph-swap");
      applySnapshot(await rust.call("mode.set", "POST", "/api/mode", { view_mode: "val" }));
    });
    el.btnModeSpd.addEventListener("click", async () => {
      el.curveSvg.classList.remove("gf-graph-swap");
      void el.curveSvg.offsetWidth;
      el.curveSvg.classList.add("gf-graph-swap");
      applySnapshot(await rust.call("mode.set", "POST", "/api/mode", { view_mode: "spd" }));
    });

    el.btnInvert.addEventListener("click", async () => {
      applySnapshot(await rust.call("curve.invert", "POST", "/api/curve/invert", {}), { animate: true });
    });
    el.btnFlipSpeed.addEventListener("click", async () => {
      let snap = await rust.call("curve.flipSpeed", "POST", "/api/curve/flip-speed", {});
      if (appState.speedBaselineLock) {
        if (snap.engine === "custom" && snap.custom && snap.custom.focused_segment === null) {
          const nextCustom = JSON.parse(JSON.stringify(snap.custom));
          for (const seg of nextCustom.segments) {
            const b = seg.bezier;
            if (isInvertedSpeed(b)) {
              b.p1x = Math.max(0.01, Math.min(0.99, b.p1x));
              b.p2x = Math.max(0.01, Math.min(0.99, b.p2x));
              applyEqualTopLock(b);
            } else {
              b.p1y = 0.0;
              b.p2y = 1.0;
            }
          }
          snap = await rust.call("custom.set", "POST", "/api/custom", { custom: nextCustom, commit: true });
        } else {
          const b = { ...snap.bezier };
          if (isInvertedSpeed(b)) {
            b.p1x = Math.max(0.01, Math.min(0.99, b.p1x));
            b.p2x = Math.max(0.01, Math.min(0.99, b.p2x));
            applyEqualTopLock(b);
          } else {
            b.p1y = 0.0;
            b.p2y = 1.0;
          }
          snap = await rust.call("curve.set", "POST", "/api/curve", { ...b, commit: true });
        }
      }
      applySnapshot(snap, { animate: true });
    });
    if (el.btnValLock) {
      el.btnValLock.addEventListener("click", async () => {
        appState.valBoundsLock = !appState.valBoundsLock;
        try {
          localStorage.setItem("gf_val_bounds_lock", appState.valBoundsLock ? "1" : "0");
        } catch (_) { }
        if (appState.valBoundsLock && appState.snapshot) {
          if (
            appState.snapshot.engine === "custom" &&
            appState.snapshot.custom &&
            appState.snapshot.custom.focused_segment === null
          ) {
            const nextCustom = JSON.parse(JSON.stringify(appState.snapshot.custom));
            let changed = false;
            for (const n of nextCustom.nodes) {
              const cy = Math.max(0.0, Math.min(1.0, n.y));
              if (cy !== n.y) { n.y = cy; changed = true; }
            }
            for (const seg of nextCustom.segments) {
              const b = seg.bezier;
              const p1 = Math.max(0.0, Math.min(1.0, b.p1y));
              const p2 = Math.max(0.0, Math.min(1.0, b.p2y));
              if (p1 !== b.p1y || p2 !== b.p2y) { b.p1y = p1; b.p2y = p2; changed = true; }
            }
            if (changed) {
              const snap = await rust.call("custom.set", "POST", "/api/custom", { custom: nextCustom, commit: true });
              applySnapshot(snap);
              return;
            }
          } else {
            const b = { ...appState.snapshot.bezier };
            const p1 = Math.max(0.0, Math.min(1.0, b.p1y));
            const p2 = Math.max(0.0, Math.min(1.0, b.p2y));
            if (p1 !== b.p1y || p2 !== b.p2y) {
              const snap = await rust.call("bezier.set", "POST", "/api/bezier", { ...b, p1y: p1, p2y: p2, commit: true });
              applySnapshot(snap);
              return;
            }
          }
        }
        if (appState.snapshot) renderCurvePage(appState.snapshot);
      });
    }
    if (el.btnSpeedLock) {
      el.btnSpeedLock.addEventListener("click", async () => {
        appState.speedBaselineLock = !appState.speedBaselineLock;
        try {
          localStorage.setItem("gf_speed_baseline_lock", appState.speedBaselineLock ? "1" : "0");
        } catch (_) { }
        if (appState.speedBaselineLock && appState.snapshot) {
          if (
            appState.snapshot.engine === "custom" &&
            appState.snapshot.custom &&
            appState.snapshot.custom.focused_segment === null
          ) {
            const nextCustom = JSON.parse(JSON.stringify(appState.snapshot.custom));
            for (const seg of nextCustom.segments) {
              const b = seg.bezier;
              if (isInvertedSpeed(b)) {
                b.p1x = Math.max(0.01, Math.min(0.99, b.p1x));
                b.p2x = Math.max(0.01, Math.min(0.99, b.p2x));
                applyEqualTopLock(b);
              } else {
                b.p1y = 0.0;
                b.p2y = 1.0;
              }
            }
            const snap = await rust.call("custom.set", "POST", "/api/custom", { custom: nextCustom, commit: true });
            applySnapshot(snap);
            return;
          }
          const b = { ...appState.snapshot.bezier };
          const invSpd = isInvertedSpeed(b);
          const target = { ...b };
          if (invSpd) {
            target.p1x = Math.max(0.01, Math.min(0.99, b.p1x));
            target.p2x = Math.max(0.01, Math.min(0.99, b.p2x));
            applyEqualTopLock(target);
          } else {
            target.p1y = 0.0;
            target.p2y = 1.0;
          }
          if (
            Math.abs(b.p1y - target.p1y) > 1e-4 ||
            Math.abs(b.p2y - target.p2y) > 1e-4 ||
            Math.abs(b.p1x - target.p1x) > 1e-4 ||
            Math.abs(b.p2x - target.p2x) > 1e-4
          ) {
            const snap = await rust.call("curve.set", "POST", "/api/curve", {
              ...target,
              commit: true,
            });
            applySnapshot(snap, { animate: true });
            return;
          }
          renderCurvePage(appState.snapshot);
        } else if (appState.snapshot) {
          renderCurvePage(appState.snapshot);
        }
      });
    }
    el.btnResetCurve.addEventListener("click", async () => {
      applySnapshot(await rust.call("curve.reset", "POST", "/api/curve/reset", {}), { animate: true });
    });

    el.btnUndo.addEventListener("click", async () => {
      applySnapshot(await rust.call("history.undo", "POST", "/api/undo", {}), { animate: true });
    });
    el.btnRedo.addEventListener("click", async () => {
      applySnapshot(await rust.call("history.redo", "POST", "/api/redo", {}), { animate: true });
    });

    window.addEventListener("keydown", async (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        const route = e.shiftKey ? ["history.redo", "/api/redo"] : ["history.undo", "/api/undo"];
        applySnapshot(await rust.call(route[0], "POST", route[1], {}), { animate: true });
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        applySnapshot(await rust.call("history.redo", "POST", "/api/redo", {}), { animate: true });
      }
    });

    // Pointer Handle & Anywhere-on-Graph Dragging (Value + Speed + Multi-Key Custom)
    const beginGraphDrag = (handleKey, mode, evt) => {
      if (!appState.snapshot) return;
      evt.preventDefault();
      appState.dragBounds = yBounds(appState.snapshot);
      appState.draggingHandle = handleKey;
      appState.dragMode = mode;
      appState.dragAxisLock = null;
      appState.dragStartClient = { x: evt.clientX, y: evt.clientY };
      appState.dragStartPoint = fromSvgPoint(evt);
      appState.dragStartBezier = { ...appState.snapshot.bezier };
      if (el.curveSvg.setPointerCapture) {
        el.curveSvg.setPointerCapture(evt.pointerId);
      }
    };

    const beginCustomDrag = (dragInfo, evt) => {
      if (!appState.snapshot || !appState.snapshot.custom) return;
      evt.preventDefault();
      appState.dragBounds = yBounds(appState.snapshot);
      appState.dragCustom = dragInfo;
      appState.dragAxisLock = null;
      appState.dragStartClient = { x: evt.clientX, y: evt.clientY };
      appState.dragStartPoint = fromSvgPoint(evt);
      appState.dragStartCustom = JSON.parse(JSON.stringify(appState.snapshot.custom));
      if (el.curveSvg.setPointerCapture) {
        el.curveSvg.setPointerCapture(evt.pointerId);
      }
    };

    el.cp1.addEventListener("pointerdown", (evt) => {
      if (evt.button !== 0) return;
      evt.stopPropagation();
      beginGraphDrag("p1", "direct", evt);
    });
    el.cp2.addEventListener("pointerdown", (evt) => {
      if (evt.button !== 0) return;
      evt.stopPropagation();
      beginGraphDrag("p2", "direct", evt);
    });

    el.curveSvg.addEventListener("dblclick", async (evt) => {
      if (!appState.snapshot || appState.snapshot.engine !== "custom") return;
      if (!appState.snapshot.custom || appState.snapshot.custom.focused_segment !== null) return;
      const nodeEl = evt.target.closest("[data-cnode]");
      if (nodeEl) {
        const idx = Number(nodeEl.dataset.cnode);
        if (idx > 0 && idx < appState.snapshot.custom.nodes.length - 1) {
          try {
            const snap = await rust.call("custom.removeNode", "POST", "/api/custom/remove-node", { index: idx });
            applySnapshot(snap);
            setStatus(`Removed node ${idx + 1}`);
          } catch (err) {
            setStatus(err.message, true);
          }
        }
        return;
      }
      const pt = fromSvgPoint(evt);
      try {
        const snap = await rust.call("custom.insertNode", "POST", "/api/custom/insert-node", { x: pt.nx });
        applySnapshot(snap);
        setStatus(`Added Keyframe Node (${snap.custom.nodes.length} Keys)`);
      } catch (err) {
        setStatus(err.message, true);
      }
    });

    el.curveSvg.addEventListener("pointerdown", (evt) => {
      if (!appState.snapshot || evt.button !== 0) return;
      const isCustomAll =
        appState.snapshot.engine === "custom" &&
        appState.snapshot.custom &&
        appState.snapshot.custom.focused_segment === null;

      if (isCustomAll) {
        const custom = appState.snapshot.custom;
        const nodes = custom.nodes || [];
        const segs = custom.segments || [];
        const nodeEl = evt.target.closest("[data-cnode]");
        if (nodeEl) {
          evt.stopPropagation();
          const idx = Number(nodeEl.dataset.cnode);
          if (idx > 0 && idx < nodes.length - 1) {
            appState.selectedCustomNode = idx;
          }
          beginCustomDrag({ kind: "node", nodeIdx: idx }, evt);
          renderCurvePage(appState.snapshot);
          return;
        }
        const chEl = evt.target.closest("[data-ch]");
        if (chEl) {
          evt.stopPropagation();
          const segIdx = Number(chEl.dataset.cseg);
          const handle = chEl.dataset.ch;
          beginCustomDrag({ kind: "seg", segIdx, handle, mode: "direct" }, evt);
          return;
        }

        const pt = fromSvgPoint(evt);
        let segIdx = segs.length - 1;
        for (let i = 0; i < segs.length && i + 1 < nodes.length; i++) {
          if (pt.nx <= nodes[i + 1].x) {
            segIdx = i;
            break;
          }
        }
        const n0 = nodes[segIdx];
        const n1 = nodes[segIdx + 1];
        const dxSpan = Math.max(1e-5, n1.x - n0.x);
        const dySpan = Math.abs(n1.y - n0.y) < 1e-4 ? 1.0 : n1.y - n0.y;
        const lx = Math.max(0, Math.min(1, (pt.nx - n0.x) / dxSpan));
        const ly = (pt.ny - n0.y) / dySpan;
        const sb = segs[segIdx].bezier;
        const isVal = appState.snapshot.view_mode === "val";
        let target;
        if (isVal) {
          const d1 = Math.hypot(lx - sb.p1x, ly - sb.p1y);
          const d2 = Math.hypot(lx - sb.p2x, ly - sb.p2y);
          target = lx >= 0.28 && lx <= 0.72 && Math.min(d1, d2) > 0.12 ? "both" : d1 <= d2 ? "p1" : "p2";
        } else {
          const dx1 = Math.abs(lx - sb.p1x * 0.5);
          const dx2 = Math.abs(lx - (0.5 + sb.p2x * 0.5));
          const nearEdge = isInvertedSpeed(sb) ? pt.ny > 0.88 : pt.ny < 0.12;
          target =
            lx >= 0.26 && lx <= 0.74 && !(nearEdge && Math.min(dx1, dx2) < 0.08)
              ? "both"
              : dx1 < dx2
                ? "p1"
                : dx2 < dx1
                  ? "p2"
                  : lx < 0.5
                    ? "p1"
                    : "p2";
        }
        beginCustomDrag({ kind: "seg", segIdx, handle: target, mode: "relative" }, evt);
        return;
      }

      const pt = fromSvgPoint(evt);
      const b = appState.snapshot.bezier;
      const isVal = appState.snapshot.view_mode === "val";
      let target;
      if (isVal) {
        const d1 = Math.hypot(pt.nx - b.p1x, pt.ny - b.p1y);
        const d2 = Math.hypot(pt.nx - b.p2x, pt.ny - b.p2y);
        if (pt.nx >= 0.28 && pt.nx <= 0.72 && Math.min(d1, d2) > 0.12) {
          target = "both";
        } else {
          target = d1 <= d2 ? "p1" : "p2";
        }
      } else {
        const dx1 = Math.abs(pt.nx - b.p1x * 0.5);
        const dx2 = Math.abs(pt.nx - (0.5 + b.p2x * 0.5));
        const nearHandleEdge = isInvertedSpeed(b) ? pt.ny > 0.88 : pt.ny < 0.12;
        if (pt.nx >= 0.26 && pt.nx <= 0.74 && !(nearHandleEdge && Math.min(dx1, dx2) < 0.08)) {
          target = "both";
        } else {
          target = dx1 < dx2 ? "p1" : dx2 < dx1 ? "p2" : pt.nx < 0.5 ? "p1" : "p2";
        }
      }
      beginGraphDrag(target, "relative", evt);
    });

    let dragRpcInFlight = false;
    let pendingCurvePayload = null;
    let pendingCustomPayload = null;

    const flushCurveDragRpc = async (payload) => {
      pendingCurvePayload = payload;
      if (dragRpcInFlight) return;
      dragRpcInFlight = true;
      try {
        while (pendingCurvePayload) {
          const nextPayload = pendingCurvePayload;
          pendingCurvePayload = null;
          const snap = await rust.call("curve.set", "POST", "/api/curve", nextPayload);
          if (appState.draggingHandle) applySnapshot(snap);
        }
      } finally {
        dragRpcInFlight = false;
      }
    };

    const flushCustomDragRpc = async (payload) => {
      pendingCustomPayload = payload;
      if (dragRpcInFlight) return;
      dragRpcInFlight = true;
      try {
        while (pendingCustomPayload) {
          const nextPayload = pendingCustomPayload;
          pendingCustomPayload = null;
          const snap = await rust.call("custom.set", "POST", "/api/custom", nextPayload);
          if (appState.dragCustom) applySnapshot(snap);
        }
      } finally {
        dragRpcInFlight = false;
      }
    };

    window.addEventListener("pointermove", (evt) => {
      if (appState.dragCustom && appState.snapshot) {
        const dxPxRaw = evt.clientX - appState.dragStartClient.x;
        const dyPxRaw = evt.clientY - appState.dragStartClient.y;
        if (Math.hypot(dxPxRaw, dyPxRaw) < 2.5) return;
        const dc = appState.dragCustom;
        const cur = fromSvgPoint(evt);
        const isVal = appState.snapshot.view_mode === "val";
        const sc = appState.dragStartCustom;
        const sp = appState.dragStartPoint;
        const nextCustom = JSON.parse(JSON.stringify(sc));
        const snap5 = (v) => (evt.shiftKey ? Math.round(v * 20) / 20 : v);
        const REL_SENS = 0.65;

        if (dc.kind === "node") {
          const idx = dc.nodeIdx;
          const nodes = nextCustom.nodes;
          if (idx > 0 && idx < nodes.length - 1) {
            const minX = nodes[idx - 1].x + 0.02;
            const maxX = nodes[idx + 1].x - 0.02;
            nodes[idx].x = Math.max(minX, Math.min(maxX, snap5(cur.nx)));
          }
          nodes[idx].y = Math.max(-1.5, Math.min(2.5, snap5(cur.ny)));
          if (evt.ctrlKey || evt.metaKey) {
            const dxPx = Math.abs(evt.clientX - appState.dragStartClient.x);
            const dyPx = Math.abs(evt.clientY - appState.dragStartClient.y);
            if (!appState.dragAxisLock && (dxPx >= 4 || dyPx >= 4)) {
              appState.dragAxisLock = dxPx >= dyPx ? "x" : "y";
            }
            if (appState.dragAxisLock === "x") nodes[idx].y = sc.nodes[idx].y;
            else if (appState.dragAxisLock === "y") nodes[idx].x = sc.nodes[idx].x;
          }
        } else {
          const segIdx = dc.segIdx;
          const n0 = nextCustom.nodes[segIdx];
          const n1 = nextCustom.nodes[segIdx + 1];
          const dxSpan = Math.max(1e-5, n1.x - n0.x);
          const dySpan = n1.y - n0.y;
          const safeDy = Math.abs(dySpan) < 1e-4 ? 1.0 : dySpan;
          const sb = sc.segments[segIdx].bezier;
          const next = nextCustom.segments[segIdx].bezier;
          const dx = (cur.nx - sp.nx) / dxSpan;
          const dy = (cur.ny - sp.ny) / (isVal ? safeDy : 1.0);

          if (dc.mode === "direct") {
            const lx = snap5(Math.max(0, Math.min(1, (cur.nx - n0.x) / dxSpan)));
            const ly = snap5(isVal ? (cur.ny - n0.y) / safeDy : cur.ny);
            if (isVal) {
              const minValY = appState.valBoundsLock ? 0.0 : -1.5;
              const maxValY = appState.valBoundsLock ? 1.0 : 2.5;
              if (dc.handle === "p1") {
                next.p1x = lx;
                next.p1y = Math.max(minValY, Math.min(maxValY, ly));
              } else {
                next.p2x = lx;
                next.p2y = Math.max(minValY, Math.min(maxValY, ly));
              }
            } else {
              const lxRaw = (cur.nx - n0.x) / dxSpan;
              if (dc.handle === "p1") {
                next.p1x = snap5(Math.max(0, Math.min(1, lxRaw * 2)));
                next.p1y = Math.max(0.0, Math.min(1.0, ly));
              } else {
                next.p2x = snap5(Math.max(0, Math.min(1, (lxRaw - 0.5) * 2)));
                next.p2y = Math.max(0.0, Math.min(1.0, 1.0 - ly));
              }
            }
          } else {
            if (isVal) {
              const minValY = appState.valBoundsLock ? 0.0 : -1.5;
              const maxValY = appState.valBoundsLock ? 1.0 : 2.5;
              const rdx = dx * REL_SENS;
              const rdy = dy * REL_SENS;
              if (dc.handle === "both") {
                next.p1x = snap5(Math.max(0, Math.min(1, sb.p1x + rdx)));
                next.p2x = snap5(Math.max(0, Math.min(1, sb.p2x + rdx)));
                next.p1y = Math.max(minValY, Math.min(maxValY, snap5(sb.p1y + rdy)));
                next.p2y = Math.max(minValY, Math.min(maxValY, snap5(sb.p2y + rdy)));
              } else if (dc.handle === "p1") {
                next.p1x = snap5(Math.max(0, Math.min(1, sb.p1x + rdx)));
                next.p1y = Math.max(minValY, Math.min(maxValY, snap5(sb.p1y + rdy)));
              } else {
                next.p2x = snap5(Math.max(0, Math.min(1, sb.p2x + rdx)));
                next.p2y = Math.max(minValY, Math.min(maxValY, snap5(sb.p2y + rdy)));
              }
            } else {
              if (dc.handle === "both") {
                const effDx = appState.dragAxisLock === "y" ? 0 : dx;
                const effDy = appState.dragAxisLock === "x" ? 0 : dy;
                const dirSign = isInvertedSpeed(sb) ? -1 : 1;
                next.p1x = snap5(Math.max(0, Math.min(1, sb.p1x + effDx * 0.85 + effDy * 0.50 * dirSign)));
                next.p2x = snap5(Math.max(0, Math.min(1, sb.p2x + effDx * 0.85 - effDy * 0.50 * dirSign)));
              } else if (dc.handle === "p1") {
                next.p1x = snap5(Math.max(0, Math.min(1, sb.p1x + dx * 1.15)));
                next.p1y = Math.max(0.0, Math.min(1.0, snap5(sb.p1y + dy * REL_SENS)));
              } else {
                next.p2x = snap5(Math.max(0, Math.min(1, sb.p2x + dx * 1.15)));
                next.p2y = Math.max(0.0, Math.min(1.0, snap5(sb.p2y - dy * REL_SENS)));
              }
            }
          }

          if (!isVal && appState.speedBaselineLock) {
            if (isInvertedSpeed(sb)) {
              next.p1x = Math.max(0.01, Math.min(0.99, next.p1x));
              next.p2x = Math.max(0.01, Math.min(0.99, next.p2x));
              applyEqualTopLock(next);
            } else {
              next.p1y = 0.0;
              next.p2y = 1.0;
            }
          }
          if (evt.altKey) {
            if (dc.handle === "p1") {
              next.p2x = 1.0 - next.p1x;
              next.p2y = 1.0 - next.p1y;
            } else {
              next.p1x = 1.0 - next.p2x;
              next.p1y = 1.0 - next.p2y;
            }
          }
        }

        flushCustomDragRpc({ custom: nextCustom, commit: false });
        return;
      }

      if (!appState.draggingHandle || !appState.snapshot) return;
      if (appState.dragMode === "relative") {
        const dxPxRaw = evt.clientX - appState.dragStartClient.x;
        const dyPxRaw = evt.clientY - appState.dragStartClient.y;
        if (Math.hypot(dxPxRaw, dyPxRaw) < 2.5) return;
      }
      const cur = fromSvgPoint(evt);
      const isVal = appState.snapshot.view_mode === "val";
      const sb = appState.dragStartBezier;
      const sp = appState.dragStartPoint;
      const next = { ...sb, commit: false };

      if (appState.dragMode === "direct") {
        let nx = cur.nx;
        let ny = cur.ny;
        if (evt.shiftKey) {
          nx = Math.round(nx * 20) / 20;
          ny = Math.round(ny * 20) / 20;
        }
        if (isVal) {
          const minValY = appState.valBoundsLock ? 0.0 : -1.5;
          const maxValY = appState.valBoundsLock ? 1.0 : 2.5;
          if (appState.draggingHandle === "p1") {
            next.p1x = nx;
            next.p1y = Math.max(minValY, Math.min(maxValY, ny));
          } else {
            next.p2x = nx;
            next.p2y = Math.max(minValY, Math.min(maxValY, ny));
          }
        } else {
          if (appState.draggingHandle === "p1") {
            next.p1x = Math.max(0, Math.min(1, nx * 2));
            next.p1y = Math.max(0.0, Math.min(1.0, ny));
          } else {
            next.p2x = Math.max(0, Math.min(1, (nx - 0.5) * 2));
            next.p2y = Math.max(0.0, Math.min(1.0, 1.0 - ny));
          }
        }
      } else {
        const dx = cur.nx - sp.nx;
        const dy = cur.ny - sp.ny;
        const snap5 = (v) => (evt.shiftKey ? Math.round(v * 20) / 20 : v);
        const REL_SENS = 0.65;
        if (isVal) {
          const minValY = appState.valBoundsLock ? 0.0 : -1.5;
          const maxValY = appState.valBoundsLock ? 1.0 : 2.5;
          const rdx = dx * REL_SENS;
          const rdy = dy * REL_SENS;
          if (appState.draggingHandle === "both") {
            next.p1x = snap5(Math.max(0, Math.min(1, sb.p1x + rdx)));
            next.p2x = snap5(Math.max(0, Math.min(1, sb.p2x + rdx)));
            next.p1y = Math.max(minValY, Math.min(maxValY, snap5(sb.p1y + rdy)));
            next.p2y = Math.max(minValY, Math.min(maxValY, snap5(sb.p2y + rdy)));
          } else if (appState.draggingHandle === "p1") {
            next.p1x = snap5(Math.max(0, Math.min(1, sb.p1x + rdx)));
            next.p1y = Math.max(minValY, Math.min(maxValY, snap5(sb.p1y + rdy)));
          } else {
            next.p2x = snap5(Math.max(0, Math.min(1, sb.p2x + rdx)));
            next.p2y = Math.max(minValY, Math.min(maxValY, snap5(sb.p2y + rdy)));
          }
        } else {
          if (appState.draggingHandle === "both") {
            const effDx = appState.dragAxisLock === "y" ? 0 : dx;
            const effDy = appState.dragAxisLock === "x" ? 0 : dy;
            const dirSign = isInvertedSpeed(sb) ? -1 : 1;
            next.p1x = snap5(Math.max(0, Math.min(1, sb.p1x + effDx * 0.85 + effDy * 0.50 * dirSign)));
            next.p2x = snap5(Math.max(0, Math.min(1, sb.p2x + effDx * 0.85 - effDy * 0.50 * dirSign)));
          } else if (appState.draggingHandle === "p1") {
            next.p1x = snap5(Math.max(0, Math.min(1, sb.p1x + dx * 1.15)));
            next.p1y = Math.max(0.0, Math.min(1.0, snap5(sb.p1y + dy * REL_SENS)));
          } else {
            next.p2x = snap5(Math.max(0, Math.min(1, sb.p2x + dx * 1.15)));
            next.p2y = Math.max(0.0, Math.min(1.0, snap5(sb.p2y - dy * REL_SENS)));
          }
        }
      }

      if (evt.ctrlKey || evt.metaKey) {
        const dxPx = Math.abs(evt.clientX - appState.dragStartClient.x);
        const dyPx = Math.abs(evt.clientY - appState.dragStartClient.y);
        if (!appState.dragAxisLock && (dxPx >= 4 || dyPx >= 4)) {
          appState.dragAxisLock = dxPx >= dyPx ? "x" : "y";
        }
        if (appState.dragAxisLock === "x") {
          if (appState.draggingHandle === "both") {
            next.p1y = sb.p1y;
            next.p2y = sb.p2y;
          } else if (appState.draggingHandle === "p1") {
            next.p1y = sb.p1y;
          } else {
            next.p2y = sb.p2y;
          }
        } else if (appState.dragAxisLock === "y") {
          if (appState.draggingHandle === "both" && isVal) {
            next.p1x = sb.p1x;
            next.p2x = sb.p2x;
          } else if (appState.draggingHandle === "p1") {
            next.p1x = sb.p1x;
          } else if (appState.draggingHandle === "p2") {
            next.p2x = sb.p2x;
          }
        }
      } else {
        appState.dragAxisLock = null;
      }

      if (!isVal && appState.speedBaselineLock) {
        if (isInvertedSpeed(sb)) {
          next.p1x = Math.max(0.01, Math.min(0.99, next.p1x));
          next.p2x = Math.max(0.01, Math.min(0.99, next.p2x));
          applyEqualTopLock(next);
        } else {
          next.p1y = 0.0;
          next.p2y = 1.0;
        }
      }

      if (evt.altKey) {
        if (appState.draggingHandle === "p1") {
          next.p2x = 1.0 - next.p1x;
          next.p2y = 1.0 - next.p1y;
        } else {
          next.p1x = 1.0 - next.p2x;
          next.p1y = 1.0 - next.p2y;
        }
      }

      // Instant 60fps local curve preview + single-in-flight RPC coalescing
      const localSampled = sampleBezierClient(next, appState.snapshot.view_mode, 128);
      renderCurvePage({
        ...appState.snapshot,
        bezier: next,
        sampled: localSampled,
        influence: {
          out_influence_pct: next.p1x * 100,
          in_influence_pct: (1 - next.p2x) * 100,
          out_y: next.p1y,
          in_y: next.p2y,
        },
        css_string: `cubic-bezier(${next.p1x.toFixed(2)}, ${next.p1y.toFixed(2)}, ${next.p2x.toFixed(2)}, ${next.p2y.toFixed(2)})`,
      });
      flushCurveDragRpc(next);
    });

    window.addEventListener("pointerup", async () => {
      pendingCurvePayload = null;
      pendingCustomPayload = null;
      if (appState.dragCustom && appState.snapshot) {
        const start = appState.dragStartCustom;
        const end = appState.snapshot.custom;
        appState.dragCustom = null;
        appState.dragBounds = null;
        appState.dragAxisLock = null;
        appState.dragStartClient = null;
        appState.dragStartPoint = null;
        appState.dragStartCustom = null;
        const snap = await rust.call("custom.commitDrag", "POST", "/api/custom/commit-drag", { start, end });
        applySnapshot(snap);
        if (snap.settings.auto_apply_on_release) {
          applyToAfterEffects();
        }
        return;
      }
      if (!appState.draggingHandle || !appState.snapshot) return;
      const start = appState.dragStartBezier;
      const end = appState.snapshot.bezier;
      appState.draggingHandle = null;
      appState.dragBounds = null;
      appState.dragMode = null;
      appState.dragAxisLock = null;
      appState.dragStartClient = null;
      appState.dragStartPoint = null;
      appState.dragStartBezier = null;
      const snap = await rust.call("curve.commitDrag", "POST", "/api/curve/commit-drag", { start, end });
      applySnapshot(snap);
      if (snap.settings.auto_apply_on_release) {
        applyToAfterEffects();
      }
    });

    // Influence % Numeric Edits + Vertical Drag & Wheel Scrubbing
    const setupInfluenceScrub = (cardId, inputEl, side) => {
      const cardEl = $(cardId);
      if (!cardEl || !inputEl) return;

      const commitTyped = async () => {
        const cleaned = String(inputEl.value).replace(/[^0-9.-]/g, "");
        const val = Math.max(0, Math.min(100, Number(cleaned)));
        if (Number.isFinite(val)) {
          const payload = side === "out" ? { out_pct: val } : { in_pct: val };
          const snap = await rust.call("curve.influence", "POST", "/api/curve/influence", payload);
          applySnapshot(snap, { animate: true });
          if (snap.settings.auto_apply_on_release) applyToAfterEffects();
        } else if (appState.snapshot) {
          renderCurvePage(appState.snapshot);
        }
      };

      inputEl.addEventListener("change", commitTyped);
      inputEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          inputEl.blur();
          commitTyped();
        }
      });

      cardEl.addEventListener(
        "wheel",
        async (e) => {
          e.preventDefault();
          if (!appState.snapshot) return;
          const step = e.shiftKey ? 5 : 2;
          const delta = e.deltaY < 0 ? step : -step;
          const curPct =
            side === "out"
              ? appState.snapshot.influence.out_influence_pct
              : appState.snapshot.influence.in_influence_pct;
          const nextPct = Math.max(0, Math.min(100, Math.round(curPct + delta)));
          const payload = side === "out" ? { out_pct: nextPct } : { in_pct: nextPct };
          const snap = await rust.call("curve.influence", "POST", "/api/curve/influence", payload);
          applySnapshot(snap, { animate: true });
        },
        { passive: false }
      );

      let scrubbing = null;
      cardEl.addEventListener("pointerdown", (e) => {
        if (!appState.snapshot || e.button !== 0) return;
        const startPct =
          side === "out"
            ? appState.snapshot.influence.out_influence_pct
            : appState.snapshot.influence.in_influence_pct;
        scrubbing = {
          startY: e.clientY,
          startPct,
          startBezier: { ...appState.snapshot.bezier },
          moved: false,
          pointerId: e.pointerId,
        };
      });

      window.addEventListener("pointermove", async (e) => {
        if (!scrubbing || !appState.snapshot) return;
        const dy = scrubbing.startY - e.clientY;
        if (!scrubbing.moved && Math.abs(dy) < 3) return;
        if (!scrubbing.moved) {
          scrubbing.moved = true;
          if (document.activeElement === inputEl) inputEl.blur();
          document.body.style.cursor = "ns-resize";
        }
        const divisor = e.shiftKey ? 1.5 : 3.0;
        const nextPct = Math.max(0, Math.min(100, Math.round(scrubbing.startPct + dy / divisor)));
        const b = { ...appState.snapshot.bezier, commit: false };
        if (side === "out") b.p1x = nextPct / 100.0;
        else b.p2x = 1.0 - nextPct / 100.0;
        if (appState.snapshot.view_mode === "spd" && appState.speedBaselineLock && isInvertedSpeed(b)) {
          b.p1x = Math.max(0.01, Math.min(0.99, b.p1x));
          b.p2x = Math.max(0.01, Math.min(0.99, b.p2x));
          applyEqualTopLock(b);
        }
        const snap = await rust.call("curve.set", "POST", "/api/curve", b);
        applySnapshot(snap);
      });

      window.addEventListener("pointerup", async () => {
        if (!scrubbing || !appState.snapshot) return;
        const info = scrubbing;
        scrubbing = null;
        document.body.style.cursor = "";
        if (!info.moved) return;
        const snap = await rust.call("curve.commitDrag", "POST", "/api/curve/commit-drag", {
          start: info.startBezier,
          end: appState.snapshot.bezier,
        });
        applySnapshot(snap);
        if (snap.settings.auto_apply_on_release) applyToAfterEffects();
      });
    };

    setupInfluenceScrub("card-out-scrub", el.inputOutInf, "out");
    setupInfluenceScrub("card-in-scrub", el.inputInInf, "in");

    // CSS Import / Copy & Engine Switch Popover
    el.btnCssPopover.addEventListener("click", () => {
      const willOpen = el.cssPopover.classList.contains("hidden");
      el.cssPopover.classList.toggle("hidden");
      el.cssPopover.classList.toggle("flex");
      if (willOpen) {
        el.cssPopover.classList.remove("gf-pop-enter");
        void el.cssPopover.offsetWidth;
        el.cssPopover.classList.add("gf-pop-enter");
      }
      requestAnimationFrame(() => {
        syncSvgViewBoxes();
        if (appState.snapshot) renderCurvePage(appState.snapshot);
      });
    });
    const setEngineMode = async (engine) => {
      const snap = await rust.call("mode.set", "POST", "/api/mode", { engine });
      el.cssPopover.classList.add("hidden");
      el.cssPopover.classList.remove("flex");
      requestAnimationFrame(() => {
        syncSvgViewBoxes();
        applySnapshot(snap);
      });
      setStatus(engine === "custom" ? "Switched to Custom Multi-Key Engine" : "Switched to 2-Key Bezier Engine");
    };
    if (el.btnEngineBezier) el.btnEngineBezier.addEventListener("click", () => setEngineMode("bezier"));
    if (el.btnEngineCustom) el.btnEngineCustom.addEventListener("click", () => setEngineMode("custom"));

    if (el.customSegList) {
      el.customSegList.addEventListener("click", async (e) => {
        const btn = e.target.closest("[data-focus-seg]");
        if (!btn) return;
        const segIdx = Number(btn.dataset.focusSeg);
        el.curveSvg.classList.remove("gf-graph-swap");
        void el.curveSvg.offsetWidth;
        el.curveSvg.classList.add("gf-graph-swap");
        const snap = await rust.call("mode.set", "POST", "/api/mode", { focus_segment: segIdx });
        applySnapshot(snap);
      });
    }
    if (el.btnCustomAdd) {
      el.btnCustomAdd.addEventListener("click", async () => {
        try {
          const snap = await rust.call("custom.insertNode", "POST", "/api/custom/insert-node", {});
          applySnapshot(snap);
          setStatus(`Added Node (${snap.custom.nodes.length} Keys)`);
        } catch (err) {
          setStatus(err.message, true);
        }
      });
    }
    if (el.btnCustomDel) {
      el.btnCustomDel.addEventListener("click", async () => {
        if (!appState.snapshot || !appState.snapshot.custom) return;
        const nodes = appState.snapshot.custom.nodes || [];
        if (nodes.length <= 2) return;
        const targetIdx = Math.max(1, Math.min(nodes.length - 2, appState.selectedCustomNode));
        try {
          const snap = await rust.call("custom.removeNode", "POST", "/api/custom/remove-node", { index: targetIdx });
          applySnapshot(snap);
          setStatus(`Removed node (${snap.custom.nodes.length} Keys)`);
        } catch (err) {
          setStatus(err.message, true);
        }
      });
    }
    el.btnImportCss.addEventListener("click", async () => {
      try {
        const snap = await rust.call("curve.importCss", "POST", "/api/curve/import-css", {
          input: el.inputCss.value,
        });
        applySnapshot(snap, { animate: true });
        el.cssPopover.classList.add("hidden");
        el.cssPopover.classList.remove("flex");
        setStatus("Imported Bezier coordinates");
      } catch (err) {
        setStatus(err.message, true);
      }
    });
    el.btnCopyCss.addEventListener("click", async () => {
      if (!appState.snapshot) return;
      const text = el.inputCss && el.inputCss.value ? el.inputCss.value : appState.snapshot.css_string;
      const ok = await copyTextToClipboard(text);
      setStatus(ok ? "Copied CSS cubic-bezier" : appState.snapshot.css_string);
    });

    // Direction + Commit Actions
    el.dirBtns.forEach((btn) =>
      btn.addEventListener("click", async () => {
        applySnapshot(await rust.call("mode.set", "POST", "/api/mode", { direction: btn.dataset.dir }));
      })
    );
    el.btnApply.addEventListener("click", (e) => applyToAfterEffects(directionFromModifiers(e)));
    el.btnReadAe.addEventListener("click", readFromAfterEffects);
    el.btnClearExpr.addEventListener("click", normalizeAeKeyframes);
    el.btnPlayMotion.addEventListener("click", togglePlayMotion);

    // Quick Save Star from Curve Page jumps cleanly or opens inline save on Presets
    el.btnQuickSave.addEventListener("click", () => {
      switchPage("presets");
      el.addPresetForm.classList.remove("hidden");
      el.addPresetForm.classList.add("flex");
      el.inputNewPresetName.focus();
    });

    // Quick Save Star on Parametric Page (saves active Elastic/Bounce/Wave/Ripple/Steps inline)
    const closeParamSaveForm = () => {
      if (!el.paramSaveForm) return;
      el.paramSaveForm.classList.add("hidden");
      el.paramSaveForm.classList.remove("flex");
    };
    const commitParamSave = async () => {
      if (!el.inputParamSaveName) return;
      try {
        const res = await rust.call("presets.add", "POST", "/api/presets/add", {
          name: el.inputParamSaveName.value,
          kind: "parametric",
        });
        el.inputParamSaveName.value = "";
        closeParamSaveForm();
        appState.selectedParamPresetId = null;
        applySnapshot(res.snapshot);
        renderParamWidePresets();
        setStatus(`Saved parametric preset "${res.created.name}"`);
        if (el.paramStatusLine) {
          const prev = el.paramStatusLine.textContent;
          el.paramStatusLine.textContent = `Saved preset "${res.created.name}"`;
          el.paramStatusLine.style.color = "#5CE052";
          setTimeout(() => {
            if (el.paramStatusLine) {
              el.paramStatusLine.style.color = "";
              if (appState.snapshot && appState.snapshot.parametric) {
                el.paramStatusLine.textContent = formatParamSetString(appState.snapshot.parametric);
              } else {
                el.paramStatusLine.textContent = prev;
              }
            }
          }, 2200);
        }
      } catch (err) {
        setStatus(err.message || "Failed saving parametric preset", true);
      }
    };
    if (el.btnParamSave && el.paramSaveForm && el.inputParamSaveName) {
      el.btnParamSave.addEventListener("click", () => {
        const willOpen = el.paramSaveForm.classList.contains("hidden");
        el.paramSaveForm.classList.toggle("hidden", !willOpen);
        el.paramSaveForm.classList.toggle("flex", willOpen);
        if (willOpen) {
          const pm = appState.snapshot && appState.snapshot.parametric;
          const kindTitle = pm && pm.kind ? pm.kind.charAt(0).toUpperCase() + pm.kind.slice(1) : "Parametric";
          const dirTitle = pm && pm.direction === "in" ? "In" : pm && pm.direction === "inout" ? "I/O" : "Out";
          el.inputParamSaveName.value = `${kindTitle} ${dirTitle}`;
          el.inputParamSaveName.focus();
          el.inputParamSaveName.select();
        }
      });
    }
    if (el.btnParamSaveCancel) el.btnParamSaveCancel.addEventListener("click", closeParamSaveForm);
    if (el.btnParamSaveConfirm) el.btnParamSaveConfirm.addEventListener("click", commitParamSave);
    if (el.inputParamSaveName) {
      el.inputParamSaveName.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commitParamSave();
        } else if (e.key === "Escape") {
          closeParamSaveForm();
        }
      });
    }

    // Presets Page Events
    el.btnAddPresetOpen.addEventListener("click", () => {
      const willOpen = el.addPresetForm.classList.contains("hidden");
      el.addPresetForm.classList.toggle("hidden");
      el.addPresetForm.classList.toggle("flex");
      if (willOpen) {
        el.addPresetForm.classList.remove("gf-pop-enter");
        void el.addPresetForm.offsetWidth;
        el.addPresetForm.classList.add("gf-pop-enter");
        el.inputNewPresetName.focus();
      }
    });
    el.btnSavePresetCancel.addEventListener("click", () => {
      el.addPresetForm.classList.add("hidden");
      el.addPresetForm.classList.remove("flex");
    });
    el.btnSavePresetConfirm.addEventListener("click", async () => {
      const res = await rust.call("presets.add", "POST", "/api/presets/add", {
        name: el.inputNewPresetName.value,
      });
      el.inputNewPresetName.value = "";
      el.addPresetForm.classList.add("hidden");
      el.addPresetForm.classList.remove("flex");
      applySnapshot(res.snapshot);
      setStatus(`Saved preset "${res.created.name}"`);
    });

    const handleSearch = (val) => {
      appState.search = val;
      el.inputSearchPresets.value = val;
      el.inputWideSearch.value = val;
      refreshFilteredPresets();
    };
    el.inputSearchPresets.addEventListener("input", (e) => handleSearch(e.target.value));
    el.inputWideSearch.addEventListener("input", (e) => handleSearch(e.target.value));

    el.presetTabBtns.forEach((btn) =>
      btn.addEventListener("click", () => {
        appState.presetTab = btn.dataset.ptab;
        appState.staggerPresets = true;
        el.presetTabBtns.forEach((b) => {
          const active = b.dataset.ptab === appState.presetTab;
          b.className = `ptab-btn mr-1 flex-1 h-full cursor-pointer rounded-[3px] text-[9px] ${active
              ? "gf-btn-active"
              : "gf-glass-inset text-[#CBD5E1] hover:text-white"
            }`;
        });
        refreshFilteredPresets();
        syncSegmentedIndicators();
      })
    );

    const handlePresetContainerClick = async (e) => {
      const clearBtn = e.target.closest("[data-clear-filter]");
      if (clearBtn) {
        appState.search = "";
        appState.presetTab = "all";
        el.inputSearchPresets.value = "";
        el.inputWideSearch.value = "";
        el.presetTabBtns.forEach((b) => {
          const active = b.dataset.ptab === "all";
          b.className = `ptab-btn mr-1 flex-1 h-full cursor-pointer rounded-[3px] text-[9px] ${active
              ? "gf-btn-active"
              : "gf-glass-inset text-[#CBD5E1] hover:text-white"
            }`;
        });
        refreshFilteredPresets();
        syncSegmentedIndicators();
        return;
      }

      const favBtn = e.target.closest("[data-fav-id]");
      if (favBtn) {
        e.stopPropagation();
        const res = await rust.call("presets.favorite", "POST", "/api/presets/favorite", {
          id: favBtn.dataset.favId,
        });
        applySnapshot(res.snapshot);
        return;
      }

      const delBtn = e.target.closest("[data-del-id]");
      if (delBtn) {
        e.stopPropagation();
        const snap = await rust.call("presets.delete", "POST", "/api/presets/delete", {
          id: delBtn.dataset.delId,
        });
        applySnapshot(snap);
        return;
      }

      const paramCard = e.target.closest("[data-param-preset-id]");
      if (paramCard) {
        const preset = PARAM_PRESETS.find((p) => p.id === paramCard.dataset.paramPresetId);
        if (!preset) return;
        appState.selectedParamPresetId = preset.id;
        if (el.paramSvg) {
          el.paramSvg.classList.remove("gf-graph-swap");
          void el.paramSvg.offsetWidth;
          el.paramSvg.classList.add("gf-graph-swap");
        }
        const patch = { kind: preset.kind, direction: preset.direction };
        if (preset.elastic) patch.elastic = preset.elastic;
        if (preset.bounce) patch.bounce = preset.bounce;
        if (preset.wave) patch.wave = preset.wave;
        if (preset.ripple) patch.ripple = preset.ripple;
        if (preset.steps) patch.steps = preset.steps;
        const snap = await rust.call("parametric.set", "POST", "/api/parametric", patch);
        applySnapshot(snap);
        renderParamWidePresets();
        if (snap.settings.auto_apply_preset) {
          await applyParametricToAfterEffects();
        } else {
          setStatus(`Selected ${preset.name}`);
        }
        return;
      }

      const card = e.target.closest("[data-preset-id]");
      if (card) {
        const presetId = card.dataset.presetId;
        const clickedPreset = (appState.snapshot?.presets || []).find((p) => p.id === presetId);
        const modDir = directionFromModifiers(e);
        appState.selectedParamPresetId = null;
        const snap = await rust.call("presets.apply", "POST", "/api/presets/apply", {
          id: presetId,
        });
        applySnapshot(snap, { animate: true });
        if (clickedPreset && clickedPreset.parametric) {
          switchPage("param");
          renderParamWidePresets();
          if (snap.settings.auto_apply_preset) {
            await applyParametricToAfterEffects();
          } else {
            setStatus(`Selected ${clickedPreset.name}`);
          }
          return;
        }
        if (modDir) {
          applyToAfterEffects(modDir);
        } else if (snap.settings.auto_apply_preset) {
          applyToAfterEffects();
        }
      }
    };

    const handlePresetContainerDblClick = async (e) => {
      const paramCard = e.target.closest("[data-param-preset-id]");
      if (paramCard) {
        const preset = PARAM_PRESETS.find((p) => p.id === paramCard.dataset.paramPresetId);
        if (!preset) return;
        appState.selectedParamPresetId = preset.id;
        if (el.paramSvg) {
          el.paramSvg.classList.remove("gf-graph-swap");
          void el.paramSvg.offsetWidth;
          el.paramSvg.classList.add("gf-graph-swap");
        }
        const patch = { kind: preset.kind, direction: preset.direction };
        if (preset.elastic) patch.elastic = preset.elastic;
        if (preset.bounce) patch.bounce = preset.bounce;
        if (preset.wave) patch.wave = preset.wave;
        if (preset.ripple) patch.ripple = preset.ripple;
        if (preset.steps) patch.steps = preset.steps;
        const snap = await rust.call("parametric.set", "POST", "/api/parametric", patch);
        applySnapshot(snap);
        renderParamWidePresets();
        await applyParametricToAfterEffects();
        return;
      }

      const card = e.target.closest("[data-preset-id]");
      if (!card) return;
      const presetId = card.dataset.presetId;
      const clickedPreset = (appState.snapshot?.presets || []).find((p) => p.id === presetId);
      appState.selectedParamPresetId = null;
      const snap = await rust.call("presets.apply", "POST", "/api/presets/apply", {
        id: presetId,
      });
      applySnapshot(snap, { animate: true });
      if (clickedPreset && clickedPreset.parametric) {
        switchPage("param");
        renderParamWidePresets();
        await applyParametricToAfterEffects();
      } else {
        switchPage("curve");
        applyToAfterEffects();
      }
    };

    el.presetGrid.addEventListener("click", handlePresetContainerClick);
    el.presetGrid.addEventListener("dblclick", handlePresetContainerDblClick);
    el.widePresetGrid.addEventListener("click", handlePresetContainerClick);
    el.widePresetGrid.addEventListener("dblclick", handlePresetContainerDblClick);

    // Category filter dropdowns
    [el.selectPresetCategory, el.selectWideCategory].forEach((sel) => {
      if (!sel) return;
      sel.addEventListener("change", (e) => {
        appState.presetCategory = e.target.value || "";
        [el.selectPresetCategory, el.selectWideCategory].forEach((other) => {
          if (other && other !== sel) other.value = appState.presetCategory;
        });
        syncGlassSelects();
        appState.lastPresetSig = "";
        refreshFilteredPresets();
      });
    });

    // Right-Click Preset Context Menu
    let ctxPresetId = null;
    const closePresetContextMenu = () => {
      if (!el.presetContextMenu) return;
      el.presetContextMenu.classList.add("hidden");
      if (el.ctxRenameRow) {
        el.ctxRenameRow.classList.add("hidden");
        el.ctxRenameRow.classList.remove("flex");
      }
      if (el.ctxCategoryPanel) el.ctxCategoryPanel.classList.add("hidden");
      ctxPresetId = null;
    };

    const populateCtxCategoryList = (currentCat) => {
      if (!el.ctxCategoryList) return;
      const cats = Array.from(
        new Set((appState.snapshot?.presets || []).map((p) => p.category).filter(Boolean))
      ).sort((a, b) => a.localeCompare(b));
      const items = [
        `<button data-ctx-cat="" class="flex w-full cursor-pointer items-center justify-between rounded-[3px] px-1.5 py-1 text-left text-[9px] hover:bg-white/10 ${!currentCat ? "text-[#38BDF8] font-semibold" : "text-[#CBD5E1]"
        }"><span>Uncategorized</span>${!currentCat ? "<span>✓</span>" : ""}</button>`,
        ...cats.map(
          (c) =>
            `<button data-ctx-cat="${escapeHtml(c)}" class="flex w-full cursor-pointer items-center justify-between rounded-[3px] px-1.5 py-1 text-left text-[9px] hover:bg-white/10 ${currentCat === c ? "text-[#38BDF8] font-semibold" : "text-[#CBD5E1]"
            }"><span class="truncate">${escapeHtml(c)}</span>${currentCat === c ? "<span>✓</span>" : ""}</button>`
        ),
      ];
      el.ctxCategoryList.innerHTML = items.join("");
    };

    const openPresetContextMenu = (e) => {
      const card = e.target.closest("[data-preset-id]");
      if (!card || !el.presetContextMenu) return;
      e.preventDefault();
      e.stopPropagation();
      const presetId = card.dataset.presetId;
      const preset = (appState.snapshot?.presets || []).find((p) => p.id === presetId);
      if (!preset) return;
      ctxPresetId = presetId;
      if (el.ctxPresetDot) el.ctxPresetDot.style.background = preset.accent_hex;
      if (el.ctxPresetName) el.ctxPresetName.textContent = preset.name;
      if (el.ctxFavLabel) {
        el.ctxFavLabel.textContent = preset.is_favorite ? "Remove from Favorites" : "Add to Favorites";
      }
      if (el.ctxBtnRemove) {
        el.ctxBtnRemove.disabled = Boolean(preset.is_builtin);
        el.ctxBtnRemove.title = preset.is_builtin ? "Built-in presets cannot be removed" : "Remove preset";
      }
      if (el.ctxRenameRow) {
        el.ctxRenameRow.classList.add("hidden");
        el.ctxRenameRow.classList.remove("flex");
      }
      if (el.ctxCategoryPanel) el.ctxCategoryPanel.classList.add("hidden");

      el.presetContextMenu.classList.remove("hidden");
      const menuW = el.presetContextMenu.offsetWidth || 190;
      const menuH = el.presetContextMenu.offsetHeight || 260;
      const left = Math.max(4, Math.min(window.innerWidth - menuW - 4, e.clientX));
      const top = Math.max(4, Math.min(window.innerHeight - menuH - 4, e.clientY));
      el.presetContextMenu.style.left = `${left}px`;
      el.presetContextMenu.style.top = `${top}px`;
    };

    el.presetGrid.addEventListener("contextmenu", openPresetContextMenu);
    el.widePresetGrid.addEventListener("contextmenu", openPresetContextMenu);

    // Drag-and-Drop Reorder for Preset Cards
    let draggedPresetId = null;
    const clearPresetDropTargets = () => {
      document.querySelectorAll(".preset-card.is-drop-target").forEach((elCard) => {
        elCard.classList.remove("is-drop-target");
      });
    };

    const bindPresetDragDrop = (gridEl) => {
      if (!gridEl) return;
      gridEl.addEventListener("dragstart", (e) => {
        const card = e.target.closest(".preset-card[data-preset-id]");
        if (!card) return;
        draggedPresetId = card.dataset.presetId;
        closePresetContextMenu();
        card.classList.add("is-dragging-preset");
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", draggedPresetId);
        }
      });

      gridEl.addEventListener("dragover", (e) => {
        if (!draggedPresetId) return;
        const card = e.target.closest(".preset-card[data-preset-id]");
        if (!card) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
        if (card.dataset.presetId !== draggedPresetId) {
          clearPresetDropTargets();
          card.classList.add("is-drop-target");
        }
      });

      gridEl.addEventListener("dragleave", (e) => {
        const card = e.target.closest(".preset-card[data-preset-id]");
        if (card && !card.contains(e.relatedTarget)) {
          card.classList.remove("is-drop-target");
        }
      });

      gridEl.addEventListener("drop", async (e) => {
        if (!draggedPresetId) return;
        const card = e.target.closest(".preset-card[data-preset-id]");
        clearPresetDropTargets();
        const srcId = draggedPresetId;
        draggedPresetId = null;
        if (!card || card.dataset.presetId === srcId) return;
        e.preventDefault();
        const snap = await rust.call("presets.reorder", "POST", "/api/presets/reorder", {
          drag_id: srcId,
          target_id: card.dataset.presetId,
        });
        applySnapshot(snap);
      });

      gridEl.addEventListener("dragend", () => {
        draggedPresetId = null;
        clearPresetDropTargets();
        document.querySelectorAll(".preset-card.is-dragging-preset").forEach((elCard) => {
          elCard.classList.remove("is-dragging-preset");
        });
      });
    };

    bindPresetDragDrop(el.presetGrid);
    bindPresetDragDrop(el.widePresetGrid);

    // Floating Preset Hover Preview Panel + Live Motion Animation
    let previewShowTimer = null;
    let previewHideTimer = null;
    let previewAnimId = null;
    let activePreviewPreset = null;
    let previewBounds = { minY: 0, span: 1 };

    const evalPresetCurveAt = (preset, t) => {
      if (!preset) return t;
      if (preset.parametric) return evalParamPresetOut(preset.parametric, t);
      if (preset.kind) return evalParamPresetOut(preset, t);
      if (preset.custom && preset.custom.nodes && preset.custom.nodes.length >= 2) {
        const nodes = preset.custom.nodes;
        const segs = preset.custom.segments || [];
        for (let s = 0; s < nodes.length - 1; s++) {
          const n0 = nodes[s];
          const n1 = nodes[s + 1];
          if (t <= n1.x || s === nodes.length - 2) {
            const dx = Math.max(1e-6, n1.x - n0.x);
            const u = Math.max(0, Math.min(1, (t - n0.x) / dx));
            const bez = (segs[s] && segs[s].bezier) || { p1x: 0.42, p1y: 0, p2x: 0.58, p2y: 1 };
            return n0.y + (n1.y - n0.y) * evalBezierClient(bez, u);
          }
        }
      }
      if (preset.bezier) return evalBezierClient(preset.bezier, t);
      return t;
    };

    const stopPreviewAnim = () => {
      if (previewAnimId) {
        cancelAnimationFrame(previewAnimId);
        previewAnimId = null;
      }
    };

    const startPreviewAnim = () => {
      stopPreviewAnim();
      if (prefersReducedMotion() || isLowResourceMode()) return;
      const start = performance.now();
      const tick = (now) => {
        if (!activePreviewPreset || !el.presetHoverPreview || !el.presetHoverPreview.classList.contains("is-visible")) {
          previewAnimId = null;
          return;
        }
        const cycle = ((now - start) % 1400) / 1400;
        const t = cycle < 0.78 ? cycle / 0.78 : 1;
        const y = evalPresetCurveAt(activePreviewPreset, t);
        const sx = 12 + t * 96;
        const yNorm = (y - previewBounds.minY) / previewBounds.span;
        const sy = 108 - yNorm * 96;
        if (el.previewPlayDot) {
          el.previewPlayDot.setAttribute("cx", sx.toFixed(1));
          el.previewPlayDot.setAttribute("cy", sy.toFixed(1));
        }
        if (el.previewMotionDot) {
          const pct = Math.max(2, Math.min(90, 8 + y * 76));
          el.previewMotionDot.style.bottom = `${pct.toFixed(1)}%`;
        }
        previewAnimId = requestAnimationFrame(tick);
      };
      previewAnimId = requestAnimationFrame(tick);
    };

    const hidePresetHoverPreview = (immediate = false) => {
      clearTimeout(previewShowTimer);
      clearTimeout(previewHideTimer);
      if (!el.presetHoverPreview) return;
      if (immediate) {
        el.presetHoverPreview.classList.remove("is-visible");
        activePreviewPreset = null;
        stopPreviewAnim();
        return;
      }
      previewHideTimer = setTimeout(() => {
        if (el.presetHoverPreview) el.presetHoverPreview.classList.remove("is-visible");
        activePreviewPreset = null;
        stopPreviewAnim();
      }, 65);
    };

    const renderPreviewContent = (preset) => {
      if (!el.presetHoverPreview) return;
      const accent = preset.accent_hex || preset.accent || "#E5ECF6";
      if (el.previewDot) el.previewDot.style.background = accent;
      if (el.previewName) el.previewName.textContent = preset.name || "Preset";
      if (el.previewCategory) {
        if (preset.category) {
          el.previewCategory.textContent = preset.category;
          el.previewCategory.classList.remove("hidden");
        } else {
          el.previewCategory.classList.add("hidden");
        }
      }
      if (el.previewTag) {
        el.previewTag.textContent = preset.tag || (preset.kind ? `${preset.kind} · ${preset.direction || "out"}` : "");
      }
      if (el.previewMeta) {
        if (preset.custom) {
          el.previewMeta.textContent = `${preset.custom.nodes.length} keys`;
        } else if (preset.parametric || preset.kind) {
          el.previewMeta.textContent = "Parametric";
        } else if (preset.bezier) {
          const b = preset.bezier;
          el.previewMeta.textContent = `${b.p1x.toFixed(2)}, ${b.p1y.toFixed(2)}, ${b.p2x.toFixed(2)}, ${b.p2y.toFixed(2)}`;
        } else {
          el.previewMeta.textContent = "";
        }
      }
      if (el.previewGradTop) el.previewGradTop.setAttribute("stop-color", accent);
      if (el.previewGradBot) el.previewGradBot.setAttribute("stop-color", accent);
      if (el.previewPath) el.previewPath.setAttribute("stroke", accent);
      if (el.previewPlayDot) el.previewPlayDot.setAttribute("stroke", accent);
      if (el.previewMotionDot) el.previewMotionDot.style.background = accent;

      const samples = [];
      for (let i = 0; i <= 40; i++) {
        const t = i / 40;
        samples.push({ t, y: evalPresetCurveAt(preset, t) });
      }
      let minY = Math.min(0, ...samples.map((s) => s.y));
      let maxY = Math.max(1, ...samples.map((s) => s.y));
      if (!preset.parametric && !preset.kind && !preset.custom && preset.bezier) {
        minY = Math.min(minY, preset.bezier.p1y, preset.bezier.p2y);
        maxY = Math.max(maxY, preset.bezier.p1y, preset.bezier.p2y);
      }
      const span = Math.max(0.5, maxY - minY);
      previewBounds = { minY, span };

      const linePts = samples.map((s, idx) => {
        const sx = (12 + s.t * 96).toFixed(1);
        const sy = (108 - ((s.y - minY) / span) * 96).toFixed(1);
        return `${idx === 0 ? "M" : "L"}${sx} ${sy}`;
      });
      const baseY = (108 - ((0 - minY) / span) * 96).toFixed(1);
      if (el.previewPath) el.previewPath.setAttribute("d", linePts.join(" "));
      if (el.previewArea) {
        el.previewArea.setAttribute("d", `${linePts.join(" ")} L108 ${baseY} L12 ${baseY} Z`);
      }

      if (el.previewHandles) {
        if (!preset.parametric && !preset.kind && !preset.custom && preset.bezier) {
          const b = preset.bezier;
          const p1x = (12 + b.p1x * 96).toFixed(1);
          const p1y = (108 - ((b.p1y - minY) / span) * 96).toFixed(1);
          const p2x = (12 + b.p2x * 96).toFixed(1);
          const p2y = (108 - ((b.p2y - minY) / span) * 96).toFixed(1);
          const y0 = (108 - ((0 - minY) / span) * 96).toFixed(1);
          const y1 = (108 - ((1 - minY) / span) * 96).toFixed(1);
          el.previewHandles.innerHTML =
            `<line x1="12" y1="${y0}" x2="${p1x}" y2="${p1y}" stroke="rgba(255,255,255,0.28)" stroke-width="1"/>` +
            `<line x1="108" y1="${y1}" x2="${p2x}" y2="${p2y}" stroke="rgba(255,255,255,0.28)" stroke-width="1"/>` +
            `<circle cx="${p1x}" cy="${p1y}" r="2.4" fill="#F5B82E"/>` +
            `<circle cx="${p2x}" cy="${p2y}" r="2.4" fill="#F5B82E"/>`;
        } else {
          el.previewHandles.innerHTML = "";
        }
      }
    };

    const positionPreviewPanel = (card) => {
      if (!el.presetHoverPreview || !card) return;
      const rect = card.getBoundingClientRect();
      const pw = el.presetHoverPreview.offsetWidth || 168;
      const ph = el.presetHoverPreview.offsetHeight || 184;
      let left = 0;
      let top = 0;
      let origin = "center center";

      const dockAttr = el.root.getAttribute("data-preset-dock");
      const inOverlayDock =
        el.widePresetsDock &&
        el.widePresetsDock.contains(card) &&
        (dockAttr === "hover" || dockAttr === "rightclick");
      const dockRect = inOverlayDock ? el.widePresetsDock.getBoundingClientRect() : null;

      if (dockRect && dockRect.left - pw - 8 >= 4) {
        left = dockRect.left - pw - 6;
        top = Math.max(6, Math.min(window.innerHeight - ph - 6, rect.top + rect.height / 2 - ph / 2));
        origin = "right center";
      } else if (dockRect && dockRect.right + pw + 8 <= window.innerWidth) {
        left = dockRect.right + 6;
        top = Math.max(6, Math.min(window.innerHeight - ph - 6, rect.top + rect.height / 2 - ph / 2));
        origin = "left center";
      } else if (rect.left - pw - 10 >= 4) {
        left = rect.left - pw - 8;
        top = Math.max(6, Math.min(window.innerHeight - ph - 6, rect.top + rect.height / 2 - ph / 2));
        origin = "right center";
      } else if (rect.bottom + ph + 10 <= window.innerHeight) {
        left = Math.max(6, Math.min(window.innerWidth - pw - 6, rect.left + rect.width / 2 - pw / 2));
        top = rect.bottom + 8;
        origin = "top center";
      } else if (rect.top - ph - 10 >= 4) {
        left = Math.max(6, Math.min(window.innerWidth - pw - 6, rect.left + rect.width / 2 - pw / 2));
        top = rect.top - ph - 8;
        origin = "bottom center";
      } else {
        left = Math.max(6, Math.min(window.innerWidth - pw - 6, rect.right + 8));
        top = Math.max(6, Math.min(window.innerHeight - ph - 6, rect.top));
        origin = "left center";
      }
      el.presetHoverPreview.style.left = `${Math.round(left)}px`;
      el.presetHoverPreview.style.top = `${Math.round(top)}px`;
      el.presetHoverPreview.style.transformOrigin = origin;
    };

    const bindPresetHoverPreview = (gridEl) => {
      if (!gridEl || !el.presetHoverPreview) return;
      gridEl.addEventListener("pointerover", (e) => {
        if (draggedPresetId) return;
        if (el.presetContextMenu && !el.presetContextMenu.classList.contains("hidden")) return;
        if (e.target.closest("[data-fav-id], [data-del-id]")) return;
        const card = e.target.closest("[data-preset-id], [data-param-preset-id]");
        if (!card) return;
        const presetId = card.dataset.presetId || card.dataset.paramPresetId;
        const preset = card.dataset.presetId
          ? (appState.snapshot?.presets || []).find((p) => p.id === presetId)
          : PARAM_PRESETS.find((p) => p.id === presetId);
        if (!preset) return;

        clearTimeout(previewHideTimer);
        clearTimeout(previewShowTimer);

        const showNow = () => {
          activePreviewPreset = preset;
          renderPreviewContent(preset);
          positionPreviewPanel(card);
          el.presetHoverPreview.classList.add("is-visible");
          startPreviewAnim();
        };

        if (el.presetHoverPreview.classList.contains("is-visible")) {
          showNow();
        } else {
          previewShowTimer = setTimeout(showNow, 110);
        }
      });

      gridEl.addEventListener("pointerleave", () => hidePresetHoverPreview(false));
      gridEl.addEventListener("scroll", () => hidePresetHoverPreview(true));
      gridEl.addEventListener("pointerdown", () => hidePresetHoverPreview(true));
    };

    bindPresetHoverPreview(el.presetGrid);
    bindPresetHoverPreview(el.widePresetGrid);

    // ── Wallpaper Drag & Drop, Sliders, Match Color & 6-Slot History ──
    const WP_STORAGE_KEY = "gf_wallpaper_state_v1";
    const WP_MAX_ITEMS = 6;
    const LIVE_WP_COLORS = {
      aurora: { accentHex: "#38BDF8", accentHoverHex: "#60CCF9", graphHex: "#38BDF8" },
      nebula: { accentHex: "#F43F5E", accentHoverHex: "#FB7185", graphHex: "#FB7185" },
      grid: { accentHex: "#22D3EE", accentHoverHex: "#67E8F9", graphHex: "#22D3EE" },
    };
    const liveWpBtns = Array.from(document.querySelectorAll("[data-live-wp]"));
    let wpState = {
      activeId: null,
      livePreset: null,
      items: [],
      zoom: 100,
      posX: 0,
      posY: 0,
      opacity: 48,
      matchedColors: null,
    };

    try {
      const savedWp = JSON.parse(localStorage.getItem(WP_STORAGE_KEY) || "null");
      if (savedWp && Array.isArray(savedWp.items)) {
        wpState = { ...wpState, ...savedWp };
      }
    } catch (_) { }

    const saveWpState = () => {
      try {
        localStorage.setItem(WP_STORAGE_KEY, JSON.stringify(wpState));
      } catch (_) {
        setStatus("Storage full — remove an old wallpaper", true);
      }
    };

    const getActiveWpItem = () =>
      wpState.items.find((it) => it.id === wpState.activeId) || null;

    const hexToRgbTuple = (hex) => {
      const clean = (hex || "").replace("#", "");
      if (clean.length !== 6) return [20, 29, 44];
      const n = parseInt(clean, 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    };

    const hslToRgb = (h, s, l) => {
      s /= 100;
      l /= 100;
      const k = (n) => (n + h / 30) % 12;
      const a = s * Math.min(l, 1 - l);
      const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
      return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
    };

    const rgbToHex = (r, g, b) =>
      `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;

    const rgbToHsl = (r, g, b) => {
      r /= 255;
      g /= 255;
      b /= 255;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      let h = 0;
      let s = 0;
      const l = (max + min) / 2;
      if (max !== min) {
        const d = max - min;
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        switch (max) {
          case r:
            h = (g - b) / d + (g < b ? 6 : 0);
            break;
          case g:
            h = (b - r) / d + 2;
            break;
          case b:
            h = (r - g) / d + 4;
            break;
        }
        h /= 6;
      }
      return { h: Math.round(h * 360), s: Math.round(s * 100), l: Math.round(l * 100) };
    };

    const applyMatchedColorCss = (colors) => {
      const rootStyle = document.documentElement.style;
      const glowBlue = el.root.querySelector(".gf-glow-blue");
      const glowTeal = el.root.querySelector(".gf-glow-teal");
      const graphHex = (colors && colors.graphHex) ? colors.graphHex : "#38bdf8";
      themeGraphColor = graphHex;
      rootStyle.setProperty("--gf-graph-color", graphHex);
      document.querySelectorAll("#curve-svg defs stop, #param-svg defs stop").forEach((st) => {
        st.setAttribute("stop-color", graphHex);
      });

      if (colors && colors.accentHex) {
        const [ar, ag, ab] = hexToRgbTuple(colors.accentHex);
        const [hr, hg, hb] = hexToRgbTuple(colors.accentHoverHex || colors.accentHex);
        rootStyle.setProperty("--gf-accent", colors.accentHex);
        rootStyle.setProperty("--gf-accent-hover", rgbToHex(hr, hg, hb));
        rootStyle.setProperty("--gf-accent-fg", getContrastInk(colors.accentHex));
        rootStyle.setProperty("--gf-accent-soft", `rgba(${ar}, ${ag}, ${ab}, 0.22)`);
        rootStyle.setProperty("--gf-accent-glass", `rgba(${ar}, ${ag}, ${ab}, 0.34)`);
        rootStyle.setProperty("--gf-accent-glass-hover", `rgba(${ar}, ${ag}, ${ab}, 0.48)`);
        rootStyle.setProperty("--gf-accent-border", `rgba(${ar}, ${ag}, ${ab}, 0.48)`);
        if (colors.cardRgb) rootStyle.setProperty("--gf-card-rgb", colors.cardRgb);
        if (colors.insetRgb) rootStyle.setProperty("--gf-inset-rgb", colors.insetRgb);
        if (colors.railRgb) rootStyle.setProperty("--gf-rail-rgb", colors.railRgb);
        if (glowBlue) glowBlue.style.background = `radial-gradient(circle, rgba(${ar},${ag},${ab},0.35) 0%, transparent 70%)`;
        if (glowTeal) glowTeal.style.background = `radial-gradient(circle, rgba(${ar},${ag},${ab},0.25) 0%, transparent 70%)`;
        if (el.btnWpMatchColor) {
          el.btnWpMatchColor.style.borderColor = colors.accentHex;
          el.btnWpMatchColor.style.color = colors.accentHex;
        }
      } else {
        rootStyle.removeProperty("--gf-accent");
        rootStyle.removeProperty("--gf-accent-hover");
        rootStyle.removeProperty("--gf-accent-fg");
        rootStyle.removeProperty("--gf-accent-soft");
        rootStyle.removeProperty("--gf-accent-glass");
        rootStyle.removeProperty("--gf-accent-glass-hover");
        rootStyle.removeProperty("--gf-accent-border");
        rootStyle.removeProperty("--gf-card-rgb");
        rootStyle.removeProperty("--gf-inset-rgb");
        rootStyle.removeProperty("--gf-rail-rgb");
        if (glowBlue) glowBlue.style.background = "";
        if (glowTeal) glowTeal.style.background = "";
        if (el.btnWpMatchColor) {
          el.btnWpMatchColor.style.borderColor = "";
          el.btnWpMatchColor.style.color = "";
        }
      }
      syncManualColorInputs(colors);
      if (appState.snapshot) {
        renderCurvePage(appState.snapshot);
        renderParametricPage(appState.snapshot);
      }
    };

    const syncManualColorInputs = (colors) => {
      const accHex = (colors && colors.accentHex) ? colors.accentHex : "#2589ff";
      const cardRgbStr = (colors && colors.cardRgb) ? colors.cardRgb : "20, 29, 44";
      const [cr, cg, cb] = cardRgbStr.split(",").map((v) => Number(v.trim()) || 0);
      const cardHex = rgbToHex(cr, cg, cb);
      const graphHex = (colors && colors.graphHex) ? colors.graphHex : "#38bdf8";
      if (el.cfgAccentColor) el.cfgAccentColor.value = accHex;
      if (el.cfgAccentHex) el.cfgAccentHex.textContent = accHex.toUpperCase();
      if (el.cfgCardColor) el.cfgCardColor.value = cardHex;
      if (el.cfgCardHex) el.cfgCardHex.textContent = cardHex.toUpperCase();
      if (el.cfgGraphColor) el.cfgGraphColor.value = graphHex;
      if (el.cfgGraphHex) el.cfgGraphHex.textContent = graphHex.toUpperCase();
    };

    const syncWpControls = () => {
      if (el.wpZoom) el.wpZoom.value = String(wpState.zoom);
      if (el.wpZoomVal) el.wpZoomVal.textContent = `${wpState.zoom}%`;
      if (el.wpPosX) el.wpPosX.value = String(wpState.posX);
      if (el.wpPosXVal) el.wpPosXVal.textContent = String(wpState.posX);
      if (el.wpPosY) el.wpPosY.value = String(wpState.posY);
      if (el.wpPosYVal) el.wpPosYVal.textContent = String(wpState.posY);
      if (el.wpOpacity) el.wpOpacity.value = String(wpState.opacity ?? 48);
      if (el.wpOpacityVal) el.wpOpacityVal.textContent = `${wpState.opacity ?? 48}%`;
    };

    const ensureWpImg = () => {
      if (!el.wallpaperLayer) return null;
      let img = el.wallpaperLayer.querySelector("#gf-wallpaper-img");
      if (!img) {
        img = document.createElement("img");
        img.id = "gf-wallpaper-img";
        img.alt = "";
        img.className = "pointer-events-none select-none";
        el.wallpaperLayer.appendChild(img);
      }
      return img;
    };

    const ensureWpVideo = () => {
      if (!el.wallpaperLayer) return null;
      let vid = el.wallpaperLayer.querySelector("#gf-wallpaper-video");
      if (!vid) {
        vid = document.createElement("video");
        vid.id = "gf-wallpaper-video";
        vid.autoplay = true;
        vid.loop = true;
        vid.muted = true;
        vid.setAttribute("muted", "");
        vid.setAttribute("autoplay", "");
        vid.setAttribute("loop", "");
        vid.playsInline = true;
        vid.disablePictureInPicture = true;
        vid.preload = "auto";
        vid.className = "pointer-events-none select-none";
        vid.onerror = () => {
          setStatus("Video codec unsupported (re-drop file to optimize)", true);
        };
        el.wallpaperLayer.appendChild(vid);
      }
      return vid;
    };

    const pauseWpVideo = () => {
      const vid = el.wallpaperLayer ? el.wallpaperLayer.querySelector("#gf-wallpaper-video") : null;
      if (vid && !vid.paused) vid.pause();
    };

    const resumeWpVideo = () => {
      const vid = el.wallpaperLayer ? el.wallpaperLayer.querySelector("#gf-wallpaper-video") : null;
      if (!vid) return;
      if (isLowResourceMode() || document.hidden) {
        if (!vid.paused) vid.pause();
        return;
      }
      if (vid.paused) {
        vid.play().catch(() => { });
      }
    };

    syncWallpaperPlayback = () => {
      const vid = el.wallpaperLayer ? el.wallpaperLayer.querySelector("#gf-wallpaper-video") : null;
      if (!vid) return;
      if (isLowResourceMode() || document.hidden) {
        if (!vid.paused) vid.pause();
      } else if (vid.paused) {
        vid.play().catch(() => { });
      }
    };

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) pauseWpVideo();
      else resumeWpVideo();
    });

    const updateWpImgTransform = () => {
      const layer = el.wallpaperLayer;
      const vid = layer ? layer.querySelector("#gf-wallpaper-video") : null;
      const img = layer ? layer.querySelector("#gf-wallpaper-img") : null;
      const media = vid && !vid.classList.contains("hidden") ? vid : img;
      if (!layer || !media || media.classList.contains("hidden")) return;
      const ctnW = layer.offsetWidth;
      const ctnH = layer.offsetHeight;
      const mediaW = media.tagName === "VIDEO" ? media.videoWidth : media.naturalWidth;
      const mediaH = media.tagName === "VIDEO" ? media.videoHeight : media.naturalHeight;
      if (!mediaW || !mediaH) return;
      if (!ctnW || !ctnH) {
        requestAnimationFrame(updateWpImgTransform);
        return;
      }
      const fitScale = Math.max(ctnW / mediaW, ctnH / mediaH);
      const finalScale = fitScale * (wpState.zoom / 100);
      media.style.width = `${mediaW}px`;
      media.style.height = `${mediaH}px`;
      media.style.transform = `translate(-50%, -50%) translate(${wpState.posX}px, ${wpState.posY}px) scale(${finalScale.toFixed(4)})`;
    };

    const syncLiveWpButtons = () => {
      const currentKey = getActiveWpItem() ? null : wpState.livePreset || "default";
      liveWpBtns.forEach((btn) => {
        btn.classList.toggle("is-active", btn.dataset.liveWp === currentKey);
      });
    };

    const ensureLiveScene = (sceneKey) => {
      if (!el.wallpaperLayer) return;
      let scene = el.wallpaperLayer.querySelector(".gf-live-scene");
      if (!scene || scene.dataset.scene !== sceneKey) {
        if (scene) scene.remove();
        scene = document.createElement("div");
        scene.className = "gf-live-scene";
        scene.dataset.scene = sceneKey;
        if (sceneKey === "aurora") {
          scene.innerHTML = `<div class="gf-live-layer gf-aurora-a"></div><div class="gf-live-layer gf-aurora-b"></div><div class="gf-live-layer gf-aurora-c"></div>`;
        } else if (sceneKey === "nebula") {
          scene.innerHTML = `<div class="gf-live-layer gf-nebula-a"></div><div class="gf-live-layer gf-nebula-b"></div><div class="gf-live-layer gf-nebula-sweep"></div>`;
        } else if (sceneKey === "grid") {
          scene.innerHTML = `<div class="gf-live-layer gf-grid-mesh"></div><div class="gf-live-layer gf-grid-orb"></div><div class="gf-live-layer gf-grid-scan"></div>`;
        }
        el.wallpaperLayer.appendChild(scene);
      }
    };

    const renderWallpaperLayer = () => {
      const active = getActiveWpItem();
      document.documentElement.style.setProperty("--gf-wp-opacity", ((wpState.opacity ?? 48) / 100).toFixed(2));
      const isVideoActive = Boolean(active && active.kind === "video" && active.videoUrl);
      el.root.classList.toggle("is-video-wp", isVideoActive);
      if (el.wallpaperLayer) {
        if (isVideoActive) {
          const oldScene = el.wallpaperLayer.querySelector(".gf-live-scene");
          if (oldScene) oldScene.remove();
          const oldImg = el.wallpaperLayer.querySelector("#gf-wallpaper-img");
          if (oldImg) oldImg.remove();
          const vid = ensureWpVideo();
          vid.preload = isLowResourceMode() ? "metadata" : "auto";
          vid.classList.remove("hidden");
          vid.onloadedmetadata = updateWpImgTransform;
          vid.oncanplay = () => {
            if (isLowResourceMode() || document.hidden) {
              if (!vid.paused) vid.pause();
            } else if (vid.paused) {
              vid.play().catch(() => { });
            }
          };
          if (vid.src !== active.videoUrl) {
            vid.src = active.videoUrl;
            vid.load();
            if (!isLowResourceMode() && !document.hidden) vid.play().catch(() => { });
          } else {
            if (isLowResourceMode() || document.hidden) {
              if (!vid.paused) vid.pause();
            } else if (vid.paused) {
              vid.play().catch(() => { });
            }
            updateWpImgTransform();
          }
          el.wallpaperLayer.classList.add("is-active");
        } else if (active && active.dataUrl) {
          const oldScene = el.wallpaperLayer.querySelector(".gf-live-scene");
          if (oldScene) oldScene.remove();
          const oldVid = el.wallpaperLayer.querySelector("#gf-wallpaper-video");
          if (oldVid) { oldVid.pause(); oldVid.remove(); }
          const img = ensureWpImg();
          img.classList.remove("hidden");
          img.onload = updateWpImgTransform;
          if (img.src !== active.dataUrl) {
            img.src = active.dataUrl;
          } else {
            updateWpImgTransform();
          }
          el.wallpaperLayer.classList.add("is-active");
        } else if (wpState.livePreset && LIVE_WP_COLORS[wpState.livePreset]) {
          const oldImg = el.wallpaperLayer.querySelector("#gf-wallpaper-img");
          if (oldImg) oldImg.remove();
          const oldVid = el.wallpaperLayer.querySelector("#gf-wallpaper-video");
          if (oldVid) { oldVid.pause(); oldVid.remove(); }
          ensureLiveScene(wpState.livePreset);
          el.wallpaperLayer.classList.add("is-active");
        } else {
          el.wallpaperLayer.classList.remove("is-active");
          const img = el.wallpaperLayer.querySelector("#gf-wallpaper-img");
          if (img) img.remove();
          const oldVid = el.wallpaperLayer.querySelector("#gf-wallpaper-video");
          if (oldVid) { oldVid.pause(); oldVid.remove(); }
          const oldScene = el.wallpaperLayer.querySelector(".gf-live-scene");
          if (oldScene) oldScene.remove();
        }
      }
      if (el.btnWpClear) {
        el.btnWpClear.classList.toggle("hidden", !active && !wpState.livePreset);
      }
      syncLiveWpButtons();
      applyMatchedColorCss(wpState.matchedColors);
    };

    if (window.ResizeObserver && el.wallpaperLayer) {
      new ResizeObserver(() => updateWpImgTransform()).observe(el.wallpaperLayer);
    }
    window.addEventListener("resize", updateWpImgTransform);

    const renderWpHistory = () => {
      if (!el.wpHistoryList) return;
      el.wpHistoryList.innerHTML = wpState.items
        .map((it) => {
          const sel = it.id === wpState.activeId;
          const thumbSrc = it.thumbDataUrl || it.dataUrl;
          const badge = it.kind === "video" ? `<span class="absolute bottom-0.5 left-0.5 rounded-[2px] bg-black/70 px-1 text-[6.5px] font-semibold text-[#38BDF8]">VID</span>` : "";
          return `
            <div data-wp-id="${it.id}" class="gf-wp-thumb group ${sel ? "is-selected" : ""}" title="Select wallpaper">
              <img src="${thumbSrc}" alt="Wallpaper" class="h-full w-full object-cover" />
              ${badge}
              <button data-wp-del="${it.id}" aria-label="Delete wallpaper" class="absolute top-0 right-0 hidden h-[13px] w-[13px] cursor-pointer items-center justify-center rounded-bl-[4px] bg-black/75 text-[9px] leading-none text-[#EF4444] group-hover:flex">×</button>
            </div>`;
        })
        .join("");
      if (el.wpCount) {
        el.wpCount.textContent = `${wpState.items.length}/${WP_MAX_ITEMS}`;
      }
    };

    const compressImageToDataUrl = (file) =>
      new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("Failed to read file"));
        reader.onload = () => {
          const img = new Image();
          img.onerror = () => reject(new Error("Invalid image"));
          img.onload = () => {
            const maxDim = 960;
            const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
            const w = Math.max(1, Math.round(img.width * scale));
            const h = Math.max(1, Math.round(img.height * scale));
            const canvas = document.createElement("canvas");
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext("2d");
            ctx.drawImage(img, 0, 0, w, h);
            resolve(canvas.toDataURL("image/jpeg", 0.85));
          };
          img.src = reader.result;
        };
        reader.readAsDataURL(file);
      });

    const readFileAsDataUrl = (file) =>
      new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("File read failed"));
        reader.onload = () => resolve(reader.result);
        reader.readAsDataURL(file);
      });

    const captureVideoThumbnail = (videoUrl) =>
      new Promise((resolve) => {
        const v = document.createElement("video");
        v.muted = true;
        v.playsInline = true;
        v.preload = "metadata";
        const fallback = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='64' height='64'><rect width='64' height='64' fill='%230f172a'/><polygon points='24,18 48,32 24,46' fill='%2338bdf8'/></svg>";
        const timer = setTimeout(() => { v.src = ""; resolve(fallback); }, 1800);
        v.onloadeddata = () => {
          v.currentTime = Math.min(0.4, (v.duration || 1) * 0.1);
        };
        v.onseeked = () => {
          clearTimeout(timer);
          try {
            const c = document.createElement("canvas");
            c.width = 96;
            c.height = 96;
            const ctx = c.getContext("2d");
            ctx.drawImage(v, 0, 0, 96, 96);
            const url = c.toDataURL("image/jpeg", 0.72);
            v.src = "";
            resolve(url);
          } catch (_) {
            v.src = "";
            resolve(fallback);
          }
        };
        v.onerror = () => { clearTimeout(timer); resolve(fallback); };
        v.src = videoUrl;
      });

    const getNodeReq = () =>
      typeof window.require === "function"
        ? window.require
        : window.cep_node && typeof window.cep_node.require === "function"
          ? window.cep_node.require
          : null;

    const transcodeVideoWallpaper = (srcPath, id, fallbackFile = null) =>
      new Promise(async (resolve) => {
        const nodeRequire = getNodeReq();
        if (!nodeRequire) {
          resolve(null);
          return;
        }
        try {
          const fs = nodeRequire("fs");
          const path = nodeRequire("path");
          const os = nodeRequire("os");
          const { spawn } = nodeRequire("child_process");
          const baseDir = process.env.APPDATA || path.join(os.homedir(), ".kurv-data");
          const wpDir = path.join(baseDir, "Kurv", "wallpapers");
          fs.mkdirSync(wpDir, { recursive: true });

          let inputPath = srcPath;
          let tempSrc = null;
          if ((!inputPath || !fs.existsSync(inputPath)) && fallbackFile && typeof fallbackFile.arrayBuffer === "function") {
            const ext = ((fallbackFile.name || "").match(/\.[a-z0-9]+$/i) || [".mp4"])[0];
            tempSrc = path.join(wpDir, `tmp_${id}${ext}`);
            const buf = Buffer.from(await fallbackFile.arrayBuffer());
            fs.writeFileSync(tempSrc, buf);
            inputPath = tempSrc;
          }
          if (!inputPath) {
            resolve(null);
            return;
          }

          const outWebm = path.join(wpDir, `${id}.webm`);
          let extDir = cs ? cs.getExtensionPath() || "" : "";
          if (extDir.startsWith("file:///")) {
            extDir = decodeURIComponent(extDir.replace(/^file:\/+/, ""));
            if (!/^[A-Za-z]:/.test(extDir)) extDir = "/" + extDir;
          } else if (extDir.startsWith("file://")) {
            extDir = decodeURIComponent(extDir.replace(/^file:\/\//, ""));
          }
          const localFf = extDir ? path.join(path.normalize(extDir), "bin", "ffmpeg.exe") : "";
          const ffCmd = localFf && fs.existsSync(localFf) ? localFf : "ffmpeg";
          const args = [
            "-y",
            "-i",
            inputPath,
            "-an",
            "-vf",
            "scale='min(1280,iw)':-2,fps=30",
            "-c:v",
            "libvpx",
            "-crf",
            "10",
            "-b:v",
            "2800k",
            "-deadline",
            "realtime",
            "-cpu-used",
            "6",
            outWebm,
          ];
          const proc = spawn(ffCmd, args, { windowsHide: true });
          const cleanupTemp = () => {
            if (tempSrc) {
              try { fs.unlinkSync(tempSrc); } catch (_) { }
            }
          };
          proc.on("error", () => {
            cleanupTemp();
            resolve(null);
          });
          proc.on("close", (code) => {
            cleanupTemp();
            if (code === 0 && fs.existsSync(outWebm)) {
              resolve({ outWebm, url: encodeURI(`file:///${outWebm.replace(/\\/g, "/")}`) });
            } else {
              resolve(null);
            }
          });
        } catch (_) {
          resolve(null);
        }
      });

    const addVideoWallpaperFromSource = async (srcPath, fileObj, fileName) => {
      const id = `wp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      let videoUrl = srcPath
        ? encodeURI(`file:///${String(srcPath).replace(/\\/g, "/").replace(/^\/+/, "")}`)
        : fileObj
          ? URL.createObjectURL(fileObj)
          : null;
      let cachedFile = null;
      if (!/\.webm$/i.test(fileName || srcPath || "")) {
        setStatus("Optimizing video wallpaper (lightweight WebM)...");
        const res = await transcodeVideoWallpaper(srcPath, id, fileObj);
        if (res && res.url) {
          videoUrl = res.url;
          cachedFile = res.outWebm;
        }
      }
      if (!videoUrl) {
        setStatus("Failed to load video wallpaper", true);
        return;
      }
      const thumbDataUrl = await captureVideoThumbnail(videoUrl);
      wpState.items.unshift({
        id,
        kind: "video",
        videoUrl,
        cachedFile,
        thumbDataUrl,
        zoom: 100,
        posX: 0,
        posY: 0,
      });
      if (wpState.items.length > WP_MAX_ITEMS) {
        wpState.items = wpState.items.slice(0, WP_MAX_ITEMS);
      }
      wpState.activeId = id;
      wpState.livePreset = null;
      wpState.zoom = 100;
      wpState.posX = 0;
      wpState.posY = 0;
      syncWpControls();
      renderWallpaperLayer();
      renderWpHistory();
      saveWpState();
      setStatus(cachedFile ? "Video wallpaper ready (WebM)" : "Wallpaper loaded");
    };

    const handleWallpaperPath = async (filePath) => {
      const nodeRequire = getNodeReq();
      if (!filePath || !nodeRequire) return false;
      const isVideo = /\.(mp4|mkv|webm|mov)$/i.test(filePath);
      if (isVideo) {
        await addVideoWallpaperFromSource(filePath, null, filePath);
        return true;
      }
      try {
        const fs = nodeRequire("fs");
        const buf = fs.readFileSync(filePath);
        const ext = (filePath.match(/\.([a-z0-9]+)$/i) || ["", "png"])[1].toLowerCase();
        const mime = ext === "gif" ? "image/gif" : ext === "jpg" || ext === "jpeg" ? "image/jpeg" : `image/${ext}`;
        const blob = new Blob([buf], { type: mime });
        blob.name = filePath.split(/[\\/]/).pop();
        await handleWallpaperFiles([blob]);
        return true;
      } catch (err) {
        setStatus(err.message || "Wallpaper load failed", true);
        return true;
      }
    };

    const handleWallpaperFiles = async (files) => {
      const file = Array.from(files || []).find(
        (f) =>
          f.type.startsWith("image/") ||
          f.type.startsWith("video/") ||
          /\.(gif|png|jpe?g|webp|bmp|svg|mp4|mkv|webm|mov)$/i.test(f.name || "")
      );
      if (!file) {
        setStatus("Drop an image or MP4/MKV video", true);
        return;
      }
      try {
        const isVideo =
          file.type.startsWith("video/") || /\.(mp4|mkv|webm|mov)$/i.test(file.name || "");
        if (isVideo) {
          await addVideoWallpaperFromSource(file.path || null, file, file.name || "");
          return;
        }
        const id = `wp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const isGif = file.type === "image/gif" || /\.gif$/i.test(file.name || "");
        const dataUrl = isGif ? await readFileAsDataUrl(file) : await compressImageToDataUrl(file);
        wpState.items.unshift({
          id,
          kind: "image",
          dataUrl,
          zoom: 100,
          posX: 0,
          posY: 0,
        });
        if (wpState.items.length > WP_MAX_ITEMS) {
          wpState.items = wpState.items.slice(0, WP_MAX_ITEMS);
        }
        wpState.activeId = id;
        wpState.livePreset = null;
        wpState.zoom = 100;
        wpState.posX = 0;
        wpState.posY = 0;
        syncWpControls();
        renderWallpaperLayer();
        renderWpHistory();
        saveWpState();
        setStatus("Wallpaper loaded");
      } catch (err) {
        setStatus(err.message || "Wallpaper load failed", true);
      }
    };

    const extractWallpaperColors = (dataUrl) =>
      new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          const c = document.createElement("canvas");
          c.width = 64;
          c.height = 64;
          const ctx = c.getContext("2d");
          ctx.drawImage(img, 0, 0, 64, 64);
          const data = ctx.getImageData(0, 0, 64, 64).data;
          let maxSat = -1;
          let vibrantHsl = null;
          let totalR = 0;
          let totalG = 0;
          let totalB = 0;
          let count = 0;
          for (let i = 0; i < data.length; i += 4) {
            const r = data[i];
            const g = data[i + 1];
            const b = data[i + 2];
            if (data[i + 3] < 128) continue;
            totalR += r;
            totalG += g;
            totalB += b;
            count++;
            const hsl = rgbToHsl(r, g, b);
            if (hsl.s > 20 && hsl.l > 15 && hsl.l < 85) {
              const score = hsl.s * (1 - Math.abs(hsl.l - 50) / 50);
              if (score > maxSat) {
                maxSat = score;
                vibrantHsl = hsl;
              }
            }
          }
          const avgR = count > 0 ? Math.round(totalR / count) : 24;
          const avgG = count > 0 ? Math.round(totalG / count) : 32;
          const avgB = count > 0 ? Math.round(totalB / count) : 44;
          const avgHsl = rgbToHsl(avgR, avgG, avgB);
          const accent = vibrantHsl || avgHsl;
          const accL = Math.max(44, Math.min(58, accent.l));
          const accS = Math.max(45, Math.min(90, accent.s));
          const [ar, ag, ab] = hslToRgb(accent.h, accS, accL);
          const [hr, hg, hb] = hslToRgb(accent.h, accS, Math.min(68, accL + 8));

          const bgH = avgHsl.h;
          const bgS = Math.min(28, Math.max(14, avgHsl.s));
          const [cr, cg, cb] = hslToRgb(bgH, bgS, 14);
          const [ir, ig, ib] = hslToRgb(bgH, bgS, 9);
          const [rr, rg, rb] = hslToRgb(bgH, bgS, 11);

          resolve({
            accentHex: rgbToHex(ar, ag, ab),
            accentHoverHex: rgbToHex(hr, hg, hb),
            cardRgb: `${cr}, ${cg}, ${cb}`,
            insetRgb: `${ir}, ${ig}, ${ib}`,
            railRgb: `${rr}, ${rg}, ${rb}`,
          });
        };
        img.onerror = () => resolve(null);
        img.src = dataUrl;
      });

    const openWallpaperPicker = async () => {
      if (window.cep && window.cep.fs && typeof window.cep.fs.showOpenDialogEx === "function") {
        const dlg = window.cep.fs.showOpenDialogEx(
          false,
          false,
          "Choose Wallpaper (Image, GIF, MP4, MKV)",
          "",
          ["png", "jpg", "jpeg", "gif", "webp", "mp4", "mkv", "webm", "mov"]
        );
        if (dlg && dlg.err === 0 && Array.isArray(dlg.data) && dlg.data[0]) {
          await handleWallpaperPath(dlg.data[0]);
        }
        return;
      }
      if (el.wpFileInput) {
        el.wpFileInput.value = "";
        el.wpFileInput.click();
      }
    };

    if (el.wpDropzone && el.wpFileInput) {
      el.wpDropzone.addEventListener("click", openWallpaperPicker);
      el.wpDropzone.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openWallpaperPicker();
        }
      });
      el.wpDropzone.addEventListener("dragover", (e) => {
        e.preventDefault();
        el.wpDropzone.classList.add("is-dragover");
      });
      el.wpDropzone.addEventListener("dragleave", () => {
        el.wpDropzone.classList.remove("is-dragover");
      });
      el.wpDropzone.addEventListener("drop", (e) => {
        e.preventDefault();
        el.wpDropzone.classList.remove("is-dragover");
        handleWallpaperFiles(e.dataTransfer?.files);
      });
      el.wpFileInput.addEventListener("change", (e) => {
        handleWallpaperFiles(e.target.files);
      });
    }

    if (el.btnWpChoose && el.wpFileInput) {
      el.btnWpChoose.addEventListener("click", openWallpaperPicker);
    }

    if (el.btnWpMatchColor) {
      el.btnWpMatchColor.addEventListener("click", async () => {
        const active = getActiveWpItem();
        if (!active && wpState.livePreset && LIVE_WP_COLORS[wpState.livePreset]) {
          const presetCols = LIVE_WP_COLORS[wpState.livePreset];
          wpState.matchedColors = { ...(wpState.matchedColors || {}), ...presetCols };
          renderWallpaperLayer();
          saveWpState();
          setStatus(`Matched wallpaper color ${presetCols.accentHex}`);
          return;
        }
        if (!active) {
          setStatus("Load a wallpaper first", true);
          return;
        }
        const colorSrc = active.thumbDataUrl || active.dataUrl;
        if (!colorSrc) return;
        const colors = await extractWallpaperColors(colorSrc);
        if (!colors) return;
        wpState.matchedColors = colors;
        renderWallpaperLayer();
        saveWpState();
        setStatus(`Matched wallpaper color ${colors.accentHex}`);
      });
    }

    const bindWpSlider = (inputEl, key) => {
      if (!inputEl) return;
      inputEl.addEventListener("input", () => {
        wpState[key] = Number(inputEl.value);
        syncWpControls();
        renderWallpaperLayer();
      });
    };
    bindWpSlider(el.wpZoom, "zoom");
    bindWpSlider(el.wpPosX, "posX");
    bindWpSlider(el.wpPosY, "posY");
    bindWpSlider(el.wpOpacity, "opacity");

    if (el.btnWpReset) {
      el.btnWpReset.addEventListener("click", () => {
        wpState.zoom = 100;
        wpState.posX = 0;
        wpState.posY = 0;
        wpState.opacity = 48;
        wpState.matchedColors = null;
        const active = getActiveWpItem();
        if (active) {
          active.zoom = 100;
          active.posX = 0;
          active.posY = 0;
        }
        syncWpControls();
        renderWallpaperLayer();
        saveWpState();
        setStatus("Wallpaper transform reset");
      });
    }

    if (el.btnWpApply) {
      el.btnWpApply.addEventListener("click", () => {
        const active = getActiveWpItem();
        if (active) {
          active.zoom = wpState.zoom;
          active.posX = wpState.posX;
          active.posY = wpState.posY;
        }
        renderWallpaperLayer();
        saveWpState();
        setStatus("Wallpaper applied");
      });
    }

    if (el.btnWpClear) {
      el.btnWpClear.addEventListener("click", () => {
        wpState.activeId = null;
        wpState.livePreset = null;
        wpState.matchedColors = null;
        renderWallpaperLayer();
        renderWpHistory();
        saveWpState();
        setStatus("Wallpaper removed");
      });
    }

    liveWpBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.liveWp;
        if (key === "default") {
          wpState.activeId = null;
          wpState.livePreset = null;
        } else if (LIVE_WP_COLORS[key]) {
          wpState.activeId = null;
          wpState.livePreset = key;
        }
        renderWallpaperLayer();
        renderWpHistory();
        saveWpState();
        setStatus(key === "default" ? "Default wallpaper active" : `Live wallpaper: ${key}`);
      });
    });

    if (el.wpHistoryList) {
      el.wpHistoryList.addEventListener("click", (e) => {
        const delBtn = e.target.closest("[data-wp-del]");
        if (delBtn) {
          e.stopPropagation();
          const delId = delBtn.dataset.wpDel;
          wpState.items = wpState.items.filter((it) => it.id !== delId);
          if (wpState.activeId === delId) {
            wpState.activeId = wpState.items[0]?.id || null;
          }
          renderWallpaperLayer();
          renderWpHistory();
          saveWpState();
          return;
        }
        const thumb = e.target.closest("[data-wp-id]");
        if (!thumb) return;
        const item = wpState.items.find((it) => it.id === thumb.dataset.wpId);
        if (!item) return;
        wpState.activeId = item.id;
        wpState.livePreset = null;
        wpState.zoom = item.zoom ?? 100;
        wpState.posX = item.posX ?? 0;
        wpState.posY = item.posY ?? 0;
        syncWpControls();
        renderWallpaperLayer();
        renderWpHistory();
        saveWpState();
      });
    }

    syncWpControls();
    renderWallpaperLayer();
    renderWpHistory();

    // Manual Button & Card Color Pickers
    const updateManualAccent = (hex) => {
      const [r, g, b] = hexToRgbTuple(hex);
      const hsl = rgbToHsl(r, g, b);
      const [hr, hg, hb] = hslToRgb(hsl.h, hsl.s, Math.min(82, hsl.l + 8));
      const base = wpState.matchedColors || {};
      wpState.matchedColors = {
        ...base,
        accentHex: hex,
        accentHoverHex: rgbToHex(hr, hg, hb),
      };
      applyMatchedColorCss(wpState.matchedColors);
      saveWpState();
    };

    const updateManualCard = (hex) => {
      const [r, g, b] = hexToRgbTuple(hex);
      const scaleRgb = (f) =>
        `${Math.round(r * f)}, ${Math.round(g * f)}, ${Math.round(b * f)}`;
      const base = wpState.matchedColors || { accentHex: "#2589ff", accentHoverHex: "#3894ff" };
      wpState.matchedColors = {
        ...base,
        cardRgb: `${r}, ${g}, ${b}`,
        insetRgb: scaleRgb(0.62),
        railRgb: scaleRgb(0.78),
      };
      applyMatchedColorCss(wpState.matchedColors);
      saveWpState();
    };

    const updateManualGraph = (hex) => {
      const base = wpState.matchedColors || {};
      wpState.matchedColors = {
        ...base,
        graphHex: hex,
      };
      applyMatchedColorCss(wpState.matchedColors);
      saveWpState();
    };

    if (el.cfgAccentColor) {
      el.cfgAccentColor.addEventListener("input", (e) => updateManualAccent(e.target.value));
      el.cfgAccentColor.addEventListener("change", (e) => updateManualAccent(e.target.value));
    }
    if (el.cfgCardColor) {
      el.cfgCardColor.addEventListener("input", (e) => updateManualCard(e.target.value));
      el.cfgCardColor.addEventListener("change", (e) => updateManualCard(e.target.value));
    }
    if (el.cfgGraphColor) {
      el.cfgGraphColor.addEventListener("input", (e) => updateManualGraph(e.target.value));
      el.cfgGraphColor.addEventListener("change", (e) => updateManualGraph(e.target.value));
    }
    if (el.btnCfgColorsReset) {
      el.btnCfgColorsReset.addEventListener("click", () => {
        wpState.matchedColors = null;
        applyMatchedColorCss(null);
        saveWpState();
        setStatus("Button & card colors reset");
      });
    }

    if (el.presetContextMenu) {
      el.presetContextMenu.addEventListener("click", async (e) => {
        if (!ctxPresetId) return;
        const preset = (appState.snapshot?.presets || []).find((p) => p.id === ctxPresetId);
        if (!preset) return;

        const colorBtn = e.target.closest("[data-ctx-color]");
        if (colorBtn) {
          const snap = await rust.call("presets.color", "POST", "/api/presets/color", {
            id: ctxPresetId,
            accent_hex: colorBtn.dataset.ctxColor,
          });
          applySnapshot(snap);
          closePresetContextMenu();
          return;
        }

        const catBtn = e.target.closest("[data-ctx-cat]");
        if (catBtn) {
          const nextCat = catBtn.dataset.ctxCat || null;
          const snap = await rust.call("presets.category", "POST", "/api/presets/category", {
            id: ctxPresetId,
            category: nextCat,
          });
          applySnapshot(snap);
          setStatus(nextCat ? `Moved to "${nextCat}"` : "Removed from category");
          closePresetContextMenu();
          return;
        }

        const actionBtn = e.target.closest("[data-ctx-action]");
        if (!actionBtn) return;
        const action = actionBtn.dataset.ctxAction;
        if (action === "apply") {
          const snap = await rust.call("presets.apply", "POST", "/api/presets/apply", { id: ctxPresetId });
          applySnapshot(snap, { animate: true });
          if (preset.parametric) switchPage("param");
          closePresetContextMenu();
        } else if (action === "fav") {
          const snap = await rust.call("presets.favorite", "POST", "/api/presets/favorite", { id: ctxPresetId });
          applySnapshot(snap);
          closePresetContextMenu();
        } else if (action === "category") {
          if (el.ctxCategoryPanel) {
            const wasHidden = el.ctxCategoryPanel.classList.contains("hidden");
            el.ctxCategoryPanel.classList.toggle("hidden", !wasHidden);
            if (wasHidden) {
              populateCtxCategoryList(preset.category || "");
              if (el.ctxCategoryInput) {
                el.ctxCategoryInput.value = "";
                el.ctxCategoryInput.focus();
              }
            }
          }
        } else if (action === "rename") {
          if (el.ctxRenameRow && el.ctxRenameInput) {
            el.ctxRenameRow.classList.remove("hidden");
            el.ctxRenameRow.classList.add("flex");
            el.ctxRenameInput.value = preset.name;
            el.ctxRenameInput.focus();
            el.ctxRenameInput.select();
          }
        } else if (action === "duplicate") {
          const snap = await rust.call("presets.duplicate", "POST", "/api/presets/duplicate", { id: ctxPresetId });
          applySnapshot(snap);
          setStatus(`Duplicated ${preset.name}`);
          closePresetContextMenu();
        } else if (action === "custom-color") {
          if (el.ctxColorPicker) {
            el.ctxColorPicker.value = /^#[0-9a-fA-F]{6}$/.test(preset.accent_hex) ? preset.accent_hex : "#2589FF";
            el.ctxColorPicker.click();
          }
        } else if (action === "remove") {
          if (preset.is_builtin) return;
          const snap = await rust.call("presets.delete", "POST", "/api/presets/delete", { id: ctxPresetId });
          applySnapshot(snap);
          setStatus(`Removed ${preset.name}`);
          closePresetContextMenu();
        }
      });

      const commitCtxRename = async () => {
        if (!ctxPresetId || !el.ctxRenameInput) return;
        const name = el.ctxRenameInput.value.trim();
        if (!name) return;
        const snap = await rust.call("presets.rename", "POST", "/api/presets/rename", {
          id: ctxPresetId,
          name,
        });
        applySnapshot(snap);
        setStatus(`Renamed to "${name}"`);
        closePresetContextMenu();
      };
      if (el.ctxRenameSave) el.ctxRenameSave.addEventListener("click", commitCtxRename);
      if (el.ctxRenameInput) {
        el.ctxRenameInput.addEventListener("keydown", (e) => {
          if (e.key === "Enter") commitCtxRename();
          if (e.key === "Escape") closePresetContextMenu();
        });
      }

      const commitCtxCategory = async () => {
        if (!ctxPresetId || !el.ctxCategoryInput) return;
        const cat = el.ctxCategoryInput.value.trim();
        if (!cat) return;
        const snap = await rust.call("presets.category", "POST", "/api/presets/category", {
          id: ctxPresetId,
          category: cat,
        });
        applySnapshot(snap);
        setStatus(`Moved to "${cat}"`);
        closePresetContextMenu();
      };
      if (el.ctxCategorySave) el.ctxCategorySave.addEventListener("click", commitCtxCategory);
      if (el.ctxCategoryInput) {
        el.ctxCategoryInput.addEventListener("keydown", (e) => {
          if (e.key === "Enter") commitCtxCategory();
          if (e.key === "Escape") closePresetContextMenu();
        });
      }

      if (el.ctxColorPicker) {
        el.ctxColorPicker.addEventListener("change", async (e) => {
          if (!ctxPresetId) return;
          const snap = await rust.call("presets.color", "POST", "/api/presets/color", {
            id: ctxPresetId,
            accent_hex: e.target.value,
          });
          applySnapshot(snap);
          closePresetContextMenu();
        });
      }

      window.addEventListener("pointerdown", (e) => {
        if (!el.presetContextMenu || el.presetContextMenu.classList.contains("hidden")) return;
        if (el.presetContextMenu.contains(e.target)) return;
        closePresetContextMenu();
      });
      window.addEventListener("keydown", (e) => {
        if (e.key === "Escape") closePresetContextMenu();
      });
      el.presetGrid.addEventListener("scroll", closePresetContextMenu);
      el.widePresetGrid.addEventListener("scroll", closePresetContextMenu);
    }

    // Preset Tile Zoom (Buttons + Ctrl/Cmd + Scroll)
    const PRESET_ZOOM_KEY = "gf_preset_tile_size";
    const PRESET_ZOOM_MIN = 34;
    const PRESET_ZOOM_MAX = 84;
    const PRESET_ZOOM_STEP = 6;
    let presetTileSize = 50;
    try {
      const savedSize = Number(localStorage.getItem(PRESET_ZOOM_KEY));
      if (Number.isFinite(savedSize) && savedSize >= PRESET_ZOOM_MIN && savedSize <= PRESET_ZOOM_MAX) {
        presetTileSize = savedSize;
      }
    } catch (_) { }

    function applyPresetTileSize(nextPx) {
      presetTileSize = Math.max(PRESET_ZOOM_MIN, Math.min(PRESET_ZOOM_MAX, Math.round(nextPx)));
      el.root.style.setProperty("--gf-preset-size", `${presetTileSize}px`);
      const tiny = presetTileSize < 40;
      el.presetGrid.classList.toggle("gf-preset-tiny", tiny);
      el.widePresetGrid.classList.toggle("gf-preset-tiny", tiny);
      try {
        localStorage.setItem(PRESET_ZOOM_KEY, String(presetTileSize));
      } catch (_) { }
    }
    applyPresetTileSize(presetTileSize);

    const bindZoomBtn = (btn, delta) => {
      if (!btn) return;
      btn.addEventListener("click", () => {
        applyPresetTileSize(presetTileSize + delta);
        setStatus(`Preset zoom ${presetTileSize}px`);
      });
    };
    bindZoomBtn(el.btnPresetZoomOut, -PRESET_ZOOM_STEP);
    bindZoomBtn(el.btnPresetZoomIn, PRESET_ZOOM_STEP);
    bindZoomBtn(el.btnWideZoomOut, -PRESET_ZOOM_STEP);
    bindZoomBtn(el.btnWideZoomIn, PRESET_ZOOM_STEP);

    const handlePresetWheelZoom = (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? PRESET_ZOOM_STEP : -PRESET_ZOOM_STEP;
      applyPresetTileSize(presetTileSize + delta);
    };
    el.presetGrid.addEventListener("wheel", handlePresetWheelZoom, { passive: false });
    el.widePresetGrid.addEventListener("wheel", handlePresetWheelZoom, { passive: false });

    // Preset Import / Export (.gfpresets, .flow, .json)
    if (el.btnExportPresets) {
      el.btnExportPresets.addEventListener("click", async () => {
        try {
          const res = await rust.call("presets.export", "GET", "/api/presets/export");
          if (window.cep && window.cep.fs && typeof window.cep.fs.showSaveDialogEx === "function") {
            const dlg = window.cep.fs.showSaveDialogEx(
              "Export Presets",
              "",
              ["gfpresets", "json"],
              "kurv-presets.gfpresets"
            );
            if (dlg && dlg.err === 0 && dlg.data) {
              const wr = window.cep.fs.writeFile(dlg.data, res.data);
              if (wr && wr.err === 0) {
                setStatus("Exported presets");
              } else {
                setStatus(`Export write error (${wr ? wr.err : "?"})`, true);
              }
            }
            return;
          }
          if (isCep) {
            const saved = await cs.evalScript(
              `var f = File.saveDialog("Export Presets", "Kurv Presets:*.gfpresets;*.json"); if (f) { f.encoding="UTF-8"; f.open("w"); f.write(${JSON.stringify(res.data)}); f.close(); f.fsName; } else { ""; }`
            );
            if (saved && saved !== "null") setStatus("Exported presets");
            return;
          }
          const blob = new Blob([res.data], { type: "application/json" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = "kurv-presets.gfpresets";
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
          setStatus("Exported kurv-presets.gfpresets");
        } catch (err) {
          setStatus(`Export failed: ${err.message}`, true);
        }
      });
    }

    if (el.btnImportPresets && el.inputImportPresets) {
      el.btnImportPresets.addEventListener("click", () => {
        el.inputImportPresets.value = "";
        el.inputImportPresets.click();
      });
      el.inputImportPresets.addEventListener("change", async (e) => {
        const files = Array.from(e.target.files || []);
        if (!files.length) return;
        let totalImported = 0;
        let lastSnap = null;
        for (const file of files) {
          try {
            const raw = await file.text();
            const res = await rust.call("presets.import", "POST", "/api/presets/import", { raw });
            totalImported += Number(res.imported || 0);
            if (res.snapshot) lastSnap = res.snapshot;
          } catch (err) {
            setStatus(`Import error (${file.name}): ${err.message}`, true);
          }
        }
        if (lastSnap) {
          appState.presetTab = "all";
          el.presetTabBtns.forEach((b) => {
            const active = b.dataset.ptab === "all";
            b.className = `ptab-btn mr-1 flex-1 h-full cursor-pointer rounded-[3px] text-[9px] ${active ? "gf-btn-active" : "gf-glass-inset text-[#CBD5E1] hover:text-white"
              }`;
          });
          applySnapshot(lastSnap);
        }
        if (totalImported > 0) {
          setStatus(`Imported ${totalImported} preset${totalImported === 1 ? "" : "s"}`);
        }
      });
    }

    // Wide Split Resizer (Graph <-> Presets width)
    if (el.wideResizer && el.wideSplit) {
      let resizing = false;

      el.wideResizer.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        resizing = true;
        el.wideResizer.classList.add("is-dragging");
        document.body.style.cursor = "col-resize";
        if (el.wideResizer.setPointerCapture) {
          el.wideResizer.setPointerCapture(e.pointerId);
        }
      });

      window.addEventListener("pointermove", (e) => {
        if (!resizing) return;
        const rect = el.wideSplit.getBoundingClientRect();
        const maxLeft = Math.max(215, rect.width - 125);
        const rawLeft = e.clientX - rect.left - 5;
        const clamped = Math.round(Math.max(215, Math.min(maxLeft, rawLeft)));
        el.root.style.setProperty("--gf-split-left", `${clamped}px`);
      });

      window.addEventListener("pointerup", () => {
        if (!resizing) return;
        resizing = false;
        el.wideResizer.classList.remove("is-dragging");
        document.body.style.cursor = "";
        const val = el.root.style.getPropertyValue("--gf-split-left");
        if (val) {
          try {
            localStorage.setItem("gf_wide_split_left", val);
          } catch (_) { }
        }
      });

      el.wideResizer.addEventListener("dblclick", () => {
        el.root.style.removeProperty("--gf-split-left");
        try {
          localStorage.removeItem("gf_wide_split_left");
        } catch (_) { }
      });
    }

    // Hover Slide-Out & Right-Click Drag Preset Drawer
    const isHoverDockActive = () =>
      (appState.page === "curve" || appState.page === "param") &&
      el.root.getAttribute("data-preset-dock") === "hover";

    const isRightClickDockActive = () =>
      (appState.page === "curve" || appState.page === "param") &&
      el.root.getAttribute("data-preset-dock") === "rightclick";

    const isDockMenuOpen = () =>
      Boolean(
        activeGlassMenu &&
        activeGlassSelect &&
        el.widePresetsDock &&
        el.widePresetsDock.contains(activeGlassSelect)
      );

    const isDockContextMenuOpen = () =>
      Boolean(el.presetContextMenu && !el.presetContextMenu.classList.contains("hidden"));

    const openPresetDrawer = () => {
      if (!isHoverDockActive()) return;
      el.root.classList.add("is-preset-drawer-open");
    };

    const closePresetDrawer = (force = false) => {
      if (
        !force &&
        (document.activeElement === el.inputWideSearch ||
          isDockMenuOpen() ||
          isDockContextMenuOpen() ||
          draggedPresetId)
      ) {
        return;
      }
      el.root.classList.remove("is-preset-drawer-open");
      hidePresetHoverPreview(true);
    };

    const RC_DRAG_THRESHOLD = 14;
    const rcDrag = {
      active: false,
      startX: 0,
      startY: 0,
      opened: false,
      suppressContextMenu: false,
    };

    const shouldBlockRightClickTarget = (tgt) => {
      if (!tgt || !tgt.closest) return true;
      if (tgt.closest("input, textarea, select, [contenteditable]")) return true;
      if (tgt.closest("#preset-context-menu, .gf-select-menu")) return true;
      if (el.widePresetsDock && el.widePresetsDock.contains(tgt)) return true;
      if (el.sidebar && el.sidebar.contains(tgt)) return true;
      return false;
    };

    const isPointInsideDock = (x, y, pad = 6) => {
      if (!el.widePresetsDock) return false;
      const rect = el.widePresetsDock.getBoundingClientRect();
      return (
        x >= rect.left - pad &&
        x <= rect.right + pad &&
        y >= rect.top - pad &&
        y <= rect.bottom + pad
      );
    };

    const openRightClickDockAt = (cx, cy) => {
      if (!isRightClickDockActive() || !el.widePresetsDock) return;
      const vw = window.innerWidth || 320;
      const vh = window.innerHeight || 500;
      const dockW = el.widePresetsDock.offsetWidth || Math.min(215, vw - 12);
      const dockH = el.widePresetsDock.offsetHeight || Math.min(240, vh - 16);
      const left = Math.max(6, Math.min(vw - dockW - 6, cx - dockW * 0.5));
      const top = Math.max(6, Math.min(vh - dockH - 6, cy - Math.min(dockH * 0.45, 110)));
      el.widePresetsDock.style.left = `${Math.round(left)}px`;
      el.widePresetsDock.style.top = `${Math.round(top)}px`;
      el.widePresetsDock.style.transformOrigin = `${Math.round(cx - left)}px ${Math.round(cy - top)}px`;
      el.root.classList.add("is-preset-drawer-open");
    };

    if (el.presetHoverTrigger) {
      el.presetHoverTrigger.addEventListener("pointerenter", openPresetDrawer);
    }
    if (el.widePresetsDock) {
      el.widePresetsDock.addEventListener("pointerenter", openPresetDrawer);
      el.widePresetsDock.addEventListener("pointerleave", (e) => {
        if (isHoverDockActive()) {
          const to = e && e.relatedTarget;
          if (to && el.presetHoverTrigger && el.presetHoverTrigger.contains(to)) return;
          closePresetDrawer();
          return;
        }
        if (isRightClickDockActive() && !rcDrag.active) {
          closePresetDrawer();
        }
      });
    }
    if (el.inputWideSearch) {
      el.inputWideSearch.addEventListener("blur", () => {
        if (!isHoverDockActive() && !isRightClickDockActive()) return;
        if (el.widePresetsDock && el.widePresetsDock.matches(":hover")) return;
        closePresetDrawer();
      });
    }

    document.addEventListener("pointerdown", (e) => {
      if (!isRightClickDockActive() || e.button !== 2) return;
      if (shouldBlockRightClickTarget(e.target)) return;
      rcDrag.active = true;
      rcDrag.startX = e.clientX;
      rcDrag.startY = e.clientY;
      rcDrag.opened = false;
      rcDrag.suppressContextMenu = false;
    });

    document.addEventListener("pointermove", (e) => {
      if (isRightClickDockActive()) {
        if (rcDrag.active) {
          if ((e.buttons & 2) === 0) {
            rcDrag.active = false;
          } else {
            if (!rcDrag.opened) {
              const dist = Math.hypot(e.clientX - rcDrag.startX, e.clientY - rcDrag.startY);
              if (dist >= RC_DRAG_THRESHOLD) {
                rcDrag.opened = true;
                rcDrag.suppressContextMenu = true;
                openRightClickDockAt(e.clientX, e.clientY);
              }
            }
            return;
          }
        }
        if (e.buttons !== 0 || appState.drag) return;
        if (!el.root.classList.contains("is-preset-drawer-open")) return;
        if (!isPointInsideDock(e.clientX, e.clientY, 8)) {
          closePresetDrawer();
        }
        return;
      }

      if (!isHoverDockActive()) return;
      if (e.buttons !== 0 || appState.drag) return;
      const nearRightEdge = e.clientX >= window.innerWidth - 5;
      if (nearRightEdge) {
        openPresetDrawer();
        return;
      }
      if (!el.root.classList.contains("is-preset-drawer-open")) return;
      if (el.widePresetsDock) {
        if (isDockMenuOpen()) return;
        const rect = el.widePresetsDock.getBoundingClientRect();
        const insideDock =
          e.clientX >= rect.left - 4 &&
          e.clientX <= rect.right + 8 &&
          e.clientY >= rect.top - 4 &&
          e.clientY <= rect.bottom + 4;
        if (!insideDock && document.activeElement !== el.inputWideSearch) {
          closePresetDrawer();
        }
      }
    });

    document.addEventListener("pointerup", (e) => {
      if (!rcDrag.active || e.button !== 2) return;
      const wasOpened = rcDrag.opened;
      rcDrag.active = false;
      rcDrag.opened = false;
      if (wasOpened) {
        setTimeout(() => {
          rcDrag.suppressContextMenu = false;
        }, 80);
        if (!isPointInsideDock(e.clientX, e.clientY, 8)) {
          closePresetDrawer();
        }
      }
    });

    document.addEventListener(
      "contextmenu",
      (e) => {
        if (!isRightClickDockActive()) return;
        if (rcDrag.suppressContextMenu || rcDrag.opened) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (!shouldBlockRightClickTarget(e.target)) {
          e.preventDefault();
        }
      },
      true
    );

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && isRightClickDockActive() && el.root.classList.contains("is-preset-drawer-open")) {
        closePresetDrawer(true);
      }
    });

    document.addEventListener("pointerleave", () => {
      if (isHoverDockActive() || (isRightClickDockActive() && !rcDrag.active)) {
        closePresetDrawer();
      }
    });

    el.btnApplyPreset.addEventListener("click", () => {
      switchPage("curve");
      applyToAfterEffects();
    });

    // Settings Page Events
    const commitSettings = async () => {
      if (!appState.snapshot) return;
      const lowRes = el.cfgLowResource ? el.cfgLowResource.checked : appState.lowResourceMode;
      applyLowResourceMode(lowRes);
      const next = {
        ...appState.snapshot.settings,
        auto_apply_on_release: el.cfgAutoApply.checked,
        auto_apply_preset: el.cfgAutoApplyPreset ? el.cfgAutoApplyPreset.checked : false,
        apply_layer_all_keys: el.cfgLayerAllKeys ? el.cfgLayerAllKeys.checked : false,
        live_playhead_sync: el.cfgPlayheadSync.checked,
        existing_expr: el.cfgExistingExpr.value,
        invalid_overshoot: el.cfgOvershoot.value,
        backdrop_theme: el.cfgTheme.value,
        preset_dock_mode: el.cfgPresetDock ? el.cfgPresetDock.value : "auto",
        sidebar_mode: el.cfgSidebarMode ? el.cfgSidebarMode.value : "fixed",
        low_resource_mode: lowRes,
        glass_blur_opacity: Number(el.cfgBlurSlider.value),
      };
      applySnapshot(await rust.call("settings.update", "POST", "/api/settings", next));
      if (lowRes) setStatus("Low RAM / CPU Mode aktif");
    };

    [el.cfgAutoApply, el.cfgAutoApplyPreset, el.cfgLayerAllKeys, el.cfgPlayheadSync, el.cfgLowResource, el.cfgExistingExpr, el.cfgOvershoot, el.cfgTheme, el.cfgPresetDock, el.cfgSidebarMode].forEach(
      (inp) => inp && inp.addEventListener("change", commitSettings)
    );

    if (el.cfgLayerScopes) {
      el.cfgLayerScopes.addEventListener("click", async (e) => {
        const btn = e.target.closest(".gf-scope-pill");
        if (!btn || !appState.snapshot) return;
        const key = btn.getAttribute("data-scope");
        if (!key) return;
        const curScopes = { ...(appState.snapshot.settings.layer_fallback_scopes || {}) };
        curScopes[key] = curScopes[key] === false;
        const next = {
          ...appState.snapshot.settings,
          layer_fallback_scopes: curScopes,
        };
        applySnapshot(await rust.call("settings.update", "POST", "/api/settings", next));
      });
    }

    el.cfgBlurSlider.addEventListener("input", () => {
      el.cfgBlurVal.textContent = `${el.cfgBlurSlider.value}%`;
      const ratio = Number(el.cfgBlurSlider.value) / 100;
      const blurPx = ratio <= 0 ? 0 : Math.round(ratio * 24);
      document.documentElement.style.setProperty("--gf-blur", `${blurPx}px`);
      document.documentElement.style.setProperty("--gf-card-alpha", (0.06 + ratio * 0.48).toFixed(2));
      document.documentElement.style.setProperty("--gf-inset-alpha", (0.05 + ratio * 0.40).toFixed(2));
      document.documentElement.style.setProperty("--gf-sidebar-alpha", (0.12 + ratio * 0.50).toFixed(2));
    });
    el.cfgBlurSlider.addEventListener("change", commitSettings);

    if (el.btnResetSettings) {
      el.btnResetSettings.addEventListener("click", async () => {
        try { localStorage.removeItem("gf_low_resource_mode"); } catch (_) {}
        applyLowResourceMode(false);
        applySnapshot(await rust.call("settings.reset", "POST", "/api/settings/reset", {}));
        setStatus("Preferences reset to defaults");
      });
    }

    const btnCfgTiktok = $("btn-cfg-tiktok");
    if (btnCfgTiktok) {
      btnCfgTiktok.addEventListener("click", () => {
        openExternalUrl("https://www.tiktok.com/@em.n.ef");
      });
    }

    // Full Bundle Backup / Migrate (.kurvpack)
    const btnBundleExport = $("btn-bundle-export");
    const btnBundleImport = $("btn-bundle-import");
    const inputBundleImport = $("input-bundle-import");
    if (btnBundleExport) {
      btnBundleExport.addEventListener("click", async () => {
        try {
          const bundle = await rust.call("bundle.export", "GET", "/api/bundle/export");
          let wpSaved = null;
          try {
            wpSaved = JSON.parse(localStorage.getItem("gf_wallpaper_state_v1") || "null");
          } catch (_) { }
          bundle.ui_prefs = {
            wallpaper: wpSaved,
            preset_tile_size: localStorage.getItem("gf_preset_tile_size_v1"),
            val_bounds_lock: localStorage.getItem("gf_val_bounds_lock"),
            speed_baseline_lock: localStorage.getItem("gf_speed_baseline_lock"),
            wide_split_left: localStorage.getItem("gf_wide_split_left"),
          };
          const rawJson = JSON.stringify(bundle, null, 2);
          if (window.cep && window.cep.fs && typeof window.cep.fs.showSaveDialogEx === "function") {
            const dlg = window.cep.fs.showSaveDialogEx(
              "Export Kurv Bundle",
              "",
              ["kurvpack", "json"],
              "kurv-backup.kurvpack"
            );
            if (dlg && dlg.err === 0 && dlg.data) {
              const wr = window.cep.fs.writeFile(dlg.data, rawJson);
              setStatus(wr && wr.err === 0 ? "Exported .kurvpack bundle" : `Export write error (${wr ? wr.err : "?"})`, !(wr && wr.err === 0));
            }
            return;
          }
          if (isCep) {
            const saved = await cs.evalScript(
              `var f = File.saveDialog("Export Kurv Bundle", "Kurv Bundle:*.kurvpack;*.json"); if (f) { f.encoding="UTF-8"; f.open("w"); f.write(${JSON.stringify(rawJson)}); f.close(); f.fsName; } else { ""; }`
            );
            if (saved && saved !== "null") setStatus("Exported .kurvpack bundle");
            return;
          }
          const blob = new Blob([rawJson], { type: "application/json" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = "kurv-backup.kurvpack";
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
          setStatus("Exported kurv-backup.kurvpack");
        } catch (err) {
          setStatus(`Bundle export failed: ${err.message}`, true);
        }
      });
    }
    if (btnBundleImport && inputBundleImport) {
      btnBundleImport.addEventListener("click", () => {
        inputBundleImport.value = "";
        inputBundleImport.click();
      });
      inputBundleImport.addEventListener("change", async (e) => {
        const file = (e.target.files || [])[0];
        if (!file) return;
        try {
          const parsed = JSON.parse(await file.text());
          const res = await rust.call("bundle.import", "POST", "/api/bundle/import", { bundle: parsed });
          const prefs = parsed.ui_prefs || {};
          try {
            if (prefs.wallpaper) localStorage.setItem("gf_wallpaper_state_v1", JSON.stringify(prefs.wallpaper));
            if (prefs.preset_tile_size) localStorage.setItem("gf_preset_tile_size_v1", prefs.preset_tile_size);
            if (prefs.val_bounds_lock) localStorage.setItem("gf_val_bounds_lock", prefs.val_bounds_lock);
            if (prefs.speed_baseline_lock) localStorage.setItem("gf_speed_baseline_lock", prefs.speed_baseline_lock);
            if (prefs.wide_split_left) localStorage.setItem("gf_wide_split_left", prefs.wide_split_left);
          } catch (_) { }
          if (res.snapshot) applySnapshot(res.snapshot);
          if (window.kurvMotionLab && typeof window.kurvMotionLab.refresh === "function") {
            await window.kurvMotionLab.refresh(res.motion_lab);
          }
          setStatus(`Imported ${res.imported_presets || 0} curves · ${res.imported_rigs || 0} rigs · Settings${prefs.wallpaper ? " & Wallpaper (reopen panel to apply wallpaper)" : ""}`);
        } catch (err) {
          setStatus(`Bundle import failed: ${err.message}`, true);
        }
      });
    }

    // Parametric Engine Events (Elastic & Bounce)
    const triggerParamSwapAnim = () => {
      if (!el.paramSvg) return;
      el.paramSvg.classList.remove("gf-graph-swap");
      void el.paramSvg.offsetWidth;
      el.paramSvg.classList.add("gf-graph-swap");
    };
    let paramRpcBusy = false;
    let paramQueuedPatch = null;
    const updateParametric = async (patch, animateSwap = false) => {
      if (animateSwap) triggerParamSwapAnim();
      paramQueuedPatch = paramQueuedPatch ? { ...paramQueuedPatch, ...patch } : { ...patch };
      if (paramRpcBusy) return;
      paramRpcBusy = true;
      try {
        while (paramQueuedPatch) {
          const next = paramQueuedPatch;
          paramQueuedPatch = null;
          const snap = await rust.call("parametric.set", "POST", "/api/parametric", next);
          applySnapshot(snap);
        }
      } finally {
        paramRpcBusy = false;
      }
    };
    const toggleParamSetPopover = (forceClose = false) => {
      if (!el.paramSetPopover) return;
      const wasHidden = el.paramSetPopover.classList.contains("hidden");
      const show = forceClose ? false : wasHidden;
      el.paramSetPopover.classList.toggle("hidden", !show);
      el.paramSetPopover.classList.toggle("flex", show);
      if (show) {
        el.paramSetPopover.classList.remove("gf-pop-enter");
        void el.paramSetPopover.offsetWidth;
        el.paramSetPopover.classList.add("gf-pop-enter");
        if (el.inputParamSet && appState.snapshot?.parametric) {
          el.inputParamSet.value = formatParamSetString(appState.snapshot.parametric);
          el.inputParamSet.focus();
          el.inputParamSet.select();
        }
      }
    };

    el.paramKindBtns.forEach((btn) => {
      btn.title = `${btn.textContent.trim()} (click active tab again for config)`;
      btn.addEventListener("click", () => {
        const curKind = appState.snapshot?.parametric?.kind;
        if (curKind === btn.dataset.pkind) {
          toggleParamSetPopover();
          return;
        }
        toggleParamSetPopover(true);
        updateParametric({ kind: btn.dataset.pkind }, true);
      });
    });
    el.paramDirBtns.forEach((btn) =>
      btn.addEventListener("click", () => updateParametric({ direction: btn.dataset.pdir }, true))
    );
    el.paramOutBtns.forEach((btn) =>
      btn.addEventListener("click", () => updateParametric({ output_mode: btn.dataset.pout }))
    );

    if (el.paramSvg) {
      el.paramSvg.addEventListener("pointermove", (evt) => {
        if (appState.dragParam) return;
        const hEl = evt.target.closest("[data-phandle]");
        const nextHover = hEl ? hEl.dataset.phandle : null;
        if (nextHover !== appState.hoverParamHandle) {
          appState.hoverParamHandle = nextHover;
          highlightLinkedParamCards();
        }
      });
      el.paramSvg.addEventListener("pointerleave", () => {
        if (appState.hoverParamHandle) {
          appState.hoverParamHandle = null;
          highlightLinkedParamCards();
        }
      });
    }

    const unmapParamPt = (pt, dir, hid) => {
      if (dir === "in") return { px: 1 - pt.nx, py: 1 - pt.ny };
      if (dir === "inout") {
        if (hid === "h2") return { px: 1 - (1 - pt.nx) * 2, py: 1 - (1 - pt.ny) * 2 };
        return { px: pt.nx * 2, py: pt.ny * 2 };
      }
      return { px: pt.nx, py: pt.ny };
    };

    if (el.paramSvg) {
      el.paramSvg.addEventListener("pointerdown", (evt) => {
        if (!appState.snapshot || !appState.snapshot.parametric || evt.button !== 0) return;
        const pm = appState.snapshot.parametric;
        const handles = appState.snapshot.parametric_handles || [];
        if (handles.length < 2) return;
        evt.preventDefault();
        const pt = fromParamSvgPoint(evt);
        const hEl = evt.target.closest("[data-phandle]");
        let targetId = hEl ? hEl.dataset.phandle : null;
        if (!targetId) {
          const d1 = Math.hypot(pt.nx - handles[0].x, pt.ny - handles[0].y);
          const d2 = Math.hypot(pt.nx - handles[1].x, pt.ny - handles[1].y);
          if (pt.nx >= 0.30 && pt.nx <= 0.70 && Math.min(d1, d2) > 0.14) {
            targetId = "both";
          } else {
            targetId = d1 <= d2 ? "h1" : "h2";
          }
        }
        const refHandle = handles.find((h) => h.id === targetId) || handles[0];
        appState.paramDragBounds = getParamBounds(appState.snapshot);
        appState.dragParam = {
          handleId: targetId,
          axisLock: null,
          startClient: { x: evt.clientX, y: evt.clientY },
        };
        appState.dragParamStart = {
          pt,
          unmappedPt: unmapParamPt(pt, pm.direction, targetId === "both" ? "h1" : targetId),
          handle: { ...refHandle },
          param: JSON.parse(JSON.stringify(pm)),
        };
        if (el.paramSvg.setPointerCapture) {
          el.paramSvg.setPointerCapture(evt.pointerId);
        }
        renderParametricPage(appState.snapshot);
      });

      window.addEventListener("pointermove", async (evt) => {
        if (!appState.dragParam || !appState.snapshot) return;
        const dp = appState.dragParam;
        const ds = appState.dragParamStart;
        const cur = fromParamSvgPoint(evt);
        const pmStart = ds.param;
        const dxClient = Math.abs(evt.clientX - dp.startClient.x);
        const dyClient = Math.abs(evt.clientY - dp.startClient.y);
        if (evt.ctrlKey || evt.metaKey) {
          if (!dp.axisLock && (dxClient >= 4 || dyClient >= 4)) {
            dp.axisLock = dxClient >= dyClient ? "x" : "y";
          }
        } else {
          dp.axisLock = null;
        }
        const snapStep = (v, step) => (evt.shiftKey ? Math.round(v / step) * step : v);
        const un1 = unmapParamPt(cur, pmStart.direction, "h1");
        const un2 = unmapParamPt(cur, pmStart.direction, "h2");
        const start1 = unmapParamPt(ds.pt, pmStart.direction, "h1");
        const start2 = unmapParamPt(ds.pt, pmStart.direction, "h2");

        if (pmStart.kind === "elastic") {
          const nextEl = { ...pmStart.elastic };
          if (dp.handleId === "h1" || dp.handleId === "both") {
            const dx = un1.px - start1.px;
            const dy = un1.py - start1.py;
            const baseX = 0.08 + (1.0 - (pmStart.elastic.frequency - 0.5) / 7.5) * 0.65;
            const baseY = (pmStart.elastic.amplitude / 3.0) * 1.15;
            const nx = dp.axisLock === "y" ? baseX : Math.max(0.08, Math.min(0.73, baseX + dx));
            const ny = dp.axisLock === "x" ? baseY : Math.max(0.04, Math.min(1.15, baseY + dy));
            const rawFreq = 0.5 + (1.0 - (nx - 0.08) / 0.65) * 7.5;
            const rawAmp = (ny / 1.15) * 3.0;
            nextEl.frequency = Number(Math.max(0.5, Math.min(8.0, snapStep(rawFreq, 0.5))).toFixed(1));
            nextEl.amplitude = Number(Math.max(0.1, Math.min(3.0, snapStep(rawAmp, 0.1))).toFixed(2));
          }
          if (dp.handleId === "h2" || dp.handleId === "both") {
            const dx = un2.px - start2.px;
            const baseX2 = 0.25 + ((pmStart.elastic.decay - 1.0) / 11.0) * 0.68;
            const nx2 = Math.max(0.25, Math.min(0.93, baseX2 + dx));
            const rawDecay = 1.0 + ((nx2 - 0.25) / 0.68) * 11.0;
            nextEl.decay = Number(Math.max(1.0, Math.min(12.0, snapStep(rawDecay, 0.5))).toFixed(1));
          }
          if (dp.handleId === "h3") {
            const rawDx = cur.nx - dp.startNx;
            const dRamp = pmStart.direction === "in" ? -rawDx : pmStart.direction === "inout" ? rawDx * 2.0 : rawDx;
            const baseRamp = pmStart.elastic.ramp ?? 0;
            const nextRamp = Math.max(0.0, Math.min(0.85, baseRamp + (dRamp / 0.56) * 0.85));
            nextEl.ramp = Number(snapStep(nextRamp, 0.02).toFixed(2));
          }
          await updateParametric({ elastic: nextEl, commit: false });
        } else if (pmStart.kind === "wave") {
          const nextWv = { ...pmStart.wave };
          if (dp.handleId === "h1" || dp.handleId === "both") {
            const clampedX = Math.max(0.0625, Math.min(0.92, cur.nx));
            const rawFreq = 0.5 / clampedX;
            if (dp.axisLock !== "y") {
              nextWv.frequency = Number(Math.max(0.5, Math.min(8.0, snapStep(rawFreq, 0.5))).toFixed(1));
            }
          }
          if (dp.handleId === "h2" || dp.handleId === "both") {
            if (dp.axisLock !== "x") {
              const rawAmp =
                pmStart.direction === "inout"
                  ? (cur.ny - 0.5) * 2.0
                  : cur.ny;
              nextWv.amplitude = Number(Math.max(0.1, Math.min(2.0, snapStep(rawAmp, 0.05))).toFixed(2));
            }
            if (dp.handleId === "h2" && dp.axisLock !== "y") {
              const rawDamp = ((cur.nx - 0.5) / 0.42) * 5.0;
              nextWv.damping = Number(Math.max(0.0, Math.min(5.0, snapStep(rawDamp, 0.2))).toFixed(1));
            }
          }
          await updateParametric({ wave: nextWv, commit: false });
        } else if (pmStart.kind === "ripple") {
          const nextRp = { ...pmStart.ripple };
          if (dp.handleId === "h1" || dp.handleId === "both") {
            const dx = un1.px - start1.px;
            const dy = un1.py - start1.py;
            const baseFreq = Math.min(8.0, pmStart.ripple.frequency);
            const baseX = 0.08 + (1.0 - (baseFreq - 0.5) / 7.5) * 0.65;
            const baseY = (pmStart.ripple.amplitude / 2.0) * 1.15;
            const nx = dp.axisLock === "y" ? baseX : Math.max(0.08, Math.min(0.73, baseX + dx));
            const ny = dp.axisLock === "x" ? baseY : Math.max(0.03, Math.min(1.15, baseY + dy));
            const rawFreq = 0.5 + (1.0 - (nx - 0.08) / 0.65) * 7.5;
            const rawAmp = (ny / 1.15) * 2.0;
            nextRp.frequency = Number(Math.max(0.5, Math.min(8.0, snapStep(rawFreq, 0.5))).toFixed(1));
            nextRp.amplitude = Number(Math.max(0.05, Math.min(2.0, snapStep(rawAmp, 0.1))).toFixed(2));
          }
          if (dp.handleId === "h2" || dp.handleId === "both") {
            const dx = un2.px - start2.px;
            const baseX2 = 0.25 + (pmStart.ripple.damping / 6.0) * 0.68;
            const nx2 = Math.max(0.25, Math.min(0.93, baseX2 + dx));
            const rawDamp = ((nx2 - 0.25) / 0.68) * 6.0;
            nextRp.damping = Number(Math.max(0.0, Math.min(6.0, snapStep(rawDamp, 0.5))).toFixed(1));
          }
          await updateParametric({ ripple: nextRp, commit: false });
        } else if (pmStart.kind === "steps") {
          const nextSt = { ...pmStart.steps };
          if (dp.handleId === "h1" || dp.handleId === "both") {
            const dx = un1.px - start1.px;
            const dy = un1.py - start1.py;
            const baseX = 0.08 + (1.0 - (pmStart.steps.steps - 2.0) / 22.0) * 0.65;
            const baseY = 0.08 + ((pmStart.steps.bias - 0.1) / 0.8) * 0.85;
            const nx = dp.axisLock === "y" ? baseX : Math.max(0.08, Math.min(0.73, baseX + dx));
            const ny = dp.axisLock === "x" ? baseY : Math.max(0.08, Math.min(0.93, baseY + dy));
            const rawCount = 2.0 + (1.0 - (nx - 0.08) / 0.65) * 22.0;
            const rawBias = 0.1 + ((ny - 0.08) / 0.85) * 0.8;
            nextSt.steps = Math.max(2, Math.min(24, Math.round(rawCount)));
            nextSt.bias = Number(Math.max(0.1, Math.min(0.9, snapStep(rawBias, 0.05))).toFixed(2));
          }
          if (dp.handleId === "h2" || dp.handleId === "both") {
            const dx = un2.px - start2.px;
            const baseX2 = 0.94 - (pmStart.steps.smoothness / 0.85) * 0.65;
            const nx2 = Math.max(0.29, Math.min(0.94, baseX2 + dx));
            const rawSm = ((0.94 - nx2) / 0.65) * 0.85;
            nextSt.smoothness = Number(Math.max(0.0, Math.min(0.85, snapStep(rawSm, 0.05))).toFixed(2));
          }
          await updateParametric({ steps: nextSt, commit: false });
        } else {
          const nextBn = { ...pmStart.bounce };
          if (dp.handleId === "h1" || dp.handleId === "both") {
            const dx = un1.px - start1.px;
            const dy = un1.py - start1.py;
            const baseX = 0.08 + (1.0 - (pmStart.bounce.bounces - 1.0) / 7.0) * 0.65;
            const baseY = 0.08 + ((5.0 - pmStart.bounce.gravity) / 3.8) * 0.85;
            const nx = dp.axisLock === "y" ? baseX : Math.max(0.08, Math.min(0.73, baseX + dx));
            const ny = dp.axisLock === "x" ? baseY : Math.max(0.08, Math.min(0.93, baseY + dy));
            const rawB = 1.0 + (1.0 - (nx - 0.08) / 0.65) * 7.0;
            const rawG = 5.0 - ((ny - 0.08) / 0.85) * 3.8;
            nextBn.bounces = Math.max(1, Math.min(8, Math.round(rawB)));
            nextBn.gravity = Number(Math.max(1.2, Math.min(5.0, snapStep(rawG, 0.1))).toFixed(2));
          }
          if (dp.handleId === "h2" || dp.handleId === "both") {
            const dx = un2.px - start2.px;
            const baseX2 = 0.94 - (pmStart.bounce.squash / 0.45) * 0.55;
            const nx2 = Math.max(0.39, Math.min(0.94, baseX2 + dx));
            const rawSq = ((0.94 - nx2) / 0.55) * 0.45;
            nextBn.squash = Number(Math.max(0.0, Math.min(0.45, snapStep(rawSq, 0.05))).toFixed(2));
          }
          await updateParametric({ bounce: nextBn, commit: false });
        }
      });

      window.addEventListener("pointerup", async () => {
        if (!appState.dragParam) return;
        const startPm = appState.dragParamStart;
        appState.dragParam = null;
        appState.paramDragBounds = null;
        appState.dragParamStart = null;
        if (startPm) {
          await updateParametric({ commit: true, prev: startPm });
        }
        if (appState.snapshot) {
          renderParametricPage(appState.snapshot);
          if (appState.snapshot.settings.auto_apply_on_release) {
            applyParametricToAfterEffects();
          }
        }
      });
    }

    const setupParamScrub = (cardId, inputEl, getVal, minVal, maxVal, step, decimals, commitFn) => {
      const card = $(cardId);
      if (!card || !inputEl) return;
      const applyVal = async (raw) => {
        const clamped = Math.max(minVal, Math.min(maxVal, raw));
        await commitFn(decimals === 0 ? Math.round(clamped) : Number(clamped.toFixed(decimals)));
      };
      inputEl.addEventListener("change", () => {
        const v = Number(String(inputEl.value).replace(/[^0-9.-]/g, ""));
        if (Number.isFinite(v)) applyVal(v);
        else if (appState.snapshot) renderParametricPage(appState.snapshot);
      });
      inputEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          inputEl.blur();
          const v = Number(String(inputEl.value).replace(/[^0-9.-]/g, ""));
          if (Number.isFinite(v)) applyVal(v);
        }
      });
      card.addEventListener(
        "wheel",
        (e) => {
          e.preventDefault();
          if (!appState.snapshot) return;
          const mult = e.shiftKey ? 2 : 1;
          const cur = getVal(appState.snapshot.parametric);
          applyVal(cur + (e.deltaY < 0 ? step * mult : -step * mult));
        },
        { passive: false }
      );
      let scrub = null;
      card.addEventListener("pointerdown", (e) => {
        if (!appState.snapshot || e.button !== 0) return;
        scrub = { startY: e.clientY, startVal: getVal(appState.snapshot.parametric), moved: false };
      });
      window.addEventListener("pointermove", (e) => {
        if (!scrub) return;
        const dy = scrub.startY - e.clientY;
        if (!scrub.moved && Math.abs(dy) < 3) return;
        if (!scrub.moved) {
          scrub.moved = true;
          if (document.activeElement === inputEl) inputEl.blur();
          document.body.style.cursor = "ns-resize";
        }
        const sensitivity = decimals === 0 ? 18 : 16;
        const delta = Math.round(dy / sensitivity) * step;
        applyVal(scrub.startVal + delta);
      });
      window.addEventListener("pointerup", () => {
        if (!scrub) return;
        const wasMoved = scrub.moved;
        scrub = null;
        document.body.style.cursor = "";
        if (wasMoved && appState.snapshot && appState.snapshot.settings.auto_apply_on_release) {
          applyParametricToAfterEffects();
        }
      });
    };

    setupParamScrub("scrub-el-amp", el.paramElAmpInput, (p) => p.elastic.amplitude, 0.1, 3.0, 0.05, 2, (v) =>
      updateParametric({ elastic: { ...appState.snapshot.parametric.elastic, amplitude: v } })
    );
    setupParamScrub("scrub-el-freq", el.paramElFreqInput, (p) => p.elastic.frequency, 0.5, 30.0, 0.2, 1, (v) =>
      updateParametric({ elastic: { ...appState.snapshot.parametric.elastic, frequency: v } })
    );
    setupParamScrub("scrub-el-decay", el.paramElDecayInput, (p) => p.elastic.decay, 1.0, 12.0, 0.2, 1, (v) =>
      updateParametric({ elastic: { ...appState.snapshot.parametric.elastic, decay: v } })
    );
    setupParamScrub("scrub-el-ramp", el.paramElRampInput, (p) => p.elastic.ramp ?? 0, 0.0, 0.85, 0.02, 2, (v) =>
      updateParametric({ elastic: { ...appState.snapshot.parametric.elastic, ramp: v } })
    );
    setupParamScrub("scrub-bn-count", el.paramBnCountInput, (p) => p.bounce.bounces, 1, 32, 1, 0, (v) =>
      updateParametric({ bounce: { ...appState.snapshot.parametric.bounce, bounces: v } })
    );
    setupParamScrub("scrub-bn-grav", el.paramBnGravInput, (p) => p.bounce.gravity, 1.2, 5.0, 0.1, 2, (v) =>
      updateParametric({ bounce: { ...appState.snapshot.parametric.bounce, gravity: v } })
    );
    setupParamScrub("scrub-bn-squash", el.paramBnSquashInput, (p) => p.bounce.squash, 0.0, 0.45, 0.05, 2, (v) =>
      updateParametric({ bounce: { ...appState.snapshot.parametric.bounce, squash: v } })
    );
    setupParamScrub("scrub-wv-amp", el.paramWvAmpInput, (p) => p.wave.amplitude, 0.1, 2.0, 0.05, 2, (v) =>
      updateParametric({ wave: { ...appState.snapshot.parametric.wave, amplitude: v } })
    );
    setupParamScrub("scrub-wv-freq", el.paramWvFreqInput, (p) => p.wave.frequency, 0.5, 30.0, 0.2, 1, (v) =>
      updateParametric({ wave: { ...appState.snapshot.parametric.wave, frequency: v } })
    );
    setupParamScrub("scrub-wv-damp", el.paramWvDampInput, (p) => p.wave.damping, 0.0, 5.0, 0.2, 1, (v) =>
      updateParametric({ wave: { ...appState.snapshot.parametric.wave, damping: v } })
    );
    setupParamScrub("scrub-rp-amp", el.paramRpAmpInput, (p) => p.ripple.amplitude, 0.05, 2.0, 0.05, 2, (v) =>
      updateParametric({ ripple: { ...appState.snapshot.parametric.ripple, amplitude: v } })
    );
    setupParamScrub("scrub-rp-freq", el.paramRpFreqInput, (p) => p.ripple.frequency, 0.5, 30.0, 0.2, 1, (v) =>
      updateParametric({ ripple: { ...appState.snapshot.parametric.ripple, frequency: v } })
    );
    setupParamScrub("scrub-rp-damp", el.paramRpDampInput, (p) => p.ripple.damping, 0.0, 6.0, 0.2, 1, (v) =>
      updateParametric({ ripple: { ...appState.snapshot.parametric.ripple, damping: v } })
    );
    setupParamScrub("scrub-st-count", el.paramStCountInput, (p) => p.steps.steps, 2, 48, 1, 0, (v) =>
      updateParametric({ steps: { ...appState.snapshot.parametric.steps, steps: v } })
    );
    setupParamScrub("scrub-st-bias", el.paramStBiasInput, (p) => p.steps.bias, 0.1, 0.9, 0.05, 2, (v) =>
      updateParametric({ steps: { ...appState.snapshot.parametric.steps, bias: v } })
    );
    setupParamScrub("scrub-st-smooth", el.paramStSmoothInput, (p) => p.steps.smoothness, 0.0, 0.85, 0.05, 2, (v) =>
      updateParametric({ steps: { ...appState.snapshot.parametric.steps, smoothness: v } })
    );

    if (el.btnParamReset) {
      el.btnParamReset.addEventListener("click", async () => {
        const snap = await rust.call("parametric.reset", "POST", "/api/parametric/reset", {});
        applySnapshot(snap);
        setStatus("Parametric curve reset");
      });
    }
    if (el.btnParamCopy) {
      el.btnParamCopy.addEventListener("click", async () => {
        if (!appState.snapshot || !appState.snapshot.parametric_expression) return;
        const ok = await copyTextToClipboard(appState.snapshot.parametric_expression);
        setStatus(ok ? "Copied AE expression" : "Copy failed", !ok);
      });
    }
    if (el.btnParamRead) {
      el.btnParamRead.addEventListener("click", readParametricFromAfterEffects);
    }
    if (el.btnParamPopover && el.paramSetPopover) {
      el.btnParamPopover.addEventListener("click", () => toggleParamSetPopover());
    }
    if (el.btnParamCopySet) {
      el.btnParamCopySet.addEventListener("click", async () => {
        if (!appState.snapshot?.parametric) return;
        const text = formatParamSetString(appState.snapshot.parametric);
        const ok = await copyTextToClipboard(text);
        setStatus(ok ? `Copied ${text}` : "Copy failed", !ok);
      });
    }
    if (el.btnParamCopyExpr) {
      el.btnParamCopyExpr.addEventListener("click", async () => {
        if (!appState.snapshot?.parametric_expression) return;
        const ok = await copyTextToClipboard(appState.snapshot.parametric_expression);
        setStatus(ok ? "Copied AE expression" : "Copy failed", !ok);
      });
    }
    if (el.paramStatusLine) {
      el.paramStatusLine.addEventListener("click", async () => {
        if (!appState.snapshot?.parametric) return;
        const text = formatParamSetString(appState.snapshot.parametric);
        const ok = await copyTextToClipboard(text);
        if (ok) {
          el.paramStatusLine.style.color = "#5CE052";
          el.paramStatusLine.textContent = `Copied: ${text}`;
          setTimeout(() => {
            el.paramStatusLine.style.color = "";
            if (appState.snapshot?.parametric) {
              el.paramStatusLine.textContent = formatParamSetString(appState.snapshot.parametric);
            }
          }, 1500);
        }
      });
    }
    const commitParamImportSet = async () => {
      if (!el.inputParamSet) return;
      const patch = parseParamSetString(el.inputParamSet.value);
      if (!patch) {
        setStatus("Format: elastic(1.00, 2.5, 5.0, out) or JSON", true);
        return;
      }
      const snap = await rust.call("parametric.set", "POST", "/api/parametric", patch);
      applySnapshot(snap);
      if (el.paramSetPopover) {
        el.paramSetPopover.classList.add("hidden");
        el.paramSetPopover.classList.remove("flex");
      }
      setStatus(`Applied ${patch.kind} config`);
    };
    if (el.btnParamImportSet) {
      el.btnParamImportSet.addEventListener("click", commitParamImportSet);
    }
    if (el.inputParamSet) {
      el.inputParamSet.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commitParamImportSet();
        }
      });
    }
    if (el.btnParamClear) {
      el.btnParamClear.addEventListener("click", normalizeAeKeyframes);
    }
    if (el.btnParamApply) {
      el.btnParamApply.addEventListener("click", applyParametricToAfterEffects);
    }
    if (el.btnParamPlay) {
      let paramAnimId = null;
      const setParamPlayIcon = (playing) => {
        if (!el.iconParamPlay) return;
        el.iconParamPlay.innerHTML = playing
          ? `<rect x="2" y="1.5" width="2.2" height="7" rx="0.5"/><rect x="5.8" y="1.5" width="2.2" height="7" rx="0.5"/>`
          : `<path d="M2 1.5 L8.5 5 L2 8.5 Z"/>`;
      };
      const getMotionRange = (pts) => {
        let lo = 0;
        let hi = 1;
        for (const p of pts) {
          if (p.y < lo) lo = p.y;
          if (p.y > hi) hi = p.y;
        }
        const span = Math.max(0.001, hi - lo);
        const hasOvershoot = lo < -0.001 || hi > 1.001;
        const zeroPct = ((0 - lo) / span) * 100;
        const targetPct = ((1 - lo) / span) * 100;
        if (el.paramMotionTarget) {
          el.paramMotionTarget.classList.toggle("hidden", !hasOvershoot);
          if (hasOvershoot) el.paramMotionTarget.style.left = `${targetPct.toFixed(1)}%`;
        }
        return { lo, span, zeroPct };
      };
      const sampleAtT = (pts, t) => {
        if (t <= pts[0].x) return pts[0].y;
        const last = pts[pts.length - 1];
        if (t >= last.x) return last.y;
        for (let i = 0; i < pts.length - 1; i++) {
          const a = pts[i];
          const b = pts[i + 1];
          if (t >= a.x && t <= b.x) {
            const dx = b.x - a.x;
            const frac = dx > 1e-6 ? (t - a.x) / dx : 0;
            return a.y + (b.y - a.y) * frac;
          }
        }
        return last.y;
      };
      el.btnParamPlay.addEventListener("click", () => {
        if (paramAnimId) {
          cancelAnimationFrame(paramAnimId);
          paramAnimId = null;
          setParamPlayIcon(false);
          return;
        }
        if (!appState.snapshot || !appState.snapshot.parametric_sampled) return;
        const sampled = appState.snapshot.parametric_sampled;
        const pts = sampled.points || [];
        if (pts.length < 2) return;
        const range = getMotionRange(pts);
        const start = performance.now();
        const duration = 1000;
        const setMotionPos = (val) => {
          const pct = Math.max(0, Math.min(100, ((val - range.lo) / range.span) * 100));
          const leftPct = Math.min(range.zeroPct, pct);
          const widthPct = Math.abs(pct - range.zeroPct);
          if (el.paramMotionFill) {
            el.paramMotionFill.style.left = `${leftPct.toFixed(1)}%`;
            el.paramMotionFill.style.width = `${widthPct.toFixed(1)}%`;
          }
          if (el.paramMotionBall) el.paramMotionBall.style.left = `${pct.toFixed(1)}%`;
        };
        setMotionPos(pts[0].y);
        setParamPlayIcon(true);
        const step = () => {
          const t = Math.max(0, Math.min(1, (performance.now() - start) / duration));
          const val = sampleAtT(pts, t);
          setMotionPos(val);
          if (t < 1) {
            paramAnimId = requestAnimationFrame(step);
          } else {
            setMotionPos(pts[pts.length - 1].y);
            paramAnimId = null;
            setParamPlayIcon(false);
          }
        };
        paramAnimId = requestAnimationFrame(step);
      });
    }
  }

  function updatePlayheadGraphics() {
    if (!appState.playheadVisible) {
      el.svgPlayheadLine.style.display = "none";
      el.svgPlayheadKnob.style.display = "none";
      return;
    }
    const clamped = Math.max(0, Math.min(1, appState.playheadNorm));
    const px = toSvgX(clamped).toFixed(1);
    const lineOp = appState.playheadInRange ? "0.85" : "0.28";
    const knobOp = appState.playheadInRange ? "1" : "0.35";

    el.svgPlayheadLine.style.display = "";
    el.svgPlayheadKnob.style.display = "";
    el.svgPlayheadLine.setAttribute("x1", px);
    el.svgPlayheadLine.setAttribute("x2", px);
    el.svgPlayheadLine.setAttribute("y1", VB.padT - 2);
    el.svgPlayheadLine.setAttribute("y2", VB.padT + PLOT_H + 2);
    el.svgPlayheadLine.setAttribute("stroke-opacity", lineOp);
    el.svgPlayheadKnob.setAttribute("cx", px);
    el.svgPlayheadKnob.setAttribute("cy", VB.padT - 2);
    el.svgPlayheadKnob.setAttribute("opacity", knobOp);
  }

  function startPlayheadPolling() {
    let pollingInFlight = false;
    let lastPollAt = 0;
    setInterval(async () => {
      if (pollingInFlight) return;
      if (document.hidden) return;
      if (appState.page !== "curve" && appState.page !== "param") return;
      if (!appState.snapshot || !appState.snapshot.settings.live_playhead_sync) return;
      if (!isCep) return;
      const now = Date.now();
      const minGap = isLowResourceMode() ? 450 : 140;
      if (now - lastPollAt < minGap) return;
      lastPollAt = now;
      pollingInFlight = true;
      try {
        const snap = appState.snapshot;
        const segIdx =
          snap && snap.engine === "custom" && snap.custom && snap.custom.focused_segment !== null
            ? snap.custom.focused_segment
            : -1;
        const playheadOpts = JSON.stringify({
          applyLayerAllKeys: Boolean(snap && snap.settings && snap.settings.apply_layer_all_keys),
          layerFallbackScopes: snap && snap.settings ? snap.settings.layer_fallback_scopes || null : null,
        });
        const res = JSON.parse(
          await cs.evalScript(`gf_getPlayhead(${segIdx}, ${JSON.stringify(playheadOpts)})`)
        );
        if (res.ok && Number.isFinite(res.frame)) {
          if (el.playheadReadout) el.playheadReadout.textContent = `${res.frame}f`;
          if (res.hasRange && Number.isFinite(res.norm)) {
            appState.playheadVisible = true;
            appState.playheadNorm = res.norm;
            appState.playheadInRange = Boolean(res.inRange);
          } else {
            appState.playheadVisible = false;
            appState.playheadInRange = false;
          }
          updatePlayheadGraphics();
        }
      } catch (_) {
      } finally {
        pollingInFlight = false;
      }
    }, 140);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /* ============================================================================
   * EXTERNAL URL OPENER & GITHUB RELEASES AUTO-UPDATER
   * ============================================================================ */
  const KURV_RELEASE_FALLBACK = {
    version: "1.0.0",
    githubRepo: "",
    releasePageUrl: "",
    assetName: "Kurv-Setup.exe",
  };
  let kurvReleaseCfg = { ...KURV_RELEASE_FALLBACK };
  let latestUpdateInfo = null;
  let updateInFlight = false;

  function getCepNodeRequire() {
    if (typeof window.require === "function") return window.require;
    if (window.cep_node && typeof window.cep_node.require === "function") return window.cep_node.require;
    return null;
  }

  function getExtensionRootDir() {
    const req = getCepNodeRequire();
    if (!cs || !req) return "";
    try {
      const path = req("path");
      let extRoot = cs.getExtensionPath() || "";
      if (extRoot.startsWith("file:///")) {
        extRoot = decodeURIComponent(extRoot.replace(/^file:\/+/, ""));
        if (!/^[A-Za-z]:/.test(extRoot)) extRoot = "/" + extRoot;
      } else if (extRoot.startsWith("file://")) {
        extRoot = decodeURIComponent(extRoot.replace(/^file:\/\//, ""));
      }
      return extRoot ? path.normalize(extRoot) : "";
    } catch (_) {
      return "";
    }
  }

  function openExternalUrl(url) {
    const target = String(url || "").trim();
    if (!target) return;
    try {
      if (window.cep && window.cep.util && typeof window.cep.util.openURLInDefaultBrowser === "function") {
        window.cep.util.openURLInDefaultBrowser(target);
        return;
      }
    } catch (_) {}
    const req = getCepNodeRequire();
    if (isCep && req) {
      try {
        const { spawn } = req("child_process");
        const cmd = process.platform === "win32" ? "cmd" : process.platform === "darwin" ? "open" : "xdg-open";
        const args = process.platform === "win32" ? ["/c", "start", "", target] : [target];
        const child = spawn(cmd, args, { windowsHide: true, detached: true, stdio: "ignore" });
        child.unref();
        return;
      } catch (_) {}
    }
    if (isCep && cs) {
      cs.evalScript(`gf_openUrl(${JSON.stringify(target)})`);
      return;
    }
    window.open(target, "_blank", "noopener,noreferrer");
  }

  function parseSemver(raw) {
    const clean = String(raw || "").trim().replace(/^v/i, "").split("-")[0];
    const parts = clean.split(".").map((n) => parseInt(n, 10));
    return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
  }

  function compareSemver(a, b) {
    const pa = parseSemver(a);
    const pb = parseSemver(b);
    for (let i = 0; i < 3; i++) {
      if (pa[i] !== pb[i]) return pa[i] - pb[i];
    }
    return 0;
  }

  async function loadReleaseConfig() {
    const req = getCepNodeRequire();
    if (isCep && req) {
      try {
        const fs = req("fs");
        const path = req("path");
        const extDir = getExtensionRootDir();
        const cfgPath = extDir ? path.join(extDir, "release.json") : "";
        if (cfgPath && fs.existsSync(cfgPath)) {
          const parsed = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
          kurvReleaseCfg = { ...KURV_RELEASE_FALLBACK, ...parsed };
          return kurvReleaseCfg;
        }
      } catch (_) {}
    }
    try {
      const res = await fetch("./release.json", { cache: "no-store" });
      if (res.ok) {
        const parsed = await res.json();
        kurvReleaseCfg = { ...KURV_RELEASE_FALLBACK, ...parsed };
      }
    } catch (_) {}
    return kurvReleaseCfg;
  }

  function nodeHttpsRequest(urlStr, depth = 0) {
    return new Promise((resolve, reject) => {
      if (depth > 5) {
        reject(new Error("Too many redirects"));
        return;
      }
      const req = getCepNodeRequire();
      if (!req) {
        reject(new Error("Node HTTPS unavailable"));
        return;
      }
      const https = req("https");
      const http = req("http");
      const parsed = new URL(urlStr);
      const client = parsed.protocol === "http:" ? http : https;
      const r = client.get(
        {
          hostname: parsed.hostname,
          port: parsed.port || undefined,
          path: parsed.pathname + parsed.search,
          headers: {
            "User-Agent": `Kurv-Updater/${kurvReleaseCfg.version || "1.0.0"}`,
            Accept: "application/vnd.github+json",
          },
          timeout: 15000,
        },
        (res) => {
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            res.resume();
            const nextUrl = new URL(res.headers.location, urlStr).toString();
            nodeHttpsRequest(nextUrl, depth + 1).then(resolve, reject);
            return;
          }
          resolve(res);
        }
      );
      r.on("timeout", () => {
        r.destroy(new Error("Connection timeout"));
      });
      r.on("error", reject);
    });
  }

  async function fetchGithubLatestRelease(repo) {
    const apiUrl = `https://api.github.com/repos/${repo}/releases/latest`;
    const req = getCepNodeRequire();
    if (isCep && req) {
      const res = await nodeHttpsRequest(apiUrl);
      const body = await new Promise((resolve, reject) => {
        let data = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => { data += chunk; });
        res.on("end", () => resolve(data));
        res.on("error", reject);
      });
      if (res.statusCode === 404) throw new Error("Belum ada rilis di GitHub repo");
      if (res.statusCode < 200 || res.statusCode >= 300) {
        throw new Error(`GitHub API HTTP ${res.statusCode}`);
      }
      return JSON.parse(body);
    }
    const res = await fetch(apiUrl, { headers: { Accept: "application/vnd.github+json" } });
    if (res.status === 404) throw new Error("Belum ada rilis di GitHub repo");
    if (!res.ok) throw new Error(`GitHub API HTTP ${res.status}`);
    return res.json();
  }

  function setUpdateUiStatus(text, tone = "muted") {
    const st = $("cfg-update-status");
    if (!st) return;
    st.textContent = text;
    st.classList.toggle("text-[#FCA5A5]", tone === "error");
    st.classList.toggle("text-[#6EE7B7]", tone === "ok");
    st.classList.toggle("text-[#7DD3FC]", tone === "info");
    st.classList.toggle("text-[#94A3B8]", tone === "muted");
  }

  function renderUpdateAvailable(info) {
    latestUpdateInfo = info;
    const dot = $("nav-update-dot");
    const banner = $("update-banner");
    const bannerTxt = $("update-banner-text");
    const actions = $("cfg-update-actions");
    const installBtn = $("btn-cfg-install-update");
    const hasUpdate = Boolean(info && info.hasUpdate);

    if (dot) dot.classList.toggle("hidden", !hasUpdate);
    if (actions) {
      actions.classList.toggle("hidden", !hasUpdate);
      actions.classList.toggle("flex", hasUpdate);
    }
    if (hasUpdate) {
      const lbl = `Update v${info.latestVersion} tersedia`;
      setUpdateUiStatus(`v${kurvReleaseCfg.version} -> v${info.latestVersion} tersedia`, "info");
      if (bannerTxt) bannerTxt.textContent = lbl;
      if (installBtn) {
        installBtn.textContent = info.assetUrl ? `Download & Update v${info.latestVersion}` : `Buka Release v${info.latestVersion}`;
      }
      let dismissedVer = "";
      try { dismissedVer = localStorage.getItem("gf_dismissed_update_ver") || ""; } catch (_) {}
      if (banner && dismissedVer !== info.latestVersion) {
        banner.classList.remove("hidden");
        banner.classList.add("flex");
      }
    } else if (banner) {
      banner.classList.add("hidden");
      banner.classList.remove("flex");
    }
  }

  async function checkForUpdates(manual = false) {
    if (updateInFlight) return;
    const repo = String(kurvReleaseCfg.githubRepo || "").trim();
    const curVer = String(kurvReleaseCfg.version || "1.0.0").replace(/^v/i, "");
    if (!repo) {
      if (manual) {
        setUpdateUiStatus(`v${curVer} · Repo GitHub belum diatur di release.json`, "muted");
      }
      return;
    }

    if (!manual) {
      try {
        const last = Number(localStorage.getItem("gf_update_last_check") || "0");
        const cachedRaw = localStorage.getItem("gf_update_cached");
        if (Date.now() - last < 12 * 3600 * 1000 && cachedRaw) {
          const cached = JSON.parse(cachedRaw);
          if (cached && compareSemver(cached.latestVersion, curVer) > 0) {
            renderUpdateAvailable({ ...cached, hasUpdate: true });
          }
          return;
        }
      } catch (_) {}
    }

    updateInFlight = true;
    const checkBtn = $("btn-cfg-check-update");
    if (checkBtn) checkBtn.disabled = true;
    if (manual) setUpdateUiStatus("Memeriksa update terbaru...", "info");

    try {
      const rel = await fetchGithubLatestRelease(repo);
      const latestVer = String(rel.tag_name || rel.name || "").trim().replace(/^v/i, "");
      if (!latestVer) throw new Error("Tag versi tidak valid");
      const assets = Array.isArray(rel.assets) ? rel.assets : [];
      const wantedName = (kurvReleaseCfg.assetName || "Kurv-Setup.exe").toLowerCase();
      const asset =
        assets.find((a) => String(a.name || "").toLowerCase() === wantedName) ||
        assets.find((a) => /\.exe$/i.test(String(a.name || "")));
      const releaseUrl = rel.html_url || kurvReleaseCfg.releasePageUrl || `https://github.com/${repo}/releases/latest`;
      const hasUpdate = compareSemver(latestVer, curVer) > 0;
      const info = {
        hasUpdate,
        latestVersion: latestVer,
        releaseUrl,
        assetUrl: asset ? asset.browser_download_url : "",
        assetName: asset ? asset.name : wantedName,
      };
      try {
        localStorage.setItem("gf_update_last_check", String(Date.now()));
        localStorage.setItem("gf_update_cached", JSON.stringify(info));
      } catch (_) {}

      if (hasUpdate) {
        renderUpdateAvailable(info);
        if (manual) setStatus(`Update Kurv v${latestVer} tersedia`);
      } else {
        renderUpdateAvailable({ hasUpdate: false });
        setUpdateUiStatus(`v${curVer} · Sudah versi terbaru`, "ok");
        if (manual) setStatus(`Kurv v${curVer} sudah paling baru`);
      }
    } catch (err) {
      if (manual) {
        setUpdateUiStatus(`Gagal cek update: ${err.message}`, "error");
        setStatus(`Update check failed: ${err.message}`, true);
      }
    } finally {
      updateInFlight = false;
      if (checkBtn) checkBtn.disabled = false;
    }
  }

  async function downloadAndInstallUpdate() {
    if (!latestUpdateInfo || !latestUpdateInfo.hasUpdate || updateInFlight) return;
    const req = getCepNodeRequire();
    if (!isCep || !req || !latestUpdateInfo.assetUrl) {
      openExternalUrl(latestUpdateInfo.releaseUrl || kurvReleaseCfg.releasePageUrl);
      return;
    }

    updateInFlight = true;
    const installBtn = $("btn-cfg-install-update");
    const bannerBtn = $("btn-banner-update");
    if (installBtn) installBtn.disabled = true;
    if (bannerBtn) bannerBtn.disabled = true;

    try {
      const fs = req("fs");
      const os = req("os");
      const path = req("path");
      const { spawn } = req("child_process");
      const safeVer = latestUpdateInfo.latestVersion.replace(/[^0-9A-Za-z._-]/g, "");
      const destPath = path.join(os.tmpdir(), `Kurv-Setup-${safeVer}.exe`);
      setUpdateUiStatus(`Mengunduh v${safeVer}...`, "info");
      if (installBtn) installBtn.textContent = "Downloading...";
      if (bannerBtn) bannerBtn.textContent = "...";

      const res = await nodeHttpsRequest(latestUpdateInfo.assetUrl);
      if (res.statusCode < 200 || res.statusCode >= 300) {
        throw new Error(`Download HTTP ${res.statusCode}`);
      }
      const total = parseInt(res.headers["content-length"] || "0", 10);
      let received = 0;
      await new Promise((resolve, reject) => {
        const ws = fs.createWriteStream(destPath);
        res.on("data", (chunk) => {
          received += chunk.length;
          if (total > 0) {
            const pct = Math.min(100, Math.round((received / total) * 100));
            setUpdateUiStatus(`Mengunduh v${safeVer}... ${pct}%`, "info");
            if (installBtn) installBtn.textContent = `Downloading ${pct}%`;
          }
        });
        res.pipe(ws);
        ws.on("finish", () => ws.close(resolve));
        ws.on("error", reject);
        res.on("error", reject);
      });

      const fd = fs.openSync(destPath, "r");
      const header = Buffer.alloc(2);
      fs.readSync(fd, header, 0, 2, 0);
      fs.closeSync(fd);
      if (header[0] !== 0x4d || header[1] !== 0x5a) {
        try { fs.unlinkSync(destPath); } catch (_) {}
        throw new Error("File installer tidak valid");
      }

      setUpdateUiStatus(`Menjalankan installer v${safeVer}...`, "ok");
      const child = spawn(destPath, ["--update"], {
        detached: true,
        stdio: "ignore",
      });
      child.unref();
      setStatus(`Installer v${safeVer} dijalankan — restart AE setelah selesai`);
    } catch (err) {
      setUpdateUiStatus(`Gagal download: ${err.message}`, "error");
      setStatus(`Download gagal: ${err.message}`, true);
    } finally {
      updateInFlight = false;
      if (installBtn) {
        installBtn.disabled = false;
        if (latestUpdateInfo) installBtn.textContent = `Download & Update v${latestUpdateInfo.latestVersion}`;
      }
      if (bannerBtn) {
        bannerBtn.disabled = false;
        bannerBtn.textContent = "Update";
      }
    }
  }

  function initUpdateChecker() {
    const verLbl = $("cfg-version-label");
    const ver = kurvReleaseCfg.version || "1.0.0";
    if (verLbl) verLbl.textContent = `Kurv v${ver} · Undo 100`;
    setUpdateUiStatus(`v${ver} · Siap cek update`, "muted");

    const checkBtn = $("btn-cfg-check-update");
    if (checkBtn) checkBtn.addEventListener("click", () => checkForUpdates(true));
    const installBtn = $("btn-cfg-install-update");
    if (installBtn) installBtn.addEventListener("click", downloadAndInstallUpdate);
    const openBtn = $("btn-cfg-open-release");
    if (openBtn) {
      openBtn.addEventListener("click", () => {
        if (latestUpdateInfo && latestUpdateInfo.releaseUrl) openExternalUrl(latestUpdateInfo.releaseUrl);
      });
    }
    const bannerBtn = $("btn-banner-update");
    if (bannerBtn) bannerBtn.addEventListener("click", downloadAndInstallUpdate);
    const dismissBtn = $("btn-banner-dismiss");
    if (dismissBtn) {
      dismissBtn.addEventListener("click", () => {
        const banner = $("update-banner");
        if (banner) {
          banner.classList.add("hidden");
          banner.classList.remove("flex");
        }
        if (latestUpdateInfo && latestUpdateInfo.latestVersion) {
          try { localStorage.setItem("gf_dismissed_update_ver", latestUpdateInfo.latestVersion); } catch (_) {}
        }
      });
    }

    setTimeout(() => checkForUpdates(false), 3500);
  }

  /* ============================================================================
   * SCHWI v2 <-> KURV ECOSYSTEM BRIDGE (Dual Transport: CEP CSEvent + Node IPC)
   * ============================================================================ */
  const SCHWI_BRIDGE_EVENT = "com.schwi.kurv.bridge";
  const SCHWI_EXT_ID = "com.schwi.v2.cep.main";
  const SCHWI_LIVE_TTL_MS = 15000;
  const SCHWI_ENABLED_STORAGE_KEY = "gf_schwi_bridge_enabled";
  const loadSchwiBridgeEnabled = () => {
    try {
      return localStorage.getItem(SCHWI_ENABLED_STORAGE_KEY) !== "0";
    } catch (_) {
      return true;
    }
  };
  const schwiLinkState = {
    enabled: loadSchwiBridgeEnabled(),
    connected: false,
    lastSeenTs: 0,
    syncedBpm: null,
    lastEmitTs: 0,
    lastSchwiFileMtime: 0,
    lastHandledCmdId: "",
    lastAck: null,
    ipcWriteTimer: null,
  };

  const schwiIpc = (() => {
    try {
      if (typeof require !== "function") return null;
      const fs = require("fs");
      const os = require("os");
      const path = require("path");
      const dir = path.join(os.tmpdir(), "schwi-kurv-ipc");
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      return {
        fs,
        dir,
        kurvFile: path.join(dir, "kurv_state.json"),
        schwiFile: path.join(dir, "schwi_state.json"),
      };
    } catch (_) {
      return null;
    }
  })();

  function writeKurvIpcState(curve, immediate) {
    if (!schwiLinkState.enabled || !schwiIpc) return false;
    const doWrite = () => {
      try {
        const payload = {
          from: "kurv",
          version: kurvReleaseCfg.version || "1.0.0",
          ts: Date.now(),
          curve: curve || buildSchwiCurvePayload(appState.snapshot),
          lastAck: schwiLinkState.lastAck || null,
        };
        const tmp = `${schwiIpc.kurvFile}.${process.pid}.tmp`;
        schwiIpc.fs.writeFileSync(tmp, JSON.stringify(payload), "utf8");
        try {
          schwiIpc.fs.renameSync(tmp, schwiIpc.kurvFile);
        } catch (_) {
          schwiIpc.fs.writeFileSync(schwiIpc.kurvFile, JSON.stringify(payload), "utf8");
          try { schwiIpc.fs.unlinkSync(tmp); } catch (_2) {}
        }
      } catch (_) {}
    };
    if (immediate) {
      if (schwiLinkState.ipcWriteTimer) {
        clearTimeout(schwiLinkState.ipcWriteTimer);
        schwiLinkState.ipcWriteTimer = null;
      }
      doWrite();
      return true;
    }
    if (schwiLinkState.ipcWriteTimer) clearTimeout(schwiLinkState.ipcWriteTimer);
    schwiLinkState.ipcWriteTimer = setTimeout(() => {
      schwiLinkState.ipcWriteTimer = null;
      doWrite();
    }, 60);
    return true;
  }

  function buildSchwiCurvePayload(snap) {
    const s = snap || appState.snapshot;
    if (!s || !s.bezier) return null;
    const b = s.bezier;
    const inf = s.influence || {};
    const outInf = Number.isFinite(inf.out_influence_pct) ? inf.out_influence_pct : b.p1x * 100;
    const inInf = Number.isFinite(inf.in_influence_pct) ? inf.in_influence_pct : (1 - b.p2x) * 100;
    let presetName = s.engine === "parametric" ? "Parametric" : "Bezier Curve";
    if (s.active_preset_id && Array.isArray(s.presets)) {
      const found = s.presets.find((p) => p && p.id === s.active_preset_id);
      if (found && found.name) presetName = found.name;
    }
    return {
      p1x: Number(b.p1x),
      p1y: Number(b.p1y),
      p2x: Number(b.p2x),
      p2y: Number(b.p2y),
      outInfluence: Math.round(Math.max(0.1, Math.min(100, outInf)) * 10) / 10,
      inInfluence: Math.round(Math.max(0.1, Math.min(100, inInf)) * 10) / 10,
      outY: Math.round(Number(b.p1y) * 100) / 100,
      inY: Math.round(Number(b.p2y) * 100) / 100,
      engine: s.engine || "bezier",
      viewMode: s.view_mode || "val",
      presetName,
      css: `cubic-bezier(${Number(b.p1x).toFixed(2)}, ${Number(b.p1y).toFixed(2)}, ${Number(b.p2x).toFixed(2)}, ${Number(b.p2y).toFixed(2)})`,
      updatedAt: Date.now(),
    };
  }

  function updateSchwiLinkButton() {
    const cfgToggle = document.getElementById("cfg-schwi-bridge");
    if (cfgToggle) cfgToggle.checked = Boolean(schwiLinkState.enabled);

    const relNavBtn = document.getElementById("nav-btn-rel");
    const isLive = Boolean(schwiLinkState.enabled && schwiLinkState.connected);
    if (relNavBtn) {
      relNavBtn.classList.toggle("hidden", !isLive);
      relNavBtn.classList.toggle("flex", isLive);
    }
    if (window.kurvRelPresets && typeof window.kurvRelPresets.onSchwiConnectionChange === "function") {
      window.kurvRelPresets.onSchwiConnectionChange(isLive);
    }
    if (!isLive && appState.page === "rel") {
      switchPage("curve");
    }

    const btn = document.getElementById("gf-schwi-link-btn");
    if (!btn) return;
    btn.classList.toggle("is-disabled", !schwiLinkState.enabled);
    btn.classList.toggle("is-connected", schwiLinkState.enabled && schwiLinkState.connected);
    if (!schwiLinkState.enabled) {
      btn.title = "Schwi v2 Bridge Disabled · Click or Right-Click to enable";
      return;
    }
    const bpmText = schwiLinkState.syncedBpm && schwiLinkState.syncedBpm.bpm
      ? ` · ${schwiLinkState.syncedBpm.bpm} BPM (${schwiLinkState.syncedBpm.beatSec.toFixed(2)}s)`
      : "";
    btn.title = schwiLinkState.connected
      ? `Schwi v2 Connected${bpmText} · Click: Sync · Shift+Click: Focus · Right-Click: Disable`
      : `Schwi v2 Bridge Standby${bpmText} · Click: Open Schwi · Right-Click: Disable`;
  }

  function setSchwiBridgeEnabled(nextEnabled, opts) {
    const enabled = Boolean(nextEnabled);
    const silent = Boolean(opts && opts.silent);
    schwiLinkState.enabled = enabled;
    try {
      localStorage.setItem(SCHWI_ENABLED_STORAGE_KEY, enabled ? "1" : "0");
    } catch (_) {}

    if (!enabled) {
      if (schwiLinkState.ipcWriteTimer) {
        clearTimeout(schwiLinkState.ipcWriteTimer);
        schwiLinkState.ipcWriteTimer = null;
      }
      schwiLinkState.connected = false;
      schwiLinkState.syncedBpm = null;
      if (window.kurvBridge) window.kurvBridge.syncedBpm = null;
      if (schwiIpc) {
        try {
          if (schwiIpc.fs.existsSync(schwiIpc.kurvFile)) {
            schwiIpc.fs.unlinkSync(schwiIpc.kurvFile);
          }
        } catch (_) {}
      }
      updateSchwiLinkButton();
      if (!silent) setStatus("Schwi v2 bridge disabled");
      return;
    }

    updateSchwiLinkButton();
    const curve = buildSchwiCurvePayload(appState.snapshot);
    writeKurvIpcState(curve, true);
    pollSchwiIpcFile(true);
    if (cs) {
      cs.dispatchEvent(SCHWI_BRIDGE_EVENT, {
        from: "kurv",
        action: "hello",
        version: kurvReleaseCfg.version || "1.0.0",
        curve,
        ts: Date.now(),
      });
    }
    if (!silent) setStatus("Schwi v2 bridge enabled");
  }

  function broadcastCurveToSchwi(snap, force) {
    if (!schwiLinkState.enabled) return;
    const curve = buildSchwiCurvePayload(snap);
    if (!curve) return;
    writeKurvIpcState(curve, Boolean(force));
    const now = Date.now();
    if (!force && now - schwiLinkState.lastEmitTs < 55) return;
    schwiLinkState.lastEmitTs = now;
    if (cs) {
      cs.dispatchEvent(SCHWI_BRIDGE_EVENT, {
        from: "kurv",
        action: "curve_sync",
        version: kurvReleaseCfg.version || "1.0.0",
        curve,
        ts: now,
      });
    }
  }

  function executeSchwiCommand(msg) {
    if (!schwiLinkState.enabled || !msg || !msg.action) return;
    const cmdId = msg.cmdId || msg.id || "";
    if (cmdId && cmdId === schwiLinkState.lastHandledCmdId) return;
    if (cmdId) schwiLinkState.lastHandledCmdId = cmdId;

    const curve = buildSchwiCurvePayload(appState.snapshot);
    if (msg.action === "ping") {
      schwiLinkState.lastAck = { id: cmdId, action: "ping", ts: Date.now() };
      writeKurvIpcState(curve, true);
      cs.dispatchEvent(SCHWI_BRIDGE_EVENT, {
        from: "kurv",
        action: "pong",
        cmdId,
        version: kurvReleaseCfg.version || "1.0.0",
        curve,
        ts: Date.now(),
      });
    } else if (msg.action === "apply_ease") {
      Promise.resolve(applyToAfterEffects())
        .then(() => {
          const cur = buildSchwiCurvePayload(appState.snapshot);
          schwiLinkState.lastAck = { id: cmdId, action: "apply_ease", ts: Date.now() };
          writeKurvIpcState(cur, true);
          cs.dispatchEvent(SCHWI_BRIDGE_EVENT, {
            from: "kurv",
            action: "apply_done",
            cmdId,
            version: kurvReleaseCfg.version || "1.0.0",
            curve: cur,
            ts: Date.now(),
          });
        })
        .catch(() => {});
    } else if (msg.action === "read_curve") {
      Promise.resolve(readFromAfterEffects())
        .then(() => {
          const cur = buildSchwiCurvePayload(appState.snapshot);
          schwiLinkState.lastAck = { id: cmdId, action: "read_curve", ts: Date.now() };
          writeKurvIpcState(cur, true);
          cs.dispatchEvent(SCHWI_BRIDGE_EVENT, {
            from: "kurv",
            action: "read_done",
            cmdId,
            version: kurvReleaseCfg.version || "1.0.0",
            curve: cur,
            ts: Date.now(),
          });
        })
        .catch(() => {});
    } else if (msg.action === "sync_bpm") {
      const bpmVal = Number(msg.bpm);
      const beatSec = Number(msg.beatSec) || (bpmVal > 0 ? 60 / bpmVal : 0);
      if (Number.isFinite(bpmVal) && bpmVal > 0) {
        schwiLinkState.syncedBpm = {
          bpm: Math.round(bpmVal * 10) / 10,
          beatSec: Math.round(beatSec * 1000) / 1000,
          beatsPerPhase: Number(msg.beatsPerPhase) || 8,
          source: msg.source || "schwi",
        };
        if (window.kurvBridge) window.kurvBridge.syncedBpm = schwiLinkState.syncedBpm;
        updateSchwiLinkButton();
        setStatus(`Synced ${schwiLinkState.syncedBpm.bpm} BPM (${schwiLinkState.syncedBpm.beatSec.toFixed(2)}s) from Schwi`);
      }
    }
  }

  function pollSchwiIpcFile(forceRead) {
    if (!schwiLinkState.enabled || !schwiIpc) return false;
    try {
      if (!schwiIpc.fs.existsSync(schwiIpc.schwiFile)) {
        if (schwiLinkState.connected && Date.now() - schwiLinkState.lastSeenTs > SCHWI_LIVE_TTL_MS) {
          schwiLinkState.connected = false;
          updateSchwiLinkButton();
        }
        return false;
      }
      const st = schwiIpc.fs.statSync(schwiIpc.schwiFile);
      const mtime = st.mtimeMs || st.mtime.getTime();
      if (!forceRead && mtime === schwiLinkState.lastSchwiFileMtime) {
        if (schwiLinkState.connected && Date.now() - schwiLinkState.lastSeenTs > SCHWI_LIVE_TTL_MS) {
          schwiLinkState.connected = false;
          updateSchwiLinkButton();
        }
        return false;
      }
      schwiLinkState.lastSchwiFileMtime = mtime;
      const raw = schwiIpc.fs.readFileSync(schwiIpc.schwiFile, "utf8");
      if (!raw) return false;
      const data = JSON.parse(raw);
      if (!data || data.from !== "schwi") return false;
      if (data.enabled === false) {
        schwiLinkState.connected = false;
        updateSchwiLinkButton();
        return false;
      }

      const ageMs = Date.now() - Number(data.ts || 0);
      const isLive = ageMs >= -5000 && ageMs <= SCHWI_LIVE_TTL_MS;
      schwiLinkState.connected = isLive;
      if (isLive) {
        schwiLinkState.lastSeenTs = Math.max(schwiLinkState.lastSeenTs, Number(data.ts || Date.now()));
      }
      if (data.bpm && typeof data.bpm === "object" && data.bpm.bpm) {
        schwiLinkState.syncedBpm = data.bpm;
        if (window.kurvBridge) window.kurvBridge.syncedBpm = data.bpm;
      }
      updateSchwiLinkButton();

      if (isLive && data.cmd && data.cmd.action) {
        const cmdAge = Date.now() - Number(data.cmd.ts || 0);
        if (cmdAge >= -5000 && cmdAge <= 10000) {
          executeSchwiCommand(data.cmd);
        }
      }
      return isLive;
    } catch (_) {
      return false;
    }
  }

  function handleSchwiBridgeEvent(evt) {
    if (!schwiLinkState.enabled || !evt) return;
    let msg = evt.data !== undefined ? evt.data : evt;
    if (typeof msg === "string") {
      try { msg = JSON.parse(msg); } catch (_) { return; }
    }
    if (!msg || msg.from !== "schwi") return;

    schwiLinkState.connected = true;
    schwiLinkState.lastSeenTs = Date.now();
    if (msg.bpm && typeof msg.bpm === "object" && msg.bpm.bpm) {
      schwiLinkState.syncedBpm = msg.bpm;
      if (window.kurvBridge) window.kurvBridge.syncedBpm = msg.bpm;
    }
    updateSchwiLinkButton();
    executeSchwiCommand(msg);
  }

  function initSchwiBridge() {
    if (cs) cs.addEventListener(SCHWI_BRIDGE_EVENT, handleSchwiBridgeEvent);

    const cfgToggle = document.getElementById("cfg-schwi-bridge");
    if (cfgToggle) {
      cfgToggle.checked = Boolean(schwiLinkState.enabled);
      cfgToggle.addEventListener("change", () => {
        setSchwiBridgeEnabled(cfgToggle.checked);
      });
    }

    const btn = document.getElementById("gf-schwi-link-btn");
    if (btn) {
      btn.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        setSchwiBridgeEnabled(!schwiLinkState.enabled);
      });
      btn.addEventListener("click", (e) => {
        if (!schwiLinkState.enabled) {
          setSchwiBridgeEnabled(true);
          return;
        }
        pollSchwiIpcFile(true);
        const cur = buildSchwiCurvePayload(appState.snapshot);
        writeKurvIpcState(cur, true);
        if (!schwiLinkState.connected || e.shiftKey) {
          const opened = cs ? cs.requestOpenExtension(SCHWI_EXT_ID, "") : false;
          if (opened) setStatus("Opening Schwi v2 panel...");
          else setStatus("Schwi v2 bridge ready inside After Effects");
          setTimeout(() => {
            if (!schwiLinkState.enabled) return;
            if (cs) {
              cs.dispatchEvent(SCHWI_BRIDGE_EVENT, {
                from: "kurv",
                action: "hello",
                version: kurvReleaseCfg.version || "1.0.0",
                curve: buildSchwiCurvePayload(appState.snapshot),
                ts: Date.now(),
              });
            }
            pollSchwiIpcFile(true);
          }, 700);
        } else {
          if (cs) {
            cs.dispatchEvent(SCHWI_BRIDGE_EVENT, {
              from: "kurv",
              action: "hello",
              version: kurvReleaseCfg.version || "1.0.0",
              curve: cur,
              ts: Date.now(),
            });
          }
          setStatus("Synced active curve to Schwi v2");
        }
      });
    }

    updateSchwiLinkButton();
    if (schwiLinkState.enabled) {
      const curve = buildSchwiCurvePayload(appState.snapshot);
      writeKurvIpcState(curve, true);
      pollSchwiIpcFile(true);
      if (cs) {
        cs.dispatchEvent(SCHWI_BRIDGE_EVENT, {
          from: "kurv",
          action: "hello",
          version: kurvReleaseCfg.version || "1.0.0",
          curve,
          ts: Date.now(),
        });
      }
    }

    if (schwiIpc) {
      let schwiPollTick = 0;
      setInterval(() => {
        if (!schwiLinkState.enabled || document.hidden) return;
        schwiPollTick++;
        if (isLowResourceMode() && schwiPollTick % 3 !== 0) return;
        pollSchwiIpcFile(false);
      }, 350);
      let schwiWriteTick = 0;
      setInterval(() => {
        if (!schwiLinkState.enabled || document.hidden) return;
        schwiWriteTick++;
        if (isLowResourceMode() && schwiWriteTick % 2 !== 0) return;
        writeKurvIpcState(buildSchwiCurvePayload(appState.snapshot), true);
      }, 5000);
    }
  }

  async function init() {
    try {
      const savedSplit = localStorage.getItem("gf_wide_split_left");
      if (savedSplit) el.root.style.setProperty("--gf-split-left", savedSplit);
      const savedLock = localStorage.getItem("gf_speed_baseline_lock");
      if (savedLock === "0") appState.speedBaselineLock = false;
      const savedValLock = localStorage.getItem("gf_val_bounds_lock");
      if (savedValLock === "1") appState.valBoundsLock = true;
    } catch (_) { }
    applyLowResourceMode(appState.lowResourceMode);
    wireEvents();
    initSegmentedIndicators();
    initGlassSelects();
    if (isCep) {
      try {
        const st = JSON.parse(await cs.evalScript("gf_getStatus()"));
        if (st.connected && el.cfgDiagConn) {
          el.cfgDiagConn.textContent = `● AE ${st.appVersion || ""} Connected`;
        }
      } catch (_) { }
    }

    const handleLayoutResize = () => {
      syncSvgViewBoxes();
      if (appState.snapshot) {
        if (appState.snapshot.settings && (appState.snapshot.settings.preset_dock_mode || "auto") === "auto") {
          const autoDock = window.innerWidth >= 420 ? "split" : "hover";
          el.root.setAttribute("data-preset-dock", autoDock);
          if (autoDock !== "hover") el.root.classList.remove("is-preset-drawer-open");
        }
        renderCurvePage(appState.snapshot);
      }
      if (window.kurvMotionLab && typeof window.kurvMotionLab.onResize === "function") {
        window.kurvMotionLab.onResize();
      }
    };
    window.addEventListener("resize", handleLayoutResize);
    if (typeof ResizeObserver === "function") {
      const ro = new ResizeObserver(handleLayoutResize);
      if (el.curveGraphSlot) ro.observe(el.curveGraphSlot);
      else if (el.curveSvg && el.curveSvg.parentElement) ro.observe(el.curveSvg.parentElement);
      if (el.paramGraphSlot) ro.observe(el.paramGraphSlot);
      else if (el.paramSvg && el.paramSvg.parentElement) ro.observe(el.paramSvg.parentElement);
    }

    const snap = await rust.call("state.get", "GET", "/api/state");
    syncSvgViewBoxes();
    applySnapshot(snap);
    startPlayheadPolling();
    window.kurvBridge = {
      rust,
      cs,
      isCep,
      setStatus,
      copyText: copyTextToClipboard,
      isLowResource: isLowResourceMode,
      syncedBpm: schwiLinkState.syncedBpm,
      getSyncedBpm: () => schwiLinkState.syncedBpm,
      schwi: {
        isEnabled: () => schwiLinkState.enabled,
        setEnabled: (val) => setSchwiBridgeEnabled(val),
        isConnected: () => schwiLinkState.enabled && schwiLinkState.connected,
        broadcastCurve: () => broadcastCurveToSchwi(appState.snapshot, true),
        openSchwi: () => (cs ? cs.requestOpenExtension(SCHWI_EXT_ID, "") : false),
        _handleEvent: handleSchwiBridgeEvent,
      },
      getExistingExprPolicy: () => (appState.snapshot && appState.snapshot.settings && appState.snapshot.settings.existing_expr) || "overwrite",
    };
    await loadReleaseConfig();
    initUpdateChecker();
    initSchwiBridge();
    if (window.kurvMotionLab && typeof window.kurvMotionLab.init === "function") {
      window.kurvMotionLab.init().catch((err) => console.error("Motion Lab init error:", err));
    }
    if (window.kurvRelPresets && typeof window.kurvRelPresets.init === "function") {
      window.kurvRelPresets.init().catch((err) => console.error("Clip Motion init error:", err));
    }
  }

  init().catch((err) => {
    console.error("Kurv init error:", err);
    if (el.statusLine) el.statusLine.textContent = `Init error: ${err.message}`;
  });
})();

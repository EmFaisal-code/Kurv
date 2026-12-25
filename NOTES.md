# Catatan Studi: Flow v1.5.1 & NeuCurve Pro v2.12.0 (Referensi Proyek Graph AE Berbasis Rust)

Dokumen ini mencatat arsitektur, fitur, algoritma matematika kurva, dan mekanisme integrasi After Effects dari dua proyek referensi di workspace ini:
1. **`flow-v1.5.1`** (`com.rendertom.flow`)
2. **`neucurve_pro`** (`com.neucurve.panel.v2`)

---

## 1. Analisis `flow-v1.5.1` (Flow)

### 1.1 Identitas & Struktur Proyek
- **Manifest** ([CSXS/manifest.xml](file:///d:/Project/Graphframe/flow-v1.5.1/CSXS/manifest.xml)):
  - Bundle ID: `com.rendertom.flow`, Versi `1.5.1`, Host: `AEFT [17.5,99.9]`, Runtime: `CSXS 6.0`.
  - Terdiri dari **3 extension**:
    1. `com.rendertom.flow` (`Panel`, `./panel/index.html`, `./panel/jsx/main.jsx`, ukuran awal `221x974`, min `221x517`, `--enable-nodejs`, `--mixed-context`).
    2. `com.aescripts.flow.preferences` (`ModalDialog`, `./preferences/preferences.html`, `330x682`).
    3. `com.aescripts.flow.about` (`Modeless`, `./dialog/dialog.html`, `350x440`).
- **Teknologi & File**:
  - Host JSX ([panel/jsx/main.jsx](file:///d:/Project/Graphframe/flow-v1.5.1/panel/jsx/main.jsx), ~86 KB) dan script KBar ([panel/jsx/KBar - Apply Flow Preset.jsx](file:///d:/Project/Graphframe/flow-v1.5.1/panel/jsx/KBar%20-%20Apply%20Flow%20Preset.jsx), ~4 MB) dikompilasi sebagai `@JSXBIN@`.
  - Frontend ([panel/js/panel.js](file:///d:/Project/Graphframe/flow-v1.5.1/panel/js/panel.js), ~3 MB) adalah bundle JS ter-obfuscate dengan dependensi Node.js ([package.json](file:///d:/Project/Graphframe/flow-v1.5.1/package.json): `archiver`, `mkdirp`, `path`, `temp`).

### 1.2 UI & UX ([panel/index.html](file:///d:/Project/Graphframe/flow-v1.5.1/panel/index.html), [style.css](file:///d:/Project/Graphframe/flow-v1.5.1/panel/css/style.css), [preset.css](file:///d:/Project/Graphframe/flow-v1.5.1/panel/css/preset.css))
- **Layout Responsif**:
  - Mendukung orientasi landscape (`flex-direction: row`) dan portrait (`@media (orientation: portrait)` -> `column`), dengan `#divider` yang bisa di-drag untuk resize rasio Graph vs Library.
  - Mode mini: pada `@media (orientation: landscape) and (max-height: 130px)`, `#graphPanel` dan `#divider` disembunyikan sehingga hanya tampil grid preset.
- **Area Graph (`#graphPanel-top`)**:
  - Menggunakan 2 `<canvas>` bertumpuk (`#canvasLast` untuk ghost/kurva sebelumnya + `#canvas` untuk kurva aktif) di dalam `#canvas-wrapper` dengan background grid CSS `20% x 20%`.
  - Dua handle control point (`#CP1`, `#CP2`) berupa elemen DOM absolut yang bisa di-drag.
- **Kontrol Utama (`#controls`)**:
  - `#btn_readValue`: membaca easing keyframe terpilih dari AE.
  - `#btn_editBezierValues`: menampilkan dan mengedit nilai cubic-bezier secara manual (`0, 0, 1, 1`).
  - `#btn_saveCurve`: menyimpan kurva ke library.
  - Radio **Ease Direction** (`easeDirection`): `Out` (`2`), `Both` (`0`), `In` (`1`).
  - `#btn_applyValues` (`{ APPLY }`), memiliki state visual `.auto-apply` saat fitur Auto-apply aktif.
- **Library Preset (`#libraryPanel`)**:
  - Dropdown `#ddLibraries` + tombol Create (`+`), Import, Export, Delete library.
  - Grid `.preset` menggunakan thumbnail SVG (`<path>`, `<circle>`), tombol hapus `.deleteButton` saat hover, dan drag-and-drop reorder (`.preset.dragging`).
- **Dynamic Theme** ([_variables.css](file:///d:/Project/Graphframe/flow-v1.5.1/panel/css/_variables.css)):
  - Warna panel (`--color-dark-gray`, `--color-mid-gray`, `--color-panel-gray`) disinkronkan dengan brightness UI After Effects lewat `ThemeManager`.

### 1.3 Fitur & Preferensi ([preferences/preferences.html](file:///d:/Project/Graphframe/flow-v1.5.1/preferences/preferences.html), [custom/analytics.json](file:///d:/Project/Graphframe/flow-v1.5.1/custom/analytics.json))
Berdasarkan UI Preferences, analytics schema, dan simbol modul di `panel.js`:
- **Fokus Domain**: Murni **Cubic Bezier** (tanpa multi-engine procedural seperti Elastic/Bounce/Wave), namun sangat matang di UX keyframe & library:
  - **Auto-apply curve**: langsung menerapkan kurva saat preset diklik atau handle digerakkan, dengan opsi prioritas modifier keyboard (`CURVE` vs `DIRECTION`).
  - **Controls location**: `GRAPH`, `DYNAMIC`, atau `LIBRARY`.
  - **`alwaysCBForExpressions`**: opsi memakai fungsi `cubicbezier` saat menerapkan via expression.
  - **`existingExpressionBehaviour`**: `PROMPT`, `OVERWRITE`, `APPEND`, `SKIP`.
  - **`invalidOvershootBehaviour`**: penanganan properti AE yang tidak mendukung overshoot nilai (mis. `PROMPT`, `CLIP`, `SKIP`, `SEPARATE_DIMENSIONS`).
  - **`readValueUsesEaseDirection`** & **`lastCurveBehaviour`**.
  - **`AE.modifyVelocity`** & **KBar script integration** (`Reveal KBar Script`).
  - **Preflight check**: `AE.isSecurityPrefSet` untuk memastikan *Allow Scripts to Write Files and Access Network* aktif (menampilkan overlay prompt + `AE.openPrefs()` jika belum).

---

## 2. Analisis `neucurve_pro` (NeuCurve Pro v2.12.0)

### 2.1 Identitas & Struktur Proyek
- **Manifest** ([CSXS/manifest.xml](file:///d:/Project/Graphframe/neucurve_pro/CSXS/manifest.xml)):
  - Bundle ID: `com.neucurve.panel.v2`, Versi `2.12.0`, Host: `AEFT [16.0,99.9]` (mendukung mulai AE 2019), Runtime: `CSXS 9.0`.
  - Terdiri dari **3 extension** yang memakai satu entry HTML ([dist/index.html](file:///d:/Project/Graphframe/neucurve_pro/dist/index.html)) dengan routing `?ext=`:
    1. `com.neucurve.panel.main` (`Panel`, "NeuCurve", `Persistent: true`, `320x600`, min `280x480`, debug port `3001`).
    2. `com.neucurve.panel.settings` (`Modeless`, `?ext=settings`, `320x580`, min `280x450`, debug port `3002`).
    3. `com.neucurve.panel.graph` (`Panel`, "NeuCurve Graph Editor", `?ext=graph`, `1120x780`, min `420x360`, debug port `3003`).
- **Frontend** ([dist/assets/index.js](file:///d:/Project/Graphframe/neucurve_pro/dist/assets/index.js), ~562 KB):
  - Dibangun dengan **Svelte + Vite**.
  - Rendering kurva menggunakan **SVG interaktif** (`<svg class="curve-svg">`) dengan sistem koordinat dinamis (auto-fit Y-axis dengan interpolasi halus, zoom mouse wheel, auto-scroll vertikal saat drag mendekati tepi atas/bawah).
  - Sinkronisasi antar panel (`main`, `settings`, `graph`) menggunakan `CSEvent` (`com.neucurve.sync`) dan `localStorage` fallback.
  - Persistensi preset pengguna & kategori di `USER_DATA/neucurve/presets.json` (via Node.js `fs`) + `localStorage`.
- **Host ExtendScript** ([host/index.jsx](file:///d:/Project/Graphframe/neucurve_pro/host/index.jsx), 3.308 baris, ES3 murni):
  - Menyertakan polyfill `console` dan `JSON.stringify` / `JSON.parse` khusus AE 2019.
  - Ring-buffer logger (`NC_DEBUG_LOGS`, maks 200 entri) yang bisa diinspeksi dari DevTools (`__ncLog()`, `__ncClear()`, `__ncDump()`).
  - Dialog file & color picker native AE (`showOpenFileDialog`, `showSaveFileDialog`, `showNativeColorPicker`) sebagai pengganti dialog CEP lama.

### 2.2 Enam Model / Engine Kurva (`P` enum)
Di frontend (`ca(model, params, t)`) dan host (`host/index.jsx`), NeuCurve memodelkan 6 tipe kurva:

| ID | Nama | Parameter | Evaluasi & Aplikasi ke AE |
|---:|---|---|---|
| `0` | **Bézier** | `p1x, p1y, p2x, p2y, yStart (0), yEnd (1), isMirrored` | Evaluasi via binary search `t` dari `x` (`oa()` / `tFromX`). Mendukung toggle **Speed Graph** (normalisasi turunan `dy/dx`). Di AE diterapkan lewat `applyCubicBezier` -> `applyBezierSimple` (set `KeyframeEase` langsung; atau `bakeBezierSegment` jika `forceBake` dan handle sangat sempit). Tersedia juga `applyBezierSmartBake` (cari titik kritis `dy/dt = 0` dengan 500 sampel + binary search, sisipkan keyframe di puncak/lembah dengan influence 99%). |
| `1` | **Elastic** | `amplitude, frequency, decay, isMirrored` | Damped cosine dengan koreksi boundary error agar tepat `0` di `t=0` dan `1` di `t=1`:<br>`raw = 1 - amp * exp(-decay * t) * cos(freq * 2π * t)`<br>`ease = raw - (err0 * exp(-2.5 * decay * t) * (1 - t) + err1 * t)`.<br>Diterapkan via **Expression** (`applyElastic`) atau **Bake** otomatis via `wp()`. |
| `2` | **Bounce** | `bounces, stiffness, isMirrored` | Piecewise parabola (`segs = bounces + 1`). Segmen 0 jatuh kuadratik `(t*segs)^2`, segmen berikutnya parabola teredam `1 - stiffness^seg * (1 - nt^2)`. Diterapkan via **Expression** (`applyBounce`) atau **Bake** via `wp()`. |
| `3` | **Steps** | `count, position ("end"\|"start"\|"both"), isMirrored` | Tangga diskrit (`floor`, `ceil`, `round`). Di AE diterapkan via `applyStepsToGroup`: menghapus key tengah dan membuat keyframe baru bertipe `KeyframeInterpolationType.HOLD`. Mendukung nilai skalar, array, dan `Shape` (interpolasi vertex & tangent). |
| `4` | **Custom** | `points: [{x, y, cx1, cy1, cx2, cy2}], yStart, yEnd, mode ("bake"\|"expression"), bakeResolution, isMirrored` | Editor kurva freeform bergaya Pen Tool (hingga 7 anchor point di UI). Mendukung double-click kurva untuk split segmen (algoritma de Casteljau `Mp()`), double-click node untuk hapus, `Alt+Drag` pecah kontinuitas handle, `Ctrl/Cmd+Click` toggle/hapus handle, `Shift+Drag` snap ke grid presisi, dan marquee selection. Di AE: jika 2 node & `bake`, didelegasikan ke `applyBezierSimple`; jika 3+ node & `bake`, membuat anchor keyframe dan menghitung `speedIn`/`speedOut` + `inInfluence`/`outInfluence` langsung dari `cx1,cy1,cx2,cy2`; jika `expression`, menyuntikkan `evalPiecewiseBezier`. |
| `5` | **Wave** | `frequency, amplitude, decay, sharpness, skew, isMirrored` | Osilasi kontinu berpusat di `0.5` dengan envelope `exp(-decay * t)`. Parameter `skew` menggeser fase di tiap siklus (sine <-> sawtooth), dan `sharpness` memadukan gelombang sinus murni ke gelombang segitiga (`sharpness > 0`) atau membentuk kurva pangkat (`sharpness <= 0`). Diterapkan via **Expression** (`applyWave`) atau **Bake** via `wp()`. |

### 2.3 Konversi Kurva Prosedural ke Keyframe (`wp()` Smart Sampler)
Ketika mode **Bake to Keyframes** aktif pada Elastic, Bounce, atau Wave:
1. Kurva di-sampling `2000` titik (`0..1`).
2. Mendeteksi seluruh titik ekstrem lokal (perubahan tanda `y[i] - y[i-1]`).
3. Memfilter titik yang terlalu rapat (`minGapX = 0.006`, `minGapY = 0.0015`) kecuali kemiringan sangat curam (`|dy| > 40 * dx`).
4. Menghitung kemiringan kiri & kanan (`slopeWin = 3`) dan membentuk segmen cubic bezier `cx1, cy1, cx2, cy2` dengan panjang handle `1/3` lebar segmen.
5. Hasilnya dikirim ke `applyCustomPath` mode `"bake"`.

### 2.4 Integrasi Mendalam dengan Engine After Effects ([host/index.jsx](file:///d:/Project/Graphframe/neucurve_pro/host/index.jsx))
Detail teknis krusial yang sudah diselesaikan di NeuCurve:
1. **Seleksi Keyframe AE 2024+**:
   - `applyExpressionToSelected` mengutamakan `comp.selectedProperties` (karena di AE modern memilih keyframe sering tidak menyorot layer pada `comp.selectedLayers`), dengan fallback ke `comp.selectedLayers`.
2. **Kompensasi Time Stretch Layer**:
   - Menelusuri `prop.parentProperty` hingga ke Layer (`AVLayer`, `ShapeLayer`, `TextLayer`, `CameraLayer`, `LightLayer`) untuk membaca `layer.stretch / 100.0`.
   - Saat **Apply**, kecepatan dikalikan `stretchFactor`; saat **Read**, kecepatan dibagi `stretchFactor`. Tanpa ini, kurva pada layer yang di-stretch akan meleset.
3. **Penanganan Semua `PropertyValueType`**:
   - `SHAPE` & `CUSTOM_VALUE` (mis. Mask Path, Mesh Warp, Liquify): tidak bisa diberi speed berbasis delta numerik/expression penuh; memakai `dv = 1.0` untuk bezier simple dan menolak Steps/Custom multi-keyframe/Expression dengan pesan error jelas.
   - `COLOR`: diperlakukan dengan `dv = 1.0` untuk temporal ease.
   - `TwoD_SPATIAL` & `ThreeD_SPATIAL` (Position): AE hanya menerima array `KeyframeEase` **1 elemen** (kecepatan sepanjang lintasan spasial), dihitung dari jarak Euclidean `sqrt(dx^2 + dy^2 + dz^2)`.
   - Multi-dimensi reguler (`Scale`, dll.): menghitung array `KeyframeEase` **per sumbu** (`dim`).
   - `dimensionsSeparated`: saat rig menulis expression ke Position, dicek lewat `prop.dimensionsSeparated === true` lalu menulis ke `getSeparationFollower(0..2)`.
4. **Read Curve from AE (`readGraphFromAE`)**:
   - Mendukung **1-Keyframe Auto-Neighborhood Detection** (jika hanya 1 key dipilih, otomatis baca `[k-1, k, k+1]` atau pasangan sebelahnya).
   - Untuk properti spasial, menghitung proyeksi bertanda (`signedDist` via dot product terhadap arah `v2 - v1`) agar nilai `y` ternormalisasi akurat termasuk saat ada overshoot spasial.
   - Mengembalikan `model: 0` (Bezier) jika 2 keyframe, atau `model: 4` (Custom) jika ≥ 3 keyframe.
5. **Expression Codegen (`ncEase`) & Preset Rigging**:
   - Fungsi helper `Jv()` menghasilkan kode ES3 self-contained `ncEase(t)` untuk disisipkan ke preset dinamis (*Count Up*, *Stagger*).
   - **Expression Presets (`Uu`)**:
     - *Text Animations*: `Typewriter Smooth`, `Overshoot Slide Up`, `Explosion Trigger` (2 animator + marker `"Explode Here"`), `Count Up` (Source Text + separator ribuan + format `#`), `Number Carousel` (auto-duplikasi hingga 20 layer + layer teks `"Carousel Clock"`).
     - *Transform & Utility*: `Smart Wiggle`, `Auto Rotate`, `Elastic Bounce`.
     - *Advanced Rigs*: `Stagger` (`NC Stagger Controller` Null + `ncEase` distribution), `Carousel Rig` (3D Null), `3D Orbit` (Auto-orient kamera), `Proximity Repel` (`sourceRectAtTime` + `toComp`/`fromComp`), `Sphere Formation` (distribusi Fibonacci 3D), serta `gravity_rig` di `host/index.jsx` (simulasi fisika tumbukan multi-benda berbasis frame loop).
   - **Remove Expressions (`removeExpressions`)**: membersihkan expression pada properti terpilih, animator `NeuCurve ...`, efek slider `NC ...`, dan marker `"Explode Here"`.
6. **Fitur Produktivitas & Kustomisasi Lainnya**:
   - **Isolated Undo/Redo**: history stack internal 100 langkah (`Ctrl+Z` / `Ctrl+Shift+Z` / `Ctrl+Y`) terpisah dari Undo AE.
   - **Live Playhead Sync (`getPlayheadInfo`)**: polling adaptif (100ms saat berubah / 1000ms idle; 300ms / 2000ms di AE 2019) untuk menggambar posisi playhead pada grafik.
   - **Preview Strip**: animasi bola + motion trail 1000ms memakai fungsi easing aktif.
   - **Invert / Mirror (`El()`)**: membalik kurva secara geometris (Bezier & Custom) atau flag `isMirrored` (Elastic/Bounce/Wave).
   - **Expression Tab**: copy expression aktif & **Import** dengan regex parser (termasuk format CSS `cubic-bezier(...)`).
   - **Theme & Background Media**: kustomisasi warna UI/garis/handle, ketebalan & ukuran node, background panel (warna/gradient/image/video blur+dim+opacity), serta background grafik (image/GIF/video dengan fitur trim loop).

---

## 3. Perbandingan Ringkas

| Aspek | Flow v1.5.1 | NeuCurve Pro v2.12.0 |
|---|---|---|
| **Cakupan Kurva** | Cubic Bezier (fokus tinggi + overshoot handling) | 6 Engine: Bézier, Elastic, Bounce, Steps, Custom (Multi-node), Wave |
| **Teknologi Rendering** | HTML Canvas + DOM handles | SVG + CSS transitions + Preview animasi |
| **Mode Penerapan** | Keyframe Bezier + opsi expression `cubicbezier` | Keyframe Ease, Smart Bake (extrema), Hold Steps, Custom Anchor, & Expression penuh |
| **Arsitektur Panel** | CEP Panel + Preferences Modal + About Modeless | CEP Main Panel + Expanded Graph Panel + Settings Modeless + `CSEvent` sync |
| **Library Preset** | Multi-library terpisah + Export/Import + KBar script | Built-in + My Presets + Categories + Favorites + Recent + Warna + JSON Export/Import |
| **Fitur Tambahan AE** | Ease Direction (In/Out/Both), Velocity Mod, Auto-Apply, Behavior rules untuk expression/overshoot | Read 1-key neighborhood, Speed Graph, Live Playhead, Isolated Undo, Text Animators & 3D/Physics Rigs |

---

## 4. Rencana & Implikasi untuk Proyek Graph AE Berbasis Rust

Untuk membangun proyek **Graph AE dengan bahasa Rust**, ada 2 jalur arsitektur utama yang perlu kita tentukan sebelum mulai menulis kode:

### Opsi A — Native After Effects C++ SDK Plugin + Rust Core (`AEGP` Panel / Dockable UI)
- **Cara kerja**: Rust dikompilasi menjadi static/dynamic library (`cdylib`/`staticlib`) dengan thin C++ shim ke Adobe After Effects SDK (`AEGP` Suite), atau memakai binding Rust-AE SDK, dengan UI dirender langsung menggunakan Rust (`egui` + `wgpu`/`glow`, `iced`, atau `vello`).
- **Kelebihan**:
  - Performa native penuh (tanpa Chromium/CEF), startup instan, penggunaan RAM jauh lebih ringan.
  - Akses langsung ke `AEGP_KeyframeSuite`, `AEGP_StreamSuite`, `AEGP_UndoGroup` tanpa serialisasi JSON/ExtendScript string.
  - Bisa merespons state selection & playhead jauh lebih cepat.
- **Tantangan**:
  - Membutuhkan Adobe After Effects C/C++ SDK dan pembangunan UI dockable panel di Windows (`HWND`) / macOS (`NSView`) sesuai kontrak `AEGP_PanelSuite` (atau membuka window tool/dockable wrapper).
  - Menulis expression & Text Animator kompleks tetap kadang perlu memanggil `AEGP_ExecuteScript()` untuk bagian yang tidak diekspos bersih oleh C API.

### Opsi B — Hybrid Rust (WASM / Local Native Engine) + CEP Panel & ExtendScript Bridge
- **Cara kerja**:
  - **Opsi B1 (Rust -> WebAssembly)**: seluruh math engine, solver bezier, `wp()` smart extrema baker, parser expression, undo stack, dan bahkan canvas renderer (`wgpu`/WebGL2/Canvas2D via `web-sys` atau `egui`-wasm) ditulis dalam Rust, dijalankan di dalam CEP Panel AE, berkomunikasi dengan `host/index.jsx` (mengadopsi semua proteksi `PropertyValueType`, `stretchFactor`, `dimensionsSeparated`, `selectedProperties`).
  - **Opsi B2 (Rust Native Desktop App / Sidecar + CEP Thin Client / WebSocket)**: Rust menjalankan aplikasi GUI native (`egui`/`tauri`/`gpui`) yang sangat responsif dan terhubung ke CEP bridge ringan di AE via WebSocket/IPC lokal.
- **Kelebihan**:
  - Integrasi dengan panel dockable AE dan seluruh DOM/property AE (Text Animators, Effects, Markers, `File.openDialog`, `selectedProperties`) jauh lebih cepat dan teruji stabilitasnya seperti yang terlihat di `neucurve_pro/host/index.jsx`.

### Komponen Inti Rust yang Akan Dibutuhkan (Berlaku untuk Semua Opsi)
1. **`curve-math` crate**:
   - Solver Cubic Bezier (`t_from_x` via Newton-Raphson + bisection fallback, `slope_at_x`, `find_critical_points`).
   - Evaluasi & turunan semua model kurva (`Bezier`, `Elastic`, `Bounce`, `Steps`, `Custom` piecewise + de Casteljau split, `Wave` dengan skew/sharpness/decay).
   - Smart Baker (`smart_sample_to_bezier` ala `wp()` untuk konversi kurva prosedural ke keyframe minimal).
   - Kalkulator `AE KeyframeEase` (`speed`, `influence`, kompensasi `stretch_factor`, handling `Spatial` vs `MultiD` vs `Color/Shape`).
   - Reverse solver (konversi keyframe AE `KeyframeEase` -> koordinat kurva & handle editor).
2. **`expr-codegen` crate**:
   - Generator & parser expression AE (ES3-compatible JS untuk AE engine, `ncEase`, CSS `cubic-bezier(...)` import/export).
3. **`preset-store` crate**:
   - Manajemen preset, kategori, favorites, recent, validasi skema JSON (`serde`), import/export (termasuk kompatibilitas format preset Flow/NeuCurve jika diinginkan), dan history stack Undo/Redo.
4. **`ae-bridge` / `ui` layer**:
   - Antarmuka grafik interaktif (Value Graph + Speed Graph, Live Playhead, Preview Strip, Ease Direction `In/Out/Both`, Auto-Apply) serta komunikasi ke After Effects.

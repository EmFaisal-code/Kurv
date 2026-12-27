mod state;

use std::env;
use std::fs;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::thread;

use kurv_core::{
    CubicBezier, MotionDirection, MotionOutputMode, MotionTimingMode, PresetFilterTab,
    RelPrefsPatch, SampledPresetInput, SaveRelPresetInput,
};
use serde_json::{json, Value};

use crate::state::{
    AddPresetReq, AeEaseReq, AeSolveCustomReq, AeSolveReq, CommitCustomDragReq, CommitDragReq,
    EngineState, ImportCssReq, InsertNodeReq, ModeReq, MotionCompileReq, MotionParamReq,
    MotionQueryReq, PresetQuery, RemoveNodeReq, UpdateBezierReq, UpdateCustomReq,
    UpdateInfluenceReq, UpdateParametricReq,
};

fn main() {
    let args: Vec<String> = env::args().collect();
    let data_dir = resolve_data_dir();
    let ui_dir = resolve_ui_dir();
    let state = Arc::new(Mutex::new(EngineState::new(data_dir)));

    if args.iter().any(|a| a == "--stdio") {
        run_stdio_loop(state);
        return;
    }

    let addr = parse_arg(&args, "--addr").unwrap_or_else(|| "127.0.0.1:4829".to_string());
    let listener = TcpListener::bind(&addr).unwrap_or_else(|err| {
        eprintln!("Failed to bind {addr}: {err}");
        std::process::exit(1);
    });

    println!("Kurv Rust server listening at http://{addr}");
    println!("Serving UI from {}", ui_dir.display());

    for stream in listener.incoming() {
        match stream {
            Ok(sock) => {
                let st = Arc::clone(&state);
                let dir = ui_dir.clone();
                thread::spawn(move || handle_http_connection(sock, st, dir));
            }
            Err(err) => eprintln!("Accept error: {err}"),
        }
    }
}

fn parse_arg(args: &[String], flag: &str) -> Option<String> {
    args.windows(2)
        .find(|w| w[0] == flag)
        .map(|w| w[1].clone())
}

fn resolve_data_dir() -> PathBuf {
    if let Ok(custom) = env::var("KURV_DATA_DIR").or_else(|_| env::var("GRAPHFRAME_DATA_DIR")) {
        return PathBuf::from(custom);
    }
    if let Ok(appdata) = env::var("APPDATA") {
        return PathBuf::from(appdata).join("Kurv");
    }
    env::current_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join(".kurv-data")
}

fn resolve_ui_dir() -> PathBuf {
    if let Ok(custom) = env::var("KURV_UI_DIR").or_else(|_| env::var("GRAPHFRAME_UI_DIR")) {
        return PathBuf::from(custom);
    }
    let cwd = env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    let dist = cwd.join("ui").join("dist");
    if dist.exists() {
        return dist;
    }
    let src = cwd.join("ui").join("src");
    if src.exists() {
        return src;
    }
    if let Ok(exe) = env::current_exe() {
        if let Some(parent) = exe.parent() {
            let sibling = parent.join("ui");
            if sibling.exists() {
                return sibling;
            }
        }
    }
    dist
}

fn run_stdio_loop(state: Arc<Mutex<EngineState>>) {
    let stdin = io::stdin();
    let mut stdout = io::stdout();
    for line in stdin.lock().lines() {
        let Ok(raw) = line else { break };
        if raw.trim().is_empty() {
            continue;
        }
        let resp = match serde_json::from_str::<Value>(&raw) {
            Ok(req) => {
                let id = req.get("id").cloned().unwrap_or(Value::Null);
                let method = req
                    .get("method")
                    .and_then(Value::as_str)
                    .unwrap_or_default();
                let params = req.get("params").cloned().unwrap_or_else(|| json!({}));
                match dispatch_rpc(&state, method, params) {
                    Ok(result) => json!({ "id": id, "ok": true, "result": result }),
                    Err((_code, msg)) => json!({ "id": id, "ok": false, "error": msg }),
                }
            }
            Err(err) => json!({ "id": null, "ok": false, "error": format!("Invalid JSON: {err}") }),
        };
        let _ = writeln!(stdout, "{resp}");
        let _ = stdout.flush();
    }
}

fn handle_http_connection(mut stream: TcpStream, state: Arc<Mutex<EngineState>>, ui_dir: PathBuf) {
    let mut reader = BufReader::new(match stream.try_clone() {
        Ok(s) => s,
        Err(_) => return,
    });

    let mut request_line = String::new();
    if reader.read_line(&mut request_line).unwrap_or(0) == 0 {
        return;
    }
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let raw_target = parts.next().unwrap_or("/");

    let mut content_length: usize = 0;
    loop {
        let mut header_line = String::new();
        if reader.read_line(&mut header_line).unwrap_or(0) == 0 {
            break;
        }
        let trimmed = header_line.trim();
        if trimmed.is_empty() {
            break;
        }
        if let Some((name, val)) = trimmed.split_once(':') {
            if name.eq_ignore_ascii_case("content-length") {
                content_length = val.trim().parse::<usize>().unwrap_or(0);
            }
        }
    }

    if method.eq_ignore_ascii_case("OPTIONS") {
        write_http_response(&mut stream, "204 No Content", "text/plain", &[]);
        return;
    }

    let mut body = vec![0u8; content_length.min(2 * 1024 * 1024)];
    if !body.is_empty() && reader.read_exact(&mut body).is_err() {
        write_json_error(&mut stream, 400, "Failed to read request body");
        return;
    }

    let (path, query_str) = raw_target.split_once('?').unwrap_or((raw_target, ""));

    if path.starts_with("/api/") {
        let payload: Value = if body.is_empty() {
            query_to_json(query_str)
        } else {
            match serde_json::from_slice(&body) {
                Ok(v) => v,
                Err(err) => {
                    write_json_error(&mut stream, 400, &format!("Invalid JSON: {err}"));
                    return;
                }
            }
        };

        let rpc_name = format!("{}:{path}", method.to_uppercase());
        match dispatch_rpc(&state, &rpc_name, payload) {
            Ok(val) => {
                let bytes = serde_json::to_vec(&val).unwrap_or_else(|_| b"{}".to_vec());
                write_http_response(&mut stream, "200 OK", "application/json; charset=utf-8", &bytes);
            }
            Err((status, msg)) => write_json_error(&mut stream, status, &msg),
        }
        return;
    }

    serve_static_file(&mut stream, &ui_dir, path);
}

fn dispatch_rpc(
    state: &Arc<Mutex<EngineState>>,
    route: &str,
    params: Value,
) -> Result<Value, (u16, String)> {
    let mut st = state
        .lock()
        .map_err(|_| (500, "Engine lock poisoned".to_string()))?;

    match route {
        "GET:/api/state" | "state.get" => {
            let q: PresetQuery = serde_json::from_value(params).unwrap_or(PresetQuery {
                tab: PresetFilterTab::All,
                search: String::new(),
            });
            Ok(serde_json::to_value(st.snapshot(q.tab, &q.search)).map_err(ser_err)?)
        }
        "POST:/api/curve" | "curve.set" => {
            let req: UpdateBezierReq = serde_json::from_value(params).map_err(bad_req)?;
            st.set_bezier(
                CubicBezier::clamped(req.p1x, req.p1y, req.p2x, req.p2y),
                req.commit,
            );
            Ok(serde_json::to_value(st.snapshot(PresetFilterTab::All, "")).map_err(ser_err)?)
        }
        "POST:/api/curve/commit-drag" | "curve.commitDrag" => {
            let req: CommitDragReq = serde_json::from_value(params).map_err(bad_req)?;
            st.commit_drag(req.start, req.end);
            Ok(serde_json::to_value(st.snapshot(PresetFilterTab::All, "")).map_err(ser_err)?)
        }
        "POST:/api/curve/invert" | "curve.invert" => {
            st.invert();
            Ok(serde_json::to_value(st.snapshot(PresetFilterTab::All, "")).map_err(ser_err)?)
        }
        "POST:/api/curve/flip-speed" | "curve.flipSpeed" => {
            st.flip_speed();
            Ok(serde_json::to_value(st.snapshot(PresetFilterTab::All, "")).map_err(ser_err)?)
        }
        "POST:/api/curve/reset" | "curve.reset" => {
            st.reset_bezier();
            Ok(serde_json::to_value(st.snapshot(PresetFilterTab::All, "")).map_err(ser_err)?)
        }
        "POST:/api/curve/influence" | "curve.influence" => {
            let req: UpdateInfluenceReq = serde_json::from_value(params).map_err(bad_req)?;
            st.update_influence(req.out_pct, req.in_pct);
            Ok(serde_json::to_value(st.snapshot(PresetFilterTab::All, "")).map_err(ser_err)?)
        }
        "POST:/api/curve/import-css" | "curve.importCss" => {
            let req: ImportCssReq = serde_json::from_value(params).map_err(bad_req)?;
            let parsed = CubicBezier::parse_css(&req.input)
                .ok_or((400, "Could not parse cubic-bezier(...) values".to_string()))?;
            st.set_bezier(parsed, true);
            Ok(serde_json::to_value(st.snapshot(PresetFilterTab::All, "")).map_err(ser_err)?)
        }
        "POST:/api/mode" | "mode.set" => {
            let req: ModeReq = serde_json::from_value(params).map_err(bad_req)?;
            if let Some(e) = req.engine {
                st.set_engine(e);
            }
            if let Some(m) = req.view_mode {
                st.view_mode = m;
            }
            if let Some(d) = req.direction {
                st.direction = d;
            }
            if let Some(seg) = req.focus_segment {
                let target = if seg < 0 { None } else { Some(seg as usize) };
                st.set_focus_segment(target);
            }
            Ok(serde_json::to_value(st.snapshot(PresetFilterTab::All, "")).map_err(ser_err)?)
        }
        "POST:/api/parametric" | "parametric.set" => {
            let req: UpdateParametricReq = serde_json::from_value(params).map_err(bad_req)?;
            st.set_parametric(req);
            Ok(serde_json::to_value(st.snapshot(PresetFilterTab::All, "")).map_err(ser_err)?)
        }
        "POST:/api/parametric/reset" | "parametric.reset" => {
            st.reset_parametric();
            Ok(serde_json::to_value(st.snapshot(PresetFilterTab::All, "")).map_err(ser_err)?)
        }
        "POST:/api/ae/parametric" | "ae.computeParametric" => {
            Ok(serde_json::to_value(st.compute_parametric_ae()).map_err(ser_err)?)
        }
        "POST:/api/custom" | "custom.set" => {
            let req: UpdateCustomReq = serde_json::from_value(params).map_err(bad_req)?;
            st.set_custom(req.custom, req.commit);
            Ok(serde_json::to_value(st.snapshot(PresetFilterTab::All, "")).map_err(ser_err)?)
        }
        "POST:/api/custom/commit-drag" | "custom.commitDrag" => {
            let req: CommitCustomDragReq = serde_json::from_value(params).map_err(bad_req)?;
            st.commit_custom_drag(req.start, req.end);
            Ok(serde_json::to_value(st.snapshot(PresetFilterTab::All, "")).map_err(ser_err)?)
        }
        "POST:/api/custom/insert-node" | "custom.insertNode" => {
            let req: InsertNodeReq = serde_json::from_value(params).unwrap_or(InsertNodeReq { x: None });
            st.insert_custom_node(req.x);
            Ok(serde_json::to_value(st.snapshot(PresetFilterTab::All, "")).map_err(ser_err)?)
        }
        "POST:/api/custom/remove-node" | "custom.removeNode" => {
            let req: RemoveNodeReq = serde_json::from_value(params).map_err(bad_req)?;
            if !st.remove_custom_node(req.index) {
                return Err((400, "Cannot remove endpoint or invalid node index".to_string()));
            }
            Ok(serde_json::to_value(st.snapshot(PresetFilterTab::All, "")).map_err(ser_err)?)
        }
        "POST:/api/undo" | "history.undo" => {
            st.history.undo();
            Ok(serde_json::to_value(st.snapshot(PresetFilterTab::All, "")).map_err(ser_err)?)
        }
        "POST:/api/redo" | "history.redo" => {
            st.history.redo();
            Ok(serde_json::to_value(st.snapshot(PresetFilterTab::All, "")).map_err(ser_err)?)
        }
        "GET:/api/presets" | "presets.list" => {
            let q: PresetQuery = serde_json::from_value(params).unwrap_or(PresetQuery {
                tab: PresetFilterTab::All,
                search: String::new(),
            });
            Ok(serde_json::to_value(st.presets.query(q.tab, &q.search)).map_err(ser_err)?)
        }
        "POST:/api/presets/apply" | "presets.apply" => {
            let id = params
                .get("id")
                .and_then(Value::as_str)
                .ok_or((400, "Missing preset id".to_string()))?;
            if !st.apply_preset(id) {
                return Err((404, format!("Preset '{id}' not found")));
            }
            Ok(serde_json::to_value(st.snapshot(PresetFilterTab::All, "")).map_err(ser_err)?)
        }
        "POST:/api/presets/add" | "presets.add" => {
            let req: AddPresetReq = serde_json::from_value(params).map_err(bad_req)?;
            let created = st.add_custom_preset(req.name, req.kind.as_deref());
            Ok(json!({
                "created": created,
                "snapshot": st.snapshot(PresetFilterTab::All, ""),
            }))
        }
        "POST:/api/presets/favorite" | "presets.favorite" => {
            let id = params
                .get("id")
                .and_then(Value::as_str)
                .ok_or((400, "Missing preset id".to_string()))?;
            let updated = st
                .toggle_favorite(id)
                .ok_or((404, format!("Preset '{id}' not found")))?;
            Ok(json!({
                "updated": updated,
                "snapshot": st.snapshot(PresetFilterTab::All, ""),
            }))
        }
        "POST:/api/presets/delete" | "presets.delete" => {
            let id = params
                .get("id")
                .and_then(Value::as_str)
                .ok_or((400, "Missing preset id".to_string()))?;
            if !st.delete_custom_preset(id) {
                return Err((400, "Preset cannot be deleted or does not exist".to_string()));
            }
            Ok(serde_json::to_value(st.snapshot(PresetFilterTab::All, "")).map_err(ser_err)?)
        }
        "GET:/api/presets/export" | "presets.export" => {
            let data = st.export_presets();
            Ok(json!({ "data": data }))
        }
        "POST:/api/presets/import" | "presets.import" => {
            let raw = params
                .get("raw")
                .and_then(Value::as_str)
                .ok_or((400, "Missing raw preset payload".to_string()))?;
            let imported = st
                .import_presets(raw)
                .map_err(|e| (400, e))?;
            Ok(json!({
                "imported": imported,
                "snapshot": st.snapshot(PresetFilterTab::All, "")
            }))
        }
        "POST:/api/presets/rename" | "presets.rename" => {
            let id = params
                .get("id")
                .and_then(Value::as_str)
                .ok_or((400, "Missing preset id".to_string()))?;
            let name = params
                .get("name")
                .and_then(Value::as_str)
                .ok_or((400, "Missing preset name".to_string()))?
                .to_string();
            if st.rename_preset(id, name).is_none() {
                return Err((400, "Preset not found or invalid name".to_string()));
            }
            Ok(serde_json::to_value(st.snapshot(PresetFilterTab::All, "")).map_err(ser_err)?)
        }
        "POST:/api/presets/duplicate" | "presets.duplicate" => {
            let id = params
                .get("id")
                .and_then(Value::as_str)
                .ok_or((400, "Missing preset id".to_string()))?;
            if st.duplicate_preset(id).is_none() {
                return Err((404, "Preset not found".to_string()));
            }
            Ok(serde_json::to_value(st.snapshot(PresetFilterTab::All, "")).map_err(ser_err)?)
        }
        "POST:/api/presets/color" | "presets.color" => {
            let id = params
                .get("id")
                .and_then(Value::as_str)
                .ok_or((400, "Missing preset id".to_string()))?;
            let accent_hex = params
                .get("accent_hex")
                .and_then(Value::as_str)
                .ok_or((400, "Missing accent_hex".to_string()))?
                .to_string();
            if st.set_preset_color(id, accent_hex).is_none() {
                return Err((400, "Preset not found or invalid hex color".to_string()));
            }
            Ok(serde_json::to_value(st.snapshot(PresetFilterTab::All, "")).map_err(ser_err)?)
        }
        "POST:/api/presets/category" | "presets.category" => {
            let id = params
                .get("id")
                .and_then(Value::as_str)
                .ok_or((400, "Missing preset id".to_string()))?;
            let category = params
                .get("category")
                .and_then(Value::as_str)
                .map(|s| s.to_string());
            if st.set_preset_category(id, category).is_none() {
                return Err((404, "Preset not found".to_string()));
            }
            Ok(serde_json::to_value(st.snapshot(PresetFilterTab::All, "")).map_err(ser_err)?)
        }
        "POST:/api/presets/reorder" | "presets.reorder" => {
            let drag_id = params
                .get("drag_id")
                .and_then(Value::as_str)
                .ok_or((400, "Missing drag_id".to_string()))?;
            let target_id = params
                .get("target_id")
                .and_then(Value::as_str)
                .ok_or((400, "Missing target_id".to_string()))?;
            st.move_preset(drag_id, target_id);
            Ok(serde_json::to_value(st.snapshot(PresetFilterTab::All, "")).map_err(ser_err)?)
        }
        "POST:/api/settings" | "settings.update" => {
            let next = serde_json::from_value(params).map_err(bad_req)?;
            st.update_settings(next);
            Ok(serde_json::to_value(st.snapshot(PresetFilterTab::All, "")).map_err(ser_err)?)
        }
        "POST:/api/settings/reset" | "settings.reset" => {
            st.reset_settings();
            Ok(serde_json::to_value(st.snapshot(PresetFilterTab::All, "")).map_err(ser_err)?)
        }
        "POST:/api/ae/ease" | "ae.computeEase" => {
            let req: AeEaseReq = serde_json::from_value(params).unwrap_or(AeEaseReq {
                dt: 1.0,
                dv: 100.0,
                stretch: 1.0,
            });
            Ok(serde_json::to_value(st.compute_ae_ease(req.dt, req.dv, req.stretch)).map_err(ser_err)?)
        }
        "POST:/api/ae/solve" | "ae.solveFromAe" => {
            let req: AeSolveReq = serde_json::from_value(params).map_err(bad_req)?;
            st.solve_from_ae(
                req.out_influence,
                req.out_speed,
                req.in_influence,
                req.in_speed,
                req.dt,
                req.dv,
                req.stretch,
            );
            Ok(serde_json::to_value(st.snapshot(PresetFilterTab::All, "")).map_err(ser_err)?)
        }
        "POST:/api/ae/custom-ease" | "ae.computeCustomEase" => {
            let req: AeEaseReq = serde_json::from_value(params).unwrap_or(AeEaseReq {
                dt: 1.0,
                dv: 100.0,
                stretch: 1.0,
            });
            Ok(serde_json::to_value(st.compute_custom_ae_ease(req.dt, req.dv, req.stretch)).map_err(ser_err)?)
        }
        "POST:/api/ae/solve-custom" | "ae.solveCustomFromAe" => {
            let req: AeSolveCustomReq = serde_json::from_value(params).map_err(bad_req)?;
            if !st.solve_custom_from_ae(&req.segments) {
                return Err((400, "Need at least 1 keyframe segment".to_string()));
            }
            Ok(serde_json::to_value(st.snapshot(PresetFilterTab::All, "")).map_err(ser_err)?)
        }
        "GET:/api/motion-lab" | "motionLab.get" => {
            let q: MotionQueryReq = serde_json::from_value(params).unwrap_or(MotionQueryReq {
                cat: "all".to_string(),
                search: String::new(),
            });
            Ok(serde_json::to_value(st.motion_lab_snapshot(&q.cat, &q.search)).map_err(ser_err)?)
        }
        "POST:/api/motion-lab/select" | "motionLab.select" => {
            let uid = params
                .get("uid")
                .and_then(Value::as_str)
                .ok_or((400, "Missing uid".to_string()))?;
            let cat = params.get("cat").and_then(Value::as_str).unwrap_or("all");
            let search = params.get("search").and_then(Value::as_str).unwrap_or("");
            if !st.motion_lab_select(uid) {
                return Err((404, format!("Preset '{uid}' not found")));
            }
            Ok(serde_json::to_value(st.motion_lab_snapshot(cat, search)).map_err(ser_err)?)
        }
        "POST:/api/motion-lab/direction" | "motionLab.direction" => {
            let dir: MotionDirection = serde_json::from_value(
                params.get("direction").cloned().unwrap_or(Value::Null),
            )
            .map_err(bad_req)?;
            let cat = params.get("cat").and_then(Value::as_str).unwrap_or("all");
            let search = params.get("search").and_then(Value::as_str).unwrap_or("");
            st.motion_lab_direction(dir);
            Ok(serde_json::to_value(st.motion_lab_snapshot(cat, search)).map_err(ser_err)?)
        }
        "POST:/api/motion-lab/timing" | "motionLab.timing" => {
            let mode: MotionTimingMode = serde_json::from_value(
                params.get("timing_mode").cloned().unwrap_or_else(|| json!("layer")),
            )
            .map_err(bad_req)?;
            let fit_pct = params.get("layer_fit_pct").and_then(Value::as_f64);
            let cat = params.get("cat").and_then(Value::as_str).unwrap_or("all");
            let search = params.get("search").and_then(Value::as_str).unwrap_or("");
            st.motion_lab_timing(mode, fit_pct);
            Ok(serde_json::to_value(st.motion_lab_snapshot(cat, search)).map_err(ser_err)?)
        }
        "POST:/api/motion-lab/output" | "motionLab.output" => {
            let mode: MotionOutputMode = serde_json::from_value(
                params.get("output_mode").cloned().unwrap_or_else(|| json!("expression")),
            )
            .map_err(bad_req)?;
            let cat = params.get("cat").and_then(Value::as_str).unwrap_or("all");
            let search = params.get("search").and_then(Value::as_str).unwrap_or("");
            st.motion_lab_output_mode(mode);
            Ok(serde_json::to_value(st.motion_lab_snapshot(cat, search)).map_err(ser_err)?)
        }
        "POST:/api/motion-lab/animator-options" | "motionLab.animatorOptions" => {
            let opts: kurv_core::AnimatorOptions = serde_json::from_value(
                params.get("animator_options").cloned().unwrap_or_else(|| params.clone()),
            )
            .map_err(bad_req)?;
            let cat = params.get("cat").and_then(Value::as_str).unwrap_or("all");
            let search = params.get("search").and_then(Value::as_str).unwrap_or("");
            st.motion_lab_animator_options(opts);
            Ok(serde_json::to_value(st.motion_lab_snapshot(cat, search)).map_err(ser_err)?)
        }
        "POST:/api/motion-lab/param" | "motionLab.param" => {
            let req: MotionParamReq = serde_json::from_value(params.clone()).map_err(bad_req)?;
            let cat = params.get("cat").and_then(Value::as_str).unwrap_or("all");
            let search = params.get("search").and_then(Value::as_str).unwrap_or("");
            st.motion_lab_set_param(&req.name, req.value);
            Ok(serde_json::to_value(st.motion_lab_snapshot(cat, search)).map_err(ser_err)?)
        }
        "POST:/api/motion-lab/reset" | "motionLab.reset" => {
            let cat = params.get("cat").and_then(Value::as_str).unwrap_or("all");
            let search = params.get("search").and_then(Value::as_str).unwrap_or("");
            st.motion_lab_reset_params();
            Ok(serde_json::to_value(st.motion_lab_snapshot(cat, search)).map_err(ser_err)?)
        }
        "POST:/api/motion-lab/favorite" | "motionLab.favorite" => {
            let uid = params
                .get("uid")
                .and_then(Value::as_str)
                .ok_or((400, "Missing uid".to_string()))?;
            let cat = params.get("cat").and_then(Value::as_str).unwrap_or("all");
            let search = params.get("search").and_then(Value::as_str).unwrap_or("");
            let fav = st.motion_lab_toggle_fav(uid);
            Ok(json!({
                "favorite": fav,
                "motion_lab": st.motion_lab_snapshot(cat, search),
            }))
        }
        "POST:/api/motion-lab/save" | "motionLab.save" => {
            let name = params.get("name").and_then(Value::as_str);
            let created = st
                .motion_lab_save_custom(name)
                .ok_or((400, "No active preset to save".to_string()))?;
            Ok(json!({
                "created": created,
                "motion_lab": st.motion_lab_snapshot("custom", ""),
            }))
        }
        "POST:/api/motion-lab/sample" | "motionLab.sample" => {
            let input: SampledPresetInput = serde_json::from_value(params).map_err(bad_req)?;
            let created = st.motion_lab_save_sampled(input);
            Ok(json!({
                "created": created,
                "motion_lab": st.motion_lab_snapshot("custom", ""),
            }))
        }
        "POST:/api/motion-lab/delete" | "motionLab.delete" => {
            let uid = params
                .get("uid")
                .and_then(Value::as_str)
                .ok_or((400, "Missing uid".to_string()))?;
            let cat = params.get("cat").and_then(Value::as_str).unwrap_or("custom");
            let search = params.get("search").and_then(Value::as_str).unwrap_or("");
            if !st.motion_lab_delete_custom(uid) {
                return Err((400, "Preset cannot be deleted or not found".to_string()));
            }
            Ok(serde_json::to_value(st.motion_lab_snapshot(cat, search)).map_err(ser_err)?)
        }
        "POST:/api/motion-lab/compile" | "motionLab.compile" => {
            let req: MotionCompileReq = serde_json::from_value(params).unwrap_or(MotionCompileReq {
                uid: None,
                direction: None,
                timing_mode: None,
                layer_fit_pct: None,
                params: None,
            });
            let compiled = st
                .motion_lab_compile(
                    req.uid.as_deref(),
                    req.direction,
                    req.timing_mode,
                    req.layer_fit_pct,
                    req.params.as_ref(),
                )
                .ok_or((404, "Preset not found".to_string()))?;
            Ok(json!({
                "compiled": compiled,
                "existing_expr_policy": st.settings.existing_expr,
            }))
        }
        "GET:/api/rel-presets" | "relPresets.list" => {
            Ok(serde_json::to_value(st.rel_presets_snapshot()).map_err(ser_err)?)
        }
        "POST:/api/rel-presets/save" | "relPresets.save" => {
            let input: SaveRelPresetInput = serde_json::from_value(params).map_err(bad_req)?;
            let created = st
                .rel_presets_save(input)
                .ok_or((400, "Need at least one track with 2+ keyframes".to_string()))?;
            Ok(json!({
                "created": created,
                "snapshot": st.rel_presets_snapshot(),
            }))
        }
        "POST:/api/rel-presets/delete" | "relPresets.delete" => {
            let id = params
                .get("id")
                .and_then(Value::as_str)
                .ok_or((400, "Missing id".to_string()))?;
            if !st.rel_presets_delete(id) {
                return Err((400, "Built-in preset cannot be deleted or not found".to_string()));
            }
            Ok(serde_json::to_value(st.rel_presets_snapshot()).map_err(ser_err)?)
        }
        "POST:/api/rel-presets/rename" | "relPresets.rename" => {
            let id = params
                .get("id")
                .and_then(Value::as_str)
                .ok_or((400, "Missing id".to_string()))?;
            let name = params
                .get("name")
                .and_then(Value::as_str)
                .ok_or((400, "Missing name".to_string()))?;
            if !st.rel_presets_rename(id, name) {
                return Err((400, "Preset cannot be renamed or not found".to_string()));
            }
            Ok(serde_json::to_value(st.rel_presets_snapshot()).map_err(ser_err)?)
        }
        "POST:/api/rel-presets/favorite" | "relPresets.favorite" => {
            let id = params
                .get("id")
                .and_then(Value::as_str)
                .ok_or((400, "Missing id".to_string()))?;
            let fav = st.rel_presets_toggle_fav(id);
            Ok(json!({
                "favorite": fav,
                "snapshot": st.rel_presets_snapshot(),
            }))
        }
        "POST:/api/rel-presets/prefs" | "relPresets.prefs" => {
            let patch: RelPrefsPatch = serde_json::from_value(params).map_err(bad_req)?;
            st.rel_presets_patch_prefs(patch);
            Ok(serde_json::to_value(st.rel_presets_snapshot()).map_err(ser_err)?)
        }
        "GET:/api/bundle/export" | "bundle.export" => {
            Ok(st.export_bundle())
        }
        "POST:/api/bundle/import" | "bundle.import" => {
            let bundle_val = params.get("bundle").cloned().unwrap_or(params);
            let (imported_presets, imported_rigs, applied_settings) =
                st.import_bundle(bundle_val).map_err(|e| (400, e))?;
            Ok(json!({
                "imported_presets": imported_presets,
                "imported_rigs": imported_rigs,
                "applied_settings": applied_settings,
                "snapshot": st.snapshot(PresetFilterTab::All, ""),
                "motion_lab": st.motion_lab_snapshot("all", ""),
            }))
        }
        _ => Err((404, format!("Unknown endpoint: {route}"))),
    }
}

fn serve_static_file(stream: &mut TcpStream, ui_dir: &Path, raw_path: &str) {
    let rel = raw_path.trim_start_matches('/');
    let safe_rel = if rel.is_empty() { "index.html" } else { rel };
    if safe_rel.contains("..") {
        write_http_response(stream, "403 Forbidden", "text/plain", b"Forbidden");
        return;
    }

    let mut target = ui_dir.join(safe_rel);
    if !target.exists() || target.is_dir() {
        target = ui_dir.join("index.html");
    }

    match fs::read(&target) {
        Ok(bytes) => {
            let mime = content_type_for(&target);
            write_http_response(stream, "200 OK", mime, &bytes);
        }
        Err(_) => {
            write_http_response(
                stream,
                "404 Not Found",
                "text/plain; charset=utf-8",
                b"UI assets not built yet. Run npm run build in ui/.",
            );
        }
    }
}

fn content_type_for(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()) {
        Some("html") => "text/html; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("js") | Some("mjs") => "application/javascript; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("json") => "application/json; charset=utf-8",
        Some("png") => "image/png",
        _ => "application/octet-stream",
    }
}

fn query_to_json(query: &str) -> Value {
    let mut map = serde_json::Map::new();
    for pair in query.split('&').filter(|s| !s.is_empty()) {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        map.insert(percent_decode(k), Value::String(percent_decode(v)));
    }
    Value::Object(map)
}

fn percent_decode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'+' {
            out.push(' ');
            i += 1;
        } else if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val as char);
                    i += 3;
                    continue;
                }
            }
            out.push('%');
            i += 1;
        } else {
            out.push(bytes[i] as char);
            i += 1;
        }
    }
    out
}

fn write_json_error(stream: &mut TcpStream, code: u16, msg: &str) {
    let status = match code {
        400 => "400 Bad Request",
        404 => "404 Not Found",
        _ => "500 Internal Server Error",
    };
    let payload = serde_json::to_vec(&json!({ "error": msg })).unwrap_or_default();
    write_http_response(stream, status, "application/json; charset=utf-8", &payload);
}

fn write_http_response(stream: &mut TcpStream, status: &str, content_type: &str, body: &[u8]) {
    let header = format!(
        "HTTP/1.1 {status}\r\n\
         Content-Type: {content_type}\r\n\
         Content-Length: {}\r\n\
         Access-Control-Allow-Origin: *\r\n\
         Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n\
         Access-Control-Allow-Headers: Content-Type\r\n\
         Cache-Control: no-store\r\n\
         Connection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(header.as_bytes());
    let _ = stream.write_all(body);
    let _ = stream.flush();
}

fn bad_req(err: serde_json::Error) -> (u16, String) {
    (400, format!("Invalid parameters: {err}"))
}

fn ser_err(err: serde_json::Error) -> (u16, String) {
    (500, format!("Serialization failed: {err}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rpc_lifecycle_works() {
        let dir = env::temp_dir().join("kurv_test_rpc");
        let _ = fs::remove_dir_all(&dir);
        let state = Arc::new(Mutex::new(EngineState::new(dir.clone())));

        let snap = dispatch_rpc(&state, "state.get", json!({})).unwrap();
        assert_eq!(snap["presets"].as_array().unwrap().len(), 12);

        let inv = dispatch_rpc(&state, "curve.invert", json!({})).unwrap();
        assert_eq!(inv["history"]["can_undo"], true);

        let added = dispatch_rpc(&state, "presets.add", json!({ "name": "Test Ease" })).unwrap();
        assert_eq!(added["created"]["name"], "Test Ease");

        let _ = fs::remove_dir_all(&dir);
    }
}

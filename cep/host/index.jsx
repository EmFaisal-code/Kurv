/**
 * Graphframe Phase 1 After Effects ExtendScript Host (ES3 compatible).
 * Handles Bezier Keyframe Read/Apply, Time Stretch compensation,
 * Spatial / Multi-Dimensional PropertyValueType safety, and Playhead sync.
 */

if (typeof JSON !== "object") {
  JSON = {};
}
(function () {
  if (typeof JSON.stringify !== "function") {
    function esc(s) {
      return '"' + String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r/g, "\\r").replace(/\n/g, "\\n") + '"';
    }
    JSON.stringify = function (val) {
      if (val === null) return "null";
      var t = typeof val;
      if (t === "number") return isFinite(val) ? String(val) : "null";
      if (t === "boolean") return val ? "true" : "false";
      if (t === "string") return esc(val);
      if (val instanceof Array) {
        var arr = [];
        for (var i = 0; i < val.length; i++) arr.push(JSON.stringify(val[i]));
        return "[" + arr.join(",") + "]";
      }
      var pairs = [];
      for (var k in val) {
        if (val.hasOwnProperty(k) && typeof val[k] !== "function" && typeof val[k] !== "undefined") {
          pairs.push(esc(k) + ":" + JSON.stringify(val[k]));
        }
      }
      return "{" + pairs.join(",") + "}";
    };
  }
  if (typeof JSON.parse !== "function") {
    JSON.parse = function (str) {
      return eval("(" + str + ")");
    };
  }
})();

function _gfFindLayer(prop) {
  var cur = prop;
  while (cur && cur.parentProperty) {
    cur = cur.parentProperty;
  }
  return cur;
}

function _gfStretchFactor(prop) {
  try {
    var layer = _gfFindLayer(prop);
    if (layer && typeof layer.stretch === "number" && layer.stretch !== 0) {
      return layer.stretch / 100.0;
    }
  } catch (e) { }
  return 1.0;
}

function _gfSelectedKeyProps(comp) {
  var out = [];
  var props = comp.selectedProperties;
  if (!props || props.length === 0) return out;
  for (var i = 0; i < props.length; i++) {
    var p = props[i];
    if (p && p.propertyType === PropertyType.PROPERTY && p.selectedKeys && p.selectedKeys.length > 0) {
      out.push(p);
    }
  }
  return out;
}

function _gfCollectKeyedPropsFromGroup(group, minKeys, out) {
  if (!group || !group.numProperties) return;
  for (var i = 1; i <= group.numProperties; i++) {
    var child = group.property(i);
    if (!child) continue;
    if (child.propertyType === PropertyType.PROPERTY) {
      if (child.numKeys >= minKeys) {
        out.push(child);
      }
    } else if (child.numProperties && child.numProperties > 0) {
      _gfCollectKeyedPropsFromGroup(child, minKeys, out);
    }
  }
}

function _gfScopeEnabled(matchName, scopes) {
  if (!scopes) return true;
  if (matchName === "ADBE Transform Group") return scopes.transform !== false;
  if (matchName === "ADBE Effect Parade") return scopes.effects !== false;
  if (matchName === "ADBE Time Remapping") return scopes.time_remap !== false;
  if (matchName === "ADBE Mask Parade") return scopes.masks !== false;
  if (matchName === "ADBE Text Properties") return scopes.text !== false;
  if (matchName === "ADBE Root Vectors Group") return scopes.shapes !== false;
  return scopes.other !== false;
}

function _gfCollectKeyedPropsFromLayer(layer, minKeys, scopes, out) {
  if (!layer || !layer.numProperties) return;
  for (var i = 1; i <= layer.numProperties; i++) {
    var child = layer.property(i);
    if (!child) continue;
    if (!_gfScopeEnabled(child.matchName, scopes)) continue;
    if (child.propertyType === PropertyType.PROPERTY) {
      if (child.numKeys >= minKeys) {
        out.push(child);
      }
    } else if (child.numProperties && child.numProperties > 0) {
      _gfCollectKeyedPropsFromGroup(child, minKeys, out);
    }
  }
}

function _gfResolveTargetProps(comp, allowLayerFallback, minKeys, scopes) {
  var direct = _gfSelectedKeyProps(comp);
  if (direct.length > 0) {
    return { props: direct, usedLayerFallback: false };
  }
  if (!allowLayerFallback) {
    return { props: [], usedLayerFallback: false };
  }
  var out = [];
  var selProps = comp.selectedProperties;
  if (selProps && selProps.length > 0) {
    for (var i = 0; i < selProps.length; i++) {
      var p = selProps[i];
      if (!p) continue;
      if (p.propertyType === PropertyType.PROPERTY) {
        if (p.numKeys >= minKeys) out.push(p);
      } else if (p.numProperties && p.numProperties > 0) {
        _gfCollectKeyedPropsFromGroup(p, minKeys, out);
      }
    }
  }
  if (out.length === 0 && comp.selectedLayers && comp.selectedLayers.length > 0) {
    for (var l = 0; l < comp.selectedLayers.length; l++) {
      _gfCollectKeyedPropsFromLayer(comp.selectedLayers[l], minKeys, scopes, out);
    }
  }
  return { props: out, usedLayerFallback: out.length > 0 };
}

function _gfTargetKeys(prop, useAllKeys) {
  if (prop.selectedKeys && prop.selectedKeys.length > 0) {
    return _gfSortKeysAsc(prop.selectedKeys);
  }
  if (!useAllKeys) {
    return [];
  }
  var all = [];
  for (var k = 1; k <= prop.numKeys; k++) {
    all.push(k);
  }
  return all;
}

function _gfValueDelta(prop, k1, k2) {
  var pt = prop.propertyValueType;
  if (pt === PropertyValueType.SHAPE || pt === PropertyValueType.CUSTOM_VALUE || pt === PropertyValueType.COLOR) {
    return 1.0;
  }
  var v1 = prop.keyValue(k1);
  var v2 = prop.keyValue(k2);
  if (pt === PropertyValueType.TwoD_SPATIAL || pt === PropertyValueType.ThreeD_SPATIAL) {
    var sum = 0;
    for (var i = 0; i < v1.length; i++) {
      var d = v2[i] - v1[i];
      sum += d * d;
    }
    var dist = Math.sqrt(sum);
    return dist === 0 ? 1.0 : dist;
  }
  if (v1 instanceof Array) {
    return (v2[0] - v1[0]) === 0 ? 1.0 : (v2[0] - v1[0]);
  }
  return (v2 - v1) === 0 ? 1.0 : (v2 - v1);
}

function gf_getStatus() {
  var comp = app.project ? app.project.activeItem : null;
  if (!comp || !(comp instanceof CompItem)) {
    return JSON.stringify({
      ok: true,
      connected: true,
      appVersion: app.version,
      compName: null,
      selectedKeys: 0
    });
  }
  var props = _gfSelectedKeyProps(comp);
  var keyCount = 0;
  if (props.length > 0) keyCount = props[0].selectedKeys.length;
  return JSON.stringify({
    ok: true,
    connected: true,
    appVersion: app.version,
    compName: comp.name,
    selectedProps: props.length,
    selectedKeys: keyCount
  });
}

function _gfSortKeysAsc(keys) {
  var arr = [];
  for (var i = 0; i < keys.length; i++) arr.push(keys[i]);
  arr.sort(function (a, b) { return a - b; });
  return arr;
}

function _gfDominantAxis(prop, kFirst, kLast, keys) {
  var v1 = prop.keyValue(kFirst);
  if (!(v1 instanceof Array)) return -1;
  var bestAxis = 0;
  var bestSpan = 0;
  for (var d = 0; d < v1.length; d++) {
    var minV = v1[d];
    var maxV = v1[d];
    for (var i = 1; i < keys.length; i++) {
      var val = prop.keyValue(keys[i])[d];
      if (val < minV) minV = val;
      if (val > maxV) maxV = val;
    }
    var span = maxV - minV;
    if (span > bestSpan) {
      bestSpan = span;
      bestAxis = d;
    }
  }
  return bestAxis;
}

function _gfApplySegmentEase(prop, k1, k2, dir, outInfluence, outSlope, inInfluence, inSlope, stretch) {
  var pt = prop.propertyValueType;
  var dt = Math.max(1e-5, prop.keyTime(k2) - prop.keyTime(k1));

  if (pt === PropertyValueType.TwoD_SPATIAL || pt === PropertyValueType.ThreeD_SPATIAL ||
    pt === PropertyValueType.SHAPE || pt === PropertyValueType.CUSTOM_VALUE || pt === PropertyValueType.COLOR) {
    var dv = _gfValueDelta(prop, k1, k2);
    var avgSpd = (dv / dt) * stretch;
    var outSpd = (outSlope || 0) * avgSpd;
    var inSpd = (inSlope || 0) * avgSpd;

    if (dir === "out" || dir === "both") {
      prop.setTemporalEaseAtKey(k1, prop.keyInTemporalEase(k1), [new KeyframeEase(outSpd, outInfluence)]);
      prop.setInterpolationTypeAtKey(k1, prop.keyInInterpolationType(k1), KeyframeInterpolationType.BEZIER);
    }
    if (dir === "in" || dir === "both") {
      prop.setTemporalEaseAtKey(k2, [new KeyframeEase(inSpd, inInfluence)], prop.keyOutTemporalEase(k2));
      prop.setInterpolationTypeAtKey(k2, KeyframeInterpolationType.BEZIER, prop.keyOutInterpolationType(k2));
    }
  } else {
    var v1 = prop.keyValue(k1);
    var v2 = prop.keyValue(k2);
    var dims = (v1 instanceof Array) ? v1.length : 1;

    if (dir === "out" || dir === "both") {
      var outArr = [];
      for (var d = 0; d < dims; d++) {
        var dvDim = (v1 instanceof Array) ? (v2[d] - v1[d]) : (v2 - v1);
        var spd = ((dvDim / dt) * stretch) * (outSlope || 0);
        outArr.push(new KeyframeEase(spd, outInfluence));
      }
      prop.setTemporalEaseAtKey(k1, prop.keyInTemporalEase(k1), outArr);
      prop.setInterpolationTypeAtKey(k1, prop.keyInInterpolationType(k1), KeyframeInterpolationType.BEZIER);
    }
    if (dir === "in" || dir === "both") {
      var inArr = [];
      for (var d2 = 0; d2 < dims; d2++) {
        var dvDim2 = (v1 instanceof Array) ? (v2[d2] - v1[d2]) : (v2 - v1);
        var spd2 = ((dvDim2 / dt) * stretch) * (inSlope || 0);
        inArr.push(new KeyframeEase(spd2, inInfluence));
      }
      prop.setTemporalEaseAtKey(k2, inArr, prop.keyOutTemporalEase(k2));
      prop.setInterpolationTypeAtKey(k2, KeyframeInterpolationType.BEZIER, prop.keyOutInterpolationType(k2));
    }
  }
}

function _gfParseJsonSafe(str) {
  if (!str || typeof str !== "string") return {};
  try {
    return JSON.parse(str);
  } catch (e) {
    return {};
  }
}

function _gfPropHasValueChange(prop, keys) {
  if (!keys || keys.length < 2) return false;
  var pt = prop.propertyValueType;
  if (pt === PropertyValueType.SHAPE || pt === PropertyValueType.CUSTOM_VALUE || pt === PropertyValueType.COLOR) {
    return true;
  }
  var first = prop.keyValue(keys[0]);
  for (var i = 1; i < keys.length; i++) {
    var cur = prop.keyValue(keys[i]);
    if (first instanceof Array) {
      for (var d = 0; d < first.length; d++) {
        if (Math.abs(cur[d] - first[d]) > 1e-4) return true;
      }
    } else {
      if (Math.abs(cur - first) > 1e-4) return true;
    }
  }
  return false;
}

function _gfPropEaseSignature(prop, keys) {
  if (!keys || keys.length < 2) return "";
  var parts = [String(keys.length)];
  var k0 = keys[0];
  var kN = keys[keys.length - 1];
  var totalDt = Math.max(1e-5, prop.keyTime(kN) - prop.keyTime(k0));
  var ax = -1;
  try {
    var v0 = prop.keyValue(k0);
    if (v0 instanceof Array &&
      prop.propertyValueType !== PropertyValueType.TwoD_SPATIAL &&
      prop.propertyValueType !== PropertyValueType.ThreeD_SPATIAL) {
      ax = _gfDominantAxis(prop, k0, kN, keys);
    }
  } catch (e) { }
  for (var i = 0; i < keys.length - 1; i++) {
    var ka = keys[i];
    var kb = keys[i + 1];
    var dt = Math.max(1e-5, prop.keyTime(kb) - prop.keyTime(ka));
    var xRel = Math.round(((prop.keyTime(ka) - prop.keyTime(k0)) / totalDt) * 100);
    var outIdx = (ax >= 0 && prop.keyOutTemporalEase(ka).length > ax) ? ax : 0;
    var inIdx = (ax >= 0 && prop.keyInTemporalEase(kb).length > ax) ? ax : 0;
    var oe = prop.keyOutTemporalEase(ka)[outIdx];
    var ie = prop.keyInTemporalEase(kb)[inIdx];
    var dv = _gfValueDelta(prop, ka, kb);
    if (ax >= 0) {
      var va = prop.keyValue(ka)[ax];
      var vb = prop.keyValue(kb)[ax];
      dv = (vb - va === 0) ? 1.0 : (vb - va);
    }
    var stretch = _gfStretchFactor(prop);
    var avgSpd = (dv / dt) * stretch;
    var outSlope = Math.abs(avgSpd) > 1e-6 ? Math.round((oe.speed / avgSpd) * 50) : 0;
    var inSlope = Math.abs(avgSpd) > 1e-6 ? Math.round((ie.speed / avgSpd) * 50) : 0;
    parts.push(xRel + ":" + Math.round(oe.influence) + ":" + outSlope + ":" + Math.round(ie.influence) + ":" + inSlope);
  }
  return parts.join("|");
}

function _gfCollectKeyedPropsFallbackOnly(comp, minKeys, scopes) {
  var out = [];
  var selProps = comp.selectedProperties;
  if (selProps && selProps.length > 0) {
    for (var i = 0; i < selProps.length; i++) {
      var p = selProps[i];
      if (!p) continue;
      if (p.propertyType === PropertyType.PROPERTY) {
        if (p.numKeys >= minKeys) out.push(p);
      } else if (p.numProperties && p.numProperties > 0) {
        _gfCollectKeyedPropsFromGroup(p, minKeys, out);
      }
    }
  }
  if (out.length === 0 && comp.selectedLayers && comp.selectedLayers.length > 0) {
    for (var l = 0; l < comp.selectedLayers.length; l++) {
      _gfCollectKeyedPropsFromLayer(comp.selectedLayers[l], minKeys, scopes, out);
    }
  }
  return out;
}

function _gfBuildCurveCand(prop, rawKeys, comp, segIdx, mode) {
  if (!prop || !rawKeys || rawKeys.length === 0 || prop.numKeys < 2) return null;
  var keys = _gfSortKeysAsc(rawKeys);
  var k1 = keys[0];
  var k2 = keys.length >= 2 ? keys[keys.length - 1] : (k1 < prop.numKeys ? k1 + 1 : k1 - 1);
  if (mode === "playhead" && typeof segIdx === "number" && segIdx >= 0 && keys.length >= 2 && segIdx < keys.length - 1) {
    k1 = keys[segIdx];
    k2 = keys[segIdx + 1];
  }
  if (k2 < 1 || k2 > prop.numKeys || k1 === k2) return null;
  if (k2 < k1) {
    var tmp = k1;
    k1 = k2;
    k2 = tmp;
  }
  var t1 = prop.keyTime(k1);
  var t2 = prop.keyTime(k2);
  var span = t2 - t1;
  if (span <= 1e-5) return null;
  var animKeys = keys.length >= 2 ? keys : [k1, k2];
  return {
    prop: prop,
    keys: keys,
    k1: k1,
    k2: k2,
    t1: t1,
    t2: t2,
    span: span,
    inRange: (comp.time >= t1 - 1e-4 && comp.time <= t2 + 1e-4),
    hasAnim: _gfPropHasValueChange(prop, animKeys)
  };
}

function _gfPickBestCand(cands) {
  for (var i = 0; i < cands.length; i++) {
    if (cands[i].inRange && cands[i].hasAnim) return cands[i];
  }
  for (var j = 0; j < cands.length; j++) {
    if (cands[j].inRange) return cands[j];
  }
  for (var k = 0; k < cands.length; k++) {
    if (cands[k].hasAnim) return cands[k];
  }
  return cands[0];
}

function _gfAllSameSpan(cands, tol) {
  if (cands.length <= 1) return true;
  var ref = cands[0].span;
  for (var i = 1; i < cands.length; i++) {
    if (Math.abs(cands[i].span - ref) > tol) return false;
  }
  return true;
}

function _gfAllSameCurve(cands) {
  if (cands.length <= 1) return true;
  var ref = _gfPropEaseSignature(cands[0].prop, cands[0].keys.length >= 2 ? cands[0].keys : [cands[0].k1, cands[0].k2]);
  for (var i = 1; i < cands.length; i++) {
    var sig = _gfPropEaseSignature(cands[i].prop, cands[i].keys.length >= 2 ? cands[i].keys : [cands[i].k1, cands[i].k2]);
    if (sig !== ref) return false;
  }
  return true;
}

function _gfResolveCurveTarget(comp, optStr, segIdx, mode) {
  var opts = _gfParseJsonSafe(optStr);
  var allowFallback = !!opts.applyLayerAllKeys;
  var scopes = opts.layerFallbackScopes || null;

  var directProps = _gfSelectedKeyProps(comp);
  var directCands = [];
  for (var i = 0; i < directProps.length; i++) {
    var cand = _gfBuildCurveCand(directProps[i], directProps[i].selectedKeys, comp, segIdx, mode);
    if (cand) directCands.push(cand);
  }
  if (directCands.length > 0) {
    return { cand: _gfPickBestCand(directCands), error: null };
  }

  if (!allowFallback) {
    return { cand: null, error: "Select at least 1 keyframe in After Effects." };
  }

  var fbProps = _gfCollectKeyedPropsFallbackOnly(comp, 2, scopes);
  var fbCands = [];
  for (var j = 0; j < fbProps.length; j++) {
    var fbCand = _gfBuildCurveCand(fbProps[j], _gfTargetKeys(fbProps[j], true), comp, segIdx, mode);
    if (fbCand) fbCands.push(fbCand);
  }
  if (fbCands.length === 0) {
    return { cand: null, error: "Select at least 1 keyframe in After Effects." };
  }
  if (fbCands.length === 1) {
    return { cand: fbCands[0], error: null };
  }

  var tol = Math.max(1e-3, comp.frameDuration * 0.5);
  if (_gfAllSameSpan(fbCands, tol)) {
    return { cand: _gfPickBestCand(fbCands), error: null };
  }

  var inRangeCands = [];
  for (var k = 0; k < fbCands.length; k++) {
    if (fbCands[k].inRange) inRangeCands.push(fbCands[k]);
  }
  if (inRangeCands.length > 0 && _gfAllSameSpan(inRangeCands, tol)) {
    return { cand: _gfPickBestCand(inRangeCands), error: null };
  }
  if (mode === "read" && _gfAllSameCurve(fbCands)) {
    return { cand: _gfPickBestCand(fbCands), error: null };
  }
  if (mode === "playhead") {
    return { cand: null, error: null };
  }
  return { cand: null, error: "Properties have different keyframe lengths. Select keyframes directly." };
}

function gf_getPlayhead(segIdx, optStr) {
  var comp = app.project ? app.project.activeItem : null;
  if (!comp || !(comp instanceof CompItem)) {
    return JSON.stringify({ ok: false });
  }
  var fps = 1.0 / comp.frameDuration;
  var frame = Math.round(comp.time / comp.frameDuration);

  var hasRange = false;
  var norm = 0.0;
  var inRange = false;
  var resolved = _gfResolveCurveTarget(comp, optStr, segIdx, "playhead");
  if (resolved.cand) {
    hasRange = true;
    norm = (comp.time - resolved.cand.t1) / resolved.cand.span;
    inRange = resolved.cand.inRange;
  }

  return JSON.stringify({
    ok: true,
    frame: frame,
    fps: fps,
    time: comp.time,
    compName: comp.name,
    hasRange: hasRange,
    norm: norm,
    inRange: inRange
  });
}

function gf_readBezier(optStr) {
  var comp = app.project ? app.project.activeItem : null;
  if (!comp || !(comp instanceof CompItem)) {
    return JSON.stringify({ ok: false, error: "No active composition." });
  }
  var resolved = _gfResolveCurveTarget(comp, optStr, -1, "read");
  if (!resolved.cand) {
    return JSON.stringify({ ok: false, error: resolved.error || "Select at least 1 keyframe in After Effects." });
  }
  var prop = resolved.cand.prop;
  var keys = resolved.cand.keys;
  var stretch = _gfStretchFactor(prop);

  if (keys.length >= 3) {
    var tFirst = prop.keyTime(keys[0]);
    var tLast = prop.keyTime(keys[keys.length - 1]);
    var totalDt = Math.max(1e-5, tLast - tFirst);
    var pt = prop.propertyValueType;
    var isSpatial = (pt === PropertyValueType.TwoD_SPATIAL || pt === PropertyValueType.ThreeD_SPATIAL);
    var isOpaque = (pt === PropertyValueType.SHAPE || pt === PropertyValueType.CUSTOM_VALUE || pt === PropertyValueType.COLOR);
    var domAxis = (!isSpatial && !isOpaque) ? _gfDominantAxis(prop, keys[0], keys[keys.length - 1], keys) : -1;

    var yVals = [];
    if (isOpaque) {
      for (var oi = 0; oi < keys.length; oi++) {
        yVals.push(oi / (keys.length - 1));
      }
    } else if (isSpatial) {
      var cum = [0.0];
      var totalDist = 0.0;
      for (var si = 0; si < keys.length - 1; si++) {
        var sd = _gfValueDelta(prop, keys[si], keys[si + 1]);
        totalDist += sd;
        cum.push(totalDist);
      }
      if (totalDist < 1e-5) totalDist = 1.0;
      for (var sj = 0; sj < cum.length; sj++) {
        yVals.push(cum[sj] / totalDist);
      }
    } else {
      var firstVal = prop.keyValue(keys[0]);
      var lastVal = prop.keyValue(keys[keys.length - 1]);
      var v0 = (domAxis >= 0) ? firstVal[domAxis] : firstVal;
      var vN = (domAxis >= 0) ? lastVal[domAxis] : lastVal;
      var totalSpan = vN - v0;
      if (Math.abs(totalSpan) < 1e-4) {
        var maxDev = 0.0;
        for (var vi = 1; vi < keys.length; vi++) {
          var vv = (domAxis >= 0) ? prop.keyValue(keys[vi])[domAxis] : prop.keyValue(keys[vi]);
          if (Math.abs(vv - v0) > Math.abs(maxDev)) maxDev = vv - v0;
        }
        totalSpan = (Math.abs(maxDev) < 1e-4) ? 1.0 : maxDev;
      }
      for (var vj = 0; vj < keys.length; vj++) {
        var curV = (domAxis >= 0) ? prop.keyValue(keys[vj])[domAxis] : prop.keyValue(keys[vj]);
        yVals.push((curV - v0) / totalSpan);
      }
    }

    var segments = [];
    for (var idx = 0; idx < keys.length - 1; idx++) {
      var ka = keys[idx];
      var kb = keys[idx + 1];
      var segDt = Math.max(1e-5, prop.keyTime(kb) - prop.keyTime(ka));
      var segOutArr = prop.keyOutTemporalEase(ka);
      var segInArr = prop.keyInTemporalEase(kb);
      var outAxisIdx = (domAxis >= 0 && segOutArr.length > domAxis) ? domAxis : 0;
      var inAxisIdx = (domAxis >= 0 && segInArr.length > domAxis) ? domAxis : 0;
      var segOut = segOutArr[outAxisIdx];
      var segIn = segInArr[inAxisIdx];
      var segDv = _gfValueDelta(prop, ka, kb);
      if (!isSpatial && !isOpaque) {
        var va = (domAxis >= 0) ? prop.keyValue(ka)[domAxis] : prop.keyValue(ka);
        var vb = (domAxis >= 0) ? prop.keyValue(kb)[domAxis] : prop.keyValue(kb);
        segDv = (vb - va === 0) ? 1.0 : (vb - va);
      }
      segments.push({
        x_start: (prop.keyTime(ka) - tFirst) / totalDt,
        y_start: yVals[idx],
        x_end: (prop.keyTime(kb) - tFirst) / totalDt,
        y_end: yVals[idx + 1],
        out_influence: segOut.influence,
        out_speed: segOut.speed,
        in_influence: segIn.influence,
        in_speed: segIn.speed,
        dt: segDt,
        dv: segDv,
        stretch: stretch
      });
    }

    return JSON.stringify({
      ok: true,
      isCustom: true,
      segments: segments,
      compName: comp.name,
      propertyName: prop.name,
      keyCount: keys.length
    });
  }

  var k1 = resolved.cand.k1;
  var k2 = resolved.cand.k2;
  var dt = prop.keyTime(k2) - prop.keyTime(k1);
  var pt2 = prop.propertyValueType;
  var isSp2 = (pt2 === PropertyValueType.TwoD_SPATIAL || pt2 === PropertyValueType.ThreeD_SPATIAL);
  var isOp2 = (pt2 === PropertyValueType.SHAPE || pt2 === PropertyValueType.CUSTOM_VALUE || pt2 === PropertyValueType.COLOR);
  var dv = _gfValueDelta(prop, k1, k2);
  var outIdx2 = 0;
  var inIdx2 = 0;
  if (!isSp2 && !isOp2) {
    var ax2 = _gfDominantAxis(prop, k1, k2, [k1, k2]);
    if (ax2 >= 0) {
      var va2 = prop.keyValue(k1)[ax2];
      var vb2 = prop.keyValue(k2)[ax2];
      dv = (vb2 - va2 === 0) ? 1.0 : (vb2 - va2);
      if (prop.keyOutTemporalEase(k1).length > ax2) outIdx2 = ax2;
      if (prop.keyInTemporalEase(k2).length > ax2) inIdx2 = ax2;
    }
  }
  var outEase = prop.keyOutTemporalEase(k1)[outIdx2];
  var inEase = prop.keyInTemporalEase(k2)[inIdx2];

  return JSON.stringify({
    ok: true,
    isCustom: false,
    outInfluence: outEase.influence,
    outSpeed: outEase.speed,
    inInfluence: inEase.influence,
    inSpeed: inEase.speed,
    dt: dt,
    dv: dv,
    stretch: stretch,
    compName: comp.name,
    propertyName: prop.name,
    keyCount: keys.length
  });
}

function gf_applyBezier(payloadStr) {
  var comp = app.project ? app.project.activeItem : null;
  if (!comp || !(comp instanceof CompItem)) {
    return JSON.stringify({ ok: false, error: "No active composition." });
  }
  var req = JSON.parse(payloadStr);
  var target = _gfResolveTargetProps(comp, !!req.applyLayerAllKeys, 2, req.layerFallbackScopes);
  var props = target.props;
  if (props.length === 0) {
    return JSON.stringify({ ok: false, error: "Select at least 2 keyframes to apply easing." });
  }

  var dir = req.direction || "both";
  var updated = 0;

  app.beginUndoGroup("Kurv Bezier Ease");
  try {
    for (var pIdx = 0; pIdx < props.length; pIdx++) {
      var prop = props[pIdx];
      var keys = _gfTargetKeys(prop, target.usedLayerFallback);
      var stretch = _gfStretchFactor(prop);

      if (req.requiresExpression && prop.canSetExpression) {
        if (!(req.existingExprPolicy === "skip" && prop.expressionEnabled && prop.expression !== "")) {
          prop.expression = req.expression;
        }
      }

      if (keys.length < 2) continue;

      for (var i = 0; i < keys.length - 1; i++) {
        _gfApplySegmentEase(
          prop,
          keys[i],
          keys[i + 1],
          dir,
          req.outInfluence,
          req.outSlope,
          req.inInfluence,
          req.inSlope,
          stretch
        );
        updated++;
      }
    }
  } finally {
    app.endUndoGroup();
  }

  if (updated === 0 && !req.requiresExpression) {
    return JSON.stringify({ ok: false, error: "Select at least 2 keyframes to apply easing." });
  }
  return JSON.stringify({ ok: true, updatedSegments: updated, compName: comp.name });
}

function gf_applyCustomCurve(payloadStr) {
  var comp = app.project ? app.project.activeItem : null;
  if (!comp || !(comp instanceof CompItem)) {
    return JSON.stringify({ ok: false, error: "No active composition." });
  }
  var req = JSON.parse(payloadStr);
  var target = _gfResolveTargetProps(comp, !!req.applyLayerAllKeys, 2, req.layerFallbackScopes);
  var props = target.props;
  if (props.length === 0) {
    return JSON.stringify({ ok: false, error: "Select at least 2 keyframes in After Effects." });
  }

  var segs = req.segments || [];
  if (segs.length === 0) {
    return JSON.stringify({ ok: false, error: "No segments to apply." });
  }
  var dir = req.direction || "both";
  var focusedSeg = (typeof req.focused_segment === "number" && req.focused_segment >= 0) ? req.focused_segment : null;
  var updated = 0;

  app.beginUndoGroup("Kurv Custom Ease");
  try {
    for (var pIdx = 0; pIdx < props.length; pIdx++) {
      var prop = props[pIdx];
      var keys = _gfTargetKeys(prop, target.usedLayerFallback);
      var stretch = _gfStretchFactor(prop);
      if (keys.length < 2) continue;

      // Bake extra intermediate keyframes onto a 2-key selection if needed.
      if (keys.length === 2 && segs.length > 1) {
        var kStart = keys[0];
        var kEnd = keys[1];
        var tStart = prop.keyTime(kStart);
        var tEnd = prop.keyTime(kEnd);
        var dtTotal = tEnd - tStart;
        var pt = prop.propertyValueType;
        if (dtTotal > 1e-4) {
          if (pt === PropertyValueType.SHAPE || pt === PropertyValueType.CUSTOM_VALUE) {
            // Sample pre-expression linear interpolation via valueAtTime for opaque AE structs (Channel Range, Mask/Shape Path)
            prop.setInterpolationTypeAtKey(kStart, prop.keyInInterpolationType(kStart), KeyframeInterpolationType.LINEAR);
            prop.setInterpolationTypeAtKey(kEnd, KeyframeInterpolationType.LINEAR, prop.keyOutInterpolationType(kEnd));
            var samples = [];
            for (var nIdx = 0; nIdx < segs.length - 1; nIdx++) {
              var nodeX = segs[nIdx].x_end;
              var nodeY = Math.max(0, Math.min(1, segs[nIdx].y_end));
              var tNew = tStart + nodeX * dtTotal;
              var tSample = tStart + nodeY * dtTotal;
              samples.push({ t: tNew, val: prop.valueAtTime(tSample, false) });
            }
            for (var bIdx = 0; bIdx < samples.length; bIdx++) {
              prop.setValueAtTime(samples[bIdx].t, samples[bIdx].val);
            }
          } else {
            var vStart = prop.keyValue(kStart);
            var vEnd = prop.keyValue(kEnd);
            for (var nIdx2 = 0; nIdx2 < segs.length - 1; nIdx2++) {
              var nodeX2 = segs[nIdx2].x_end;
              var nodeY2 = segs[nIdx2].y_end;
              var tNew2 = tStart + nodeX2 * dtTotal;
              var newVal;
              if (vStart instanceof Array) {
                newVal = [];
                for (var d = 0; d < vStart.length; d++) {
                  var ch = vStart[d] + (vEnd[d] - vStart[d]) * nodeY2;
                  if (pt === PropertyValueType.COLOR) ch = Math.max(0, Math.min(1, ch));
                  newVal.push(ch);
                }
              } else {
                newVal = vStart + (vEnd - vStart) * nodeY2;
              }
              prop.setValueAtTime(tNew2, newVal);
            }
          }
          var bakedKeys = [];
          for (var kIdx = 1; kIdx <= prop.numKeys; kIdx++) {
            var kt = prop.keyTime(kIdx);
            if (kt >= tStart - 1e-5 && kt <= tEnd + 1e-5) {
              prop.setSelectedAtKey(kIdx, true);
              bakedKeys.push(kIdx);
            }
          }
          keys = _gfSortKeysAsc(bakedKeys);
        }
      }

      if (keys.length - 1 === segs.length) {
        if (focusedSeg !== null && dir !== "both" && focusedSeg < segs.length) {
          var fs = segs[focusedSeg];
          _gfApplySegmentEase(prop, keys[focusedSeg], keys[focusedSeg + 1], dir, fs.out_influence, fs.out_slope, fs.in_influence, fs.in_slope, stretch);
          updated++;
        } else {
          for (var sIdx = 0; sIdx < segs.length; sIdx++) {
            var sg = segs[sIdx];
            _gfApplySegmentEase(prop, keys[sIdx], keys[sIdx + 1], "both", sg.out_influence, sg.out_slope, sg.in_influence, sg.in_slope, stretch);
            updated++;
          }
        }
      } else {
        var targetSeg = (focusedSeg !== null && focusedSeg < segs.length) ? segs[focusedSeg] : segs[0];
        for (var j = 0; j < keys.length - 1; j++) {
          _gfApplySegmentEase(prop, keys[j], keys[j + 1], dir, targetSeg.out_influence, targetSeg.out_slope, targetSeg.in_influence, targetSeg.in_slope, stretch);
          updated++;
        }
      }
    }
  } finally {
    app.endUndoGroup();
  }

  if (updated === 0) {
    return JSON.stringify({ ok: false, error: "Could not apply easing to selected keyframes." });
  }
  return JSON.stringify({ ok: true, updatedSegments: updated, compName: comp.name });
}

function gf_applyParametric(payloadStr) {
  var req = JSON.parse(payloadStr);
  if (req.outputMode === "bake") {
    return gf_applyCustomCurve(JSON.stringify({
      segments: req.segments || [],
      direction: "both",
      focused_segment: null,
      applyLayerAllKeys: !!req.applyLayerAllKeys,
      layerFallbackScopes: req.layerFallbackScopes || null
    }));
  }

  var comp = app.project ? app.project.activeItem : null;
  if (!comp || !(comp instanceof CompItem)) {
    return JSON.stringify({ ok: false, error: "No active composition." });
  }
  var target = _gfResolveTargetProps(comp, !!req.applyLayerAllKeys, 2, req.layerFallbackScopes);
  var props = target.props;
  if (props.length === 0) {
    props = comp.selectedProperties;
  }
  if (!props || props.length === 0) {
    return JSON.stringify({ ok: false, error: "Select a keyframed property in After Effects." });
  }

  var updatedProps = 0;
  app.beginUndoGroup("Kurv Parametric Expression");
  try {
    for (var i = 0; i < props.length; i++) {
      var prop = props[i];
      if (!prop || prop.propertyType !== PropertyType.PROPERTY || !prop.canSetExpression) continue;
      if (prop.numKeys < 2) continue;
      if (req.existingExprPolicy === "skip" && prop.expressionEnabled && prop.expression !== "") continue;
      prop.expression = req.expression;
      updatedProps++;
    }
  } finally {
    app.endUndoGroup();
  }

  if (updatedProps === 0) {
    return JSON.stringify({ ok: false, error: "Select at least 1 property with 2+ keyframes." });
  }
  return JSON.stringify({ ok: true, mode: "expression", updatedProps: updatedProps, compName: comp.name });
}

function gf_normalizeKeyframes(payloadStr) {
  var comp = app.project ? app.project.activeItem : null;
  if (!comp || !(comp instanceof CompItem)) {
    return JSON.stringify({ ok: false, error: "No active composition." });
  }
  var req = {};
  if (payloadStr) {
    try { req = JSON.parse(payloadStr); } catch (e) {}
  }
  var target = _gfResolveTargetProps(comp, !!req.applyLayerAllKeys, 1, req.layerFallbackScopes);
  var props = target.props.length > 0 ? target.props : comp.selectedProperties;
  if (!props || props.length === 0) {
    return JSON.stringify({ ok: false, error: "Select keyframes or properties in After Effects." });
  }

  var linearKeys = 0;
  var clearedExpr = 0;
  app.beginUndoGroup("Kurv Normalize Linear");
  try {
    for (var i = 0; i < props.length; i++) {
      var prop = props[i];
      if (!prop) continue;

      if (prop.canSetExpression && prop.expression !== "") {
        prop.expression = "";
        clearedExpr++;
      }

      if (prop.propertyType === PropertyType.PROPERTY && prop.numKeys > 0) {
        var keys = _gfTargetKeys(prop, target.usedLayerFallback);
        for (var k = 0; k < keys.length; k++) {
          var keyIdx = keys[k];
          if (prop.isInterpolationTypeValid(KeyframeInterpolationType.LINEAR)) {
            prop.setInterpolationTypeAtKey(
              keyIdx,
              KeyframeInterpolationType.LINEAR,
              KeyframeInterpolationType.LINEAR
            );
            linearKeys++;
          }
        }
      }
    }
  } finally {
    app.endUndoGroup();
  }

  if (linearKeys === 0 && clearedExpr === 0) {
    return JSON.stringify({ ok: false, error: "Select at least 1 keyframe to normalize." });
  }
  return JSON.stringify({
    ok: true,
    linearKeys: linearKeys,
    clearedExpr: clearedExpr,
    compName: comp.name
  });
}

function gf_readParametric() {
  var comp = app.project ? app.project.activeItem : null;
  if (!comp || !(comp instanceof CompItem)) {
    return JSON.stringify({ ok: false, error: "No active composition." });
  }
  var props = comp.selectedProperties;
  if (!props || props.length === 0) {
    return JSON.stringify({ ok: false, error: "Select a property in After Effects." });
  }
  for (var i = 0; i < props.length; i++) {
    var prop = props[i];
    if (!prop || prop.propertyType !== PropertyType.PROPERTY) continue;
    if (prop.canSetExpression && prop.expression && prop.expression !== "") {
      return JSON.stringify({
        ok: true,
        expression: prop.expression,
        propName: prop.name,
        compName: comp.name
      });
    }
  }
  return JSON.stringify({ ok: false, error: "Selected property has no Parametric expression." });
}

function gf_openUrl(url) {
  try {
    if ($.os.indexOf("Windows") !== -1) {
      system.callSystem('cmd /c start "" "' + url + '"');
    } else {
      system.callSystem('open "' + url + '"');
    }
    return JSON.stringify({ ok: true });
  } catch (e) {
    return JSON.stringify({ ok: false, error: String(e) });
  }
}

function _gfIsArray(v) {
  return v instanceof Array;
}

function _gfGetFillColorProp(fillEffect) {
  try {
    var p1 = fillEffect.property("Color");
    if (p1 && p1.canSetExpression) return p1;
  } catch (e1) {}
  try {
    for (var i = 1; i <= fillEffect.numProperties; i++) {
      var p2 = fillEffect.property(i);
      if (p2 && p2.canSetExpression) {
        if (typeof PropertyValueType !== "undefined" && p2.propertyValueType === PropertyValueType.COLOR) return p2;
      }
    }
  } catch (e2) {}
  return null;
}

function _gfFindShapeFillColorProp(group) {
  if (!group) return null;
  for (var i = 1; i <= group.numProperties; i++) {
    var prop = group.property(i);
    if (!prop) continue;
    if (prop.matchName === "ADBE Vector Graphic - Fill") {
      var cProp = prop.property("ADBE Vector Fill Color");
      if (cProp && cProp.canSetExpression) return cProp;
    }
    if (
      prop.matchName === "ADBE Vector Group" ||
      prop.matchName === "ADBE Vectors Group" ||
      prop.propertyType === PropertyType.INDEXED_GROUP ||
      prop.propertyType === PropertyType.NAMED_GROUP
    ) {
      var found = _gfFindShapeFillColorProp(prop);
      if (found) return found;
    }
  }
  return null;
}

function _gfResolveLayerTargetProp(comp, layer, targetName, presetName) {
  var tLow = String(targetName || "").toLowerCase();
  if (tLow === "position") return layer.transform.position;
  if (tLow === "scale") return layer.transform.scale;
  if (tLow === "rotation") return layer.threeDLayer ? layer.transform.zRotation : layer.transform.rotation;
  if (tLow === "opacity") return layer.transform.opacity;
  if (tLow === "sourcetext" || tLow === "source text" || tLow === "text") {
    var prop = null;
    try { if (layer.text && layer.text.sourceText) prop = layer.text.sourceText; } catch (e1) {}
    if (!prop) {
      try {
        var tp = layer.property("ADBE Text Properties");
        if (tp) prop = tp.property("ADBE Text Document") || tp.property("Source Text") || tp.property(1);
      } catch (e2) {}
    }
    if (!prop) {
      try {
        var newTxtLayer = comp.layers.addText(presetName || "Text");
        newTxtLayer.moveBefore(layer);
        var newTp = newTxtLayer.property("ADBE Text Properties");
        if (newTp) prop = newTp.property("ADBE Text Document") || newTp.property("Source Text");
      } catch (e3) {}
    }
    return prop;
  }
  if (tLow === "color") {
    var col = null;
    if (typeof ShapeLayer !== "undefined" && layer instanceof ShapeLayer) {
      try { col = _gfFindShapeFillColorProp(layer.property("ADBE Root Vectors Group")); } catch (ec1) {}
    }
    if (!col) {
      try {
        var fx = layer.property("ADBE Effect Parade");
        if (fx) {
          for (var e = 1; e <= fx.numProperties; e++) {
            var eff = fx.property(e);
            if (eff && (eff.matchName === "ADBE Fill" || eff.name === "Fill")) {
              col = _gfGetFillColorProp(eff);
              if (col) break;
            }
          }
          if (!col && !(typeof ShapeLayer !== "undefined" && layer instanceof ShapeLayer)) {
            var newFill = fx.addProperty("ADBE Fill");
            if (newFill) col = _gfGetFillColorProp(newFill);
          }
        }
      } catch (ec2) {}
    }
    return col;
  }
  return null;
}

function _gfIsReverseDir(dir) {
  return dir === "reverse" || dir === "outro";
}

function _gfResolveRigWindow(comp, layer, dir, timingMode, fitPct) {
  var fd = comp.frameDuration;
  var inT = layer.inPoint;
  var outT = layer.outPoint;
  var len = Math.max(fd, outT - inT);
  var fit = Math.max(0.05, Math.min(1.0, (typeof fitPct === "number" ? fitPct : 100) / 100));
  var win = Math.max(fd, len * fit);
  var isRev = _gfIsReverseDir(dir);
  var tStart = isRev ? (outT - win) : inT;
  var tEnd = isRev ? outT : (inT + win);

  if (timingMode === "marker" && layer.marker && layer.marker.numKeys >= 1) {
    if (isRev) {
      var ml = layer.marker.key(layer.marker.numKeys).time;
      if (outT - ml <= fd * 2 && layer.marker.numKeys >= 2) {
        tEnd = ml;
        tStart = Math.min(tEnd - fd, layer.marker.key(layer.marker.numKeys - 1).time);
      } else {
        tStart = Math.min(tEnd - fd, ml);
      }
    } else {
      var m1 = layer.marker.key(1).time;
      if (m1 - inT <= fd * 2 && layer.marker.numKeys >= 2) {
        tStart = m1;
        tEnd = Math.max(tStart + fd, layer.marker.key(2).time);
      } else {
        tEnd = Math.max(tStart + fd, m1);
      }
    }
  }
  return { start: tStart, end: tEnd, span: Math.max(fd, tEnd - tStart) };
}

function _gfCountKeysInRange(prop, tStart, tEnd) {
  if (!prop || !prop.numKeys || prop.numKeys === 0) return 0;
  var cnt = 0;
  for (var k = 1; k <= prop.numKeys; k++) {
    var kt = prop.keyTime(k);
    if (kt >= tStart - 1e-4 && kt <= tEnd + 1e-4) cnt++;
  }
  return cnt;
}

function _gfClearKeysInRange(prop, tStart, tEnd) {
  if (!prop || !prop.numKeys || prop.numKeys === 0) return;
  for (var k = prop.numKeys; k >= 1; k--) {
    var kt = prop.keyTime(k);
    if (kt >= tStart - 1e-4 && kt <= tEnd + 1e-4) {
      prop.removeKey(k);
    }
  }
}

function _gfBakePropExpression(comp, prop, expr, win, dir) {
  if (!prop || !prop.canSetExpression) return 0;
  var isTextDoc = (typeof PropertyValueType !== "undefined" && prop.propertyValueType === PropertyValueType.TEXT_DOCUMENT);
  // Clear dense prior baked keys before sampling, restoring the resting base value first
  // so re-baking while playhead sits at a 0% Intro frame never corrupts `value`.
  if (_gfCountKeysInRange(prop, win.start, win.end) >= 12) {
    var restVal = null;
    try {
      if (!isTextDoc && prop.numKeys >= 2) {
        var restIdx = _gfIsReverseDir(dir) ? 1 : prop.numKeys;
        restVal = prop.keyValue(restIdx);
      }
    } catch (eRv) {}
    prop.expression = "";
    _gfClearKeysInRange(prop, win.start, win.end);
    if (restVal !== null && prop.numKeys === 0) {
      try { prop.setValue(restVal); } catch (eSv) {}
    }
  }
  prop.expression = expr;
  try { prop.expressionEnabled = true; } catch (ee) {}

  var step = Math.max(comp.frameDuration, win.span / 600);
  var times = [];
  for (var t = win.start; t < win.end - 1e-5; t += step) {
    times.push(t);
  }
  times.push(win.end);

  if (isTextDoc) {
    var textSamples = [];
    var prevStr = null;
    for (var i = 0; i < times.length; i++) {
      var rawDoc = prop.valueAtTime(times[i], false);
      var txt = (rawDoc && rawDoc.text !== undefined) ? String(rawDoc.text) : String(rawDoc);
      if (i === 0 || txt !== prevStr) {
        textSamples.push({ t: times[i], text: txt });
        prevStr = txt;
      }
    }
    prop.expression = "";
    _gfClearKeysInRange(prop, win.start, win.end);
    for (var j = 0; j < textSamples.length; j++) {
      var doc = prop.value;
      doc.text = textSamples[j].text;
      prop.setValueAtTime(textSamples[j].t, doc);
    }
    return textSamples.length;
  }

  var vals = [];
  for (var m = 0; m < times.length; m++) {
    vals.push(prop.valueAtTime(times[m], false));
  }
  prop.expression = "";
  _gfClearKeysInRange(prop, win.start, win.end);
  if (times.length > 0 && prop.isTimeVarying !== undefined) {
    prop.setValuesAtTimes(times, vals);
  }
  return times.length;
}

function _gfSetRangeAdv(sel, basedOn, shapeVal, easeHi, easeLo, isRandom, randSeed) {
  if (!sel) return;
  try {
    var adv = sel.property("ADBE Text Range Advanced");
    if (!adv) return;
    if (basedOn >= 1 && basedOn <= 4) {
      try { adv.property("ADBE Text Range Type2").setValue(basedOn); } catch (eBt) {}
    }
    if (shapeVal >= 1 && shapeVal <= 6) {
      try { adv.property("ADBE Text Range Shape").setValue(shapeVal); } catch (eSh) {}
    }
    try { adv.property("ADBE Text Ease High").setValue(easeHi); } catch (eEh) {}
    try { adv.property("ADBE Text Ease Low").setValue(easeLo); } catch (eEl) {}
    try { adv.property("ADBE Text Randomize Order").setValue(isRandom ? 1 : 0); } catch (eRnd) {}
    if (isRandom) {
      try { adv.property("ADBE Text Random Seed").setValue(randSeed || 7); } catch (eRs) {}
    }
  } catch (eAdv) {}
}

function _gfApplySteppedKeys(prop, times, vals) {
  if (!prop || times.length === 0) return;
  prop.setValuesAtTimes(times, vals);
  if (typeof KeyframeInterpolationType !== "undefined" && KeyframeInterpolationType.HOLD !== undefined) {
    for (var i = 0; i < times.length; i++) {
      try {
        var idx = prop.nearestKeyIndex(times[i]);
        if (idx > 0) prop.setInterpolationTypeAtKey(idx, KeyframeInterpolationType.HOLD, KeyframeInterpolationType.HOLD);
      } catch (eH) {}
    }
  }
}

function _gfSweepRangeSelector(sel, tA, tB, widthPct, dir, orderMode, basedOn, shapeVal, easeHi, easeLo, randSeed, isStepped) {
  if (!sel) return 0;
  var isRandom = (orderMode === "random");
  var useShape = (shapeVal >= 1 && shapeVal <= 6) ? shapeVal : 2;
  _gfSetRangeAdv(sel, basedOn, useShape, easeHi, easeLo, isRandom, randSeed);

  var pStart = sel.property("ADBE Text Percent Start");
  var pEnd = sel.property("ADBE Text Percent End");
  var pOffset = sel.property("ADBE Text Percent Offset");
  if (!pStart || !pEnd) return 0;

  _gfClearKeysInRange(pStart, tA, tB);
  _gfClearKeysInRange(pEnd, tA, tB);
  if (pOffset) _gfClearKeysInRange(pOffset, tA, tB);

  var isOutro = _gfIsReverseDir(dir);
  var w = (typeof widthPct === "number" && widthPct > 0) ? widthPct : 36;
  if (orderMode === "center_out") {
    if (useShape === 6 && pOffset) {
      // Smooth bell pulse expanding symmetrically from 50% center to both edges
      pStart.setValue(0);
      pEnd.setValue(w);
      pOffset.setValuesAtTimes([tA, tB], isOutro ? [-w, 50 - w] : [50 - w, -w]);
      try {
        var selsGrp = sel.parentProperty;
        if (selsGrp) {
          var selR = selsGrp.addProperty("ADBE Text Selector");
          if (selR) {
            _gfSetRangeAdv(selR, basedOn, 6, easeHi, easeLo, false, randSeed);
            var rS = selR.property("ADBE Text Percent Start");
            var rE = selR.property("ADBE Text Percent End");
            var rO = selR.property("ADBE Text Percent Offset");
            if (rS && rE && rO) {
              rS.setValue(0);
              rE.setValue(w);
              rO.setValuesAtTimes([tA, tB], isOutro ? [100, 50] : [50, 100]);
              return 4;
            }
          }
        }
      } catch (eco) {}
      return 2;
    }
    pStart.setValue(0);
    pEnd.setValue(100);
    pStart.setValuesAtTimes([tA, tB], isOutro ? [0, 50] : [50, 0]);
    pEnd.setValuesAtTimes([tA, tB], isOutro ? [100, 50] : [50, 100]);
    return 4;
  }

  // Sweep Offset over [Start=0, End=widthPct] for Ramp Up/Down/Smooth/Triangle/Round
  var useOffsetSweep = (pOffset && useShape !== 1);
  if (useOffsetSweep) {
    pStart.setValue(0);
    pEnd.setValue(w);
    // Ramp Down (3) is 100% BEFORE Start, 0% AFTER End; all others invert when forward Outro or reverse Intro
    var off0, off1;
    if (useShape === 3) {
      off0 = isOutro ? -w : 100;
      off1 = isOutro ? 100 : -w;
    } else {
      off0 = isOutro ? 100 : -w;
      off1 = isOutro ? -w : 100;
    }
    if (orderMode === "reverse") {
      var tmp = off0;
      off0 = off1;
      off1 = tmp;
    }
    if (isStepped) {
      var steps = 6;
      var sTimes = [];
      var sVals = [];
      for (var s = 0; s <= steps; s++) {
        var f = s / steps;
        sTimes.push(tA + (tB - tA) * f);
        sVals.push(off0 + (off1 - off0) * f);
      }
      _gfApplySteppedKeys(pOffset, sTimes, sVals);
      return sTimes.length;
    }
    pOffset.setValuesAtTimes([tA, tB], [off0, off1]);
    return 2;
  }

  if (orderMode === "reverse") {
    pStart.setValue(0);
    if (isStepped) {
      var rSteps = 6;
      var rTimes = [], rVals = [];
      var r0 = isOutro ? 0 : 100, r1 = isOutro ? 100 : 0;
      for (var rs = 0; rs <= rSteps; rs++) {
        var rf = rs / rSteps;
        rTimes.push(tA + (tB - tA) * rf);
        rVals.push(r0 + (r1 - r0) * rf);
      }
      _gfApplySteppedKeys(pEnd, rTimes, rVals);
      return rTimes.length;
    }
    pEnd.setValuesAtTimes([tA, tB], isOutro ? [0, 100] : [100, 0]);
  } else {
    pEnd.setValue(100);
    if (isStepped) {
      var fSteps = 6;
      var fTimes = [], fVals = [];
      var f0 = isOutro ? 100 : 0, f1 = isOutro ? 0 : 100;
      for (var fs = 0; fs <= fSteps; fs++) {
        var ff = fs / fSteps;
        fTimes.push(tA + (tB - tA) * ff);
        fVals.push(f0 + (f1 - f0) * ff);
      }
      _gfApplySteppedKeys(pStart, fTimes, fVals);
      return fTimes.length;
    }
    pStart.setValuesAtTimes([tA, tB], isOutro ? [100, 0] : [0, 100]);
  }
  return 2;
}

function _gfPopulateAnimatorProps(animPropsGroup, curProps, mult, skipOpacity, blurAmt) {
  if (!animPropsGroup) return false;
  var propMatchNames = {
    position: "ADBE Text Position 3D",
    scale: "ADBE Text Scale 3D",
    rotation: "ADBE Text Rotation",
    opacity: "ADBE Text Opacity",
    tracking: "ADBE Text Tracking Amount",
    skew: "ADBE Text Skew",
    blur: "ADBE Text Blur"
  };
  var addedBlur = false;
  var hasKinetic = false;
  for (var pIdx = 0; pIdx < curProps.length; pIdx++) {
    var pDef = curProps[pIdx];
    var pType = String(pDef.prop_type || pDef.type || pDef.name || "position").toLowerCase();
    var isOpac = (pType.indexOf("opac") !== -1);
    if (skipOpacity && isOpac) continue;
    var mName = propMatchNames[pType];
    if (!mName) {
      if (pType.indexOf("pos") !== -1) mName = "ADBE Text Position 3D";
      else if (pType.indexOf("scale") !== -1) mName = "ADBE Text Scale 3D";
      else if (pType.indexOf("rot") !== -1) mName = "ADBE Text Rotation";
      else if (pType.indexOf("opac") !== -1) mName = "ADBE Text Opacity";
      else if (pType.indexOf("track") !== -1) mName = "ADBE Text Tracking Amount";
      else if (pType.indexOf("skew") !== -1) mName = "ADBE Text Skew";
      else if (pType.indexOf("blur") !== -1) mName = "ADBE Text Blur";
    }
    if (!mName) continue;
    if (mName === "ADBE Text Blur") addedBlur = true;
    if (!isOpac && mName !== "ADBE Text Blur") hasKinetic = true;
    try {
      var added = animPropsGroup.addProperty(mName);
      if (!added) continue;
      if (mName === "ADBE Text Position 3D") {
        var pv = pDef.value;
        var posArr = _gfIsArray(pv)
          ? [(pv[0] || 0) * mult, (pv[1] !== undefined ? pv[1] : 0) * mult, (pv[2] || 0) * mult]
          : [0, (typeof pv === "number" ? pv : -150) * mult, 0];
        added.setValue(posArr);
      } else if (mName === "ADBE Text Scale 3D") {
        // AE Text Animator Scale is an absolute target % (resting = 100%).
        // For rebound passes (mult != 1), compute 100 + (target - 100) * mult.
        var sv = pDef.value;
        var bx = _gfIsArray(sv) ? (sv[0] !== undefined ? Number(sv[0]) : 0) : (Number(sv) || 0);
        var by = _gfIsArray(sv) ? (sv[1] !== undefined ? Number(sv[1]) : bx) : bx;
        var bz = _gfIsArray(sv) ? (sv[2] !== undefined ? Number(sv[2]) : 100) : 100;
        var rx = Math.max(0, 100 + (bx - 100) * mult);
        var ry = Math.max(0, 100 + (by - 100) * mult);
        var rz = Math.max(0, 100 + (bz - 100) * mult);
        added.setValue([rx, ry, rz]);
      } else if (mName === "ADBE Text Blur") {
        var bv = pDef.value;
        if (_gfIsArray(bv)) {
          added.setValue([(bv[0] || 0) * Math.abs(mult), (bv[1] || bv[0] || 0) * Math.abs(mult)]);
        } else {
          var bn = (Number(bv) || 0) * Math.abs(mult);
          added.setValue([bn, bn]);
        }
      } else if (typeof pDef.value === "number") {
        added.setValue(isOpac ? pDef.value : pDef.value * mult);
      }
    } catch (ep) {}
  }
  if (!skipOpacity && !addedBlur && blurAmt > 0) {
    try {
      var blurProp = animPropsGroup.addProperty("ADBE Text Blur");
      if (blurProp) blurProp.setValue([blurAmt, blurAmt]);
    } catch (ebl) {}
  }
  return hasKinetic;
}

function _gfAddWigglySelector(selectors, basedOn, isBake, tA, tB, dir) {
  if (!selectors) return 0;
  try {
    var wSel = selectors.addProperty("ADBE Text Wiggly Selector");
    if (!wSel) return 0;
    try {
      var wBased = wSel.property("ADBE Text Range Type2") || wSel.property("Based On");
      if (wBased && basedOn >= 1 && basedOn <= 4) wBased.setValue(basedOn);
    } catch (ewb) {}
    try {
      var wRate = wSel.property("ADBE Text Wiggles Per Second") || wSel.property("Wiggles/Second");
      if (wRate) wRate.setValue(8);
    } catch (ewr) {}
    try {
      var wCorr = wSel.property("ADBE Text Wiggly Correlation") || wSel.property("Correlation");
      if (wCorr) wCorr.setValue(35);
    } catch (ewc) {}
    if (isBake) {
      var wMax = wSel.property("ADBE Text Wiggly Max Amount") || wSel.property("Max Amount");
      var wMin = wSel.property("ADBE Text Wiggly Min Amount") || wSel.property("Min Amount");
      var kCount = 0;
      var isRevWig = _gfIsReverseDir(dir);
      if (wMax) {
        _gfClearKeysInRange(wMax, tA, tB);
        wMax.setValuesAtTimes([tA, tB], isRevWig ? [0, 100] : [100, 0]);
        kCount += 2;
      }
      if (wMin) {
        _gfClearKeysInRange(wMin, tA, tB);
        wMin.setValuesAtTimes([tA, tB], isRevWig ? [0, -100] : [-100, 0]);
        kCount += 2;
      }
      return kCount;
    }
  } catch (ew) {}
  return 0;
}

function _gfCountTextUnits(layer, basedOn) {
  try {
    var textProp = layer.property("ADBE Text Properties");
    var docProp = textProp ? textProp.property("ADBE Text Document") : null;
    var raw = docProp && docProp.value ? String(docProp.value.text) : "";
    if (!raw || raw.length === 0) return 1;
    if (basedOn === 4) {
      return Math.max(1, raw.split(/\r\n|\r|\n/).length);
    }
    if (basedOn === 3) {
      var trimmed = raw.replace(/^\s+|\s+$/g, "");
      if (!trimmed) return 1;
      return Math.max(1, trimmed.split(/\s+/).length);
    }
    if (basedOn === 2) {
      return Math.max(1, raw.replace(/\s+/g, "").length);
    }
    return Math.max(1, raw.replace(/[\r\n]/g, "").length);
  } catch (eCu) {
    return 1;
  }
}

function _gfFindRangeAmountProp(adv) {
  if (!adv) return null;
  var p = null;
  try { p = adv.property("ADBE Text Selector Max Amount"); } catch (e1) {}
  if (p) return p;
  try { p = adv.property("Amount"); } catch (e2) {}
  if (p) return p;
  try {
    for (var i = 1; i <= adv.numProperties; i++) {
      var cand = adv.property(i);
      if (cand && cand.canVaryOverTime && cand.minValue === -100 && cand.maxValue === 100) {
        if (Math.abs(Number(cand.value) - 100) < 1e-3) return cand;
      }
    }
  } catch (e3) {}
  return null;
}

function _gfEvalTextAnimCurve(kind, cp, params) {
  if (kind === "shatter_out") {
    if (cp <= 0) return 0;
    if (cp >= 1) return 100;
    return cp * cp * 100;
  }
  if (cp <= 0) return 100;
  if (cp >= 1) return 0;
  var p = params || {};
  if (kind === "overshoot_rise") {
    var ovr = (typeof p.overshoot === "number" ? p.overshoot : 30) / 100;
    if (cp < 0.38) {
      var q = cp / 0.38;
      var e = q * q * (3 - 2 * q);
      return Math.max(-100, Math.min(100, 100 * (1 - (1 + ovr) * e)));
    }
    var el = (cp - 0.38) / 0.62;
    return Math.max(-100, Math.min(100, -100 * ovr * Math.cos(el * Math.PI * 2.5) * Math.exp(-4.5 * el) * (1 - el)));
  }
  if (kind === "gravity_drop") {
    if (cp < 0.52) {
      var qg = cp / 0.52;
      return (1 - qg * qg) * 100;
    }
    var elg = (cp - 0.52) / 0.48;
    return Math.max(-100, Math.min(100, 18 * Math.cos(elg * Math.PI * 3.5) * Math.exp(-5.5 * elg) * (1 - elg)));
  }
  if (kind === "stutter_pop") {
    var spd = typeof p.speed === "number" ? p.speed : 18;
    if (cp < 0.55) {
      return (Math.floor((cp / 0.55) * 0.35 * spd) % 2 === 0) ? 80 : 20;
    }
    var els = (cp - 0.55) / 0.45;
    return Math.max(0, 20 * Math.exp(-6 * els) * (1 - els));
  }
  if (kind === "jelly_pop") {
    var freqJ = typeof p.freq === "number" ? p.freq : 3.5;
    var decayJ = typeof p.decay === "number" ? p.decay : 4.5;
    var vtJ = cp * 1.4;
    var tailJ = 1 - Math.pow(cp, 4);
    return Math.max(-100, Math.min(100, 100 * Math.sin(vtJ * freqJ * 2 * Math.PI) * Math.exp(-decayJ * vtJ) * tailJ));
  }
  if (kind === "smooth_fade") {
    var eSf = cp < 0.5 ? 2 * cp * cp : 1 - Math.pow(-2 * cp + 2, 2) / 2;
    return (1 - eSf) * 100;
  }
  if (kind === "tracking_expand") {
    return Math.pow(1 - cp, 3) * 100;
  }
  // Default: bounce_spring
  var freq = typeof p.freq === "number" ? p.freq : 2.5;
  var decay = typeof p.decay === "number" ? p.decay : 4.5;
  var vt = cp * 1.5;
  var tail = 1 - Math.pow(cp, 5);
  return Math.max(-100, Math.min(100, 100 * Math.cos(vt * freq * 2 * Math.PI) * Math.exp(-decay * vt) * tail));
}

function _gfBakeExactPerUnitAnimator(comp, layer, selectors, win, dir, orderMode, basedOn, userShape, templateKind, params, timingMode, fitPct) {
  if (!selectors) return 0;
  while (selectors.numProperties > 0) {
    try { selectors.property(1).remove(); } catch (eRm) { break; }
  }

  var p = params || {};
  var isRev = _gfIsReverseDir(dir);
  var unitCount = _gfCountTextUnits(layer, basedOn);
  var bandCount = unitCount > 48 ? 24 : unitCount;
  var dur = Math.max(comp.frameDuration, win.end - win.start);
  var step = Math.max(comp.frameDuration, dur / 160);
  var rawTimes = [];
  for (var t = win.start; t < win.end - 1e-5; t += step) {
    rawTimes.push(t);
  }
  rawTimes.push(win.end);

  var delay = typeof p.delay === "number" ? p.delay : (templateKind === "wave_float" ? 0.08 : (templateKind === "tracking_expand" ? 0.02 : 0.03));
  var maxSFrac = (templateKind === "tracking_expand") ? 0.45 : 0.50;
  var sFrac = unitCount > 1
    ? Math.min(maxSFrac, Math.max(0, (delay * (unitCount - 1)) / Math.max(0.15, dur)))
    : 0;
  var bounded = (timingMode === "marker" || fitPct < 99.0);
  var totalKeys = 0;

  for (var b = 0; b < bandCount; b++) {
    var b0 = Math.round((b * unitCount) / bandCount);
    var b1 = Math.round(((b + 1) * unitCount) / bandCount);
    if (b1 <= b0) continue;

    var rIdx = 0;
    if (bandCount > 1) {
      if (orderMode === "reverse") {
        rIdx = (bandCount - 1 - b) / (bandCount - 1);
      } else if (orderMode === "center_out") {
        var mid = (bandCount - 1) / 2;
        rIdx = mid > 0 ? Math.abs(b - mid) / mid : 0;
      } else if (orderMode === "random") {
        var pr = (Math.sin((b + 1) * 997.1) * 10000) % 1;
        if (pr < 0) pr += 1;
        rIdx = pr;
      } else {
        rIdx = b / (bandCount - 1);
      }
    }

    var rawVals = [];
    for (var ti = 0; ti < rawTimes.length; ti++) {
      var curT = rawTimes[ti];
      var val = 0;
      if (templateKind === "wave_float") {
        var spd = typeof p.waveSpeed === "number" ? p.waveSpeed : 1.8;
        var inE = 1;
        if (bounded) {
          var fade = Math.min(0.15, dur * 0.2);
          var kB = Math.min(Math.min(1, (curT - win.start) / Math.max(comp.frameDuration, fade)), Math.min(1, (win.end - curT) / Math.max(comp.frameDuration, fade)));
          kB = Math.max(0, kB);
          inE = kB * kB * (3 - 2 * kB);
        } else if (isRev) {
          var kOut = Math.max(0, Math.min(1, (win.end - curT) / Math.max(comp.frameDuration, Math.min(dur, 0.14))));
          inE = kOut * kOut * (3 - 2 * kOut);
        } else {
          var kIn = Math.max(0, Math.min(1, (curT - win.start) / Math.max(comp.frameDuration, Math.min(dur, 0.14))));
          inE = kIn * kIn * (3 - 2 * kIn);
        }
        var off = rIdx * Math.max(0, unitCount - 1) * delay;
        var tPhase = isRev ? Math.max(0, win.end - curT) : Math.max(0, curT - win.start);
        val = Math.max(-100, Math.min(100, Math.sin((tPhase - off) * spd * Math.PI * 2) * 100 * inE));
      } else {
        var uRaw = Math.max(0, Math.min(1, (curT - win.start) / dur));
        var uEff = isRev ? (1 - uRaw) : uRaw;
        var cp = (uEff - rIdx * sFrac) / Math.max(0.10, 1 - sFrac);
        val = _gfEvalTextAnimCurve(templateKind, cp, p);
      }
      if (userShape === 1) {
        val = Math.abs(val) > 50 ? (val > 0 ? 100 : -100) : 0;
      }
      rawVals.push(val);
    }

    // Prune flat redundant interior keys while preserving exact boundaries and every motion frame
    var kTimes = [];
    var kVals = [];
    for (var ki = 0; ki < rawTimes.length; ki++) {
      var vCur = rawVals[ki];
      var keep = (ki === 0 || ki === rawTimes.length - 1);
      if (!keep) {
        if (Math.abs(vCur - rawVals[ki - 1]) > 0.05 || Math.abs(rawVals[ki + 1] - vCur) > 0.05) {
          keep = true;
        }
      }
      if (keep) {
        kTimes.push(rawTimes[ki]);
        kVals.push(vCur);
      }
    }

    var rSel = selectors.addProperty("ADBE Text Selector");
    if (!rSel) continue;
    try { rSel.name = "Unit " + (b + 1); } catch (eNm) {}
    var adv = rSel.property("ADBE Text Range Advanced");
    if (adv) {
      try {
        var pUnits = adv.property("ADBE Text Range Units") || adv.property("Units");
        if (pUnits) pUnits.setValue(2); // Index
      } catch (eUn) {}
      try {
        var pBased = adv.property("ADBE Text Range Type2") || adv.property("Based On");
        if (pBased && basedOn >= 1 && basedOn <= 4) pBased.setValue(basedOn);
      } catch (eBo) {}
      try {
        var pMode = adv.property("ADBE Text Range Mode") || adv.property("Mode");
        if (pMode) pMode.setValue(1); // Add
      } catch (eMd) {}
      try {
        var pShp = adv.property("ADBE Text Range Shape") || adv.property("Shape");
        if (pShp) pShp.setValue(1); // Square (disjoint [b0, b1))
      } catch (eSp) {}
    }

    try {
      var pIdxStart = rSel.property("ADBE Text Index Start") || rSel.property("Start");
      var pIdxEnd = rSel.property("ADBE Text Index End") || rSel.property("End");
      if (pIdxStart && pIdxEnd) {
        pIdxStart.setValue(0);
        pIdxEnd.setValue(unitCount);
        pIdxEnd.setValue(b1);
        pIdxStart.setValue(b0);
      }
    } catch (eIdx) {}

    var pAmt = _gfFindRangeAmountProp(adv);
    if (pAmt && pAmt.canVaryOverTime && kTimes.length > 0) {
      try {
        pAmt.setValuesAtTimes(kTimes, kVals);
        totalKeys += kTimes.length;
      } catch (eAk) {}
    }
  }
  return totalKeys;
}

function _gfBakeRangeSelector(selectors, win, dir, orderMode, animOpts) {
  var opts = animOpts || {};
  var basedOn = opts.based_on || 1;
  var shapeVal = (opts.shape && opts.shape > 0) ? opts.shape : 2;
  return _gfSweepRangeSelector(selectors.numProperties > 0 ? selectors.property(1) : selectors.addProperty("ADBE Text Selector"), win.start, win.end, 36, dir, orderMode, basedOn, shapeVal, 75, -25, 7, false) > 0;
}

function gf_applyMotionRig(payloadStr) {
  var comp = app.project ? app.project.activeItem : null;
  if (!comp || !(comp instanceof CompItem)) {
    return JSON.stringify({ ok: false, error: "No active composition." });
  }
  var sel = comp.selectedLayers;
  if (!sel || sel.length === 0) {
    return JSON.stringify({ ok: false, error: "Select at least 1 layer in After Effects." });
  }

  var req = JSON.parse(payloadStr);
  var name = req.name || "Motion Rig";
  var expr = req.expression || "";
  var targets = (req.targets && req.targets.length > 0) ? req.targets : ["position"];
  var props = req.animator_props || req.animatorProps || [];
  var policy = req.existingExprPolicy || "overwrite";
  var outputMode = req.outputMode || "expression";
  var isBake = (outputMode === "bake");
  var dir = req.direction || "normal";
  var timingMode = req.timingMode || "layer";
  var fitPct = typeof req.layerFitPct === "number" ? req.layerFitPct : 100;
  var orderMode = req.orderMode || "forward";
  var bakeProfile = req.bakeProfile || "linear";
  var templateKind = req.templateKind || (bakeProfile === "overshoot" ? "overshoot_rise" : (bakeProfile === "wave" ? "wave_float" : (bakeProfile === "linear" ? "smooth_fade" : "bounce_spring")));
  var animOpts = req.animatorOptions || {};
  var reqParams = req.params || {};
  var basedOn = (typeof animOpts.based_on === "number") ? animOpts.based_on : 1;
  var userShape = (typeof animOpts.shape === "number") ? animOpts.shape : 0;
  var perChar3d = !!animOpts.per_char_3d;
  var useWiggly = !!animOpts.wiggly;
  var blurAmt = (typeof animOpts.blur === "number") ? animOpts.blur : 0;
  var isAnimator = (targets.length === 1 && String(targets[0]).toLowerCase() === "animator");

  var appliedCount = 0;
  var bakedKeys = 0;
  app.beginUndoGroup("Kurv Motion Lab: " + name + (isBake ? " (Bake)" : ""));
  try {
    if (isAnimator) {
      for (var i = 0; i < sel.length; i++) {
        var layer = sel[i];
        var isText = false;
        try {
          if (typeof TextLayer !== "undefined" && layer instanceof TextLayer) isText = true;
          else if (layer.matchName === "ADBE Text Layer") isText = true;
          else if (layer.property("ADBE Text Properties") !== null) isText = true;
        } catch (te) {}
        if (!isText) continue;

        var textProp = layer.property("ADBE Text Properties");
        if (!textProp) continue;
        var animators = textProp.property("ADBE Text Animators");
        if (!animators) continue;

        try {
          if (layer.threeDPerChar !== undefined) {
            layer.threeDPerChar = perChar3d;
          }
        } catch (e3d) {}

        try {
          var moreOpt = textProp.property("ADBE Text More Options");
          if (moreOpt) {
            var alignProp = moreOpt.property("ADBE Text Anchor Point Align");
            if (alignProp && alignProp.canSetValue) alignProp.setValue([0, -50]);
          }
        } catch (emo) {}

        var animList = (req.animators && req.animators.length > 0)
          ? req.animators
          : [{ name: name, expression: expr, props: props }];

        for (var an = 0; an < animList.length; an++) {
          var animDef = animList[an];
          var curName = animDef.name || name;
          var curExpr = animDef.expression || expr;
          var curProps = animDef.props || props || [];
          var bouncePrefix = curName + " Bounce ";

          try {
            for (var ea = animators.numProperties; ea >= 1; ea--) {
              var exAnim = animators.property(ea);
              if (exAnim && (exAnim.name === curName || exAnim.name.indexOf(bouncePrefix) === 0)) {
                exAnim.remove();
              }
            }
          } catch (ec) {}

          var newAnim = animators.addProperty("ADBE Text Animator");
          if (!newAnim) continue;
          newAnim.name = curName;

          var animPropsGroup = newAnim.property("ADBE Text Animator Properties");
          if (!animPropsGroup) { try { animPropsGroup = newAnim.property(2); } catch (eap) {} }
          _gfPopulateAnimatorProps(
            animPropsGroup,
            curProps,
            1.0,
            false,
            blurAmt
          );

          var selectors = newAnim.property("ADBE Text Selectors");
          if (selectors) {
            if (isBake) {
              var winAnim = _gfResolveRigWindow(comp, layer, dir, timingMode, fitPct);
              bakedKeys += _gfBakeExactPerUnitAnimator(
                comp,
                layer,
                selectors,
                winAnim,
                dir,
                orderMode,
                basedOn,
                userShape,
                templateKind,
                reqParams,
                timingMode,
                fitPct
              );
              if (useWiggly) {
                bakedKeys += _gfAddWigglySelector(selectors, basedOn, true, winAnim.start, winAnim.end, dir);
              }
            } else {
              while (selectors.numProperties > 0) {
                try { selectors.property(1).remove(); } catch (er) { break; }
              }
              var exprSel = selectors.addProperty("ADBE Text Expressible Selector");
              if (exprSel) {
                try {
                  var exBased = exprSel.property("ADBE Text Expressible Based On") || exprSel.property("ADBE Text Range Type2") || exprSel.property("Based On");
                  if (exBased && basedOn >= 1 && basedOn <= 4) exBased.setValue(basedOn);
                } catch (eeb) {}
                var amtProp = exprSel.property("ADBE Text Expressible Amount") || exprSel.property("Amount");
                if (amtProp && amtProp.canSetExpression) {
                  amtProp.expression = curExpr;
                }
              }
              if (useWiggly) {
                var winExpr = _gfResolveRigWindow(comp, layer, dir, timingMode, fitPct);
                _gfAddWigglySelector(selectors, basedOn, false, winExpr.start, winExpr.end, dir);
              }
            }
          }
          appliedCount++;
        }
      }
    } else {
      var useSelectedProps = false;
      for (var tCheck = 0; tCheck < targets.length; tCheck++) {
        if (String(targets[tCheck]).toLowerCase() === "selected") {
          useSelectedProps = true;
          break;
        }
      }

      if (useSelectedProps && comp.selectedProperties && comp.selectedProperties.length > 0) {
        var sp = comp.selectedProperties;
        var winSel = _gfResolveRigWindow(comp, sel[0], dir, timingMode, fitPct);
        for (var k = 0; k < sp.length; k++) {
          var pr = sp[k];
          if (!pr || pr.propertyType !== PropertyType.PROPERTY || !pr.canSetExpression) continue;
          if (!isBake && policy === "skip" && pr.expressionEnabled && pr.expression !== "") continue;
          if (isBake) {
            bakedKeys += _gfBakePropExpression(comp, pr, expr, winSel, dir);
          } else {
            pr.expression = expr;
          }
          appliedCount++;
        }
      } else {
        var sepDimBlocked = false;
        for (var l = 0; l < sel.length; l++) {
          var lyr = sel[l];
          var winLyr = _gfResolveRigWindow(comp, lyr, dir, timingMode, fitPct);
          if (req.blendMode && typeof lyr.blendingMode !== "undefined" && typeof BlendingMode !== "undefined") {
            try {
              var bm = String(req.blendMode).toLowerCase();
              if (bm === "add" && BlendingMode.ADD) lyr.blendingMode = BlendingMode.ADD;
              else if (bm === "screen" && BlendingMode.SCREEN) lyr.blendingMode = BlendingMode.SCREEN;
            } catch (ebm) {}
          }
          for (var j = 0; j < targets.length; j++) {
            var pTarget = _gfResolveLayerTargetProp(comp, lyr, targets[j], name);
            if (pTarget && pTarget.dimensionsSeparated) {
              sepDimBlocked = true;
              continue;
            }
            if (pTarget && pTarget.canSetExpression) {
              if (!isBake && policy === "skip" && pTarget.expressionEnabled && pTarget.expression !== "") continue;
              if (isBake) {
                bakedKeys += _gfBakePropExpression(comp, pTarget, expr, winLyr, dir);
              } else {
                pTarget.expression = expr;
              }
              appliedCount++;
            }
          }
        }
      }
    }
  } finally {
    app.endUndoGroup();
  }

  if (appliedCount === 0) {
    return JSON.stringify({
      ok: false,
      error: isAnimator
        ? "Select at least 1 Text Layer for Text Animator presets."
        : (sepDimBlocked
            ? "Position has Separate Dimensions enabled; un-separate Position or pick Rotation/Scale."
            : "No compatible target properties found on selected layer(s).")
    });
  }
  return JSON.stringify({
    ok: true,
    name: name,
    mode: outputMode,
    bakeSupport: "exact",
    bakedKeys: bakedKeys,
    appliedCount: appliedCount,
    compName: comp.name
  });
}

function gf_sampleMotionRig() {
  var comp = app.project ? app.project.activeItem : null;
  if (!comp || !(comp instanceof CompItem)) {
    return JSON.stringify({ ok: false, error: "No active composition." });
  }
  var sel = comp.selectedLayers;
  if (!sel || sel.length === 0) {
    return JSON.stringify({ ok: false, error: "Select a layer in After Effects to sample." });
  }

  var layer = sel[0];
  var layerName = layer.name || ("Layer " + layer.index);
  var presetName = layerName + " Rig";
  var foundExpr = "";
  var foundTargets = [];
  var foundAnimProps = [];
  var foundAnimators = [];
  var detectedCat = "motion";

  try {
    var selProps = layer.selectedProperties;
    if (selProps && selProps.length > 0) {
      for (var sp = 0; sp < selProps.length; sp++) {
        var pr = selProps[sp];
        if (pr && pr.canSetExpression && pr.expression && pr.expression !== "") {
          foundExpr = pr.expression;
          foundTargets.push(pr.name.toLowerCase());
          break;
        }
      }
    }
  } catch (e1) {}

  if (!foundExpr) {
    try {
      var tp = layer.property("ADBE Text Properties");
      if (tp) {
        var animators = tp.property("ADBE Text Animators");
        if (animators && animators.numProperties > 0) {
          for (var a = 1; a <= animators.numProperties; a++) {
            var anim = animators.property(a);
            if (!anim) continue;
            var aProps = anim.property("ADBE Text Animator Properties");
            var animPropsHere = [];
            if (aProps) {
              for (var ap = 1; ap <= aProps.numProperties; ap++) {
                var aProp = aProps.property(ap);
                if (!aProp) continue;
                var pm = aProp.matchName || "";
                var pt = null;
                if (pm === "ADBE Text Position 3D" || pm === "ADBE Text Position") pt = "position";
                else if (pm === "ADBE Text Scale 3D" || pm === "ADBE Text Scale") pt = "scale";
                else if (pm === "ADBE Text Rotation") pt = "rotation";
                else if (pm === "ADBE Text Opacity") pt = "opacity";
                else if (pm === "ADBE Text Tracking Amount") pt = "tracking";
                else if (pm === "ADBE Text Skew") pt = "skew";
                if (!pt) continue;
                var val = null;
                try { val = aProp.value; } catch (ev) {}
                if (val === null || val === undefined) continue;
                animPropsHere.push({ prop_type: pt, value: val });
              }
            }
            var selectors = anim.property("ADBE Text Selectors");
            var thisExpr = "";
            if (selectors) {
              for (var s = 1; s <= selectors.numProperties; s++) {
                var sl = selectors.property(s);
                if (!sl) continue;
                var amt = sl.property("ADBE Text Expressible Amount") || sl.property("Amount");
                if (amt && amt.canSetExpression && amt.expression && amt.expression !== "") {
                  thisExpr = amt.expression;
                  break;
                }
              }
            }
            if (thisExpr !== "") {
              foundAnimators.push({
                name: anim.name || ("Animator " + a),
                expression: thisExpr,
                props: animPropsHere.length > 0 ? animPropsHere : [{ prop_type: "position", value: [0, -150, 0] }]
              });
            }
          }
          if (foundAnimators.length > 0) {
            detectedCat = "textanimator";
            foundTargets = ["animator"];
            foundExpr = foundAnimators[0].expression;
            foundAnimProps = foundAnimators[0].props;
            presetName = foundAnimators.length === 1 ? foundAnimators[0].name : (layerName + " Animators");
          }
        }
      }
    } catch (e2) {}
  }

  if (!foundExpr) {
    try {
      var tr = layer.property("ADBE Transform Group");
      var trMap = [
        ["Position", "position"],
        ["Scale", "scale"],
        ["Rotation", "rotation"],
        ["Z Rotation", "rotation"],
        ["Opacity", "opacity"]
      ];
      for (var c = 0; c < trMap.length; c++) {
        var tpProp = tr.property(trMap[c][0]);
        if (tpProp && tpProp.canSetExpression && tpProp.expression && tpProp.expression !== "") {
          foundExpr = tpProp.expression;
          foundTargets.push(trMap[c][1]);
          detectedCat = (trMap[c][1] === "rotation" || trMap[c][1] === "scale") ? "transform" : "motion";
          break;
        }
      }
    } catch (e3) {}
  }

  if (!foundExpr) {
    return JSON.stringify({
      ok: false,
      error: "No active expression or Text Animator found on '" + layerName + "'."
    });
  }

  return JSON.stringify({
    ok: true,
    layer_name: layerName,
    name: presetName,
    cat: detectedCat,
    expression: foundExpr,
    targets: foundTargets.length > 0 ? foundTargets : ["position"],
    animator_props: foundAnimProps,
    animators: foundAnimators
  });
}

function gf_clearMotionRig(payloadStr) {
  var comp = app.project ? app.project.activeItem : null;
  if (!comp || !(comp instanceof CompItem)) {
    return JSON.stringify({ ok: false, error: "No active composition." });
  }
  var sel = comp.selectedLayers;
  if (!sel || sel.length === 0) {
    return JSON.stringify({ ok: false, error: "Select at least 1 layer in After Effects." });
  }
  var req = {};
  if (payloadStr) {
    try { req = JSON.parse(payloadStr); } catch (e) {}
  }
  var targets = (req.targets && req.targets.length > 0) ? req.targets : ["position", "rotation", "scale", "opacity"];
  var cleared = 0;

  app.beginUndoGroup("Kurv Clear Motion Rig");
  try {
    for (var i = 0; i < sel.length; i++) {
      var lyr = sel[i];
      if (targets.length === 1 && String(targets[0]).toLowerCase() === "animator") {
        try {
          var tp = lyr.property("ADBE Text Properties");
          var anims = tp ? tp.property("ADBE Text Animators") : null;
          if (anims) {
            while (anims.numProperties > 0) {
              anims.property(1).remove();
              cleared++;
            }
          }
        } catch (ea) {}
      } else {
        for (var j = 0; j < targets.length; j++) {
          var pr = _gfResolveLayerTargetProp(comp, lyr, targets[j], "Text");
          if (pr && pr.canSetExpression && pr.expression !== "") {
            pr.expression = "";
            cleared++;
          }
        }
      }
    }
  } finally {
    app.endUndoGroup();
  }

  if (cleared === 0) {
    return JSON.stringify({ ok: false, error: "No Motion Rig expressions or animators to clear." });
  }
  return JSON.stringify({ ok: true, cleared: cleared, compName: comp.name });
}

function gf_addMotionMarker(payloadStr) {
  var comp = app.project ? app.project.activeItem : null;
  if (!comp || !(comp instanceof CompItem)) {
    return JSON.stringify({ ok: false, error: "No active composition." });
  }
  var sel = comp.selectedLayers;
  if (!sel || sel.length === 0) {
    return JSON.stringify({ ok: false, error: "Select at least 1 layer to place marker." });
  }
  var req = {};
  if (payloadStr) {
    try { req = JSON.parse(payloadStr); } catch (e) {}
  }
  var label = req.label || (_gfIsReverseDir(req.direction) ? "Kurv Reverse" : "Kurv Normal");
  var count = 0;

  app.beginUndoGroup("Kurv Add Marker");
  try {
    for (var i = 0; i < sel.length; i++) {
      var lyr = sel[i];
      if (!lyr || !lyr.marker) continue;
      var mv = new MarkerValue(label);
      lyr.marker.setValueAtTime(comp.time, mv);
      count++;
    }
  } finally {
    app.endUndoGroup();
  }

  if (count === 0) {
    return JSON.stringify({ ok: false, error: "Selected layer does not support markers." });
  }
  return JSON.stringify({
    ok: true,
    count: count,
    time: comp.time,
    label: label,
    compName: comp.name
  });
}

function gf_bridgeGetState() {
  try {
    if (!$.global.__SCHWI_KURV_BRIDGE__ || typeof $.global.__SCHWI_KURV_BRIDGE__ !== "object") {
      $.global.__SCHWI_KURV_BRIDGE__ = {};
    }
    return JSON.stringify({ ok: true, state: $.global.__SCHWI_KURV_BRIDGE__ });
  } catch (e) {
    return JSON.stringify({ ok: false, error: e.toString() });
  }
}

function gf_bridgeSetState(patchStr) {
  try {
    if (!$.global.__SCHWI_KURV_BRIDGE__ || typeof $.global.__SCHWI_KURV_BRIDGE__ !== "object") {
      $.global.__SCHWI_KURV_BRIDGE__ = {};
    }
    var patch = {};
    if (patchStr && typeof patchStr === "string") {
      patch = JSON.parse(patchStr);
    }
    if (patch && typeof patch === "object") {
      for (var k in patch) {
        if (patch.hasOwnProperty(k)) {
          $.global.__SCHWI_KURV_BRIDGE__[k] = patch[k];
        }
      }
    }
    $.global.__SCHWI_KURV_BRIDGE__.updatedAt = (new Date()).getTime();
    return JSON.stringify({ ok: true });
  } catch (e) {
    return JSON.stringify({ ok: false, error: e.toString() });
  }
}

/* ============================================================================
 * RELATIVE TRANSFORM MOTION PRESETS (Kurv x Schwi v2) — ES3
 * Captures & applies Scale (ratio), Position (comp_delta), Rotation (delta),
 * Anchor Point (delta), and Opacity (ratio) with exact Kurv easing.
 * ============================================================================ */
function _gfInterpName(it) {
  if (typeof KeyframeInterpolationType === "undefined") return "bezier";
  if (it === KeyframeInterpolationType.LINEAR) return "linear";
  if (it === KeyframeInterpolationType.HOLD) return "hold";
  return "bezier";
}

function _gfInterpEnum(name) {
  if (typeof KeyframeInterpolationType === "undefined") return null;
  if (name === "linear") return KeyframeInterpolationType.LINEAR;
  if (name === "hold") return KeyframeInterpolationType.HOLD;
  return KeyframeInterpolationType.BEZIER;
}

function _gfPropToArr(val) {
  if (val && typeof val !== "string" && typeof val.length === "number") {
    var out = [];
    for (var i = 0; i < val.length; i++) out.push(Number(val[i]));
    return out;
  }
  return [Number(val)];
}

function _gfIsDimSeparated(pos) {
  if (!pos) return false;
  try { return Boolean(pos.dimensionsSeparated); } catch (e) { return false; }
}

function _gfIsValidLayerObj(obj) {
  return Boolean(obj && typeof obj.index === "number" && typeof obj.property === "function");
}

function _gfResolveRelTargetLayers(comp) {
  var out = [];
  var seen = {};
  var sel = comp.selectedLayers;
  if (sel && sel.length > 0) {
    for (var i = 0; i < sel.length; i++) {
      var lyr = sel[i];
      if (_gfIsValidLayerObj(lyr) && !seen[lyr.index]) {
        seen[lyr.index] = true;
        out.push(lyr);
      }
    }
  }
  if (out.length === 0 && comp.selectedProperties && comp.selectedProperties.length > 0) {
    for (var j = 0; j < comp.selectedProperties.length; j++) {
      var found = _gfFindLayer(comp.selectedProperties[j]);
      if (_gfIsValidLayerObj(found) && !seen[found.index]) {
        seen[found.index] = true;
        out.push(found);
      }
    }
  }
  return out;
}

function _gfArrToPropVal(prop, arr) {
  var pt = prop.propertyValueType;
  if (pt === PropertyValueType.OneD) {
    return Number(arr[0]);
  }
  var cur = _gfPropToArr(prop.value);
  var out = [];
  for (var i = 0; i < cur.length; i++) {
    out.push(i < arr.length ? Number(arr[i]) : cur[i]);
  }
  return out;
}

function _gfTrackMeta(matchName, sepDim) {
  if (matchName === "ADBE Scale") {
    return { kind: "scale", label: "Scale", mode: "ratio", isSpatial: false, matchName: "ADBE Scale" };
  }
  if (matchName === "ADBE Position" || matchName === "ADBE Position_0" || matchName === "ADBE Position_1" || matchName === "ADBE Position_2") {
    var lbl = "Position";
    if (sepDim === 0 || matchName === "ADBE Position_0") { lbl = "Position X"; sepDim = 0; }
    else if (sepDim === 1 || matchName === "ADBE Position_1") { lbl = "Position Y"; sepDim = 1; }
    else if (sepDim === 2 || matchName === "ADBE Position_2") { lbl = "Position Z"; sepDim = 2; }
    return {
      kind: "position",
      label: lbl,
      mode: "comp_delta",
      isSpatial: (sepDim === null || sepDim === undefined || sepDim < 0),
      separatedDim: (sepDim !== null && sepDim !== undefined && sepDim >= 0) ? sepDim : null,
      matchName: "ADBE Position"
    };
  }
  if (matchName === "ADBE Rotate Z" || matchName === "ADBE Rotation") {
    return { kind: "rotation", label: "Rotation", mode: "delta", isSpatial: false, matchName: "ADBE Rotate Z" };
  }
  if (matchName === "ADBE Anchor Point") {
    return { kind: "anchor", label: "Anchor Point", mode: "delta", isSpatial: true, matchName: "ADBE Anchor Point" };
  }
  if (matchName === "ADBE Opacity") {
    return { kind: "opacity", label: "Opacity", mode: "ratio", isSpatial: false, matchName: "ADBE Opacity" };
  }
  return null;
}

function _gfCollectRelSourceProps(comp) {
  var result = [];
  var seen = {};
  function pushIfValid(p, sepDim) {
    if (!p || p.propertyType !== PropertyType.PROPERTY || p.numKeys < 2) return;
    var meta = _gfTrackMeta(p.matchName, sepDim);
    if (!meta) return;
    var keys = (p.selectedKeys && p.selectedKeys.length >= 2) ? _gfSortKeysAsc(p.selectedKeys) : [];
    if (keys.length < 2) {
      for (var k = 1; k <= p.numKeys; k++) keys.push(k);
    }
    var layer = _gfFindLayer(p);
    var sig = (layer ? layer.index : 0) + ":" + meta.matchName + ":" + (meta.separatedDim !== null && meta.separatedDim !== undefined ? meta.separatedDim : -1);
    if (seen[sig]) return;
    seen[sig] = true;
    result.push({ prop: p, meta: meta, keys: keys });
  }

  var selProps = comp.selectedProperties;
  if (selProps && selProps.length > 0) {
    for (var i = 0; i < selProps.length; i++) {
      var sp = selProps[i];
      if (!sp) continue;
      if (sp.propertyType === PropertyType.PROPERTY) {
        if (sp.selectedKeys && sp.selectedKeys.length >= 2) {
          pushIfValid(sp, null);
        }
      }
    }
    if (result.length === 0) {
      for (var j = 0; j < selProps.length; j++) {
        pushIfValid(selProps[j], null);
      }
    }
  }

  if (result.length === 0) {
    var capLayers = _gfResolveRelTargetLayers(comp);
    if (capLayers.length > 0) {
      var lyr = capLayers[0];
      var tr = lyr.property("ADBE Transform Group");
      if (tr) {
        var pos = tr.property("ADBE Position");
        if (pos) {
          if (_gfIsDimSeparated(pos)) {
            for (var d = 0; d < 3; d++) {
              try {
                var fol = pos.getSeparationFollower(d);
                if (fol) pushIfValid(fol, d);
              } catch (eFol) {}
            }
          } else {
            pushIfValid(pos, null);
          }
        }
        pushIfValid(tr.property("ADBE Scale"), null);
        pushIfValid(tr.property("ADBE Rotate Z"), null);
        pushIfValid(tr.property("ADBE Anchor Point"), null);
        pushIfValid(tr.property("ADBE Opacity"), null);
      }
    }
  }
  return result;
}

function gf_captureRelMotion(optStr) {
  var comp = app.project ? app.project.activeItem : null;
  if (!comp || !(comp instanceof CompItem)) {
    return JSON.stringify({ ok: false, error: "No active composition." });
  }
  var opts = _gfParseJsonSafe(optStr);
  var baseRef = opts.baseRef || "end";
  var items = _gfCollectRelSourceProps(comp);
  if (items.length === 0) {
    return JSON.stringify({ ok: false, error: "Select keyframes or a layer with 2+ Transform keys." });
  }

  var tFirst = 1e12;
  var tLast = -1e12;
  for (var i = 0; i < items.length; i++) {
    var ks = items[i].keys;
    var p = items[i].prop;
    var ta = p.keyTime(ks[0]);
    var tb = p.keyTime(ks[ks.length - 1]);
    if (ta < tFirst) tFirst = ta;
    if (tb > tLast) tLast = tb;
  }
  var totalDur = Math.max(comp.frameDuration, tLast - tFirst);
  var cw = Math.max(1, comp.width);
  var ch = Math.max(1, comp.height);
  var tracks = [];

  for (var ti = 0; ti < items.length; ti++) {
    var it = items[ti];
    var prop = it.prop;
    var meta = it.meta;
    var keys = it.keys;
    var stretch = _gfStretchFactor(prop);
    var firstArr = _gfPropToArr(prop.keyValue(keys[0]));
    var lastArr = _gfPropToArr(prop.keyValue(keys[keys.length - 1]));
    var dims = Math.min(3, firstArr.length);

    var baseArr = [];
    for (var bd = 0; bd < dims; bd++) {
      if (baseRef === "start") {
        baseArr.push(firstArr[bd]);
      } else if (baseRef === "neutral") {
        if (meta.kind === "scale" || meta.kind === "opacity") baseArr.push(100.0);
        else if (meta.kind === "rotation") baseArr.push(0.0);
        else baseArr.push(firstArr[bd]);
      } else {
        baseArr.push(lastArr[bd]);
      }
    }

    var keySamples = [];
    for (var ki = 0; ki < keys.length; ki++) {
      var kIdx = keys[ki];
      var kt = prop.keyTime(kIdx);
      var rawArr = _gfPropToArr(prop.keyValue(kIdx));
      var relVals = [];
      var dPx = [];
      for (var d = 0; d < dims; d++) {
        var rv = rawArr[d];
        var bv = baseArr[d];
        if (meta.mode === "ratio") {
          var denom = Math.abs(bv) < 0.01 ? 100.0 : bv;
          relVals.push(Math.round((rv / denom) * 10000) / 10000);
        } else if (meta.mode === "comp_delta") {
          var diff = rv - bv;
          var dimScale = (meta.separatedDim === 1 || (meta.separatedDim === null && d === 1)) ? ch : cw;
          relVals.push(Math.round((diff / dimScale) * 10000) / 10000);
          dPx.push(Math.round(diff * 100) / 100);
        } else {
          relVals.push(Math.round((rv - bv) * 1000) / 1000);
        }
      }
      keySamples.push({
        t_norm: Math.round(((kt - tFirst) / totalDur) * 10000) / 10000,
        t_sec: Math.round((kt - tFirst) * 10000) / 10000,
        vals: relVals,
        delta_px: dPx
      });
    }

    var eases = [];
    for (var ei = 0; ei < keys.length - 1; ei++) {
      var ka = keys[ei];
      var kb = keys[ei + 1];
      var segDt = Math.max(1e-5, prop.keyTime(kb) - prop.keyTime(ka));
      var outInf = 33.3;
      var inInf = 33.3;
      var outSlope = 0.0;
      var inSlope = 0.0;
      var outInterp = "bezier";
      var inInterp = "bezier";
      try {
        var outEaseArr = prop.keyOutTemporalEase(ka);
        var inEaseArr = prop.keyInTemporalEase(kb);
        var outIdx = 0;
        var inIdx = 0;
        var dv = _gfValueDelta(prop, ka, kb);
        if (!meta.isSpatial) {
          var ax = _gfDominantAxis(prop, ka, kb, [ka, kb]);
          if (ax >= 0) {
            var va = _gfPropToArr(prop.keyValue(ka))[ax];
            var vb = _gfPropToArr(prop.keyValue(kb))[ax];
            dv = (vb - va === 0) ? 1.0 : (vb - va);
            if (outEaseArr.length > ax) outIdx = ax;
            if (inEaseArr.length > ax) inIdx = ax;
          }
        }
        var oe = outEaseArr[outIdx];
        var ie = inEaseArr[inIdx];
        var avgSpd = (dv / segDt) * stretch;
        outInf = (oe && isFinite(oe.influence)) ? Math.max(0.1, Math.min(100.0, oe.influence)) : 33.3;
        inInf = (ie && isFinite(ie.influence)) ? Math.max(0.1, Math.min(100.0, ie.influence)) : 33.3;
        outSlope = (oe && isFinite(oe.speed) && Math.abs(avgSpd) > 1e-5) ? (oe.speed / avgSpd) : 0.0;
        inSlope = (ie && isFinite(ie.speed) && Math.abs(avgSpd) > 1e-5) ? (ie.speed / avgSpd) : 0.0;
        if (!isFinite(outSlope)) outSlope = 0.0;
        if (!isFinite(inSlope)) inSlope = 0.0;
      } catch (eCapEase) {}
      try { outInterp = _gfInterpName(prop.keyOutInterpolationType(ka)); } catch (eOi) {}
      try { inInterp = _gfInterpName(prop.keyInInterpolationType(kb)); } catch (eIi) {}
      eases.push({
        out_inf: Math.round(outInf * 100) / 100,
        out_slope: Math.round(outSlope * 1000) / 1000,
        in_inf: Math.round(inInf * 100) / 100,
        in_slope: Math.round(inSlope * 1000) / 1000,
        out_interp: outInterp,
        in_interp: inInterp
      });
    }

    tracks.push({
      kind: meta.kind,
      label: meta.label,
      match_name: meta.matchName,
      dims: dims,
      mode: meta.mode,
      separated_dim: (meta.separatedDim !== undefined) ? meta.separatedDim : null,
      is_spatial: meta.isSpatial,
      base_raw: baseArr,
      keys: keySamples,
      eases: eases
    });
  }

  return JSON.stringify({
    ok: true,
    duration_sec: Math.round(totalDur * 1000) / 1000,
    src_comp_w: cw,
    src_comp_h: ch,
    base_ref: baseRef,
    tracks: tracks,
    compName: comp.name
  });
}

function _gfResolveRelWindow(comp, layer, timingMode, durSec, beatSec) {
  var fd = comp.frameDuration;
  var origDur = Math.max(fd, Number(durSec) || 0.6);
  if (timingMode === "layer") {
    var lStart = layer.inPoint;
    var lEnd = layer.outPoint;
    if (lEnd - lStart > fd) return { start: lStart, dur: lEnd - lStart };
  }
  if (timingMode === "marker" && layer.marker && layer.marker.numKeys >= 1) {
    if (layer.marker.numKeys >= 2) {
      var m1 = layer.marker.key(1).time;
      var m2 = layer.marker.key(2).time;
      if (m2 - m1 > fd) return { start: m1, dur: m2 - m1 };
    } else {
      var mt = layer.marker.key(1).time;
      if (mt - layer.inPoint > fd) return { start: layer.inPoint, dur: mt - layer.inPoint };
    }
  }
  if (timingMode === "beat" && typeof beatSec === "number" && beatSec > fd) {
    return { start: comp.time, dur: beatSec };
  }
  return { start: comp.time, dur: origDur };
}

function _gfCreateRelNull(comp, layer, name, win) {
  var nullLyr = comp.layers.addNull(comp.duration);
  nullLyr.name = "Kurv Null · " + name;
  try { nullLyr.moveBefore(layer); } catch (eMv) {}
  try {
    var spanStart = (win && typeof win.start === "number") ? Math.min(layer.inPoint, win.start) : layer.inPoint;
    var spanEnd = (win && typeof win.start === "number" && typeof win.dur === "number")
      ? Math.max(layer.outPoint, win.start + win.dur)
      : layer.outPoint;
    nullLyr.inPoint = Math.max(0, spanStart);
    nullLyr.outPoint = Math.min(comp.duration, Math.max(spanEnd, spanStart + comp.frameDuration));
  } catch (eIp) {}
  try { nullLyr.label = 11; } catch (eLbl) {}
  try { if (layer.threeDLayer) nullLyr.threeDLayer = true; } catch (e3d) {}

  // Match parent space & pivot exactly at layer position so parenting never shifts framing.
  try {
    var origParent = layer.parent;
    if (origParent) nullLyr.parent = origParent;
    var layerTr = layer.property("ADBE Transform Group");
    var nullTr = nullLyr.property("ADBE Transform Group");
    var layerPos = layerTr ? layerTr.property("ADBE Position") : null;
    var nullPos = nullTr ? nullTr.property("ADBE Position") : null;
    if (layerPos && nullPos) {
      var pv;
      if (_gfIsDimSeparated(layerPos)) {
        var px = layerPos.getSeparationFollower(0).valueAtTime(comp.time, false);
        var py = layerPos.getSeparationFollower(1).valueAtTime(comp.time, false);
        pv = layer.threeDLayer ? [px, py, layerPos.getSeparationFollower(2).valueAtTime(comp.time, false)] : [px, py];
      } else {
        pv = layerPos.valueAtTime(comp.time, false);
      }
      nullPos.setValue(_gfArrToPropVal(nullPos, _gfPropToArr(pv)));
    }
    layer.parent = nullLyr;
  } catch (ePar) {}
  return nullLyr;
}

function _gfFindRelTargetProp(targetLyr, track) {
  var tr = targetLyr.property("ADBE Transform Group");
  if (!tr) return null;
  if (track.kind === "position") {
    var pos = tr.property("ADBE Position");
    if (!pos) return null;
    var isSep = _gfIsDimSeparated(pos);
    if (track.separated_dim !== null && track.separated_dim !== undefined && track.separated_dim >= 0) {
      if (isSep) {
        try { return pos.getSeparationFollower(track.separated_dim); } catch (eF1) { return null; }
      }
      return pos;
    }
    if (isSep) return null;
    return pos;
  }
  if (track.kind === "scale") return tr.property("ADBE Scale");
  if (track.kind === "rotation") return tr.property("ADBE Rotate Z") || tr.property("ADBE Rotation");
  if (track.kind === "anchor") return tr.property("ADBE Anchor Point");
  if (track.kind === "opacity") return tr.property("ADBE Opacity");
  return null;
}

function gf_applyRelMotion(payloadStr) {
  var comp = app.project ? app.project.activeItem : null;
  if (!comp || !(comp instanceof CompItem)) {
    return JSON.stringify({ ok: false, error: "No active composition." });
  }
  var layersCopy = _gfResolveRelTargetLayers(comp);
  if (!layersCopy || layersCopy.length === 0) {
    return JSON.stringify({ ok: false, error: "Select at least 1 layer or keyframe in After Effects." });
  }
  var req = _gfParseJsonSafe(payloadStr);
  var preset = req.preset;
  if (!preset || !preset.tracks || preset.tracks.length === 0) {
    return JSON.stringify({ ok: false, error: "Invalid relative motion preset." });
  }
  var targetMode = req.targetMode || "autonull";
  var baseRef = req.baseRef || preset.base_ref || "end";
  var intensity = (typeof req.intensityPct === "number" ? req.intensityPct : 100) / 100.0;
  var timingMode = req.timingMode || "original";
  var beatSec = req.beatSec;
  var posScaleComp = req.posScaleComp !== false;
  var propMask = req.propMask || null;
  var cw = Math.max(1, comp.width);
  var ch = Math.max(1, comp.height);

  var appliedLayers = 0;
  var appliedTracks = 0;
  var createdNulls = 0;
  var lockedSkipped = 0;
  var lastErr = "";

  app.beginUndoGroup("Kurv Clip Motion: " + (preset.name || "Preset"));
  try {
    for (var i = 0; i < layersCopy.length; i++) {
      var srcLayer = layersCopy[i];
      if (srcLayer.locked) { lockedSkipped++; continue; }
      var win = _gfResolveRelWindow(comp, srcLayer, timingMode, preset.duration_sec, beatSec);
      var targetLayer = srcLayer;
      if (targetMode === "autonull") {
        targetLayer = _gfCreateRelNull(comp, srcLayer, preset.name || "Motion", win);
        createdNulls++;
      }
      var tRef = (baseRef === "start") ? win.start : (baseRef === "end" ? win.start + win.dur : comp.time);
      var layerApplied = false;

      for (var ti = 0; ti < preset.tracks.length; ti++) {
        var track = preset.tracks[ti];
        if (propMask && propMask[track.kind] === false) continue;
        if (!track.keys || track.keys.length < 2) continue;
        var prop = _gfFindRelTargetProp(targetLayer, track);
        if (!prop || !prop.canVaryOverTime) continue;

        var stretch = _gfStretchFactor(prop);
        var baseArr = _gfPropToArr(prop.valueAtTime(tRef, false));
        var isRatio = (track.mode === "ratio");
        var refKeyIdx = (baseRef === "start") ? 0 : (baseRef === "end" ? track.keys.length - 1 : -1);
        var refVals = (refKeyIdx >= 0) ? track.keys[refKeyIdx].vals : null;

        var keyTimes = [];
        var keyIndices = [];
        for (var ki = 0; ki < track.keys.length; ki++) {
          var ks = track.keys[ki];
          var kt = win.start + ks.t_norm * win.dur;
          var outArr = [];
          for (var d = 0; d < baseArr.length; d++) {
            var kDim = (track.separated_dim !== null && track.separated_dim !== undefined && track.separated_dim >= 0 && baseArr.length > 1)
              ? ((d === track.separated_dim) ? 0 : -1)
              : (d < ks.vals.length ? d : -1);
            if (kDim < 0) {
              outArr.push(baseArr[d]);
              continue;
            }
            var rawV = ks.vals[kDim];
            if (isRatio) {
              var refR = (refVals && kDim < refVals.length && Math.abs(refVals[kDim]) >= 0.01) ? refVals[kDim] : 1.0;
              var relR = (baseRef === "neutral") ? rawV : (rawV / refR);
              var effR = 1.0 + (relR - 1.0) * intensity;
              var nv = baseArr[d] * effR;
              if (track.kind === "opacity") nv = Math.max(0, Math.min(100, nv));
              else if (track.kind === "scale") nv = Math.max(0.1, nv);
              outArr.push(nv);
            } else if (track.mode === "comp_delta") {
              var refD = (refVals && kDim < refVals.length) ? refVals[kDim] : 0.0;
              var relD = (baseRef === "neutral") ? rawV : (rawV - refD);
              var compDim = (track.separated_dim === 1 || (track.separated_dim === null && d === 1)) ? ch : cw;
              var pxOff;
              if (!posScaleComp && ks.delta_px && kDim < ks.delta_px.length) {
                var refPx = (refKeyIdx >= 0 && track.keys[refKeyIdx].delta_px && kDim < track.keys[refKeyIdx].delta_px.length)
                  ? track.keys[refKeyIdx].delta_px[kDim] : 0.0;
                pxOff = (baseRef === "neutral" ? ks.delta_px[kDim] : (ks.delta_px[kDim] - refPx)) * intensity;
              } else {
                pxOff = relD * compDim * intensity;
              }
              outArr.push(baseArr[d] + pxOff);
            } else {
              var refDel = (refVals && kDim < refVals.length) ? refVals[kDim] : 0.0;
              var relDel = (baseRef === "neutral") ? rawV : (rawV - refDel);
              outArr.push(baseArr[d] + relDel * intensity);
            }
          }
          prop.setValueAtTime(kt, _gfArrToPropVal(prop, outArr));
          var nIdx = prop.nearestKeyIndex(kt);
          keyTimes.push(kt);
          keyIndices.push(nIdx);

          if (track.is_spatial && (track.kind === "position" || track.kind === "anchor")) {
            try {
              var z = (baseArr.length >= 3) ? [0, 0, 0] : [0, 0];
              prop.setSpatialTangentsAtKey(nIdx, z, z);
            } catch (eSp) {}
          }
        }

        // Apply exact Kurv easing per segment
        var eases = track.eases || [];
        for (var ei = 0; ei < keyIndices.length - 1; ei++) {
          var k1 = prop.nearestKeyIndex(keyTimes[ei]);
          var k2 = prop.nearestKeyIndex(keyTimes[ei + 1]);
          if (k1 < 1 || k2 < 1 || k1 === k2) continue;
          var eDef = ei < eases.length ? eases[ei] : { out_inf: 33.3, out_slope: 0, in_inf: 33.3, in_slope: 0, out_interp: "bezier", in_interp: "bezier" };
          var outType = _gfInterpEnum(eDef.out_interp);
          var inType = _gfInterpEnum(eDef.in_interp);
          if (outType === KeyframeInterpolationType.LINEAR || inType === KeyframeInterpolationType.LINEAR) {
            try {
              if (outType === KeyframeInterpolationType.LINEAR) {
                prop.setInterpolationTypeAtKey(k1, prop.keyInInterpolationType(k1), KeyframeInterpolationType.LINEAR);
              }
              if (inType === KeyframeInterpolationType.LINEAR) {
                prop.setInterpolationTypeAtKey(k2, KeyframeInterpolationType.LINEAR, prop.keyOutInterpolationType(k2));
              }
            } catch (eLin) {}
          }
          if (outType === KeyframeInterpolationType.HOLD) {
            try { prop.setInterpolationTypeAtKey(k1, prop.keyInInterpolationType(k1), KeyframeInterpolationType.HOLD); } catch (eHld) {}
            continue;
          }
          if (outType === KeyframeInterpolationType.BEZIER || inType === KeyframeInterpolationType.BEZIER) {
            var dirApply = (outType === KeyframeInterpolationType.BEZIER && inType === KeyframeInterpolationType.BEZIER)
              ? "both"
              : (outType === KeyframeInterpolationType.BEZIER ? "out" : "in");
            try {
              var safeOutInf = isFinite(eDef.out_inf) ? Math.max(0.1, Math.min(100.0, eDef.out_inf)) : 33.3;
              var safeInInf = isFinite(eDef.in_inf) ? Math.max(0.1, Math.min(100.0, eDef.in_inf)) : 33.3;
              var safeOutSlope = isFinite(eDef.out_slope) ? eDef.out_slope : 0.0;
              var safeInSlope = isFinite(eDef.in_slope) ? eDef.in_slope : 0.0;
              _gfApplySegmentEase(prop, k1, k2, dirApply, safeOutInf, safeOutSlope, safeInInf, safeInSlope, stretch);
            } catch (eEs) {}
          }
        }
        appliedTracks++;
        layerApplied = true;
      }
      if (layerApplied) appliedLayers++;
    }
  } catch (eTop) {
    lastErr = eTop.toString();
  } finally {
    app.endUndoGroup();
  }

  if (appliedLayers === 0) {
    if (lastErr) return JSON.stringify({ ok: false, error: lastErr });
    if (lockedSkipped > 0) return JSON.stringify({ ok: false, error: "Selected layer is locked." });
    return JSON.stringify({ ok: false, error: "No matching Transform properties applied (check property toggles or Separate Dimensions)." });
  }
  return JSON.stringify({
    ok: true,
    name: preset.name,
    appliedLayers: appliedLayers,
    appliedTracks: appliedTracks,
    createdNulls: createdNulls,
    compName: comp.name
  });
}

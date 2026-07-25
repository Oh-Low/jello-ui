/**
 * Slime Lab (kept) — preserved snapshot. Do not treat as the active lab.
 *
 * Point metaballs couple blob size to max bridge length (~2–3×R). Soft-object
 * practice uses a line skeleton for tubes: length = segment length, thickness
 * ≈ falloff radius.
 *
 * Field:
 *   F = f(d_bulk) + f(d_tip) + w_neck · f(d_segment)   // additive
 *   f(d) = R² / (d² + R²), isosurface at T = 0.5 ⇒ isolated radius ≈ R
 *   Neck follows a gradual curved path; waist thins as pull grows.
 *   Bulk radius also shrinks with tip distance (CPU-side).
 *
 * Connect stretch = max separation before the neck segment is dropped.
 * Neck fat     = mid-waist tube thickness (at rest / short pull).
 */
(function () {
  var canvas = document.getElementById("gel");
  var stage = document.getElementById("stage");
  if (!canvas || !stage) return;

  var gl =
    canvas.getContext("webgl", {
      alpha: true,
      premultipliedAlpha: true,
      antialias: true,
    }) ||
    canvas.getContext("experimental-webgl", {
      alpha: true,
      premultipliedAlpha: true,
    });
  if (!gl) {
    stage.innerHTML =
      '<p class="hint" style="position:static;transform:none;padding:2rem;text-align:center">WebGL is required for the lab.</p>';
    return;
  }
  gl.getExtension("OES_standard_derivatives");

  var VERT =
    "attribute vec2 a_pos; void main(){ gl_Position = vec4(a_pos,0.0,1.0); }";

  var FRAG = [
    "#extension GL_OES_standard_derivatives : enable",
    "precision highp float;",
    "uniform vec2 u_res;",
    "uniform vec2 u_bulk;",
    "uniform vec2 u_tip;",
    "uniform float u_bulkR;",
    "uniform float u_tipR;",
    "uniform float u_neckR;",
    "uniform float u_neckW;",
    "uniform float u_threshold;",
    "uniform float u_lit;",
    "uniform float u_tipOn;",
    "uniform float u_neckOn;",
    "",
    "float kernel(float d, float R){",
    "  return (R * R) / (d * d + R * R);",
    "}",
    "",
    // Gradual curved neck (quadratic Bezier). Waist thins with pull.
    "float neckField(vec2 p, vec2 a, vec2 b){",
    "  vec2 ab = b - a;",
    "  float len = max(length(ab), 1e-3);",
    "  float avgR = 0.5 * (u_bulkR + u_tipR);",
    "  float neckAmt = smoothstep(avgR * 0.9, avgR * 2.0, len);",
    "  if (neckAmt < 0.001) return 0.0;",
    "  float pullN = smoothstep(avgR * 1.2, avgR * 7.0, len);",
    "",
    "  // Sagging Bezier control — curve grows with pull (less ruler-straight)",
    "  vec2 mid = 0.5 * (a + b);",
    "  float sag = len * mix(0.03, 0.15, pullN);",
    "  vec2 ctrl = mid + vec2(0.0, sag);",
    "",
    "  float d = 1e6;",
    "  float tBest = 0.5;",
    "  for (int i = 0; i <= 16; i++) {",
    "    float t = float(i) / 16.0;",
    "    float u = 1.0 - t;",
    "    vec2 q = u * u * a + 2.0 * u * t * ctrl + t * t * b;",
    "    float di = length(p - q);",
    "    if (di < d) { d = di; tBest = t; }",
    "  }",
    "",
    "  // Gradual hourglass (sin keeps fat near ends, eases into the waist)",
    "  float waist = pow(sin(tBest * 3.14159265), 0.7);",
    "  float REnd = mix(u_bulkR * 0.72, u_tipR * 0.72, tBest);",
    "  float RMid = u_neckR * mix(0.9, 0.18, pullN);",
    "  float R = mix(REnd, RMid, waist);",
    "  // Short pulls: keep the tube fuller so close merges stay soft",
    "  float longPull = smoothstep(avgR * 1.1, avgR * 2.6, len);",
    "  R = mix(u_neckR * 1.45, R, longPull);",
    "  return u_neckW * neckAmt * kernel(d, max(R, 1.0));",
    "}",
    "",
    "float field(vec2 p){",
    "  float f = kernel(length(p - u_bulk), u_bulkR);",
    "  if (u_tipOn > 0.5) {",
    "    float sep = length(u_tip - u_bulk);",
    "    float avgR = 0.5 * (u_bulkR + u_tipR);",
    "    // Fade tip in with separation so near-overlap doesn’t inflate the bulk",
    "    float tipW = smoothstep(avgR * 0.85, avgR * 1.6, sep);",
    "    f += tipW * kernel(length(p - u_tip), u_tipR);",
    "  }",
    "  if (u_neckOn > 0.5) {",
    "    f += neckField(p, u_bulk, u_tip);",
    "  }",
    "  return f;",
    "}",
    "",
    "void main(){",
    "  vec2 p = vec2(gl_FragCoord.x, u_res.y - gl_FragCoord.y);",
    "  float f = field(p);",
    "  float aa = max(fwidth(f), 0.003);",
    "  float mask = smoothstep(u_threshold - aa, u_threshold + aa, f);",
    "  if (mask < 0.003) discard;",
    "",
    "  vec3 base = vec3(0.22, 0.92, 0.68);",
    "  vec3 deep = vec3(0.05, 0.38, 0.30);",
    "  vec3 col;",
    "",
    "  if (u_lit > 0.5) {",
    "    float e = 1.2;",
    "    vec2 g = vec2(",
    "      field(p+vec2(e,0.0))-field(p-vec2(e,0.0)),",
    "      field(p+vec2(0.0,e))-field(p-vec2(0.0,e))",
    "    );",
    "    vec3 N = normalize(vec3(-g.x*18.0, g.y*18.0, 1.0));",
    "    vec3 L = normalize(vec3(-0.45, 0.75, 0.55));",
    "    vec3 H = normalize(L + vec3(0.0,0.0,1.0));",
    "    float diff = max(dot(N,L), 0.0);",
    "    float spec = pow(max(dot(N,H), 0.0), 64.0);",
    "    float hot = pow(max(dot(N,H), 0.0), 140.0);",
    "    float rim = pow(1.0 - max(N.z, 0.0), 2.2);",
    "    col = mix(deep, base, 0.35 + 0.65*diff);",
    "    col += vec3(0.85,1.0,0.95)*spec*0.55;",
    "    col += vec3(1.0)*hot*0.9;",
    "    col += vec3(0.55,0.95,0.85)*rim*0.28;",
    "  } else {",
    "    float body = smoothstep(u_threshold, u_threshold + 0.8, f);",
    "    col = mix(deep, base, 0.55 + 0.45*body);",
    "  }",
    "",
    "  float bodyA = smoothstep(u_threshold, u_threshold + 0.55, f);",
    "  float alpha = mask * (u_lit > 0.5 ? mix(0.5, 0.82, bodyA) : 0.88);",
    "  gl_FragColor = vec4(col, alpha);",
    "}",
  ].join("\n");

  function compile(type, src) {
    var s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      console.error(gl.getShaderInfoLog(s));
      return null;
    }
    return s;
  }

  var vs = compile(gl.VERTEX_SHADER, VERT);
  var fs = compile(gl.FRAGMENT_SHADER, FRAG);
  if (!vs || !fs) return;

  var prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    console.error(gl.getProgramInfoLog(prog));
    return;
  }
  gl.useProgram(prog);

  var buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
    gl.STATIC_DRAW
  );
  var aPos = gl.getAttribLocation(prog, "a_pos");
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  var U = {
    res: gl.getUniformLocation(prog, "u_res"),
    bulk: gl.getUniformLocation(prog, "u_bulk"),
    tip: gl.getUniformLocation(prog, "u_tip"),
    bulkR: gl.getUniformLocation(prog, "u_bulkR"),
    tipR: gl.getUniformLocation(prog, "u_tipR"),
    neckR: gl.getUniformLocation(prog, "u_neckR"),
    neckW: gl.getUniformLocation(prog, "u_neckW"),
    threshold: gl.getUniformLocation(prog, "u_threshold"),
    lit: gl.getUniformLocation(prog, "u_lit"),
    tipOn: gl.getUniformLocation(prog, "u_tipOn"),
    neckOn: gl.getUniformLocation(prog, "u_neckOn"),
  };

  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0, 0, 0, 0);

  var THRESHOLD = 0.5; // kernel alone at d = R
  var BULK_CSS = 36;
  var TIP_CSS = 32;
  var NECK_W = 1;

  // Break distance as multiple of average blob radius (Connect stretch)
  var breakMultiple = 60;
  var neckFatUi = 2000;
  var lightingOn = true;

  function clamp(n, a, b) {
    return Math.max(a, Math.min(b, n));
  }
  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  // Stretch 0..100 → break at 6× … 400× radius
  function breakFromStretch(v) {
    return lerp(6, 400, Math.pow(clamp(v, 0, 100) / 100, 1.05));
  }

  // Neck fat 0..10000 → mid-waist radius as fraction of avg blob R
  function neckRadius(avgR, fatUi) {
    var t = Math.pow(clamp(fatUi, 0, 10000) / 10000, 0.5);
    return avgR * lerp(0.05, 0.42, t);
  }

  function syncPair(rangeId, numId, parse, onChange) {
    var range = document.getElementById(rangeId);
    var num = document.getElementById(numId);
    if (!range || !num) return;
    function apply(from, to) {
      var v = parse(from.value);
      from.value = String(v);
      to.value = String(v);
      onChange(v);
    }
    onChange(parse(range.value));
    range.addEventListener("input", function () {
      apply(range, num);
    });
    num.addEventListener("input", function () {
      apply(num, range);
    });
    num.addEventListener("change", function () {
      apply(num, range);
    });
  }

  function readout() {
    var el = document.getElementById("stretch-readout");
    if (el) {
      el.textContent =
        "Break ≈ " + Math.round(breakMultiple) + "× blob radius";
    }
  }

  function syncControls() {
    syncPair(
      "connect-stretch",
      "connect-stretch-num",
      function (raw) {
        return clamp(parseFloat(raw) || 0, 0, 100);
      },
      function (v) {
        breakMultiple = breakFromStretch(v);
        readout();
      }
    );
    syncPair(
      "neck-fat",
      "neck-fat-num",
      function (raw) {
        return clamp(parseFloat(raw) || 0, 0, 10000);
      },
      function (v) {
        neckFatUi = v;
      }
    );
    var lit = document.getElementById("lighting-toggle");
    if (lit) {
      lightingOn = lit.checked;
      lit.addEventListener("change", function () {
        lightingOn = lit.checked;
      });
    }
    readout();
  }

  var state = {
    w: 1,
    h: 1,
    dpr: 1,
    bulkX: 0,
    bulkY: 0,
    tipX: 0,
    tipY: 0,
    tipVx: 0,
    tipVy: 0,
    bulkSize: 36,
    tipSize: 32,
    dragging: false,
    snapping: false,
    pointerId: null,
    grabX: 0,
    grabY: 0,
    dragThreshold: 10, // fallback; real engage distance scales with blob size
  };

  function homeTip() {
    state.tipX = state.bulkX;
    state.tipY = state.bulkY;
    state.tipVx = 0;
    state.tipVy = 0;
  }

  function resize() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var rect = stage.getBoundingClientRect();
    state.dpr = dpr;
    state.w = Math.max(1, Math.floor(rect.width * dpr));
    state.h = Math.max(1, Math.floor(rect.height * dpr));
    canvas.width = state.w;
    canvas.height = state.h;
    canvas.style.width = rect.width + "px";
    canvas.style.height = rect.height + "px";
    gl.viewport(0, 0, state.w, state.h);
    state.bulkX = state.w * 0.5;
    state.bulkY = state.h * 0.48;
    state.bulkSize = BULK_CSS * dpr;
    state.tipSize = TIP_CSS * dpr;
    // Don’t spawn tip until pointer is ~0.7× bulk radius from center
    state.dragThreshold = Math.max(12, state.bulkSize * 0.7);
    var moved = Math.hypot(state.tipX - state.bulkX, state.tipY - state.bulkY);
    if ((!state.dragging && !state.snapping) || moved < 4) homeTip();
  }

  function canvasPos(e) {
    var rect = canvas.getBoundingClientRect();
    var s = state.w / rect.width;
    return {
      x: (e.clientX - rect.left) * s,
      y: (e.clientY - rect.top) * s,
    };
  }

  function kernel(d, R) {
    return (R * R) / (d * d + R * R);
  }

  // Hit-test with bulk core only (idle gel)
  function fieldAt(x, y, bR) {
    return kernel(Math.hypot(x - state.bulkX, y - state.bulkY), bR);
  }

  stage.addEventListener("pointerdown", function (e) {
    var p = canvasPos(e);
    if (
      fieldAt(p.x, p.y, state.bulkSize) < THRESHOLD * 0.9 &&
      !state.snapping
    ) {
      return;
    }
    state.pointerId = e.pointerId;
    state.dragging = true;
    state.snapping = false;
    state.tipX = state.bulkX;
    state.tipY = state.bulkY;
    state.grabX = p.x;
    state.grabY = p.y;
    state.tipVx = 0;
    state.tipVy = 0;
    stage.setPointerCapture(e.pointerId);
    e.preventDefault();
  });

  stage.addEventListener("pointermove", function (e) {
    if (!state.dragging || e.pointerId !== state.pointerId) return;
    var p = canvasPos(e);
    // Gate on distance from bulk (not grab) so edge-clicks don’t
    // immediately stack a second core on top of the first.
    if (
      Math.hypot(p.x - state.bulkX, p.y - state.bulkY) < state.dragThreshold
    ) {
      state.tipX = state.bulkX;
      state.tipY = state.bulkY;
      return;
    }
    state.tipX = p.x;
    state.tipY = p.y;
  });

  function endDrag(e) {
    if (e.pointerId !== state.pointerId) return;
    state.pointerId = null;
    if (!state.dragging) return;
    state.dragging = false;
    state.snapping = true;
    try {
      stage.releasePointerCapture(e.pointerId);
    } catch (err) {}
  }
  stage.addEventListener("pointerup", endDrag);
  stage.addEventListener("pointercancel", endDrag);

  function tick() {
    if (state.snapping) {
      state.tipVx = (state.tipVx + (state.bulkX - state.tipX) * 0.14) * 0.86;
      state.tipVy = (state.tipVy + (state.bulkY - state.tipY) * 0.14) * 0.86;
      state.tipX += state.tipVx;
      state.tipY += state.tipVy;
      if (
        Math.hypot(state.tipX - state.bulkX, state.tipY - state.bulkY) < 3 &&
        Math.hypot(state.tipVx, state.tipVy) < 0.9
      ) {
        homeTip();
        state.snapping = false;
      }
    }

    var pull = Math.hypot(state.tipX - state.bulkX, state.tipY - state.bulkY);
    var tipOn = pull > state.dragThreshold;
    var tipR = state.tipSize;
    // Bulk shrinks as tip pulls away (idle size → ~55% at long stretch)
    var pullN = tipOn
      ? Math.min(1, pull / (Math.min(state.w, state.h) * 0.55))
      : 0;
    var bulkR = state.bulkSize * (1 - Math.pow(pullN, 0.9) * 0.45);
    var avgR = (bulkR + tipR) * 0.5;
    var breakDist = breakMultiple * avgR;
    var neckOn = tipOn && pull < breakDist;
    var neckR = neckRadius(avgR, neckFatUi);

    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(U.res, state.w, state.h);
    gl.uniform2f(U.bulk, state.bulkX, state.bulkY);
    gl.uniform2f(
      U.tip,
      tipOn ? state.tipX : state.bulkX,
      tipOn ? state.tipY : state.bulkY
    );
    gl.uniform1f(U.bulkR, bulkR);
    gl.uniform1f(U.tipR, tipOn ? tipR : bulkR);
    gl.uniform1f(U.neckR, Math.max(neckR, 1));
    gl.uniform1f(U.neckW, NECK_W);
    gl.uniform1f(U.threshold, THRESHOLD);
    gl.uniform1f(U.lit, lightingOn ? 1 : 0);
    gl.uniform1f(U.tipOn, tipOn ? 1 : 0);
    gl.uniform1f(U.neckOn, neckOn ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    requestAnimationFrame(tick);
  }

  syncControls();
  window.addEventListener("resize", resize);
  resize();
  homeTip();
  requestAnimationFrame(tick);
})();

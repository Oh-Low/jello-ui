/**
 * Gel buttons — WebGL-lit slime controls.
 *
 * Public API (contract lives in gel-button.md):
 *   slimeButton(el, options?)   enhance an existing element  → handle
 *   slimeButton(options)        create a <button class="gel-btn"> → handle
 *   handle                      { el, destroy(), setOptions(partial) }
 *   slimeButton.configure(partial), slimeButton.defaults, slimeButton.directions
 *
 * Internal and unstable (demos / tuning only):
 *   slimeButton.getLayer()
 *
 * File layout
 *   1. Tunables ......... physics + silhouette constants
 *   2. Utilities
 *   3. Directions & triggers ... pure matching logic
 *   4. Defaults & host chrome .. single source of truth for shared config
 *   5. Geometry ......... local-space silhouettes, cached per shape + scale
 *   6. Physics .......... gel state, springs, idle jiggle, release recoil, warp
 *   7. Mask painting .... Canvas2D colored silhouette (bulk + tip + bridge)
 *   8. Lit renderer ..... mask → blurred height field → shaded gel (WebGL)
 *   9. Shared layer ..... one canvas, one loop, registry, input, labels
 *  10. Public API
 *
 * Coordinates: simulation, geometry and options are all CSS pixels in viewport
 * space. Only the renderer converts to device pixels via `dpr`.
 */
(function (global) {
  "use strict";

  // ==========================================================================
  // 1. Tunables — CSS pixels and seconds unless noted.
  // ==========================================================================

  // Bulk silhouettes, before sizeScale.
  var RECT_HW = 68;
  var RECT_HH = 56;
  var RECT_CORNER = 24;
  var TRI_R = 76;
  var CIRCLE_R = 68;
  var TIP_R = 26;

  // Narrowest the bridge waist may pinch to.
  var WAIST_MIN = 13;

  // Springs. Stiffness is 1/s^2 and damping 1/s, so the feel is scale free.
  var SPRING_K = 240; // bridge midpoint chasing the bulk→tip midpoint
  var SPRING_D = 14 / 3;
  var TIP_SPRING_K = 320; // tip springing home after release
  var TIP_SPRING_D = 16;
  var TIP_FOLLOW_K = 420; // tip chasing the pointer while dragging
  var TIP_FOLLOW_D = 16;
  var MAX_STEP = 1 / 120; // fixed substep, keeps feel identical at 60/120Hz
  var MAX_FRAME_DT = 0.033; // ignore longer stalls (tab switches)

  // Bulk outline leaning toward the tip as it is pulled away.
  var BULK_WARP_MAX = 18;
  var BULK_WARP_POWER = 2.4;
  var BULK_WARP_AT = 160;

  // Idle jiggle: an occasional soft wobble while at rest.
  var IDLE_JIGGLE_AMP = 4.5;
  var IDLE_JIGGLE_MIN = 2.8; // seconds between wobbles
  var IDLE_JIGGLE_MAX = 5.2;
  var IDLE_JIGGLE_FADE_AT = 48; // fully suppressed once pulled this far
  var IDLE_JIGGLE_DUR = 1.15;

  // Release recoil: directional overshoot when the tip snaps back.
  var RELEASE_WARP_AMP = 128;
  var RELEASE_WARP_DUR = 2.3;
  var RELEASE_WARP_AT = 140; // pull that reaches full strength
  var RELEASE_SPEED_AT = 650; // tip speed that reaches full strength

  // Tessellation and tolerances.
  var OUTLINE_CHORD = 4; // target segment length of the bulk silhouette
  var SEAM_INSET = 1.25; // bridge ends tuck this far into bulk/tip
  var WARP_EPS2 = 2.5 * 2.5; // inverse-distance-weight softening
  var SETTLE_DIST = 0.3; // "stopped" thresholds for pausing the renderer
  var SETTLE_SPEED = 2;

  var SHAPES = { rect: 1, triangle: 1, circle: 1 };

  // Host hit box per shape, mirroring .gel-btn--* in gel-button.css.
  var SHAPE_BOX = {
    rect: { w: RECT_HW * 2, h: RECT_HH * 2 },
    triangle: { w: TRI_R * 2, h: TRI_R * 2 },
    circle: { w: CIRCLE_R * 2, h: CIRCLE_R * 2 },
  };

  var TAU = Math.PI * 2;

  // ==========================================================================
  // 2. Utilities
  // ==========================================================================

  function assign(target, src) {
    if (!src) return target;
    for (var k in src) {
      if (Object.prototype.hasOwnProperty.call(src, k)) target[k] = src[k];
    }
    return target;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function clamp01(t) {
    return t < 0 ? 0 : t > 1 ? 1 : t;
  }

  function num(value, fallback) {
    var n = Number(value);
    return isFinite(n) ? n : fallback;
  }

  function positive(value, fallback) {
    var n = Number(value);
    return isFinite(n) && n > 0 ? n : fallback;
  }

  function validShape(shape, fallback) {
    return shape && SHAPES[shape] ? shape : fallback;
  }

  function warn(message) {
    if (global.console && console.warn) console.warn("[gel-button] " + message);
  }

  function call(fn, arg) {
    try {
      fn(arg);
    } catch (err) {
      if (global.console && console.error) console.error(err);
    }
  }

  // ==========================================================================
  // 3. Directions & triggers
  // ==========================================================================

  // Screen space: y grows downward, so index 0 is +x and indices walk clockwise.
  var DIR_ORDER = [
    "right",
    "down-right",
    "down",
    "down-left",
    "left",
    "up-left",
    "up",
    "up-right",
  ];

  var DIR_ALIASES = {
    right: "right", r: "right", e: "right", east: "right",
    "down-right": "down-right", downright: "down-right", se: "down-right", southeast: "down-right",
    down: "down", d: "down", s: "down", south: "down",
    "down-left": "down-left", downleft: "down-left", sw: "down-left", southwest: "down-left",
    left: "left", l: "left", w: "left", west: "left",
    "up-left": "up-left", upleft: "up-left", nw: "up-left", northwest: "up-left",
    up: "up", u: "up", n: "up", north: "up",
    "up-right": "up-right", upright: "up-right", ne: "up-right", northeast: "up-right",
    any: "any", "*": "any", all: "any",
  };

  function normalizeDirName(name) {
    if (name == null) return "any";
    var key = String(name).trim().toLowerCase().replace(/\s+/g, "-");
    return DIR_ALIASES[key] || key;
  }

  /** Nearest of the 8 compass directions, or null when there is no stretch. */
  function directionOf(dx, dy) {
    if (dx * dx + dy * dy < 1e-8) return null;
    var sector = Math.round(Math.atan2(dy, dx) / (Math.PI / 4));
    if (sector < 0) sector += 8;
    if (sector > 7) sector = 0;
    return DIR_ORDER[sector];
  }

  /**
   * Copy of a caller trigger with `min`/`max`/`directions`/`onActivate`
   * normalized. Extra fields are preserved so apps can hang their own data off
   * a trigger and read it back from the activate detail.
   */
  function normalizeTrigger(src) {
    var out = assign({}, src);
    var dirs = src.directions != null ? src.directions : src.direction;
    if (dirs == null) dirs = "any";
    if (typeof dirs === "string") dirs = [dirs];
    var normalized = [];
    for (var i = 0; i < dirs.length; i++) {
      normalized.push(normalizeDirName(dirs[i]));
    }
    var min = num(src.min != null ? src.min : src.at, 0);
    var max = num(src.max, Infinity);
    if (min < 0) min = 0;
    if (max < min) max = Infinity;
    out.min = min;
    out.max = max;
    out.directions = normalized;
    out.label = src.label != null ? String(src.label) : null;
    out.onActivate = typeof src.onActivate === "function" ? src.onActivate : null;
    out.id = src.id != null ? src.id : null;
    return out;
  }

  function normalizeTriggers(list) {
    var out = [];
    if (!list || !list.length) return out;
    for (var i = 0; i < list.length; i++) {
      if (list[i]) out.push(normalizeTrigger(list[i]));
    }
    return out;
  }

  function matchesDirection(trigger, dir) {
    var want = trigger.directions;
    for (var i = 0; i < want.length; i++) {
      if (want[i] === "any") return true;
      if (dir && want[i] === dir) return true;
    }
    return false;
  }

  /**
   * Triggers satisfied by `pull` (CSS px) in `dir`. In "best" mode only the
   * deepest band (largest `min`) survives; "all" keeps every match.
   */
  function matchTriggers(gel, pull, dir) {
    var matches = [];
    var list = gel.triggers;
    var i;
    for (i = 0; i < list.length; i++) {
      var t = list[i];
      if (pull < t.min || pull > t.max) continue;
      if (!matchesDirection(t, dir)) continue;
      matches.push(t);
    }
    if (gel.triggerMode === "all" || matches.length < 2) return matches;
    var deepest = -Infinity;
    for (i = 0; i < matches.length; i++) {
      if (matches[i].min > deepest) deepest = matches[i].min;
    }
    var best = [];
    for (i = 0; i < matches.length; i++) {
      if (matches[i].min === deepest) best.push(matches[i]);
    }
    return best;
  }

  /** Label of the deepest match that carries one, for previewLabel. */
  function previewLabelOf(matches) {
    var text = null;
    var deepest = -Infinity;
    for (var i = 0; i < matches.length; i++) {
      if (matches[i].label == null) continue;
      if (matches[i].min >= deepest) {
        deepest = matches[i].min;
        text = matches[i].label;
      }
    }
    return text;
  }

  // ==========================================================================
  // 4. Defaults & host chrome
  // ==========================================================================

  /**
   * Shared configuration. The layer reads these live, so `configure()` only has
   * to write here and mark the frame dirty.
   */
  var defaults = {
    shape: "rect",
    color: "#4dffc1",
    label: "",
    triggerAt: 200,
    onActivate: null,
    triggers: null,
    triggerMode: "best",
    previewLabel: false,
    idleLabel: null,
    labelAboveGel: false,
    sizeScale: 1,
    waistMinAt: 500,
    lit: {
      alpha: 0.62,
      blurPx: 26.5,
      normal: 16,
      spec: 41,
      specAmt: 1.65,
      rim: 1,
      gloss: 0.3,
    },
  };

  function sizeScale() {
    return positive(defaults.sizeScale, 1);
  }

  /** Per-gel override, otherwise the shared default. */
  function sizeScaleOf(gel) {
    if (gel && gel.sizeScale != null) return positive(gel.sizeScale, sizeScale());
    return sizeScale();
  }

  function waistMinAtOf(gel) {
    return positive(gel.waistMinAt != null ? gel.waistMinAt : defaults.waistMinAt, 500);
  }

  /** Apply the classes and size tokens the stylesheet expects. */
  function applyHostChrome(gel) {
    var el = gel.host;
    if (!el) return;
    addOwnedClass(gel, el, "gel-btn");
    for (var name in SHAPES) {
      if (name !== gel.shape) el.classList.remove("gel-btn--" + name);
    }
    addOwnedClass(gel, el, "gel-btn--" + gel.shape);
    var box = SHAPE_BOX[gel.shape];
    var scale = sizeScaleOf(gel);
    el.style.setProperty("--gel-w", box.w * scale + "px");
    el.style.setProperty("--gel-h", box.h * scale + "px");
    if (gel.color) el.style.setProperty("--gel-color", gel.color);
  }

  /** Add a class, remembering it so destroy() can leave the host as it was. */
  function addOwnedClass(gel, el, cls) {
    if (el.classList.contains(cls)) return;
    el.classList.add(cls);
    gel.ownedClasses.push(cls);
  }

  function releaseHostChrome(gel) {
    var el = gel.host;
    if (!el) return;
    for (var i = 0; i < gel.ownedClasses.length; i++) {
      el.classList.remove(gel.ownedClasses[i]);
    }
    gel.ownedClasses.length = 0;
    for (var k in gel.ownedVars) {
      if (!Object.prototype.hasOwnProperty.call(gel.ownedVars, k)) continue;
      if (gel.ownedVars[k]) el.style.setProperty(k, gel.ownedVars[k]);
      else el.style.removeProperty(k);
    }
  }

  // ==========================================================================
  // 5. Geometry — local space (bulk centre at the origin), sizeScale applied
  // ==========================================================================

  var geoCache = {};
  var geoKeys = [];

  function geometryFor(shape, scale) {
    if (scale == null) scale = sizeScale();
    var key = shape + "@" + scale;
    var geo = geoCache[key];
    if (geo) return geo;
    if (geoKeys.length > 24) {
      geoCache = {};
      geoKeys.length = 0;
    }
    geo = buildGeometry(shape, scale);
    geoCache[key] = geo;
    geoKeys.push(key);
    return geo;
  }

  function dropGeometryCache() {
    geoCache = {};
    geoKeys.length = 0;
  }

  /**
   * Silhouette description for one shape:
   *   verts   — few control points, carriers of the per-frame deformation
   *   outline — dense flat [x, y, ...] loop, warped and stroked every frame
   */
  function buildGeometry(shape, scale) {
    var geo = {
      shape: shape,
      tipR: TIP_R * scale,
      hw: 0,
      hh: 0,
      cr: 0,
      r: 0,
      verts: [],
      outline: [],
    };
    var out = geo.outline;
    var i;

    if (shape === "circle") {
      var r = CIRCLE_R * scale;
      geo.hw = geo.hh = geo.r = r;
      for (i = 0; i < 8; i++) {
        var a = (i / 8) * TAU - Math.PI / 2;
        geo.verts.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
      }
      pushArc(out, 0, 0, r, 0, TAU);
      return geo;
    }

    if (shape === "triangle") {
      var R = TRI_R * scale;
      var sx = Math.sin(TAU / 3) * R;
      var sy = -Math.cos(TAU / 3) * R;
      geo.hw = geo.hh = geo.r = R;
      geo.verts = [
        { x: 0, y: -R },
        { x: sx, y: sy },
        { x: -sx, y: sy },
      ];
      for (i = 0; i < 3; i++) {
        var from = geo.verts[i];
        var to = geo.verts[(i + 1) % 3];
        pushLine(out, from.x, from.y, to.x, to.y);
      }
      return geo;
    }

    var hw = RECT_HW * scale;
    var hh = RECT_HH * scale;
    var cr = Math.min(RECT_CORNER * scale, hw, hh);
    geo.hw = hw;
    geo.hh = hh;
    geo.cr = cr;
    geo.r = Math.max(hw, hh);
    geo.verts = [
      { x: -hw, y: -hh },
      { x: hw, y: -hh },
      { x: hw, y: hh },
      { x: -hw, y: hh },
    ];
    // Clockwise on screen from the top edge.
    pushLine(out, -(hw - cr), -hh, hw - cr, -hh);
    pushArc(out, hw - cr, -(hh - cr), cr, -Math.PI / 2, 0);
    pushLine(out, hw, -(hh - cr), hw, hh - cr);
    pushArc(out, hw - cr, hh - cr, cr, 0, Math.PI / 2);
    pushLine(out, hw - cr, hh, -(hw - cr), hh);
    pushArc(out, -(hw - cr), hh - cr, cr, Math.PI / 2, Math.PI);
    pushLine(out, -hw, hh - cr, -hw, -(hh - cr));
    pushArc(out, -(hw - cr), -(hh - cr), cr, Math.PI, (Math.PI * 3) / 2);
    return geo;
  }

  function segmentCount(length) {
    return Math.max(1, Math.round(length / OUTLINE_CHORD));
  }

  /** Emit [x0, y0) — the end point belongs to the next segment. */
  function pushLine(out, x0, y0, x1, y1) {
    var n = segmentCount(Math.hypot(x1 - x0, y1 - y0));
    for (var i = 0; i < n; i++) {
      var t = i / n;
      out.push(lerp(x0, x1, t), lerp(y0, y1, t));
    }
  }

  function pushArc(out, cx, cy, r, a0, a1) {
    if (r <= 0) {
      out.push(cx, cy);
      return;
    }
    var n = segmentCount(Math.abs(a1 - a0) * r);
    for (var i = 0; i < n; i++) {
      var a = lerp(a0, a1, i / n);
      out.push(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    }
  }

  /** Distance from the bulk centre to its edge along the unit vector (ux, uy). */
  function boundaryDist(geo, ux, uy) {
    if (geo.shape === "circle") return geo.r;
    if (geo.shape === "triangle") return triangleBoundaryDist(geo.verts, ux, uy);
    return roundedRectBoundaryDist(geo, ux, uy);
  }

  function roundedRectBoundaryDist(geo, ux, uy) {
    var ax = Math.abs(ux);
    var ay = Math.abs(uy);
    var hw = geo.hw;
    var hh = geo.hh;
    var cr = geo.cr;
    if (ax < 1e-9) return hh;
    if (ay < 1e-9) return hw;
    var iw = hw - cr;
    var ih = hh - cr;
    var tFlatX = hw / ax;
    if (tFlatX * ay <= ih + 1e-9) return tFlatX;
    var tFlatY = hh / ay;
    if (tFlatY * ax <= iw + 1e-9) return tFlatY;
    // Ray vs. corner circle.
    var A = ax * ax + ay * ay;
    var B = -2 * (ax * iw + ay * ih);
    var C = iw * iw + ih * ih - cr * cr;
    var disc = Math.max(0, B * B - 4 * A * C);
    return (-B + Math.sqrt(disc)) / (2 * A);
  }

  function triangleBoundaryDist(verts, ux, uy) {
    var best = Infinity;
    for (var i = 0; i < verts.length; i++) {
      var a = verts[i];
      var b = verts[(i + 1) % verts.length];
      var ex = b.x - a.x;
      var ey = b.y - a.y;
      var det = ux * -ey - uy * -ex;
      if (Math.abs(det) < 1e-9) continue;
      var t = (-a.x * ey + ex * a.y) / det;
      var s = (ux * a.y - a.x * uy) / det;
      if (t > 1e-6 && s >= -1e-6 && s <= 1 + 1e-6) best = Math.min(best, t);
    }
    return best < Infinity ? best : 0;
  }

  // ==========================================================================
  // 6. Physics
  // ==========================================================================

  /** A gel seeded from the library defaults; caller options are applied next. */
  function makeGel(host, seed) {
    return {
      host: host,
      handle: null,
      shape: validShape(defaults.shape, "rect"),
      color: defaults.color,
      triggerAt: defaults.triggerAt,
      onActivate: typeof defaults.onActivate === "function" ? defaults.onActivate : null,
      triggerSpec: defaults.triggers, // caller's `triggers` array, kept for rebuilds
      triggers: [],
      triggerMode: defaults.triggerMode === "all" ? "all" : "best",
      previewLabel: !!defaults.previewLabel,
      idleLabel: defaults.idleLabel,
      labelAboveGel: !!defaults.labelAboveGel,
      waistMinAt: null, // null → follow defaults.waistMinAt
      sizeScale: null, // null → follow defaults.sizeScale

      // Simulation, CSS px in viewport space.
      bulkX: 0, bulkY: 0,
      tipX: 0, tipY: 0, tipVX: 0, tipVY: 0,
      midX: 0, midY: 0, midVX: 0, midVY: 0,
      pointerX: 0, pointerY: 0,

      // Per-frame derived values.
      pull: 0, dir: null, angle: null,
      hasAxes: false, ux: 1, uy: 0, nx: 0, ny: 1,
      disps: [],

      // Animation timers.
      jiggleT: Infinity,
      jiggleSeed: seed,
      nextJiggle: 1.2 + seed + Math.random() * 1.5,
      releaseT: Infinity,
      releaseAmp: 0,
      releaseUX: 1,
      releaseUY: 0,

      dragging: false,
      pointerId: null,
      placed: false,
      rect: null,

      created: false,
      ownedClasses: [],
      ownedVars: null,
      labelText: null,
      labelSrc: null,
      labelFloat: null,
      observer: null,
      onDown: null,
      onMove: null,
      onUp: null,
    };
  }

  function rebuildTriggers(gel) {
    if (gel.triggerSpec && gel.triggerSpec.length) {
      gel.triggers = normalizeTriggers(gel.triggerSpec);
      return;
    }
    if (gel.onActivate || gel.triggerAt != null) {
      gel.triggers = normalizeTriggers([
        { min: gel.triggerAt, direction: "any", onActivate: gel.onActivate },
      ]);
      return;
    }
    gel.triggers = [];
  }

  /** Pull length, direction and the bulk→tip frame, refreshed once per frame. */
  function updateDerived(gel) {
    var dx = gel.tipX - gel.bulkX;
    var dy = gel.tipY - gel.bulkY;
    var d = Math.hypot(dx, dy);
    gel.pull = d;
    gel.dir = directionOf(dx, dy);
    gel.angle = gel.dir ? Math.atan2(dy, dx) : null;
    gel.hasAxes = d > 1e-6;
    if (gel.hasAxes) {
      gel.ux = dx / d;
      gel.uy = dy / d;
      gel.nx = -gel.uy;
      gel.ny = gel.ux;
    }
  }

  function stepTip(gel, dt) {
    var tx, ty, k, d;
    if (gel.dragging) {
      tx = gel.pointerX;
      ty = gel.pointerY;
      k = TIP_FOLLOW_K;
      d = TIP_FOLLOW_D;
    } else {
      tx = gel.bulkX;
      ty = gel.bulkY;
      k = TIP_SPRING_K;
      d = TIP_SPRING_D;
    }
    gel.tipVX += ((tx - gel.tipX) * k - gel.tipVX * d) * dt;
    gel.tipVY += ((ty - gel.tipY) * k - gel.tipVY * d) * dt;
    gel.tipX += gel.tipVX * dt;
    gel.tipY += gel.tipVY * dt;
  }

  /** The waist point lags and overshoots the bulk→tip midpoint. */
  function stepBridge(gel, dt) {
    var tx = (gel.bulkX + gel.tipX) * 0.5;
    var ty = (gel.bulkY + gel.tipY) * 0.5;
    gel.midVX += ((tx - gel.midX) * SPRING_K - gel.midVX * SPRING_D) * dt;
    gel.midVY += ((ty - gel.midY) * SPRING_K - gel.midVY * SPRING_D) * dt;
    gel.midX += gel.midVX * dt;
    gel.midY += gel.midVY * dt;
  }

  function snapBridge(gel) {
    gel.midX = (gel.bulkX + gel.tipX) * 0.5;
    gel.midY = (gel.bulkY + gel.tipY) * 0.5;
    gel.midVX = 0;
    gel.midVY = 0;
  }

  function tipSettled(gel) {
    var dx = gel.tipX - gel.bulkX;
    var dy = gel.tipY - gel.bulkY;
    return (
      dx * dx + dy * dy < SETTLE_DIST * SETTLE_DIST &&
      gel.tipVX * gel.tipVX + gel.tipVY * gel.tipVY < SETTLE_SPEED * SETTLE_SPEED
    );
  }

  function bridgeSettled(gel) {
    var dx = gel.midX - (gel.bulkX + gel.tipX) * 0.5;
    var dy = gel.midY - (gel.bulkY + gel.tipY) * 0.5;
    return (
      dx * dx + dy * dy < SETTLE_DIST * SETTLE_DIST &&
      gel.midVX * gel.midVX + gel.midVY * gel.midVY < SETTLE_SPEED * SETTLE_SPEED
    );
  }

  function gelMoving(gel) {
    if (gel.dragging) return true;
    if (!tipSettled(gel) || !bridgeSettled(gel)) return true;
    if (gel.jiggleT < IDLE_JIGGLE_DUR) return true;
    return gel.releaseT < RELEASE_WARP_DUR;
  }

  /** Idle wobble is silenced while the gel is held or stretched. */
  function jiggleFade(gel) {
    if (gel.dragging) return 0;
    return Math.max(0, 1 - gel.pull / IDLE_JIGGLE_FADE_AT);
  }

  function advanceTimers(gel, dt, now) {
    gel.jiggleT += dt;
    gel.releaseT += dt;
    if (jiggleFade(gel) < 0.05) {
      // Cancel the current wobble and postpone the next one.
      if (gel.jiggleT < IDLE_JIGGLE_DUR) gel.jiggleT = IDLE_JIGGLE_DUR;
      gel.nextJiggle = Math.max(gel.nextJiggle, now + 0.8);
      return;
    }
    if (now >= gel.nextJiggle && gel.releaseT > RELEASE_WARP_DUR) {
      gel.jiggleT = 0;
      gel.jiggleSeed = Math.random() * 12;
      gel.nextJiggle =
        now + IDLE_JIGGLE_MIN + Math.random() * (IDLE_JIGGLE_MAX - IDLE_JIGGLE_MIN);
    }
  }

  /** Kick off the recoil wobble. Strength comes from pull depth and tip speed. */
  function startReleaseWarp(gel, now) {
    var dx = gel.tipX - gel.bulkX;
    var dy = gel.tipY - gel.bulkY;
    var len = Math.hypot(dx, dy);
    if (len < 1e-6) {
      dx = gel.tipVX;
      dy = gel.tipVY;
      len = Math.hypot(dx, dy);
    }
    if (len < 1e-6) return;
    var fromPull = Math.min(1, gel.pull / RELEASE_WARP_AT);
    var fromSpeed = Math.min(1, Math.hypot(gel.tipVX, gel.tipVY) / RELEASE_SPEED_AT);
    // Biased toward snappy releases so medium pulls still read clearly.
    var strength = Math.min(1, Math.pow(Math.max(fromPull, fromSpeed * 0.75), 0.65));
    if (strength < 0.06) return;
    gel.releaseUX = dx / len;
    gel.releaseUY = dy / len;
    gel.releaseAmp = RELEASE_WARP_AMP * sizeScaleOf(gel) * strength;
    gel.releaseT = 0;
    gel.jiggleT = IDLE_JIGGLE_DUR;
    gel.nextJiggle = now + RELEASE_WARP_DUR + 0.6;
  }

  /**
   * Refresh the per-vertex deformation: lean toward the tip, plus idle jiggle
   * and release recoil. Runs once per gel per frame; `warpPoint` then smears
   * these over the dense outline.
   */
  function updateWarp(gel, geo) {
    var verts = geo.verts;
    var n = verts.length;
    var disps = gel.disps;
    while (disps.length < n) disps.push({ x: 0, y: 0 });
    disps.length = n;

    var tipX = gel.tipX - gel.bulkX;
    var tipY = gel.tipY - gel.bulkY;
    var scale = sizeScaleOf(gel);
    var i;

    // Rank vertices by proximity to the tip, nearest leans furthest.
    var lean = 0;
    var far = 0;
    var span = 1;
    var dists = null;
    if (gel.pull > 1e-6) {
      dists = [];
      var near = Infinity;
      for (i = 0; i < n; i++) {
        var dist = Math.hypot(verts[i].x - tipX, verts[i].y - tipY);
        dists.push(dist);
        if (dist < near) near = dist;
        if (dist > far) far = dist;
      }
      span = Math.max(far - near, 1e-6);
      lean = BULK_WARP_MAX * scale * clamp01(gel.pull / BULK_WARP_AT);
    }

    var fade = jiggleFade(gel);
    var jiggling = fade > 0.01 && gel.jiggleT <= IDLE_JIGGLE_DUR;
    var jiggleAmp = 0;
    if (jiggling) {
      var jt = gel.jiggleT;
      var jEnv = Math.exp(-jt * 3.8) * (1 - jt / IDLE_JIGGLE_DUR);
      jiggleAmp = IDLE_JIGGLE_AMP * scale * fade * jEnv;
    }

    var recoiling = gel.releaseT <= RELEASE_WARP_DUR && gel.releaseAmp >= 0.01;
    var recoilAmp = 0;
    if (recoiling) {
      var rt = gel.releaseT;
      var rEnv = Math.exp(-rt * 1.3) * (1 - rt / RELEASE_WARP_DUR);
      var rBounce = Math.sin(rt * 12) * (1 + 0.55 * Math.sin(rt * 6));
      recoilAmp = gel.releaseAmp * rEnv * rBounce;
    }

    for (i = 0; i < n; i++) {
      var v = verts[i];
      var dx = 0;
      var dy = 0;
      var vLen = Math.hypot(v.x, v.y) || 1;
      var vnx = v.x / vLen;
      var vny = v.y / vLen;

      if (lean > 0) {
        var amt = lean * Math.pow((far - dists[i]) / span, BULK_WARP_POWER);
        var tx = tipX - v.x;
        var ty = tipY - v.y;
        var tLen = Math.hypot(tx, ty) || 1;
        dx += (tx / tLen) * amt;
        dy += (ty / tLen) * amt;
      }

      if (jiggling) {
        // Radial ripple, phase-offset per vertex so the wobble travels.
        var bounce = Math.sin(gel.jiggleT * 26 + i * 1.35 + gel.jiggleSeed);
        dx += vnx * jiggleAmp * bounce;
        dy += vny * jiggleAmp * bounce;
      }

      if (recoiling) {
        // Strongest where the outline faced the pull, with a softer rebound
        // on the opposite side.
        var along = vnx * gel.releaseUX + vny * gel.releaseUY;
        var weight =
          Math.pow(Math.max(0, along), 1.05) +
          Math.pow(Math.max(0, -along), 1.25) * 0.55;
        dx += gel.releaseUX * recoilAmp * weight;
        dy += gel.releaseUY * recoilAmp * weight;
      }

      disps[i].x = dx;
      disps[i].y = dy;
    }
  }

  /**
   * Warp a bulk-local offset and convert it to viewport space, writing into
   * `out`. Inverse-distance weighting keeps the silhouette continuous no matter
   * how many control vertices a shape has.
   */
  function warpPoint(gel, geo, ox, oy, out) {
    var verts = geo.verts;
    var disps = gel.disps;
    var sx = 0;
    var sy = 0;
    var sw = 0;
    for (var i = 0; i < verts.length; i++) {
      var dx = ox - verts[i].x;
      var dy = oy - verts[i].y;
      var w = 1 / (dx * dx + dy * dy + WARP_EPS2);
      sx += disps[i].x * w;
      sy += disps[i].y * w;
      sw += w;
    }
    out.x = gel.bulkX + ox + sx / sw;
    out.y = gel.bulkY + oy + sy / sw;
    return out;
  }

  // ==========================================================================
  // 7. Mask painting — flat colored silhouette; lighting happens in WebGL
  // ==========================================================================

  var pA = { x: 0, y: 0 };
  var pB = { x: 0, y: 0 };
  var pC = { x: 0, y: 0 };
  var sidePos = newSide();
  var sideNeg = newSide();

  function newSide() {
    return { bx: 0, by: 0, tx: 0, ty: 0, cx: 0, cy: 0, ibx: 0, iby: 0, itx: 0, ity: 0 };
  }

  function paintGel(ctx, gel, geo) {
    var outline = geo.outline;
    ctx.fillStyle = gel.color;

    ctx.beginPath();
    for (var i = 0; i < outline.length; i += 2) {
      var p = warpPoint(gel, geo, outline[i], outline[i + 1], pA);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
    ctx.fill();

    // The tip only exists once it has left the bulk.
    if (gel.pull < Math.max(geo.r, geo.tipR) * 0.05) return;
    ctx.beginPath();
    ctx.arc(gel.tipX, gel.tipY, geo.tipR, 0, TAU);
    ctx.fill();
    paintBridge(ctx, gel, geo);
  }

  /**
   * How wide the bridge is at the waist: starts at the bulk span across the
   * pull axis and lerps down to WAIST_MIN over `waistMinAt` px of pull.
   */
  function waistGap(gel, geo) {
    var span;
    if (gel.hasAxes) {
      var db = boundaryDist(geo, gel.nx, gel.ny);
      var a = warpPoint(gel, geo, gel.nx * db, gel.ny * db, pB);
      var ax = a.x;
      var ay = a.y;
      var b = warpPoint(gel, geo, -gel.nx * db, -gel.ny * db, pC);
      span = Math.hypot(ax - b.x, ay - b.y);
    } else {
      span = 2 * geo.hw;
    }
    var start = Math.max(span, 2 * geo.tipR);
    var end = WAIST_MIN * sizeScaleOf(gel);
    var gap = lerp(start, end, clamp01(gel.pull / waistMinAtOf(gel)));
    // Never wider than the two bulk attach points it springs from.
    return Math.min(gap, span);
  }

  /**
   * One flank of the bridge: a quadratic from the bulk attach point through the
   * springy waist to the tip attach point, plus end points tucked inside the
   * bulk and tip so the three fills never show a seam.
   */
  function sideCurve(gel, geo, side, half, out) {
    var nx = gel.nx * side;
    var ny = gel.ny * side;
    var db = boundaryDist(geo, nx, ny);
    var attach = warpPoint(gel, geo, nx * db, ny * db, pB);
    out.bx = attach.x;
    out.by = attach.y;
    out.tx = gel.tipX + nx * geo.tipR;
    out.ty = gel.tipY + ny * geo.tipR;

    // Control point chosen so the curve passes through the waist at t = 0.5.
    var wx = gel.midX + nx * half;
    var wy = gel.midY + ny * half;
    out.cx = 2 * wx - (out.bx + out.tx) * 0.5;
    out.cy = 2 * wy - (out.by + out.ty) * 0.5;

    inset(out, "ibx", "iby", out.bx, out.by, gel.bulkX, gel.bulkY);
    inset(out, "itx", "ity", out.tx, out.ty, gel.tipX, gel.tipY);
    return out;
  }

  function inset(out, keyX, keyY, px, py, towardX, towardY) {
    var dx = towardX - px;
    var dy = towardY - py;
    var d = Math.hypot(dx, dy);
    if (d < 1e-9) {
      out[keyX] = px;
      out[keyY] = py;
      return;
    }
    out[keyX] = px + (dx / d) * SEAM_INSET;
    out[keyY] = py + (dy / d) * SEAM_INSET;
  }

  function paintBridge(ctx, gel, geo) {
    if (!gel.hasAxes) return;
    var half = waistGap(gel, geo) * 0.5;
    var pos = sideCurve(gel, geo, 1, half, sidePos);
    var neg = sideCurve(gel, geo, -1, half, sideNeg);
    ctx.beginPath();
    ctx.moveTo(pos.ibx, pos.iby);
    ctx.lineTo(pos.bx, pos.by);
    ctx.quadraticCurveTo(pos.cx, pos.cy, pos.tx, pos.ty);
    ctx.lineTo(pos.itx, pos.ity);
    ctx.lineTo(neg.itx, neg.ity);
    ctx.lineTo(neg.tx, neg.ty);
    ctx.quadraticCurveTo(neg.cx, neg.cy, neg.bx, neg.by);
    ctx.lineTo(neg.ibx, neg.iby);
    ctx.closePath();
    ctx.fill();
  }

  // ==========================================================================
  // 8. Lit renderer — Canvas2D mask → blurred height field → shaded gel
  // ==========================================================================

  var VS_SRC = [
    "attribute vec2 a_pos;",
    "varying vec2 v_uv;",
    "void main(){",
    "  v_uv = a_pos * 0.5 + 0.5;",
    "  gl_Position = vec4(a_pos, 0.0, 1.0);",
    "}",
  ].join("\n");

  // Mask coverage → red channel, so the blur only ever samples .r
  var COPY_FS_SRC = [
    "precision mediump float;",
    "varying vec2 v_uv;",
    "uniform sampler2D u_src;",
    "void main(){",
    "  float a = texture2D(u_src, v_uv).a;",
    "  gl_FragColor = vec4(a, a, a, 1.0);",
    "}",
  ].join("\n");

  // Separable Gaussian with 1px taps. Wide blurs come from repeating the pass
  // rather than widening the taps, which would mottle the height field.
  var BLUR_FS_SRC = [
    "precision highp float;",
    "varying vec2 v_uv;",
    "uniform sampler2D u_src;",
    "uniform vec2 u_res;",
    "uniform vec2 u_dir;",
    "uniform float u_sigma;",
    "",
    "void main(){",
    "  float sigma = max(u_sigma, 0.35);",
    "  float inv2s2 = 1.0 / (2.0 * sigma * sigma);",
    "  float h = 0.0;",
    "  float w = 0.0;",
    "  for (int i = -32; i <= 32; i++){",
    "    float fi = float(i);",
    "    float ww = exp(-(fi * fi) * inv2s2);",
    "    vec2 uv = clamp(v_uv + u_dir * fi / u_res, 0.0, 1.0);",
    "    h += texture2D(u_src, uv).r * ww;",
    "    w += ww;",
    "  }",
    "  float v = h / w;",
    "  gl_FragColor = vec4(v, v, v, 1.0);",
    "}",
  ].join("\n");

  // The blurred coverage doubles as a height field: its gradient gives the
  // surface normal, which drives wrapped diffuse, specular, rim and a gloss
  // streak. Body color comes straight from the mask.
  var SHADE_FS_SRC = [
    "precision highp float;",
    "varying vec2 v_uv;",
    "uniform sampler2D u_mask;",
    "uniform sampler2D u_height;",
    "uniform vec2 u_res;",
    "uniform float u_alpha;",
    "uniform float u_normal;",
    "uniform float u_specPow;",
    "uniform float u_specAmt;",
    "uniform float u_rim;",
    "uniform float u_gloss;",
    "uniform vec2 u_glossUv;",
    "",
    "float H(vec2 uv){",
    "  return texture2D(u_height, clamp(uv, 0.0, 1.0)).r;",
    "}",
    "",
    "void main(){",
    "  vec4 mask = texture2D(u_mask, v_uv);",
    "  float a = mask.a;",
    "  if (a < 0.01) discard;",
    "  vec3 albedo = max(mask.rgb, vec3(0.04));",
    "  vec3 deep = albedo * 0.22;",
    "",
    "  vec2 px = 1.0 / u_res;",
    "  float h = H(v_uv);",
    "  float hx =",
    "    (H(v_uv + vec2(px.x, 0.0)) - H(v_uv - vec2(px.x, 0.0))) * 0.5",
    "  + (H(v_uv + vec2(px.x, px.y)) + H(v_uv + vec2(px.x, -px.y))",
    "   - H(v_uv + vec2(-px.x, px.y)) - H(v_uv + vec2(-px.x, -px.y))) * 0.25;",
    "  float hy =",
    "    (H(v_uv + vec2(0.0, px.y)) - H(v_uv - vec2(0.0, px.y))) * 0.5",
    "  + (H(v_uv + vec2(px.x, px.y)) + H(v_uv + vec2(-px.x, px.y))",
    "   - H(v_uv + vec2(px.x, -px.y)) - H(v_uv + vec2(-px.x, -px.y))) * 0.25;",
    "  vec3 N = normalize(vec3(-hx * u_normal, hy * u_normal, 0.42));",
    "",
    "  vec3 L = normalize(vec3(-0.55, 0.75, 0.45));",
    "  vec3 Hv = normalize(L + vec3(0.0, 0.0, 1.0));",
    "  float ndh = max(dot(N, Hv), 0.0);",
    "",
    "  float diff = max(dot(N, L), 0.0);",
    "  float wrap = diff * 0.5 + 0.5;",
    "  float specPow = max(u_specPow, 1.0);",
    "  float spec = pow(ndh, specPow);",
    "  float hot = pow(ndh, specPow * 2.4);",
    "  float rim = pow(1.0 - max(N.z, 0.0), 2.0);",
    "",
    "  vec3 base = mix(deep, albedo, 0.22 + 0.5 * wrap + 0.28 * h);",
    "  vec3 light = vec3(0.0);",
    "  light += mix(albedo, vec3(1.0), 0.55) * spec * u_specAmt;",
    "  light += vec3(1.0) * hot * (u_specAmt * 1.25);",
    "  light += mix(albedo, vec3(1.0), 0.35) * rim * u_rim;",
    "",
    "  vec2 fromGloss = (v_uv - u_glossUv) * u_res / max(min(u_res.x, u_res.y), 1.0);",
    "  float streak = exp(-dot(fromGloss * vec2(2.2, 2.8), fromGloss) * 18.0);",
    "  light += vec3(1.0) * streak * u_gloss * (0.15 + 0.55 * h);",
    "",
    "  float bodyA = a * u_alpha;",
    "  gl_FragColor = vec4(base * bodyA + light * a, bodyA);",
    "}",
  ].join("\n");

  var BLUR_SIGMA_PER_PASS = 7; // keeps every pass inside the 32-tap kernel

  /**
   * Owns every GL object. Recreate it wholesale after a context loss; nothing
   * outside this factory holds a GL handle.
   */
  function createLitRenderer(gl) {
    function compile(type, src) {
      var shader = gl.createShader(type);
      gl.shaderSource(shader, src);
      gl.compileShader(shader);
      if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
      warn("shader failed: " + gl.getShaderInfoLog(shader));
      gl.deleteShader(shader);
      return null;
    }

    function link(fsSrc) {
      var vs = compile(gl.VERTEX_SHADER, VS_SRC);
      var fs = compile(gl.FRAGMENT_SHADER, fsSrc);
      if (!vs || !fs) return null;
      var prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      if (gl.getProgramParameter(prog, gl.LINK_STATUS)) return prog;
      warn("program failed: " + gl.getProgramInfoLog(prog));
      return null;
    }

    var copyProg = link(COPY_FS_SRC);
    var blurProg = link(BLUR_FS_SRC);
    var shadeProg = link(SHADE_FS_SRC);
    if (!copyProg || !blurProg || !shadeProg) return null;

    var copyU = {
      pos: gl.getAttribLocation(copyProg, "a_pos"),
      src: gl.getUniformLocation(copyProg, "u_src"),
    };
    var blurU = {
      pos: gl.getAttribLocation(blurProg, "a_pos"),
      src: gl.getUniformLocation(blurProg, "u_src"),
      res: gl.getUniformLocation(blurProg, "u_res"),
      dir: gl.getUniformLocation(blurProg, "u_dir"),
      sigma: gl.getUniformLocation(blurProg, "u_sigma"),
    };
    var shadeU = {
      pos: gl.getAttribLocation(shadeProg, "a_pos"),
      mask: gl.getUniformLocation(shadeProg, "u_mask"),
      height: gl.getUniformLocation(shadeProg, "u_height"),
      res: gl.getUniformLocation(shadeProg, "u_res"),
      alpha: gl.getUniformLocation(shadeProg, "u_alpha"),
      normal: gl.getUniformLocation(shadeProg, "u_normal"),
      specPow: gl.getUniformLocation(shadeProg, "u_specPow"),
      specAmt: gl.getUniformLocation(shadeProg, "u_specAmt"),
      rim: gl.getUniformLocation(shadeProg, "u_rim"),
      gloss: gl.getUniformLocation(shadeProg, "u_gloss"),
      glossUv: gl.getUniformLocation(shadeProg, "u_glossUv"),
    };

    var quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );

    // Half-float height targets keep the gradient smooth; 8-bit stair-steps
    // badly on the flat faces of a rounded rect.
    var halfFloat = gl.getExtension("OES_texture_half_float");
    var halfFloatLinear = gl.getExtension("OES_texture_half_float_linear");
    gl.getExtension("EXT_color_buffer_half_float");
    gl.getExtension("WEBGL_color_buffer_float");
    var heightType =
      halfFloat && halfFloatLinear ? halfFloat.HALF_FLOAT_OES : gl.UNSIGNED_BYTE;

    function makeTex() {
      var tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      return tex;
    }

    var maskTex = makeTex();
    var texA = makeTex();
    var texB = makeTex();
    var fbo = gl.createFramebuffer();
    var w = 1;
    var h = 1;

    function allocHeight(type) {
      gl.bindTexture(gl.TEXTURE_2D, texA);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, type, null);
      gl.bindTexture(gl.TEXTURE_2D, texB);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, type, null);
    }

    function resize(width, height) {
      w = Math.max(1, width | 0);
      h = Math.max(1, height | 0);
      allocHeight(heightType);
      if (heightType === gl.UNSIGNED_BYTE) return;
      // Some drivers advertise half-float textures but cannot render to them.
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texA, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        heightType = gl.UNSIGNED_BYTE;
        allocHeight(heightType);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    function bindQuad(loc) {
      gl.bindBuffer(gl.ARRAY_BUFFER, quad);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    }

    function beginPass(dstTex, prog, posLoc) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, dstTex, 0);
      gl.viewport(0, 0, w, h);
      gl.disable(gl.BLEND);
      gl.useProgram(prog);
      bindQuad(posLoc);
    }

    function blurPass(srcTex, dstTex, dirX, dirY, sigma) {
      beginPass(dstTex, blurProg, blurU.pos);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, srcTex);
      gl.uniform1i(blurU.src, 0);
      gl.uniform2f(blurU.res, w, h);
      gl.uniform2f(blurU.dir, dirX, dirY);
      gl.uniform1f(blurU.sigma, sigma);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    function uploadMask(maskCanvas) {
      gl.bindTexture(gl.TEXTURE_2D, maskTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, maskCanvas);
    }

    function buildHeight(sigma) {
      // Seed from mask coverage, then N separable passes whose sigmas add in
      // quadrature to the requested blur.
      beginPass(texB, copyProg, copyU.pos);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, maskTex);
      gl.uniform1i(copyU.src, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);

      var passes = Math.max(1, Math.ceil(sigma / BLUR_SIGMA_PER_PASS));
      var perPass = sigma / Math.sqrt(passes);
      for (var i = 0; i < passes; i++) {
        blurPass(texB, texA, 1, 0, perPass);
        blurPass(texA, texB, 0, 1, perPass);
      }
    }

    /** @param glossU/glossV — highlight centre in texture space. */
    function render(maskCanvas, lit, glossU, glossV) {
      uploadMask(maskCanvas);
      buildHeight(Math.max(0.35, num(lit.blurPx, 26.5)));

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

      gl.useProgram(shadeProg);
      bindQuad(shadeU.pos);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, maskTex);
      gl.uniform1i(shadeU.mask, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, texB);
      gl.uniform1i(shadeU.height, 1);
      gl.uniform2f(shadeU.res, w, h);
      gl.uniform1f(shadeU.alpha, num(lit.alpha, 0.62));
      gl.uniform1f(shadeU.normal, num(lit.normal, 16));
      gl.uniform1f(shadeU.specPow, num(lit.spec, 41));
      gl.uniform1f(shadeU.specAmt, num(lit.specAmt, 1.65));
      gl.uniform1f(shadeU.rim, num(lit.rim, 1));
      gl.uniform1f(shadeU.gloss, num(lit.gloss, 0.3));
      gl.uniform2f(shadeU.glossUv, glossU, glossV);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.activeTexture(gl.TEXTURE0);
    }

    return { resize: resize, render: render };
  }

  // ==========================================================================
  // 9. Shared layer — one canvas, one loop, every gel
  // ==========================================================================

  var layerSingleton = null;

  function ensureLayer() {
    if (!layerSingleton) layerSingleton = createLayer();
    return layerSingleton;
  }

  function createLayer() {
    var root = document.body || document.documentElement;
    if (!root) return null;

    var canvas = document.createElement("canvas");
    canvas.className = "gel-layer";
    canvas.setAttribute("aria-hidden", "true");
    root.appendChild(canvas);

    var labelLayer = document.createElement("div");
    labelLayer.className = "gel-label-layer";
    labelLayer.setAttribute("aria-hidden", "true");
    root.appendChild(labelLayer);

    var gl = canvas.getContext("webgl", {
      alpha: true,
      antialias: true,
      premultipliedAlpha: false,
    });
    var renderer = gl ? createLitRenderer(gl) : null;
    if (!renderer) {
      warn(gl ? "shader setup failed" : "WebGL unavailable");
      root.removeChild(canvas);
      root.removeChild(labelLayer);
      return null;
    }

    // Canvas2D scratch buffer holding the colored mask for this frame.
    var mask = document.createElement("canvas");
    var maskCtx = mask.getContext("2d");

    var view = { cssW: 1, cssH: 1, w: 1, h: 1, dpr: 1 };
    var gels = [];
    var raf = 0;
    var lastTs = 0;
    var clock = 0;
    var dirty = true;
    var seeds = 0;

    // --- frame loop --------------------------------------------------------

    function markDirty() {
      dirty = true;
    }

    function kick() {
      if (raf || !gels.length) return;
      lastTs = 0;
      raf = requestAnimationFrame(tick);
    }

    function tick(now) {
      if (!gels.length) {
        raf = 0;
        return;
      }
      raf = requestAnimationFrame(tick);

      if (!lastTs) lastTs = now;
      var dt = Math.min(MAX_FRAME_DT, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;
      clock += dt;

      var i;
      for (i = 0; i < gels.length; i++) syncHost(gels[i]);

      // Fixed substeps so the springs feel the same at any refresh rate.
      var remaining = dt;
      while (remaining > 1e-6) {
        var step = Math.min(MAX_STEP, remaining);
        remaining -= step;
        for (i = 0; i < gels.length; i++) {
          stepTip(gels[i], step);
          stepBridge(gels[i], step);
        }
      }

      var moving = false;
      for (i = 0; i < gels.length; i++) {
        updateDerived(gels[i]);
        advanceTimers(gels[i], dt, clock);
        updatePreviewLabel(gels[i]);
        if (gelMoving(gels[i])) moving = true;
      }

      // Nothing in flight and nothing reconfigured: keep the last frame.
      if (moving || dirty) {
        dirty = false;
        draw();
      }
    }

    function draw() {
      if (!renderer) return;
      maskCtx.clearRect(0, 0, view.cssW, view.cssH);
      var i;
      for (i = 0; i < gels.length; i++) {
        var geo = geometryFor(gels[i].shape, sizeScaleOf(gels[i]));
        updateWarp(gels[i], geo);
        paintGel(maskCtx, gels[i], geo);
      }
      updateGloss();
      renderer.render(mask, defaults.lit, gloss.x, gloss.y);
      for (i = 0; i < gels.length; i++) syncLabelFloat(gels[i]);
    }

    /** Highlight tracks the gel being dragged, otherwise the middle one. */
    var gloss = { x: 0.5, y: 0.5 };

    function updateGloss() {
      var pick = null;
      for (var i = 0; i < gels.length; i++) {
        if (gels[i].dragging) {
          pick = gels[i];
          break;
        }
      }
      if (!pick && gels.length) pick = gels[Math.floor(gels.length / 2)];
      if (!pick) {
        gloss.x = 0.5;
        gloss.y = 0.5;
        return;
      }
      var refR = CIRCLE_R * sizeScaleOf(pick);
      var cx = pick.bulkX * 0.55 + pick.tipX * 0.45 - refR * 0.35;
      var cy = pick.bulkY * 0.55 + pick.tipY * 0.45 - refR * 0.4;
      gloss.x = (cx * view.dpr) / view.w;
      gloss.y = 1 - (cy * view.dpr) / view.h; // the mask is uploaded y-flipped
    }

    function resize() {
      view.dpr = Math.min(global.devicePixelRatio || 1, 2);
      view.cssW = Math.max(1, global.innerWidth || 1);
      view.cssH = Math.max(1, global.innerHeight || 1);
      view.w = Math.max(1, Math.floor(view.cssW * view.dpr));
      view.h = Math.max(1, Math.floor(view.cssH * view.dpr));

      canvas.width = view.w;
      canvas.height = view.h;
      canvas.style.width = view.cssW + "px";
      canvas.style.height = view.cssH + "px";
      mask.width = view.w;
      mask.height = view.h;
      // Draw in CSS px; the buffer is device px.
      maskCtx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);

      if (renderer) renderer.resize(view.w, view.h);
      for (var i = 0; i < gels.length; i++) snapHome(gels[i]);
      markDirty();
      kick();
    }

    // --- host tracking -----------------------------------------------------

    function hostRect(gel) {
      if (!gel.host || !gel.host.isConnected) return null;
      var rect = gel.host.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) return null;
      gel.rect = rect;
      return rect;
    }

    /** Park the gel at rest over its host. */
    function snapHome(gel) {
      var rect = hostRect(gel);
      if (!rect) return false;
      gel.bulkX = rect.left + rect.width * 0.5;
      gel.bulkY = rect.top + rect.height * 0.5;
      gel.placed = true;
      if (!gel.dragging) {
        gel.tipX = gel.pointerX = gel.bulkX;
        gel.tipY = gel.pointerY = gel.bulkY;
        gel.tipVX = 0;
        gel.tipVY = 0;
        snapBridge(gel);
      }
      markDirty();
      return true;
    }

    /** Follow scroll and layout: carry the whole gel along with its host. */
    function syncHost(gel) {
      var rect = hostRect(gel);
      if (!rect) return;
      if (!gel.placed) {
        snapHome(gel);
        return;
      }
      var dx = rect.left + rect.width * 0.5 - gel.bulkX;
      var dy = rect.top + rect.height * 0.5 - gel.bulkY;
      if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) return;
      gel.bulkX += dx;
      gel.bulkY += dy;
      if (!gel.dragging) {
        gel.tipX += dx;
        gel.tipY += dy;
        gel.pointerX += dx;
        gel.pointerY += dy;
        gel.midX += dx;
        gel.midY += dy;
      }
      markDirty();
    }

    // --- labels ------------------------------------------------------------

    function hostLabelEl(gel) {
      return gel.host ? gel.host.querySelector(".gel-btn__label") : null;
    }

    function setLabelText(gel, text) {
      if (text == null) return;
      var str = String(text);
      if (gel.labelText === str) return;
      gel.labelText = str;
      var src = gel.labelSrc || hostLabelEl(gel);
      if (src) src.textContent = str;
      if (gel.labelFloat) gel.labelFloat.textContent = str;
      if (gel.host) gel.host.setAttribute("aria-label", str);
      markDirty();
    }

    function updatePreviewLabel(gel) {
      if (!gel.previewLabel) return;
      var text = previewLabelOf(matchTriggers(gel, gel.pull, gel.dir));
      setLabelText(gel, text != null ? text : gel.idleLabel);
    }

    /** Clone the in-host label onto the overlay so it paints above the gel. */
    function applyLabelAbove(gel) {
      clearLabelAbove(gel);
      if (!gel.labelAboveGel || !gel.host) return;
      var src = hostLabelEl(gel);
      if (!src) return;
      src.classList.add("gel-btn__label--ghost");
      gel.labelSrc = src;
      var floater = src.cloneNode(true);
      floater.classList.remove("gel-btn__label--ghost");
      floater.classList.add("gel-btn__label--float");
      labelLayer.appendChild(floater);
      gel.labelFloat = floater;
      syncLabelFloat(gel);
      markDirty();
    }

    function clearLabelAbove(gel) {
      if (gel.labelFloat && gel.labelFloat.parentNode) {
        gel.labelFloat.parentNode.removeChild(gel.labelFloat);
      }
      gel.labelFloat = null;
      if (gel.labelSrc) {
        gel.labelSrc.classList.remove("gel-btn__label--ghost");
        gel.labelSrc = null;
      }
    }

    function syncLabelFloat(gel) {
      var rect = gel.rect;
      if (!gel.labelFloat || !rect) return;
      var x = rect.left + rect.width * 0.5;
      var y = rect.top + rect.height * 0.5;
      gel.labelFloat.style.transform =
        "translate(" + x.toFixed(2) + "px, " + y.toFixed(2) + "px) translate(-50%, -50%)";
    }

    // --- input -------------------------------------------------------------

    function bindInput(gel) {
      var host = gel.host;

      gel.onDown = function (e) {
        if (gel.dragging) return;
        if (e.button != null && e.button !== 0) return;
        if (e.isPrimary === false) return;
        gel.dragging = true;
        gel.pointerId = e.pointerId;
        // The tip appears under the finger, wherever the host was grabbed.
        gel.pointerX = gel.tipX = e.clientX;
        gel.pointerY = gel.tipY = e.clientY;
        gel.tipVX = 0;
        gel.tipVY = 0;
        snapBridge(gel);
        try {
          host.setPointerCapture(e.pointerId);
        } catch (err) {}
        markDirty();
        kick();
        e.preventDefault();
      };

      gel.onMove = function (e) {
        if (!gel.dragging || e.pointerId !== gel.pointerId) return;
        gel.pointerX = e.clientX;
        gel.pointerY = e.clientY;
        markDirty();
        kick();
      };

      gel.onUp = function (e) {
        if (!gel.dragging || (e && e.pointerId !== gel.pointerId)) return;
        updateDerived(gel);
        activate(gel);
        startReleaseWarp(gel, clock);
        endDrag(gel, e);
      };

      host.addEventListener("pointerdown", gel.onDown);
      host.addEventListener("pointermove", gel.onMove);
      host.addEventListener("pointerup", gel.onUp);
      host.addEventListener("pointercancel", gel.onUp);
      host.addEventListener("lostpointercapture", gel.onUp);
    }

    function unbindInput(gel) {
      var host = gel.host;
      if (!host) return;
      if (gel.onDown) host.removeEventListener("pointerdown", gel.onDown);
      if (gel.onMove) host.removeEventListener("pointermove", gel.onMove);
      if (gel.onUp) {
        host.removeEventListener("pointerup", gel.onUp);
        host.removeEventListener("pointercancel", gel.onUp);
        host.removeEventListener("lostpointercapture", gel.onUp);
      }
      gel.onDown = gel.onMove = gel.onUp = null;
    }

    function endDrag(gel, e) {
      if (!gel.dragging) return;
      var id = gel.pointerId;
      gel.dragging = false;
      gel.pointerId = null;
      if (gel.host && id != null && (!e || e.type !== "lostpointercapture")) {
        try {
          gel.host.releasePointerCapture(id);
        } catch (err) {}
      }
      markDirty();
      kick();
    }

    /** Let go of everything if the window loses input focus mid-drag. */
    function cancelDrags() {
      for (var i = 0; i < gels.length; i++) {
        if (gels[i].dragging) endDrag(gels[i], null);
      }
    }

    // --- activation --------------------------------------------------------

    function activate(gel) {
      var matched = matchTriggers(gel, gel.pull, gel.dir);
      if (!matched.length) return false;

      var detail = {
        pull: gel.pull,
        direction: gel.dir,
        angle: gel.angle,
        triggers: matched,
        gel: gel.handle,
      };

      var ranShorthand = false;
      for (var i = 0; i < matched.length; i++) {
        var fn = matched[i].onActivate;
        if (typeof fn !== "function") continue;
        if (fn === gel.onActivate) ranShorthand = true;
        call(fn, detail);
      }
      // The shorthand handler also fires for matches from an explicit list.
      if (typeof gel.onActivate === "function" && !ranShorthand) {
        call(gel.onActivate, detail);
      }
      if (gel.host) {
        gel.host.dispatchEvent(
          new CustomEvent("gelactivate", { bubbles: true, detail: detail })
        );
      }
      return true;
    }

    // --- lifecycle ---------------------------------------------------------

    /**
     * Read a partial option bag onto a gel. Shared by creation and
     * `setOptions()` so both paths accept exactly the same keys.
     */
    function applyOptions(gel, o) {
      var labelsChanged = false;
      var chromeChanged = false;
      var triggersChanged = false;

      if (o.shape !== undefined) {
        var shape = validShape(o.shape, gel.shape);
        if (shape !== gel.shape) {
          gel.shape = shape;
          chromeChanged = true;
        }
      }
      if (o.color !== undefined && o.color) {
        gel.color = String(o.color);
        chromeChanged = true;
      }
      if (o.triggerMode !== undefined) {
        gel.triggerMode = o.triggerMode === "all" ? "all" : "best";
      }
      if (o.previewLabel !== undefined) gel.previewLabel = !!o.previewLabel;
      if (o.waistMinAt !== undefined) {
        gel.waistMinAt = o.waistMinAt == null ? null : positive(o.waistMinAt, null);
      }
      if (o.triggerAt !== undefined) {
        gel.triggerAt = o.triggerAt == null ? null : num(o.triggerAt, gel.triggerAt);
        triggersChanged = true;
      }
      if (o.onActivate !== undefined) {
        gel.onActivate = typeof o.onActivate === "function" ? o.onActivate : null;
        triggersChanged = true;
      }
      if (o.triggers !== undefined) {
        gel.triggerSpec = o.triggers || null;
        triggersChanged = true;
      }
      if (triggersChanged) rebuildTriggers(gel);

      if (o.idleLabel !== undefined) {
        gel.idleLabel = o.idleLabel == null ? null : String(o.idleLabel);
        labelsChanged = true;
      }
      if (o.label !== undefined && o.label != null) {
        var src = hostLabelEl(gel);
        if (src) src.textContent = String(o.label);
        if (gel.labelFloat) gel.labelFloat.textContent = String(o.label);
        gel.labelText = String(o.label);
        if (o.idleLabel === undefined) gel.idleLabel = String(o.label);
        labelsChanged = true;
      }
      if (o.labelAboveGel !== undefined) {
        var above = !!o.labelAboveGel;
        if (above !== gel.labelAboveGel) {
          gel.labelAboveGel = above;
          labelsChanged = true;
        }
      }

      // Shared lighting still lands on defaults; sizeScale is per-gel here.
      if (o.lit) assign(defaults.lit, o.lit);
      var scaleChanged = false;
      if (o.sizeScale !== undefined) {
        var next =
          o.sizeScale == null ? null : positive(o.sizeScale, defaults.sizeScale);
        scaleChanged = next !== gel.sizeScale;
        gel.sizeScale = next;
      }

      if (chromeChanged || scaleChanged) applyHostChrome(gel);
      if (labelsChanged) {
        gel.labelText = null;
        applyLabelAbove(gel);
      }
      if (scaleChanged) snapHome(gel);
      markDirty();
    }

    function create(host, opts, created) {
      var gel = makeGel(host, nextSeed());
      gel.created = created;
      gel.ownedVars = {
        "--gel-w": host.style.getPropertyValue("--gel-w"),
        "--gel-h": host.style.getPropertyValue("--gel-h"),
        "--gel-color": host.style.getPropertyValue("--gel-color"),
      };

      rebuildTriggers(gel);
      applyOptions(gel, opts);
      applyHostChrome(gel);

      // Fall back to whatever text the markup already carried.
      if (gel.idleLabel == null) {
        var src = hostLabelEl(gel);
        if (src) gel.idleLabel = src.textContent;
        else if (defaults.label) gel.idleLabel = defaults.label;
      }

      gels.push(gel);
      bindInput(gel);
      applyLabelAbove(gel);
      snapHome(gel);

      if (typeof ResizeObserver !== "undefined") {
        gel.observer = new ResizeObserver(function () {
          snapHome(gel);
          kick();
        });
        gel.observer.observe(host);
      }
      // Fonts and late layout can move the host right after insertion.
      requestAnimationFrame(function () {
        snapHome(gel);
        kick();
      });
      kick();

      var handle = {
        el: host,
        destroy: function () {
          destroy(gel);
        },
        setOptions: function (partial) {
          if (!partial || !gel.host) return;
          applyOptions(gel, partial);
          kick();
        },
      };
      gel.handle = handle;
      return handle;
    }

    function destroy(gel) {
      var idx = gels.indexOf(gel);
      if (idx >= 0) gels.splice(idx, 1);
      unbindInput(gel);
      clearLabelAbove(gel);
      if (gel.observer) {
        try {
          gel.observer.disconnect();
        } catch (err) {}
        gel.observer = null;
      }
      releaseHostChrome(gel);
      var host = gel.host;
      gel.host = null;
      gel.handle = null;
      if (gel.created && host && host.parentNode) host.parentNode.removeChild(host);
      markDirty();
      kick();
    }

    function nextSeed() {
      seeds += 1;
      return seeds * 2.1;
    }

    /** sizeScale changed: hosts need new size tokens, gels a new home. */
    function applyScale() {
      dropGeometryCache();
      for (var i = 0; i < gels.length; i++) {
        applyHostChrome(gels[i]);
        snapHome(gels[i]);
      }
      markDirty();
      kick();
    }

    // --- wiring ------------------------------------------------------------

    global.addEventListener("resize", resize);
    global.addEventListener("orientationchange", resize);
    global.addEventListener("blur", cancelDrags);
    global.addEventListener(
      "scroll",
      function () {
        markDirty();
        kick();
      },
      true
    );
    canvas.addEventListener("webglcontextlost", function (e) {
      e.preventDefault();
      renderer = null;
    });
    canvas.addEventListener("webglcontextrestored", function () {
      renderer = createLitRenderer(gl);
      if (!renderer) {
        warn("could not rebuild the renderer after context loss");
        return;
      }
      renderer.resize(view.w, view.h);
      markDirty();
      kick();
    });

    resize();

    return {
      canvas: canvas,
      labelLayer: labelLayer,
      gels: gels,
      view: view,
      lit: defaults.lit,
      create: create,
      applyScale: applyScale,
      markDirty: markDirty,
      kick: kick,
    };
  }

  // ==========================================================================
  // 10. Public API
  // ==========================================================================

  /**
   * Without a renderer there is no gel, but the host still needs its size
   * tokens so the page does not reflow around a zero-sized button.
   */
  function inertHandle(el, opts, created) {
    applyHostChrome({
      host: el,
      shape: validShape(opts.shape, defaults.shape),
      color: opts.color || defaults.color,
      sizeScale:
        opts.sizeScale == null ? null : positive(opts.sizeScale, defaults.sizeScale),
      ownedClasses: [],
    });
    return {
      el: el,
      destroy: function () {
        if (created && el.parentNode) el.parentNode.removeChild(el);
      },
      setOptions: function () {},
    };
  }

  /**
   * slimeButton(el, options?) — enhance an element.
   * slimeButton(options)      — create a <button class="gel-btn">.
   */
  function slimeButton(elOrOpts, maybeOpts) {
    var created = false;
    var el;
    var opts;

    if (elOrOpts && elOrOpts.nodeType === 1) {
      el = elOrOpts;
      opts = maybeOpts || {};
    } else {
      opts = elOrOpts || {};
      el = document.createElement("button");
      el.type = "button";
      created = true;
      var label = opts.label != null ? opts.label : defaults.label;
      if (label) {
        var span = document.createElement("span");
        span.className = "gel-btn__label";
        span.textContent = label;
        el.appendChild(span);
      }
    }

    var layer = ensureLayer();
    if (!layer) return inertHandle(el, opts, created);
    return layer.create(el, opts, created);
  }

  /** Merge into shared defaults, then push the parts the layer caches. */
  slimeButton.configure = function (cfg) {
    if (!cfg) return;
    if (cfg.shape !== undefined) defaults.shape = validShape(cfg.shape, defaults.shape);
    if (cfg.color) defaults.color = String(cfg.color);
    if (cfg.label !== undefined) defaults.label = cfg.label == null ? "" : String(cfg.label);
    if (cfg.triggerAt !== undefined) defaults.triggerAt = num(cfg.triggerAt, defaults.triggerAt);
    if (cfg.onActivate !== undefined) {
      defaults.onActivate = typeof cfg.onActivate === "function" ? cfg.onActivate : null;
    }
    if (cfg.triggers !== undefined) defaults.triggers = cfg.triggers || null;
    if (cfg.triggerMode !== undefined) {
      defaults.triggerMode = cfg.triggerMode === "all" ? "all" : "best";
    }
    if (cfg.previewLabel !== undefined) defaults.previewLabel = !!cfg.previewLabel;
    if (cfg.idleLabel !== undefined) {
      defaults.idleLabel = cfg.idleLabel == null ? null : String(cfg.idleLabel);
    }
    if (cfg.labelAboveGel !== undefined) defaults.labelAboveGel = !!cfg.labelAboveGel;
    if (cfg.waistMinAt !== undefined) {
      defaults.waistMinAt = positive(cfg.waistMinAt, defaults.waistMinAt);
    }
    if (cfg.lit) assign(defaults.lit, cfg.lit);

    var scaleChanged = false;
    if (cfg.sizeScale !== undefined) {
      var next = positive(cfg.sizeScale, defaults.sizeScale);
      scaleChanged = next !== defaults.sizeScale;
      defaults.sizeScale = next;
      if (scaleChanged) dropGeometryCache();
    }

    if (!layerSingleton) return;
    if (scaleChanged) layerSingleton.applyScale();
    else {
      layerSingleton.markDirty();
      layerSingleton.kick();
    }
  };

  slimeButton.defaults = defaults;
  slimeButton.directions = DIR_ORDER.slice();

  /** Internal, unstable. Demos and tuning only. */
  slimeButton.getLayer = function () {
    return ensureLayer();
  };

  global.slimeButton = slimeButton;
})(typeof window !== "undefined" ? window : this);

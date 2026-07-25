/**
 * Slime UI
 * - Near cursor: bulk warps / slides away (repulsion)
 * - Drag: continuous metaball strand from bulk → tip; farther drag pulls more mass out
 */

(function () {
  var REPULSE_RADIUS = 140;
  var REPULSE_STRENGTH = 18;
  var SQUASH = 0.12;
  var SPRING = 0.18;
  var DAMP = 0.78;

  var pointer = {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    lx: 0,
    ly: 0,
    lt: 0,
    ready: false,
  };

  window.addEventListener(
    "pointermove",
    function (e) {
      var now = performance.now();
      if (!pointer.ready) {
        pointer.lx = e.clientX;
        pointer.ly = e.clientY;
        pointer.lt = now;
        pointer.ready = true;
      }
      var dt = Math.max(8, now - pointer.lt);
      pointer.vx = pointer.vx * 0.6 + ((e.clientX - pointer.lx) / dt) * 16 * 0.4;
      pointer.vy = pointer.vy * 0.6 + ((e.clientY - pointer.ly) / dt) * 16 * 0.4;
      pointer.lx = e.clientX;
      pointer.ly = e.clientY;
      pointer.lt = now;
      pointer.x = e.clientX;
      pointer.y = e.clientY;
    },
    { passive: true }
  );

  function clamp(n, a, b) {
    return Math.max(a, Math.min(b, n));
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function spring(current, target, velocity) {
    return (velocity + (target - current) * SPRING) * DAMP;
  }

  function Slime(el) {
    this.el = el;
    this.bulk = el.querySelector(".slime-bulk");
    this.tendril = el.querySelector(".slime-tendril");
    this.goo = el.querySelector(".slime-goo");
    if (!this.bulk || !this.tendril || !this.goo) return;

    // Concave bridge path (skinny waist, thick toward each blob)
    this.bridge = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    this.bridge.classList.add("slime-bridge");
    this.bridge.setAttribute("aria-hidden", "true");
    this.bridgePath = document.createElementNS("http://www.w3.org/2000/svg", "path");
    this.bridge.appendChild(this.bridgePath);
    this.goo.insertBefore(this.bridge, this.tendril);

    // Specular caps on bulk + tip (top-left light). Bridge skipped — a fill
    // gradient across the waist reads as a hard line.
    var shineId = "shine-" + Math.floor(Math.random() * 1e9);
    this.shine = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    this.shine.classList.add("slime-shine");
    this.shine.setAttribute("aria-hidden", "true");
    var shineDefs = document.createElementNS("http://www.w3.org/2000/svg", "defs");

    this.shineGrad = document.createElementNS("http://www.w3.org/2000/svg", "linearGradient");
    this.shineGrad.setAttribute("id", shineId + "-grad");
    this.shineGrad.setAttribute("gradientUnits", "objectBoundingBox");
    this.shineGrad.setAttribute("x1", "0.2");
    this.shineGrad.setAttribute("y1", "0");
    this.shineGrad.setAttribute("x2", "0.55");
    this.shineGrad.setAttribute("y2", "1");
    [
      ["0", "1"],
      ["0.35", "0.35"],
      ["0.7", "0"],
    ].forEach(function (s) {
      var stop = document.createElementNS("http://www.w3.org/2000/svg", "stop");
      stop.setAttribute("offset", s[0]);
      stop.setAttribute("stop-color", "#ffffff");
      stop.setAttribute("stop-opacity", s[1]);
      this.shineGrad.appendChild(stop);
    }, this);
    shineDefs.appendChild(this.shineGrad);
    this.shine.appendChild(shineDefs);

    var gradUrl = "url(#" + shineId + "-grad)";
    // Elliptical speculars — same language as static .slime-bulk::before
    this.shineBulk = document.createElementNS("http://www.w3.org/2000/svg", "ellipse");
    this.shineBulk.setAttribute("fill", gradUrl);
    this.shineTip = document.createElementNS("http://www.w3.org/2000/svg", "ellipse");
    this.shineTip.setAttribute("fill", gradUrl);
    this.shine.appendChild(this.shineBulk);
    this.shine.appendChild(this.shineTip);
    this.goo.parentNode.insertBefore(this.shine, this.goo.nextSibling);

    this.tx = 0;
    this.ty = 0;
    this.sx = 1;
    this.sy = 1;
    this.vtx = 0;
    this.vty = 0;
    this.vsx = 0;
    this.vsy = 0;
    this.target = { tx: 0, ty: 0, sx: 1, sy: 1 };

    this.dragging = false;
    this.snapping = false;
    this.pointerId = null;
    this.grabX = 0;
    this.grabY = 0;
    this.curX = 0;
    this.curY = 0;
    this.tipVx = 0;
    this.tipVy = 0;
    this.tipLt = 0;
    this.snapTipVx = 0;
    this.snapTipVy = 0;
    this.midX = 0;
    this.midY = 0;
    this.midVx = 0;
    this.midVy = 0;
    this.midReady = false;
    this.raf = 0;

    this.onDown = this.onDown.bind(this);
    this.onMove = this.onMove.bind(this);
    this.onUp = this.onUp.bind(this);
    this.tick = this.tick.bind(this);

    el.addEventListener("pointerdown", this.onDown);
    this.start();
  }

  Slime.prototype.isFieldHit = function (target) {
    if (!target || target === this.el) return false;
    var tag = target.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
  };

  Slime.prototype.onDown = function (e) {
    if (this.isFieldHit(e.target)) return;
    if (this.el.matches(":focus-within") && this.el.matches(".slime-field")) return;

    this.pointerId = e.pointerId;
    this.grabX = e.clientX;
    this.grabY = e.clientY;
    this.curX = e.clientX;
    this.curY = e.clientY;
    this.tipVx = 0;
    this.tipVy = 0;
    this.tipLt = performance.now();
    this.snapTipVx = 0;
    this.snapTipVy = 0;
    this.snapping = false;
    this.midReady = false;
    this.midVx = 0;
    this.midVy = 0;
    this.dragging = false;

    if (this.el.setPointerCapture) this.el.setPointerCapture(e.pointerId);
    window.addEventListener("pointermove", this.onMove);
    window.addEventListener("pointerup", this.onUp);
    window.addEventListener("pointercancel", this.onUp);
    this.start();
  };

  Slime.prototype.onMove = function (e) {
    if (e.pointerId !== this.pointerId) return;
    var now = performance.now();
    var dt = Math.max(8, now - (this.tipLt || now));
    var dx = e.clientX - this.curX;
    var dy = e.clientY - this.curY;
    this.tipVx = this.tipVx * 0.55 + (dx / dt) * 16 * 0.45;
    this.tipVy = this.tipVy * 0.55 + (dy / dt) * 16 * 0.45;
    this.tipLt = now;
    this.curX = e.clientX;
    this.curY = e.clientY;
    var dist = Math.hypot(this.curX - this.grabX, this.curY - this.grabY);
    if (!this.dragging && dist > 5) {
      this.dragging = true;
      this.el.classList.add("is-stretching");
      e.preventDefault();
    }
    this.start();
  };

  Slime.prototype.onUp = function (e) {
    if (e.pointerId !== this.pointerId) return;
    this.pointerId = null;
    var wasStretching = this.dragging;
    this.dragging = false;
    try {
      if (this.el.releasePointerCapture) this.el.releasePointerCapture(e.pointerId);
    } catch (err) {}
    window.removeEventListener("pointermove", this.onMove);
    window.removeEventListener("pointerup", this.onUp);
    window.removeEventListener("pointercancel", this.onUp);

    if (wasStretching) {
      // Keep goo on; tip springs home with a bit of inherited velocity
      this.snapping = true;
      this.snapTipVx = this.tipVx * 0.65;
      this.snapTipVy = this.tipVy * 0.65;
    } else {
      this.el.classList.remove("is-stretching");
      this.resetStretch();
    }
    this.start();
  };

  function bridgeSkinnyRate() {
    var input = document.getElementById("bridge-skinny");
    if (!input) return 0.75;
    var n = parseFloat(input.value);
    if (!isFinite(n)) return 0.75;
    return clamp(n, 0, 1);
  }

  function bridgeWiggleRate() {
    var input =
      document.getElementById("bridge-wiggle") ||
      document.getElementById("bridge-wiggle-num");
    if (!input) return 0.1;
    var n = parseFloat(input.value);
    if (!isFinite(n)) return 0.1;
    return clamp(n, 0, 1);
  }

  function syncBridgeWiggleControls() {
    var range = document.getElementById("bridge-wiggle");
    var num = document.getElementById("bridge-wiggle-num");
    if (!range || !num) return;
    function sync(from, to) {
      var n = clamp(parseFloat(from.value) || 0, 0, 1);
      from.value = String(n);
      to.value = String(n);
    }
    range.addEventListener("input", function () {
      sync(range, num);
    });
    num.addEventListener("input", function () {
      sync(num, range);
    });
    num.addEventListener("change", function () {
      sync(num, range);
    });
  }

  function applyGooOpacity(n) {
    document.documentElement.style.setProperty("--goo-opacity", String(n));
  }

  function syncGooOpacityControls() {
    var range = document.getElementById("goo-opacity");
    var num = document.getElementById("goo-opacity-num");
    if (!range || !num) return;
    function sync(from, to) {
      var n = clamp(parseFloat(from.value) || 0, 0, 1);
      // round to 2 decimals for the number field
      n = Math.round(n * 100) / 100;
      from.value = String(n);
      to.value = String(n);
      applyGooOpacity(n);
    }
    applyGooOpacity(clamp(parseFloat(range.value) || 0.5, 0, 1));
    range.addEventListener("input", function () {
      sync(range, num);
    });
    num.addEventListener("input", function () {
      sync(num, range);
    });
    num.addEventListener("change", function () {
      sync(num, range);
    });
  }

  /**
   * Concave metaball neck. Optional mid point (springy lag) bends the
   * centerline; half-width is pinched toward the middle.
   * skinny 0 = fat mid; 1 = ~3px mid (half-width 1.5).
   * curve (0–1): how pronounced the mid bow is along the strand.
   */
  function concaveBridge(x1, y1, r1, x2, y2, r2, skinny, mid, curve) {
    skinny = skinny == null ? 0.75 : clamp(skinny, 0, 1);
    curve = curve == null ? 0 : clamp(curve, 0, 1);

    var dx = x2 - x1;
    var dy = y2 - y1;
    var dist = Math.hypot(dx, dy) || 1;
    var ux = dx / dist;
    var uy = dy / dist;
    var vx = -uy;
    var vy = ux;

    var w1 = r1 * 0.95;
    var w2 = r2 * 0.95;
    var baseHalf = Math.min(w1, w2);

    // Distance → pinch: ramps up quickly so the waist thins early in the drag
    var gap = Math.max(0, dist - r1 * 0.12 - r2 * 0.12);
    var pinch = clamp(gap / (baseHalf * 0.75 + 10), 0, 1);
    pinch = Math.pow(pinch, 0.38);

    // Skinniest full width ≈ 3px
    var minHalf = 1.5;
    // skinny 0 → mid stays nearly as thick as the ends; 1 → 3px
    var fatHalf = baseHalf * 0.92;
    var targetMid = lerp(fatHalf, minHalf, skinny);
    // Distance applied once so modest stretch already reaches targetMid
    var midHalf = lerp(fatHalf, targetMid, pinch);

    var idealX = (x1 + x2) / 2;
    var idealY = (y1 + y2) / 2;
    var mx = mid && isFinite(mid.x) ? mid.x : idealX;
    var my = mid && isFinite(mid.y) ? mid.y : idealY;
    var offX = mx - idealX;
    var offY = my - idealY;

    // Higher curve → broader bow (less peaked at dead center)
    var envPow = lerp(2.1, 1.05, curve);

    var steps = Math.max(10, Math.min(28, Math.round(dist / 14)));
    var left = [];
    var right = [];

    for (var i = 0; i <= steps; i++) {
      var t = i / steps;
      var env = Math.pow(Math.sin(Math.PI * t), envPow);

      var cx = x1 + dx * t + offX * env;
      var cy = y1 + dy * t + offY * env;

      var endW = lerp(w1, w2, t);
      // Spatial waist only — pinch already baked into midHalf
      var waist = Math.pow(Math.sin(Math.PI * t), 0.85);
      var hw = lerp(endW, midHalf, waist);

      left.push({ x: cx + vx * hw, y: cy + vy * hw });
      right.push({ x: cx - vx * hw, y: cy - vy * hw });
    }

    var d = "M " + left[0].x.toFixed(2) + " " + left[0].y.toFixed(2);
    for (var a = 1; a < left.length; a++) {
      d += " L " + left[a].x.toFixed(2) + " " + left[a].y.toFixed(2);
    }
    for (var b = right.length - 1; b >= 0; b--) {
      d += " L " + right[b].x.toFixed(2) + " " + right[b].y.toFixed(2);
    }
    return d + " Z";
  }

  function originDiminishRate() {
    var input = document.getElementById("origin-diminish");
    if (!input) return 0.25;
    var n = parseFloat(input.value);
    if (!isFinite(n)) return 0.25;
    return clamp(n, 0, 1);
  }

  /**
   * Stretch geometry:
   * - tip blob at cursor (constant mass for the whole drag)
   * - concave bridge (skinny middle, thick toward each endpoint)
   * - origin shrinks gently with pull; rate from #origin-diminish (0–1)
   */
  Slime.prototype.updateStretch = function () {
    var rect = this.el.getBoundingClientRect();
    var w = rect.width;
    var h = rect.height;
    var cx = w / 2;
    var cy = h / 2;
    var lx = this.curX - rect.left;
    var ly = this.curY - rect.top;
    var dx = lx - cx;
    var dy = ly - cy;
    var dist = Math.hypot(dx, dy);

    var size = Math.max(w, h);
    var pull = clamp(dist / (size * 2.4), 0, 1);
    pull = Math.pow(pull, 0.85);

    // Tip stays fixed; origin loses at most `diminish` of its scale at full pull
    var diminish = originDiminishRate();
    var bulkScale = 1 - pull * diminish;
    var tipScale = 0.72;

    var baseR = Math.min(w, h) * 0.5;
    var bulkR = baseR * bulkScale;
    var tipR = Math.max(baseR * tipScale, 16);

    // Tip circle
    var tipPx = tipR * 2;
    this.tendril.style.width = tipPx.toFixed(1) + "px";
    this.tendril.style.height = tipPx.toFixed(1) + "px";
    this.tendril.style.borderRadius = "50%";
    this.tendril.style.left = lx + "px";
    this.tendril.style.top = ly + "px";
    this.tendril.style.transform = "translate(-50%, -50%)";
    this.tendril.style.opacity = "1";

    // Pull bridge endpoints slightly inside each ball so goo merges cleanly
    var ux = dist > 0.001 ? dx / dist : 1;
    var uy = dist > 0.001 ? dy / dist : 0;
    var x1 = cx + ux * bulkR * 0.15;
    var y1 = cy + uy * bulkR * 0.15;
    var x2 = lx - ux * tipR * 0.15;
    var y2 = ly - uy * tipR * 0.15;

    // Single mid mass: intended rest = geometric center; lags tip then
    // overshoots / settles. Farther drag → softer spring + bigger allowed bow.
    var idealX = (x1 + x2) / 2;
    var idealY = (y1 + y2) / 2;
    var wig = bridgeWiggleRate();
    var curve = Math.pow(pull, 0.7);

    if (!this.midReady) {
      this.midX = idealX;
      this.midY = idealY;
      this.midVx = 0;
      this.midVy = 0;
      this.midReady = true;
    }

    if (wig < 0.001) {
      this.midX = idealX;
      this.midY = idealY;
      this.midVx = 0;
      this.midVy = 0;
    } else {
      // Soften with distance so lag (and thus curve) grows as you pull
      var stiffness =
        lerp(0.035, 0.16, wig) * lerp(1, 0.38, curve);
      var damping = lerp(0.94, 0.84, wig) * lerp(1, 0.97, curve * 0.15);
      damping = clamp(damping, 0.78, 0.96);
      this.midVx = (this.midVx + (idealX - this.midX) * stiffness) * damping;
      this.midVy = (this.midVy + (idealY - this.midY) * stiffness) * damping;
      this.midX += this.midVx;
      this.midY += this.midVy;

      // Farther stretch → larger allowed mid wander
      var maxOff =
        dist * lerp(0.1, 0.48, curve) +
        Math.min(bulkR, tipR) * lerp(0.4, 1.8, curve);
      var ox = this.midX - idealX;
      var oy = this.midY - idealY;
      var oLen = Math.hypot(ox, oy);
      if (oLen > maxOff) {
        var s = maxOff / oLen;
        this.midX = idealX + ox * s;
        this.midY = idealY + oy * s;
        this.midVx *= 0.5;
        this.midVy *= 0.5;
      }
    }

    this.tipVx *= 0.9;
    this.tipVy *= 0.9;

    // Exaggerate mid offset for rendering as pull grows
    var bow = lerp(1, 2.6, curve);
    var renderMid = {
      x: idealX + (this.midX - idealX) * bow,
      y: idealY + (this.midY - idealY) * bow,
    };

    var midPad = Math.hypot(renderMid.x - idealX, renderMid.y - idealY);
    var pad = Math.max(dist + tipR + 40 + midPad, size);
    var viewBox = -pad + " " + -pad + " " + (w + pad * 2) + " " + (h + pad * 2);
    var layerW = w + pad * 2;
    var layerH = h + pad * 2;

    this.bridge.setAttribute("viewBox", viewBox);
    this.bridge.style.left = -pad + "px";
    this.bridge.style.top = -pad + "px";
    this.bridge.style.width = layerW + "px";
    this.bridge.style.height = layerH + "px";

    var bridgeD = concaveBridge(
      x1,
      y1,
      bulkR,
      x2,
      y2,
      tipR,
      bridgeSkinnyRate(),
      renderMid,
      curve
    );
    this.bridgePath.setAttribute("d", bridgeD);
    this.bridge.style.opacity = "1";

    // Specular caps: sit on the top-left of bulk + tip (light direction)
    this.shine.setAttribute("viewBox", viewBox);
    this.shine.style.left = -pad + "px";
    this.shine.style.top = -pad + "px";
    this.shine.style.width = layerW + "px";
    this.shine.style.height = layerH + "px";

    // Offset toward top-left; sized like the static gel highlight band
    var bulkHx = cx - bulkR * 0.18;
    var bulkHy = cy - bulkR * 0.42;
    this.shineBulk.setAttribute("cx", bulkHx.toFixed(2));
    this.shineBulk.setAttribute("cy", bulkHy.toFixed(2));
    this.shineBulk.setAttribute("rx", (bulkR * 0.52).toFixed(2));
    this.shineBulk.setAttribute("ry", (bulkR * 0.28).toFixed(2));

    var tipHx = lx - tipR * 0.18;
    var tipHy = ly - tipR * 0.42;
    this.shineTip.setAttribute("cx", tipHx.toFixed(2));
    this.shineTip.setAttribute("cy", tipHy.toFixed(2));
    this.shineTip.setAttribute("rx", (tipR * 0.52).toFixed(2));
    this.shineTip.setAttribute("ry", (tipR * 0.28).toFixed(2));

    this.target.tx = 0;
    this.target.ty = 0;
    this.target.sx = bulkScale;
    this.target.sy = bulkScale;
    this.bulk.style.transformOrigin = "50% 50%";
  };

  Slime.prototype.resetStretch = function () {
    this.tendril.style.left = "50%";
    this.tendril.style.top = "50%";
    this.tendril.style.width = "";
    this.tendril.style.height = "";
    this.tendril.style.borderRadius = "";
    this.tendril.style.transform = "translate(-50%, -50%) scale(0.35)";
    this.tendril.style.opacity = "0";

    this.bridgePath.removeAttribute("d");
    this.bridge.style.opacity = "0";

    this.shineBulk.removeAttribute("rx");
    this.shineBulk.removeAttribute("ry");
    this.shineTip.removeAttribute("rx");
    this.shineTip.removeAttribute("ry");
    this.shine.style.left = "";
    this.shine.style.top = "";
    this.shine.style.width = "";
    this.shine.style.height = "";
    this.shine.removeAttribute("viewBox");

    this.tipVx = 0;
    this.tipVy = 0;
    this.snapTipVx = 0;
    this.snapTipVy = 0;
    this.snapping = false;
    this.midReady = false;
    this.midVx = 0;
    this.midVy = 0;

    this.target.tx = 0;
    this.target.ty = 0;
    this.target.sx = 1;
    this.target.sy = 1;
  };

  /** Spring tip back to bulk center; bridge/mid keep simulating until settled. */
  Slime.prototype.updateSnapBack = function () {
    var rect = this.el.getBoundingClientRect();
    var homeX = rect.left + rect.width / 2;
    var homeY = rect.top + rect.height / 2;

    // Underdamped so it overshoots slightly then settles
    var k = 0.16;
    var damp = 0.84;
    this.snapTipVx = (this.snapTipVx + (homeX - this.curX) * k) * damp;
    this.snapTipVy = (this.snapTipVy + (homeY - this.curY) * k) * damp;
    this.curX += this.snapTipVx;
    this.curY += this.snapTipVy;

    // Feed tip velocity so the mid mass keeps lagging/wiggling on the way home
    this.tipVx = this.snapTipVx;
    this.tipVy = this.snapTipVy;

    this.updateStretch();

    var dist = Math.hypot(this.curX - homeX, this.curY - homeY);
    var speed = Math.hypot(this.snapTipVx, this.snapTipVy);
    if (dist < 5 && speed < 1.2) {
      this.el.classList.remove("is-stretching");
      this.resetStretch();
    }
  };

  Slime.prototype.computeRepulsion = function () {
    if (this.dragging || this.snapping || this.el.matches(":focus-within")) {
      if (!this.dragging && !this.snapping) {
        this.target.tx = 0;
        this.target.ty = 0;
        this.target.sx = 1;
        this.target.sy = 1;
      }
      return;
    }

    var rect = this.el.getBoundingClientRect();
    var cx = rect.left + rect.width / 2;
    var cy = rect.top + rect.height / 2;
    var dx = cx - pointer.x;
    var dy = cy - pointer.y;
    var dist = Math.hypot(dx, dy);
    var influence = 1 - clamp(dist / REPULSE_RADIUS, 0, 1);

    if (influence <= 0.001) {
      this.target.tx = 0;
      this.target.ty = 0;
      this.target.sx = 1;
      this.target.sy = 1;
      return;
    }

    influence = influence * influence;
    var nx = dist > 0.001 ? dx / dist : 0;
    var ny = dist > 0.001 ? dy / dist : 0;

    this.target.tx = nx * REPULSE_STRENGTH * influence;
    this.target.ty = ny * REPULSE_STRENGTH * influence;

    var near = SQUASH * influence;
    this.target.sx = 1 - Math.abs(nx) * near + Math.abs(ny) * near * 0.5;
    this.target.sy = 1 - Math.abs(ny) * near + Math.abs(nx) * near * 0.5;

    var ox = clamp(50 - nx * 35, 10, 90);
    var oy = clamp(50 - ny * 35, 10, 90);
    this.bulk.style.transformOrigin = ox.toFixed(1) + "% " + oy.toFixed(1) + "%";
  };

  Slime.prototype.start = function () {
    if (this.raf) return;
    this.raf = requestAnimationFrame(this.tick);
  };

  Slime.prototype.tick = function () {
    this.raf = 0;
    this.computeRepulsion();
    if (this.dragging) this.updateStretch();
    else if (this.snapping) this.updateSnapBack();

    this.vtx = spring(this.tx, this.target.tx, this.vtx);
    this.vty = spring(this.ty, this.target.ty, this.vty);
    this.vsx = spring(this.sx, this.target.sx, this.vsx);
    this.vsy = spring(this.sy, this.target.sy, this.vsy);

    this.tx += this.vtx;
    this.ty += this.vty;
    this.sx += this.vsx;
    this.sy += this.vsy;

    this.bulk.style.transform =
      "translate(" +
      this.tx.toFixed(2) +
      "px, " +
      this.ty.toFixed(2) +
      "px) scale(" +
      this.sx.toFixed(4) +
      ", " +
      this.sy.toFixed(4) +
      ")";

    var rect = this.el.getBoundingClientRect();
    var cx = rect.left + rect.width / 2;
    var cy = rect.top + rect.height / 2;
    var nearCursor =
      Math.hypot(pointer.x - cx, pointer.y - cy) < REPULSE_RADIUS + 40;

    var busy =
      this.dragging ||
      this.snapping ||
      nearCursor ||
      Math.abs(this.vtx) +
        Math.abs(this.vty) +
        Math.abs(this.vsx) +
        Math.abs(this.vsy) >
        0.002 ||
      Math.abs(this.tx) +
        Math.abs(this.ty) +
        Math.abs(this.sx - 1) +
        Math.abs(this.sy - 1) >
        0.02;

    if (busy) {
      this.raf = requestAnimationFrame(this.tick);
    } else {
      this.bulk.style.transform = "";
      this.bulk.style.transformOrigin = "";
      this.tx = this.ty = 0;
      this.sx = this.sy = 1;
      this.vtx = this.vty = this.vsx = this.vsy = 0;
    }
  };

  var slimes = [];
  document.querySelectorAll("[data-slime]").forEach(function (el) {
    var s = new Slime(el);
    if (s.bulk) slimes.push(s);
  });
  syncBridgeWiggleControls();
  syncGooOpacityControls();

  function pulse() {
    for (var i = 0; i < slimes.length; i++) slimes[i].start();
    requestAnimationFrame(pulse);
  }
  requestAnimationFrame(pulse);
})();

/**
 * =============================================================================
 * Gel-button use-case demos
 * =============================================================================
 *
 * Layout: left “window” (~2/3) holds copy, the pattern gel, and readouts.
 * Right sticky rail (~1/3) is section navigation only:
 *   pull UP   → next section (scroll down the page)
 *   pull DOWN → previous section
 *   pull RIGHT → Hello Kitty
 *
 * Patterns (window gels):
 *   1. Navigation  — direction + stretch bands
 *   2. Toggle      — threshold flip
 *   3. Float       — pull → continuous value
 *   4. Radial menu — 8-way pie menu
 *
 * Docs: gel-button.md · Fan page: hellokitty.html · Lab: lab.html
 */
(function () {
  if (typeof slimeButton !== "function") {
    console.error("[demos] gel-button.js did not load");
    return;
  }

  slimeButton.configure({
    sizeScale: 1.15,
    waistMinAt: 380,
    lit: {
      alpha: 0.78,
      blurPx: 22,
      normal: 14,
      spec: 44,
      specAmt: 1.5,
      rim: 0.85,
      gloss: 0.35,
    },
  });

  var LEFT = ["left"];
  var RIGHT = ["right"];
  var UP = ["up", "up-left", "up-right"];
  var DOWN = ["down", "down-left", "down-right"];
  var ANY = ["any"];

  var SECTIONS = ["top", "nav-demo", "toggle-demo", "float-demo", "radial-demo"];

  function swipeToKitty() {
    if (window.jelloSwipe) window.jelloSwipe.toKitty();
    else window.location.href = "hellokitty.html";
  }

  function goToSection(index) {
    if (index < 0 || index >= SECTIONS.length) return;
    var el = document.getElementById(SECTIONS[index]);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function setText(id, text) {
    var el = document.getElementById(id);
    if (el) el.textContent = text;
  }

  function setHTML(id, html) {
    var el = document.getElementById(id);
    if (el) el.innerHTML = html;
  }

  function fmtPull(n) {
    return Math.round(n) + " px";
  }

  function fmtDir(d) {
    return d || "—";
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function bindLivePull(host, onLive, onEnd) {
    var active = false;
    host.addEventListener("pointerdown", function (e) {
      if (e.button != null && e.button !== 0) return;
      active = true;
      try {
        host.setPointerCapture(e.pointerId);
      } catch (err) {}
    });
    host.addEventListener("pointermove", function (e) {
      if (!active) return;
      var rect = host.getBoundingClientRect();
      var cx = rect.left + rect.width * 0.5;
      var cy = rect.top + rect.height * 0.5;
      var dx = e.clientX - cx;
      var dy = e.clientY - cy;
      var pull = Math.hypot(dx, dy);
      var dir = null;
      if (pull > 2) {
        var sector = Math.round(Math.atan2(dy, dx) / (Math.PI / 4));
        if (sector < 0) sector += 8;
        if (sector > 7) sector = 0;
        dir = slimeButton.directions[sector];
      }
      onLive({ pull: pull, direction: dir, x: e.clientX, y: e.clientY, dx: dx, dy: dy });
    });
    function end(e) {
      if (!active) return;
      active = false;
      if (onEnd) onEnd(e);
    }
    host.addEventListener("pointerup", end);
    host.addEventListener("pointercancel", end);
  }

  // =========================================================================
  // Rail navigation — outside the window, pull UP to move down the page
  // =========================================================================

  var RAIL_AT = 160;
  var railHosts = document.querySelectorAll(".rail-nav");
  for (var r = 0; r < railHosts.length; r++) {
    (function (host) {
      var idx = parseInt(host.getAttribute("data-section"), 10);
      if (!isFinite(idx)) idx = 0;
      var nextIdx = idx + 1 < SECTIONS.length ? idx + 1 : 0;
      var prevIdx = idx - 1 >= 0 ? idx - 1 : SECTIONS.length - 1;
      var isLast = idx === SECTIONS.length - 1;

      slimeButton(host, {
        shape: "circle",
        color: "#4dffc1",
        labelAboveGel: true,
        previewLabel: true,
        idleLabel: isLast ? "Top" : "Next",
        triggerMode: "best",
        triggers: [
          {
            id: "next",
            min: RAIL_AT,
            directions: UP,
            label: isLast ? "Top" : "Next",
            onActivate: function () {
              goToSection(nextIdx);
            },
          },
          {
            id: "prev",
            min: RAIL_AT,
            directions: DOWN,
            label: "Back",
            onActivate: function () {
              goToSection(prevIdx);
            },
          },
          {
            id: "kitty",
            min: RAIL_AT,
            directions: RIGHT,
            label: "Kitty",
            onActivate: swipeToKitty,
          },
        ],
      });
    })(railHosts[r]);
  }

  // =========================================================================
  // 1. NAVIGATION (window gel)
  // =========================================================================

  var NAV_TARGETS = [
    { id: "inbox", label: "Inbox", directions: UP, min: 160, max: 360 },
    { id: "compose", label: "Compose", directions: UP, min: 360, max: Infinity },
    { id: "archive", label: "Archive", directions: DOWN, min: 160, max: 360 },
    { id: "trash", label: "Trash", directions: DOWN, min: 360, max: Infinity },
    { id: "search", label: "Search", directions: LEFT, min: 180, max: Infinity },
  ];

  var navState = {
    livePull: 0,
    liveDir: null,
    last: null,
    current: "inbox",
  };

  function renderNavReadout() {
    setText("nav-live-pull", fmtPull(navState.livePull));
    setText("nav-live-dir", fmtDir(navState.liveDir));

    var matched = "—";
    if (navState.livePull > 0 && navState.liveDir) {
      var best = null;
      for (var j = 0; j < NAV_TARGETS.length; j++) {
        var tt = NAV_TARGETS[j];
        if (navState.livePull < tt.min || navState.livePull > tt.max) continue;
        var dirOk = false;
        for (var dd = 0; dd < tt.directions.length; dd++) {
          if (tt.directions[dd] === navState.liveDir || tt.directions[dd] === "any") {
            dirOk = true;
          }
        }
        if (!dirOk) continue;
        if (!best || tt.min > best.min) best = tt;
      }
      matched = best
        ? best.label + " · band " + best.min + "–" + (best.max === Infinity ? "∞" : best.max)
        : "none (release won’t navigate)";
    }
    setText("nav-live-match", matched);

    var panel = document.getElementById("nav-destinations");
    if (panel) {
      var chips = panel.querySelectorAll("[data-dest]");
      for (var c = 0; c < chips.length; c++) {
        chips[c].classList.toggle(
          "is-active",
          chips[c].getAttribute("data-dest") === navState.current
        );
      }
    }

    if (navState.last) {
      setHTML(
        "nav-last",
        "<strong>" +
          escapeHtml(navState.last.label) +
          "</strong> via <code>" +
          escapeHtml(navState.last.direction || "—") +
          "</code> at <code>" +
          escapeHtml(fmtPull(navState.last.pull)) +
          "</code>"
      );
    }
  }

  var navHost = document.getElementById("demo-nav");
  if (navHost) {
    var navTriggers = NAV_TARGETS.map(function (t) {
      return {
        id: t.id,
        min: t.min,
        max: t.max,
        directions: t.directions,
        label: t.label,
        onActivate: function (detail) {
          navState.current = t.id;
          navState.last = {
            label: t.label,
            direction: detail.direction,
            pull: detail.pull,
          };
          renderNavReadout();
        },
      };
    });

    slimeButton(navHost, {
      shape: "rect",
      color: "#4dffc1",
      labelAboveGel: true,
      previewLabel: true,
      idleLabel: "Nav",
      triggerMode: "best",
      triggers: navTriggers,
    });

    bindLivePull(
      navHost,
      function (live) {
        navState.livePull = live.pull;
        navState.liveDir = live.direction;
        renderNavReadout();
      },
      function () {
        window.setTimeout(function () {
          navState.livePull = 0;
          navState.liveDir = null;
          renderNavReadout();
        }, 120);
      }
    );

    renderNavReadout();
  }

  // =========================================================================
  // 2. TOGGLE (window gel)
  // =========================================================================

  var toggleState = { on: false, flips: 0, livePull: 0, armed: false };
  var TOGGLE_AT = 150;

  function renderToggleReadout() {
    var stage = document.getElementById("toggle-stage");
    if (stage) stage.classList.toggle("is-on", toggleState.on);
    setText("toggle-state", toggleState.on ? "ON" : "OFF");
    setText("toggle-flips", String(toggleState.flips));
    setText("toggle-live-pull", fmtPull(toggleState.livePull));
    setText(
      "toggle-armed",
      toggleState.livePull >= TOGGLE_AT ? "armed — release to flip" : "hold past " + TOGGLE_AT + " px"
    );
    var meter = document.getElementById("toggle-meter-fill");
    if (meter) {
      var pct = Math.min(100, (toggleState.livePull / TOGGLE_AT) * 100);
      meter.style.width = pct + "%";
      meter.classList.toggle("is-armed", toggleState.livePull >= TOGGLE_AT);
    }
  }

  var toggleHost = document.getElementById("demo-toggle");
  if (toggleHost) {
    function applyToggleChrome() {
      var handle = toggleHost._gelHandle;
      if (!handle) return;
      handle.setOptions({
        idleLabel: toggleState.on ? "On" : "Off",
        color: toggleState.on ? "#62d6ff" : "#ff7a59",
      });
    }

    toggleHost._gelHandle = slimeButton(toggleHost, {
      shape: "circle",
      color: "#ff7a59",
      labelAboveGel: true,
      previewLabel: true,
      idleLabel: "Off",
      triggerMode: "best",
      triggers: [
        {
          id: "flip",
          min: TOGGLE_AT,
          directions: ANY,
          label: "Flip",
          onActivate: function (detail) {
            toggleState.on = !toggleState.on;
            toggleState.flips += 1;
            setHTML(
              "toggle-last",
              "Flipped to <strong>" +
                (toggleState.on ? "ON" : "OFF") +
                "</strong> · <code>" +
                escapeHtml(fmtDir(detail.direction)) +
                "</code> @ <code>" +
                escapeHtml(fmtPull(detail.pull)) +
                "</code>"
            );
            applyToggleChrome();
            renderToggleReadout();
          },
        },
      ],
    });

    bindLivePull(
      toggleHost,
      function (live) {
        toggleState.livePull = live.pull;
        toggleState.armed = live.pull >= TOGGLE_AT;
        renderToggleReadout();
      },
      function () {
        window.setTimeout(function () {
          toggleState.livePull = 0;
          toggleState.armed = false;
          renderToggleReadout();
        }, 120);
      }
    );

    renderToggleReadout();
  }

  // =========================================================================
  // 3. FLOAT (window gel)
  // =========================================================================

  var FLOAT_PULL_FOR_MAX = 420;
  var floatState = { live: 0, committed: 42, livePull: 0, liveDir: null };

  function pullToValue(pull) {
    var t = Math.max(0, Math.min(1, pull / FLOAT_PULL_FOR_MAX));
    t = Math.pow(t, 0.85);
    return 100 * t;
  }

  function renderFloatReadout() {
    setText("float-live", floatState.live.toFixed(1));
    setText("float-committed", floatState.committed.toFixed(1));
    setText("float-live-pull", fmtPull(floatState.livePull));
    setText("float-live-dir", fmtDir(floatState.liveDir));
    var bar = document.getElementById("float-bar-fill");
    if (bar) bar.style.width = floatState.live + "%";
    var committedBar = document.getElementById("float-committed-fill");
    if (committedBar) committedBar.style.width = floatState.committed + "%";
    var gauge = document.getElementById("float-gauge-value");
    if (gauge) gauge.textContent = Math.round(floatState.committed);
  }

  function placeFloatChip(x, y, visible, text) {
    var chip = document.getElementById("float-chip");
    if (!chip) return;
    chip.classList.toggle("is-visible", !!visible);
    if (text != null) chip.textContent = text;
    if (visible) {
      chip.style.transform =
        "translate(" + x.toFixed(1) + "px, " + y.toFixed(1) + "px) translate(-50%, -120%)";
    }
  }

  var floatHost = document.getElementById("demo-float");
  if (floatHost) {
    var floatBands = [
      { min: 80, max: 180, label: "Low" },
      { min: 180, max: 300, label: "Mid" },
      { min: 300, max: Infinity, label: "High" },
    ];
    var floatTriggers = floatBands.map(function (b) {
      return {
        min: b.min,
        max: b.max,
        directions: ANY,
        label: b.label,
        onActivate: function (detail) {
          floatState.committed = pullToValue(detail.pull);
          floatState.live = floatState.committed;
          setHTML(
            "float-last",
            "Committed <strong>" +
              floatState.committed.toFixed(1) +
              "</strong> · band <code>" +
              escapeHtml(b.label) +
              "</code> · <code>" +
              escapeHtml(fmtPull(detail.pull)) +
              "</code>"
          );
          renderFloatReadout();
          placeFloatChip(0, 0, false);
        },
      };
    });

    slimeButton(floatHost, {
      shape: "triangle",
      color: "#62d6ff",
      labelAboveGel: true,
      previewLabel: true,
      idleLabel: "Set",
      triggerMode: "best",
      triggers: floatTriggers,
    });

    bindLivePull(
      floatHost,
      function (live) {
        floatState.livePull = live.pull;
        floatState.liveDir = live.direction;
        floatState.live = pullToValue(live.pull);
        renderFloatReadout();
        placeFloatChip(live.x, live.y, true, floatState.live.toFixed(1));
      },
      function () {
        window.setTimeout(function () {
          floatState.livePull = 0;
          floatState.liveDir = null;
          floatState.live = floatState.committed;
          renderFloatReadout();
          placeFloatChip(0, 0, false);
        }, 160);
      }
    );

    renderFloatReadout();
  }

  // =========================================================================
  // 4. RADIAL MENU (window gel)
  // =========================================================================

  var RADIAL_AT = 140;
  var RADIAL_ITEMS = [
    { direction: "up", label: "Share", id: "share" },
    { direction: "up-right", label: "Edit", id: "edit" },
    { direction: "right", label: "Copy", id: "copy" },
    { direction: "down-right", label: "Duplicate", id: "duplicate" },
    { direction: "down", label: "Delete", id: "delete" },
    { direction: "down-left", label: "Move", id: "move" },
    { direction: "left", label: "Link", id: "link" },
    { direction: "up-left", label: "Info", id: "info" },
  ];
  var radialState = { livePull: 0, liveDir: null, last: null };

  function radialItemForDir(dir) {
    if (!dir) return null;
    for (var i = 0; i < RADIAL_ITEMS.length; i++) {
      if (RADIAL_ITEMS[i].direction === dir) return RADIAL_ITEMS[i];
    }
    return null;
  }

  function renderRadialReadout() {
    setText("radial-live-pull", fmtPull(radialState.livePull));
    setText("radial-live-dir", fmtDir(radialState.liveDir));
    var armed = radialState.livePull >= RADIAL_AT;
    var item = armed ? radialItemForDir(radialState.liveDir) : null;
    setText("radial-live-item", item ? item.label : armed ? "—" : "stretch past " + RADIAL_AT + " px");

    var ring = document.getElementById("radial-ring");
    if (ring) {
      ring.classList.toggle("is-hot", !!item);
      var wedges = ring.querySelectorAll(".radial-wedge");
      for (var w = 0; w < wedges.length; w++) {
        var dir = wedges[w].getAttribute("data-dir");
        wedges[w].classList.toggle("is-hot", !!(item && item.direction === dir));
        wedges[w].classList.toggle(
          "is-picked",
          !!(radialState.last && radialState.last.direction === dir)
        );
      }
    }

    if (radialState.last) {
      setHTML(
        "radial-last",
        "<strong>" +
          escapeHtml(radialState.last.label) +
          "</strong> · <code>" +
          escapeHtml(radialState.last.direction) +
          "</code> @ <code>" +
          escapeHtml(fmtPull(radialState.last.pull)) +
          "</code>"
      );
    }
  }

  var radialHost = document.getElementById("demo-radial");
  if (radialHost) {
    var radialTriggers = RADIAL_ITEMS.map(function (item) {
      return {
        id: item.id,
        min: RADIAL_AT,
        directions: [item.direction],
        label: item.label,
        onActivate: function (detail) {
          radialState.last = {
            label: item.label,
            direction: detail.direction || item.direction,
            pull: detail.pull,
          };
          renderRadialReadout();
        },
      };
    });

    slimeButton(radialHost, {
      shape: "circle",
      color: "#b48cff",
      labelAboveGel: true,
      previewLabel: true,
      idleLabel: "Menu",
      triggerMode: "best",
      // Hub gel: 40% of the page’s shared sizeScale.
      sizeScale: slimeButton.defaults.sizeScale * 0.4,
      triggers: radialTriggers,
    });

    var radialGels = slimeButton.getLayer().gels;
    for (var rg = 0; rg < radialGels.length; rg++) {
      if (radialGels[rg].host === radialHost && radialGels[rg].labelFloat) {
        radialGels[rg].labelFloat.classList.add("gel-btn__label--radial");
      }
    }

    bindLivePull(
      radialHost,
      function (live) {
        radialState.livePull = live.pull;
        radialState.liveDir = live.direction;
        renderRadialReadout();
      },
      function () {
        window.setTimeout(function () {
          radialState.livePull = 0;
          radialState.liveDir = null;
          renderRadialReadout();
        }, 120);
      }
    );

    renderRadialReadout();
  }

  document.documentElement.classList.add("is-demos-ready");
})();

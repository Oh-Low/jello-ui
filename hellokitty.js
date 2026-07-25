/**
 * =============================================================================
 * Hello Kitty — gel-button.js demo
 * =============================================================================
 *
 * This page is a worked example of the gel-button library.
 * Read top → bottom: each section shows one idea from gel-button.md.
 *
 * Mental model (also in the docs):
 *   1. You place real <button class="gel-btn"> hosts in the DOM (layout + a11y).
 *   2. slimeButton(host, options) registers each host with a shared WebGL layer.
 *   3. The goo is drawn on a full-viewport overlay; the host is only the hit box.
 *   4. On pointer-up, pull distance + 8-way direction are matched to `triggers`.
 *
 * Try it:
 *   • Hero gel — pull UP. Label steps Story → Friends → Bows; release to jump.
 *   • Section gels — pull UP for later pages, DOWN for earlier ones / Home.
 *   • Any gel — pull LEFT past ~180px → slide to the use-case demos page.
 *
 * Docs: gel-button.md · Demos: demos.html · Lab: lab.html
 */
(function () {
  // Guard: this file is loaded after gel-button.js via a <script> tag.
  if (typeof slimeButton !== "function") {
    console.error("[hellokitty] gel-button.js did not load — is the script tag above this file?");
    return;
  }

  // ---------------------------------------------------------------------------
  // 1. Global defaults — slimeButton.configure(...)
  // ---------------------------------------------------------------------------
  //
  // configure() merges into slimeButton.defaults AND the live shared layer.
  // Call it once before creating buttons (or anytime to retune).
  //
  // Useful keys here:
  //   sizeScale   — scales drawn gel + host --gel-w/--gel-h (1 = library default)
  //   waistMinAt  — pull distance (CSS px) over which the bridge waist pinches
  //   lit         — shared WebGL lighting for every gel on the page
  //
  slimeButton.configure({
    // Bigger gels read better as navigation affordances on a fan page.
    sizeScale: 1.25,

    // Slightly snappier waist than the lab default (500).
    waistMinAt: 420,

    // Candy-pink gels want higher opacity and a softer blur than the lab defaults.
    lit: {
      alpha: 0.88, // body opacity
      blurPx: 20, // height-field blur (smoother = softer gel)
      normal: 12, // surface relief
      spec: 42, // specular sharpness
      specAmt: 1.55, // specular brightness
      rim: 0.7, // edge light
      gloss: 0.4, // moving gloss streak
    },
  });

  // ---------------------------------------------------------------------------
  // 2. Direction fans
  // ---------------------------------------------------------------------------
  //
  // Triggers can require one direction (`direction: "up"`) or several
  // (`directions: ["up", "up-left", "up-right"]`).
  //
  // Screen space: y grows downward (DOM). "up" = toward the top of the screen.
  // Aliases also work ("n" / "north" → "up", "ne" → "up-right", "*" → "any").
  // Full list: slimeButton.directions
  //
  var UP = ["up", "up-left", "up-right"];
  var DOWN = ["down", "down-left", "down-right"];
  // Pure left only — avoids colliding with up-left / down-left nav bands.
  var LEFT = ["left"];

  // ---------------------------------------------------------------------------
  // 3. Page map + stretch bands
  // ---------------------------------------------------------------------------
  //
  // Pages are ordered top → bottom so we can build "pull toward neighbor" triggers.
  // Each BAND is a pull-length window in CSS pixels (from bulk center → tip).
  //
  // With triggerMode: "best", only the matching band with the highest `min` fires —
  // so deeper stretches win over shallower ones when bands overlap at edges.
  //
  // Bands below are tuned for sizeScale 1.25; if you change sizeScale, retune these.
  //
  var PAGES = [
    { id: "top", label: "Home" },
    { id: "story", label: "Story" },
    { id: "friends", label: "Friends" },
    { id: "bows", label: "Bows" },
  ];

  var BANDS = [
    { min: 200, max: 425 }, // near stretch
    { min: 425, max: 675 }, // mid stretch
    { min: 675, max: Infinity }, // far stretch
  ];

  function goTo(id) {
    var el = document.getElementById(id);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /**
   * Pull LEFT → demos page (conceptually to the right of this fan page).
   * Cross-document view transition slides both pages together (see page-transition.js).
   */
  function swipeToDemos() {
    if (window.jelloSwipe) window.jelloSwipe.toDemos();
    else window.location.href = "demos.html";
  }

  /** Shared escape hatch appended to every gel on this page. */
  function demosTrigger() {
    return {
      id: "demos",
      min: 180,
      directions: LEFT,
      label: "Demos",
      onActivate: swipeToDemos,
    };
  }

  function pageIndex(id) {
    for (var i = 0; i < PAGES.length; i++) {
      if (PAGES[i].id === id) return i;
    }
    return -1;
  }

  // ---------------------------------------------------------------------------
  // 4. Building a Trigger[] from the current page
  // ---------------------------------------------------------------------------
  //
  // Each trigger object can include:
  //   min / max     — pull length band (CSS px). Alias: `at` for min.
  //   directions    — which release directions count (or `direction` for one)
  //   label         — shown live while stretching when previewLabel: true
  //   onActivate    — called on release if this trigger matches
  //   id            — optional bookkeeping string
  //
  // Convention on this page:
  //   pull UP   → pages below the current one (further down the document)
  //   pull DOWN → pages above the current one
  //   pull LEFT → use-case demos (separate HTML page)
  //   band[i]   → i-th neighbor in that direction
  //
  function navTriggersFrom(currentId) {
    var idx = pageIndex(currentId);
    if (idx < 0) return [demosTrigger()];

    var triggers = [];
    var above = []; // earlier pages (toward document top)
    var below = []; // later pages (toward document bottom)
    var i;

    for (i = idx - 1; i >= 0; i--) above.push(PAGES[i]);
    for (i = idx + 1; i < PAGES.length; i++) below.push(PAGES[i]);

    // Pull UP → later sections (Story / Friends / Bows from Home).
    for (i = 0; i < below.length && i < BANDS.length; i++) {
      (function (page, band) {
        triggers.push({
          min: band.min,
          max: band.max,
          directions: UP,
          label: page.label, // previewLabel reads this while dragging
          onActivate: function (/* detail */) {
            // `detail` would be { pull, direction, angle, triggers, gel }
            goTo(page.id);
          },
        });
      })(below[i], BANDS[i]);
    }

    // Pull DOWN → earlier sections / Home.
    for (i = 0; i < above.length && i < BANDS.length; i++) {
      (function (page, band) {
        triggers.push({
          min: band.min,
          max: band.max,
          directions: DOWN,
          label: page.label,
          onActivate: function () {
            goTo(page.id);
          },
        });
      })(above[i], BANDS[i]);
    }

    // Pull LEFT → demos page (always available from every section gel).
    triggers.push(demosTrigger());

    return triggers;
  }

  // ---------------------------------------------------------------------------
  // 5. Shared per-button options
  // ---------------------------------------------------------------------------
  //
  // These options are the ones that make stretch-nav feel like a UI, not a toy:
  //
  //   labelAboveGel — paint the label above the WebGL gel (crisp, readable)
  //   previewLabel  — while dragging, swap the label to the matching trigger's label
  //   idleLabel     — label when no band matches (resting "Go")
  //   triggerMode   — "best" keeps only the deepest matching min; "all" fires every match
  //
  // Shorthand alternative you are NOT using here:
  //   { triggerAt: 160, onActivate: fn }  →  one any-direction band
  // Explicit `triggers` always wins when provided.
  //
  var gelOpts = {
    labelAboveGel: true,
    previewLabel: true,
    idleLabel: "Go",
    triggerMode: "best",
    color: "#ff5c9a",
  };

  // Tiny assign helper so we can merge shared opts + per-button overrides.
  function assign(target) {
    for (var a = 1; a < arguments.length; a++) {
      var src = arguments[a];
      if (!src) continue;
      for (var k in src) {
        if (Object.prototype.hasOwnProperty.call(src, k)) target[k] = src[k];
      }
    }
    return target;
  }

  // ---------------------------------------------------------------------------
  // 6. Enhance an existing host — slimeButton(element, options)
  // ---------------------------------------------------------------------------
  //
  // Pattern A (this page): the HTML already has
  //   <button class="gel-btn gel-btn--circle" id="nav-main">
  //     <span class="gel-btn__label">Go</span>
  //   </button>
  //
  // slimeButton finds it, wires pointer events, and registers it with the
  // shared layer. Returns a handle: { el, destroy(), setOptions(partial) }.
  //
  var nav = document.getElementById("nav-main");
  if (nav) {
    slimeButton(
      nav,
      assign({}, gelOpts, {
        shape: "circle",
        // From Home there is nothing above — only pull-up bands into the stack.
        triggers: navTriggersFrom("top"),
      })
    );

    // Optional: listen for the DOM event instead of (or in addition to) onActivate.
    // detail mirrors the onActivate argument: pull, direction, angle, triggers, gel.
    nav.addEventListener("gelactivate", function (e) {
      // Demo breadcrumb for anyone watching the console while trying the page.
      console.log(
        "[hellokitty] hero activate",
        e.detail.direction,
        Math.round(e.detail.pull) + "px",
        "→",
        e.detail.triggers
          .map(function (t) {
            return t.label;
          })
          .join(", ")
      );
    });
  }

  // ---------------------------------------------------------------------------
  // 7. Same API, three shapes — one gel per section
  // ---------------------------------------------------------------------------
  //
  // shape: "rect" | "triangle" | "circle" changes the bulk silhouette only.
  // Physics, triggers, and lighting stay the same — handy for showing variety
  // without teaching three different APIs.
  //
  // Each section gel's triggers are built FROM that section's page id, so
  // from Friends you can pull up to Bows or down to Story / Home.
  //
  var sectionGels = [
    { el: "home-story", shape: "rect", page: "story", color: "#ff4d8f" },
    { el: "home-friends", shape: "triangle", page: "friends", color: "#ff4d8f" },
    { el: "home-bows", shape: "circle", page: "bows", color: "#ff4d8f" },
  ];

  for (var s = 0; s < sectionGels.length; s++) {
    var item = sectionGels[s];
    var host = document.getElementById(item.el);
    if (!host) continue;

    slimeButton(
      host,
      assign({}, gelOpts, {
        shape: item.shape,
        color: item.color,
        triggers: navTriggersFrom(item.page),
      })
    );
  }

  // ---------------------------------------------------------------------------
  // 8. Create-mode example (commented) — slimeButton(options) → handle
  // ---------------------------------------------------------------------------
  //
  // Pattern B: let the library create the <button> for you, then insert it:
  //
  //   var extra = slimeButton({
  //     shape: "circle",
  //     color: "#ff7eb3",
  //     label: "Go",              // becomes .gel-btn__label text
  //     labelAboveGel: true,
  //     previewLabel: true,
  //     idleLabel: "Go",
  //     triggers: navTriggersFrom("top"),
  //   });
  //   document.getElementById("gel-nav").appendChild(extra.el);
  //
  //   // Later:
  //   // extra.setOptions({ color: "#e81e4a" });
  //   // extra.destroy();  // unregisters + removes el (because we created it)
  //
  // This page uses Pattern A so the markup stays visible in hellokitty.html.
})();

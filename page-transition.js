/**
 * Shared MPA slide between Hello Kitty ↔ demos.
 *
 * Uses the Cross-document View Transition API when available so the old and
 * new pages animate together (no unload → white → load flash).
 *
 * Direction is stashed in sessionStorage, then types are applied on
 * `pageswap` (leaving page) and `pagereveal` (entering page).
 *
 * Fallback (no VT): navigate immediately with a solid html background so the
 * brief gap isn't white; destination optionally finishes a short enter slide.
 */
(function (global) {
  var KEY = "jello-swipe-dir"; // "to-demos" | "to-kitty"

  function supportsVT() {
    return (
      typeof document !== "undefined" &&
      "onpagereveal" in window &&
      typeof CSS !== "undefined" &&
      CSS.supports &&
      CSS.supports("view-transition-name", "none")
    );
  }

  function setDir(dir) {
    try {
      sessionStorage.setItem(KEY, dir);
    } catch (err) {}
  }

  function takeDir() {
    try {
      var d = sessionStorage.getItem(KEY);
      sessionStorage.removeItem(KEY);
      return d;
    } catch (err) {
      return null;
    }
  }

  function peekDir() {
    try {
      return sessionStorage.getItem(KEY);
    } catch (err) {
      return null;
    }
  }

  /**
   * Navigate with a horizontal slide.
   * @param {string} url
   * @param {"to-demos"|"to-kitty"} dir
   * @param {string} [fallbackBg] solid color painted on <html> before unload
   */
  function swipeNavigate(url, dir, fallbackBg) {
    setDir(dir);

    // Immediate navigation keeps this a user gesture (required for MPA VT).
    // Do NOT delay with setTimeout + exit CSS — that is what caused the white gap.
    if (!supportsVT() && fallbackBg) {
      document.documentElement.style.background = fallbackBg;
      if (document.body) document.body.style.background = fallbackBg;
    }

    window.location.assign(url);
  }

  function applyTypes(vt, dir) {
    if (!vt || !vt.types || !dir) return;
    try {
      vt.types.clear();
    } catch (err) {}
    // to-demos: current exits left, demos enters from right
    // to-kitty: current exits right, kitty enters from left
    if (dir === "to-demos") {
      vt.types.add("slide-left");
    } else if (dir === "to-kitty") {
      vt.types.add("slide-right");
    }
  }

  // Leaving page: tag the transition from the stashed direction.
  window.addEventListener("pageswap", function (e) {
    if (!e.viewTransition) return;
    applyTypes(e.viewTransition, peekDir());
  });

  // Entering page: same types so inbound animations match.
  window.addEventListener("pagereveal", function (e) {
    if (!e.viewTransition) {
      // Fallback enter: optional one-shot slide if we arrived via swipe.
      var dir = takeDir();
      if (!dir || supportsVT()) return;
      document.documentElement.classList.add(
        dir === "to-demos" ? "is-fallback-enter-from-right" : "is-fallback-enter-from-left"
      );
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          document.documentElement.classList.add("is-fallback-enter-settle");
        });
      });
      window.setTimeout(function () {
        document.documentElement.classList.remove(
          "is-fallback-enter-from-right",
          "is-fallback-enter-from-left",
          "is-fallback-enter-settle"
        );
      }, 450);
      return;
    }
    applyTypes(e.viewTransition, takeDir());
  });

  global.jelloSwipe = {
    toDemos: function () {
      swipeNavigate("demos.html", "to-demos", "#071412");
    },
    toKitty: function () {
      swipeNavigate("hellokitty.html", "to-kitty", "#ffe4ec");
    },
    supportsVT: supportsVT,
  };

  // Same slide for plain links marked data-jello-swipe (keeps gesture + VT types).
  document.addEventListener(
    "click",
    function (e) {
      var a = e.target && e.target.closest && e.target.closest("a[data-jello-swipe]");
      if (!a) return;
      var kind = a.getAttribute("data-jello-swipe");
      if (kind === "to-demos") {
        e.preventDefault();
        global.jelloSwipe.toDemos();
      } else if (kind === "to-kitty") {
        e.preventDefault();
        global.jelloSwipe.toKitty();
      }
    },
    true
  );
})(typeof window !== "undefined" ? window : this);

/**
 * Slime Lab demo — enhances three stage buttons with slimeButton().
 */
(function () {
  if (typeof slimeButton !== "function") return;

  var stage = document.getElementById("stage");
  var minAtInput = document.getElementById("waist-min-at");
  var litBlur = document.getElementById("lit-blur");
  var litNormal = document.getElementById("lit-normal");
  var litAlpha = document.getElementById("lit-alpha");
  var litSpec = document.getElementById("lit-spec");
  var litSpecAmt = document.getElementById("lit-spec-amt");
  var litRim = document.getElementById("lit-rim");
  var litGloss = document.getElementById("lit-gloss");
  if (!stage) return;

  var specs = [
    {
      el: document.getElementById("gel-btn-0"),
      shape: "rect",
      color: "#4dffc1",
      triggerEl: document.getElementById("trigger-0"),
    },
    {
      el: document.getElementById("gel-btn-1"),
      shape: "triangle",
      color: "#ff7a59",
      triggerEl: document.getElementById("trigger-1"),
    },
    {
      el: document.getElementById("gel-btn-2"),
      shape: "circle",
      color: "#62d6ff",
      triggerEl: document.getElementById("trigger-2"),
    },
  ];

  function showTrigger(el) {
    if (!el || el.classList.contains("is-on")) return;
    el.hidden = false;
    void el.offsetWidth;
    el.classList.add("is-on");
  }

  function positionTrigger(el, host) {
    if (!el || !host) return;
    var stageRect = stage.getBoundingClientRect();
    var hostRect = host.getBoundingClientRect();
    var xPct =
      ((hostRect.left + hostRect.width * 0.5 - stageRect.left) /
        stageRect.width) *
      100;
    el.style.left = xPct + "%";
  }

  var buttons = [];
  for (var i = 0; i < specs.length; i++) {
    var spec = specs[i];
    if (!spec.el) continue;
    var handle = slimeButton(spec.el, {
      shape: spec.shape,
      color: spec.color,
      triggerAt: 200,
      onActivate: (function (triggerEl) {
        return function () {
          showTrigger(triggerEl);
        };
      })(spec.triggerEl),
    });
    positionTrigger(spec.triggerEl, handle.el);
    buttons.push({ handle: handle, triggerEl: spec.triggerEl });
  }

  function layoutTriggers() {
    for (var j = 0; j < buttons.length; j++) {
      positionTrigger(buttons[j].triggerEl, buttons[j].handle.el);
    }
  }

  window.addEventListener("resize", layoutTriggers);
  requestAnimationFrame(layoutTriggers);

  if (minAtInput) {
    function readMinAt() {
      var v = parseFloat(minAtInput.value);
      if (!isFinite(v) || v < 1) v = 1;
      minAtInput.value = String(v);
      slimeButton.configure({ waistMinAt: v });
    }
    minAtInput.addEventListener("input", readMinAt);
    minAtInput.addEventListener("change", readMinAt);
    readMinAt();
  }

  function bindLitSlider(input, key, digits) {
    if (!input) return;
    var out = document.getElementById(input.id + "-val");
    function read() {
      var v = parseFloat(input.value);
      if (!isFinite(v)) return;
      var lit = {};
      lit[key] = v;
      slimeButton.configure({ lit: lit });
      if (out) out.textContent = digits ? v.toFixed(digits) : String(v);
    }
    input.addEventListener("input", read);
    read();
  }

  bindLitSlider(litAlpha, "alpha", 2);
  bindLitSlider(litBlur, "blurPx", 1);
  bindLitSlider(litNormal, "normal", 1);
  bindLitSlider(litSpec, "spec", 0);
  bindLitSlider(litSpecAmt, "specAmt", 2);
  bindLitSlider(litRim, "rim", 2);
  bindLitSlider(litGloss, "gloss", 2);
})();

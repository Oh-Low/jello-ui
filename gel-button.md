# Gel buttons

WebGL-lit slime controls. Grab a bulk, stretch a tip, release to activate.

| File | Role |
|------|------|
| [`gel-button.js`](gel-button.js) | Library (attach to `window.slimeButton`) |
| [`gel-button.css`](gel-button.css) | Host hit-targets + overlay layers |
| [`lab.html`](lab.html) | Tuning playground |
| [`hellokitty.html`](hellokitty.html) | Stretch-nav demo |

## Quick start

```html
<link rel="stylesheet" href="gel-button.css" />
<button type="button" id="save" class="gel-btn">
  <span class="gel-btn__label">Save</span>
</button>
<script src="gel-button.js"></script>
<script>
  slimeButton(document.getElementById("save"), {
    shape: "rect",
    color: "#4dffc1",
    triggerAt: 160,
    labelAboveGel: true,
    onActivate: function (detail) {
      console.log("saved", detail.pull, detail.direction);
    },
  });
</script>
```

Or create a node and insert it yourself:

```js
var btn = slimeButton({
  shape: "circle",
  color: "#62d6ff",
  label: "Go",
  triggerAt: 160,
  onActivate: function () {},
});
document.body.appendChild(btn.el);
```

## Mental model

- **Host** — a real DOM `<button class="gel-btn">` (layout, hit-testing, a11y).
- **Tip** — soft circle that follows the pointer while dragging; springs home on release.
- **Shared layer** — one full-viewport canvas draws every gel (Canvas2D mask → WebGL lighting). Pointer events stay on hosts; the canvas is `pointer-events: none`.
- **Activate** — on pointer up, stretch distance + direction are matched against triggers.

Place hosts with enough empty space around them to pull. Tips can leave the host box; visuals live on the overlay.

## Public API

Only these are supported for app code. Everything else inside `gel-button.js` is private.

### `slimeButton(el, options?)` → handle

Enhance an existing element.

### `slimeButton(options)` → handle

Create a `<button type="button" class="gel-btn">`. If `options.label` is set, a `.gel-btn__label` span is added.

### Handle

| Member | Description |
|--------|-------------|
| `el` | The host element |
| `destroy()` | Unregisters the gel, removes listeners; removes `el` from the DOM only if this call created it |
| `setOptions( partial )` | Updates shape, color, triggers, labels, etc. |

### `slimeButton.configure( partial )`

Merges into library defaults and the live shared layer (lighting, `waistMinAt`, `sizeScale`, …). Call before or after creating buttons.

### `slimeButton.defaults`

Mutable defaults object (same keys as options below). Prefer `configure()`.

### `slimeButton.directions`

`["right","down-right","down","down-left","left","up-left","up","up-right"]`

### `slimeButton.getLayer()` — internal

Returns the shared renderer singleton. **Not part of the stable public API**; demos/tuning only. Do not rely on its shape in product code.

---

## Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `shape` | `"rect"` \| `"triangle"` \| `"circle"` | `"rect"` | Bulk silhouette |
| `color` | CSS color string | `"#4dffc1"` | Gel albedo |
| `label` | string | `""` | Initial label (create mode, or idle text) |
| `triggerAt` | number (CSS px) | `200` | Shorthand: min pull, any direction |
| `onActivate` | `(detail) => void` | `null` | Shorthand handler (see Triggers) |
| `triggers` | `Trigger[]` | `null` | Full stretch / direction config |
| `triggerMode` | `"best"` \| `"all"` | `"best"` | `"best"` = deepest matching `min` only; `"all"` = every match |
| `previewLabel` | boolean | `false` | Live-update label from matching trigger’s `label` while stretching |
| `idleLabel` | string | host label / `label` | Label when no trigger band matches |
| `labelAboveGel` | boolean | `false` | Draw label above the gel (recommended for readable text) |
| `sizeScale` | number | `1` | Scales drawn gel + host hit box. Via `configure()` (shared default) or per button (overrides default for that gel only) |
| `waistMinAt` | number (CSS px) | `500` | Pull distance over which bridge waist lerps down to min |
| `lit` | object | see below | Shared lighting (usually set via `configure`) |

### `lit` fields

| Key | Default | Notes |
|-----|---------|-------|
| `alpha` | `0.62` | Body opacity |
| `blurPx` | `26.5` | Height-field blur |
| `normal` | `16` | Normal strength |
| `spec` | `41` | Specular sharpness |
| `specAmt` | `1.65` | Specular intensity |
| `rim` | `1` | Rim light |
| `gloss` | `0.3` | Gloss streak |

---

## Triggers

On release, pull length (CSS px from bulk → tip) and 8-way direction are tested against each trigger.

### Trigger object

| Field | Type | Description |
|-------|------|-------------|
| `min` | number | Minimum pull (CSS px). Alias: `at` |
| `max` | number | Optional exclusive upper bound (`Infinity` if omitted) |
| `direction` | string | Single direction (or `"any"`) |
| `directions` | string[] | Several directions |
| `label` | string | Used when `previewLabel: true` |
| `onActivate` | `(detail) => void` | Called if this trigger matches |
| `id` | string | Optional id for your own bookkeeping |

### Directions

Canonical: `up`, `down`, `left`, `right`, `up-left`, `up-right`, `down-left`, `down-right`, `any`.

Aliases work too (`n` / `north` → `up`, `ne` → `up-right`, `*` → `any`, …).

Screen space: **y increases downward** (DOM). “Up” means pulling toward the top of the screen.

### Shorthand vs `triggers`

```js
// Equivalent shorthand
slimeButton(el, { triggerAt: 160, onActivate: fn });

// Explicit
slimeButton(el, {
  triggers: [{ min: 160, direction: "any", onActivate: fn }],
});
```

If `triggers` is provided, it wins. Otherwise `triggerAt` + `onActivate` build a single any-direction band.

### Stretch bands + live label

```js
slimeButton(el, {
  labelAboveGel: true,
  previewLabel: true,
  idleLabel: "Go",
  triggerMode: "best",
  triggers: [
    { min: 200, max: 425, directions: ["up", "up-left", "up-right"], label: "Story", onActivate: goStory },
    { min: 425, max: 675, directions: ["up", "up-left", "up-right"], label: "Friends", onActivate: goFriends },
    { min: 675, directions: ["up", "up-left", "up-right"], label: "Bows", onActivate: goBows },
  ],
});
```

While dragging, the label shows the matching band’s `label` (or `idleLabel`). On release, matching handlers run.

### Activate detail

Passed to `onActivate` and on the `gelactivate` event:

```ts
{
  pull: number;       // CSS px
  direction: string | null;  // 8-way, or null if no stretch
  angle: number | null;      // atan2(dy, dx), y-down
  triggers: Trigger[];       // matched trigger objects
  gel: Handle;               // slimeButton handle
}
```

```js
el.addEventListener("gelactivate", function (e) {
  console.log(e.detail.direction, e.detail.pull);
});
```

---

## CSS

Include `gel-button.css` before your page styles.

| Selector | Role |
|----------|------|
| `.gel-layer` | Shared WebGL canvas (`position: fixed`, `pointer-events: none`, `z-index: 40`) |
| `.gel-label-layer` | Floating labels when `labelAboveGel` (`z-index: 60`) |
| `.gel-btn` | Host hit box; size from `--gel-w` / `--gel-h` (set by JS) |
| `.gel-btn--rect` / `--triangle` / `--circle` | Shape size tokens (overridden by inline vars after init) |
| `.gel-btn__label` | In-host label |
| `.gel-btn__label--ghost` | Hidden in-host label while floating |
| `.gel-btn__label--float` | Label clone above the gel |

Page CSS can style labels, e.g. `.gel-label-layer .gel-btn__label--float { color: #000; }`.

**Layout tip:** Prefer `labelAboveGel: true` so text is not filtered by gel opacity.

**FOUC:** Host `--gel-w` / `--gel-h` are applied when `slimeButton` runs. Call it as early as you can after the host exists.

---

## Lifecycle

1. Create/enhance with `slimeButton(...)`.
2. First call creates the shared overlay and starts a requestAnimationFrame loop while gels exist or are moving.
3. `destroy()` when removing a control. The overlay remains if other gels still exist.
4. `configure({ sizeScale })` re-applies host sizes for live gels.

---

## Demos

- **Lab** — [`lab.html`](lab.html): three shapes, waist + lighting sliders.
- **Hello Kitty** — [`hellokitty.html`](hellokitty.html): stretch-nav fan page. Read [`hellokitty.js`](hellokitty.js) top-to-bottom for a commented walkthrough of `configure`, enhance mode, direction fans, stretch bands, and `previewLabel`. Pull **left** → [`demos.html`](demos.html).
- **Use-case demos** — [`demos.html`](demos.html): left window (pattern gel + readouts) and right rail (section nav). Pull **up** on the rail to go to the next section; **right** returns to Hello Kitty. Patterns: navigation, toggle, float, radial menu.

There is a separate older CSS/SVG goo system in [`slime.js`](slime.js) / [`index.html`](index.html). It is **not** this library.

## Run

```bash
python3 -m http.server 5173
```

- http://localhost:5173/lab.html  
- http://localhost:5173/hellokitty.html  

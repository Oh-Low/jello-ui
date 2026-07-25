# Slime UI

Translucent, shiny controls that behave like soft slime.

## Two systems

| System | Entry | Notes |
|--------|-------|--------|
| **Gel buttons** (WebGL) | [`gel-button.md`](gel-button.md) | Stretch-to-activate, shared lighting — **start here for new work** |
| **CSS / SVG goo** | [`index.html`](index.html) + [`slime.js`](slime.js) | Older metaball filter demo |

## Gel buttons (summary)

```html
<link rel="stylesheet" href="gel-button.css" />
<script src="gel-button.js"></script>
```

```js
slimeButton(document.querySelector("#save"), {
  shape: "rect",
  color: "#4dffc1",
  labelAboveGel: true,
  triggerAt: 160,
  onActivate: function (detail) {
    console.log(detail.direction, detail.pull);
  },
});
```

Full options, triggers, events, and CSS: **[gel-button.md](gel-button.md)**.

### Demos

- [hellokitty.html](hellokitty.html) — stretch navigation fan page  
- [demos.html](demos.html) — navigation, toggle, float, and radial patterns  
- [lab.html](lab.html) — shape + lighting playground  

## CSS goo demo (legacy)

- **Near the cursor** — control warps slightly away from the pointer  
- **Click + drag** — bulk stays planted; tendril stretches (SVG goo filter)

## Run locally

```bash
python3 -m http.server 5173
```

Open http://localhost:5173

## GitHub Pages

This repo is static HTML/CSS/JS — enable **Settings → Pages → Deploy from branch `main` / root**.  
Project site URL: `https://<you>.github.io/jello-ui/` (one project site per repo; you can have as many as you want).

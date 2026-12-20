# 2.5D PBR Relighting Studio — Horologist's Workbench

> **Not an AI video model** — this is real-time 2.5D Physically Based Rendering (PBR) relighting running at 60fps in WebGL2 from a single AI-generated image and four pixel-aligned PBR texture maps.

Built with **Nano Banana 3** (scene + PBR maps) and **Gemini** (WebGL2 Cook-Torrance PBR shader, soft-shadow raymarcher, studio UI, and 60fps MP4 exporter) in **Antigravity**.

![16-second real-time PBR relighting sweep](media/preview.gif)

---

## Live Studio & Split Comparison

Move a virtual 3D point light in real time across the workbench, compare flat diffuse Albedo directly against dynamic PBR relighting with a draggable split divider, inspect every individual texture map, or record a seamless 16-second loop.

![PBR Relighting Studio — Docked Sidebar & Split Compare](media/screenshot-studio-split.png)

---

## How It Works

Instead of generating video frames directly, the workflow separates **geometry/materials** from **real-time lighting**:

1. **Flat-Lit Albedo (`assets/albedo.png`)** — Generated with Nano Banana 3 under even, shadowless diffuse lighting and deep focus (`f/11`, zero bokeh) so baked lighting never fights the dynamic shader.
2. **4 Pixel-Aligned PBR Maps (`1344×756`, `dx=0, dy=0`)** — Extracted from the exact base image via Nano Banana 3 image-to-image editing:

![Nano Banana 3 Generated PBR Texture Maps](media/screenshot-pbr-maps.png)

| Map | File | Role in the WebGL2 Shader |
| :--- | :--- | :--- |
| **Albedo** | [`assets/albedo.png`](assets/albedo.png) | Linearized base surface color (flat diffuse lighting) |
| **Normal** | [`assets/normal.png`](assets/normal.png) | OpenGL tangent-space surface orientation (`+X` right, `+Y` up, `+Z` camera) for crisp brick, wood grain, and curved glass/metal lighting |
| **Depth** | [`assets/depth.png`](assets/depth.png) | Grayscale Z-depth reconstructing 3D pixel position `(x, y, z)`, inverse-square light falloff, depth-cavity AO, and raymarched cast shadows |
| **Roughness** | [`assets/roughness.png`](assets/roughness.png) | Controls GGX microfacet specular tightness (glossy glass/brass/steel vs. matte brick/plaster/velvet) |
| **Metallic** | [`assets/metallic.png`](assets/metallic.png) | Isolates bare conductors (brass clockwork, pocket watches, copper oil can, lamp, tools) from dielectrics (glass, wood, brick, leather) |

3. **Real-Time WebGL2 Shader (`shaders.js`)** — Full-screen GLSL ES 3.00 Cook-Torrance PBR pipeline featuring:
   - **Linear-space lighting + ACES Filmic tone mapping**
   - **GGX specular + Smith geometry + Schlick Fresnel** with metallic workshop bounce and glass clearcoat lobes
   - **3-ray area-light depth-map shadow raymarching** with Interleaved Gradient Noise (IGN) dithering and contact-hardening soft penumbrae
   - **8-tap screen-space depth-cavity AO** and hemisphere ambient IBL fill
   - **Optional Practical Brass Desk Lamp** downward spotlight with normal-masked inner shade glow
   - **Optional 2.5D Steep Parallax Occlusion Mapping**

> 📖 Want to recreate this with your own custom scene? Read the complete verbatim prompts and alignment notes in **[PROMPT.md](PROMPT.md)**.

---

## Lighting Gallery

| Golden Sweep — Bell Cloche & Brass Clockwork | Raking Wall Light — Carved Clock & Plaster Relief |
| :---: | :---: |
| ![Warm golden light over crystal bell cloche and brass gears](media/screenshot-hero.png) | ![Raking warm light over carved wall pendulum clock and bricks](media/screenshot-raking-wall.png) |

### Dual-Temperature Lighting: Moonlight + Practical Brass Desk Lamp
Turn on the **Practical Brass Desk Lamp** toggle alongside the **Moonlight** preset for cool silver-blue moonlight on the left balanced against a cozy warm tungsten lamp pool over the copper oil can, bottles, and pocket watches:

![Moonlight preset with Practical Brass Desk Lamp enabled](media/screenshot-desklamp-moon.png)

---

## Quick Start

Zero build step and zero npm dependencies. Serve the folder over any local HTTP server (required for WebGL texture loading):

```bash
# Python 3
python3 -m http.server 8765 --bind 127.0.0.1

# Or Node.js
npx serve . -l 8765
```

Then open **`http://127.0.0.1:8765/`** in any WebGL2-capable browser.

### Controls & Shortcuts
- **Auto Sweep / Cursor Light**: Click the canvas or switch modes in the sidebar to aim the 3D light directly with your cursor.
- **Scroll Wheel**: Move the light closer to or further from the workbench (`Light Z-Depth`).
- **`Space`**: Pause / resume the 16-second Catmull-Rom light sweep.
- **`H`** (or `✕` / `⚙ Controls`): Collapse or expand the docked right-hand sidebar.
- **PBR Map Inspector**: Switch between `PBR Relight`, draggable `Split Compare`, `Albedo`, `Normal`, `Depth`, `Roughness`, `Metallic`, and `Shadow Mask`.

---

## Exporting Video

### 1. In-Browser WebM Capture
Click **`● Record 16s Loop`** in the sidebar to hide the UI, run one full 16-second sweep from `t = 0`, and download a 60fps WebM recording via `canvas.captureStream(60)` + `MediaRecorder`.

### 2. Lossless 60fps MP4 Export (CLI)
Requires **Node.js 22+**, **Google Chrome / Chromium**, and **`ffmpeg`**:

```bash
# Default 16s @ 60fps warm workshop sweep -> media/horologist-pbr-relight.mp4
node export-mp4.mjs

# Custom mood, duration, framerate, or practical desk lamp enabled
node export-mp4.mjs media/moonlight-lamp.mp4 --fps=60 --duration=16 --preset=moon --desklamp=1
```

Available presets: `warm`, `candle`, `studio`, `moon`, `emerald`.

You can also view or download the pre-rendered 16s 60fps MP4 directly in [`media/horologist-pbr-relight.mp4`](media/horologist-pbr-relight.mp4).

---

## Project Structure

```text
pbr-relight/
├── README.md                         # Project overview & visual showcase
├── PROMPT.md                         # Full verbatim Nano Banana 3 + Gemini prompts & guide
├── LICENSE                           # MIT License
├── .gitignore
├── index.html                        # Studio layout & controls markup
├── styles.css                        # Docked collapsible sidebar & stage styles
├── shaders.js                        # WebGL2 GLSL ES 3.00 Cook-Torrance PBR + 3-ray shadow shader
├── app.js                            # WebGL2 engine, Catmull-Rom light path, UI & WebM recorder
├── export-mp4.mjs                    # Zero-dependency headless Chrome + ffmpeg 60fps MP4 exporter
├── assets/
│   ├── albedo.png                    # Flat-lit base scene (1344×756)
│   ├── normal.png                    # Tangent-space normal map (OpenGL +X/+Y/+Z)
│   ├── depth.png                     # Grayscale Z-depth map
│   ├── roughness.png                 # Grayscale PBR roughness map
│   └── metallic.png                  # Grayscale PBR metallic mask
└── media/
    ├── preview.gif                   # Looping GitHub README preview animation
    ├── horologist-pbr-relight.mp4    # Pre-rendered 16s 60fps MP4 (1344×756)
    ├── screenshot-studio-split.png   # Studio UI + Flat Albedo vs. PBR Relight split view
    ├── screenshot-pbr-maps.png       # 2×2 showcase of Normal, Depth, Roughness & Metallic maps
    ├── screenshot-hero.png           # Warm golden sweep on glass bell cloche & pocket watches
    ├── screenshot-raking-wall.png    # Raking light on wall pendulum clock & brick/plaster wall
    └── screenshot-desklamp-moon.png  # Moonlight + Practical Brass Desk Lamp dual-light render
```

---

## License

[MIT](LICENSE)

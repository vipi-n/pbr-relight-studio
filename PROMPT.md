# Full Generation Prompts & Workflow Guide

This document contains the exact prompts, technical parameters, and post-processing steps used to create the **Horologist's Workbench 2.5D PBR Relighting Studio** with **Nano Banana 3** (image + PBR map generation) and **Gemini** (WebGL2 Cook-Torrance PBR shader, shadow raymarcher, studio UI, and 60fps video exporter).

---

## Workflow Overview

```text
1. Generate Flat-Lit Base Image (Albedo)        [Nano Banana 3 — Text-to-Image]
         │
         ├──► 2a. Tangent-Space Normal Map      [Nano Banana 3 — Image-to-Image]
         ├──► 2b. Grayscale Z-Depth Map         [Nano Banana 3 — Image-to-Image]
         ├──► 2c. Grayscale PBR Roughness Map   [Nano Banana 3 — Image-to-Image]
         └──► 2d. Grayscale PBR Metallic Map    [Nano Banana 3 — Image-to-Image]
         │
3. Verify Pixel Alignment (dx=0, dy=0) & Fix Normal Polarity   [ffmpeg + Node]
         │
4. Build Real-Time WebGL2 PBR + Shadow Raymarching Studio      [Gemini]
         │
5. Interactive Cursor Relighting & 60fps Lossless MP4 Export   [Chrome + ffmpeg]
```

> **Why this works so well:** Rather than asking an AI video model to hallucinate frame-by-frame lighting, Nano Banana 3 generates physically consistent surface geometry and material properties from a single scene. A real-time GPU shader then computes exact Cook-Torrance PBR reflections and heightfield raymarched shadows at 60fps.

---

## Step 1 — Base Scene Prompt (Flat-Lit Albedo)

### Key Design Principles for a Clean Relighting Albedo
- **Flat, even, diffuse lighting** — Strong baked sunlight, deep shadows, glowing practical lamps, or vignette will fight against dynamic relighting.
- **Deep depth of field (`f/11`, zero bokeh)** — Blurred backgrounds create fuzzy normals and broken shadow edges. Everything from foreground edge to back wall must be razor sharp.
- **Rich material contrast** — Mix bare metals (brass, copper, steel), glossy dielectrics (glass domes, vials, enamel dials), satin organics (wood grain, embossed leather), and ultra-matte rough textures (brick mortar, cracked plaster, velvet) so the shader's BRDF shines across every zone.
- **Strong 3D depth separation** — Arrange distinct foreground, midground, and recessed background layers so depth-map raymarching casts dramatic parallax shadows.

### Exact Prompt (16:9 Aspect Ratio)

```text
Generate a photorealistic 16:9 widescreen image (aspect ratio 16:9).

Subject: A straight-on, eye-level front view of an antique master watchmaker and horologist's workbench set against a weathered aged stone, exposed red brick, and cracked plaster workshop wall.

Exact composition (well-balanced focal zones across the full frame):
- Far left foreground/midground: A detailed antique brass armillary sphere resting beside a stack of embossed dark-brown leather horology books with gold tooling; mounted on the wall above is an ornate carved-wood antique pendulum clock with a white enamel dial and brass hands.
- Center-left: A clear glass bell jar cloche on a dark wooden base enclosing an intricate brass mechanical clockwork mechanism, next to a brass magnifying glass and polished steel calipers lying on the heavily grained walnut workbench.
- Center: An open velvet-lined wooden watchmaker's tray displaying ornate gold and silver pocket watches, tiny interlocking brass gears, escapement wheels, and miniature screwdrivers scattered neatly across the textured wood surface.
- Center-right: A hammered copper oil can, two faceted emerald-green and amber glass apothecary oil vials, a small glazed ceramic dish, and an antique brass desk lamp (completely switched OFF, unlit).
- Right side: Wooden shelves and a wall rack holding antique horology tools, coiled brass clock springs, glass specimen jars, and two vintage framed technical clockwork blueprint drawings mounted on the rough exposed brick and cracked stucco wall.

CRITICAL technical requirements for PBR relighting albedo texture:
- Perfectly EVEN, FLAT, SOFT, DIFFUSE ambient lighting across the entire scene (like an overcast softbox).
- NO harsh directional shadows, NO strong sunlight beams, NO glowing/lit lamps, NO dramatic dark vignette, NO lens flare.
- Deep depth of field (f/11) so EVERYTHING from foreground workbench edge to background brick wall is in razor-sharp crisp focus with ZERO background blur or bokeh.
- Rich, crisp micro-textures everywhere: brick mortar, peeling plaster, carved wood grain, leather pores, brushed brass, polished copper, glass reflections, metallic gears.
- Photorealistic, cinematic detail, 16:9 landscape aspect ratio.
```

---

## Step 2 — Pixel-Aligned PBR Texture Map Prompts (Image-to-Image)

For each of the 4 prompts below, pass the generated **Albedo image (`assets/albedo.png`) as the exact reference image** and request a 16:9 output with zero cropping, shifting, or added/removed props.

---

### 2a. Tangent-Space Normal Map (`assets/normal.png`)

```text
Edit/convert the reference image into a PIXEL-PERFECT ALIGNED tangent-space RGB NORMAL MAP (16:9 widescreen, exact same camera angle, framing, and object positions—ZERO shifting, cropping, resizing, or altering of any object).

Technical specification for the Tangent-Space Normal Map:
- Standard OpenGL tangent-space normal map color encoding:
  - Flat surfaces facing straight toward the camera = periwinkle lavender-blue RGB(128, 128, 255).
  - Surfaces angled RIGHT (+X) = pinkish-red tint (high R).
  - Surfaces angled LEFT (-X) = cyan/blue-green tint (low R).
  - Surfaces angled UP (+Y) = bright green/aqua tint (high G).
  - Surfaces angled DOWN (-Y) = purple/magenta tint (low G).
- Preserve EVERY fine geometric surface normal from the reference image:
  - Every exposed brick, mortar recess, and raised peeling plaster edge on the wall.
  - Carved woodwork, moldings, pediment, and glass curvature on the wall pendulum clock.
  - Spherical/cylindrical curvature of the brass armillary sphere, curved dome of the glass bell cloche, rounded brass desk lamp shade, hammered copper oil can, cylindrical glass bottles, and glazed ceramic dish.
  - Sharp edges of the leather books, embossed spine ribs, intricate clockwork gears, pocket watches, magnifying glass, steel calipers, screwdriver shafts, and workbench wood grain/planks/chipped front edge.
  - Wooden tool rack planks, tools, coiled clock spring, glass jars, and framed blueprint borders.
- Pure technical normal map ONLY: no original scene colors, no text, no shadows, no photographic lighting.
```

> **Important Polarity Check:** Always inspect a convex rounded object (like the glass bell cloche or lamp shade) in your generated normal map before feeding it to your shader:
> - **Top** should be green (`+Y`), **bottom** purple/magenta (`-Y`).
> - **Right side** should be pinkish-red (`+X`), **left side** cyan (`-X`).
>
> In our run, Nano Banana maintained exact pixel alignment and accurate `+Y / -Y / +Z`, but inverted horizontal X (left side pinkish-red, right side cyan). Inverting the Red channel cleanly converts it to strict OpenGL tangent space without affecting alignment:
> ```bash
> ffmpeg -y -i raw_normal.jpg -vf "lutrgb=r=negval" assets/normal.png
> ```

---

### 2b. Grayscale Z-Depth Map (`assets/depth.png`)

```text
Edit/convert the reference image into a PIXEL-PERFECT ALIGNED grayscale Z-DEPTH MAP (16:9 widescreen, exact same camera angle, framing, and object positions—ZERO shifting, cropping, resizing, or altering of any object).

Technical specification for the Grayscale Depth Map:
- Pure monochrome grayscale (black to white) encoding camera distance:
  - BRIGHT WHITE (240-255) = CLOSEST to the camera: the front edge of the wooden workbench, magnifying glass, steel calipers, scattered small gears, screwdriver block, ceramic dish.
  - LIGHT-TO-MEDIUM GRAY (150-220) = MIDGROUND workbench objects with smooth 3D volume gradients: brass armillary sphere, stacked leather books, glass bell cloche and clockwork inside, open pocket-watch box, copper oil can, green & amber vials, antique brass desk lamp (note the lamp shade extends forward closer to the camera than its base!).
  - Smooth continuous depth gradient across the flat workbench tabletop receding from bright white at the front edge to medium-dark gray where the tabletop meets the wall.
  - DARK-MEDIUM GRAY (75-130) = wall-mounted protruding objects: the carved wall pendulum clock (protruding strongly forward from the wall), the wooden tool rack with tools and coiled spring on the right, and slightly raised framed blueprints.
  - DARK GRAY TO NEAR-BLACK (15-55) = the recessed background brick and cracked plaster wall (with raised plaster slightly lighter than deeper exposed brick areas).
- Clean, crisp silhouette edges around every object so 3D raymarched shadows cast cleanly.
- Pure technical grayscale depth map ONLY: no original colors, no surface texture noise or lighting shading (flat smooth depth values per surface), no text.
```

---

### 2c. Grayscale PBR Roughness Map (`assets/roughness.png`)

```text
Edit/convert the reference image into a PIXEL-PERFECT ALIGNED grayscale PBR ROUGHNESS MAP (16:9 widescreen, exact same camera angle, framing, and object positions—ZERO shifting, cropping, resizing, or altering of any object).

Technical specification for the Grayscale PBR Roughness Map:
- Pure monochrome grayscale where BLACK = mirror-smooth / glossy and WHITE = completely rough / matte:
  - VERY DARK / NEAR-BLACK (15-45, very glossy): the clear glass bell jar dome, glass door of the wall pendulum clock, magnifying glass lens, emerald-green and amber glass bottles, glass specimen jars on the right rack, glazed ceramic dish, polished gold and silver pocket watch cases & faces, steel calipers, polished steel screwdriver shafts.
  - DARK-TO-MEDIUM GRAY (60-110, brushed metal / satin / varnished): brass armillary sphere, brass clockwork gears inside the cloche, scattered brass gears, hammered copper oil can, brass desk lamp shade and arm, brass clock pendulum, metal files/pliers/coiled spring on the right rack, varnished wood of the wall clock and watch box exterior.
  - MEDIUM-LIGHT GRAY (145-190, worn satin-matte): weathered wooden workbench surface (with subtle wood-grain roughness variation), worn embossed leather book covers, wooden tool rack planks, wooden picture frames.
  - BRIGHT LIGHT GRAY TO WHITE (215-250, completely matte/rough): rough exposed red bricks, mortar, cracked peeling plaster wall, dark velvet interior lining of the open pocket-watch box, matte paper blueprints.
- Pure technical grayscale roughness map ONLY: flat material-based roughness values with no baked directional lighting or cast shadows, no original colors.
```

---

### 2d. Grayscale PBR Metallic Map (`assets/metallic.png`)

```text
Edit/convert the reference image into a PIXEL-PERFECT ALIGNED grayscale PBR METALLIC (METALNESS) MAP (16:9 widescreen, exact same camera angle, framing, and object positions—ZERO shifting, cropping, resizing, or altering of any object).

Technical specification for the Grayscale PBR Metallic Map:
- Pure high-contrast monochrome mask where WHITE (255) = bare conductive metal and BLACK (0) = non-metal (dielectric):
  - PURE WHITE (235-255, metallic): the entire brass armillary sphere, the brass clockwork gears and frame inside the glass cloche, brass clock pendulum and dial bezel/hands, magnifying glass brass rim and handle (NOT the glass lens), steel calipers, gold and silver pocket watch cases and chains, all scattered brass gears on the table, metal screwdriver shafts, hammered copper oil can, the entire antique brass desk lamp (shade, joints, arm, base), metal blades of the files/pliers/tools and coiled steel clock spring and brass gears inside jars on the right tool rack.
  - PURE BLACK (0-10, non-metallic dielectric): the entire brick and cracked plaster wall, the wooden workbench, the wooden body and glass door of the wall clock, the leather books, the glass bell jar dome (glass is NOT metallic, keep glass transparent/black except the brass clockwork visible inside!), the emerald and amber glass bottles, the wooden watch box and velvet lining, the ceramic dish, the wooden tool rack and wooden tool handles, the framed paper blueprints.
- Pure clean technical metallic mask ONLY: crisp edges, no original colors, no directional shadows.
```

> **PBR Tip:** Explicitly reminding the image model that **glass is dielectric (black in Metallic, near-black in Roughness)** while **metal inside glass stays white in Metallic** is what gives the crystal bell cloche its realistic white dielectric glass reflection over the warm golden metallic gears inside.

---

## Step 3 — Pixel Alignment & Asset Normalization

All 5 generated outputs (`1344×756`, 16:9) were converted to lossless PNGs and checked at native 1:1 resolution using gradient edge cross-correlation (`dx=0, dy=0` verified across all 4 maps):

```bash
# Convert to clean lossless PNGs & invert Normal map Red channel to OpenGL +X
ffmpeg -y -i albedo_raw.jpg assets/albedo.png
ffmpeg -y -i normal_raw.jpg -vf "lutrgb=r=negval" assets/normal.png
ffmpeg -y -i depth_raw.jpg -vf "format=gray" assets/depth.png
ffmpeg -y -i roughness_raw.jpg -vf "format=gray" assets/roughness.png
ffmpeg -y -i metallic_raw.jpg -vf "format=gray" assets/metallic.png
```

---

## Step 4 — WebGL2 PBR Relighting Studio Prompt (Gemini)

Use a prompt like the following to generate or customize the WebGL2 relighting engine from your 5 maps:

```text
Build a zero-dependency interactive WebGL2 (GLSL ES 3.00) 2.5D PBR Relighting Studio web app that loads 5 pixel-aligned textures:
- assets/albedo.png
- assets/normal.png (OpenGL tangent space: +X right, +Y up, +Z out)
- assets/depth.png (grayscale: white=close, black=far)
- assets/roughness.png (grayscale: black=glossy, white=matte)
- assets/metallic.png (grayscale: white=metal, black=dielectric)

Rendering & Shader Requirements:
1. Reconstruct 3D world position from UV + aspect ratio + depth * uDepthScale, using a perspective camera at (0, 0, 2.25) so specular half-vectors and Fresnel reflections respond accurately across the wide 16:9 frame.
2. Perform all lighting math in linear color space (sRGB -> linear on albedo, ACES Filmic tone mapping + linear -> sRGB at output).
3. Implement Cook-Torrance PBR (GGX normal distribution, Smith geometry shadowing, Schlick Fresnel) with:
   - Broad secondary metallic bounce lobe so curved brass/copper gleams realistically in dark rooms instead of turning black outside pinpoint highlights.
   - Dielectric clearcoat lobe on smooth glass surfaces (low roughness, non-metallic).
   - 8-tap screen-space depth-cavity AO + hemisphere ambient fill + subtle environment Fresnel reflection.
4. Implement 3-ray area-light soft shadow raymarching across the depth map (44 steps per ray, Interleaved Gradient Noise jitter to eliminate banding, normal-aware slope bias to avoid self-shadowing, and contact-hardening penumbrae that stay crisp near contact and soften on the distant wall).
5. Include an optional toggleable Practical Brass Desk Lamp spotlight emanating from under the desk lamp shade, with its warm inner bulb glow masked strictly to downward-facing inner shade normals (N.y < -0.12) so the brass hood never washes out.
6. Include optional steep Parallax Occlusion Mapping (default 0% for static camera).

UI & Features:
- Docked collapsible right-hand sidebar (never overlaps the canvas; toggle with button or H key).
- Auto Sweep mode: seamless 16-second Catmull-Rom spline touring every material focal zone with varying Z-depth.
- Cursor Light mode: move mouse to aim the 3D point light (normal arrow cursor, scroll wheel adjusts Z-depth).
- 5 light mood presets (Workshop, Candle, Studio, Moonlight, Alchemy) + custom color picker.
- PBR Map Inspector (PBR Relight, draggable Split Compare against Flat Albedo, Albedo, Normal, Depth, Roughness, Metallic, Shadow Mask).
- Built-in 16s WebM canvas recorder + a deterministic Node.js + headless Chrome + ffmpeg script (export-mp4.mjs) that exports a lossless 60fps MP4 via window.PBR_STUDIO.renderAt(t).
```

---

## Step 5 — Ideas for Adapting This Workflow to Other Scenes

Scenes with **rich depth layers + high material contrast + flat ambient lighting** work best:
- **Vintage Analog Synth Studio** — brushed aluminum faceplates, chrome knobs, dark glossy vinyl records, walnut side panels, acoustic foam & exposed brick wall.
- **Medieval Alchemist / Apothecary Shelf** — faceted glass potion flasks, hammered pewter scales, carved oak shelves, wax-sealed parchment scrolls, mossy stone masonry.
- **Classic Camera & Darkroom Collector Desk** — anodized black metal SLR bodies, multi-coated curved glass lenses, chrome dials, leather straps, wooden bellows camera, concrete wall.
- **Antique Botanical & Mineral Cabinet** — polished quartz & pyrite crystals, glass display domes, brass microscope, matte parchment specimens, dark oak drawers.

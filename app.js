(() => {
  'use strict';

  const canvas = document.getElementById('gl-canvas');
  const gl = canvas.getContext('webgl2', {
    antialias: false,
    alpha: false,
    preserveDrawingBuffer: true,
    powerPreference: 'high-performance'
  });

  if (!gl) {
    alert('WebGL2 is required to run the PBR Relighting Studio.');
    return;
  }

  // ---- URL parameters for automation / clean capture ----
  const params = new URLSearchParams(window.location.search);
  const initialHudHidden = params.get('hud') === '0';
  const fixedTimeParam = params.has('t') ? parseFloat(params.get('t')) : null;
  const initialViewParam = params.get('view');

  // ---- Light Color Presets ----
  const PRESETS = {
    warm:    { hex: '#ffd394', ambient: 0.095, intensity: 4.0 },
    candle:  { hex: '#ffa24c', ambient: 0.075, intensity: 4.4 },
    studio:  { hex: '#fff6eb', ambient: 0.115, intensity: 3.7 },
    moon:    { hex: '#94c4ff', ambient: 0.085, intensity: 3.8 },
    emerald: { hex: '#7ff2d1', ambient: 0.085, intensity: 4.0 }
  };

  // ---- Application State ----
  const LOOP_DURATION = 16.0; // seconds for a full cinematic tour of the workbench

  const state = {
    mode: 'sweep', // 'sweep' | 'mouse'
    playing: fixedTimeParam === null,
    sweepTime: fixedTimeParam !== null ? fixedTimeParam : 0.0,
    speed: 1.0,
    lightUV: [0.50, 0.34],
    lightZ: 0.56,
    baseLightZ: 0.56,
    lightHex: '#ffd394',
    intensity: 4.0,
    falloff: 1.42,
    ambient: 0.095,
    shadowStrength: 0.90,
    shadowSoftness: 1.15,
    normalStrength: 1.15,
    specularBoost: 1.25,
    roughnessScale: 0.92,
    depthScale: 0.46,
    parallax: 0.0,
    deskLamp: false,
    showLightOrb: false,
    viewMode: 0,
    splitX: 0.5,
    mouseNorm: [0.0, 0.0],
    smoothCam: [0.0, 0.0],
    pointerInside: false,
    recording: false
  };

  if (initialViewParam !== null) {
    const viewMap = { pbr: 0, albedo: 1, normal: 2, depth: 3, roughness: 4, metallic: 5, shadow: 6, split: 7 };
    if (initialViewParam in viewMap) state.viewMode = viewMap[initialViewParam];
  }

  // ---- Choreographed 16s Catmull-Rom Light Tour Waypoints ----
  // Coordinates: [u (0=left,1=right), v (0=bottom,1=top), zOffset relative to baseLightZ]
  // Visits every signature material zone of the horologist's workbench cleanly!
  const WAYPOINTS = [
    [0.50, 0.28,  0.14], // 0: Center pocket watches & scattered brass gears (close foreground glow)
    [0.64, 0.32,  0.04], // 1: Copper oil can, emerald/amber glass bottles & screwdriver block
    [0.74, 0.46,  0.08], // 2: Brass desk lamp shade & ceramic dish
    [0.88, 0.48, -0.02], // 3: Right wooden tool rack, glass jars & coiled steel spring
    [0.82, 0.78, -0.16], // 4: Framed technical blueprints & raw exposed red brick wall (raking light!)
    [0.54, 0.72, -0.20], // 5: Cracked peeling plaster ridge across upper wall (high normal relief!)
    [0.24, 0.72, -0.08], // 6: Carved antique wall pendulum clock & porcelain dial / glass door
    [0.10, 0.44,  0.06], // 7: Antique brass armillary sphere & stacked embossed leather books
    [0.26, 0.22,  0.18], // 8: Magnifying glass & steel calipers on foreground walnut workbench
    [0.35, 0.46,  0.10]  // 9: Crystal glass bell cloche & intricate brass clockwork gears -> back to watches
  ];

  function catmullRom(p0, p1, p2, p3, t) {
    const t2 = t * t;
    const t3 = t2 * t;
    return 0.5 * (
      (2 * p1) +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3
    );
  }

  function sampleSweepPath(timeSec) {
    const n = WAYPOINTS.length;
    const u = (((timeSec % LOOP_DURATION) + LOOP_DURATION) % LOOP_DURATION) / LOOP_DURATION;
    const scaled = u * n;
    const i1 = Math.floor(scaled) % n;
    const i0 = (i1 - 1 + n) % n;
    const i2 = (i1 + 1) % n;
    const i3 = (i1 + 2) % n;
    const localT = scaled - Math.floor(scaled);

    const x = catmullRom(WAYPOINTS[i0][0], WAYPOINTS[i1][0], WAYPOINTS[i2][0], WAYPOINTS[i3][0], localT);
    const y = catmullRom(WAYPOINTS[i0][1], WAYPOINTS[i1][1], WAYPOINTS[i2][1], WAYPOINTS[i3][1], localT);
    const dz = catmullRom(WAYPOINTS[i0][2], WAYPOINTS[i1][2], WAYPOINTS[i2][2], WAYPOINTS[i3][2], localT);

    return {
      x: Math.max(0.03, Math.min(0.97, x)),
      y: Math.max(0.06, Math.min(0.94, y)),
      z: Math.max(0.20, state.baseLightZ + dz)
    };
  }

  // ---- Hex Color -> Linear RGB ----
  function hexToLinearRGB(hex) {
    const clean = hex.replace('#', '');
    const r = parseInt(clean.slice(0, 2), 16) / 255;
    const g = parseInt(clean.slice(2, 4), 16) / 255;
    const b = parseInt(clean.slice(4, 6), 16) / 255;
    return [Math.pow(r, 2.2), Math.pow(g, 2.2), Math.pow(b, 2.2)];
  }

  // ---- WebGL2 Shader Compilation ----
  function compileShader(type, source) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, source);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh);
      console.error('Shader compile error:', log);
      throw new Error(log);
    }
    return sh;
  }

  function createProgram(vsSrc, fsSrc) {
    const vs = compileShader(gl.VERTEX_SHADER, vsSrc);
    const fs = compileShader(gl.FRAGMENT_SHADER, fsSrc);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog);
      console.error('Program link error:', log);
      throw new Error(log);
    }
    return prog;
  }

  const program = createProgram(window.PBR_SHADERS.vertex, window.PBR_SHADERS.fragment);
  gl.useProgram(program);

  const U = {};
  [
    'uAlbedo', 'uNormal', 'uDepth', 'uRoughness', 'uMetallic',
    'uResolution', 'uLightPosUVZ', 'uLightColor', 'uLightIntensity',
    'uLightFalloff', 'uAmbient', 'uShadowStrength', 'uShadowSoftness',
    'uNormalStrength', 'uSpecularBoost', 'uRoughnessScale', 'uDepthScale',
    'uParallax', 'uCameraOffset', 'uViewMode', 'uSplitX',
    'uDeskLamp', 'uShowLightOrb'
  ].forEach((name) => {
    U[name] = gl.getUniformLocation(program, name);
  });

  // ---- Texture Loader ----
  const ASSETS = [
    { unit: 0, uniform: 'uAlbedo',    url: 'assets/albedo.png' },
    { unit: 1, uniform: 'uNormal',    url: 'assets/normal.png' },
    { unit: 2, uniform: 'uDepth',     url: 'assets/depth.png' },
    { unit: 3, uniform: 'uRoughness', url: 'assets/roughness.png' },
    { unit: 4, uniform: 'uMetallic',  url: 'assets/metallic.png' }
  ];

  function loadTexture(item) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const tex = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0 + item.unit);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.uniform1i(U[item.uniform], item.unit);
        resolve({ img, tex });
      };
      img.onerror = (err) => reject(new Error(`Failed to load ${item.url}: ${err}`));
      img.src = item.url;
    });
  }

  // ---- UI Wiring ----
  const hudToggleBtn = document.getElementById('hud-toggle-btn');
  const collapseBtn = document.getElementById('collapse-btn');
  const playPauseBtn = document.getElementById('play-pause-btn');
  const recordBtn = document.getElementById('record-btn');
  const recPill = document.getElementById('rec-pill');
  const recText = document.getElementById('rec-text');
  const splitDivider = document.getElementById('split-divider');
  const hintText = document.getElementById('hint-text');

  function setHudOpen(open) {
    document.body.classList.toggle('hud-open', open);
    document.body.classList.toggle('hud-hidden', !open);
  }
  setHudOpen(!initialHudHidden);

  hudToggleBtn.addEventListener('click', () => setHudOpen(true));
  collapseBtn.addEventListener('click', () => setHudOpen(false));
  window.addEventListener('keydown', (e) => {
    if (e.key === 'h' || e.key === 'H') {
      setHudOpen(document.body.classList.contains('hud-hidden'));
    } else if (e.code === 'Space' && e.target.tagName !== 'INPUT' && e.target.tagName !== 'BUTTON') {
      e.preventDefault();
      state.playing = !state.playing;
      syncPlayButton();
    }
  });

  function syncPlayButton() {
    playPauseBtn.textContent = state.playing ? '⏸ Pause Sweep' : '▶ Resume Sweep';
  }

  function setMode(mode) {
    state.mode = mode;
    document.querySelectorAll('#mode-buttons button').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === mode);
    });
    hintText.textContent = mode === 'sweep'
      ? 'Auto Sweep active · Click canvas to switch to Cursor light · Space = Pause · H = Hide UI'
      : 'Cursor Light active · Move mouse over workbench · Scroll wheel = Light Z-Depth · H = Hide UI';
  }

  document.querySelectorAll('#mode-buttons button').forEach((btn) => {
    btn.addEventListener('click', () => setMode(btn.dataset.mode));
  });

  playPauseBtn.addEventListener('click', () => {
    if (state.mode !== 'sweep') setMode('sweep');
    state.playing = !state.playing;
    syncPlayButton();
  });

  // Presets
  const lightColorInput = document.getElementById('light-color');
  const ctrlIntensity = document.getElementById('ctrl-intensity');
  const ctrlAmbient = document.getElementById('ctrl-ambient');

  function applyPreset(key) {
    const p = PRESETS[key];
    if (!p) return;
    state.lightHex = p.hex;
    state.intensity = p.intensity;
    state.ambient = p.ambient;
    lightColorInput.value = p.hex;
    ctrlIntensity.value = p.intensity;
    ctrlAmbient.value = p.ambient;
    document.getElementById('val-intensity').textContent = p.intensity.toFixed(1);
    document.getElementById('val-ambient').textContent = p.ambient.toFixed(2);
    document.querySelectorAll('#preset-buttons button').forEach((b) => {
      b.classList.toggle('active', b.dataset.preset === key);
    });
  }

  document.querySelectorAll('#preset-buttons button').forEach((btn) => {
    btn.addEventListener('click', () => applyPreset(btn.dataset.preset));
  });

  lightColorInput.addEventListener('input', (e) => {
    state.lightHex = e.target.value;
    document.querySelectorAll('#preset-buttons button').forEach((b) => b.classList.remove('active'));
  });

  // Sliders helper
  function bindSlider(id, valId, prop, fmt = (v) => v.toFixed(2), onChange = null) {
    const el = document.getElementById(id);
    const valEl = document.getElementById(valId);
    el.addEventListener('input', () => {
      const v = parseFloat(el.value);
      state[prop] = v;
      valEl.textContent = fmt(v);
      if (onChange) onChange(v);
    });
  }

  bindSlider('ctrl-intensity', 'val-intensity', 'intensity', (v) => v.toFixed(1));
  bindSlider('ctrl-lightz', 'val-lightz', 'baseLightZ', (v) => v.toFixed(2), (v) => {
    state.lightZ = v;
  });
  bindSlider('ctrl-falloff', 'val-falloff', 'falloff', (v) => v.toFixed(2));
  bindSlider('ctrl-ambient', 'val-ambient', 'ambient', (v) => v.toFixed(2));
  bindSlider('ctrl-shadow', 'val-shadow', 'shadowStrength', (v) => v.toFixed(2));
  bindSlider('ctrl-softness', 'val-softness', 'shadowSoftness', (v) => v.toFixed(2));
  bindSlider('ctrl-normal', 'val-normal', 'normalStrength', (v) => v.toFixed(2));
  bindSlider('ctrl-spec', 'val-spec', 'specularBoost', (v) => v.toFixed(2));
  bindSlider('ctrl-rough', 'val-rough', 'roughnessScale', (v) => v.toFixed(2));
  bindSlider('ctrl-depth', 'val-depth', 'depthScale', (v) => v.toFixed(2));
  bindSlider('ctrl-parallax', 'val-parallax', 'parallax', (v) => v.toFixed(2));
  bindSlider('ctrl-speed', 'val-speed', 'speed', (v) => `${v.toFixed(2)}×`);

  document.getElementById('ctrl-desklamp').addEventListener('change', (e) => {
    state.deskLamp = e.target.checked;
  });
  document.getElementById('ctrl-lightorb').addEventListener('change', (e) => {
    state.showLightOrb = e.target.checked;
  });

  // View Modes
  const stageWrapper = document.getElementById('stage-wrapper');

  function updateSplitDividerPos() {
    const rect = canvas.getBoundingClientRect();
    const stageRect = stageWrapper.getBoundingClientRect();
    splitDivider.style.left = `${(rect.left - stageRect.left) + rect.width * state.splitX}px`;
    splitDivider.style.top = `${rect.top - stageRect.top}px`;
    splitDivider.style.height = `${rect.height}px`;
    splitDivider.style.bottom = 'auto';
  }

  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => {
      if (state.viewMode === 7) updateSplitDividerPos();
    });
    ro.observe(canvas);
    ro.observe(stageWrapper);
  }

  function setViewMode(v) {
    state.viewMode = v;
    document.querySelectorAll('#view-buttons button').forEach((b) => {
      b.classList.toggle('active', parseInt(b.dataset.view, 10) === v);
    });
    splitDivider.classList.toggle('hidden', v !== 7);
    if (v === 7) updateSplitDividerPos();
  }

  document.querySelectorAll('#view-buttons button').forEach((btn) => {
    btn.addEventListener('click', () => setViewMode(parseInt(btn.dataset.view, 10)));
  });
  setViewMode(state.viewMode);

  // Split divider dragging
  let draggingSplit = false;
  splitDivider.querySelector('.split-knob').addEventListener('pointerdown', (e) => {
    draggingSplit = true;
    e.stopPropagation();
  });
  window.addEventListener('pointerup', () => { draggingSplit = false; });
  window.addEventListener('resize', () => {
    if (state.viewMode === 7) updateSplitDividerPos();
  });

  // Canvas pointer interactions
  function updateLightFromPointer(e) {
    const rect = canvas.getBoundingClientRect();
    const u = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const v = Math.max(0, Math.min(1, 1 - (e.clientY - rect.top) / rect.height));
    state.mouseNorm = [(u - 0.5) * 2, (v - 0.5) * 2];
    if (draggingSplit && state.viewMode === 7) {
      state.splitX = Math.max(0.02, Math.min(0.98, u));
      updateSplitDividerPos();
      return;
    }
    if (state.mode === 'mouse') {
      state.lightUV = [u, v];
    }
  }

  canvas.addEventListener('pointermove', (e) => {
    state.pointerInside = true;
    updateLightFromPointer(e);
  });
  canvas.addEventListener('pointerdown', (e) => {
    if (draggingSplit) return;
    if (state.mode === 'sweep') {
      setMode('mouse');
    }
    updateLightFromPointer(e);
  });
  window.addEventListener('pointermove', (e) => {
    if (draggingSplit) updateLightFromPointer(e);
  });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const delta = -Math.sign(e.deltaY) * 0.04;
    state.baseLightZ = Math.max(0.18, Math.min(1.35, state.baseLightZ + delta));
    state.lightZ = state.baseLightZ;
    document.getElementById('ctrl-lightz').value = state.baseLightZ;
    document.getElementById('val-lightz').textContent = state.baseLightZ.toFixed(2);
  }, { passive: false });

  // ---- Built-in 16s WebM Video Recorder ----
  let mediaRecorder = null;
  let recordedChunks = [];
  let recordStartTime = 0;

  function startRecordingLoop() {
    if (state.recording) {
      stopRecordingLoop();
      return;
    }
    if (!canvas.captureStream || typeof MediaRecorder === 'undefined') {
      alert('MediaRecorder / canvas.captureStream is not supported in this browser.');
      return;
    }

    const mimeCandidates = [
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm'
    ];
    const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';

    const stream = canvas.captureStream(60);
    recordedChunks = [];
    mediaRecorder = new MediaRecorder(stream, {
      mimeType: mimeType || undefined,
      videoBitsPerSecond: 14_000_000
    });

    mediaRecorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) recordedChunks.push(ev.data);
    };

    mediaRecorder.onstop = () => {
      const blob = new Blob(recordedChunks, { type: mimeType || 'video/webm' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'horologist-pbr-relight-16s.webm';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    };

    setMode('sweep');
    state.playing = true;
    state.sweepTime = 0.0;
    state.speed = 1.0;
    state.recording = true;
    recordStartTime = performance.now();
    syncPlayButton();

    recordBtn.classList.add('recording');
    recordBtn.textContent = '■ Stop Recording';
    recPill.classList.remove('hidden');
    setHudOpen(false);
    mediaRecorder.start(200);
  }

  function stopRecordingLoop() {
    if (!state.recording) return;
    state.recording = false;
    recordBtn.classList.remove('recording');
    recordBtn.textContent = '● Record 16s Loop';
    recPill.classList.add('hidden');
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      mediaRecorder.stop();
    }
  }

  recordBtn.addEventListener('click', startRecordingLoop);

  // ---- Deterministic Frame Render API (for offline MP4 export & verification) ----
  function renderFrame() {
    gl.viewport(0, 0, canvas.width, canvas.height);

    let lx, ly, lz;
    if (state.mode === 'sweep') {
      const pt = sampleSweepPath(state.sweepTime);
      lx = pt.x;
      ly = pt.y;
      lz = pt.z;
    } else {
      lx = state.lightUV[0];
      ly = state.lightUV[1];
      lz = state.lightZ;
    }

    const linColor = hexToLinearRGB(state.lightHex);

    gl.uniform2f(U.uResolution, canvas.width, canvas.height);
    gl.uniform3f(U.uLightPosUVZ, lx, ly, lz);
    gl.uniform3f(U.uLightColor, linColor[0], linColor[1], linColor[2]);
    gl.uniform1f(U.uLightIntensity, state.intensity);
    gl.uniform1f(U.uLightFalloff, state.falloff);
    gl.uniform1f(U.uAmbient, state.ambient);
    gl.uniform1f(U.uShadowStrength, state.shadowStrength);
    gl.uniform1f(U.uShadowSoftness, state.shadowSoftness);
    gl.uniform1f(U.uNormalStrength, state.normalStrength);
    gl.uniform1f(U.uSpecularBoost, state.specularBoost);
    gl.uniform1f(U.uRoughnessScale, state.roughnessScale);
    gl.uniform1f(U.uDepthScale, state.depthScale);
    gl.uniform1f(U.uParallax, state.parallax);
    gl.uniform2f(U.uCameraOffset, state.smoothCam[0], state.smoothCam[1]);
    gl.uniform1i(U.uViewMode, state.viewMode);
    gl.uniform1f(U.uSplitX, state.splitX);
    gl.uniform1f(U.uDeskLamp, state.deskLamp ? 1.0 : 0.0);
    gl.uniform1f(U.uShowLightOrb, state.showLightOrb ? 1.0 : 0.0);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // Expose programmatic hook for crisp deterministic frame capture
  window.PBR_STUDIO = {
    state,
    LOOP_DURATION,
    ready: false,
    renderAt(timeSec) {
      state.mode = 'sweep';
      state.playing = false;
      state.sweepTime = timeSec;
      renderFrame();
    },
    setView(v) {
      setViewMode(v);
      renderFrame();
    },
    setPreset(k) {
      applyPreset(k);
      renderFrame();
    },
    setDeskLamp(on) {
      state.deskLamp = !!on;
      document.getElementById('ctrl-desklamp').checked = state.deskLamp;
      renderFrame();
    }
  };

  // ---- Main Animation Loop ----
  let lastTs = performance.now();
  function animate(now) {
    const dt = Math.min(0.05, (now - lastTs) / 1000);
    lastTs = now;

    if (state.mode === 'sweep' && state.playing) {
      state.sweepTime = (state.sweepTime + dt * state.speed) % LOOP_DURATION;
    }

    if (state.recording) {
      const elapsed = (now - recordStartTime) / 1000;
      recText.textContent = `Recording 16s Loop… ${Math.min(elapsed, LOOP_DURATION).toFixed(1)}s`;
      if (elapsed >= LOOP_DURATION) {
        stopRecordingLoop();
      }
    }

    // Smooth camera offset for optional 2.5D parallax
    const targetCamX = state.mode === 'mouse'
      ? state.mouseNorm[0]
      : Math.sin((state.sweepTime / LOOP_DURATION) * Math.PI * 2) * 0.55;
    const targetCamY = state.mode === 'mouse'
      ? state.mouseNorm[1]
      : Math.cos((state.sweepTime / LOOP_DURATION) * Math.PI * 2) * 0.35;
    state.smoothCam[0] += (targetCamX - state.smoothCam[0]) * Math.min(1, dt * 6);
    state.smoothCam[1] += (targetCamY - state.smoothCam[1]) * Math.min(1, dt * 6);

    renderFrame();
    requestAnimationFrame(animate);
  }

  // ---- Boot: Load all 5 PBR maps ----
  Promise.all(ASSETS.map(loadTexture))
    .then((results) => {
      const albedoImg = results[0].img;
      canvas.width = albedoImg.naturalWidth || 1344;
      canvas.height = albedoImg.naturalHeight || 756;
      window.PBR_STUDIO.ready = true;
      const overlay = document.getElementById('loading-overlay');
      overlay.classList.add('fade-out');
      setTimeout(() => overlay.remove(), 400);
      renderFrame();
      requestAnimationFrame(animate);
    })
    .catch((err) => {
      console.error(err);
      document.getElementById('loader-status').textContent = `Error: ${err.message}`;
    });
})();

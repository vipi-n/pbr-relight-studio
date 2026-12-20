#!/usr/bin/env node
/**
 * Deterministic 60fps MP4 exporter for the 2.5D PBR Relighting Studio.
 * Zero npm dependencies: uses Node 22+ built-in WebSocket, Google Chrome headless, and ffmpeg.
 *
 * Usage:
 *   node export-mp4.mjs [output.mp4] [--fps=60] [--duration=16] [--preset=warm] [--desklamp=0]
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const args = process.argv.slice(2);
const outArg = args.find((a) => !a.startsWith('--'));
const getFlag = (name, def) => {
  const prefix = `--${name}=`;
  const hit = args.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : def;
};

const OUTPUT_PATH = path.resolve(outArg || path.join(__dirname, 'media', 'horologist-pbr-relight.mp4'));
fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
const FPS = parseInt(getFlag('fps', '60'), 10);
const DURATION = parseFloat(getFlag('duration', '16'));
const PRESET = getFlag('preset', 'warm');
const DESKLAMP = getFlag('desklamp', '0') === '1';
const TOTAL_FRAMES = Math.round(FPS * DURATION);

const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/Applications/Chromium.app/Contents/MacOS/Chromium'
];
const CHROME_BIN = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
if (!CHROME_BIN) {
  console.error('Could not find Chrome/Chromium binary.');
  process.exit(1);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml'
};

function startServer(rootDir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const fullPath = path.resolve(rootDir, rel);
      if (!fullPath.startsWith(rootDir) || !fs.existsSync(fullPath)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(fullPath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, port });
    });
  });
}

function createCDP(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 1;
    const pending = new Map();

    ws.addEventListener('open', () => {
      resolve({
        send(method, params = {}) {
          const id = nextId++;
          return new Promise((res, rej) => {
            pending.set(id, { res, rej });
            ws.send(JSON.stringify({ id, method, params }));
          });
        },
        close() {
          ws.close();
        }
      });
    });

    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
        else res(msg.result);
      }
    });

    ws.addEventListener('error', reject);
  });
}

async function waitForDevToolsPort(chromeProc) {
  return new Promise((resolve, reject) => {
    let stderrBuf = '';
    const onData = (chunk) => {
      stderrBuf += chunk.toString();
      const m = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        chromeProc.stderr.off('data', onData);
        resolve(m[1]);
      }
    };
    chromeProc.stderr.on('data', onData);
    chromeProc.once('exit', (code) => {
      reject(new Error(`Chrome exited early (${code}): ${stderrBuf}`));
    });
  });
}

async function main() {
  const { server, port } = await startServer(__dirname);
  const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'pbr-relight-chrome-'));
  let chrome = null;
  let cdp = null;

  try {
    const pageUrl = `http://127.0.0.1:${port}/?hud=0&t=0`;
    chrome = spawn(CHROME_BIN, [
      '--headless=new',
      '--no-first-run',
      '--no-default-browser-check',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--use-gl=angle',
      '--use-angle=metal',
      '--window-size=1344,756',
      '--remote-debugging-port=0',
      `--user-data-dir=${tmpProfile}`,
      pageUrl
    ], { stdio: ['ignore', 'ignore', 'pipe'] });

    const browserWs = await waitForDevToolsPort(chrome);
    const debugPort = new URL(browserWs).port;

    // Wait specifically for our page target URL
    let pageTarget = null;
    for (let i = 0; i < 60; i++) {
      const list = await fetch(`http://127.0.0.1:${debugPort}/json/list`).then((r) => r.json());
      pageTarget = list.find(
        (t) => t.type === 'page' && t.webSocketDebuggerUrl && t.url.startsWith(`http://127.0.0.1:${port}`)
      );
      if (pageTarget) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    if (!pageTarget) throw new Error('Could not find Chrome page target for PBR studio');

    cdp = await createCDP(pageTarget.webSocketDebuggerUrl);

    // Wait for all 5 PBR textures to load before starting frame capture
    let ready = false;
    for (let i = 0; i < 120; i++) {
      const res = await cdp.send('Runtime.evaluate', {
        expression: 'Boolean(window.PBR_STUDIO && window.PBR_STUDIO.ready)',
        returnByValue: true
      });
      if (res?.result?.value === true) {
        ready = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    if (!ready) {
      const diag = await cdp.send('Runtime.evaluate', {
        expression: 'document.getElementById("loader-status")?.textContent || "unknown"',
        returnByValue: true
      });
      throw new Error(`Timed out waiting for PBR_STUDIO.ready (loader: ${diag?.result?.value})`);
    }

    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1344,
      height: 756,
      deviceScaleFactor: 1,
      mobile: false
    });

    await cdp.send('Runtime.evaluate', {
      expression: `
        window.PBR_STUDIO.setPreset(${JSON.stringify(PRESET)});
        window.PBR_STUDIO.setDeskLamp(${DESKLAMP ? 'true' : 'false'});
        window.PBR_STUDIO.renderAt(0);
      `
    });

    console.log(`Rendering ${TOTAL_FRAMES} frames (${DURATION}s @ ${FPS}fps) -> ${OUTPUT_PATH}`);

    const ffmpeg = spawn('ffmpeg', [
      '-y',
      '-loglevel', 'warning',
      '-f', 'image2pipe',
      '-vcodec', 'png',
      '-r', String(FPS),
      '-i', '-',
      '-c:v', 'libx264',
      '-preset', 'medium',
      '-crf', '17',
      '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
      OUTPUT_PATH
    ], { stdio: ['pipe', 'inherit', 'inherit'] });

    const ffmpegDone = new Promise((res, rej) => {
      ffmpeg.on('exit', (code) => (code === 0 ? res() : rej(new Error(`ffmpeg exited with code ${code}`))));
    });

    const t0 = Date.now();
    for (let f = 0; f < TOTAL_FRAMES; f++) {
      const simTime = f / FPS;
      const evalRes = await cdp.send('Runtime.evaluate', {
        expression: `(() => {
          window.PBR_STUDIO.renderAt(${simTime.toFixed(6)});
          return document.getElementById('gl-canvas').toDataURL('image/png').slice(22);
        })()`,
        returnByValue: true
      });
      const b64 = evalRes?.result?.value;
      if (!b64) throw new Error(`Failed to capture frame ${f}`);
      const buf = Buffer.from(b64, 'base64');

      // Sanity-check frame 0 is real textured output, not an empty/blank canvas
      if (f === 0 && buf.length < 200_000) {
        throw new Error(`Frame 0 PNG unexpectedly small (${buf.length} bytes) — textures may not be bound!`);
      }

      if (!ffmpeg.stdin.write(buf)) {
        await new Promise((r) => ffmpeg.stdin.once('drain', r));
      }

      if ((f + 1) % 60 === 0 || f === TOTAL_FRAMES - 1) {
        const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
        const pct = (((f + 1) / TOTAL_FRAMES) * 100).toFixed(0);
        console.log(`  [${pct.padStart(3)}%] Frame ${f + 1}/${TOTAL_FRAMES} (${elapsed}s)`);
      }
    }

    ffmpeg.stdin.end();
    await ffmpegDone;

    const sizeMB = (fs.statSync(OUTPUT_PATH).size / (1024 * 1024)).toFixed(2);
    console.log(`Done! Exported ${OUTPUT_PATH} (${sizeMB} MB)`);
  } finally {
    if (cdp) try { cdp.close(); } catch {}
    if (chrome && chrome.exitCode === null) {
      const exited = new Promise((r) => chrome.once('exit', r));
      chrome.kill('SIGTERM');
      await Promise.race([exited, new Promise((r) => setTimeout(r, 3000))]);
    }
    server.close();
    try { fs.rmSync(tmpProfile, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

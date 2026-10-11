// QA (not part of the unit suite): end-to-end launch-monitor screenshot OCR.
// Synthesizes three monitor layouts with ffmpeg drawtext, runs the REAL
// tesseract.js engine fully offline (language data + core resolved from
// node_modules, cacheMethod 'none'), feeds the raw text through the
// production parser (renderer/monitor-ocr.mjs) and checks the values.
//
// Requirements: pnpm install done (tesseract.js devDeps present) and an
// ffmpeg binary — vendor/ffmpeg.exe if present, else FFMPEG_BIN, else
// 'ffmpeg' on PATH. A TTF font: FONT_FILE env, else DejaVu Sans Bold.
// Usage: node scripts/qa-ocr.cjs
const path = require('node:path');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const root = path.resolve(__dirname, '..');
const outDir = path.join(root, 'qa-output', 'ocr');
fs.mkdirSync(outDir, { recursive: true });

const ffmpeg = process.env.FFMPEG_BIN || (fs.existsSync(path.join(root, 'vendor', 'ffmpeg.exe')) ? path.join(root, 'vendor', 'ffmpeg.exe') : 'ffmpeg');
const font = process.env.FONT_FILE || '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';

function draw(file, w, h, texts) {
  const vf = texts.map(t => `drawtext=fontfile=${font}:text='${t.text}':x=${t.x}:y=${t.y}:fontsize=${t.size || 44}:fontcolor=white`).join(',');
  execFileSync(ffmpeg, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=black:s=${w}x${h}`, '-frames:v', '1', '-vf', vf, file]);
}

const CASES = [
  {
    name: 'generic tiles (label above value, two columns)',
    file: 'generic.png', w: 900, h: 500,
    texts: [
      { text: 'BALL SPEED', x: 60, y: 60 }, { text: '98.6 mph', x: 60, y: 130, size: 56 },
      { text: 'CARRY', x: 520, y: 60 }, { text: '127 yds', x: 520, y: 130, size: 56 },
      { text: 'TOTAL', x: 60, y: 290 }, { text: '139 yds', x: 60, y: 360, size: 56 },
      { text: 'LAUNCH ANGLE', x: 520, y: 290 }, { text: '18.2 deg', x: 520, y: 360, size: 56 },
    ],
    expect: { carryYards: 127, ballSpeedMph: 98.6, totalYards: 139 },
  },
  {
    name: 'trackman list (label: value rows, extra fields)',
    file: 'trackman.png', w: 800, h: 640,
    texts: [
      { text: 'Carry 127.4 yd', x: 60, y: 50 }, { text: 'Ball Speed 98.6 mph', x: 60, y: 130 },
      { text: 'Club Speed 88.2 mph', x: 60, y: 210 }, { text: 'Spin Rate 2450 rpm', x: 60, y: 290 },
      { text: 'Launch Angle 18.2', x: 60, y: 370 }, { text: 'Total 139.0 yd', x: 60, y: 450 },
    ],
    expect: { carryYards: 127.4, ballSpeedMph: 98.6, clubSpeedMph: 88.2, totalYards: 139.0 },
  },
  {
    name: 'foresight style (total first, uppercase)',
    file: 'foresight.png', w: 900, h: 420,
    texts: [
      { text: 'TOTAL DISTANCE 139.8 YDS', x: 60, y: 50 }, { text: 'BALL SPEED 98.6 MPH', x: 60, y: 150 },
      { text: 'CARRY 127.2 YDS', x: 60, y: 250 }, { text: 'CLUB SPEED 89.0 MPH', x: 60, y: 350 },
    ],
    expect: { carryYards: 127.2, ballSpeedMph: 98.6, clubSpeedMph: 89.0, totalYards: 139.8 },
  },
];

async function run() {
  const { createWorker } = require('tesseract.js');
  const { parseMonitorText } = await import(pathToFileURL(path.join(root, 'renderer', 'monitor-ocr.mjs')).href);
  const langPath = path.join(root, 'node_modules', '@tesseract.js-data', 'eng', '4.0.0_best_int');
  const corePath = path.join(root, 'node_modules', 'tesseract.js-core');
  let failures = 0;
  for (const c of CASES) {
    const file = path.join(outDir, c.file);
    draw(file, c.w, c.h, c.texts);
    const worker = await createWorker('eng', undefined, { langPath, corePath, cacheMethod: 'none', gzip: true });
    const { data } = await worker.recognize(file);
    await worker.terminate();
    const r = parseMonitorText(data.text);
    const got = {};
    for (const k of Object.keys(c.expect)) got[k] = r.fields[k]?.value ?? null;
    const pass = Object.keys(c.expect).every(k => Math.abs((got[k] ?? NaN) - c.expect[k]) < 0.051);
    if (!pass) failures++;
    console.log(`\n[${pass ? 'PASS' : 'FAIL'}] ${c.name} (engine confidence ${data.confidence})`);
    console.log('  OCR text:', JSON.stringify(data.text.replace(/\n+/g, ' | ')));
    console.log('  expected:', JSON.stringify(c.expect), '\n  got     :', JSON.stringify(got));
  }
  console.log(failures ? `\n${failures} case(s) FAILED` : '\nAll OCR QA cases passed');
  process.exitCode = failures ? 1 : 0;
}
run().catch(e => { console.error(e); process.exitCode = 1; });

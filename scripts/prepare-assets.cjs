const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
async function run() {
  const src = path.dirname(require.resolve('@mediapipe/tasks-vision'));
  await fs.mkdir(path.join(root, 'vendor'), { recursive: true });
  await fs.copyFile(path.join(path.dirname(require.resolve('qrcode-generator')),'qrcode.mjs'),path.join(root,'vendor/qrcode.mjs'));
  const ffmpeg=require('ffmpeg-static');
  for(const suffix of ['', '.LICENSE', '.README'])await fs.copyFile(ffmpeg+suffix,path.join(root,'vendor','ffmpeg.exe'+suffix));
  await fs.cp(path.join(src, 'wasm'), path.join(root, 'vendor/wasm'), { recursive: true });
  await fs.copyFile(path.join(src, 'vision_bundle.mjs'), path.join(root, 'vendor/vision_bundle.mjs'));
  await fs.copyFile(path.join(src, 'vision_bundle.cjs'), path.join(root, 'vendor/vision_bundle.js'));
  const webm = path.dirname(require.resolve('fix-webm-duration'));
  await fs.copyFile(path.join(webm, 'fix-webm-duration.js'), path.join(root, 'vendor/fix-webm-duration.js'));
  await fs.copyFile(path.join(webm, 'LICENSE'), path.join(root, 'vendor/fix-webm-duration-LICENSE'));
  // Launch-monitor OCR (Segment 4): tesseract.js ESM + worker, the LSTM WASM
  // cores (SIMD with non-SIMD fallback) and the integer English language
  // data, all copied into vendor/ocr so recognition runs fully offline.
  const tess = path.dirname(require.resolve('tesseract.js/package.json'));
  const tessCore = path.dirname(require.resolve('tesseract.js-core/package.json'));
  const tessData = path.dirname(require.resolve('@tesseract.js-data/eng/package.json'));
  const ocrDir = path.join(root, 'vendor', 'ocr');
  await fs.mkdir(path.join(ocrDir, 'lang'), { recursive: true });
  await fs.copyFile(path.join(tess, 'dist', 'tesseract.esm.min.js'), path.join(ocrDir, 'tesseract.esm.min.js'));
  await fs.copyFile(path.join(tess, 'dist', 'worker.min.js'), path.join(ocrDir, 'worker.min.js'));
  await fs.copyFile(path.join(tess, 'dist', 'tesseract.min.js.LICENSE.txt'), path.join(ocrDir, 'tesseract-LICENSE.txt'));
  // The *.wasm.js builds are self-contained (WASM embedded), so the bare
  // .wasm binaries are not copied; vendor/ocr totals ~11 MB.
  for (const f of ['tesseract-core-simd-lstm.wasm.js', 'tesseract-core-lstm.wasm.js'])
    await fs.copyFile(path.join(tessCore, f), path.join(ocrDir, f));
  await fs.copyFile(path.join(tessData, '4.0.0_best_int', 'eng.traineddata.gz'), path.join(ocrDir, 'lang', 'eng.traineddata.gz'));
  const models = path.join(root, 'models');
  await fs.mkdir(models, { recursive: true });
  const file = path.join(models, 'pose_landmarker_full.task');
  const url = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';
  try { await fs.access(file); } catch {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Model download: ${res.status}`);
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length < 1000000) throw new Error('Downloaded model is incomplete');
    await fs.writeFile(file, buffer);
  }
  const hash = crypto.createHash('sha256').update(await fs.readFile(file)).digest('hex');
  await fs.writeFile(path.join(models, 'manifest.json'), JSON.stringify({ source: url, sha256: hash, model: 'MediaPipe Pose Landmarker Full float16 v1' }, null, 2));
  console.log('Offline inference assets ready. Model SHA256:', hash);
}
run().catch(e => { console.error(e); process.exitCode = 1; });

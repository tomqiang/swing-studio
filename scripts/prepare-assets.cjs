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

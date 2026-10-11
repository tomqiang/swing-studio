# Third-party components

- Electron 44.7.0: MIT license; Chromium and bundled dependency licenses are distributed in LICENSE and LICENSES.chromium.html beside the executable. https://www.electronjs.org/
- MediaPipe Tasks Vision 0.10.32: Apache-2.0. https://github.com/google-ai-edge/mediapipe
- fix-webm-duration 1.0.6 by Yuri Sitnikov: MIT, included in vendor/fix-webm-duration-LICENSE. https://github.com/yusitnikov/fix-webm-duration
- MediaPipe Pose Landmarker Full float16 v1 model: downloaded from Google's official MediaPipe model distribution. See models/manifest.json for source and SHA-256. Model documentation: https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker

No proprietary golf diagnosis dataset or trained golf fault classifier is included. Experimental metrics and wrist-height phase candidates are implemented by this application.

- FFmpeg 6.1.1 essentials Windows build (gyan.dev), installed through ffmpeg-static 5.3.0. Executed as a separate local process for video probing and trimming. GPLv3 build; license and build README are included as vendor/ffmpeg.exe.LICENSE and vendor/ffmpeg.exe.README. FFmpeg source: https://ffmpeg.org/download.html ; build sources: https://www.gyan.dev/ffmpeg/builds/ ; binary distribution: https://github.com/eugeneware/ffmpeg-static/releases .

- QR Code Generator 2.0.4 by Kazuhiko Arase, MIT. Browser module bundled as vendor/qrcode.mjs with its copyright/license header. https://github.com/kazuhikoarase/qrcode-generator
- Tesseract.js 5.1.1 and tesseract.js-core 5.1.1: Apache-2.0. WASM port of the Tesseract OCR engine (Apache-2.0), bundled under vendor/ocr with its license notice as vendor/ocr/tesseract-LICENSE.txt. https://github.com/naptha/tesseract.js
- English OCR language data (@tesseract.js-data/eng 1.0.0, 4.0.0_best_int integer model): Apache-2.0, bundled as vendor/ocr/lang/eng.traineddata.gz. https://github.com/tesseract-ocr/tessdata

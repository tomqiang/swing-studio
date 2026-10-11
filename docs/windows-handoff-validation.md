# Windows handoff validation — 2026-10-10 (America/Los_Angeles)

Baseline: `8e3ccaa` (PRs 1–7). This report distinguishes deterministic tests,
Electron automation, and real-device/manual acceptance. None of the latter
are declared passed from synthetic fixtures. Production data was not migrated.

| Item | Actual result | Difference from handoff / remaining work |
| --- | --- | --- |
| A-0 | Initial install failed; corrected pnpm 9.15.9 install succeeded | pnpm 11: `ERR_PNPM_IGNORED_BUILDS` for ffmpeg-static/tesseract.js. pnpm 9: `packages field missing or empty`. Add workspace package and explicit build allowlist. Assets prepared successfully. |
| A-1 | **121 tests, 121 passed, 0 failed, 0 skipped** on Windows, Node 24.19.0 | Includes `real trimming cuts between keyframes, preserves source, isolates preview and cleans cancellation`. Baseline tested without changing tests or detection values. |
| A-2 | **FAILED / blocked**: `Error: database disk image is malformed` | Both copied DB reads and read-only live DB check failed. Old v0.1.6 and v0.1.7 processes still running. User asked to save and exit. Do not overwrite live data or claim migration passed. |
| A-3 | Store/importer evidence unit tests passed | Real multiple-swing source and visual boundary review not supplied. |
| A-4 | Synthetic freeze/timebase tests passed | Real slow-motion timing not manually verified. Existing UI still samples via seek/currentTime, not decoded frame timestamps; handoff's timestamp requirement is not proven. |
| A-5 | Outcome persistence/isolation/measured-only unit tests passed | Real user outcomes not fabricated in production. Manual UI checklist pending. |
| A-6 | Stage 1 grouping/unlock/regression and precondition unit tests passed | Real DTL sessions not supplied. |
| A-7 | Observation-only tests passed | Actual golfer observations/manual visual review pending. |
| A-8 | OCR parser tests passed | Real monitor photos and phone-screen photos not supplied. |
| A-9 | Existing Electron `qa-import.cjs` passed on Windows using isolated synthetic data | Import, analysis/no-person handling, metadata, notes, comparison, export/delete, profiles/restart. Real iPhone HEVC, 240 fps, screen-lock/background recovery remain unverified. |
| A-10 | **FAILED** against old backup: `Error: database disk image is malformed` | Empty-manifest unit fixture succeeds, but this does not override the failure on the actual backup. |

Full test/process output remains locally under `.cache/handoff/` (ignored).
Private backup and test copies are not committed. The user explicitly said the
Downloads `tt.mp4`/`ttt.mp4` files are not the required test sources.

Changes for this verification PR: workspace build configuration, Windows CI,
this report, and `scripts/qa-migration.cjs`. Migration helper works only on a
new disposable copy and asserts preservation of all existing users/video
columns and empty new evidence/result tables. It does not repair databases.

CI differs from the proposed text only by pinning pnpm 9.15.9 and adding
read-only repository permissions. CI runs every test; no platform skips.

One later restricted-sandbox run produced 118/121: the multiple-upload and
phone token/isolation tests failed with `TypeError: fetch failed` /
`connect EACCES 127.0.0.1`; the interrupted-upload/expiration test failed
with `Error: Timed out`. The exact same suite outside the network sandbox
passed 121/121 without changes or skips. Both full logs are retained locally.

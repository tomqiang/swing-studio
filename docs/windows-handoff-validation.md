# Windows handoff validation — updated 2026-10-11 (America/Los_Angeles)

Baseline: `8e3ccaa` (PRs 1–7). This report distinguishes deterministic tests,
Electron automation, and real-device/manual acceptance. None of the latter
are declared passed from synthetic fixtures. Production data was not migrated.

| Item | Actual result | Difference from handoff / remaining work |
| --- | --- | --- |
| A-0 | Initial install failed; corrected pnpm 9.15.9 install succeeded | pnpm 11: `ERR_PNPM_IGNORED_BUILDS` for ffmpeg-static/tesseract.js. pnpm 9: `packages field missing or empty`. Add workspace package and explicit build allowlist. Assets prepared successfully. |
| A-1 | **121 tests, 121 passed, 0 failed, 0 skipped** on Windows, Node 24.19.0 | Includes `real trimming cuts between keyframes, preserves source, isolates preview and cleans cancellation`. Baseline tested without changing tests or detection values. |
| A-2 | **FAILED / blocked**: initial `Error: database disk image is malformed`; closed-app copy migration assertion `3 !== 1` | Both old apps subsequently exited. New full backup passes integrity but has one legacy profile and zero video rows, unlike expected two profiles/existing videos. Migration in disposable copy adds the two built-in profiles, so exact-count assertion fails. Neither failure was waived. See data investigation below. |
| A-3 | Store/importer evidence unit tests passed | Real multiple-swing source and visual boundary review not supplied. |
| A-4 | Synthetic freeze/timebase tests passed | Real slow-motion timing not manually verified. Existing UI still samples via seek/currentTime, not decoded frame timestamps; handoff's timestamp requirement is not proven. |
| A-5 | Outcome persistence/isolation/measured-only unit tests passed | Real user outcomes not fabricated in production. Manual UI checklist pending. |
| A-6 | Stage 1 grouping/unlock/regression and precondition unit tests passed | Real DTL sessions not supplied. |
| A-7 | Observation-only tests passed | Actual golfer observations/manual visual review pending. |
| A-8 | Parser tests plus **3/3 real OCR engine cases passed** on Windows synthetic layouts (confidence 95) | Local Arial Bold supplied via FONT_FILE. Real monitor photos and phone-screen photos not supplied; real-photo accuracy and UI manual-save flow not claimed. |
| A-9 | Existing Electron `qa-import.cjs` passed on Windows using isolated synthetic data | Import, analysis/no-person handling, metadata, notes, comparison, export/delete, profiles/restart. Real iPhone HEVC, 240 fps, screen-lock/background recovery remain unverified. |
| A-10 | Initial backup **failed** as malformed; closed-app backup then failed `Error: no such column: source_start`; after PR #11 fix, **passed** with empty manifest and four no-sample sections | Read-only loader tolerates missing pre-trimming source_start column, leaving it null. Actual no-sample report archived locally; does not establish that video records were restored. |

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

## Continued development and integration

| Item | Result / tests | Remaining acceptance |
| --- | --- | --- |
| B-1 / PR #9 | Default-off per-profile original archive, SHA-256 and clip relation, reopen/rescan/history, explicit keep-on-delete policy. **125/125** tests; isolated Electron archive workflow passed. | Real old-library migration and real multiple-swing boundary quality pending. Old originals cannot be recreated from processed clips. |
| B-2 / PR #10 | Separate versioned clip-preroll policy, raw detector evidence unchanged; boundary replay script. **125/125** tests, Electron import QA passed. | Targets 1.5 media seconds where source exists, not guaranteed real-time preroll in slow motion. Full-source paired freeze-unmeasurability rates unavailable; never substitute boundary counts for accuracy. |
| B-3 / PR #11 | Per-profile draft generator, separate machine suggestions/human labels, reviewed export gate, four-section reports in ignored calibration/local. **127/127** tests after legacy-schema compatibility fix. | No real manual calibration set; no stage threshold or calibrated status changed. |
| B-4 | Not started: requires 240 fps DTL originals covering ≥5 swings plus manual gold labels. | No suitable footage supplied. |
| B-5 | Not started: conditional on user requesting ball-speed/dispersion fields and approving measurement rules. | No new field/statistical scope approved. |
| B-6 | Not implemented; remains future work. | No calibrated regression set/provider configuration. LLM must consume closed summaries and never measure or overwrite verdicts. |

Local branch `codex/handoff-integration-check` combines PRs #8–#11 without merging remote main. **135/135 tests passed, 0 failures, 0 skips**. Archive/rescan Electron QA passed again on the combined code. Portable packaging succeeded; `qa-import.cjs` against the packaged executable passed import, analysis/no-person rejection, capture metadata, notes, comparison, export/delete, profile isolation and reload using a temporary data root. No production library was opened with the new build. Version remains 0.1.9; this is an integration test build, not an installed upgrade.

PR #8 Windows Actions run 38117540778 succeeded. Changes for B-1/B-2/B-3 and their development-time failures are listed in each PR's accompanying documentation. Integration resolved both added .gitignore entries by keeping sources/ and calibration/local/.

## Data investigation — copies only

Two full backups are retained locally: before closure (including a 560,352-byte WAL) and after both old executables exited. The latter main DB is 24,576 bytes, has one old profile and zero video rows. There are **9 MP4 clips and 9 thumbnails** under processed/ in the backup. They are preserved; no originals are inferred from those clips.

On new forensic copies, removing stale SHM did not fix the first backup. WAL header/frame salts and rolling checksums validated; every committed snapshot was materialized and checked using SQLite integrity_check. None yielded a valid complete library. The WAL depends on base pages absent from the old 6-page main file. Some damaged-index counts suggested rows, but table reads did not verify them; they are **not recovered videos or analyses**. This is evidence of an incomplete/inconsistent DB+WAL set, not a proven diagnosis of its original cause. WAL interpretation follows the [SQLite file format](https://www.sqlite.org/fileformat2.html#walformat).

No live repair, file replacement, guessed user assignments, or invented historical analysis was performed. Migration acceptance remains blocked. The user should avoid using the integration build against this library until that is resolved.

### Follow-up recovery — 2026-10-11

A further audit copied and read 68 project database candidates; none contained verified rows matching the nine existing clip IDs. Downloaded the official SQLite Windows CLI and verified its published SHA3-256 checksum, then ran [SQLite `.recover`](https://www.sqlite.org/recovery.html) with `--ignore-freelist` on forensic WAL snapshots only. This salvaged **7 candidate video records**, including **2 readable historical analysis JSON values**. The reconstructed candidate DB passes integrity_check, but remains a recovery candidate, not a production restore.

All seven IDs, owner-folder IDs and byte sizes match existing media. All **9/9 clips fully decode with ffmpeg without errors**, and all **9/9 SHA-256 hashes match the untouched live files**. The two analysis JSON values contain 135 and 183 frames, with finite, ordered timestamps. This validates readability and linkage, not the accuracy of those historical measurements.

Profile names were not recovered. A local thumbnail review groups records by original owner ID: group A has 4 files and 4 recovered records; group B has 5 files and 3 recovered records. The user must identify which group is 布布/一二 before constructing a usable restored library. The other two clips have no verified metadata and are retained without automatic reimport or fabricated dates/analysis. Recovery data, HTML preview and verification JSON remain local under the ignored recovery-review directory. No recovery SQL, user data or thumbnails were pushed. A consistent older backup could still improve completeness.

### User-confirmed staged library

The user confirmed A = 一二 and B = 布布. A new isolated restored-library directory now contains 4 registered clips for 一二 and 3 for 布布, each with one preserved historical analysis. Original owner IDs, video IDs and every recovered video column were retained exactly; all 7 media copies match verified SHA-256 hashes. Both unmatched files are separately preserved under unlinked-videos/布布, with no invented video rows.

The staged library passes integrity_check and foreign_key_check; new source, evidence, outcomes and stage tables are empty, and new source_fps/source_id fields remain null. Packaged Windows Electron QA on a further copy opened and played all 7 clips, rendered both old analyses, switched the confirmed profiles and reloaded successfully with no page errors. Database comparison after QA confirmed all original video rows unchanged. These recovery artifacts remain local and ignored. Production database replacement and installation have **not** been performed.

### Approved production database activation

The user subsequently approved replacing the production database. On 2026-10-11, after confirming no Swing Studio process was running, the current data directory was fully backed up and all **117 files** were hash-checked. The old DB and its empty sidecars were also retained under a separate name. The first activation attempt stopped before replacement because the read-only inspection had created empty WAL/SHM files; no DB replacement occurred during that attempt. Inspection was moved to disposable copies and empty sidecars were preserved alongside the old DB.

The approved second attempt installed the verified restored database successfully. Post-activation integrity_check and foreign_key_check passed; all video rows equal the verified staged records, and all nine existing processed media files still match their original hashes. Production now contains 一二 4 clips / 1 analysis and 布布 3 clips / 1 analysis. Two unregistered 布布 video files were additionally copied to unlinked-videos/布布 without fabricated metadata. Full backup, retained previous DB and activation receipt remain local. Executable installation/desktop shortcuts were not changed; the tested integration executable remains available separately. Earlier A-2 failures remain recorded as failures, rather than being relabelled as a clean migration of the originally expected library.

## Files / outstanding evidence

This validation PR changes .github/workflows/test.yml, pnpm-workspace.yaml, scripts/qa-migration.cjs, docs/windows-handoff-validation.md and docs/on-device-checklist.md. B-1 changes are listed in docs/original-sources.md; B-2 in docs/preroll-review.md; B-3 in calibration/WORKFLOW.md on their respective branches/PRs. Logs, forensic scripts, backups, clips and private reports stay ignored and local; no private media or databases were pushed.

Still required: consistent historical database backup; real multi-swing/60 fps footage and verified slow-motion DTL originals; monitor screenshots; iPhone upload/lock-screen tests; manual calibration labels. Current seeking/currentTime sampling also does not establish the spec's decoded-frame-timestamp guarantee. No success claim is made for these gaps.

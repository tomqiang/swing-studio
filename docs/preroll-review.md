# B-2: clipping preroll review (2026-10-10)

The detector, thresholds, event times and raw detection evidence remain unchanged. A separate `clip-preroll-media-1` clipping policy extends final start to at least 1.5 **media** seconds before the detector's address proxy where source footage exists. The policy snapshot is stored in the existing corrections array. It never shortens a longer lead-in or invents frames before time zero. Clipped/unknown address candidates remain unchanged. Manual boundary edits preserve the policy correction and add a separate manual correction.

Import has no confirmed slow-motion factor, so this does **not** guarantee 1.5 real seconds or a measurable freeze. UI makes this distinction explicit. Overlap and >20-second clips fail the existing automatic-import gate and require review; users can override final boundaries. No saved history is rewritten. Before-at is a detector proxy, not a human-confirmed address.

## Evidence and remaining acceptance

Windows: 125/125 tests passed, zero skipped. Four new tests cover immutable raw evidence, source limits, overlapping/long clips, and honest unknown freeze rates. Existing isolated Electron import/analysis/profile/export/delete QA passed. No failing unit cases.

Boundary replay (read-only DB; refuses to overwrite an existing report):

```powershell
node scripts/preroll-review.cjs --db <backup.sqlite> --user <profile-id> --out .cache/preroll-report.json
```

Uses the earliest saved auto report per video, reports original/proposed short-preroll counts, and leaves freeze-unmeasurable rates null. Boundary counts must not be presented as freeze accuracy. Full source pose frames, confirmed timebase and paired reanalysis are required for actual before/after rates. The production DB is unreadable (`database disk image is malformed`), and no suitable source footage has been supplied. Thus B-2's empirical acceptance remains **pending**, not passed. Slow-motion real-time preroll beyond the current 20-media-second limit also needs review with real samples.

Changed files: renderer/clip-preroll.mjs, renderer/trim-import.mjs, scripts/preroll-review.cjs, tests/clip-preroll.test.cjs, docs/preroll-review.md.

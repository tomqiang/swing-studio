// Shot-outcome statistics (Task 3). Pure functions over plain video-like
// objects ({club, captured_at, created, source_start, outcome}) so the same
// code runs in the renderer and in Node tests.
//
// Statistical discipline, by design and not negotiable here:
// - Only measured carries enter the statistics: carry_source must be
//   'launch_monitor' or 'measured_course'. A 'visual_estimate' carry is kept
//   on its video for display, counted as excluded, and never averaged,
//   floored, or otherwise blended in.
// - Fewer than MIN_MEASURED measured samples yields {enough:false} — no
//   floor is shown, because a percentile of almost nothing is a lie.
// - The carry floor is the 25th percentile by nearest-rank over the most
//   recent MAX_SAMPLES measured carries for one club.
export const MEASURED_CARRY_SOURCES = ['launch_monitor', 'measured_course'];
export const MIN_MEASURED = 5;
export const MAX_SAMPLES = 20;

const measuredCarry = o => o && MEASURED_CARRY_SOURCES.includes(o.carry_source) && Number.isFinite(o.carry_yards);
const visualCarry = o => o && o.carry_source === 'visual_estimate' && Number.isFinite(o.carry_yards);
// "Recent" follows the library's own ordering evidence: capture time first
// (falling back to入库 time), then position inside the source video.
const recencyKey = v => [v.captured_at || v.created || '', v.source_start ?? -1];

export function carryStats(videos, club) {
  const sameClub = (videos || []).filter(v => v && v.club === club && v.outcome);
  const measured = sameClub.filter(v => measuredCarry(v.outcome));
  const excludedVisual = sameClub.filter(v => visualCarry(v.outcome)).length;
  measured.sort((a, b) => {
    const ka = recencyKey(a), kb = recencyKey(b);
    return kb[0].localeCompare(ka[0]) || kb[1] - ka[1];
  });
  const recent = measured.slice(0, MAX_SAMPLES);
  const count = recent.length;
  if (count < MIN_MEASURED) return { enough: false, count, excludedVisual };
  const values = recent.map(v => v.outcome.carry_yards).sort((a, b) => a - b);
  const floor = values[Math.ceil(0.25 * count) - 1];
  return { enough: true, count, floor, excludedVisual };
}

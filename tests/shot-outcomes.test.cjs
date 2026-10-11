const { test } = require('node:test');
const assert = require('node:assert/strict');

const entry = (carry, source, over = {}) => ({
  club: '7号铁', captured_at: '2026-10-01T00:00:00.000Z', created: '2026-10-01T00:00:00.000Z', source_start: 0,
  outcome: { direction: 'straight', contact: 'solid', carry_yards: carry, carry_source: source }, ...over,
});
const measuredSeries = values => values.map((v, i) => entry(v, 'launch_monitor', { captured_at: `2026-10-${String(i + 1).padStart(2, '0')}T00:00:00.000Z` }));

test('carry floor is the nearest-rank 25th percentile of measured carries only', async () => {
  const { carryStats } = await import('../renderer/shot-outcomes.mjs');
  const stats = carryStats(measuredSeries([90, 100, 110, 120, 130, 140, 150, 160]), '7号铁');
  assert.equal(stats.enough, true);
  assert.equal(stats.count, 8);
  assert.equal(stats.floor, 100); // ceil(0.25 * 8) = 2nd smallest
  assert.equal(stats.excludedVisual, 0);
});

test('visual estimates never enter the floor, however many there are', async () => {
  const { carryStats } = await import('../renderer/shot-outcomes.mjs');
  const videos = measuredSeries([90, 100, 110, 120, 130, 140, 150, 160]);
  videos.push(entry(40, 'visual_estimate'), entry(400, 'visual_estimate'), entry(115, 'visual_estimate'));
  const stats = carryStats(videos, '7号铁');
  assert.equal(stats.enough, true);
  assert.equal(stats.count, 8);
  assert.equal(stats.floor, 100);
  assert.equal(stats.excludedVisual, 3);
});

test('measured_course counts as measured; fewer than five samples shows no floor', async () => {
  const { carryStats } = await import('../renderer/shot-outcomes.mjs');
  const four = [entry(100, 'measured_course'), entry(110, 'launch_monitor'), entry(120, 'measured_course'), entry(130, 'launch_monitor')];
  const stats4 = carryStats(four, '7号铁');
  assert.equal(stats4.enough, false);
  assert.equal(stats4.count, 4);
  assert.equal(stats4.floor, undefined);
  const five = [...four, entry(90, 'measured_course', { captured_at: '2026-10-05T00:00:00.000Z' })];
  const stats5 = carryStats(five, '7号铁');
  assert.equal(stats5.enough, true);
  assert.equal(stats5.count, 5);
  assert.equal(stats5.floor, 100); // sorted [90,100,110,120,130], ceil(0.25*5)=2nd
});

test('only the most recent twenty measured carries are used', async () => {
  const { carryStats } = await import('../renderer/shot-outcomes.mjs');
  // Oldest five are huge; if they leaked in, the floor would move.
  const old = [300, 310, 320, 330, 340].map((v, i) => entry(v, 'launch_monitor', { captured_at: `2026-08-0${i + 1}T00:00:00.000Z` }));
  const recent = Array.from({ length: 20 }, (_, i) => entry(100 + i, 'launch_monitor', { captured_at: `2026-10-${String(i + 1).padStart(2, '0')}T00:00:00.000Z` }));
  const stats = carryStats([...old, ...recent], '7号铁');
  assert.equal(stats.count, 20);
  assert.equal(stats.floor, 104); // recent values 100..119, ceil(0.25*20)=5th
});

test('other clubs, missing outcomes and carry-less records do not leak in', async () => {
  const { carryStats } = await import('../renderer/shot-outcomes.mjs');
  const videos = measuredSeries([90, 100, 110, 120, 130]);
  videos.push(entry(50, 'launch_monitor', { club: '一号木' }));
  videos.push({ club: '7号铁', captured_at: '2026-10-09T00:00:00.000Z', created: '2026-10-09T00:00:00.000Z', source_start: 0, outcome: null });
  videos.push(entry(null, null, { captured_at: '2026-10-09T00:00:00.000Z' }));
  const stats = carryStats(videos, '7号铁');
  assert.equal(stats.enough, true);
  assert.equal(stats.count, 5);
  assert.equal(stats.floor, 100);
  const driver = carryStats(videos, '一号木');
  assert.equal(driver.enough, false);
  assert.equal(driver.count, 1);
});

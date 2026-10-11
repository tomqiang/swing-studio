const { test } = require('node:test');
const assert = require('node:assert/strict');

// Layout fixtures are realistic OCR outputs (label/value order and extra
// fields vary by vendor). The parser must extract carry/total/ball speed
// without ever substituting total for carry, and must refuse metre values
// instead of silently storing them as yards.

test('generic range monitor: label-then-value pairs on one line', async () => {
  const { parseMonitorText } = await import('../renderer/monitor-ocr.mjs');
  const r = parseMonitorText([
    'BALL SPEED 98.6 mph',
    'CARRY 127 yds',
    'TOTAL 139 yds',
    'LAUNCH ANGLE 18.2 deg',
  ].join('\n'));
  assert.equal(r.ok, true);
  assert.equal(r.fields.carryYards.value, 127);
  assert.equal(r.fields.carryYards.unit, 'yards');
  assert.equal(r.fields.carryYards.confidence, 'high');
  assert.equal(r.fields.ballSpeedMph.value, 98.6);
  assert.equal(r.fields.totalYards.value, 139);
  assert.equal(r.fields.clubSpeedMph, null);
  assert.deepEqual(r.rejected, []);
});

test('trackman style: label above value, extra fields ignored', async () => {
  const { parseMonitorText } = await import('../renderer/monitor-ocr.mjs');
  const r = parseMonitorText([
    'Carry', '127.4 yd',
    'Ball Speed', '98.6 mph',
    'Club Speed', '88.2 mph',
    'Smash Factor', '1.12',
    'Spin Rate', '2450 rpm',
    'Launch Angle', '18.2 deg',
    'Total', '139.0 yd',
  ].join('\n'));
  assert.equal(r.ok, true);
  assert.equal(r.fields.carryYards.value, 127.4);
  assert.equal(r.fields.carryYards.via, 'next-line');
  assert.equal(r.fields.ballSpeedMph.value, 98.6);
  assert.equal(r.fields.clubSpeedMph.value, 88.2);
  assert.equal(r.fields.totalYards.value, 139.0);
  // Spin (2450) must not leak into any field.
  for (const f of Object.values(r.fields)) if (f) assert.notEqual(f.value, 2450);
});

test('foresight/GC style: total listed before carry, values not swapped', async () => {
  const { parseMonitorText } = await import('../renderer/monitor-ocr.mjs');
  const r = parseMonitorText([
    'TOTAL DISTANCE 139.8 YDS',
    'BALL SPEED 98.6 MPH',
    'CARRY 127.2 YDS',
    'CLUB SPEED 89.0 MPH',
  ].join('\n'));
  assert.equal(r.ok, true);
  assert.equal(r.fields.carryYards.value, 127.2);
  assert.equal(r.fields.totalYards.value, 139.8);
});

test('carry and total on one merged OCR line each keep their own value', async () => {
  const { parseMonitorText } = await import('../renderer/monitor-ocr.mjs');
  const r = parseMonitorText('CARRY 127 YDS TOTAL 139 YDS\nBALL SPEED 98.6 MPH');
  assert.equal(r.fields.carryYards.value, 127);
  assert.equal(r.fields.totalYards.value, 139);
});

test('two-column tiles merged by OCR into shared label/value rows pair by column order', async () => {
  const { parseMonitorText } = await import('../renderer/monitor-ocr.mjs');
  // Exactly what tesseract produced from a real synthesized 2x2 tile image.
  const r = parseMonitorText('BALL SPEED CARRY\n98.6 mph 127 yds\nTOTAL LAUNCH ANGLE\n139 yds 18.2 deg');
  assert.equal(r.ok, true);
  assert.equal(r.fields.ballSpeedMph.value, 98.6);
  assert.equal(r.fields.carryYards.value, 127);
  assert.equal(r.fields.carryYards.via, 'columns');
  assert.equal(r.fields.totalYards.value, 139);
});

test('metres are rejected with a warning, never stored as yards', async () => {
  const { parseMonitorText } = await import('../renderer/monitor-ocr.mjs');
  const r = parseMonitorText('BALL SPEED 44.1 m/s\nCARRY 116 m\nTOTAL 127 m');
  assert.equal(r.fields.carryYards, null);
  assert.equal(r.fields.totalYards, null);
  assert.equal(r.ok, false);
  assert.ok(r.rejected.some(x => x.key === 'carryYards' && x.unit === 'metres' && x.rawValue === 116));
  assert.ok(r.warnings.some(w => /metres/.test(w)));
});

test('total alone is never substituted for carry', async () => {
  const { parseMonitorText } = await import('../renderer/monitor-ocr.mjs');
  const r = parseMonitorText('TOTAL 139 YDS\nBALL SPEED 98.6 MPH');
  assert.equal(r.fields.carryYards, null);
  assert.equal(r.fields.totalYards.value, 139);
  assert.equal(r.ok, false);
});

test('unlabelled numbers and unrelated text yield no fields', async () => {
  const { parseMonitorText } = await import('../renderer/monitor-ocr.mjs');
  const r = parseMonitorText('RANGE OPEN 7 DAYS\nMEMBERS 25 OFF\n123 456');
  assert.deepEqual(r.fields, { carryYards: null, totalYards: null, ballSpeedMph: null, clubSpeedMph: null });
  assert.equal(r.ok, false);
});

test('missing unit is assumed but downgraded to medium confidence', async () => {
  const { parseMonitorText } = await import('../renderer/monitor-ocr.mjs');
  const r = parseMonitorText('CARRY 127\nBALL SPEED 98.6');
  assert.equal(r.fields.carryYards.value, 127);
  assert.equal(r.fields.carryYards.confidence, 'medium');
  assert.equal(r.fields.carryYards.unitAssumed, true);
  assert.equal(r.ok, true);
});

test('OCR digit confusions inside values are repaired (1O7 -> 107)', async () => {
  const { parseMonitorText } = await import('../renderer/monitor-ocr.mjs');
  const r = parseMonitorText('CARRY 1O7 YDS\nBALL SPEED 9B.6 MPH');
  assert.equal(r.fields.carryYards.value, 107);
  // '9B.6' is not a repairable number token (B is not a digit confusion we
  // accept), so ball speed must stay null rather than guess.
  assert.equal(r.fields.ballSpeedMph, null);
});

test('total smaller than carry distrusts both values', async () => {
  const { parseMonitorText } = await import('../renderer/monitor-ocr.mjs');
  const r = parseMonitorText('CARRY 139 YDS\nTOTAL 127 YDS');
  assert.equal(r.fields.carryYards.confidence, 'low');
  assert.equal(r.fields.totalYards.confidence, 'low');
  assert.equal(r.ok, false);
});

test('out-of-range carry is reported but not ok', async () => {
  const { parseMonitorText } = await import('../renderer/monitor-ocr.mjs');
  const r = parseMonitorText('CARRY 999 YDS');
  assert.equal(r.fields.carryYards.value, 999);
  assert.equal(r.fields.carryYards.flag, 'out-of-range');
  assert.equal(r.ok, false);
});

test('club speed is not confused with ball speed', async () => {
  const { parseMonitorText } = await import('../renderer/monitor-ocr.mjs');
  const r = parseMonitorText('CLUB SPEED 88.2 MPH\nBALL SPEED 98.6 MPH\nCARRY 127 YDS');
  assert.equal(r.fields.clubSpeedMph.value, 88.2);
  assert.equal(r.fields.ballSpeedMph.value, 98.6);
});

test('recognizeMonitorImage parses engine output and writes nothing itself', async () => {
  const { recognizeMonitorImage } = await import('../renderer/monitor-ocr.mjs');
  const engine = async image => {
    assert.equal(image, 'fake-image');
    return { text: 'CARRY 130 YDS\nBALL SPEED 101 MPH', confidence: 92 };
  };
  const r = await recognizeMonitorImage('fake-image', { engine });
  assert.equal(r.ok, true);
  assert.equal(r.fields.carryYards.value, 130);
  assert.equal(r.fields.ballSpeedMph.value, 101);
  assert.equal(r.engineConfidence, 92);
  assert.equal(r.rawText, 'CARRY 130 YDS\nBALL SPEED 101 MPH');
});

test('recognizeMonitorImage propagates engine failure distinctly', async () => {
  const { recognizeMonitorImage } = await import('../renderer/monitor-ocr.mjs');
  const engine = async () => { throw new Error('wasm load failed'); };
  await assert.rejects(() => recognizeMonitorImage('x', { engine }), /wasm load failed/);
});

// Launch-monitor screenshot OCR (Segment 4). Two halves:
//
// 1. parseMonitorText(text) — a pure function from raw OCR text to typed
//    fields. It never invents numbers: every returned value carries the
//    source line it came from and a confidence, distances in metres are
//    rejected (flagged, never silently stored as yards), and TOTAL is never
//    substituted for CARRY.
//
// 2. recognizeMonitorImage(image, {engine}) — runs a local OCR engine and
//    parses its output. The production engine is tesseract.js loaded from
//    vendor/ocr/ (copied there by prepare-assets) with language data,
//    worker and WASM core all resolved to local files and cacheMethod
//    'none': recognition never touches the network and the screenshot never
//    leaves the machine. Tests inject a fake engine; the results of a
//    recognition are only ever used to PREFILL the outcome form — saving
//    still goes through the user's explicit save click and the store's
//    validation, exactly like Task 3 manual entry.
export const MONITOR_OCR_VERSION = 'monitor-ocr-1';

export class MonitorOcrUnavailableError extends Error {
  constructor(message) { super(message); this.name = 'MonitorOcrUnavailableError'; }
}

const DISTANCE_RANGE = [20, 450];
const BALL_SPEED_RANGE = [40, 230];
const CLUB_SPEED_RANGE = [30, 170];

// Labels are matched case-insensitively on uppercased lines. A few common
// OCR letter confusions inside labels are tolerated (e.g. CARRY read with a
// G, SPEED read as SPEEO) but the numeric value must still parse cleanly.
const FIELD_DEFS = [
  { key: 'carryYards', kind: 'distance', range: DISTANCE_RANGE, label: /\bC[AG]RRY(?:\s+DIST(?:ANCE)?)?\b/ },
  { key: 'totalYards', kind: 'distance', range: DISTANCE_RANGE, label: /\bTOTAL(?:\s+DIST(?:ANCE)?)?\b/ },
  { key: 'ballSpeedMph', kind: 'speed', range: BALL_SPEED_RANGE, label: /\bBALL\s*SPEE[DO]\b|\bBALL\s*SPD\b/ },
  { key: 'clubSpeedMph', kind: 'speed', range: CLUB_SPEED_RANGE, label: /\bCLUB\s*SPEE[DO]\b|\bCLUB\s*SPD\b/ },
];

const UNIT_PATTERNS = [
  { unit: 'yards', re: /\b(?:yds?|yards?)\b/i },
  { unit: 'metres', re: /\b(?:m|metres?|meters?)\b/i },
  { unit: 'mph', re: /\bmph\b/i },
  { unit: 'kmh', re: /\bkm\/h\b/i },
  { unit: 'ms', re: /\bm\/s\b/i },
];

// A value token: digits with OCR-confusable letters mixed in (0/O, 1/l/I),
// an optional decimal part, and an optional unit right after it.
const VALUE_TOKEN = /([\dOolI]{1,3}(?:[.,][\dOolI]{1,2})?)\s*(yds?|yards?|metres?|meters?|mph|km\/h|m\/s|m)?\b/gi;

function cleanNumber(raw) {
  const fixed = raw.replace(/[Oo]/g, '0').replace(/[lI]/g, '1').replace(',', '.');
  const value = Number(fixed);
  return Number.isFinite(value) ? value : null;
}

function unitOf(token) {
  if (!token) return null;
  for (const { unit, re } of UNIT_PATTERNS) if (re.test(token)) return unit;
  return null;
}

function valueTokensOn(line) {
  const out = [];
  for (const m of line.matchAll(VALUE_TOKEN)) {
    // A digit run glued to the tail of a bigger alphanumeric token (the ".6"
    // of a garbled "9B.6") is a fragment, not a value.
    const prev = m.index > 0 ? line[m.index - 1] : '';
    if (/[A-Za-z0-9.]/.test(prev)) continue;
    const value = cleanNumber(m[1]);
    if (value === null) continue;
    out.push({ value, unit: unitOf(m[2]), index: m.index, raw: m[0] });
  }
  return out;
}

// Lines that belong to some other labelled field must not donate their
// number to the field currently being resolved (two-column tile layouts).
// OTHER_LABEL_RE covers monitor fields we do not extract (spin, launch…):
// a value sitting under "CARRY" in reading order but belonging to the spin
// tile must not become the carry.
const OTHER_LABEL_RE = /\b(SPIN|LAUNCH|APEX|HEIGHT|SMASH|LOFT|BACK|DESCENT)\b/;
function lineHasAnyLabel(line, exceptKey) {
  return FIELD_DEFS.some(d => d.key !== exceptKey && d.label.test(line)) || OTHER_LABEL_RE.test(line);
}

// Column pairing for tile grids whose label row and value row OCR merged
// into two shared lines ("BALL SPEED  CARRY" / "98.6 mph  127 yds"): the
// k-th label on the label line takes the k-th value token on the next line.
// Only applies when the label line carries no values of its own (the
// label-then-value-on-one-line case is handled by findField directly).
function columnPairs(lines) {
  const pairs = new Map();
  for (let i = 0; i + 1 < lines.length; i++) {
    if (valueTokensOn(lines[i]).length) continue;
    const found = [];
    for (const def of FIELD_DEFS) {
      const m = def.label.exec(lines[i]);
      if (m) found.push({ def, index: m.index });
    }
    if (found.length < 2) continue;
    const tokens = valueTokensOn(lines[i + 1]);
    if (tokens.length < found.length) continue;
    found.sort((a, b) => a.index - b.index);
    found.forEach((f, k) => { if (!pairs.has(f.def.key)) pairs.set(f.def.key, { token: tokens[k], line: lines[i + 1], via: 'columns' }); });
  }
  return pairs;
}

function findField(lines, def, pairs) {
  if (pairs && pairs.has(def.key)) return pairs.get(def.key);
  for (let i = 0; i < lines.length; i++) {
    const m = def.label.exec(lines[i]);
    if (!m) continue;
    const after = lines[i].slice(m.index + m[0].length);
    const afterTokens = valueTokensOn(after);
    // If another field's label sits between this label and the first number
    // (merged two-column line whose own value OCR dropped), that number
    // belongs to the other field — do not take it.
    if (afterTokens.length && !lineHasAnyLabel(after.slice(0, afterTokens[0].index), def.key)) {
      return { token: afterTokens[0], line: lines[i], via: 'same-line' };
    }
    const beforeTokens = valueTokensOn(lines[i].slice(0, m.index));
    // Next-line (tile) layout beats the value-before-label guess: check the
    // following line first unless it clearly belongs to another field.
    for (let j = i + 1; j <= Math.min(i + 2, lines.length - 1); j++) {
      if (lineHasAnyLabel(lines[j], def.key)) break;
      const toks = valueTokensOn(lines[j]);
      if (toks.length) return { token: toks[0], line: lines[j], via: 'next-line' };
      break; // only the immediate next line can be this tile's value
    }
    if (beforeTokens.length) return { token: beforeTokens[beforeTokens.length - 1], line: lines[i], via: 'same-line-before' };
    return { token: null, line: lines[i], via: 'label-only' };
  }
  return null;
}

export function parseMonitorText(text) {
  const lines = String(text ?? '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const upper = lines.map(s => s.toUpperCase());
  const fields = { carryYards: null, totalYards: null, ballSpeedMph: null, clubSpeedMph: null };
  const rejected = [];
  const warnings = [];

  const pairs = columnPairs(upper);
  for (const def of FIELD_DEFS) {
    const found = findField(upper, def, pairs);
    if (!found || !found.token) continue;
    const { value, unit } = found.token;
    const expectedUnit = def.kind === 'distance' ? 'yards' : 'mph';
    if (unit && unit !== expectedUnit) {
      // Non-yard distances (and non-mph speeds) are reported, never
      // converted or silently stored under the expected unit.
      rejected.push({ key: def.key, rawValue: value, unit, reason: `unit-${unit}`, sourceLine: found.line.trim() });
      continue;
    }
    const [lo, hi] = def.range;
    const inRange = value >= lo && value <= hi;
    let confidence = unit ? 'high' : 'medium';
    if (!inRange) confidence = 'low';
    if (found.via === 'same-line-before') confidence = confidence === 'high' ? 'medium' : 'low';
    fields[def.key] = {
      value, unit: expectedUnit, unitAssumed: !unit, confidence,
      sourceLine: found.line.trim(), via: found.via,
      ...(inRange ? {} : { flag: 'out-of-range' }),
    };
    if (!unit) warnings.push(`${def.key}: unit not visible in screenshot, assumed ${expectedUnit}`);
    if (!inRange) warnings.push(`${def.key}: value ${value} outside plausible range ${lo}-${hi}`);
  }

  const carry = fields.carryYards, total = fields.totalYards;
  if (carry && total && total.value < carry.value) {
    for (const f of [carry, total]) { f.confidence = 'low'; f.flag = 'total-less-than-carry'; }
    warnings.push('total < carry: probable misread, neither value is trusted');
  }
  for (const r of rejected) {
    if (r.unit === 'metres') warnings.push(`${r.key}: distance shown in metres (${r.rawValue} m) — not auto-filled as yards`);
    else warnings.push(`${r.key}: speed shown in ${r.unit} (${r.rawValue}) — not auto-filled as mph`);
  }

  return {
    version: MONITOR_OCR_VERSION,
    fields, rejected, warnings,
    ok: Boolean(carry && carry.confidence !== 'low'),
  };
}

async function loadBundledEngine() {
  let mod;
  try {
    mod = await import('../vendor/ocr/tesseract.esm.min.js');
  } catch {
    throw new MonitorOcrUnavailableError('OCR 资源未准备好（vendor/ocr 缺失）。请先运行 pnpm prepare-assets，或直接手工录入。');
  }
  const base = new URL('../vendor/ocr/', import.meta.url).href;
  return async image => {
    const worker = await mod.createWorker('eng', undefined, {
      workerPath: `${base}worker.min.js`,
      corePath: base,
      langPath: `${base}lang`,
      cacheMethod: 'none',
      gzip: true,
    });
    try {
      const { data } = await worker.recognize(image);
      return { text: data.text, confidence: data.confidence };
    } finally {
      await worker.terminate();
    }
  };
}

// image: anything the engine accepts (Blob/File in the renderer, path or
// Buffer in Node QA). engine: injectable for tests — (image) => ({text,
// confidence}). The returned parse never writes anywhere; the caller decides
// what to prefill and the user still has to save explicitly.
export async function recognizeMonitorImage(image, { engine } = {}) {
  const run = engine || (await loadBundledEngine());
  const { text, confidence } = await run(image);
  return { ...parseMonitorText(text), engineConfidence: confidence ?? null, rawText: text };
}

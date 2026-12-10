// The redraw check (spec §9.1, T-RD-1, T-RD-11): runs on a redraw plan after the schema. As the review
// check (§7.1), what code can fix is fixed and logged (the title and the notes' lead and declined
// fixes come from the student's own run, never from the model; a kept series' points come from the
// reading); the rest is sent back for regeneration. Minimum change (D81): the first call's chart is
// compared with the reading, and any change to the original that no accepted fix asks for fails.
// Shared by /api/redraw-plan and the pilot; no rule wording here, so it may also run in the browser.

const YEAR = /^(19|20)\d\d$/;

/**
 * The numbers a lead states, which the slide must show (PRD "Lead numbers"): money, percentages,
 * multiples and counts. Years ("by 2027") and season or period labels ("09/10") are not lead
 * numbers; neither are numbers written as words ("Three").
 * @returns {string[]} the tokens as written, e.g. ["HK$15m", "HK$35m"]
 */
export function leadNumberTokens(lead) {
  const out = [];
  const text = String(lead ?? '');
  const re = /(?:HK\$|US\$|S\$|[£$€¥])?\d[\d,]*(?:\.\d+)?(?:\s?(?:%|x|bn|m|k|pp|pts?)\b|%)?/gi;
  for (const m of text.matchAll(re)) {
    const token = m[0].trim();
    const before = text[m.index - 1] ?? '';
    const after = text[m.index + m[0].length] ?? '';
    if (before === '/' || after === '/') continue; // 09/10, 2024/25
    if (YEAR.test(token)) continue;
    out.push(token);
  }
  return out;
}

export const REDRAW_REGENERATE = {
  twoKinds: 'Give either chart or table, not both: the slide has one chart.',
  noBody: 'A redrawable slide needs chart (or table, for a table).',
  subject: (n) => `Mark exactly one series as role "subject" (you marked ${n}).`,
  departure: (change, detail = '') => `${DEPARTURE_TEXT[change]}${detail ? ` (${detail})` : ''} No accepted fix asks for that: keep the original's, or list the change in chart.departures with the number of the accepted fix that asks for it.`,
  citation: (n) => `chart.departures cites fix ${n}, which is not an accepted fix: cite a number from 1 to the number of accepted fixes, or keep the original.`,
  anchor: (name) => `An anchor names series "${name}", which is not in chart.series.`,
  reason: 'A slide that is not redrawable needs one sentence of reason.',
  points: (name) => `Series "${name}" has no points.`,
  axis: 'valueAxis.min must be below valueAxis.max.',
  bubble: 'A bubble chart needs a size on every point.',
};

export const DEPARTURE_TEXT = {
  kind: 'The plan changes the original\'s kind of chart.',
  orientation: 'The plan turns the original\'s columns into bars, or bars into columns.',
  axes: 'The plan swaps which measure is on which axis.',
  axisDirection: 'The plan changes an axis direction (high to low, or low to high).',
  axisScale: 'The plan changes an axis between log and linear.',
  categoryOrder: 'The plan changes the original\'s category order.',
  droppedPoints: 'The plan leaves out a series or data point the original shows.',
  newSeries: 'The plan adds a series the original doesn\'t have.',
};

// The reading's chart types the builder draws natively, as spec kinds; any other type (pie, area,
// combo, stacked bar, matrix) is drawn as the nearest kind, which is not a departure (D81).
function originalKind(c) {
  if (c.type === 'column' && c.stacking === 'stacked') return 'stackedColumn';
  if ((c.type === 'column' || c.type === 'stackedColumn') && c.stacking === 'percent') return 'stacked100';
  return ['line', 'column', 'bar', 'stackedColumn', 'stacked100', 'waterfall', 'scatter', 'bubble'].includes(c.type) ? c.type : null;
}
const XY = new Set(['scatter', 'bubble']);
const norm = (v) => String(v ?? '').trim().toLowerCase();
const axisOf = (reading, name) => (reading.chart.axes ?? []).find((a) => a.axis === name) ?? null;
/** A reading axis runs high to low: its own flag, or (older readings) min above max. */
const reversedAxis = (a) => Boolean(a && (a.reversed ?? (a.min !== null && a.max !== null && a.min > a.max)));
const logAxis = (a, chart) => Boolean(a && (a.log ?? (chart.logScale && /\blog/i.test(`${a.unit ?? ''} ${a.title ?? ''}`))));
/** Edit distance with swapped letters as one edit, for a category relabelled by a typo fix ("Procurment"). */
function distance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}
/**
 * The same category: equal, shortened ("2008/09" as "08/09"), or a word corrected by a letter or
 * two. Labels with digits are never matched by spelling: 2018 is not 2019.
 */
const sameLabel = (a, b) => {
  const x = norm(a);
  const y = norm(b);
  if (x === y) return true;
  if (Math.min(x.length, y.length) >= 4 && (x.includes(y) || y.includes(x))) return true;
  if (/\d/.test(x + y) || Math.min(x.length, y.length) < 5) return false;
  return distance(x, y) <= Math.max(1, Math.floor(Math.min(x.length, y.length) / 6));
};
const valued = (s) => (s.values ?? []).filter((v) => v.y !== null && v.y !== undefined);

/** The reading's series a planned series draws: by `from`, else by its own name. */
function sourceOf(s, reading) {
  const series = reading.chart.series ?? [];
  return series.find((r) => r.name === s.from) ?? series.find((r) => norm(r.name) === norm(s.from ?? s.name)) ?? null;
}

/** Series the reading names but has no values for: never invented (D83). */
export function unreadSeries(reading) {
  if (!reading?.chart || reading.kind !== 'data') return [];
  return (reading.chart.series ?? []).filter((r) => !valued(r).length).map((r) => r.name);
}

/**
 * How a planned chart differs from the original (D81): `{ change, detail }` for each kind of change.
 * Only what the reading records is compared; a reading without a chart (a table, a concept) gives none.
 */
export function originalDepartures(chart, reading) {
  const out = [];
  const add = (change, detail) => { if (!out.some((d) => d.change === change)) out.push({ change, detail }); };
  const r = reading?.chart;
  if (!chart || !r || reading.kind === 'table') return out;
  const was = originalKind(r);
  if (was && was !== chart.kind) {
    const pair = new Set([was, chart.kind]);
    if (pair.has('column') && pair.has('bar')) add('orientation', `${was} to ${chart.kind}`);
    else add('kind', `${was} to ${chart.kind}`);
  }
  const xy = XY.has(chart.kind);
  const x = axisOf(reading, 'x');
  const y = axisOf(reading, 'y');
  if (Boolean(chart.valueAxis.reversed) !== reversedAxis(y)) add('axisDirection', 'value axis');
  if (Boolean(chart.valueAxis.log) !== logAxis(y, r)) add('axisScale', 'value axis');
  if (xy && XY.has(was ?? chart.kind)) {
    if (Boolean(chart.categoryAxis.reversed) !== reversedAxis(x)) add('axisDirection', 'x axis');
    if (Boolean(chart.categoryAxis.log) !== logAxis(x, r)) add('axisScale', 'x axis');
  }

  const matched = new Set();
  for (const s of chart.series) {
    const src = sourceOf(s, reading);
    if (!src) {
      add('newSeries', s.name);
      continue;
    }
    matched.add(src.name);
    const want = valued(src);
    if (xy) {
      const xs = want.map((v) => Number(v.x)).filter(Number.isFinite);
      const ys = want.map((v) => v.y);
      const tol = (vals) => Math.max(1e-9, (Math.max(...vals) - Math.min(...vals)) * 0.02);
      const tx = tol(xs);
      const ty = tol(ys);
      const has = (px, py) => s.points.some((p) => p.y !== null && Math.abs(Number(p.x) - px) <= tx && Math.abs(p.y - py) <= ty);
      const hasSwapped = (px, py) => s.points.some((p) => p.y !== null && Math.abs(p.y - px) <= tx && Math.abs(Number(p.x) - py) <= ty);
      let missing = 0;
      let swapped = 0;
      for (const v of want) {
        if (!Number.isFinite(Number(v.x))) continue;
        if (has(Number(v.x), v.y)) continue;
        if (hasSwapped(Number(v.x), v.y)) swapped += 1;
        else missing += 1;
      }
      if (swapped && swapped >= want.length / 2) add('axes', s.name);
      else if (missing || swapped) add('droppedPoints', `${missing + swapped} of "${s.name}"`);
    } else {
      const at = (cat) => s.points.find((p) => norm(p.x) === norm(cat)) ?? s.points.find((p) => sameLabel(p.x, cat));
      const lost = want.filter((v) => { const p = at(v.x); return !p || p.y === null; }).map((v) => v.x);
      if (lost.length) add('droppedPoints', `"${s.name}" at ${lost.slice(0, 3).join(', ')}`);
    }
  }
  const missingSeries = (r.series ?? []).filter((src) => valued(src).length && !matched.has(src.name)).map((src) => `"${src.name}"`);
  if (missingSeries.length) add('droppedPoints', `series ${missingSeries.join(', ')}`);

  if (!xy) {
    const original = r.categories?.length ? r.categories : (r.series?.[0]?.values ?? []).map((v) => v.x);
    // Each planned category's place in the original (a relabelled one by its closest match).
    const places = chart.categories.map((c) => {
      const i = original.findIndex((o) => norm(o) === norm(c));
      return i >= 0 ? i : original.findIndex((o) => sameLabel(o, c));
    }).filter((i) => i >= 0);
    if (places.some((p, i) => i > 0 && p < places[i - 1])) add('categoryOrder', '');
  }
  return out;
}

/** Where the original's value-axis title sits, from the reading's texts: 'above', 'beside' or null. */
export function valueTitlePlace(reading) {
  const t = (reading?.texts?.other ?? []).find((o) => /\b(y|value)[- ]axis title\b/i.test(o?.where ?? ''));
  if (!t) return null;
  if (/\babove\b|\btop\b/i.test(t.where)) return 'above';
  if (/rotat|vertical|beside|\bleft\b/i.test(t.where)) return 'beside';
  return null;
}

/**
 * The value-axis title as the original (D90, from the live Man City run): never a copy of the chart
 * title (the original's axis title instead), and above the axis where the original has it there.
 * Code puts these right rather than regenerating: neither is a judgement.
 */
function keepValueAxisTitle(data, reading, fixes) {
  const v = data.chart.valueAxis;
  const same = (a, b) => norm(a).replace(/\s+/g, ' ') === norm(b).replace(/\s+/g, ' ');
  if (v.title && data.subheading && same(v.title, data.subheading)) {
    const original = axisOf(reading, 'y')?.title ?? null;
    v.title = original && !same(original, data.subheading) ? original : null;
    fixes.push({ type: 'axisTitleRepeatedSubheading' });
  }
  if (v.title && !v.titleAbove && data.chart.kind !== 'bar' && valueTitlePlace(reading) === 'above') {
    v.titleAbove = true;
    fixes.push({ type: 'axisTitleAboveKept' });
  }
}

/**
 * Minimum change on the first call's chart (D81, D83): kept series are filled from the reading, a
 * series the reading didn't record is dropped and listed in `chart.unread`, and any other change to
 * the original must cite an accepted fix.
 */
function minimumChange(data, input, fixes) {
  const reading = input?.reading;
  const chart = data.chart;
  if (!chart || !reading?.chart) return [];
  const unread = unreadSeries(reading);
  const unreadNames = new Set(unread.map(norm));
  const kept = chart.series.filter((s) => {
    const src = sourceOf(s, reading);
    return !(src && unreadNames.has(norm(src.name)));
  });
  if (kept.length !== chart.series.length) fixes.push({ type: 'unreadSeriesDropped' });
  chart.series = kept;
  chart.unread = unread;
  for (const s of chart.series) {
    if (!s.keep) continue;
    const src = sourceOf(s, reading);
    if (!src) continue;
    const xy = XY.has(chart.kind);
    // A scatter point without a number for x can't be placed: left out, so the plan gives the series itself.
    // Labels the plan gives (an accepted fix naming points) are kept on the refilled points (D90).
    const named = xy ? s.points.filter((p) => p.label) : [];
    const all = valued(src);
    const span = (vals) => Math.max(1e-9, (Math.max(...vals) - Math.min(...vals)) * 0.02);
    const tx = named.length ? span(all.map((v) => Number(v.x)).filter(Number.isFinite)) : 0;
    const ty = named.length ? span(all.map((v) => v.y)) : 0;
    const planLabel = (v) => named.find((p) => Math.abs(Number(p.x) - Number(v.x)) <= tx && Math.abs(p.y - v.y) <= ty)?.label ?? null;
    s.points = valued(src).filter((v) => !xy || Number.isFinite(Number(v.x))).map((v) => {
      const label = v.label || (xy ? planLabel(v) : null);
      return { x: xy ? Number(v.x) : v.x, y: v.y, ...(label ? { label } : xy ? { label: null } : {}), ...(typeof v.size === 'number' ? { size: v.size } : {}) };
    });
    fixes.push({ type: 'keptFromOriginal' });
  }
  keepValueAxisTitle(data, reading, fixes);
  const accepted = (input.acceptedFixes ?? []).length;
  const errors = [];
  const declared = chart.departures ?? [];
  for (const d of declared) if (!(d.fix >= 1 && d.fix <= accepted)) errors.push(REDRAW_REGENERATE.citation(d.fix));
  for (const d of originalDepartures(chart, reading)) {
    if (!declared.some((x) => x.change === d.change && x.fix >= 1 && x.fix <= accepted)) errors.push(REDRAW_REGENERATE.departure(d.change, d.detail));
  }
  return errors;
}

/** What the chart (or table) itself must get right: the first of the plan's two calls checks this. */
function chartErrors(data) {
  const errors = [];
  if (data.chart && data.table) errors.push(REDRAW_REGENERATE.twoKinds);
  if (!data.chart && !data.table) errors.push(REDRAW_REGENERATE.noBody);
  const chart = data.chart;
  if (!chart) return errors;
  const subjects = chart.series.filter((s) => s.role === 'subject').length;
  if (subjects !== 1) errors.push(REDRAW_REGENERATE.subject(subjects));
  for (const s of chart.series) if (!s.points.length) errors.push(REDRAW_REGENERATE.points(s.name));
  const { min, max } = chart.valueAxis;
  if (min !== null && max !== null && !(min < max)) errors.push(REDRAW_REGENERATE.axis);
  if (chart.kind === 'bubble' && chart.series.some((s) => s.points.some((p) => typeof p.size !== 'number'))) errors.push(REDRAW_REGENERATE.bubble);
  return errors;
}

/**
 * The first call's check (spec D80, D81): the chart part alone, `{ redrawable, reason, subheading,
 * chart, table, source }`, against the original in `input.reading` and the accepted fixes. Anchors
 * and notes are checked on the merged slide after the second.
 */
export function checkRedrawChart(part, input = null) {
  const fixes = [];
  const data = structuredClone(part);
  if (!data.redrawable) {
    return data.reason?.trim() ? { ok: true, data, fixes } : { ok: false, errors: [REDRAW_REGENERATE.reason], fixes };
  }
  if (data.reason !== null) {
    fixes.push({ type: 'reasonStripped' });
    data.reason = null;
  }
  const errors = [...minimumChange(data, input, fixes), ...chartErrors(data)];
  return errors.length ? { ok: false, errors: [...new Set(errors)], fixes } : { ok: true, data, fixes };
}

/** The slide from the two calls: the planned chart, the agreed lead as title, the overlays and notes. */
export function mergeRedraw(lead, chartPart, finishPart) {
  return {
    redrawable: true, reason: null, title: lead,
    subheading: chartPart.subheading, chart: chartPart.chart, table: chartPart.table,
    leadNumbers: finishPart.leadNumbers, annotations: finishPart.annotations, referenceLines: finishPart.referenceLines,
    source: chartPart.source, notes: finishPart.notes,
  };
}

/**
 * @param {object} spec a schema-valid redraw spec
 * @param {{ lead: string, declinedFixes?: object[] }} input what was sent
 * @returns {{ ok: true, data: object, fixes: object[] } | { ok: false, errors: string[], fixes: object[] }}
 */
export function checkRedraw(spec, input) {
  const fixes = [];
  const errors = [];
  const data = structuredClone(spec);
  const lead = String(input.lead ?? '');
  const declined = (input.declinedFixes ?? []).map((d) => ({ fix: d.fix, reason: d.reason }));

  // Fixed in code: the title is the agreed lead, word for word; the notes carry the run's own lead
  // and declines.
  if (data.title !== lead) {
    fixes.push({ type: 'titleReset' });
    data.title = lead;
  }
  if (data.notes.agreedLead !== lead) {
    fixes.push({ type: 'notesLeadReset' });
    data.notes.agreedLead = lead;
  }
  if (JSON.stringify(data.notes.declinedFixes) !== JSON.stringify(declined)) {
    fixes.push({ type: 'notesDeclinedReset' });
    data.notes.declinedFixes = declined;
  }

  if (!data.redrawable) {
    if (!data.reason?.trim()) errors.push(REDRAW_REGENERATE.reason);
    return errors.length ? { ok: false, errors, fixes } : { ok: true, data, fixes };
  }
  if (data.reason !== null) {
    fixes.push({ type: 'reasonStripped' });
    data.reason = null;
  }
  // The slide carries its own "Illustrative data" label; a bubble that only repeats it is dropped.
  const kept = data.annotations.filter((a) => !/^\s*illustrative( data| values)?\.?\s*$/i.test(a.text));
  if (kept.length !== data.annotations.length) {
    fixes.push({ type: 'illustrativeAnnotationDropped' });
    data.annotations = kept;
  }

  errors.push(...chartErrors(data));
  const chart = data.chart;
  if (chart) {
    const names = new Set(chart.series.map((s) => s.name));
    for (const a of [...data.leadNumbers, ...data.annotations]) {
      if (a.anchor.series !== null && !names.has(a.anchor.series)) errors.push(REDRAW_REGENERATE.anchor(a.anchor.series));
    }
  }

  return errors.length ? { ok: false, errors: [...new Set(errors)], fixes } : { ok: true, data, fixes };
}

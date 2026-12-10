// Minimum change (PRD "Make these changes", CM-8, spec D81–D84): T-RD-11..13 in tests/test-plan.md.
// The redraw makes only the accepted fixes; the first call's check compares the planned chart with
// the reading; series the reading didn't record are named, never invented; the builder keeps the
// original's axes, colours, gridlines and legend. From Chris's Man City test (10 Dec 2026). No model calls.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { DEPARTURE_TEXT, REDRAW_REGENERATE, checkRedrawChart, mergeRedraw, originalDepartures } from '../../shared/redrawCheck.js';
import { checkSchema } from '../../shared/schemaCheck.js';
import { buildPptx, speakerNotes } from '../../src/redraw/buildPptx.js';
import { planSlide } from '../../src/redraw/layout.js';
import { renderPreview } from '../../src/redraw/preview.js';
import { loadPrompt } from '../../netlify/lib/prompts.mjs';
import { checkReading } from '../../netlify/lib/stages.mjs';
import { SPECS } from '../helpers/redrawSpecs.js';

const BG = `image/jpeg;base64,${readFileSync('assets/template/title-only-bg.jpg').toString('base64')}`;
const READING = JSON.parse(readFileSync('tests/fixtures/readings/MC.reading.json', 'utf8'));
const CITY = READING.chart.series[0];
const LEAD = 'Man City showed up to 3.8x times the commercial revenue for a club with their performance';
const FIX = { stage: 4, rules: ['P4'], location: 'gridlines', fix: 'Drop the gridlines.' };
const clone = (o) => structuredClone(o);
/** The check sent back this kind of change (D81); its message names where. */
const departed = (errors, change) => (errors ?? []).some((e) => e.startsWith(DEPARTURE_TEXT[change]));
const input = (acceptedFixes = []) => ({ lead: LEAD, reading: READING, acceptedFixes, declinedFixes: [] });

/** The chart part a minimum-change plan returns for the Man City original, with no accepted fixes. */
const original = () => ({
  redrawable: true, reason: null, subheading: 'COMMERCIAL REVENUE vs LEAGUE PERFORMANCE', table: null,
  source: `Source: ${READING.texts.source.replace(/^Source:\s*/, '')}`,
  chart: {
    kind: 'scatter', categories: [],
    series: [{ name: CITY.name, role: 'subject', colour: '2E75D6', from: CITY.name, keep: true, illustrative: false, cagr: null, points: [] }],
    valueAxis: { title: 'COMMERCIAL REVENUE\nPremier League Average = 1', min: 0, max: 5, log: false, reversed: false, titleAbove: true, shown: true },
    categoryAxis: { title: 'AVERAGE LEAGUE POSITION', min: 1, max: 30, log: true, reversed: true, shown: true },
    dataLabels: 'none', numberFormat: '0"×"', sort: 'none', joinInTimeOrder: true, quadrants: null,
    gridlines: true, legend: true, endLabels: false, font: { size: 14, bold: false }, departures: [],
  },
});
const cityPoints = () => CITY.values.map((v) => ({ x: v.x, y: v.y, label: v.label ?? null }));
const errorsOf = (part, i = input()) => checkRedrawChart(part, i).errors ?? [];

describe('T-RD-11: the first call rejects a change to the original that no accepted fix asks for', () => {
  it("passes the original's own chart, filling the kept series with every point", () => {
    const r = checkRedrawChart(original(), input());
    expect(r.errors ?? []).toEqual([]);
    expect(r.data.chart.series[0].points).toHaveLength(CITY.values.length);
    expect(r.data.chart.series[0].points.map((p) => [p.x, p.y])).toEqual(CITY.values.map((v) => [v.x, v.y]));
    expect(r.fixes.map((f) => f.type)).toContain('keptFromOriginal');
  });

  it("fails Chris's downloaded slide: a linear x axis running 1 to 30 and City's points cut", () => {
    const part = original();
    part.chart.categoryAxis = { ...part.chart.categoryAxis, log: false, reversed: false };
    part.chart.series[0] = { ...part.chart.series[0], keep: false, points: cityPoints().slice(0, 14) };
    const errors = errorsOf(part);
    expect(departed(errors, 'axisDirection')).toBe(true);
    expect(departed(errors, 'axisScale')).toBe(true);
    expect(departed(errors, 'droppedPoints')).toBe(true);
  });

  it('fails a swapped x and y, a new kind, a new series and a dropped series', () => {
    const swapped = original();
    swapped.chart.series[0] = { ...swapped.chart.series[0], keep: false, points: cityPoints().map((p) => ({ ...p, x: p.y, y: p.x })) };
    expect(departed(errorsOf(swapped), 'axes')).toBe(true);

    const line = original();
    line.chart.kind = 'line';
    expect(departed(errorsOf(line), 'kind')).toBe(true);

    const added = original();
    added.chart.series.push({ name: 'League average', role: 'comparison', colour: null, from: null, keep: false, illustrative: true, cagr: null, points: [{ x: 10, y: 1 }] });
    expect(departed(errorsOf(added), 'newSeries')).toBe(true);

    const none = original();
    none.chart.series[0] = { ...none.chart.series[0], from: null, name: 'Man City', keep: false, points: cityPoints() };
    none.chart.series.push({ ...clone(none.chart.series[0]), name: 'Placeholder', role: 'comparison' });
    expect(departed(errorsOf(none), 'droppedPoints')).toBe(true);
  });

  it('passes a change that cites an accepted fix, and fails one that cites no accepted fix', () => {
    const part = original();
    part.chart.categoryAxis = { ...part.chart.categoryAxis, log: false };
    part.chart.departures = [{ change: 'axisScale', fix: 1 }];
    expect(errorsOf(part, input([FIX]))).toEqual([]);
    expect(errorsOf(part, input([]))).toContain(REDRAW_REGENERATE.citation(1));
  });

  it("never invents the series the reading didn't record: it is dropped in code and listed as unread", () => {
    const part = original();
    part.chart.series.push({ name: 'Other Premier League club-seasons', role: 'comparison', colour: 'BFBFBF', from: null, keep: false, illustrative: true, cagr: null, points: [{ x: 5, y: 2 }, { x: 10, y: 1 }] });
    const r = checkRedrawChart(part, input());
    expect(r.errors ?? []).toEqual([]);
    expect(r.data.chart.series.map((s) => s.name)).toEqual([CITY.name]);
    expect(r.data.chart.unread).toEqual(['Other Premier League club-seasons', 'Trend, other clubs']);
    expect(r.fixes.map((f) => f.type)).toContain('unreadSeriesDropped');
  });

  describe('category charts', () => {
    const bars = {
      kind: 'data',
      chart: {
        type: 'bar', orientation: 'horizontal', stacking: 'none', categories: ['Vietnam', 'Thailand', 'Indonesia'],
        series: [{ name: 'CAGR', colour: '033D93', axis: 'primary', labelledDirectly: false, values: [{ x: 'Vietnam', y: 9.8 }, { x: 'Thailand', y: 6.1 }, { x: 'Indonesia', y: 5.2 }] }],
        axes: [{ axis: 'x', title: null, unit: null, min: null, max: null, shown: true }, { axis: 'y', title: null, unit: '%', min: 0, max: 10, shown: true }],
      },
    };
    const part = () => {
      const { leadNumbers: _l, annotations: _a, referenceLines: _r, notes: _n, title: _t, ...rest } = clone(SPECS.bar);
      rest.chart.series[0] = { ...rest.chart.series[0], from: 'CAGR' };
      return rest;
    };
    const barInput = { lead: SPECS.bar.title, reading: bars, acceptedFixes: [], declinedFixes: [] };

    it("passes the original bars, and fails a changed order, columns, a reversed value axis or a dropped bar", () => {
      expect(errorsOf(part(), barInput)).toEqual([]);
      const order = part();
      order.chart.categories = ['Indonesia', 'Thailand', 'Vietnam'];
      expect(departed(errorsOf(order, barInput), 'categoryOrder')).toBe(true);
      const cols = part();
      cols.chart.kind = 'column';
      expect(departed(errorsOf(cols, barInput), 'orientation')).toBe(true);
      const rev = part();
      rev.chart.valueAxis.reversed = true;
      expect(departed(errorsOf(rev, barInput), 'axisDirection')).toBe(true);
      const dropped = part();
      dropped.chart.categories = ['Vietnam', 'Thailand'];
      dropped.chart.series[0].points = dropped.chart.series[0].points.slice(0, 2);
      expect(departed(errorsOf(dropped, barInput), 'droppedPoints')).toBe(true);
    });

    it('a category relabelled by a typo fix is the same category, not a dropped point (C06 in the P-3 rerun)', () => {
      const typo = clone(bars);
      typo.chart.categories[1] = 'Thialand';
      typo.chart.series[0].values[1].x = 'Thialand';
      expect(errorsOf(part(), { ...barInput, reading: typo })).toEqual([]);
      const message = errorsOf((() => { const d = part(); d.chart.series[0].points[2].y = null; return d; })(), barInput)[0];
      expect(message).toContain('"CAGR" at Indonesia');
    });

    it('finds no departures for a kind the builder cannot draw (a pie)', () => {
      const pie = { ...bars, chart: { ...bars.chart, type: 'pie' } };
      expect(originalDepartures(part().chart, pie).map((d) => d.change)).not.toContain('kind');
    });
  });

  it("the reading regenerates a scatter whose x is a season, not the x-axis value (seen in the rerun)", () => {
    expect(checkReading(READING).ok).toBe(true);
    const seasons = clone(READING);
    seasons.chart.series[0].values = seasons.chart.series[0].values.map((v) => ({ ...v, x: v.label ?? '2009/10' }));
    expect(checkReading(seasons).errors[0]).toMatch(/each point's x is its value on the x axis/);
  });

  it('redraw prompt 1.4 and later drops class style unless a fix asks for it', () => {
    const p = loadPrompt('redraw-plan');
    expect(Number(p.version)).toBeGreaterThanOrEqual(1.4);
    expect(p.text).not.toMatch(/unless it breaks the class style/);
    expect(p.text).toMatch(/Minimum change/);
  });
});

/** The whole Man City slide, as the two calls would leave it. */
function slide(part = checkRedrawChart(original(), input()).data) {
  return mergeRedraw(LEAD, part, { leadNumbers: [], annotations: [], referenceLines: [{ axis: 'y', value: 1, label: 'League average' }], notes: { agreedLead: LEAD, acceptedFixes: [], declinedFixes: [], dataToSource: [] } });
}

async function chartXml(spec) {
  const { bytes, plan } = await buildPptx(spec, { background: BG });
  const zip = await JSZip.loadAsync(bytes);
  const name = Object.keys(zip.files).find((f) => /^ppt\/charts\/chart\d+\.xml$/.test(f));
  return { xml: await zip.file(name).async('string'), slideXml: await zip.file('ppt/slides/slide1.xml').async('string'), plan };
}

describe('T-RD-12: series the reading didn\'t record are named, not invented', () => {
  it('on the slide and under "Data you must source"', async () => {
    const spec = slide();
    expect(checkSchema('redraw-spec', spec).errors).toEqual([]);
    const { slideXml } = await chartXml(spec);
    expect(slideXml).toContain('Not read from your chart: Other Premier League club-seasons; Trend, other clubs. Add them from your data.');
    expect(speakerNotes(spec)).toContain('Other Premier League club-seasons: not read from your chart; add the real values.');
  });
});

describe('T-RD-13: the builder against the original', () => {
  it("keeps the Man City axes: x reversed on a log scale, the value-axis title above the axis, gridlines, legend, City's colour", async () => {
    const { xml, plan } = await chartXml(slide());
    const xAxis = xml.match(/<c:valAx>[\s\S]*?<\/c:valAx>/g)[0];
    expect(xAxis).toContain('<c:logBase val="10"/>');
    expect(xAxis).toContain('<c:orientation val="maxMin"/>');
    // The value axis stays on the left: it crosses the reversed x axis at its high end.
    expect(xml.match(/<c:valAx>[\s\S]*?<\/c:valAx>/g)[1]).toContain('<c:crosses val="max"/>');
    expect(plan.toSlide(1, 2).x).toBeGreaterThan(plan.toSlide(30, 2).x);
    const P = plan.plot;
    const mid = plan.toSlide(Math.sqrt(30), 2).x;
    expect(mid).toBeCloseTo(P.x + P.w / 2, 6);
    expect(xml).toContain('<c:majorGridlines>');
    expect(xml).toContain('<c:legend>');
    expect(xml.match(/<c:ser>[\s\S]*?<\/c:ser>/g)[0]).toContain('2E75D6');
    const title = plan.overlays.find((o) => o.role === 'axisTitle');
    expect(title.text).toMatch(/^COMMERCIAL REVENUE/);
    expect(title.y + title.h).toBeLessThanOrEqual(P.y + 1e-9);
    expect(plan.overlays.some((o) => o.role === 'seriesLabel')).toBe(false);
    expect(plan.subheading.text).toBe('COMMERCIAL REVENUE vs LEAGUE PERFORMANCE');
  });

  it("draws a bar chart's categories top to bottom in the original's order, values left to right", async () => {
    const { xml, plan } = await chartXml(SPECS.bar);
    expect(xml).toContain('<c:barDir val="bar"/>');
    // PowerPoint draws the first category at the bottom, so the builder writes them in reverse.
    const cats = [...xml.match(/<c:cat>[\s\S]*?<\/c:cat>/)[0].matchAll(/<c:v>([^<]*)<\/c:v>/g)].map((m) => m[1]);
    expect(cats).toEqual(['Indonesia', 'Thailand', 'Vietnam']);
    expect(xml.match(/<c:catAx>[\s\S]*?<\/c:catAx>/)[0]).toContain('<c:orientation val="minMax"/>');
    expect(xml.match(/<c:valAx>[\s\S]*?<\/c:valAx>/)[0]).toContain('<c:orientation val="minMax"/>');
    expect(plan.toSlide(0, 5).y).toBeLessThan(plan.toSlide(2, 5).y);
    expect(plan.toSlide(0, 9).x).toBeGreaterThan(plan.toSlide(0, 1).x);
    const rev = clone(SPECS.bar);
    rev.chart.valueAxis.reversed = true;
    const r = await chartXml(rev);
    expect(r.xml.match(/<c:valAx>[\s\S]*?<\/c:valAx>/)[0]).toContain('<c:orientation val="maxMin"/>');
    expect(r.plan.toSlide(0, 9).x).toBeLessThan(r.plan.toSlide(0, 1).x);
  });

  it('a scatter joined in time order joins the subject only', async () => {
    const spec = slide();
    spec.chart.series.push({ name: 'Arsenal', role: 'comparison', colour: 'A6A6A6', from: null, keep: false, illustrative: false, cagr: null, points: [{ x: 4, y: 2.5, label: null }, { x: 3, y: 2.8, label: null }] });
    const { xml } = await chartXml(spec);
    const sers = xml.match(/<c:ser>[\s\S]*?<\/c:ser>/g);
    const line = (ser) => ser.match(/<c:spPr>[\s\S]*?<\/c:spPr>/)[0];
    expect(line(sers[0])).not.toContain('<a:ln><a:noFill/></a:ln>');
    expect(line(sers[1])).toContain('<a:ln><a:noFill/></a:ln>');
  });

  it('the preview draws the Man City slide', async () => {
    const background = await loadImage(readFileSync('assets/template/title-only-bg.jpg'));
    const png = await renderPreview(slide(), { createCanvas, background, ppi: 60 }).encode('png');
    expect(png.subarray(1, 4).toString()).toBe('PNG');
  });
});

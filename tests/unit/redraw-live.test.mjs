// T-RD-14..18 (CM-8, spec D90): faults on the slide from the live Man City run, 10 Dec 2026
// (tests/fixtures/specs/MC-live.spec.json is that run's plan, as the site saved it). No model calls.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { checkRedrawChart } from '../../shared/redrawCheck.js';
import { buildPptx } from '../../src/redraw/buildPptx.js';
import { planSlide } from '../../src/redraw/layout.js';
import { config } from '../../shared/limits.js';

const BG = `image/jpeg;base64,${readFileSync('assets/template/title-only-bg.jpg').toString('base64')}`;
const READING = JSON.parse(readFileSync('tests/fixtures/readings/MC.reading.json', 'utf8'));
const live = () => JSON.parse(readFileSync('tests/fixtures/specs/MC-live.spec.json', 'utf8'));
const R = config.redraw;
const fix = (text) => ({ stage: 4, rules: ['P3'], location: 'chart title', fix: text });

async function chartXml(spec) {
  const { bytes, plan } = await buildPptx(spec, { background: BG });
  const zip = await JSZip.loadAsync(bytes);
  const name = Object.keys(zip.files).find((f) => /^ppt\/charts\/chart\d+\.xml$/.test(f));
  return { xml: await zip.file(name).async('string'), plan };
}

/** The chart part of the live plan, as the first call returned it. */
function chartPart() {
  const s = live();
  return { redrawable: true, reason: null, subheading: s.subheading, chart: s.chart, table: null, source: s.source };
}

describe('T-RD-14: the value-axis title stays where the original had it, and never repeats the chart title', () => {
  it('restores titleAbove when the reading has the value-axis title above the axis', () => {
    const r = checkRedrawChart(chartPart(), { reading: READING, acceptedFixes: [fix("Retitle as 'Commercial revenue vs Premier League average (×), 2008/09–2024/25'")], declinedFixes: [] });
    expect(r.data.chart.valueAxis.titleAbove).toBe(true);
    expect(r.fixes.map((f) => f.type)).toContain('axisTitleAboveKept');
  });

  it("drops a value-axis title that repeats the chart title, and uses the original's axis title", () => {
    const r = checkRedrawChart(chartPart(), { reading: READING, acceptedFixes: [], declinedFixes: [] });
    expect(r.data.chart.valueAxis.title).toBe('COMMERCIAL REVENUE');
    expect(r.fixes.map((f) => f.type)).toContain('axisTitleRepeatedSubheading');
  });
});

describe('T-RD-15: a log axis is labelled at the original’s ticks, not only at powers of ten', () => {
  it('hides PowerPoint’s own x labels and sets 30, 20, 10, 5, 3, 2, 1 under the axis', async () => {
    const { xml, plan } = await chartXml(live());
    const xAxis = xml.match(/<c:valAx>[\s\S]*?<\/c:valAx>/g)[0];
    expect(xAxis).toContain('<c:tickLblPos val="none"/>');
    const ticks = plan.overlays.filter((o) => o.role === 'tickLabel');
    expect(ticks.map((t) => t.text)).toEqual(['1', '2', '3', '5', '10', '20', '30']);
    const P = plan.plot;
    for (const t of ticks) {
      expect(t.y).toBeGreaterThanOrEqual(P.y + P.h - 1e-9);
      expect(Math.abs(t.x + t.w / 2 - plan.toSlide(Number(t.text), 1).x)).toBeLessThan(1e-6);
    }
    // PowerPoint's own axis title would ride up onto the ticks once its labels are hidden.
    const title = plan.overlays.find((o) => o.role === 'categoryTitle');
    expect(title.y).toBeGreaterThanOrEqual(Math.max(...ticks.map((t) => t.y + t.h)) - 1e-9);
    expect(xAxis).not.toContain('<c:title>');
    // Reversed: 30 on the left, 1 on the right.
    expect(ticks.find((t) => t.text === '30').x).toBeLessThan(ticks.find((t) => t.text === '1').x);
  });
});

describe('T-RD-16: every lead number sits by its point or has a pointer to it', () => {
  it('the three ratios to trend', () => {
    const plan = planSlide(live());
    const nums = plan.overlays.filter((o) => o.role === 'leadNumber');
    expect(nums).toHaveLength(3);
    for (const n of nums) {
      const gap = Math.hypot(Math.max(n.x - n.anchor.x, 0, n.anchor.x - n.x - n.w), Math.max(n.y - n.anchor.y, 0, n.anchor.y - n.y - n.h));
      const pointer = plan.lines.some((l) => l.role === 'pointer' && Math.abs(l.x2 - n.anchor.x) < 1e-9 && Math.abs(l.y2 - n.anchor.y) < 1e-9
        && l.x1 >= n.x - 1e-9 && l.x1 <= n.x + n.w + 1e-9 && l.y1 >= n.y - 1e-9 && l.y1 <= n.y + n.h + 1e-9);
      expect(gap <= 0.3 || pointer, `${n.text} is ${gap.toFixed(2)} in from its point with no pointer`).toBe(true);
    }
  });
});

describe('T-RD-17: the source line fits on the slide', () => {
  it('a three-line source moves up and the chart makes room', () => {
    const plan = planSlide(live());
    expect(plan.source.y + plan.source.h).toBeLessThanOrEqual(R.slide.height - 0.05 + 1e-9);
    expect(plan.source.h).toBeGreaterThanOrEqual(2.5 * 12 / 72);
    expect(plan.frame.y + plan.frame.h).toBeLessThanOrEqual(plan.source.y + 1e-9);
  });

  it('a one-line source keeps its place', () => {
    const spec = live();
    spec.source = 'Source: Deloitte Football Money League.';
    const plan = planSlide(spec);
    expect(plan.source.y).toBe(R.source.y);
  });
});

describe('T-RD-18: callouts keep off the joined line and the reference lines', () => {
  it('no callout covers a segment of City’s line or the league-average line', () => {
    const plan = planSlide(live());
    const s = live().chart.series[0].points.map((p) => plan.toSlide(p.x, p.y));
    const avg = plan.toSlide(plan.xBounds.min, 1).y;
    for (const a of plan.overlays.filter((o) => o.role === 'annotation')) {
      const inBox = (x, y) => x > a.x + 0.02 && x < a.x + a.w - 0.02 && y > a.y + 0.02 && y < a.y + a.h - 0.02;
      for (let i = 1; i < s.length; i++) {
        for (let t = 0; t <= 1; t += 0.05) {
          expect(inBox(s[i - 1].x + (s[i].x - s[i - 1].x) * t, s[i - 1].y + (s[i].y - s[i - 1].y) * t), `"${a.text}" covers City's line`).toBe(false);
        }
      }
      expect(avg > a.y + 0.02 && avg < a.y + a.h - 0.02, `"${a.text}" covers the league-average line`).toBe(false);
    }
  });
});

describe('T-RD-19: points an accepted fix asks to label keep their labels when the series is kept', () => {
  it('2021/22 and 2022/23 named by the plan survive the refill from the reading', () => {
    const part = chartPart();
    const city = part.chart.series[0];
    city.points = [{ x: 4, y: 3.6, label: '2021/22' }, { x: 3.5, y: 3.5, label: '2022/23' }];
    const r = checkRedrawChart(part, { reading: READING, acceptedFixes: [fix('Label 2021/22 and 2022/23 where the fall begins')], declinedFixes: [] });
    const labels = r.data.chart.series[0].points.filter((p) => p.label).map((p) => p.label);
    expect(labels).toEqual(expect.arrayContaining(['2008/09', '2011/12', '2021/22', '2022/23', '2024/25']));
    expect(r.data.chart.series[0].points).toHaveLength(READING.chart.series[0].values.length);
  });
});

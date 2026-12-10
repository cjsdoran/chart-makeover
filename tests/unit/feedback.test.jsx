// @vitest-environment jsdom
// T-FB-1..4 (CM-13, spec §9.0, D89): one point of feedback before the slide, sent to the Netlify
// form chart-makeover-feedback and printed in the record. The send is faked; no network.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import App from '../../src/App.jsx';
import { FORM_FIELDS, FORM_NAME, encodeFeedback, sendFeedback } from '../../src/feedback/send.js';
import { validateFeedback } from '../../src/feedback/validate.js';
import { loadSaved, saveSession } from '../../src/store/session.js';
import { config } from '../../shared/limits.js';
import { memoryStorage } from '../helpers/storage.js';
import { SPECS } from '../helpers/redrawSpecs.js';
import { atChanges, SETUP } from '../helpers/runs.js';

afterEach(cleanup);

const IDEA = 'Let me paste the lead from my deck';

describe('T-FB-1: the hidden Netlify form matches what the app posts', () => {
  it('index.html has the form, honeypot and form-name, with exactly the posted fields', () => {
    const doc = new DOMParser().parseFromString(readFileSync('index.html', 'utf8'), 'text/html');
    const form = doc.querySelector(`form[name="${FORM_NAME}"]`);
    expect(FORM_NAME).toBe('chart-makeover-feedback');
    expect(form.getAttribute('data-netlify')).toBe('true');
    expect(form.getAttribute('netlify-honeypot')).toBe('bot-field');
    expect(form.hidden).toBe(true);
    expect(form.querySelector('input[name="form-name"]').getAttribute('value')).toBe(FORM_NAME);
    const names = [...form.querySelectorAll('[name]')].map((el) => el.getAttribute('name')).filter((n) => !['form-name', 'bot-field'].includes(n));
    expect(names).toEqual(FORM_FIELDS);
    const posted = [...new URLSearchParams(encodeFeedback({ ...atChanges(), feedback: { text: IDEA, submittedAt: 't' } }, 't')).keys()];
    expect(posted).toEqual(['form-name', ...FORM_FIELDS]);
  });
});

describe('T-FB-2: the body and the rules', () => {
  it('posts the student, case, attempt, outcome, the improvement, the time and the app version', async () => {
    const session = { ...atChanges(), feedback: { text: `  ${IDEA} `, submittedAt: '2026-12-10T10:00:00.000Z' } };
    const fetchImpl = vi.fn(async () => ({ ok: true }));
    await sendFeedback(session, session.feedback.submittedAt, fetchImpl);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('/');
    expect(init).toMatchObject({ method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    expect(Object.fromEntries(new URLSearchParams(init.body))).toEqual({
      'form-name': 'chart-makeover-feedback', student_name: SETUP.name, student_id: SETUP.studentId, course: config.course,
      case_name: SETUP.caseName, attempt_id: session.attemptId,
      outcome: 'Lead: passed in round 2; Data fit: passed in round 2; Chart choice: passed in round 1; Polish: passed in round 1; Fit check: passed in round 1',
      improvement: IDEA, submitted_at: '2026-12-10T10:00:00.000Z', app_version: config.appVersion,
    });
    await expect(sendFeedback(session, 't', async () => ({ ok: false, status: 500 }))).rejects.toThrow(/500/);
  });

  it('needs at least 3 words and at most 300 characters', () => {
    expect(validateFeedback('')).toBe('Write one thing that would improve Chart Makeover.');
    expect(validateFeedback('More charts')).toBe('Write at least 3 words.');
    expect(validateFeedback('word '.repeat(70))).toMatch(/^Keep it to 300 characters/);
    expect(validateFeedback(IDEA)).toBeNull();
  });
});

function fakeRedraw() {
  return {
    plan: vi.fn(async (body) => ({ ok: true, result: body.part === 'chart' ? { chart: { ...SPECS.line } } : { spec: SPECS.line, promptVersion: 'redraw-plan 1.3', servedBy: 'claude-opus-5-5' } })),
    download: vi.fn(async () => {}),
    preview: vi.fn(async () => 'data:image/png;base64,iVBORw0KGgo='),
    record: vi.fn(async (session) => ({ fileName: `${session.attemptId}.pdf`, pageCount: 4, replacedCharacters: 0 })),
  };
}

function start(sendFeedbackImpl) {
  const storage = memoryStorage();
  saveSession(atChanges(), storage);
  render(<App storage={storage} screens={{ redraw: fakeRedraw(), sendFeedback: sendFeedbackImpl }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Resume where you left off' }));
  return storage;
}

describe('T-FB-3: on screen, before the slide', () => {
  it('asks for the feedback first; a short answer is refused; sending shows Make these changes and the status', async () => {
    const send = vi.fn(async () => true);
    const storage = start(send);
    expect(screen.getByRole('heading', { name: config.feedbackForm.heading })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Make these changes' })).toBeNull();
    const box = screen.getByLabelText(config.feedbackForm.label);
    fireEvent.change(box, { target: { value: 'More charts' } });
    fireEvent.click(screen.getByRole('button', { name: config.feedbackForm.button }));
    expect(screen.getByText(/Write at least 3 words/)).toBeTruthy();
    expect(send).not.toHaveBeenCalled();

    fireEvent.change(box, { target: { value: IDEA } });
    fireEvent.click(screen.getByRole('button', { name: config.feedbackForm.button }));
    expect(screen.getByRole('button', { name: 'Make these changes' })).toBeTruthy();
    await screen.findByText('Your feedback has been sent to your instructor.');
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].feedback.text).toBe(IDEA);
    const saved = loadSaved(storage).session.feedback;
    expect(saved).toMatchObject({ text: IDEA, sendStatus: 'sent' });
    expect(saved.submittedAt).toBe(send.mock.calls[0][1]);
  });

  it('a failed send says so and Try sending again sends it once more; the slide does not wait', async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error('HTTP 500')).mockResolvedValueOnce(true);
    start(send);
    fireEvent.change(screen.getByLabelText(config.feedbackForm.label), { target: { value: IDEA } });
    fireEvent.click(screen.getByRole('button', { name: config.feedbackForm.button }));
    await screen.findByText(/Your feedback couldn't be sent/);
    expect(screen.getByRole('button', { name: 'Make these changes' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try sending again' }));
    await screen.findByText('Your feedback has been sent to your instructor.');
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][1]).toBe(send.mock.calls[0][1]);
  });
});

describe('T-FB-4: the record keeps the feedback', () => {
  it('prints it in the record', async () => {
    const pdfLib = await import('pdf-lib');
    const { buildRecord } = await import('../../src/record/buildRecord.js');
    const session = { ...atChanges(), feedback: { text: IDEA, submittedAt: '2026-12-10T10:00:00.000Z', sendStatus: 'sent' } };
    const { bytes } = await buildRecord(session, { lib: pdfLib });
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, isEvalSupported: false }).promise;
    let all = '';
    for (let i = 1; i <= doc.numPages; i++) all += (await (await doc.getPage(i)).getTextContent()).items.map((x) => x.str).join(' ');
    all = all.replace(/\s+/g, ' ');
    expect(all).toContain('Your feedback on Chart Makeover');
    expect(all).toContain(IDEA);
  });
});

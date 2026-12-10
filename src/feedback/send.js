// Sends the student's one point of feedback on the app to the instructor through Netlify Forms
// (CM-13, spec §9.0), as Hot Seat does. Netlify finds the form from the hidden copy in index.html
// at build time; its field names must match FORM_FIELDS (T-FB-1). The slide and the record never
// depend on this send.
import { config } from '../../shared/limits.js';
import { STAGE_NAMES } from '../engine/engine.js';
import { stageOutcome } from '../record/buildRecord.js';

export const FORM_NAME = 'chart-makeover-feedback';

export const FORM_FIELDS = [
  'student_name', 'student_id', 'course', 'case_name', 'attempt_id', 'outcome', 'improvement', 'submitted_at', 'app_version',
];

/** Each stage's outcome, as in the record header. */
export function runOutcome(run) {
  return [1, 2, 3, 4, 5].map((n) => `${STAGE_NAMES[n]}: ${stageOutcome(run, n)}`).join('; ');
}

/** The form body as Netlify expects it: URL-encoded, with form-name. */
export function encodeFeedback(session, submittedAt) {
  const data = {
    'form-name': FORM_NAME,
    student_name: session.setup?.name ?? '',
    student_id: session.setup?.studentId ?? '',
    course: config.course,
    case_name: session.setup?.caseName ?? '',
    attempt_id: session.attemptId,
    outcome: runOutcome(session.run),
    improvement: String(session.feedback?.text ?? '').trim(),
    submitted_at: submittedAt,
    app_version: config.appVersion,
  };
  return new URLSearchParams(data).toString();
}

export async function sendFeedback(session, submittedAt, fetchImpl = globalThis.fetch) {
  const res = await fetchImpl('/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: encodeFeedback(session, submittedAt),
  });
  if (!res.ok) throw new Error(`Form submission failed: HTTP ${res.status}`);
  return true;
}

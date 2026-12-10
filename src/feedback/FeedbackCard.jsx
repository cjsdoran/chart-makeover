import { useState } from 'react';
import { config } from '../../shared/limits.js';
import { validateFeedback } from './validate.js';
import { sendFeedback } from './send.js';

const SEND_TEXT = {
  sending: 'Sending your feedback to your instructor…',
  sent: 'Your feedback has been sent to your instructor.',
  failed: "Your feedback couldn't be sent. It is still in your record.",
};

/**
 * One point of feedback on the app (CM-13, spec §9.0), before the slide. The draft autosaves with
 * the session. On submit it goes into the session (and so the record) and, separately, to the
 * instructor through Netlify Forms; nothing waits for that send.
 */
export function FeedbackCard({ session, updateSession, send = sendFeedback }) {
  const text = session.feedback?.draft ?? '';
  const [tried, setTried] = useState(false);
  const error = tried ? validateFeedback(text) : null;
  const form = config.feedbackForm;
  const setText = (value) => updateSession((s) => ({ feedback: { ...(s.feedback ?? {}), draft: value } }));

  function submit(e) {
    e.preventDefault();
    setTried(true);
    if (validateFeedback(text)) {
      document.getElementById('feedback-text')?.focus();
      return;
    }
    const submittedAt = new Date().toISOString();
    const feedback = { text: text.trim(), submittedAt, sendStatus: null };
    updateSession(() => ({ feedback }), { immediate: true });
    sendToInstructor({ updateSession, send }, { ...session, feedback }, submittedAt);
  }

  return (
    <form className="panel feedback" onSubmit={submit} noValidate aria-labelledby="feedback-heading">
      <h2 id="feedback-heading">{form.heading}</h2>
      <p>{form.intro}</p>
      <div className="field">
        <label htmlFor="feedback-text">{form.label}</label>
        <textarea id="feedback-text" rows={3} value={text} onChange={(e) => setText(e.target.value)}
          aria-invalid={error ? 'true' : undefined} aria-describedby={`feedback-count${error ? ' feedback-error' : ''}`} />
        <p className={`counter${text.trim().length > form.maxChars ? ' over' : ''}`} id="feedback-count">{text.trim().length} / {form.maxChars} characters</p>
        {error && <p className="field-error" id="feedback-error"><strong>Error:</strong> {error}</p>}
      </div>
      <div className="actions"><button type="submit" className="btn">{form.button}</button></div>
    </form>
  );
}

/** Sends the submitted feedback and records how it went. */
export async function sendToInstructor({ updateSession, send = sendFeedback }, session, submittedAt) {
  const set = (sendStatus) => updateSession((s) => ({ feedback: { ...s.feedback, sendStatus } }), { immediate: true });
  set('sending');
  try {
    await send(session, submittedAt);
    set('sent');
  } catch (err) {
    console.warn('Chart Makeover feedback not sent', err?.message);
    set('failed');
  }
}

/** The send status line, with Try sending again after a failure. */
export function FeedbackStatus({ session, updateSession, send = sendFeedback }) {
  const fb = session.feedback;
  if (!fb?.submittedAt || !fb.sendStatus) return null;
  return (
    <p className={fb.sendStatus === 'failed' ? 'form-error' : 'status'} role="status" aria-live="polite">
      {SEND_TEXT[fb.sendStatus]}{' '}
      {fb.sendStatus === 'failed' && (
        <button type="button" className="btn small secondary" onClick={() => sendToInstructor({ updateSession, send }, session, fb.submittedAt)}>Try sending again</button>
      )}
    </p>
  );
}

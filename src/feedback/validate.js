// The feedback on the app (CM-13, spec §9.0): one improvement, at least 3 words, at most 300 characters.
import { config } from '../../shared/limits.js';
import { countWords } from '../extract/text.js';

/** @returns {string|null} what's wrong with the answer, or null when it can be sent */
export function validateFeedback(text) {
  const { minWords, maxChars } = config.feedbackForm;
  const v = String(text ?? '').trim();
  if (!v) return 'Write one thing that would improve Chart Makeover.';
  if (countWords(v) < minWords) return `Write at least ${minWords} words.`;
  if (v.length > maxChars) return `Keep it to ${maxChars} characters (now ${v.length}).`;
  return null;
}

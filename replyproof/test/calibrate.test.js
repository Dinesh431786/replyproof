import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggestThreshold, MIN_REVIEWS } from '../src/core/calibrate.js';

// A QA lead's verdict on ReplyProof's decision gives the true answer for that ticket:
// flag+agree / pass+disagree -> the reply really was wrong; flag+disagree / pass+agree -> it was right.
const r = (outcome, p, verdict) => ({ outcome, pContradicts: p, pFalseFix: 0, verdict });

test('suggestThreshold: needs enough reviewed flag/pass decisions first', () => {
  const few = Array.from({ length: MIN_REVIEWS - 1 }, () => r('flag', 0.99, 'agree'));
  assert.deepEqual(suggestThreshold(few, 0.8), { ready: false, reviewed: MIN_REVIEWS - 1, needed: MIN_REVIEWS });
  assert.equal(MIN_REVIEWS, 20);
});

test('suggestThreshold: finds the flag threshold that agrees most with the QA team', () => {
  // Truly wrong replies score 0.7-0.99; truly right ones score <= 0.6. Current threshold 0.8 misses the 0.7-0.75 ones.
  const reviews = [
    ...Array.from({ length: 10 }, () => r('flag', 0.95, 'agree')),
    ...Array.from({ length: 4 }, () => r('pass', 0.72, 'disagree')), // missed: really wrong
    ...Array.from({ length: 8 }, () => r('pass', 0.1, 'agree')),
    ...Array.from({ length: 2 }, () => r('pass', 0.6, 'agree')),
  ];
  const s = suggestThreshold(reviews, 0.8);
  assert.equal(s.ready, true);
  assert.equal(s.reviewed, 24);
  assert.equal(s.current.agreement, 20 / 24);
  assert.equal(s.suggested.threshold, 0.65);
  assert.equal(s.suggested.agreement, 1);
});

test('suggestThreshold: keeps the current threshold when nothing does better; ignores review-band and unscored rows', () => {
  const reviews = [
    ...Array.from({ length: 12 }, () => r('flag', 0.97, 'agree')),
    ...Array.from({ length: 10 }, () => r('pass', 0.05, 'agree')),
    r('review', 0.5, 'agree'),
    { outcome: 'error', pContradicts: null, pFalseFix: null, verdict: 'agree' },
  ];
  const s = suggestThreshold(reviews, 0.8);
  assert.equal(s.reviewed, 22);
  assert.equal(s.suggested.threshold, 0.8);
  assert.equal(s.suggested.agreement, 1);
});

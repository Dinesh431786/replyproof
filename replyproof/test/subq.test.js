import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gradeWithSnap, SubqError, SNAP_MODEL, SNAP_URL } from '../src/subq/client.js';
import { consumeBudget } from '../src/core/budget.js';

const KEY = 'sk-test-SECRET-123456789';
const okBody = { model: 'subq-snap-1.3', answers: { contradicts_kb: { type: 'noul', noul: 0.97 } }, usage: { input_tokens: 812, output_tokens: 0 } };

function fakeFetch(sequence) {
  const calls = [];
  const fn = async (url, opts) => {
    calls.push({ url, opts });
    const next = sequence[Math.min(calls.length - 1, sequence.length - 1)];
    return { ok: next.status >= 200 && next.status < 300, status: next.status, json: async () => next.body, text: async () => JSON.stringify(next.body ?? {}) };
  };
  fn.calls = calls;
  return fn;
}
const noSleep = async () => {};

test('gradeWithSnap: posts model, state and questions with bearer key', async () => {
  const f = fakeFetch([{ status: 200, body: okBody }]);
  const res = await gradeWithSnap({ state: { a: 1 }, questions: { q: {} }, apiKey: KEY, fetchImpl: f, sleep: noSleep });
  assert.equal(res.answers.contradicts_kb.noul, 0.97);
  assert.equal(res.usage.input_tokens, 812);
  assert.equal(f.calls[0].url, SNAP_URL);
  assert.equal(SNAP_URL, 'https://api.subq.ai/v1/systemone');
  const sent = JSON.parse(f.calls[0].opts.body);
  assert.deepEqual(sent, { model: SNAP_MODEL, state: { a: 1 }, questions: { q: {} } });
  assert.equal(SNAP_MODEL, 'subq-snap-1.3');
  assert.equal(f.calls[0].opts.headers.Authorization, `Bearer ${KEY}`);
});

test('gradeWithSnap: retries 429 twice then succeeds', async () => {
  const slept = [];
  const f = fakeFetch([{ status: 429, body: {} }, { status: 429, body: {} }, { status: 200, body: okBody }]);
  const res = await gradeWithSnap({ state: {}, questions: {}, apiKey: KEY, fetchImpl: f, sleep: async (ms) => slept.push(ms) });
  assert.equal(res.answers.contradicts_kb.noul, 0.97);
  assert.equal(f.calls.length, 3);
  assert.deepEqual(slept, [500, 1000]);
});

test('gradeWithSnap: 400 throws SubqError without leaking the key', async () => {
  const f = fakeFetch([{ status: 400, body: { detail: { message: 'bad request' } } }]);
  await assert.rejects(
    gradeWithSnap({ state: {}, questions: {}, apiKey: KEY, fetchImpl: f, sleep: noSleep }),
    (err) => err instanceof SubqError && err.status === 400 && !String(err.message).includes(KEY),
  );
  assert.equal(f.calls.length, 1);
});

test('gradeWithSnap: five 503s throws SubqError 503', async () => {
  const f = fakeFetch([{ status: 503, body: {} }]);
  await assert.rejects(
    gradeWithSnap({ state: {}, questions: {}, apiKey: KEY, fetchImpl: f, sleep: noSleep }),
    (err) => err instanceof SubqError && err.status === 503,
  );
  assert.equal(f.calls.length, 5);
});

test('gradeWithSnap: missing key throws before any request', async () => {
  const f = fakeFetch([{ status: 200, body: okBody }]);
  await assert.rejects(gradeWithSnap({ state: {}, questions: {}, apiKey: '', fetchImpl: f, sleep: noSleep }), SubqError);
  assert.equal(f.calls.length, 0);
});

test('gradeWithSnap: a 429 with Retry-After waits as long as asked (at most 30 s)', async () => {
  const slept = [];
  let n = 0;
  const f = async () => (n++ < 2
    ? { ok: false, status: 429, headers: { get: () => (n === 1 ? '7' : '600') }, json: async () => ({}) }
    : { ok: true, status: 200, json: async () => okBody });
  await gradeWithSnap({ state: {}, questions: {}, apiKey: KEY, fetchImpl: f, sleep: async (ms) => slept.push(ms) });
  assert.deepEqual(slept, [7000, 30000]);
});

// Found in the audit: a hung request held a grading job until Forge stopped it after 15 minutes.
test('gradeWithSnap: a request that never answers is aborted and reported as retryable (status 0)', async () => {
  let aborted = false;
  const f = (_url, opts) => new Promise((_resolve, reject) => {
    opts.signal.addEventListener('abort', () => { aborted = true; reject(new Error('aborted')); });
  });
  await assert.rejects(
    gradeWithSnap({ state: {}, questions: {}, apiKey: KEY, fetchImpl: f, sleep: noSleep, timeoutMs: 10 }),
    (err) => err instanceof SubqError && err.status === 0 && /did not answer/.test(err.message),
  );
  assert.equal(aborted, true);
});

test('gradeWithSnap: an error body is never quoted (it can echo ticket text); only its code is kept', async () => {
  const f = fakeFetch([{ status: 422, body: { error: { code: 'invalid_criteria', message: 'bad: Priya Nair, refund please' } } }]);
  await assert.rejects(
    gradeWithSnap({ state: {}, questions: {}, apiKey: KEY, fetchImpl: f, sleep: noSleep }),
    (err) => /HTTP 422 \(invalid_criteria\)/.test(err.message) && !err.message.includes('Priya'),
  );
});

test('consumeBudget: allows up to the daily cap', async () => {
  const mem = new Map();
  const store = { get: async (k) => mem.get(k), set: async (k, v) => { mem.set(k, v); } };
  assert.deepEqual(await consumeBudget(store, '2026-12-09', 2), { allowed: true, used: 1 });
  assert.deepEqual(await consumeBudget(store, '2026-12-09', 2), { allowed: true, used: 2 });
  assert.deepEqual(await consumeBudget(store, '2026-12-09', 2), { allowed: false, used: 2 });
  assert.deepEqual(await consumeBudget(store, '2026-12-10', 2), { allowed: true, used: 1 });
  assert.deepEqual(await consumeBudget(store, '2026-12-10', 0), { allowed: false, used: 1 });
});

// Found in the review: two requests in a row could outlast the 25 s a screen's function has.
test('gradeWithSnap: several requests can share one deadline; none starts when the time is up', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return { ok: true, json: async () => ({ answers: {} }) }; };
  const ask = (deadline) => gradeWithSnap({ state: {}, questions: {}, apiKey: KEY, fetchImpl, sleep: noSleep, deadline });
  await ask(Date.now() + 5000);
  await assert.rejects(ask(Date.now() + 500), /No time left/);
  assert.equal(calls, 1);
});

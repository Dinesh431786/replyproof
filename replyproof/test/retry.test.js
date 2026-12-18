import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onceVisible, withRetry } from '../src/core/retry.js';

const res = (status, retryAfter) => ({ status, ok: status < 400, headers: { get: (h) => (h.toLowerCase() === 'retry-after' ? retryAfter ?? null : null) } });

function script(...statuses) {
  const calls = [];
  const fn = async () => { calls.push(1); return statuses[Math.min(calls.length - 1, statuses.length - 1)]; };
  fn.calls = calls;
  return fn;
}

test('withRetry: retries 429 honouring Retry-After (capped), then returns the success', async () => {
  const slept = [];
  const call = script(res(429, '2'), res(429, '120'), res(200));
  const r = await withRetry(call, { method: 'POST', sleep: async (ms) => slept.push(ms) });
  assert.equal(r.status, 200);
  assert.equal(call.calls.length, 3);
  assert.deepEqual(slept, [2000, 10000]);
});

test('withRetry: reads (GET) also retry 502/503/504; writes never do (they may have been applied)', async () => {
  const get = script(res(503), res(200));
  assert.equal((await withRetry(get, { method: 'GET', sleep: async () => {} })).status, 200);
  const post = script(res(503), res(200));
  assert.equal((await withRetry(post, { method: 'POST', sleep: async () => {} })).status, 503);
  assert.equal(post.calls.length, 1);
});

test('withRetry: gives up after maxAttempts and returns the last response; other errors pass straight through', async () => {
  const always = script(res(429));
  assert.equal((await withRetry(always, { method: 'GET', sleep: async () => {}, maxAttempts: 3 })).status, 429);
  assert.equal(always.calls.length, 3);
  const notFound = script(res(404));
  assert.equal((await withRetry(notFound, { method: 'GET', sleep: async () => {} })).status, 404);
  assert.equal(notFound.calls.length, 1);
});

test('withRetry: exponential backoff when there is no Retry-After', async () => {
  const slept = [];
  await withRetry(script(res(429), res(429), res(429), res(200)), { method: 'GET', sleep: async (ms) => slept.push(ms), random: () => 0 });
  assert.deepEqual(slept, [1000, 2000, 4000]);
});

// Found live: Jira answered 404 for a ticket the app had created a second earlier, and the whole sample desk failed.
test('onceVisible: waits for a new item to appear everywhere; gives up with the last answer', async () => {
  const waits = [];
  const sleep = async (ms) => { waits.push(ms); };
  const answers = [404, 404, 200];
  assert.equal((await onceVisible(async () => ({ status: answers.shift() }), { sleep })).status, 200);
  assert.deepEqual(waits, [1000, 2000]);
  assert.equal((await onceVisible(async () => ({ status: 500 }), { sleep })).status, 500); // not its business
  assert.equal((await onceVisible(async () => ({ status: 404 }), { sleep, maxAttempts: 3 })).status, 404);
});

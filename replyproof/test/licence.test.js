import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  UNLICENSED, licenceInactive, licensedResolver, pausedAnswer,
} from '../src/core/licence.js';

const active = { license: { active: true } };
const inactive = { license: { active: false } };
const unlisted = { accountId: 'a1' }; // the copy installed from a sharing link: Forge passes no licence

test('licenceInactive: only an explicit inactive licence stops the app; no licence (unlisted copy) never does', () => {
  assert.equal(licenceInactive(inactive), true);
  assert.equal(licenceInactive({ license: {} }), true);
  assert.equal(licenceInactive(active), false);
  assert.equal(licenceInactive(unlisted), false);
  assert.equal(licenceInactive(undefined), false);
});

test('licensedResolver: paused answer while inactive; housekeeping (settings, sample removal) stays open', async () => {
  const work = licensedResolver('checkDraft', () => ({ ok: true }));
  assert.deepEqual(await work({ context: inactive }), { ok: false, unlicensed: true, error: UNLICENSED });
  assert.deepEqual(await work({ context: active }), { ok: true });
  assert.deepEqual(await work({ context: unlisted }), { ok: true });
  for (const name of ['getSettings', 'saveSettings', 'sampleStatus', 'removeSample']) {
    assert.deepEqual(await licensedResolver(name, () => ({ ok: true }))({ context: inactive }), { ok: true }, name);
  }
});

test('pausedAnswer: Rovo and MCP get the paused message instead of a result', () => {
  assert.deepEqual(pausedAnswer(inactive), { error: UNLICENSED });
  assert.equal(pausedAnswer(active), null);
  assert.equal(pausedAnswer(unlisted), null);
});

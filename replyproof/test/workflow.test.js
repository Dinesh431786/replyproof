import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseTransition, isResolvingChange } from '../src/jira/workflow.js';

const tr = (id, name, toName, cat) => ({ id, name, to: { name: toName, statusCategory: { key: cat } } });

test('chooseTransition: goes straight to the target category when possible', () => {
  const t = [tr('11', 'Begin', 'In Progress', 'indeterminate'), tr('31', 'Resolve', 'Resolved', 'done')];
  assert.equal(chooseTransition(t, 'done', new Set()).id, '31');
});

test('chooseTransition: otherwise steps forward through an unvisited in-progress status', () => {
  const t = [tr('11', 'Begin', 'In Progress', 'indeterminate')];
  assert.equal(chooseTransition(t, 'done', new Set(['Open'])).id, '11');
});

test('chooseTransition: never loops back to a visited status; null when stuck', () => {
  const t = [tr('11', 'Begin', 'In Progress', 'indeterminate'), tr('21', 'Back', 'Open', 'new')];
  assert.equal(chooseTransition(t, 'done', new Set(['Open', 'In Progress'])), null);
});

test('chooseTransition: prefers resolve-like names among several done transitions', () => {
  const t = [tr('41', 'Cancel', 'Cancelled', 'done'), tr('51', 'Resolve request', 'Resolved', 'done')];
  assert.equal(chooseTransition(t, 'done', new Set()).id, '51');
});

// The trigger must queue exactly one grading job per resolution: multi-step workflows fire one
// "updated" event per hop, and re-reading the issue would see the final state for every hop.
test('isResolvingChange: a resolution being set resolves the ticket (no status lookup needed)', async () => {
  const noLookup = async () => { throw new Error('should not look up a status'); };
  assert.equal(await isResolvingChange([{ field: 'resolution', to: '10000', toString: 'Done' }], noLookup), true);
});

test('isResolvingChange: a resolution being cleared (reopened) does not', async () => {
  assert.equal(await isResolvingChange([{ field: 'resolution', from: '10000', to: null, toString: null }], async () => 'new'), false);
});

test('isResolvingChange: a status change counts only when the NEW status is in the Done category', async () => {
  const cats = { 3: 'indeterminate', 5: 'done' };
  const lookup = async (id) => cats[id];
  assert.equal(await isResolvingChange([{ field: 'status', from: '1', to: '3' }], lookup), false);
  assert.equal(await isResolvingChange([{ field: 'status', from: '3', to: '5' }], lookup), true);
});

test('isResolvingChange: other fields and missing changelogs never do', async () => {
  assert.equal(await isResolvingChange([{ field: 'summary', to: 'x' }], async () => 'done'), false);
  assert.equal(await isResolvingChange(undefined, async () => 'done'), false);
});

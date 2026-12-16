import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickIssueType } from '../src/jira/issue-types.js';

const t = (id, name, subtask = false) => ({ id, name, subtask });

test('pickIssueType: first preference that exists, exact name before partial; never a subtask', () => {
  const software = [t('1', 'Epic'), t('2', 'Task'), t('3', 'Sub-task', true), t('4', 'Bug')];
  assert.equal(pickIssueType(software, ['task', 'problem']).id, '2');
  assert.equal(pickIssueType(software, ['bug', 'task']).id, '4');
  // Customer Service Management projects have no Task type
  const csm = [t('10201', 'Question'), t('10202', 'Problem'), t('10203', 'Suggestion'), t('10204', 'Conversation')];
  assert.equal(pickIssueType(csm, ['task', 'problem', 'story']).id, '10202');
  assert.equal(pickIssueType(csm, ['service request', 'question']).id, '10201');
  assert.equal(pickIssueType([t('7', 'Service Request with Approvals'), t('8', 'Service request')], ['service request']).id, '8');
});

test('pickIssueType: falls back to the first usable type; null when none', () => {
  assert.equal(pickIssueType([t('3', 'Sub-task', true), t('9', 'Idea')], ['task']).id, '9');
  assert.equal(pickIssueType([t('3', 'Sub-task', true)], ['task']), null);
  assert.equal(pickIssueType(undefined, ['task']), null);
});

test('issueTypeIdFor: reads the project types; clear errors for HTTP failures and projects with nothing usable', async () => {
  const { issueTypeIdFor } = await import('../src/jira/issue-types.js');
  const ok = (body) => ({ ok: true, status: 200, json: async () => body });
  assert.equal(await issueTypeIdFor('SD', ['task'], async () => ok({ issueTypes: [t('3', 'Task')] })), '3');
  assert.equal(await issueTypeIdFor('SD', ['task'], async () => ok({ values: [t('4', 'Task')] })), '4');
  await assert.rejects(issueTypeIdFor('SD', ['task'], async () => ({ ok: false, status: 403 })), /Read issue types for SD failed \(HTTP 403\)/);
  await assert.rejects(issueTypeIdFor('SD', ['task'], async () => ok({ issueTypes: [t('5', 'Sub-task', true)] })), /no usable issue type/);
});

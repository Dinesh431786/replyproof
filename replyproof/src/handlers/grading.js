// The grader's dependencies, wired to Jira, Confluence, SubQ and Forge storage (see pipeline/grade-ticket.js).
import { fetchConversation } from '../jira/tickets.js';
import { agentsAmong } from '../jira/agents.js';
import { fetchLinkedBugs } from '../jira/links.js';
import { searchKb } from '../confluence/kb.js';
import { olderVersions } from '../confluence/versions.js';
import { matchesOlderVersion } from '../pipeline/why-wrong.js';
import { consumeBudget } from '../core/budget.js';
import {
  db, settingsStore, publishProgress, snap, quickSnap, kv, rolesFor, jiraGet, confluenceGet, todayKey,
} from '../forge/platform.js';

const evidenceDeps = (ask) => ({
  settings: () => settingsStore.get(),
  fetchConversation: async (key) => fetchConversation(key, jiraGet, {
    sample: await db.getSampleTicket(key),
    agentsAmong: (ids, projectKey) => agentsAmong(ids, projectKey, jiraGet),
  }),
  fetchLinkedBugs: (key, issueLinks) => fetchLinkedBugs(key, jiraGet, { issueLinks }),
  searchKb: (q) => searchKb(q, confluenceGet),
  budget: async () => consumeBudget(kv, todayKey(), (await settingsStore.get()).dailyCap),
  snap: ask,
  matchesOlderVersion: (finding) => matchesOlderVersion(finding, { olderVersions: (id) => olderVersions(id, confluenceGet), snap: ask }),
});

export const gradingDeps = () => ({
  ...evidenceDeps(snap),
  saveGrade: (g) => db.saveGrade(g),
  getGrade: (k) => db.getGrade(k),
  publish: publishProgress,
  now: () => new Date(),
});

/** How long the AI requests of one draft check may run, so the answer (or a clear message) comes within Forge's 25 s. */
const DRAFT_AI_MS = 21000;

/** For one "Check before you send" (see pipeline/draft-check.js). */
export const draftDeps = () => ({
  ...evidenceDeps(quickSnap(Date.now() + DRAFT_AI_MS)),
  roles: (accountId, ticketKey) => rolesFor(accountId, null, ticketKey),
  count: (projectKey, outcome) => db.countDraftCheck(projectKey, outcome),
});

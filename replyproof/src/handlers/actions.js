// Rovo / MCP actions (GET). The logic and permission rules live in rovo/actions.js; this wires them to Forge.
import { createActions, callerOf } from '../rovo/actions.js';
import { checkBeforeSending } from '../pipeline/draft-check.js';
import { db, settingsStore, ensureMigrated, rolesFor, jiraGet } from '../forge/platform.js';
import { draftDeps } from './grading.js';
import { pausedAnswer } from '../core/licence.js';

const actions = createActions({
  getGrade: async (k) => { await ensureMigrated(); return db.getGrade(k); },
  listGrades: async (q) => { await ensureMigrated(); return db.listGrades(q); },
  calibration: (p) => db.calibration(p),
  listArticleReviews: async (p) => { await ensureMigrated(); return db.listArticleReviews(p); },
  outcomeCounts: async (p, since) => { await ensureMigrated(); return db.outcomeCounts(p, since); },
  topArticles: async (p, since) => { await ensureMigrated(); return db.topArticles(p, since); },
  roles: rolesFor,
  checkBeforeSending: async (input, accountId) => { await ensureMigrated(); return checkBeforeSending(input, accountId, draftDeps()); },
  siteUrl: async () => { const r = await jiraGet('/rest/api/3/serverInfo'); return r.ok ? (await r.json()).baseUrl ?? null : null; },
});

// Identity comes from the platform (signed principal first), never from model-provided inputs.
const caller = callerOf;
const defaultProject = async (payload) => payload?.projectKey || (await settingsStore.get()).projects[0];

export const actionGetTicketGrade = (payload, context) => pausedAnswer(context) ?? actions.getTicketGrade({ ticketKey: payload?.ticketKey }, caller(payload, context));
export const actionListFlags = async (payload, context) => pausedAnswer(context) ?? actions.listFlags({ projectKey: await defaultProject(payload) }, caller(payload, context));
export const actionStaleArticles = async (payload, context) => pausedAnswer(context) ?? actions.staleArticles({ projectKey: await defaultProject(payload) }, caller(payload, context));
export const actionTeamTrends = async (payload, context) => pausedAnswer(context) ?? actions.teamTrends({ projectKey: await defaultProject(payload), days: payload?.days }, caller(payload, context));
export const actionCheckReply = (payload, context) => pausedAnswer(context) ?? actions.checkReply({ ticketKey: payload?.ticketKey, reply: payload?.reply }, caller(payload, context));

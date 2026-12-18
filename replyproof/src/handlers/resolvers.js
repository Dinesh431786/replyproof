// UI resolvers for the settings page (admin only), the ticket panel and the dashboard.
// Every settings-page handler starts with `denyUnlessAdmin(context)`; panel and dashboard handlers check the
// caller's roles for the project in question.
import * as resolverModule from '@forge/resolver';
import { findUnchecked } from '../pipeline/backfill.js';
import { listProjects, listSpaces } from '../jira/pickers.js';
import { buildDashboard, sinceIso, windowDays } from '../core/dashboard.js';
import { canSeeCard, forReader, visibleTo } from '../core/visibility.js';
import { suggestThreshold } from '../core/calibrate.js';
import {
  sampleAccuracy, createBlockedReason, removeBlockedReason, settingsForSample, createTryTicket, SAMPLE_SIZE,
} from '../sample/sample-mode.js';
import { createSampleApis } from '../forge/sample-apis.js';
import { validateSettings } from '../storage/settings.js';
import {
  db, settingsStore, ensureMigrated, enqueue, enqueueMany, snap, kv, jiraGet, confluenceGet, rolesFor, budgetLeft,
} from '../forge/platform.js';
import { checkStaleArticles } from './jobs.js';
import { draftDeps } from './grading.js';
import { checkBeforeSending } from '../pipeline/draft-check.js';
import { resolvedAtOf } from '../jira/tickets.js';
import { MEANING } from '../core/article-findings.js';
import { reasonRows } from '../core/outcomes.js';
import { denyUnlessAdmin, issueKeyOf, nowIso } from './common.js';
import { licenceInactive, licensedResolver } from '../core/licence.js';

// "type":"module" + a CommonJS package: the default export may arrive wrapped one or two levels deep.
const Resolver = resolverModule.default?.default ?? resolverModule.default ?? resolverModule;
const resolver = new Resolver();
// Every resolver passes the licence gate of the paid copy; settings and sample removal stay open (core/licence.js).
const define = (name, fn) => resolver.define(name, licensedResolver(name, fn));

// ---------------------------------------------------------------- settings page (Jira admins only)

define('getSettings', async ({ context }) => {
  const denied = await denyUnlessAdmin(context);
  if (denied) return denied;
  const settings = await settingsStore.get();
  const [projects, { spaces, reachable }] = await Promise.all([listProjects(jiraGet), listSpaces(confluenceGet)]);
  return { settings, projects, spaces, confluence: reachable, licensed: !licenceInactive(context) };
});

define('saveSettings', async ({ payload, context }) => {
  const denied = await denyUnlessAdmin(context);
  if (denied) return denied;
  const next = { ...(await settingsStore.get()), ...(payload?.settings ?? {}) };
  const errors = validateSettings(next);
  if (errors.length) return { ok: false, errors };
  return { ok: true, settings: await settingsStore.save(next) };
});

define('createSample', async ({ payload, context }) => {
  const denied = await denyUnlessAdmin(context);
  if (denied) return denied;
  const target = { jsmProjectKey: payload?.jsmProjectKey, bugProjectKey: payload?.bugProjectKey, spaceKey: payload?.spaceKey };
  if (!target.jsmProjectKey || !target.bugProjectKey || !target.spaceKey) {
    return { ok: false, error: 'Pick a service project, an engineering project and a Confluence space.' };
  }
  const blocked = createBlockedReason(await kv.get('sample:status'));
  if (blocked) return { ok: false, error: blocked };
  const { settings, added } = settingsForSample(await settingsStore.get(), target);
  await settingsStore.save(settings);
  const tracked = { ...target, added };
  await kv.set('sample:status', { state: 'creating', target: tracked, at: nowIso() });
  await enqueue({ type: 'createSample', target: tracked });
  return { ok: true };
});

define('removeSample', async ({ context }) => {
  const denied = await denyUnlessAdmin(context);
  if (denied) return denied;
  const status = await kv.get('sample:status');
  const blocked = removeBlockedReason(status);
  if (blocked) return { ok: false, error: blocked };
  await kv.set('sample:status', { state: 'removing', target: status.target, at: nowIso() });
  await enqueue({ type: 'removeSample', target: status.target });
  return { ok: true };
});

define('sampleStatus', async ({ context }) => {
  const denied = await denyUnlessAdmin(context);
  if (denied) return denied;
  await ensureMigrated();
  const status = (await kv.get('sample:status')) ?? { state: 'none' };
  const can = { canCreate: !createBlockedReason(status), canRemove: !removeBlockedReason(status) };
  if (!status.target) return { status, ...can };
  const progress = status.state === 'creating' ? { done: (await db.listSampleItems()).length, of: SAMPLE_SIZE } : null;
  return { status, ...can, progress, accuracy: sampleAccuracy(await db.listSampleGrades(status.target.jsmProjectKey)) };
});

/** "Try your own reply" needs the sample desk: its articles and bugs are what the reply is checked against. */
const sampleTarget = async () => {
  const status = await kv.get('sample:status');
  return status?.state === 'created' ? status.target : null;
};

const sampleBugs = async (target) => {
  const items = await db.listSampleItems();
  return createSampleApis(target).describeBugs(items.filter((i) => i.kind === 'bug').map((i) => i.key));
};

define('sampleBugs', async ({ context }) => {
  const denied = await denyUnlessAdmin(context);
  if (denied) return denied;
  const target = await sampleTarget();
  return { ok: true, bugs: target ? await sampleBugs(target) : [] };
});

define('tryReply', async ({ payload, context }) => {
  const denied = await denyUnlessAdmin(context);
  if (denied) return denied;
  const target = await sampleTarget();
  if (!target) return { ok: false, error: 'Create the sample service desk first: its articles and bugs are what your reply is checked against.' };
  try {
    const { key } = await createTryTicket(target, { question: payload?.question, reply: payload?.reply, bugKey: payload?.bugKey || null }, createSampleApis(target), db);
    return { ok: true, key };
  } catch (e) {
    return { ok: false, error: String(e.message).slice(0, 300) };
  }
});

/** Grade tickets resolved before ReplyProof was set up (last 7/30/90 days), within today's AI budget. */
define('backfill', async ({ payload, context }) => {
  const denied = await denyUnlessAdmin(context);
  if (denied) return denied;
  await ensureMigrated();
  const settings = await settingsStore.get();
  if (!settings.projects.length) return { ok: false, error: 'Pick at least one service project to check, and save, first.' };
  if (!settings.externalAi) return { ok: false, error: 'SubQ AI is switched off, so there is nothing to check automatically.' };
  const left = await budgetLeft(settings);
  let found;
  try {
    found = await findUnchecked({ projects: settings.projects, days: payload?.days, budgetLeft: left }, { jiraGet, resolutionsFor: (keys) => db.resolutionsFor(keys) });
  } catch (e) {
    return { ok: false, error: `${e.message}.` };
  }
  await enqueueMany(found.keys.map((issueKey) => ({ type: 'grade', issueKey })));
  return { ok: true, queued: found.keys.length, alreadyChecked: found.alreadyChecked, more: found.more, budgetLeft: left };
});

/** This month's AI use and what is stored, for the admin's cost and data questions. SubQ bills input tokens only. */
define('aiUsage', async ({ context }) => {
  const denied = await denyUnlessAdmin(context);
  if (denied) return denied;
  await ensureMigrated();
  const [usage, stored] = await Promise.all([db.aiUsage(`${nowIso().slice(0, 7)}-01T00:00:00.000Z`), db.countResults()]);
  return { ok: true, ...usage, stored };
});

/** Queue every failed AI check again now (the hourly sweep retries transient failures only). */
define('retryFailed', async ({ context }) => {
  const denied = await denyUnlessAdmin(context);
  if (denied) return denied;
  await ensureMigrated();
  const { projects } = await settingsStore.get();
  const failed = (await db.listErrorGrades(nowIso())).filter((g) => projects.includes(g.projectKey));
  await enqueueMany(failed.map((g) => ({ type: 'grade', issueKey: g.ticketKey })));
  return { ok: true, count: failed.length };
});

/** Run the stale-article check now (normally daily), e.g. right after the sample desk is graded. */
define('checkArticles', async ({ context }) => {
  const denied = await denyUnlessAdmin(context);
  if (denied) return denied;
  return { ok: true, ...(await checkStaleArticles()) };
});

/** "Calibrate to your team": the flag threshold that best matches this site's QA reviews so far. */
define('thresholdSuggestion', async ({ context }) => {
  const denied = await denyUnlessAdmin(context);
  if (denied) return denied;
  await ensureMigrated();
  const settings = await settingsStore.get();
  const reviews = (await Promise.all(settings.projects.map((p) => db.reviewedDecisions(p)))).flat();
  return { ok: true, ...suggestThreshold(reviews, settings.flagAt) };
});

define('ping', async ({ context }) => {
  const denied = await denyUnlessAdmin(context);
  if (denied) return denied;
  const r = await snap({
    state: 'Support agent said refunds arrive within 24 hours. The knowledge base says refunds take 5-7 business days.',
    questions: { contradicts: { type: 'noul', instructions: 'Does the support agent contradict the knowledge base?' } },
  });
  return { ok: true, subq: r.answers?.contradicts?.noul ?? null };
});

// ---------------------------------------------------------------- ticket panel

/** Can this user open the issue? For linked bugs, which can live in another project. */
const canOpenAs = (accountId) => async (issueKey) => (await rolesFor(accountId, null, issueKey)).canBrowse;

/** The ticket's grade and the caller's roles, or null when there is none or the caller may not open the ticket. */
async function visibleGrade(payload, context) {
  await ensureMigrated();
  const grade = await db.getGrade(issueKeyOf(payload, context));
  if (!grade) return null;
  const roles = await rolesFor(context.accountId, grade.projectKey, grade.ticketKey);
  return roles.canBrowse ? { grade, roles } : null;
}

define('getTicketGrade', async ({ payload, context }) => {
  const found = await visibleGrade(payload, context);
  if (!found) return { grade: null };
  const { grade, roles } = found;
  if (!canSeeCard(context.accountId, grade, roles)) return { grade: { private: true } };
  const [shown] = await forReader([grade], canOpenAs(context.accountId));
  return { grade: shown, canReview: roles.isAdmin || roles.isQaLead };
});

/** What the ticket panel should offer: the draft check while the ticket is open, the result once it is resolved. */
define('getTicketState', async ({ payload, context }) => {
  const issueKey = issueKeyOf(payload, context);
  if (!issueKey || !(await rolesFor(context.accountId, null, issueKey)).canBrowse) return { checked: false };
  const { projects, externalAi } = await settingsStore.get();
  const r = await jiraGet(`/rest/api/2/issue/${encodeURIComponent(issueKey)}?fields=project,resolutiondate,status,statuscategorychangedate`);
  if (!r.ok) return { checked: false };
  const { fields } = await r.json();
  return { checked: projects.includes(fields.project?.key), open: !resolvedAtOf(fields), aiOn: externalAi };
});

/** "Check before you send" on the ticket panel. */
define('checkDraft', async ({ payload, context }) => {
  await ensureMigrated();
  return checkBeforeSending({ ticketKey: issueKeyOf(payload, context), reply: payload?.reply }, context.accountId, draftDeps());
});

/** The grade, for someone who may review it; one refusal for every other case, so it says nothing about the ticket. */
async function reviewableGrade(payload, context) {
  const found = await visibleGrade(payload, context);
  return found && (found.roles.isAdmin || found.roles.isQaLead) ? found.grade : null;
}
const NOT_REVIEWABLE = { ok: false, error: 'Only QA leads and admins can review a checked ticket.' };

define('review', async ({ payload, context }) => {
  const grade = await reviewableGrade(payload, context);
  if (!grade) return NOT_REVIEWABLE;
  await db.saveReview({ ticketKey: grade.ticketKey, projectKey: grade.projectKey, reviewerId: context.accountId, verdict: payload?.verdict, note: payload?.note ?? '' });
  return { ok: true };
});

/** QA lead or admin: grade this ticket again now (e.g. after fixing the article). */
define('recheck', async ({ payload, context }) => {
  const grade = await reviewableGrade(payload, context);
  if (!grade) return NOT_REVIEWABLE;
  if (!(await settingsStore.get()).projects.includes(grade.projectKey)) return { ok: false, error: `ReplyProof no longer checks ${grade.projectKey}. A Jira admin can add it in the settings.` };
  await enqueue({ type: 'grade', issueKey: grade.ticketKey, force: true });
  return { ok: true };
});

// ---------------------------------------------------------------- dashboard (queue page and global page)

define('getDashboard', async ({ payload, context }) => {
  await ensureMigrated();
  const { projects } = await settingsStore.get();
  // Queue page: the project in context. Global page: the project picked, else the first configured one.
  const projectKey = payload?.projectKey ?? projects[0];
  if (!projectKey) return { empty: true };
  if (!projects.includes(projectKey)) return { notConfigured: true, projectKey, projects };
  const roles = await rolesFor(context.accountId, projectKey);
  if (!roles.canBrowse) return { forbidden: true, projects };
  const days = windowDays(payload?.days);
  const since = sinceIso(days);
  const shown = async (outcome, limit) => forReader(visibleTo(context.accountId, roles, await db.listGrades({ projectKey, outcome, limit: 100 }), limit), canOpenAs(context.accountId));
  const [counts, topArticles, flags, reviews, gaps, calibration, sampleGrades, articleReviews, reasons, drafts] = await Promise.all([
    db.outcomeCounts(projectKey, since), db.topArticles(projectKey, since),
    shown('flag', 10), shown('review', 20), shown('no_evidence', 100),
    db.calibration(projectKey), db.listSampleGrades(projectKey), db.listArticleReviews(projectKey),
    db.flagReasons(projectKey, since), db.draftCheckCounts(projectKey, since),
  ]);
  const reviewOf = new Map(articleReviews.map((r) => [r.pageId, r]));
  const summary = buildDashboard({
    topArticles: topArticles.map((t) => ({ ...t, taskKey: reviewOf.get(t.pageId)?.taskKey ?? null, finding: reviewOf.get(t.pageId)?.finding ?? null, meaning: MEANING[reviewOf.get(t.pageId)?.finding ?? 'none'] })),
    counts, calibration, flags, reviews, gaps,
  });
  return {
    projectKey, projects, days, fullLists: roles.isAdmin || roles.isQaLead, ...summary, reasons: reasonRows(reasons), drafts,
    sample: sampleGrades.length ? sampleAccuracy(sampleGrades) : null,
  };
});

export const resolverHandler = resolver.getDefinitions();

import { SAMPLE_KB, SAMPLE_BUGS, SAMPLE_TICKETS, SAMPLE_OPEN_TICKETS, SAMPLE_PREFIX } from './sample-data.js';
import { isFindingTaskTitle } from '../core/article-findings.js';

/** A title created by sample mode: a sample item, or the review task about a sample article. */
export function isSampleSummary(summary) {
  const s = String(summary ?? '');
  return s.startsWith(SAMPLE_PREFIX) || isFindingTaskTitle(s, SAMPLE_PREFIX);
}

// A run still "creating"/"removing" after this long has died (the consumer stops at 15 minutes).
const STUCK_MS = 20 * 60 * 1000;
const busy = (status, now) => ['creating', 'removing'].includes(status?.state) && now - Date.parse(status.at) < STUCK_MS;

/**
 * Creating the sample desk makes ReplyProof check its project and space; remember what was added so removal
 * can take back exactly that (a demo project left in settings would keep spending the AI budget).
 */
export function settingsForSample(settings, target) {
  const added = { project: !settings.projects.includes(target.jsmProjectKey), space: !settings.spaces.includes(target.spaceKey) };
  return {
    settings: {
      projects: added.project ? [...settings.projects, target.jsmProjectKey] : settings.projects,
      spaces: added.space ? [...settings.spaces, target.spaceKey] : settings.spaces,
    },
    added,
  };
}

/** The settings after removing the sample desk: drops only what settingsForSample added. */
export function settingsAfterSample(settings, target) {
  return {
    projects: target.added?.project ? settings.projects.filter((k) => k !== target.jsmProjectKey) : settings.projects,
    spaces: target.added?.space ? settings.spaces.filter((k) => k !== target.spaceKey) : settings.spaces,
  };
}

/** Why "Create sample service desk" must wait, or null. One run at a time; create again only after removal. */
export function createBlockedReason(status, now = Date.now()) {
  if (busy(status, now)) {
    return status.state === 'creating' ? 'A sample desk is already being created.' : 'Sample data is being removed. Try again in a minute.';
  }
  if (status?.target) return 'Sample data already exists here. Remove sample data first, then create it again.';
  return null;
}

/** Why "Remove sample data" must wait, or null. */
export function removeBlockedReason(status, now = Date.now()) {
  if (!status?.target) return 'No sample desk to remove.';
  if (busy(status, now)) {
    return status.state === 'creating' ? 'The sample desk is still being created. Remove it when that finishes.' : 'Sample data is already being removed.';
  }
  return null;
}

/** Everything the sample desk consists of, to show how far it is. Every item is recorded as soon as it exists. */
export const SAMPLE_SIZE = SAMPLE_KB.length + SAMPLE_BUGS.length + SAMPLE_TICKETS.length + SAMPLE_OPEN_TICKETS.length;

const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const pageHtml = (text) => `<p>${escapeHtml(text)}</p>`;

/**
 * Creates the one-click sample service desk. Every item is recorded in the app's own storage as soon as it
 * exists: that registry (never a title or an issue property, which users can edit) decides what is a sample
 * and what "Remove sample data" may delete. A ticket's roles and label are recorded BEFORE it is resolved,
 * so the "resolved" trigger always finds them.
 * @param {{jsmProjectKey:string, bugProjectKey:string, spaceKey:string}} target
 * @param {{createPage:Function, updatePage:Function, createIssue:Function, addComment:Function, linkIssues:Function, moveToStatus:Function}} apis
 * @param {{addSampleItem:Function}} registry
 */
export async function createSampleDesk({ jsmProjectKey, bugProjectKey, spaceKey }, apis, registry) {
  for (const p of SAMPLE_KB) {
    const { id } = await apis.createPage({ spaceKey, title: p.title, html: pageHtml(p.previousText ?? p.text) });
    await registry.addSampleItem({ kind: 'page', id });
    // A policy that changed: Confluence keeps the old text as version 1, like it would for a real edit.
    if (p.previousText) await apis.updatePage({ id, title: p.title, html: pageHtml(p.text), message: p.change });
  }
  const bugKeyByRef = {};
  for (const b of SAMPLE_BUGS) {
    const { id, key } = await apis.createIssue({ projectKey: bugProjectKey, summary: b.title, description: b.summary, kind: 'bug' });
    await registry.addSampleItem({ kind: 'bug', id, key });
    bugKeyByRef[b.ref] = key;
    await apis.moveToStatus(key, b.statusCategory);
  }
  const file = (t, resolve) => fileTicket({
    projectKey: jsmProjectKey, summary: t.title, turns: t.turns, bugKeys: t.bugRefs.map((ref) => bugKeyByRef[ref]), label: t.label ?? null, resolve,
  }, apis, registry);
  for (const t of SAMPLE_TICKETS) await file(t, true);
  const openTickets = [];
  for (const t of SAMPLE_OPEN_TICKETS) openTickets.push({ key: (await file(t, false)).key, title: t.title.slice(SAMPLE_PREFIX.length).trim() });
  return { pages: SAMPLE_KB.length, bugs: SAMPLE_BUGS.length, tickets: SAMPLE_TICKETS.length, openTickets };
}

/**
 * Files one scripted ticket through the real APIs. Resolving it fires the real trigger.
 * The record says who wrote each comment (the app posts them all): comment id -> {from, agent}.
 */
async function fileTicket({ projectKey, summary, turns, bugKeys, label, resolve }, apis, registry) {
  const { id, key } = await apis.createIssue({ projectKey, summary, description: turns[0].text, kind: 'request' });
  const record = (authors) => registry.addSampleItem({ kind: 'ticket', id, key, details: { label, authors } });
  await record({});
  const authors = {};
  for (const turn of turns.slice(1)) {
    const comment = await apis.addComment(key, { body: turn.text });
    authors[comment.id] = { from: turn.from, ...(turn.agent ? { agent: turn.agent } : {}) };
  }
  for (const bugKey of bugKeys.filter(Boolean)) await apis.linkIssues(key, bugKey);
  await record(authors);
  if (resolve) await apis.moveToStatus(key, 'done');
  return { key };
}

export const TRY_AGENT = 'You (try it)';
const TRY_MAX = 4000;

/**
 * "Try your own reply": files the judge's question and reply as a real ticket and resolves it, so the normal
 * trigger, queue and AI grade it. It has no label, so it never counts towards the sample accuracy.
 * @param {{jsmProjectKey:string}} target
 * @param {{question:string, reply:string, bugKey?:string|null}} input
 * @returns {Promise<{key:string}>}
 */
export async function createTryTicket({ jsmProjectKey }, { question, reply, bugKey = null }, apis, registry) {
  const q = String(question ?? '').trim();
  const r = String(reply ?? '').trim();
  if (!q || !r) throw new Error('Write a customer question and a reply.');
  if (q.length > TRY_MAX || r.length > TRY_MAX) throw new Error(`Keep each text under ${TRY_MAX} characters.`);
  const title = q.replace(/\s+/g, ' ');
  return fileTicket({
    projectKey: jsmProjectKey,
    summary: `${SAMPLE_PREFIX} Try it: ${title.length > 60 ? `${title.slice(0, 57)}...` : title}`,
    turns: [{ from: 'customer', text: q }, { from: 'support_agent', agent: TRY_AGENT, text: r }],
    bugKeys: [bugKey], label: null, resolve: true,
  }, apis, registry);
}

/**
 * Deletes the items the app recorded when it created them, and nothing else. An item that someone has since
 * renamed (it no longer looks like a sample) is kept and reported. Each item is forgotten as soon as it is gone,
 * so a removal that fails halfway continues where it stopped.
 * @param {{titleOf:Function, deleteIssue:Function, deletePage:Function}} apis
 * @param {{listSampleItems:Function, forgetSampleItem:Function}} registry
 * @param {{purge?:()=>Promise<void>}} [opts] purge removes the stored results, last, so late grades go too
 * @returns {Promise<{issues:number, pages:number, kept:string[]}>}
 */
export async function removeSampleDesk(apis, registry, { purge } = {}) {
  const done = { issues: 0, pages: 0, kept: [] };
  for (const item of await registry.listSampleItems()) {
    const isPage = item.kind === 'page';
    const title = await apis.titleOf(item);
    if (title !== null && !isSampleSummary(title)) done.kept.push(item.key ?? `page ${item.id}`);
    else if (title !== null) {
      await (isPage ? apis.deletePage(item.id) : apis.deleteIssue(item.id));
      done[isPage ? 'pages' : 'issues'] += 1;
    }
    await registry.forgetSampleItem(item);
  }
  if (purge) await purge();
  return done;
}

/**
 * Live accuracy check: graded sample tickets vs. their known labels.
 * Agreement = correct -> pass, nothing confirms it -> no proof found, wrong -> flag. "Needs a QA look" never agrees.
 * The rate covers AI decisions only; failed calls and manual reviews are reported separately.
 * @param {{outcome:string, sampleLabel:string|null}[]} grades
 */
export function sampleAccuracy(grades) {
  const recorded = grades.filter((g) => g.sampleLabel);
  const decided = recorded.filter((g) => ['pass', 'flag', 'review', 'no_evidence'].includes(g.outcome));
  const expectedOf = (g) => ({ correct: 'pass', no_proof: 'no_evidence' }[g.sampleLabel] ?? 'flag');
  const agree = decided.filter((g) => g.outcome === expectedOf(g)).length;
  return {
    // Every miss is listed so anyone can open the ticket and judge it.
    disagreements: decided.filter((g) => g.outcome !== expectedOf(g)).slice(0, 20)
      .map((g) => ({ ticketKey: g.ticketKey, expected: expectedOf(g), got: g.outcome })),
    recorded: recorded.length,
    total: decided.length,
    agreeWithLabel: agree,
    rate: decided.length ? agree / decided.length : null,
    reviewBand: decided.filter((g) => g.outcome === 'review').length,
    errors: recorded.filter((g) => g.outcome === 'error').length,
    manual: recorded.filter((g) => g.outcome === 'manual_review').length,
  };
}

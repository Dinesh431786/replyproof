// Async queue consumer (up to 900 s): grading jobs and the sample desk's create/remove runs.
import { gradeTicket } from '../pipeline/grade-ticket.js';
import { createSampleDesk, removeSampleDesk, settingsAfterSample } from '../sample/sample-mode.js';
import { createSampleApis } from '../forge/sample-apis.js';
import { db, settingsStore, ensureMigrated, kv } from '../forge/platform.js';
import { gradingDeps } from './grading.js';
import { nowIso } from './common.js';

const failure = (e) => String(e?.message ?? e).slice(0, 500);

async function grade(body) {
  const g = await gradeTicket(body.issueKey, gradingDeps(), { force: Boolean(body.force) });
  console.log(`[replyproof] graded ${body.issueKey}: ${g.outcome}${g.errorDetail ? ` (${g.errorDetail})` : ''}`);
}

async function createSample(target) {
  try {
    const result = await createSampleDesk(target, createSampleApis(target), db);
    await kv.set('sample:status', { state: 'created', target, ...result, at: nowIso() });
    console.log(`[replyproof] sample desk created: ${JSON.stringify(result)}`);
  } catch (e) {
    console.error(`[replyproof] sample desk failed: ${failure(e)}`);
    await kv.set('sample:status', { state: 'failed', target, error: failure(e), at: nowIso() });
  }
}

async function removeSample(target) {
  try {
    const removed = await removeSampleDesk(createSampleApis(target), db, { purge: () => db.deleteSampleData(target.jsmProjectKey, { onlySamples: !target.added?.project }) });
    await settingsStore.save(settingsAfterSample(await settingsStore.get(), target));
    await kv.set('sample:status', { state: 'removed', ...removed, at: nowIso() });
    console.log(`[replyproof] sample data removed: ${JSON.stringify(removed)}`);
  } catch (e) {
    console.error(`[replyproof] sample removal failed: ${failure(e)}`);
    await kv.set('sample:status', { state: 'remove_failed', target, error: failure(e), at: nowIso() });
  }
}

export async function consume(event) {
  const body = event?.body ?? event?.payload ?? event ?? {};
  await ensureMigrated();
  if (body.type === 'grade') await grade(body);
  else if (body.type === 'createSample') await createSample(body.target);
  else if (body.type === 'removeSample') await removeSample(body.target);
  else console.warn(`[replyproof] unknown job type: ${String(body.type).slice(0, 40)}`);
}

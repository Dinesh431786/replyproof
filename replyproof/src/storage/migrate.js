const defaultSleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** The database's own message (it names tables and columns only, never row data). */
const databaseMessage = (e) => {
  const debug = e?.cause?.context?.debug;
  return String(debug?.sqlMessage ?? debug?.message ?? e?.cause?.message ?? e?.message ?? e).slice(0, 200);
};

/** Forge allows 25 table changes a minute per site; when that is used up, only waiting helps. */
const isLimit = (e) => /limit/i.test(databaseMessage(e));

const nameOf = (i) => `b${String(i + 1).padStart(3, '0')}`;

/**
 * Brings one site's tables up to date. A failed run is tried again, because it usually means another server was
 * applying the same migration at that moment (the runner skips what is already applied).
 * @param {string[]} migrations DDL statements, in order
 * @param {{enqueue:(name:string, ddl:string)=>object, run:()=>Promise<string[]>}} runner Forge's migration runner
 * @param {{maxAttempts?:number, sleep?:(ms:number)=>Promise<void>}} [opts]
 * @returns {Promise<string[]>} the migrations applied
 */
export async function migrate(migrations, runner, { maxAttempts = 4, sleep = defaultSleep } = {}) {
  migrations.forEach((ddl, i) => runner.enqueue(nameOf(i), ddl));
  for (let attempt = 1; ; attempt++) {
    try {
      return await runner.run();
    } catch (e) {
      console.warn(`[replyproof] migration ${e?.migrationName ?? '?'} attempt ${attempt}: ${databaseMessage(e)}`);
      if (attempt >= maxAttempts) throw e;
      await sleep((isLimit(e) ? 3000 : 500) * attempt);
    }
  }
}

/**
 * migrate(), but only when this installation is not up to date. Forge's runner spends two table changes even when there
 * is nothing to do, and every new server asks, so a busy site would reach the limit without this record.
 * @param {string[]} migrations
 * @param {object} runner Forge's migration runner
 * @param {{get:(key:string)=>Promise<any>, set:(key:string, value:string)=>Promise<any>}} store the site's key-value storage
 * @param {string|null} installationId null when the runtime does not say: then the tables are always checked
 * @param {object} [opts] see migrate()
 */
export async function ensureSchema(migrations, runner, store, installationId, opts) {
  const key = `schema:${installationId}`;
  const latest = nameOf(migrations.length - 1);
  if (installationId && await store.get(key).catch(() => null) === latest) return;
  await migrate(migrations, runner, opts);
  if (installationId) await store.set(key, latest).catch(() => {}); // not recorded: the next server checks again
}

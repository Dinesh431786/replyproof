const defaultSleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** The database's own message (it names tables and columns only, never row data). */
const databaseMessage = (e) => {
  const debug = e?.cause?.context?.debug;
  return String(debug?.sqlMessage ?? debug?.message ?? e?.cause?.message ?? e?.message ?? e).slice(0, 200);
};

/**
 * Brings one site's tables up to date. A failed run is tried again, because it usually means another server was
 * applying the same migration at that moment (the runner skips what is already applied).
 * @param {string[]} migrations DDL statements, in order
 * @param {{enqueue:(name:string, ddl:string)=>object, run:()=>Promise<string[]>}} runner Forge's migration runner
 * @param {{maxAttempts?:number, sleep?:(ms:number)=>Promise<void>}} [opts]
 * @returns {Promise<string[]>} the migrations applied
 */
export async function migrate(migrations, runner, { maxAttempts = 4, sleep = defaultSleep } = {}) {
  migrations.forEach((ddl, i) => runner.enqueue(`v${String(i + 1).padStart(3, '0')}`, ddl));
  for (let attempt = 1; ; attempt++) {
    try {
      return await runner.run();
    } catch (e) {
      console.warn(`[replyproof] migration ${e?.migrationName ?? '?'} attempt ${attempt}: ${databaseMessage(e)}`);
      if (attempt >= maxAttempts) throw e;
      await sleep(500 * attempt);
    }
  }
}

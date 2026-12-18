// Retries Atlassian API calls on rate limits and brief outages.
// Writes (POST/PUT/DELETE) are retried only on 429, which means the request was not processed; a 5xx on a write
// may already have been applied, so repeating it could duplicate an issue or a comment.

const READ_RETRY = new Set([429, 502, 503, 504]);
const WRITE_RETRY = new Set([429]);
const defaultSleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * @param {() => Promise<{status:number, headers?:{get:(name:string)=>string|null}}>} call
 * @param {{method?:string, maxAttempts?:number, maxDelayMs?:number, sleep?:(ms:number)=>Promise<void>, random?:()=>number}} [opts]
 */
export async function withRetry(call, {
  method = 'GET', maxAttempts = 4, maxDelayMs = 10000,
  sleep = defaultSleep, random = Math.random,
} = {}) {
  const retryable = String(method).toUpperCase() === 'GET' ? READ_RETRY : WRITE_RETRY;
  let res;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    res = await call();
    if (!retryable.has(res.status) || attempt === maxAttempts) return res;
    const header = Number(res.headers?.get?.('Retry-After'));
    const backoff = 1000 * 2 ** (attempt - 1) + Math.floor(random() * 250);
    await sleep(Math.min(Number.isFinite(header) && header > 0 ? header * 1000 : backoff, maxDelayMs));
  }
  return res;
}

/**
 * For an item the app has just created: Jira can answer 404 for a moment, until all of its servers know the item.
 * @param {()=>Promise<{status:number}>} call
 * @param {{maxAttempts?:number, sleep?:(ms:number)=>Promise<void>}} [opts]
 * @returns {Promise<object>} the first response that is not a 404, or the last one
 */
export async function onceVisible(call, { maxAttempts = 6, sleep = defaultSleep } = {}) {
  for (let attempt = 1; ; attempt++) {
    const r = await call();
    if (r.status !== 404 || attempt >= maxAttempts) return r;
    await sleep(1000 * attempt);
  }
}

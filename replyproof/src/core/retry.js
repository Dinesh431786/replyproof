// Retries Atlassian API calls on rate limits and brief outages.
// Writes (POST/PUT/DELETE) are retried only on 429, which means the request was not processed; a 5xx on a write
// may already have been applied, so repeating it could duplicate an issue or a comment.

const READ_RETRY = new Set([429, 502, 503, 504]);
const WRITE_RETRY = new Set([429]);

/**
 * @param {() => Promise<{status:number, headers?:{get:(name:string)=>string|null}}>} call
 * @param {{method?:string, maxAttempts?:number, maxDelayMs?:number, sleep?:(ms:number)=>Promise<void>, random?:()=>number}} [opts]
 */
export async function withRetry(call, {
  method = 'GET', maxAttempts = 4, maxDelayMs = 10000,
  sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }), random = Math.random,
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

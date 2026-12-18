// SubQ Snap (Decisions API) client. Output tokens are free; only input is billed.
export const SNAP_URL = 'https://api.subq.ai/v1/systemone';
export const SNAP_MODEL = 'subq-snap-1.3';
const RETRYABLE = new Set([429, 500, 502, 503, 504, 529]);
/** A grading call normally takes a few seconds; after this long it is treated as an outage. */
export const TIMEOUT_MS = 45000;
const MAX_WAIT_MS = 30000;
/** An answer takes one to a few seconds; with less time than this, asking is pointless. */
const MIN_TIME_MS = 1000;

export class SubqError extends Error {
  /** @param {string} message @param {number} status */
  constructor(message, status) {
    super(message);
    this.name = 'SubqError';
    this.status = status;
  }
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** One request that cannot hang: aborted after timeoutMs and reported with status 0 (retried by the sweep). */
async function fetchWithin(timeoutMs, fetchImpl, url, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...options, signal: controller.signal });
  } catch (e) {
    const reason = controller.signal.aborted ? `SubQ did not answer within ${Math.round(timeoutMs / 1000)} s` : `SubQ could not be reached (${e?.code ?? e?.name ?? 'network error'})`;
    throw new SubqError(reason, 0);
  } finally {
    clearTimeout(timer);
  }
}

/** The error's machine code only: the message can echo parts of the request, and this text reaches the logs. */
async function errorCode(res) {
  try {
    const body = await res.json();
    const code = body?.error?.code ?? body?.error?.type ?? body?.code;
    return /^[\w.-]{1,60}$/.test(code) ? ` (${code})` : '';
  } catch {
    return '';
  }
}

const waitMs = (res, attempt) => {
  const asked = Number(res.headers?.get?.('Retry-After'));
  return Number.isFinite(asked) && asked > 0 ? Math.min(asked * 1000, MAX_WAIT_MS) : 2 ** attempt * 500;
};

/**
 * @param {{state:object, questions:object, apiKey:string, fetchImpl?:Function, sleep?:(ms:number)=>Promise<void>, maxAttempts?:number, timeoutMs?:number, deadline?:number}} args
 *   deadline: a time (ms) after which no attempt may run, for several requests that share one time limit
 * @returns {Promise<{answers:object, usage:{input_tokens?:number, output_tokens?:number}}>}
 */
export async function gradeWithSnap({ state, questions, apiKey, fetchImpl = globalThis.fetch, sleep = defaultSleep, maxAttempts = 5, timeoutMs = TIMEOUT_MS, deadline = Infinity }) {
  if (!apiKey) throw new SubqError('SubQ API key is not configured', 0);
  const body = JSON.stringify({ model: SNAP_MODEL, state, questions });
  let lastStatus = 0;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const left = deadline - Date.now();
    if (left < MIN_TIME_MS) throw new SubqError('No time left for SubQ', lastStatus);
    const res = await fetchWithin(Math.min(timeoutMs, left), fetchImpl, SNAP_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body,
    });
    if (res.ok) {
      const data = await res.json();
      return { answers: data.answers ?? {}, usage: data.usage ?? {} };
    }
    lastStatus = res.status;
    if (!RETRYABLE.has(res.status)) {
      throw new SubqError(`SubQ request failed with HTTP ${res.status}${await errorCode(res)}`, res.status);
    }
    if (attempt < maxAttempts - 1) await sleep(waitMs(res, attempt));
  }
  throw new SubqError(`SubQ unavailable after ${maxAttempts} attempts (HTTP ${lastStatus})`, lastStatus);
}

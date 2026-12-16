export const REQUEUE_AFTER_MS = 60 * 60 * 1000;
/** A failed AI check is tried at most this many times automatically (an admin can always retry by hand). */
export const MAX_ATTEMPTS = 3;

/**
 * The hourly sweep retries failed checks that retrying can fix (outages, rate limits: "transient"; rows from
 * before the kind was recorded count as transient), once they are an hour old and under MAX_ATTEMPTS.
 * A permanently rejected request is never retried automatically, so it cannot drain the AI budget.
 * @param {{ticketKey:string, outcome:string, gradedAt:string, errorKind?:string|null, attempts?:number|null}[]} grades
 * @param {Date} now
 * @returns {string[]} ticket keys to grade again
 */
export function selectForRequeue(grades, now) {
  return grades
    .filter((g) => g.outcome === 'error'
      && (g.errorKind ?? 'transient') === 'transient'
      && (g.attempts ?? 0) < MAX_ATTEMPTS
      && now.getTime() - new Date(g.gradedAt).getTime() >= REQUEUE_AFTER_MS)
    .map((g) => g.ticketKey);
}

/** A resolution this fresh is normally still in the grading queue: queueing it again could check (and pay) twice. */
export const SETTLE_MS = 10 * 60 * 1000;

/**
 * Resolved tickets the trigger missed.
 * @param {{key:string, resolvedAt:string|null}[]} resolved
 * @param {Map<string,Set<string>>} graded ticket key -> resolutions already stored
 * @param {Date} now
 */
export function selectMissed(resolved, graded, now) {
  return resolved
    .filter((t) => t.resolvedAt && now.getTime() - Date.parse(t.resolvedAt) >= SETTLE_MS && !graded.get(t.key)?.has(t.resolvedAt))
    .map((t) => t.key);
}

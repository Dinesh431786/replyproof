export const DEFAULT_SETTINGS = Object.freeze({
  projects: [],          // JSM project keys to grade
  spaces: [],            // Confluence space keys used as the knowledge base
  flagAt: 0.8,
  reviewAt: 0.2,
  externalAi: true,      // false -> no egress, tickets go to manual review
  dailyCap: 500,         // Snap calls per install per day
  qaLeads: [],           // account IDs allowed to see every coaching card
  retentionDays: 365,    // QA results older than this are deleted by the daily job
});

/** The oldest graded_at to keep: exactly retentionDays back (default 365), never capped. */
export function retentionCutoff(retentionDays, now = Date.now()) {
  const days = Number.isInteger(retentionDays) && retentionDays > 0 ? retentionDays : DEFAULT_SETTINGS.retentionDays;
  return new Date(now - days * 86400000).toISOString();
}

/** @param {object} s @returns {string[]} human-readable problems; empty when valid */
export function validateSettings(s) {
  const errors = [];
  const inRange = (x) => typeof x === 'number' && x > 0 && x <= 1;
  if (!inRange(s.flagAt)) errors.push('Flag threshold must be between 0 and 1.');
  if (!inRange(s.reviewAt)) errors.push('Review threshold must be between 0 and 1.');
  if (inRange(s.flagAt) && inRange(s.reviewAt) && !(s.reviewAt < s.flagAt)) errors.push('Review threshold must be lower than the flag threshold.');
  if (!Number.isInteger(s.dailyCap) || s.dailyCap < 0) errors.push('Daily cap must be a whole number of 0 or more.');
  const isTextList = (x) => Array.isArray(x) && x.length <= 1000 && x.every((v) => typeof v === 'string' && v.length > 0 && v.length <= 200);
  if (!isTextList(s.projects) || !isTextList(s.spaces)) errors.push('Projects and spaces must be lists of keys.');
  if (!isTextList(s.qaLeads ?? [])) errors.push('QA leads must be a list of accounts.');
  if (typeof s.externalAi !== 'boolean') errors.push('The AI switch must be on or off.');
  if (!Number.isInteger(s.retentionDays) || s.retentionDays < 30 || s.retentionDays > 3650) errors.push('Keep QA results for 30 to 3650 days.');
  return errors;
}

/** @param {{get:(k:string)=>Promise<any>, set:(k:string,v:any)=>Promise<void>}} kv */
export function createSettingsStore(kv) {
  return {
    async get() { return { ...DEFAULT_SETTINGS, ...((await kv.get('settings')) ?? {}) }; },
    async save(partial) {
      const next = { ...(await this.get()), ...partial };
      const errors = validateSettings(next);
      if (errors.length) throw new Error(errors.join(' '));
      await kv.set('settings', next);
      return next;
    },
  };
}

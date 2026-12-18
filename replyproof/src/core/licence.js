// Licence checks for the paid Marketplace copy. Forge passes `license` to the functions of a paid app in production
// (and in development when installed with `--license`). Unlisted copies, such as the one installed from a sharing link,
// get no `license` at all, so these checks never limit them.

export const UNLICENSED = 'ReplyProof is paused because its subscription on this site is not active. Your settings and '
  + 'results are kept. A site admin can renew it in Atlassian Administration, under Apps.';

/** True only when Forge says the licence is not active; a missing licence (unlisted app) is not a reason to stop. */
export const licenceInactive = (context) => context?.license != null && context.license.active !== true;

/** Settings-page housekeeping an admin needs even while paused: see and change settings, remove sample data. */
export const OPEN_WITHOUT_LICENCE = new Set(['getSettings', 'saveSettings', 'sampleStatus', 'removeSample', 'aiUsage', 'thresholdSuggestion']);

/** A UI resolver that answers "paused" while the licence is inactive, unless it is housekeeping. */
export function licensedResolver(name, fn) {
  if (OPEN_WITHOUT_LICENCE.has(name)) return fn;
  return (req) => (licenceInactive(req?.context) ? { ok: false, unlicensed: true, error: UNLICENSED } : fn(req));
}

/** For Rovo / MCP actions: the "paused" answer while the licence is inactive, otherwise null. */
export const pausedAnswer = (context) => (licenceInactive(context) ? { error: UNLICENSED } : null);

// Background work (grading on resolution, retries, the nightly article check) is not checked here: the paid copy's
// manifest gives those triggers `filter: appIsLicensed: true`, so Forge does not start them while unlicensed.

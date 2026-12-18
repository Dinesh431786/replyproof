// Forge entry points (see manifest.yml `function` handlers). Each lives in src/handlers/.
export { onInstalled, onIssueUpdated, onIssueDeleted } from './handlers/events.js';
export { consume } from './handlers/consumer.js';
export { sweep, nightlyStale, weeklyPrivacy } from './handlers/jobs.js';
export { resolverHandler } from './handlers/resolvers.js';
export {
  actionGetTicketGrade, actionListFlags, actionStaleArticles, actionTeamTrends, actionCheckReply,
} from './handlers/actions.js';

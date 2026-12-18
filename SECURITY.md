# Security

## Reporting a vulnerability

E-mail **dinesh.k@aeoncore.com** with what you found and how to reproduce it, or open a private security advisory on
this repository. Please do not open a public issue for a vulnerability.

- Acknowledgement within 2 business days; within 24 hours for anything critical.
- Fixes follow Atlassian's [Marketplace security bug fix policy](https://developer.atlassian.com/platform/marketplace/security-bugfix-policy/):
  critical within 10 days, high within 4 weeks, medium within 12 weeks, low within 25 weeks.
- Only the latest production version of ReplyProof is supported.

## What is in place

- Atlassian's Forge security scanner (FSRT) runs on every change, and each run proves it still finds two planted holes.
- `npm audit` blocks any high or critical vulnerability in shipped dependencies.
- Least-privilege scopes, one justification per scope; the only outbound host is `https://api.subq.ai`.
- Every screen, Rovo action and MCP tool checks the caller's own permission for that ticket.
- E-mail addresses, phone and card numbers, IP addresses and keys are removed before any text leaves Atlassian.
- No secrets in code: keys live in encrypted Forge variables. Keys are rotated every 90 days and after any suspected leak.
- Logs carry ticket keys, outcomes and status codes only, never ticket text or account ids.

## Incident response plan

When a security incident is suspected (data exposed, a key leaked, a vulnerability exploited):

1. **Contain** (first hour): deploy a fix or switch off the affected function; revoke and rotate any exposed key
   (SubQ API key, Atlassian API token).
2. **Assess**: use the Forge logs and installation list to find which sites, data and time window are affected.
3. **Tell Atlassian within 24 hours** with a P1 ticket, following the
   [app security incident guidelines](https://developer.atlassian.com/platform/marketplace/app-security-incident-management-guidelines/),
   and update them at least every 6 hours until it is contained.
4. **Tell affected customers** with Atlassian's
   [incident communication template](https://developer.atlassian.com/platform/marketplace/app-security-incident-communication-template/):
   what happened, what data, what they should do.
5. **Fix** the cause, deploy, and confirm with the scanner and tests that it cannot happen again.
6. **Review** within a week: write down the cause and the change that prevents it.

This plan is checked once a year and after every incident.

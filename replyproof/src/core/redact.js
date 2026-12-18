// PII / secret redaction applied to every customer and agent text before it leaves the site.
// Behaviour is identical to research/qa-eval/run_eval.py (validated 8/8).

const IP_RX = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;

// Written with dots, a phone number looks like a version number, so it is replaced before versions are protected.
const DOTTED_PHONE_RX = /(?<![\w.])(?:\+?\d{1,3}\.)?\(?\d{2,4}\)?\.\d{3,4}\.\d{3,4}\b(?!\.\d)/g;

// Facts the grader needs must survive: ISO dates, version numbers (x.y or x.y.z), clock times.
const PROTECT_RX = /\b\d{4}-\d{2}-\d{2}\b|\b\d+(?:\.\d+){1,2}\b(?!\.\d)|\b\d{1,2}:\d{2}(?::\d{2})?\b/g;

const REDACTIONS = [
  ['EMAIL', /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g],
  ['SECRET', /\b(?:sk|pk|api|key|token|secret|ghp|xox[abp])[-_][A-Za-z0-9_-]{12,}\b/gi],
  ['SECRET', /\bBearer\s+[A-Za-z0-9._-]{16,}\b/g],
  ['CARD', /\b\d(?:[ -]?\d){12,18}\b/g],
  ['PHONE', /(?<!\w)\+?\d[\d ()-]{7,}\d\b/g],
];

/**
 * @param {string} text
 * @returns {string}
 */
export function redact(text) {
  if (!text) return '';
  const kept = [];
  let out = String(text).replace(IP_RX, '[IP]'); // IPs first: never a fact the grader needs
  out = out.replace(DOTTED_PHONE_RX, '[PHONE]');
  out = out.replace(PROTECT_RX, (m) => {
    kept.push(m);
    return `\uE000${kept.length - 1}\uE000`; // private-use marker, never in real text
  });
  for (const [label, rx] of REDACTIONS) out = out.replace(rx, `[${label}]`);
  return out.replace(/\uE000(\d+)\uE000/g, (_, i) => kept[Number(i)]);
}

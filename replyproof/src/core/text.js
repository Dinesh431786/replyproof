// Words of a text in any language, for the knowledge search and the passage ranking.

// Scripts written without spaces between words: a run of these letters has to be segmented, not split on spaces.
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });

/** @param {string} text @returns {string[]} lower-case words in reading order */
export function wordsOf(text) {
  const runs = String(text ?? '').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  return runs.flatMap((run) => (UNSPACED.test(run)
    ? [...segmenter.segment(run)].filter((s) => s.isWordLike).map((s) => s.segment)
    : [run]));
}

/** Splits running text into sentences (Latin and East Asian punctuation). */
export const sentencesOf = (text) => String(text ?? '').split(/(?<=[.!?])\s+|(?<=[。！？])/).map((s) => s.trim()).filter(Boolean);

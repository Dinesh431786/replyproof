// Earlier versions of an article: an answer that contradicts today's text may have been right until it changed.
import { htmlToText } from './kb.js';

const MAX_OLDER = 3;
const MAX_CHARS = 6000;

/**
 * @param {string} pageId
 * @param {(path:string)=>Promise<any>} confluenceGet
 * @returns {Promise<{number:number, until:string, text:string}[]>} up to 3 earlier versions whose text differs from
 *   the one after it, newest first; until: the day it was replaced
 */
export async function olderVersions(pageId, confluenceGet) {
  const id = encodeURIComponent(pageId);
  const list = await confluenceGet(`/wiki/api/v2/pages/${id}/versions?limit=10&sort=-modified-date`);
  if (!list.ok) return [];
  const versions = ((await list.json()).results ?? []).sort((a, b) => b.number - a.number);
  const textOf = async (number) => {
    const r = await confluenceGet(`/wiki/api/v2/pages/${id}?version=${number}&body-format=storage`);
    return r.ok ? htmlToText((await r.json()).body?.storage?.value).slice(0, MAX_CHARS) : null;
  };
  const older = [];
  let newerText = versions.length > 1 ? await textOf(versions[0].number) : null;
  for (let i = 1; i < versions.length && older.length < MAX_OLDER; i++) {
    const text = await textOf(versions[i].number);
    if (text && text !== newerText) older.push({ number: versions[i].number, until: String(versions[i - 1].createdAt ?? '').slice(0, 10), text });
    newerText = text;
  }
  return older;
}

/**
 * Shared-phrase matching: a plain text rule, no model. Two requests that both talk about "security flag" are worth
 * a PM's glance; two that merely both say "merchant" are not, so single words never count. Only runs of two
 * content words (4+ letters, not stop words) that appear in both requests are shared phrases.
 */
const STOP_WORDS = new Set(
  `about after again also been before being between both cannot could does doing during each every from have
  having into just like make makes made more most much must need needs only other over same should since some such
  than that their them then there these they this those through under very want wants were what when where which
  while will with without would your our ours any all and are but for not the was can has had its get gets got
  how why who one two three`.split(/\s+/),
);

const words = (text: string) => text.toLowerCase().match(/[a-z][a-z0-9]+/g) ?? [];
const usable = (w: string) => w.length >= 4 && !STOP_WORDS.has(w);

/** Phrases never span two fields: the end of a title and the start of a problem are not one sentence. */
export function phrasesOf(...texts: Array<string | null | undefined>): Set<string> {
  const found = new Set<string>();
  for (const text of texts) {
    const w = words(text ?? '');
    for (let i = 0; i + 1 < w.length; i++) {
      if (usable(w[i]!) && usable(w[i + 1]!)) found.add(`${w[i]} ${w[i + 1]}`);
    }
  }
  return found;
}

/** Phrases that appear in both texts, in the order they appear in `a`. */
export function sharedPhrases(a: Set<string>, b: Set<string>): string[] {
  return [...a].filter((p) => b.has(p));
}

/** Content words (4+ letters, not stop words) of a text. */
export function contentWords(text: string): Set<string> {
  return new Set(words(text).filter(usable));
}

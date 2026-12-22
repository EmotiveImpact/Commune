/** Someone whose record outlived what the app knows of them. */
export const FORMER_MEMBER = "A former member";
/** Given names written as two words, which a first name keeps whole. */
const TWO_WORD_GIVEN = /^(jean[ -]phil)\b/i;
export function firstName(name: string): string {
  const clean = name.trim().replace(/\s+/g, " ");
  if (clean === FORMER_MEMBER) return clean;
  const whole = TWO_WORD_GIVEN.exec(clean);
  return whole ? clean.slice(0, whole[0].length) : clean.split(" ")[0] || name;
}

/**
 * What an operator would pay, in pence a month. SUGGESTED, not agreed: these
 * numbers reach no page until `operatorPrices` is switched on in
 * vite.website.config.ts.
 */
export const HOME_SIZE = 8;
/** Each band's price applies to the homes inside it, so adding a home never lowers the total. */
export const bands = [
  { upTo: 10, pence: 499 },
  { upTo: 50, pence: 399 },
  { upTo: Infinity, pence: 299 },
] as const;

export type Quote = { total: number; places: number; perHome: number; perPerson: number; lines: Array<{ homes: number; pence: number }> };

/** A home covers up to 8 people; a bigger one counts once for every 8. */
export function quote(homes: number, people: number): Quote {
  const places = homes * Math.ceil(people / HOME_SIZE);
  const lines: Quote['lines'] = [];
  let from = 0;
  for (const band of bands) {
    const count = Math.min(places, band.upTo) - from;
    if (count <= 0) break;
    lines.push({ homes: count, pence: band.pence });
    from = band.upTo;
  }
  const total = lines.reduce((sum, line) => sum + line.homes * line.pence, 0);
  return { total, places, lines, perHome: total / homes, perPerson: total / (homes * people) };
}

export function money(pence: number): string {
  const rounded = Math.round(pence);
  return rounded < 100 ? `${rounded}p` : `£${(rounded / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

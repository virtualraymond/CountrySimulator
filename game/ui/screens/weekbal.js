// The weekly treasury balance, one formula for every screen (topbar, Money head plate, Budget advice, balance explain):
// taxes + stamp duties and licence fees + minting − spending, all of THIS week (worker/explain/budget.js balance:<n> adds the same lines).
// Revenue a year (core/finance/bonds.js revenueYear) is taxes + levies, so weekly revenue x 52 agrees with it (minting stays separate).

/** weekBalance({ tax, levy, mint, spend }) -> { revenue, income, spend, bal }: revenue = taxes + levies, income = revenue + minting. */
export function weekBalance({ tax = 0, levy = 0, mint = 0, spend = 0 } = {}) {
  const revenue = (tax || 0) + (levy || 0), income = revenue + (mint || 0);
  return { revenue, income, spend: spend || 0, bal: income - (spend || 0) };
}

/** weekFigures(get, me) -> { tax, levy, mint, spend } of nation `me` from the snapshot arrays (get(name) -> array), or null when the budget arrays are absent. */
export function weekFigures(get, me) {
  const twk = get('taxWeek'), swk = get('spendWeek'), nN = get('treasury')?.length ?? 0;
  if (!twk || !swk || !(nN > 0) || twk.length % nN !== 0 || swk.length % nN !== 0) return null;
  const kt = twk.length / nN, ks = swk.length / nN;
  let tax = 0, spend = 0;
  for (let i = 0; i < kt; i++) tax += twk[me * kt + i] || 0;
  for (let i = 0; i < ks; i++) spend += swk[me * ks + i] || 0;
  return { tax, levy: get('levyWeek')?.[me] || 0, mint: get('mintWeek')?.[me] || 0, spend };
}

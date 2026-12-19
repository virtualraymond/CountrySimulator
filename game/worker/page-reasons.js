// Which of a week's reason records ride on the weekly snapshot to the page (speed, 19 Dec 2026). The worker's history keeps
// every record: the Log, Why?, the gazette and the explain pages ask it through detail requests. The page reads a week's own
// records only for toasts and the "made no choice" notices of event cards (event.default, a toast pick too). A week holds
// about 3,000 records (traders' cuts and raises, rations, layoffs); copying them all to the page cost about 13 ms a week.
// Pure, no imports: ui/screens/toasts.js and worker/host.js share it, so a new toast cannot miss its records.
//
//   TOAST_PICK, TOAST_KIND_PICK   kind.act / kind -> [toast kind, for whom: 'me' | 'all' | 'rival-too']
//   pageReasons(list) -> the records the page reads, each with i (its index in the week: refs reason:<week>:<i>)

export const TOAST_PICK = Object.freeze({
  'invest.abandon': ['warn', 'me'],
  'bank.panic': ['bad', 'rival-too'], 'bank.fail': ['bad', 'rival-too'], 'bank.calm': ['good', 'me'], 'bank.run': ['bad', 'me'],
  'bank.return': ['good', 'me'], 'bank.contagion': ['bad', 'me'], 'bank.crisis': ['bad', 'all'], 'bank.recap': ['warn', 'me'],
  'lend.call': ['warn', 'me'], 'lend.resume': ['good', 'me'],
  'bond.issue': ['warn', 'me'], 'bond.default': ['bad', 'rival-too'], 'bond.partial_default': ['bad', 'rival-too'], 'bond.reschedule': ['warn', 'rival-too'],
  'central.rate': ['event', 'rival-too'], 'central.lolr': ['warn', 'me'],
  'default.bankrupt': ['bad', 'me'], 'default.foreclose': ['bad', 'me'], 'budget.works_autopause': ['warn', 'me'], 'default.mothball': ['warn', 'me'],
  'trade.blocked': ['bad', 'me'],
  'fx.era': ['event', 'all'], 'event.choose': ['event', 'me'], 'event.default': ['event', 'me'],
});
/** kinds of later phases: any record of these kinds toasts (rival ones with Why?) */
export const TOAST_KIND_PICK = Object.freeze({ research: ['tech', 'me'], verdict: ['fame', 'me'] });

/** toastPick(rec) -> [toast kind, for whom] or undefined. */
export const toastPick = (rec) => (rec ? TOAST_PICK[`${rec.kind}.${rec.act}`] ?? TOAST_KIND_PICK[rec.kind] : undefined);

/** pageReasons(list) -> the records the page reads (toastPick), each with i, its index in the week's full list. */
export function pageReasons(list) {
  const out = [];
  (list ?? []).forEach((rec, i) => { if (toastPick(rec)) out.push(rec.i == null ? { ...rec, i } : rec); });
  return out;
}

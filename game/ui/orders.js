// Order tracking (UI). Every command the player sends gets a receiptId; the worker records whether its handler
// accepted or rejected it and sends this week's receipts on the snapshot (snap.receipts, worker/host.js).
// An order goes submitted -> accepted | rejected; orders whose effect comes later (a building site) say so when accepted.
// Each change is emitted on the bus as 'order' { id, status, kind, text, reason }; the toasts show it, and a screen
// can listen to update its own note.
//
//   createOrders(bus, tables)         -> { track(cmd) -> id, take(snap), pending() }
//   orderLabel(cmd, tables)           -> short words for an order ("ban exports of Tools in Eleard")   (pure)
//   reasonWords(code)                 -> plain words for a rejection code                              (pure)

const KIND_WORDS = {
  override: 'override', setTariff: 'Trade Policy change', setTariffLevel: 'tariff or subvention level', tariffException: 'embargo', state_build: 'state construction', state_build_move: 'move a state project', state_build_cancel: 'cancel a state project', set_works_pause: 'pause or resume government construction', set_works_autopause: 'auto-pause government construction',
  buy_held: 'buy a bank-held building', nationalize: 'nationalisation', nudge: 'investment nudge', setLaw: 'law change', campaign: 'law enactment', setMethod: 'production method change', set_method: 'production method change', research: 'research choice',
  // night 3: every kind the screens send, in words (toasts read "researchQueue", "set tax", "setBankRate")
  researchQueue: 'research queue', buyLicence: 'buy a licence', startCampaign: 'start a law enactment', cancelCampaign: 'abandon the law enactment',
  concede: 'concession', patronage: 'patronage', set_tax: 'tax rate change', set_tax_on: 'tax switched', set_spending: 'spending level', set_schools: 'Schools institution level', set_police: 'Police investment', set_home_affairs: 'Home Affairs investment', set_health: 'Health System institution level', set_workplace_safety: 'Workplace Safety institution level',
  set_repay: 'repayment pace', repay_now: 'early repayment', set_stamp: 'stamp duty change', set_duty: 'duty rate change', set_store_order: 'store order',
  setBankRate: 'bank rate change', setLendingLimit: 'lending limit', setForeignLimit: 'foreign lending limit',
  capitalControls: 'capital controls', suspendGold: 'gold standard suspension', press_claim: 'claim on a state', reform_government: 'reforming government', movement_bolster: 'bolstering a movement', movement_suppress: 'suppressing a movement', movement_cancel_action: 'ending a movement action', proposeAgreement: 'proposal',
  improveRelations: 'embassy (Improve relations)', recallEmbassy: 'recall of an embassy',
  formBloc: 'Trade League (Power Bloc)', adoptPrinciple: 'Power Bloc principle', changePrinciple: 'Power Bloc principle change', inviteToBloc: 'invitation to your Power Bloc', askToJoin: 'request to join a Power Bloc', leaveBloc: 'leaving the Power Bloc',
  truce: 'truce offer', quarantine: 'quarantine', crisisCard: 'crisis choice', event_choose: 'event choice', choose_path: 'national path choice',
  progress_setup: 'game setup', set_works: 'works programme', set_auto_budget: 'auto-budget', set_auto_build: 'auto-build', setAutoMethods: 'auto-upgrade of production methods',
};

const nameIn = (tables, table, id) => tables?.[table]?.rows?.find((r) => r.id === id)?.name ?? id;

export function orderLabel(cmd, tables = null) {
  const a = cmd?.args ?? {};
  const good = a.good ? nameIn(tables, 'goods', a.good) : null;
  const state = a.state ? nameIn(tables, 'states', a.state) : null;
  if (cmd?.kind === 'override') {
    if (a.cancel != null) return 'cancel an override';
    const where = state ? ` in ${state}` : ' in the whole nation';
    switch (a.kind) {
      case 'export_ban': return `ban exports of ${good ?? 'ALL goods'}${where}`;
      case 'guarantee': return `guarantee ${good ?? 'a good'} in ${state ?? 'a state'}`;
      case 'embargo': return `embargo ${a.target ? nameIn(tables, 'nations', a.target) : 'a nation'}${good ? ` (${good})` : ' (all goods)'}`;
      case 'close_leg': return `close leg ${a.leg}`;
      default: return a.kind ?? 'order';
    }
  }
  if (cmd?.kind === 'nudge') {
    if (a.cancel != null) return 'stop an investment nudge';
    if (a.kind === 'privatize') return a.on ? `offer ${a.buildingName ?? 'state levels'} for private purchase` : `withdraw ${a.buildingName ?? 'state levels'} from sale`;
    if (a.kind === 'subsidy') {   // the treasury covers the loss, per building or for the whole type
      const on = a.on !== false, what = a.building != null ? (a.buildingName ?? 'a building') : `every ${nameIn(tables, 'buildings', a.type)}`;
      return `${on ? 'subsidise' : 'stop subsidising'} ${what} (the treasury covers its loss)`;
    }
    if (a.kind === 'guarantee') return `guarantee the return of ${a.buildingName ?? 'a building'}`;
  }
  if (cmd?.kind === 'setTariffLevel') {
    const names = { '-3': 'Maximum Subventions', '-2': 'High Subventions', '-1': 'Low Subventions', 0: 'No Tariffs or Subventions', 1: 'Low Tariffs', 2: 'High Tariffs', 3: 'Maximum Tariffs' };
    return `set ${a.dir === 'export' ? 'exports' : 'imports'} of ${good ?? 'a good'} to ${names[a.level] ?? 'a new level'}`;
  }
  if (cmd?.kind === 'progress_setup' && a.difficulty === undefined && a.player != null) return `take over ${nameIn(tables, 'nations', a.player) ?? 'this nation'}`;
  if (cmd?.kind === 'issue_bond') return `issue ${Number.isFinite(a.face) ? `£${Math.round(a.face).toLocaleString('en-GB')} of ` : ''}${a.kind === 'perpetual' ? 'perpetual' : a.kind === '20y' ? '20-year' : '10-year'} bonds`;
  if (cmd?.kind === 'state_build_move') return `move ${a.type ? nameIn(tables, 'buildings', a.type) : 'a state project'}${state ? ` in ${state}` : ''} ${a.dir === 'up' ? 'up' : 'down'} the works queue`;
  if (cmd?.kind === 'state_site_cancel') return `cancel construction of ${nameIn(tables, 'buildings', a.type)} in ${state}`;
  if (cmd?.kind === 'state_build_cancel') return `cancel ${a.type ? nameIn(tables, 'buildings', a.type) : 'a state project'}${state ? ` in ${state}` : ''} (nothing was paid yet)`;
  if (cmd?.kind === 'set_works') return a.on ? 'start the works programme' : 'stop the works programme';
  if (cmd?.kind === 'set_method') return `switch to ${a.methodName ?? nameIn(tables, 'methods', a.method) ?? 'another production method'}${a.buildingName ? ` at ${a.buildingName}` : ''}`;
  if (cmd?.kind === 'buy_held') return `buy the bank-held ${a.buildingName ?? 'building'} for the state`;
  if (cmd?.kind === 'nationalize') return `nationalise ${a.levels ?? 'all'} level${a.levels === 1 ? '' : 's'} of the ${a.buildingName ?? 'building'}${a.paid === false ? ' without compensation' : ''}`;
  if (cmd?.kind === 'downsize') return `downsize${a.buildingName ? ` ${a.buildingName}` : ''} by a level`;
  if (cmd?.kind === 'set_idle') return `${a.op === 'open' ? 'reopen a level' : 'idle a level'}${a.buildingName ? ` at ${a.buildingName}` : ''}`;
  const base = KIND_WORDS[cmd?.kind] ?? String(cmd?.kind ?? 'order').replace(/_/g, ' ');
  const type = a.type ? nameIn(tables, 'buildings', a.type) : null;
  return [base, type, good && `(${good})`, state && `in ${state}`].filter(Boolean).join(' ');
}

const REASONS = {
  owners_no_funds: 'the owners cannot pay the retooling bill yet',
  bank_holds: 'the bank holds this building until it is sold',
  fixed: 'a trade centre follows its state\'s trade: nobody builds, idles or demolishes it',
  not_for_sale: 'the bank does not hold this building',
  unpaid_law: 'only Command Economy may nationalise without compensation',
  nothing: 'no private levels are left to nationalise here',
  no_funds: 'the treasury cannot pay the full price yet',
  private_owners_choose: 'private owners choose this building\'s production method (you can switch state-owned buildings, or any under a Command Economy)',
  changed_recently: 'this building changed production method less than 8 weeks ago',
  method_locked: 'the production method needs a technology you do not know yet',
  gate_locked: 'a production method group is not far enough: the method needs a higher power step here (for example Steam power)',
  no_river: 'a water wheel or water turbine needs a river in the state',
  same_method: 'the building already uses that production method',
  nothing_open: 'no level is running, so there is nothing to idle',
  last_level: 'a building keeps its last level (it closes when its owners abandon it)',
  nothing_idle: 'no level is idle, so there is nothing to reopen',
  bad_op: 'the decision was not understood',
  closed: 'the building is closed for good',
  not_own_building: 'the building is not in one of your states',
  not_own: 'it is not a private building in one of your states',
  duplicate: 'that is already in force',
  limit: 'the limit is reached (2 subsidised types; guarantees up to 2 years of tax revenue)',
  // night 3: the commonest core codes in words (the toast read "Reason: range.")
  range: 'the value is outside the allowed range (the input shows the limits)',
  quarter: 'it was already changed this quarter',
  off: 'it is switched off',
  tech: 'a technology rule blocks it (not yet researched, or already known)',
  locked: 'it is locked for now (a recent change, or a technology still to research)',
  late: 'it can only be chosen when the game starts',
  forced: 'a crisis has fixed it for now',
  cap: 'it is at its cap',
  over_cap: 'it would go over its cap',
  level_locked: 'this level was changed less than 13 weeks ago (only the first week after a change can be undone)',
  bad_level: 'the level must be between Maximum Subventions and Maximum Tariffs',
  bad_dir: 'a level is set for imports or exports',
  unknown_good: 'that good is not known',
  queue: 'the queue is full',
  site_gone: 'that project is no longer under construction',
  not_state_project: 'you can only cancel your own government construction',
  no_project: 'that project is no longer waiting in the queue (it may have started)',
  stale: 'the queue changed since you looked: check it and try again',
  edge: 'it is already at that end of the queue',
  busy: 'an enactment is already running',
  no_campaign: 'no enactment is running',
  not_own_state: 'that state is not yours',
  relations: 'relations with that nation are too poor',
  not_leader: 'you lead no Power Bloc', member: 'they are in the bloc already', gdp: 'their economy is not smaller than the leader\'s', leverage: 'the leverage advantage does not allow it',
  maxed: 'that principle is at level 3', too_many: 'a bloc holds at most 4 principle groups', mandates: 'the bloc has no mandate to spend', unknown: 'no such principle group',
  closed_borders: 'Freedom of movement needs an immigration law other than Closed', bloc_members: 'members of one Power Bloc may not embargo each other (Market unification)',
  bloc_schools: 'your Power Bloc\'s Advanced research forbids the No Schools law',
  declined: 'they declined within the last 2 years', in_bloc: 'you are in a Power Bloc already', minor: 'only a Great or Major Power may form one', cooldown: 'it is too soon (24 months to form, 6 months after joining)', not_member: 'you are in no Power Bloc',
  decentralized: 'that territory has no government to open an embassy with',
  goodwill: 'the embassy has already earned all the goodwill it can (50)',
  embargo: 'an embargo stands between you',
  war: 'a tariff war stands between you',
  exists: 'it is already in place',
  window: 'that choice is only open in its window of years',
  no_central_bank: 'you have no central bank (Banking law)',
  no_tool: 'that tool is not open to you yet',
  reserves: 'the vault does not hold enough metal',
  politics: 'politics is not running in this game',
  law: 'it is a law: start an enactment for it on the Laws board',
};
export const reasonWords = (code) => (code ? REASONS[code] ?? String(code).replace(/[-_]/g, ' ') : 'refused');

const LATER = new Set(['state_build']);
// night 3: what "accepted" means for orders that are not in force at once (the toast said "In force now." for all)
const ACCEPTED_NOTE = {
  startCampaign: ' The enactment is running: the top bar and the law show its phases, setbacks and next checkpoint, and you will be told when the law passes or the enactment fails.',
  researchQueue: ' Research takes the queue in order: the Technology shows what is studied now and what waits.',
  proposeAgreement: ' They answered this week: the Diplomacy screen shows whether it was signed or refused.',
  truce: ' They answered this week: the Diplomacy screen shows the result.',
  formBloc: ' Your Trade League stands: the Diplomacy screen shows it. It is active once a second nation joins.',
  inviteToBloc: ' They answered this week: the Diplomacy screen shows whether they joined or refused (a refusal costs relations).',
  askToJoin: ' They answered this week: the Diplomacy screen shows whether you joined or were refused (a refusal costs relations).',
  leaveBloc: ' You have left: the Diplomacy screen shows it.',
  adoptPrinciple: ' The principle is in force for every member: the Diplomacy screen lists what it changes.',
  changePrinciple: ' The change is in force for every member from this week.',
  improveRelations: ' The embassy is open: it costs its weekly upkeep and lifts relations about 0.2 a week until they reach 50.',
  press_claim: ' The claim stands: the Diplomacy screen shows it.',
  quarantine: ' In force from this week.',
  state_build_move: ' The Construction screen shows the new order.',
  state_site_cancel: ' Construction stopped. Any unspent cash went back to the treasury.',
  state_build_cancel: ' Removed from the Government Construction queue.',
  buy_held: ' The building is the state\'s from this week.',
  nationalize: ' The levels are the state\'s from this week.',
  downsize: ' The level is gone this week: its workers leave with it.',
};

export function createOrders(bus, tables = null) {
  let n = 0;
  const open = new Map();
  const emit = (o, status, extra = {}) => bus?.emit('order', { id: o.id, kind: o.kind, label: o.label, status, ...extra });
  return {
    /** track(cmd) -> receiptId (written into cmd.args); emits 'submitted'. */
    track(cmd) {
      cmd.args = cmd.args ?? {};
      const id = cmd.args.receiptId ?? `ui-${Date.now().toString(36)}-${++n}`;
      cmd.args.receiptId = id;
      const o = { id, kind: cmd.kind, label: orderLabel(cmd, tables) };
      open.set(id, o);
      if (open.size > 100) open.delete(open.keys().next().value);
      emit(o, 'submitted', { text: `Submitted: ${o.label}. It takes effect when the next week runs.` });
      return id;
    },
    /** take(snap): match this week's receipts to open orders; emits 'accepted' or 'rejected'. */
    take(snap) {
      for (const r of snap?.receipts ?? []) {
        const o = open.get(r.id);
        if (!o) continue;
        open.delete(r.id);
        if (r.accepted) emit(o, 'accepted', { text: `Accepted: ${o.label}.${o.kind === 'issue_bond' ? ' Offered to buyers this week: what sold is on the Budget’s Assets tab (none sells in a default spell or over the credit limit).' : LATER.has(o.kind) ? ' Added to the Government Construction queue. Open Construction to track progress.' : ACCEPTED_NOTE[o.kind] ?? ' In force now.'}` });
        else emit(o, 'rejected', { reason: r.reason, text: `Rejected: ${o.label}. Reason: ${reasonWords(r.reason)}.` });
      }
    },
    pending: () => [...open.values()],
  };
}

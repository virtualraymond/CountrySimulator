import { CHAPTER_IDS, createRun, live, SKIP_WEEKS } from '../ui/tutorial/runner.js';
import { bankRateOf } from '../core/finance/banks.js';
import { lendGrowth } from '../core/finance/centralbank.js';

const chapters = await Promise.all(CHAPTER_IDS.map(async n =>
  (await import(`../ui/tutorial/chapters/ch${n}.js`)).default));
const lessons = new WeakMap();

// Read only the fields used by the chapter cards, with the browser store's axes.
function tutorialStore(sim,me) {
  const t = sim.tables;
  return {
    me, get week() { return sim.world.week; },
    get dims() { return sim.world.dims; },
    get static() { return {stateNation:sim.world.states.nation}; },
    idx: (table,id) => t[table].index.get(id),
    id: (table,n) => t[table].rows[n]?.id,
    at(field,axis,s,g) {
      if (axis === 'C') return this.get(field)?.[s*this.dims.nGoods+g];
    },
    get(field,n) {
      const w = sim.world;
      if (field === 'bankRate') return w.banks ? bankRateOf(w,n) : undefined;
      if (field === 'lendGrowth') return w.central ? lendGrowth(w,n) : undefined;
      const array = ({price:w.markets.price,made:w.flows?.made,law:w.politics?.law,
        conf:w.banks?.conf,phase:w.banks?.phase,treasury:w.nations.treasury,debt:w.nations.debt})[field];
      return n == null ? array : array?.[n];
    }
  };
}

export function tutorialView(sim,me,payload) {
  const {chapter,events=[]} = JSON.parse(payload);
  const ch = chapters.find(c => c.id === chapter);
  if (!ch) throw Error('Unknown tutorial chapter');
  let run = lessons.get(sim);
  if (run?.chapter !== ch) {
    run = createRun(ch,{store:tutorialStore(sim,me)});
    run.capture();
    lessons.set(sim,run);
  }
  let skip = 0;
  for (const ev of events) {
    if (ev.type === 'next') {
      if (run.stepDef?.owed || run.stepDef?.next) run.next();
    } else if (ev.type === 'skip') {
      if (run.useSkip()) skip = SKIP_WEEKS;
    } else run.feed(ev);
  }
  const ctx = {store:run.store,me,week:run.store.week,memo:run.memo,run};
  const card = {chapter,title:ch.title,done:run.done,skip};
  if (run.done) {
    card.success = run.success;
    card.learned = ch.learned;
    card.table = run.table().map(r => ({label:r.label,before:live(r.before,r.unit),now:live(r.now,r.unit)}));
  } else {
    const def = run.stepDef;
    Object.assign(card,{step:run.step+1,count:ch.steps.length,
      text:typeof def.card === 'function' ? def.card(ctx) : def.card,
      world:['overlay','prices','freight','flows'].includes(def.id),
      next:!!(def.next || def.owed),owed:def.owed,show:def.showMe,
      actions:(def.act ?? []).map(a=>({label:a.label,cmd:a.cmd(ctx)})),
      skips:run.skipsLeft,weeks:SKIP_WEEKS});
  }
  return {tutorial:card};
}

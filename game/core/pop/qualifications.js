// Victoria 3 common/pop_types/*.txt, qualifications blocks (script values win over comments).
// Ledger has no per-pop acceptance, religion or deployed soldier cohorts. Use full
// acceptance, no religious penalties and the civilian officer path.
import { NLG, L } from '../politics/consts.js';
import { techId } from '../pm.js';
import { staffFill } from '../people.js';
import { stepOf } from '../labour/landReform.js';

export function capitalistGrowth(wealth, literacy, favored) {
  return wealth > 10 ? ((wealth-10)/5 + 2*literacy)*(favored ? 5 : 1) : -2;
}

export function growth(from, to, w, l, serf = false, separation = false) {
  const excess = l - .2;
  switch (to) {
    case 'farmers': return Math.min(w,30)/2 * (from==='cottagers' || from==='hands' ? 2 : 1) * (serf ? .2 : 1);
    case 'operatives': return Math.max(0,l-.1)*20 * (from==='hands' ? 2 : 1) * (serf ? .05 : 1);
    case 'bookkeepers': return l*20 * (from==='hands' ? 2 : 1) * (serf ? .1 : 1);
    case 'clergymen': return excess <= 0 ? -1 : excess*20 * (from==='professionals' || from==='gentry' ? 5 : 1)
      * (serf ? .1 : 1) * (separation ? .5 : 1);
  }
  if (serf) return 0;
  switch (to) {
    case 'mechanics': return excess <= 0 ? -2 : (excess*10+w/20) * (from==='operatives' ? 5 : from==='bookkeepers' ? 4 : 1);
    case 'professionals': return excess <= 0 ? -1 : (excess*20+w/10) * (from==='bookkeepers' || from==='gentry' ? 5 : 1);
    case 'bureaucrats': return excess <= 0 ? -1 : excess*20*2 * (from==='bookkeepers' || from==='clergymen' ? 5 : 1);
    case 'officers': return Math.max(0,excess)*10 * (from==='gentry' ? 5 : 1);
    case 'merchants': return Math.max(0,w-5) * (from==='bookkeepers' ? 5 : from==='farmers' ? 4 : 1);
    case 'proprietors': return capitalistGrowth(w,l,from==='merchants' || from==='mechanics');
    case 'gentry': return w < 15 ? -2 : ((w-14)/20 + Math.max(0,w-20)/5) * (.5+l/2)
      * (from==='bureaucrats' ? 2 : from==='officers' ? 3 : from==='farmers' || from==='clergymen' ? 5 : 1);
    default: return 0;
  }
}

// 07_government.txt state_modifiers, workforce_scaled by university method.
export function universityBonuses(world, tables) {
  const bonus = new Float64Array(world.dims.nStates);
  for (let b=0; b<world.buildings.length; b++) {
    const bd = world.buildings[b];
    if (bd.type!=='university' || bd.closed || bd.mothballed) continue;
    const method = bd.method && techId(tables,bd.method);
    const rate = method==='university.analytical_philosophy_department' ? .20
      : method==='university.philosophy_department' ? .15 : .10;
    bonus[bd.state] += rate*(bd.levels ?? bd.capacity)*staffFill(world,b);
  }
  return bonus;
}

// Stored in working-age people like familyTake. Multiplication by source PW
// commutes with V3's workforce factor. Convert to destination workers at hire.
export function updateQualifications(world, tables, M, months) {
  const pop = world.pop, P = M.nP;
  const seed = !pop.qualifications;
  const bonus = universityBonuses(world,tables);
  const stock = pop.qualifications ??= new Float64Array(pop.lit.length*P);
  for (let s=0; s<world.dims.nStates; s++) {
    const nation = world.states.nation[s];
    const bonded = stepOf(world,tables,nation)===0;
    const separation = world.politics?.law?.[nation*NLG+L.CHURCH_AND_STATE]===2;
    for (let q=0; q<P; q++) {
      const g = s*P+q, work = pop.n[g*3+1];
      const w = world.households.wl?.[g] ?? 0, l = pop.lit[g];
      for (let p=0; p<P; p++) {
        if (p===q || p===M.ha || p===M.co || p===M.sv) continue;
        const i = g*P+p;
        const prior = seed && p===M.pr && pop.capitalistQualifications ? pop.capitalistQualifications[g] : null;
        const rate = growth(M.ids[q],M.ids[p],w,l,bonded && q===M.co,separation);
        const elapsed = seed && prior==null ? 60 : months;
        stock[i] = Math.max(0,Math.min(work,(prior ?? stock[i])+work*rate*.0003*elapsed*(rate>0 ? 1+bonus[s] : 1)));
      }
    }
  }
  if (seed) delete pop.capitalistQualifications;
}

// The hired people use the target qualification. Other skills overlap and move
// proportionally with the family, including when it migrates without changing job.
export function transferQualifications(pop, from, to, adults) {
  if (!pop.qualifications || !(adults>0)) return;
  const P = pop.nP, stock = pop.qualifications, fraction = adults/pop.n[from*3+1];
  for (let p=0; p<P; p++) {
    const i = from*P+p;
    if (to>=0 && p===to%P) stock[i] = Math.max(0,stock[i]-adults);
    else {
      const moved = stock[i]*fraction;
      stock[i] -= moved;
      if (to>=0) stock[to*P+p] += moved;
    }
  }
}

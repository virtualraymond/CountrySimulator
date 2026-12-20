// Police and Home Affairs. Investment commits capacity immediately, service size changes daily.
import { knows } from '../research/gates.js';

export const SECURITY = {
  police: { mirror: 'policing', caps: [['S-SEC1', 2], ['S-SEC2', 1]] },
  home_affairs: { mirror: 'internalSecurity', caps: [['S-AD7', 1], ['S-AD8', 1], ['S-SEC3', 1], ['S-ST6', 1], ['S-SEC4', 1]] },
};
const step = (w, n, id) => w.nations?.[SECURITY[id].mirror]?.[n] ?? 0;
const speed = 7 * 0.0028;
export function securityRange(w, t, n, id) {
  const law = step(w,n,id);
  if (!law) return [0,0];
  let cap = id === 'police' && law >= 2 ? 2 : 0;
  for (const [key, add] of SECURITY[id].caps)
    if (!t?.techs || !w.nations.tech || knows(w,t,n,key)) cap += add;
  return [1,Math.min(5,Math.max(1,cap))];
}

export function syncSecurity(w,t,n,id,advance = false, days = 7) {
  w.security ??= {};
  const S = w.security[id] ??= { level: Array(w.dims.nNations).fill(0), size: Array(w.dims.nNations).fill(0) };
  const [min,max] = securityRange(w,t,n,id);
  const level = S.level[n] = Math.min(max,Math.max(min,S.level[n]));
  if (!max) S.size[n] = 0;
  else if (advance) {
    const amount = speed * (days / 7);
    S.size[n] += Math.max(-amount, Math.min(amount, level - S.size[n]));
  }
  return S;
}

export function investSecurity({world,tables},n,id,level) {
  const [lo,hi] = securityRange(world,tables,n,id);
  if (!Number.isInteger(level) || level < lo || level > hi) return 'range';
  syncSecurity(world,tables,n,id).level[n] = level;
  return null;
}

export function securityEffects(w,n) {
  const police = step(w,n,'police'), home = step(w,n,'home_affairs');
  const p = police ? Math.max(1,w.security?.police?.size[n] ?? 0) : 0;
  const h = home ? Math.max(1,w.security?.home_affairs?.size[n] ?? 0) : 0;
  return {
    turmoil: p * (police === 1 ? .15 : .10), revolution: h * .10,
    activism: h * (home === 1 ? .03 : home === 2 ? .05 : 0),
    radicals: .05 * ((police >= 2 ? p : 0) + (home === 3 ? h : 0)),
    loyalists: home === 3 ? .05*h : 0,
    landowners: police === 1 ? .05*p : 0, armed: police === 3 ? .1*p : 0,
    mortality: police === 3 ? .004*p : 0, petty: home === 1 ? .05*h : 0,
    officers: home === 1 ? -.25 : home === 2 ? .25 : 0,
    harvest: home === 1 ? .05*h : 0,
  };
}

export function securityView(w,t,n,id) {
  const [min,max] = securityRange(w,t,n,id), law = step(w,n,id);
  const level = Math.min(max,Math.max(min,w.security?.[id]?.level[n] ?? 0));
  const size = w.security?.[id]?.size[n] ?? 0;
  const research = SECURITY[id].caps.filter(([key]) => t.techs && !knows(w,t,n,key))
    .map(([key,add]) => (t.techs.rows[t.techs.index.get(key)]?.name ?? key) + ' +' + add);
  return { min,max,law,level,size,effective: max ? Math.max(1,size) : 0, research,
    weeks: Math.ceil(Math.abs(level-size)/speed), effects: securityEffects(w,n) };
}

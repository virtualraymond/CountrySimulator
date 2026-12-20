// Read legal limits on private copies so looking at a paused campaign cannot
// initialise, clamp or advance institutions in the saved world.
import { schoolState } from '../core/progress/schools.js';
import { workplaceState } from '../core/politics/workplace.js';
import { healthState } from '../core/progress/health.js';
import { ssState } from '../core/fiscal/socialSecurity.js';
import { SECURITY, syncSecurity } from '../core/politics/security.js';
import { fx } from '../core/politics/principles.js';

function columns(w,t) {
  const rows = [];
  if (w.progress) {
    rows.push(schoolState(w,t),workplaceState(w,t),healthState(w,t));
    for (const id of Object.keys(SECURITY)) {
      for (let n=0;n<w.dims.nNations;n++) syncSecurity(w,t,n,id);
      rows.push(w.security[id]);
    }
  }
  if (w.fiscal) rows.push(ssState(w,t));
  return rows;
}

export function institutionPacket({world,tables}) {
  const w = {...world};
  for (const k of ['schools','health','workplace','socsec']) {
    const s = w[k];
    if (s) w[k] = {...s,level:s.level?.slice(),size:s.size?.slice()};
  }
  w.security = structuredClone(world.security);
  const rows = columns(w,tables);
  const rate = w.progress ? Array.from({length:w.dims.nNations},(_,n)=>1+fx(w,n,'instSpeed')) : [];
  // Preserve all bits across Unity Mono's number parser.
  const encode = a=>Buffer.from(Float64Array.from(a).buffer).toString('base64');
  return {day:w.dayOfWeek ?? 0,applied:w.institutionDays ?? 0,
    size:encode(rows.flatMap(s=>Array.from(s.size))),level:encode(rows.flatMap(s=>Array.from(s.level))),rate:encode(rate)};
}

export function applyGrowth({world:w,tables},day,encoded) {
  const prior = w.dayOfWeek ?? 0;
  if (!Number.isInteger(day) || day < prior || day > 6) throw Error('Invalid institution date');
  if (day === prior) return;
  const bytes = Buffer.from(encoded,'base64');
  const expected = (w.progress ? 3 + Object.keys(SECURITY).length : 0) + (w.fiscal ? 1 : 0);
  if (bytes.length !== 8*w.dims.nNations*expected) throw Error('Invalid institution data');
  let offset = 0;
  for (const s of columns(w,tables))
    for (let n=0;n<s.size.length;n++,offset+=8) s.size[n] = bytes.readDoubleLE(offset);
  w.dayOfWeek = w.institutionDays = day;
}

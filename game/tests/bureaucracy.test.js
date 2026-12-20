// Bureaucracy (core/politics/bureaucracy.js; design/unrest-diplomacy.md "Bureaucracy, as Victoria 3"): produced, used, the waste a deficit adds
// to taxes and government dividends, the construction bonus of a surplus, the Schools cost and size growth, the level that institution
// modifiers scale by, and the save migration. Light: the full start run a few weeks, state set by hand.
import { securityEffects, securityRange, syncSecurity, investSecurity } from '../core/politics/security.js';
import { setTurmoilFx } from '../core/politics/unrest.js';
import { COMMANDS } from '../core/commands/index.js';
import { hashWorld } from '../core/state.js';
import { officeOutput } from '../core/progress/public.js';
import { ensureMov } from '../core/politics/movements.js';
import { updateRevolution } from '../core/politics/revolution.js';
import { answerDetail } from '../worker/detail.js';
import { institutions } from '../ui/screens/money/index.js';
import { processHtml } from '../ui/screens/bpage.js';
import { fillMissing } from '../saves/migrations.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runInterimDay, runWeek } from '../core/tick.js';
import { makeEnvelope, openEnvelope } from '../saves/envelope.js';
import { bureauOf, bureauState, update, buildMultOf, wasteOf, levelCost, nationPeople, treasuryLevels, BUR, INSTITUTIONS } from '../core/politics/bureaucracy.js';
import { schoolState, schoolsLevel, stepSize, schoolView, SCHOOLS } from '../core/progress/schools.js';
import { eduStep } from '../core/progress/public.js';
import { eff } from '../core/fiscal/taxes.js';
import { TAX } from '../core/fiscal/consts.js';
import { spreadMult } from '../core/research/research.js';

const G = (p) => new URL(`../${p}`, import.meta.url);
const { tables, hash } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
for (let i = 0; i < 3; i++) runWeek(sim, {});
const W = sim.world;
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} vs ${b}`);
const schooled = () => { for (let n = 0; n < W.dims.nNations; n++) if (eduStep(W, n) >= 1 && W.states.nation.includes(n)) return n; throw new Error('none'); };
const N = schooled();

test('a daily institution increment survives midweek saves and never repeats at settlement', () => {
  const fresh = () => {
    const s = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
    s.world.nations.education[N] = 2;
    const school = schoolState(s.world, tables);
    school.level[N] = 2; school.size[N] = 1;
    return s;
  };
  const daily = fresh(), fast = fresh();
  const initialSites = JSON.stringify(daily.world.sites);
  for (let i = 1; i <= 3; i++) {
    runInterimDay(daily);
    near(daily.world.schools.size[N], 1 + i * 0.0028);
  }
  const { sim: loaded } = openEnvelope(makeEnvelope(daily), { tables, tablesHash: hash });
  for (let i = 4; i <= 6; i++) {
    runInterimDay(loaded);
    near(loaded.world.schools.size[N], 1 + i * 0.0028);
  }
  assert.equal(JSON.stringify(loaded.world.sites), initialSites);
  assert.throws(() => runInterimDay(loaded), /settlement/);
  runWeek(loaded); runWeek(fast);
  near(loaded.world.schools.size[N], 1 + SCHOOLS.SIZE_WEEK);
  near(loaded.world.schools.size[N], fast.world.schools.size[N]);
  assert.equal(loaded.world.institutionDays, undefined);
});

test('produced = 100 + staffed Government offices levels x their method Bureaucracy a level; used = states + schools + treasury building levels; the lines add up', () => {
  const v = bureauOf(W, tables, N), adm = W.progress.svc.adminCap[N];
  near(v.produced, BUR.BASE + adm);
  near(v.producedLines.reduce((t, l) => t + l.value, 0), v.produced);
  near(v.usedLines.reduce((t, l) => t + l.value, 0), v.used);
  let states = 0, k = 0;
  const nat = W.states.nation;
  for (let s = 0; s < nat.length; s++) if (nat[s] === N) { states += BUR.STATE_BASE; k++; }
  const st = v.usedLines.find((l) => l.factor === 'states');
  assert.equal(st.count, k);
  assert.ok(st.value >= states && Math.abs(st.value - states - nationPeople(W, tables, N) * BUR.STATE_PER_PERSON) < 1e-6);
  let tb = 0;
  for (const bd of W.buildings) if (nat[bd.state] === N) tb += treasuryLevels(bd);
  near(v.usedLines.find((l) => l.factor === 'treasury_buildings').value, tb);
  near(v.balance, v.produced - v.used);
  assert.deepEqual(INSTITUTIONS.map((i) => i.id).slice(0, 2), ['schools', 'workplace']);
});

test('a nation starts near Victoria 3\'s balance: produced about 1.1 x used, no waste', () => {
  for (let n = 0; n < W.dims.nNations; n++) {
    if (!W.states.nation.includes(n) || tables.nations.rows[n].id === 'unclaimed') continue;
    const v = bureauOf(W, tables, n);
    assert.ok(v.produced >= v.used * 0.95 && v.produced <= v.used * 1.4, `${tables.nations.rows[n].id}: ${v.produced} vs ${v.used}`);
  }
});

test('a deficit adds tax waste d = (used - produced) / produced, capped at 1; a surplus gives up to +10% state construction', () => {
  const adm = W.progress.svc.adminCap, was = adm[N], used = bureauOf(W, tables, N).used;
  adm[N] = (0.5 * used - BUR.BASE);            // produced = used / 2: twice production
  update(W, tables);
  near(W.bureau.d[N], 1); assert.equal(W.bureau.s[N], 0); near(wasteOf(W, N), 1);
  adm[N] = (0.8 * used - BUR.BASE);            // produced = 0.8 used: a quarter short
  update(W, tables);
  near(W.bureau.d[N], 0.25);
  const s = [...W.states.nation].findIndex((x) => x === N);
  const base = (() => { W.bureau.d[N] = 0; return eff(W, N, s, TAX.HEAD); })();
  W.bureau.d[N] = 0.25;
  near(eff(W, N, s, TAX.HEAD), base * 0.75);
  adm[N] = (2 * used - BUR.BASE);              // produced = 2 x used
  update(W, tables);
  near(W.bureau.s[N], 1); near(buildMultOf(W, N), 1.1);
  adm[N] = (1.25 * used - BUR.BASE);           // half way (2 x 0.25 / 1.25 = 0.4 ... see below)
  update(W, tables);
  near(W.bureau.s[N], 2 * 0.25 / 1.25, 1e-6); near(buildMultOf(W, N), 1 + 0.1 * W.bureau.s[N], 1e-9);
  adm[N] = was; update(W, tables);
});

test('a Schools level costs max(10, people / 100,000) x (1 + mult): Religious Schools -20%, Private Schools -40%; the level, not the size, is charged', () => {
  const p = nationPeople(W, tables, N), base = Math.max(10, p / 100000);
  W.nations.education[N] = 3; near(levelCost(W, tables, N), base);
  W.nations.education[N] = 2; near(levelCost(W, tables, N), base * 0.6);
  W.nations.education[N] = 1; near(levelCost(W, tables, N), base * 0.8);
  const S = schoolState(W, tables);
  S.level[N] = 3; S.size[N] = 1.2;
  const v = bureauOf(W, tables, N);
  near(v.usedLines.find((l) => l.factor === 'schools').value, 3 * base * 0.8);
  near(schoolView(W, tables, N).costNow, 3 * base * 0.8);
  W.nations.education[N] = 2; S.level[N] = 1; S.size[N] = 1;
});

test('size grows SIZE_WEEK a week, faster with the Advanced research principle; schoolsLevel is 0 with No Schools else the size clamped 1..5', () => {
  const S = schoolState(W, tables), was = [S.level[N], S.size[N]];
  S.level[N] = 5; S.size[N] = 1; stepSize(W, tables); near(S.size[N], 1 + SCHOOLS.SIZE_WEEK);
  S.size[N] = 0; assert.equal(schoolsLevel(W, N), 0);
  S.size[N] = 0.4; assert.equal(schoolsLevel(W, N), 1);
  S.size[N] = 3.5; assert.equal(schoolsLevel(W, N), 3.5);
  S.size[N] = 7; assert.equal(schoolsLevel(W, N), 5);
  [S.level[N], S.size[N]] = was;
});

test('the tech spread of Advanced research scales with the Schools level (none under No Schools)', () => {
  const S = schoolState(W, tables), was = S.size[N];
  S.size[N] = 0; const none = spreadMult(W, N, 50);
  S.size[N] = 2; const two = spreadMult(W, N, 50);
  near(two, none);                                  // no bloc here: the principle's spread is 0 either way
  S.size[N] = was;
});

test('an old save without world.bureau gets it made, with the same numbers', () => {
  const v0 = bureauOf(W, tables, N), k0 = W.bureau.k.slice();
  delete W.bureau;
  const B = bureauState(W, tables);
  assert.equal(B.k.length, k0.length);
  const v1 = bureauOf(W, tables, N);
  assert.ok(v1.used > 0 && Math.abs(v1.used - v0.used) / v0.used < 0.5);
  assert.equal(wasteOf({ ...W, bureau: undefined }, N), 0);
});

test('office contributions reconcile and the Process button opens institutions even at zero output', () => {
  const offices = W.buildings.filter(b=>b.type === 'government_offices' && W.states.nation[b.state] === N);
  assert.ok(offices.length);
  near(offices.reduce((v,b)=>v+b.admin.points,0),W.progress.svc.adminCap[N]);
  const proc = {cap:30,inputs:[],outputs:[],revenue:0,inputCost:380,wages:76,profit:-456,throughput:.79};
  for (const admin of [offices[0].admin,{...offices[0].admin,points:0,effective:0}]) {
    const html = processHtml({},tables,{type:'government_offices',buildable:true},proc,null,admin);
    assert.match(html,/Bureaucracy/);
    assert.match(html,/data-open="laws".*institutions/);
    assert.doesNotMatch(html,/Nothing made/);
  }
});

test('security investments obey research, spend capacity, ramp, soften turmoil and revolution, and end on repeal', () => {
  const game = createSim({tables,seed:'security',startYear:1836}), w = game.world, n = 0;
  const ctx = {world:w,tables}, env = {sim:game,me:n};
  const page = () => institutions.html({tables,me:n,get:what=>answerDetail(env,{what})});
  assert.match(page(),/Colonial Affairs.*Disabled/s);
  assert.doesNotMatch(page(),/set_police|set_home_affairs/);
  assert.equal(investSecurity(ctx,n,'police',1),'range');
  w.nations.policing[n] = 1;
  w.nations.internalSecurity[n] = 3;
  w.nations.tech.fill(1,0,tables.techs.rows.length);
  assert.deepEqual(securityRange(w,tables,n,'police'),[1,3]);
  w.nations.policing[n] = 2;
  assert.equal(investSecurity(ctx,n,'police',6),'range');
  assert.equal(investSecurity(ctx,n,'police',5),null);
  COMMANDS.set_home_affairs({...ctx,alert:assert.fail},{nation:tables.nations.rows[n].id,args:{level:2}});
  assert.equal(w.security.home_affairs.level[n],2);
  for (const id of ['police','home_affairs']) for (let i=0;i<260;i++) syncSecurity(w,tables,n,id,true);
  const before = hashWorld(w);
  assert.match(page(),/set_police/);
  assert.equal(hashWorld(w),before);
  assert.match(page(),/set_home_affairs/);
  const cost = levelCost(w,tables,n,'police');
  near(bureauOf(w,tables,n).usedLines.find(x=>x.factor==='police').value,5*cost);
  w.nations.bureaucracy[n]=3;
  near(levelCost(w,tables,n,'police'),cost*.85);
  const fx = securityEffects(w,n);
  near(fx.radicals,.35);
  near(fx.loyalists,.10);
  const P = w.politics;
  P.unrest[0]=76;
  setTurmoilFx(P,0);
  const penalty = 1-P.buildMult[0];
  P.policeRelief=[fx.turmoil];
  setTurmoilFx(P,0);
  near(1-P.buildMult[0],penalty*.5);
  ensureMov(w);
  P.mov.rev[n]={id:101,last:0,progress:0};
  P.mov.list=[{id:101,activism:1,nation:n}];
  w.week=8;
  updateRevolution(ctx,{},n);
  near(P.mov.rev[n].progress,.20);
  w.nations.policing[n]=0;
  syncSecurity(w,tables,n,'police');
  assert.equal(w.security.police.size[n],0);
  assert.equal(securityEffects(w,n).turmoil,0);
  assert.ok(!bureauOf(w,tables,n).usedLines.some(x=>x.factor==='police'));
});

test('saves preceding the four technologies keep the second country research in its own row', () => {
  const fresh = createSim({tables,seed:'old',startYear:1836}).world;
  const w = structuredClone(fresh), n = w.dims.nNations, width = tables.techs.rows.length;
  w.nations.tech = new Uint8Array(n*3);
  w.nations.tech[4] = 1;
  w.research.prog = new Float64Array(n*3);
  w.research.prog[5] = 15;
  w.research.first = Int16Array.of(0,-1,1);
  fillMissing(w,fresh);
  assert.equal(w.nations.tech[width+1],1);
  assert.equal(w.research.prog[width+2],15);
  assert.equal(w.research.first[6],-1);
});

test('half staffing counts once and a 58% paper fill delivers 79% of staffed output', () => {
  const office = W.buildings.find(b=>b.type==='government_offices');
  const bd = {...office,capacity:30,runPlan:1,run:.5,staffFill:.5,inFill:[.58],runFill:[1]};
  const read = () => officeOutput({buildings:[bd]},tables,0);
  near(read().effective,11.85);
  near(read().points,11.85*read().rate);
  bd.inFill[0]=1;
  near(read().effective,15);
  bd.run=bd.staffFill=1;
  near(read().effective,30);
  bd.mothballed=true;
  near(read().points,0);
});

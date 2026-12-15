"""Balance league for the nine archetypes: whole games 1836-1900 in headless Chromium, many at once.

  python tools/league.py MODE RUNS [WORKERS] [PORT]
  MODE  natural  each seed's own archetypes, all nations AI
        shuffle  archetypes shuffled across the nations of each seed (separates the archetype from its map position)
        bot      as shuffle, but one nation (cycling through the archetypes) is played by the simple test bot (__dbg.auto)
        botai    as bot, but the player's nation is run by the archetype AI under the player's rules (a competent-player check)
        rot1847  the shipped map (seed 1847) with the archetypes rotated over the nations, so each nation plays each archetype (map position)
Needs a local server on PORT (default 5211) serving the worktree, and test-league.html (bash tools/mkff.sh; python tools/mk_league.py).
Prints per-archetype mean final prestige and output, top-3 and win rates, output growth 1836-1900, bankruptcies and stalls,
joblessness in 1900, output by decade, the method mix (share of levels on a non-default option, levels on the archetype's own
method), and for bot runs the bot's median rank; rot1847 also prints each nation's mean rank over the rotations.
Archetypes are forced with ?arch= only on pages named test-*.html (ARCH_FORCE); a warning is printed if a game did not take them. Raw rows go to league-<MODE>.json beside this script's working folder.
"""
import json, random, statistics as st, sys, time
from multiprocessing import Pool
from playwright.sync_api import sync_playwright

AK = ['mar', 'ind', 'brd', 'pla', 'min', 'sch', 'fro', 'pop', 'city']
MODE = sys.argv[1] if len(sys.argv) > 1 else 'shuffle'
RUNS = int(sys.argv[2]) if len(sys.argv) > 2 else 18
WORKERS = int(sys.argv[3]) if len(sys.argv) > 3 else 10
PORT = int(sys.argv[4]) if len(sys.argv) > 4 else 5211
PAGE = sys.argv[5] if len(sys.argv) > 5 else 'test-league.html'

COLLECT = '''()=>{const N=__nat,P=N.player,rk=[...__dbg.NAT].sort((a,b)=>N.prestige(b)-N.prestige(a));
  return __dbg.NAT.map(n=>({id:n.id,arch:n.arch,bot:n.id===P,pr:N.prestige(n),gdp:Math.round(n.gdp||0),g0:Math.round(n.g0||1),tr:Math.round(n.treas),
    rank:rk.indexOf(n)+1,st:n.states,s0:n.s0,sol:+(n.sol||0).toFixed(1),tech:N.techN(n),pop:Math.round(n.pop||0),p0:Math.round(n.p0||1),
    jl:+N.jobless(n).toFixed(3),mix:(()=>{const m={lv:0,alt:0,own:0};for(const t of __dbg.ST){if(t.owner!==n.id)continue;for(const k in t.b){const X=N.PMX[k],L=t.b[k];if(!X||!L)continue;
      for(const G0 of X.gs){if(G0.meta)continue;const o=N.pmPick(n,t,k,G0.g);m.lv+=L;if(o!==G0.o[0])m.alt+=L;if(o.req&&o.req.arch)m.own+=L}}}return m})(),
    dest:N.AMB.filter(a=>a.arch&&a.arch===n.arch&&(n.amb||{})[a.k]).length,amb:Object.keys(n.amb||{}).length,ms:n.ms||null,lost:[n.rv||0,n.dfn||0,n.cln||0,n.sold||0],won:__dbg.WON.filter(w=>__dbg.WONBY[w.k]===n.id).length,ay:n.ay||{}}))}'''

def job(arg):
    i, seed, arch, botk = arg
    url = f'http://127.0.0.1:{PORT}/{PAGE}?seed={seed}' + (f'&arch={",".join(arch)}' if arch else '')
    with sync_playwright() as p:
        b = p.chromium.launch()
        pg = b.new_page(viewport={'width': 900, 'height': 600})
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto(url)
        pg.wait_for_function('window.__dbg&&window.__nat', timeout=120000)
        t0 = time.time()
        w1 = None
        if botk is None:
            w1 = pg.evaluate('''()=>{window.__fast=1;__dbg.tick();const N=__nat;return __dbg.NAT.map(n=>Object.fromEntries(N.AMB.filter(a=>a.arch===n.arch).map(a=>[a.k,+(+a.v(n)||0).toFixed(2)])))}''')
            w1 = {'arch': w1}
            for y in (1850, 1870, 1890):
                pg.evaluate(f'()=>{{for(let i=0;i<3400&&__dt().getFullYear()<{y};i++)__dbg.tick()}}')
                w1[y] = pg.evaluate('()=>__dbg.NAT.map(n=>Math.round(n.gdp||0))')
            pg.evaluate('''()=>{for(let i=0;i<3400&&__dt().getFullYear()<1900;i++)__dbg.tick()}''')
        else:
            opt = '{ai:1}' if MODE == 'botai' else '{rail:1,tech:1,full:1,land:1}'
            pg.evaluate(f'''()=>{{window.__fast=1;__nat.start({botk});__dbg.auto(3400,{opt})}}''')
        rows = pg.evaluate(COLLECT)
        year = pg.evaluate('()=>__dt().getFullYear()')
        b.close()
    snap = None
    if isinstance(w1, dict):
        snap = {y: w1[y] for y in (1850, 1870, 1890)}
        w1 = w1['arch']
    return {'i': i, 'seed': seed, 'arch': arch, 'secs': round(time.time() - t0, 1), 'year': year, 'errs': errs[:3], 'rows': rows, 'w1': w1, 'snap': snap}

def main():
    rnd = random.Random(20260)
    jobs = []
    for i in range(RUNS):
        # natural games use their own seeds (5000+), so a natural and a shuffled league never replay the same maps
        seed = 1847 if (MODE == 'natural' and i == 0) or MODE == 'rot1847' else (5000 if MODE == 'natural' else 3000) + i * 7919 % 100000
        arch = None
        botk = None
        if MODE in ('shuffle', 'bot', 'botai'):
            arch = AK[:]
            rnd.shuffle(arch)
        if MODE == 'rot1847':
            arch = [AK[(j + i) % 9] for j in range(9)]
        if MODE in ('bot', 'botai'):
            want = AK[i % 9]
            botk = arch.index(want)
        jobs.append((i, seed, arch, botk))
    t0 = time.time()
    with Pool(WORKERS) as pool:
        res = pool.map(job, jobs, chunksize=1)
    json.dump(res, open(f'league-{MODE}.json', 'w'), indent=0)
    print(f'{MODE}: {len(res)} games in {time.time()-t0:.0f}s (mean {st.mean(r["secs"] for r in res):.1f}s a game); errors: {sum(1 for r in res if r["errs"])}')
    for r in res:
        if r['errs']:
            print('  errors seed', r['seed'], r['errs'])
        if r['arch'] and [x['arch'] for x in r['rows']] != r['arch']:
            print('  WARNING seed', r['seed'], 'did not take the forced archetypes (is the page named test-*.html?)')
    by = {a: [] for a in AK}
    for r in res:
        for x in r['rows']:
            if not x['bot']:
                by[x['arch']].append(x)
    print(f'{"arch":5} {"n":>3} {"prest":>7} {"gdp":>7} {"growth":>7} {"win%":>5} {"top3%":>5} {"rank":>4} {"dest":>4} {"treas":>7} {"bankr":>5} {"stall%":>6} {"states":>6} {"sol":>5} {"popx":>5} {"tech":>5} {"jl%":>4} {"alt%":>4} {"ownLv":>6}')
    for a in AK:
        L = by[a]
        if not L:
            continue
        n = len(L)
        bank = sum(1 for x in L if x['ms'] and (x['ms'].get('runMax', 0) >= 52 or x['tr'] < -2000))
        stall = [x['ms']['stall'] / max(1, x['ms']['w70']) for x in L if x['ms'] and x['ms'].get('w70')]
        print(f'{a:5} {n:3d} {st.mean(x["pr"] for x in L):7.0f} {st.mean(x["gdp"] for x in L):7.0f} {st.median(x["gdp"]/max(1,x["g0"]) for x in L):7.1f} '
              f'{100*sum(x["rank"]==1 for x in L)/n:5.0f} {100*sum(x["rank"]<=3 for x in L)/n:5.0f} {st.mean(x["rank"] for x in L):4.1f} {st.mean(x["dest"] for x in L):4.1f} '
              f'{st.median(x["tr"] for x in L):7.0f} {bank:5d} {100*(st.mean(stall) if stall else 0):6.1f} {st.mean(x["st"]-x["s0"] for x in L):+6.1f} {st.mean(x["sol"] for x in L):5.1f} {st.median(x["pop"]/max(1,x["p0"]) for x in L):5.1f} {st.mean(x["tech"] for x in L):5.1f} '
              f'{100*st.mean(x["jl"] for x in L):4.0f} {100*sum(x["mix"]["alt"] for x in L)/max(1,sum(x["mix"]["lv"] for x in L)):4.0f} {st.median(x["mix"]["own"] for x in L):6.0f}')
    print('states lost (revolt, defection, claim, sold) by archetype:', {a: [sum(x['lost'][i] for x in by[a]) for i in range(4)] for a in AK})
    allx = [x for r in res for x in r['rows'] if not x['bot']]
    print('jobless in 1900: mean %.0f%%, over 40%%: %d of %d' % (100*st.mean(x['jl'] for x in allx), sum(1 for x in allx if x['jl'] > .4), len(allx)))
    sn = [r['snap'] for r in res if r.get('snap')]
    if sn:
        print('median output by year:', {y: st.median(v for s in sn for v in s[y]) for y in (1850, 1870, 1890)}, '1900:', st.median(x['gdp'] for x in allx))
    if MODE == 'rot1847':
        pn = {}
        for r in res:
            for x in r['rows']:
                pn.setdefault(x['id'], []).append(x['rank'])
        print('seed 1847, mean rank of each nation over the rotations:', {k: round(st.mean(v), 1) for k, v in sorted(pn.items())})
    print('AI output growth 1836-1900: median x%.1f, min x%.1f, max x%.1f; treasuries over 40,000: %d of %d; max treasury %d' % (
        st.median(x['gdp']/max(1, x['g0']) for x in allx), min(x['gdp']/max(1, x['g0']) for x in allx), max(x['gdp']/max(1, x['g0']) for x in allx),
        sum(1 for x in allx if x['tr'] > 40000), len(allx), max(x['tr'] for x in allx)))
    # Destiny: value one week in, how often each goal is met and the median year it is met
    dk = {}
    for r in res:
        for j, x in enumerate(r['rows']):
            if x['bot']:
                continue
            w1 = (r.get('w1') or [{}] * 9)[j]
            for k, v in w1.items():
                d = dk.setdefault(k, {'w1': [], 'yr': [], 'n': 0})
                d['w1'].append(v); d['n'] += 1
                if k in x['ay']:
                    d['yr'].append(x['ay'][k])
    if dk:
        print('Destiny: key  week-1 value (median, max)  met %  median year met')
        for k in sorted(dk):
            d = dk[k]
            print(f"  {k:8} {st.median(d['w1']):5.2f} {max(d['w1']):5.2f}  {100*len(d['yr'])/max(1,d['n']):4.0f}%  {st.median(d['yr']) if d['yr'] else '-'}")
    if MODE in ('bot', 'botai'):
        bots = [x for r in res for x in r['rows'] if x['bot']]
        print('bot median rank', st.median(x['rank'] for x in bots), ' ranks by archetype:', {a: [x['rank'] for x in bots if x['arch'] == a] for a in AK})

if __name__ == '__main__':
    main()

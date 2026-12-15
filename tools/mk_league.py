"""Build test-league.html, the balance-league build, from test-ff.html (run tools/mkff.sh first).

Differences from test-ff.html:
  ?seed=N      world seed (default 1847, the shipped map)
  ?arch=a,b,.. force archetypes by nation id (the game reads this only in test-*.html builds; see ARCH_FORCE)
  window.__fast=1 skips draw() and ui() inside tick(), and the toast log is not kept, so a 64-year game runs in seconds.
Never commit or publish test-league.html.
Usage: python tools/mk_league.py [SRC DST]   (from the worktree root; default test-ff.html -> test-league.html), then python tools/league.py ...
"""
import io, os, sys
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
SRC = sys.argv[1] if len(sys.argv) > 1 else 'test-ff.html'
DST = sys.argv[2] if len(sys.argv) > 2 else 'test-league.html'
s = io.open(os.path.join(root, SRC), encoding='utf-8').read()
def rep(a, b):
    global s
    if s.count(a) != 1:
        sys.exit('mk_league: expected one match for ' + a[:60])
    s = s.replace(a, b)
rep("let sd=1847;", "let sd=(()=>{try{return +new URLSearchParams(location.search).get('seed')||1847}catch(e){return 1847}})();")
rep("dirtyO=mode!=='political'&&mode!=='terrain';draw();ui()}", "dirtyO=mode!=='political'&&mode!=='terrain';if(!window.__fast){draw();ui()}}")
rep("function toast(m){(window.__tl=window.__tl||[]).push([date.getFullYear(),m]);", "function toast(m){if(!window.__fast)(window.__tl=window.__tl||[]).push([date.getFullYear(),m]);")
rep("if(week%4===0)saveGame(true);", "if(week%4===0&&!window.__fast)saveGame(true);")
io.open(os.path.join(root, DST), 'w', encoding='utf-8').write(s)
print(DST + ' written')

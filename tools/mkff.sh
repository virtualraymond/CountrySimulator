#!/bin/bash
# Build test-ff.html (debug build with window.__dbg hooks) from index.html in the repo/worktree root.
# Usage: bash tools/mkff.sh   (run from the worktree root). Never publish test-ff.html.
cd "$(dirname "$0")/.."
C:/Python313/python.exe tools/mk_bot.py index.html test-ff.html
sed -i "s/cv.addEventListener('wheel',/window.__B=B;window.__G=G;window.__px=()=>price;window.__sd=()=>[lastS,lastD];window.__ut=util;window.__cb=canBuild;window.__ep=estProfit;window.__co=costOf;window.__V=V;window.__dt=()=>date;cv.addEventListener('wheel',/" test-ff.html
sed -i "s/function toast(m){/function toast(m){(window.__tl=window.__tl||[]).push([date.getFullYear(),m]);/" test-ff.html
grep -c "window.__dbg" test-ff.html

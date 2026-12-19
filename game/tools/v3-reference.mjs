import { args,report } from './diagnostics/io.mjs';
import { search } from './diagnostics/references.mjs';
const o=args('v3-reference investment|migration|hiring|shortage|pricing|needs|KEY [--root path/to/game/common]');
const query=o.p.at(-1);
if(!query)throw Error('Supply a topic or definition');
const root=o.root??process.env.V3_COMMON??'C:/Program Files (x86)/Steam/steamapps/common/Victoria 3/game/common';
const {filesScanned,hits}=search(root,query);
report(o,{root,filesScanned,query,evidence:'Explicit text assignments only. Verify scope and conditions at source. Engine behaviour, overrides and active mods unknown.'},hits);
if(!hits.length)process.exitCode=1;

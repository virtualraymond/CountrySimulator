import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import { decodeValue } from "../../saves/codec.js";
import { cheapestPaths, pathOf, goodFreight, pathClass } from "../../core/trade/legs.js";

const cwd = import.meta.dirname;
const dir = resolve(process.argv[2]);
const read = name => readFileSync(resolve(dir, name));
execFileSync("dotnet", ["build","-c","Release","--nologo"], {cwd, stdio:"inherit"});
for (const {id} of JSON.parse(read("catalog.json"))) {
  const tables = JSON.parse(read(id + ".runtime.json"));
  for (const t of Object.values(tables)) t.index = new Map(t.rows.map((r,i) => [r.id,i]));
  const w = decodeValue(JSON.parse(gunzipSync(read(id + ".opening.gz"))).state);
  const n = w.dims.nStates;
  const goods = new Map();
  goodFreight(tables).cls.forEach((c,g) => goods.set(pathClass(c),g));
  const lines = [];
  for (const stage of ["start","stress"]) {
    lines.push(stage);
    if (stage === "stress") {
      for (const [key,step] of Object.entries({portFull:3, closed:7, canal:5, passBuilt:1}))
        w.legs?.[key]?.forEach((_,i,a) => a[i] = +(i%step === 0));
      w.nations.par.forEach((_,i,a) => a[i] = .41 + i/29);
      w.services.price.forEach((_,i,a) => a[i] = .37 + i%67/11);
    }
    for (const [cls,g] of goods) {
      const paths = cheapestPaths(w,tables,cls);
      for (let a = 0; a < n; a += Math.max(1,Math.floor(n/20))) {
        for (let b = 0; b < n; b++) {
          let p = pathOf(paths,n,a,b,tables);
          if (p && p.modes.filter(m => m<=3).length > 8) p = null;
          lines.push(JSON.stringify({g,a,b,cost:paths.cost[a*n+b],floor:paths.floor[a*n+b],p}));
        }
      }
    }
  }
  execFileSync("dotnet", ["bin/Release/net8.0/NativePathChecks.dll",dir,id],
    {cwd,input:lines.join("\n"),stdio:["pipe","inherit","inherit"]});
}

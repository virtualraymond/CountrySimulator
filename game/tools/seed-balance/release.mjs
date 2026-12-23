import {createHash} from 'node:crypto';
import {readFileSync,readdirSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {homedir} from 'node:os';
import assert from 'node:assert/strict';

export function seedHome(){
  if(process.env.LEDGER_EARTH_SEED_DIR)return resolve(process.env.LEDGER_EARTH_SEED_DIR);
  const repo=resolve(import.meta.dirname,'../../seeds/earth1836');
  if(existsSync(join(repo,'verified.json')))return repo;
  return resolve(process.env.LOCALAPPDATA||homedir(),'LedgerOfNations','Seeds','earth1836');
}

// The catalog hash covers the loaded data. Check executable simulation inputs separately.
export function simulationFingerprint(){
  const hash=createHash('sha256'),game=resolve(import.meta.dirname,'../..');
  const add=file=>hash.update(file).update('\0').update(readFileSync(join(game,file),'utf8').replaceAll('\r\n','\n')).update('\0');
  for(const folder of ['core','Unity/Assets/Simulation']){
    const files=readdirSync(join(game,folder),{recursive:true}).filter(f=>/\.(js|cs)$/.test(f)).map(f=>f.replaceAll('\\','/')).sort();
    for(const file of files)add(folder+'/'+file);
  }
  for(const file of ['Unity/Assets/Player/CampaignSession.cs','data/load.js','tools/seed-balance/score.mjs','tools/earth-opening/check/MarketProbe.cs','tools/earth-opening/check/observe.mjs'])add(file);
  return hash.digest('hex');
}
export function verifiedEarth(directory=seedHome()){
  const manifest=join(directory,'verified.json');
  const hint='Run tools/seed-balance/cli.mjs prepare, balance and verify. Set LEDGER_EARTH_SEED_DIR to the verified directory. The repo copy at game/seeds/earth1836 is used when present and must match the current simulation sources.';
  if(!existsSync(manifest))throw Error('Missing required historical Earth seed. '+hint);
  const v=JSON.parse(readFileSync(manifest,'utf8')),s=v.score;
  assert(v.map==='earth1836'&&v.format===1&&v.tableHash&&s?.pass&&s.checks>0&&s.failures===0&&s.blocked===0,
    'Invalid Earth verification. '+hint);
  assert(v.simulation===simulationFingerprint(),'Stale Earth simulation. '+hint);
  for(const [k,max] of Object.entries({essential:.01,industrial:.03,luxury:.10})){
    const rate=s.categories[k]?.rate;
    assert(Number.isFinite(rate)&&rate>=0&&rate<max,'Failed Earth category '+k);
  }
  assert((v.profile?.targets?.local??.05)<=.05,'Earth local threshold exceeds 5%');
  return {source:join(directory,'earth1836'),hash:v.tableHash};
}

// Stage an isolated player with all campaign maps and separate saves.
import {MAPS} from './campaigns.mjs';
import {cp,mkdir,mkdtemp,readFile,readdir,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';

const earthInput=process.argv.find(arg=>arg.startsWith('--earth-input='));
const root=resolve(import.meta.dirname,'..');
const scratch=join(tmpdir(),process.env.CODEX_THREAD_ID??'ledger');
await mkdir(scratch,{recursive:true});
const project=await mkdtemp(join(scratch,'Campaign-'));
const assets=join(project,'Assets');
await mkdir(assets);
for(const folder of ['ProjectSettings','Packages'])await cp(join(root,folder),join(project,folder),{recursive:true});
for(const file of await readdir(join(root,'Assets'))) {
  if(['StreamingAssets','StreamingAssets.meta','Ledger.unity','Ledger.unity.meta'].includes(file))continue;
  await cp(join(root,'Assets',file),join(assets,file),{recursive:true});
}
const screen=join(assets,'Player/CampaignScreen.cs');
await writeFile(screen,(await readFile(screen,'utf8')).replace('Application.persistentDataPath, "Campaigns"','Application.persistentDataPath, "CampaignPreview"'));
// Both players use CampaignScreen.AttachCampaign on scene load.
const target=join(assets,'StreamingAssets/Ledger');
execFileSync(process.execPath,[join(root,'Tools/content.mjs'),target,'--campaign-preview',...(earthInput?[earthInput]:[])],{stdio:'inherit',windowsHide:true});
const catalog=JSON.parse(await readFile(join(target,'catalog.json'),'utf8'));
if(catalog.length!==MAPS.length||catalog.some((m,i)=>m.id!==MAPS[i].id))
  throw Error('Unexpected preview content');
console.log(project);

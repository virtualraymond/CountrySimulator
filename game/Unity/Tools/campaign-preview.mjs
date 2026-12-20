// Stage a new campaign-only project without modifying the main editor's content.
// The standalone player uses its own save directory. The only shared image code
// is the Windows WebP decoder required for interface paintings.
import {cp,mkdir,mkdtemp,readFile,readdir,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';

const root=resolve(import.meta.dirname,'..');
const scratch=join(tmpdir(),process.env.CODEX_THREAD_ID??'ledger');
await mkdir(scratch,{recursive:true});
const project=await mkdtemp(join(scratch,'Campaign-'));
const assets=join(project,'Assets');
await mkdir(assets);
for(const folder of ['ProjectSettings','Packages'])await cp(join(root,folder),join(project,folder),{recursive:true});
for(const file of await readdir(join(root,'Assets'))) {
  if(['RealEarth','RealEarth.meta','StreamingAssets','StreamingAssets.meta','Ledger.unity','Ledger.unity.meta'].includes(file))continue;
  await cp(join(root,'Assets',file),join(assets,file),{recursive:true,filter:path=>!path.match(/CampaignAtlas\.cs(\.meta)?$/)});
}
await cp(join(root,'Assets/RealEarth/EarthImages.cs'),join(assets,'Interface/EarthImages.cs'));
const desk=join(assets,'Player/CampaignDesk.cs');
const code=await readFile(desk,'utf8');
const start=code.indexOf('if (setup.Map == "earth1836")');
const end=code.indexOf('foreach (string panel',start);
if(start<0||end<0||!code.slice(start,end).includes('Desktop atlas rendered'))throw Error('Layout check changed');
const isolated=(code.slice(0,start)+code.slice(end))
  .replace('if (setup.Map == "earth1836") Control(links, "World map", Atlas);','')
  .replaceAll('DrawAtlas();','');
await writeFile(desk,isolated);
for(const file of [desk,join(assets,'Interface/Welcome.cs'),join(assets,'Interface/CampaignFrame.cs')])
  await writeFile(file,(await readFile(file,'utf8')).replaceAll('CloseAtlas();',''));
const screen=join(assets,'Player/CampaignScreen.cs');
await writeFile(screen,(await readFile(screen,'utf8')).replace('Application.persistentDataPath, "Campaigns"','Application.persistentDataPath, "CampaignPreview"'));
// Do not serialize the partial controller as a scene script in the staged project.
// Unity can embed a transient MonoScript reference when reimporting its reduced source set.
const builder=join(assets,'Editor/DesktopBuild.cs');
const buildCode=await readFile(builder,'utf8');
if(!buildCode.includes('root.AddComponent<CampaignScreen>();'))throw Error('Campaign root changed');
await writeFile(builder,buildCode.replace('root.AddComponent<CampaignScreen>();',''));
await writeFile(join(assets,'Player/PreviewStartup.cs'),`
using UnityEngine;
using UnityEngine.UIElements;
namespace Ledger.Player
{
    static class PreviewStartup
    {
        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
        static void StartPreview()
        {
            var root = GameObject.Find("Campaign");
            if (!root || !root.GetComponent<UIDocument>()) throw new System.InvalidOperationException("Missing campaign document");
            root.AddComponent<CampaignScreen>();
        }
    }
}
`);
const target=join(assets,'StreamingAssets/Ledger');
execFileSync(process.execPath,[join(root,'Tools/content.mjs'),target,'--campaign-preview'],{stdio:'inherit',windowsHide:true});
const catalog=JSON.parse(await readFile(join(target,'catalog.json'),'utf8'));
if(catalog.length!==3||catalog.some(m=>!['aurelith','test5','mid12'].includes(m.id))||
   (await readdir(target)).some(name=>name.startsWith('earth')))throw Error('Unexpected preview content');
console.log(project);

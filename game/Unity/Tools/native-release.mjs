// Private Windows build. Node runs only on the build machine. The staged project
// never imports the reference worker, preview content or optional map overlays.
import {execFileSync} from 'node:child_process';
import {cp,copyFile,mkdir,mkdtemp,readFile,readdir,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename,join,relative,resolve,sep} from 'node:path';
import {MAPS} from './campaigns.mjs';

const root=resolve(import.meta.dirname,'..');
const forbidden=/^(?:Runtime|node_modules|node(?:\.exe|\.dll)?|package(?:-lock)?\.json|.*\.(?:[mc]?js|node|jsc|asar)|(?:lib)?(?:v8|javascriptcore|quickjs|chakra|node)\.dll)$/i;
const bridge=/\bnode\.exe\b|\bnodejs\b|\bsettlement\.mjs\b|\bProcessStartInfo\b/i;

async function checkFiles(dir,source=false) {
  for(const entry of await readdir(dir,{recursive:true,withFileTypes:true})) {
    const path=join(entry.parentPath,entry.name);
    if(entry.isSymbolicLink()||forbidden.test(entry.name))throw Error('Unexpected runtime dependency: '+path);
    if(source&&entry.name.endsWith('.cs')&&!relative(dir,path).split(sep).includes('Editor')) {
      if(bridge.test(await readFile(path,'utf8')))throw Error('Inspect runtime process dependency: '+path);
    }
    if(/^Assembly-CSharp.*\.dll$/i.test(entry.name)) {
      const bytes=await readFile(path);
      // Managed user strings are UTF-16. ProcessStartInfo is a metadata name.
      if(bridge.test(bytes.toString('latin1'))||bridge.test(bytes.toString('utf16le'))||
         bridge.test(bytes.subarray(1).toString('utf16le')))throw Error('Inspect compiled runtime dependency: '+path);
    }
  }
}

async function requireFile(path) {
  const info=await stat(path);
  if(!info.isFile()||!info.size)throw Error('Missing content: '+path);
}

// A built player ships the baked pack. A staged project still has the sources.
async function checkPaintings(dir,catalog,packed) {
  const folder=join(dir,'Paintings');
  const images=Object.values(catalog).flat();
  if(!images.length)throw Error('Missing paintings');
  if(!packed) {
    for(const [file] of images)await requireFile(join(folder,file));
    return images.length;
  }
  const index=JSON.parse(await readFile(join(folder,'paintings.json'),'utf8'));
  const {size}=await stat(join(folder,'paintings.pack'));
  if(index.version!==1||index.bytes!==size)throw Error('Painting index does not match its pack');
  for(const [key,[offset,length,width,height,mips,format]] of Object.entries(index.entries)) {
    let expected=0;
    for(let m=0,w=width,h=height;m<mips;m++,w=Math.max(1,w>>1),h=Math.max(1,h>>1))
      expected+=format===4?w*h*4:format===25?Math.ceil(w/4)*Math.ceil(h/4)*16:NaN;
    if(!(offset>=0&&length===expected&&offset+length<=size))throw Error('Bad painting entry: '+key);
  }
  for(const [file] of images)if(!index.entries[file])throw Error('Unpacked painting: '+file);
  return images.length;
}

async function checkContent(dir,packed=false) {
  const catalog=JSON.parse(await readFile(join(dir,'catalog.json'),'utf8'));
  if(JSON.stringify(catalog.map(m=>m.id))!==JSON.stringify(MAPS.map(m=>m.id)))
    throw Error('Unexpected campaign catalog');
  for(const {id} of catalog)
    for(const suffix of ['.json','.runtime.json','.opening.gz','.trees.json','.draws.json',
      '.native.json','.save-base.gz','.save-defaults.gz'])
      await requireFile(join(dir,id+suffix));
  for(const file of ['setup.json','events.json','aurelith.map','aurelith.atlas.json','earth1836/land.webp',
      'earth1836/wash.webp','earth1836/relief.png','earth1836/water.json','earth1836/indy.glb',
      'earth1836/indy-block.png','earth1836/indy-surfaces.png'])await requireFile(join(dir,file));
  if(!(await readdir(join(dir,'earth1836/heights'))).length)throw Error('Missing terrain');
  const images=await checkPaintings(dir,JSON.parse(await readFile(join(dir,'interface.json'),'utf8')),packed);
  console.log('Static content checked:',catalog.map(m=>m.id).join(', '),images,'paintings');
}

async function audit(output) {
  await requireFile(join(output,'Ledger.exe'));
  await requireFile(join(output,'UnityPlayer.dll'));
  await checkFiles(output);
  await requireFile(join(output,'PlayfairDisplay-OFL.txt'));
  await checkContent(join(output,'Ledger_Data/StreamingAssets/Ledger'),true);
  console.log('Windows package checked:',output);
}

async function stage(project,contentOnly) {
  const assets=join(project,'Assets');
  if(!contentOnly) {
    for(const folder of ['ProjectSettings','Packages','Assets'])
      await cp(join(root,folder),join(project,folder),{recursive:true,
        filter:path=>path!==join(root,'Assets/StreamingAssets')});
    await checkFiles(assets,true);
  }
  const target=join(assets,'StreamingAssets/Ledger');
  execFileSync(process.execPath,[join(root,'Tools/content.mjs'),target,'--native-only','--historical-earth'],{stdio:'inherit',windowsHide:true});
  await checkFiles(target);
  await checkContent(target);
}

async function build(mode) {
  const scratch=join(tmpdir(),process.env.CODEX_THREAD_ID??'ledger');
  await mkdir(scratch,{recursive:true});
  const project=await mkdtemp(join(scratch,'Native-'));
  console.log('Staging project:',project);
  const contentOnly=mode==='--content-check';
  try {
    await stage(project,contentOnly);
    if(contentOnly||mode==='--stage')return;
    const log=join(project,'build.log');
    console.log('Unity build log:',log);
    execFileSync(process.env.UNITY_EDITOR??'C:/6000.7.1f1/Editor/Unity.exe',[
      '-batchmode','-quit','-nographics','-projectPath',project,'-executeMethod','Ledger.Editor.DesktopBuild.Windows',
      '-logFile',log],{windowsHide:true,stdio:'inherit',env:{...process.env,LEDGER_PREVIEW_SLOT:'Native'}});
    const output=join(project,'Builds/Native');
    await copyFile(join(project,'Assets/RealEarth/PlayfairDisplay-OFL.txt'),join(output,'PlayfairDisplay-OFL.txt'));
    await audit(output);
    const releases=join(root,'Builds');
    await mkdir(releases,{recursive:true});
    const release=await mkdtemp(join(releases,basename(project)+'-'));
    // mkdtemp already reserved the destination. Copy each child exclusively.
    for(const name of await readdir(output)) await cp(join(output,name),join(release,name),{recursive:true,errorOnExist:true,force:false,
      filter:path=>!basename(path).endsWith('_BurstDebugInformation_DoNotShip')&&
        !basename(path).endsWith('_BackUpThisFolder_ButDontShipItWithYourGame')});
    // Override windowed preferences left by older desktop previews.
    execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',[
      "$ErrorActionPreference='Stop'",
      "$shell=New-Object -ComObject WScript.Shell",
      "$shortcut=$shell.CreateShortcut((Join-Path $env:LEDGER_RELEASE 'Play Fullscreen.lnk'))",
      "$shortcut.TargetPath=Join-Path $env:LEDGER_RELEASE 'Ledger.exe'",
      "$shortcut.WorkingDirectory=$env:LEDGER_RELEASE",
      "$shortcut.Arguments='-ledgerEarth -force-d3d11 -screen-fullscreen 1 -window-mode borderless'",
      "$shortcut.Save()"
    ].join(';')],{windowsHide:true,env:{...process.env,LEDGER_RELEASE:release}});
    await requireFile(join(release,'Play Fullscreen.lnk'));
    await audit(release);
    console.log(join(release,'Ledger.exe'));
  } finally {
    if(contentOnly)await rm(project,{recursive:true});
  }
}

const args=process.argv.slice(2);
if(args.length===2&&args[0]==='--audit')await audit(resolve(args[1]));
else if(!args.length||(args.length===1&&['--stage','--content-check'].includes(args[0])))await build(args[0]);
else throw Error('Usage: node Unity/Tools/native-release.mjs [--stage | --content-check | --audit PLAYER_FOLDER]');

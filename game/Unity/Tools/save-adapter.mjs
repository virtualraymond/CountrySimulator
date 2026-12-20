import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';

// Preserve the synchronous reader for tools. The player suspends at each
// upgrade that needs native code, then validates before publishing the load.
export async function saveAdapter(runtime) {
  const path=join(runtime,'saves/envelope.js'),source=await readFile(path,'utf8');
  const start=source.indexOf('export function openEnvelope('),stop=source.indexOf('\n}',start);
  if(start<0||stop<start)throw Error('Missing save reader');
  let body=source.slice(start,stop+2);
  function section(from,to,replacement) {
    const a=body.indexOf(from),b=body.indexOf(to,a+from.length);
    if(a<0||b<a)throw Error('Missing load boundary '+from);
    body=body.slice(0,a)+replacement+'\n  '+body.slice(b);
  }
  body=body.replace('function openEnvelope(','function* desktopOpenEnvelope(');
  section('const nat = world.nations;','const legacyGovernment=',`yield* earlyUpgrades(world,nProfNow);
  const P=world.politics;`);
  section('const filled = fillMissing(world, fresh);','if (filled.length)',`const filled = applyMigration(world,fresh,yield {operation:'columns',packet:migrationInputs(world,fresh)});`);
  section("if (filled.includes('fiscal.landPerWorker'))",'if (preP10)',`yield* lateUpgrades(world,fresh,tables,filled,cur.needSlots,needSlots(tables),notes);`);
  body=body.replace('if (preP10) upgradeP10(world, tables);','if (preP10) yield* staffMigration(world,tables);');
  if(!body.includes('yield* staffMigration'))throw Error('Staff migration boundary changed');
  section('else upgradeWl99(world);','const merged = upgradeShares',`else {
    const packet=wealthMigrationInputs(world);
    if(packet)applyWealthMigration(world,yield {operation:'wealth',packet});
  }`);
  section('repaceSites(world, tables);','checkShape(world, tables);',`const sites=siteMigrationInputs(world,tables);
  if(sites)applySiteMigration(world,yield {operation:'sites',packet:sites});`);
  section('checkShape(world, tables);','if (rebuildMembership)',`yield arrayShape(world);`);
  const imports=`
import {arrayShape} from '../views/array-shape.mjs';
import {staffMigration} from '../views/staff-migration.mjs';
import {wealthMigrationInputs,applyWealthMigration} from '../views/wealth-migration.mjs';
import {siteMigrationInputs,applySiteMigration} from '../views/site-migration.mjs';
import {migrationInputs,applyMigration} from '../views/save-migration.mjs';
import {earlyUpgrades,lateUpgrades} from '../views/legacy-save.mjs';
`;
  await writeFile(path,source+imports+body+'\n');
}

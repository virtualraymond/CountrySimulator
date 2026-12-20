// node Unity/Parity/native-all.mjs CONTENT [--campaign] [NativeWorldChecks ...]
// Generate CONTENT once with Unity/Tools/content.mjs --simulation-only --interface-check.
// Each check owns its Release output. Run all commands sequentially, including
// scripts that build their own runner or share one with another scenario.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { freemem, tmpdir } from 'node:os';
import { parseArgs } from 'node:util';

const {values, positionals} = parseArgs({allowPositionals:true, options:{
  list:{type:'boolean'}, campaign:{type:'boolean'}, 'min-free-gib':{type:'string'}
}});
const [directory, ...selected] = positionals;
const reserve = Number(values['min-free-gib'] ?? 0) * 1024 ** 3;
if (!Number.isFinite(reserve) || reserve < 0) throw Error('Invalid memory reserve');
if (!directory && !values.list) throw Error('Expected generated content directory or --list');
const content = resolve(directory ?? '.');
const unity = resolve(import.meta.dirname,'..');
const cwd = resolve(unity,'..');
const suites = new Map();

function suite(name, ...steps) {
  if (suites.has(name)) throw Error('Duplicate suite ' + name);
  const path = join(unity,name);
  const projects = readdirSync(path).filter(file => file.endsWith('.csproj'));
  if (projects.length !== 1) throw Error('Expected one project in ' + name);
  const commands = steps.map(([program, ...args]) => {
    if (program === 'build') return ['dotnet','build',path,'-c','Release','--nologo'];
    if (program === 'run') return ['dotnet','run','--project',path,'-c','Release'];
    const script = join(path,program);
    if (!existsSync(script)) throw Error('Missing ' + script);
    return [process.execPath,script,...args];
  });
  suites.set(name,commands);
}

const build = ['build'], run = ['run'];
const check = (...args) => ['check.mjs',...args];

// Direct console checks and self-building browser comparisons.
for (const name of ['NativeWorldChecks','NativeConstructionChecks']) suite(name,run);
for (const name of ['StreamChecks','DiplomacyWorldChecks','NativeClearingChecks',
  'ProgressTextChecks','NativeCurrencyChecks','NativeExplanationChecks','NativeLedgerChecks','NativeTreasuryChecks'])
  suite(name,check());
suite('NativeEventChecks',check(),['campaign.mjs',content]);
suite('NativeRouteChecks',check(),check('--maps-only','--earth'),['trade.mjs']);

// These scripts expect an already-built DLL. Running from game/ also supports
// the relative --project path used by FirmWorldChecks.
for (const name of ['FirmWorldChecks','WhyWalkChecks','DiplomacyViewChecks','NativeMoneyChecks','TradeNativeChecks'])
  suite(name,build,check());
suite('TransactionChecks',build,check(),['services.mjs'],['laws.mjs']);
suite('PublicFinanceChecks',build,check(),check('--warmup'));

// Content-backed comparisons. Let each harness select its supported map set.
for (const name of ['AllocationChecks','DividendChecks','NativeAiChecks','NativeHistoryChecks',
  'NativePeopleChecks','PriceViewChecks','TradeProgressChecks',
  'BudgetViewChecks','BuildingViewChecks','IndustryStaffChecks','LawDetailChecks',
  'PoliticalExplanationChecks','SocietyViewChecks','NativeGovernmentChecks','PoliticalAiChecks','NativeInvestmentChecks','StatusViewChecks',
  'NativePathChecks','NativeRelayChecks','NativeServiceChecks','NativeSwitchChecks',
  'NativeWageChecks','TraderNativeChecks','NativeWorksChecks']) suite(name,check(content));
suite('WhyTrailChecks',check(content),check(content,'aurelith','shock'));
suite('DirectoryChecks',check(content),check(content,'--earth','--no-build'));
suite('NativePoliticsChecks',build,check(content),['orders.mjs',content]);
suite('PlayerForecastChecks',build,check(content),['alerts.mjs',content]);
suite('SaveReaderChecks',build,check(content),['exports.mjs',content]);
suite('NativeOrderChecks',build,check(content),
  ...(values.campaign ? [['campaign.mjs',content,'6','aurelith','--reload','--network']] : []));
suite('NativeSessionChecks',check(content,'test5','--slots-only'),['panels.mjs',content],
  ...(values.campaign ? [check(content,'test5','--network')] : []));
suite('NativeMigrationChecks',check(content),check(content,'--overseas'));
suite('NativeLabourChecks',check(content),check(content,'aurelith','changed'));
for (const name of ['HouseholdChecks','MovementChecks','NativeBankChecks','NativeFreightChecks',
  'ResearchViewChecks','NativeCandidateChecks',
  'TransportViewChecks','IndustryViewChecks','ConstructionViewChecks','ContextViewChecks','IndustrySiteChecks','MoneyViewChecks',
  'PopulationViewChecks','ProgressViewsChecks',
  'PopulationNativeChecks','NativeProgressChecks','NativeResearchChecks']) suite(name,build,check(content));

const maps = ['test5','mid12','aurelith','earth','earth1836'];
suite('NativeChecks',['compare.test.mjs'],build,
  ...maps.map(map => check(content,map,'--roundtrip')),
  ...(values.campaign ? maps.map(map => check(content,map,'--weeks=4','--reload','--network')) : []));

for (const name of selected) if (!suites.has(name)) throw Error('Unknown native suite ' + name);
const entries = [...suites].filter(([name]) => !selected.length || selected.includes(name));
if (values.list) {
  for (const [name,commands] of entries) console.log(name,commands.length);
} else {
  if (!existsSync(join(content,'catalog.json'))) throw Error('Missing catalog.json in ' + content);
  const parent = join(tmpdir(),process.env.CODEX_THREAD_ID || 'ledger');
  mkdirSync(parent,{recursive:true});
  const scratch = mkdtempSync(join(parent,'native-suite-'));
  // A shared Roslyn server can hold analyzer DLLs open under TEMP after the last check.
  const env = {...process.env,TMPDIR:scratch,TMP:scratch,TEMP:scratch,UseSharedCompilation:"false",
    CODEX_THREAD_ID:process.env.CODEX_THREAD_ID || 'ledger'};
  mkdirSync(join(scratch,env.CODEX_THREAD_ID),{recursive:true});
  const failed = [];
  try {
    for (const [name,commands] of entries) {
      console.log('Starting',name);
      for (const [exe,...args] of commands) {
        if (freemem() < reserve) {
          console.log('Waiting for free memory before',name);
          while (freemem() < reserve) await wait(15000);
        }
        const result = spawnSync(exe,args,{cwd,env,stdio:'inherit',windowsHide:true});
        if (result.error) throw result.error;
        if (result.signal) throw Error(name + ' interrupted by ' + result.signal);
        if (result.status !== 0) {
          console.error('Failed',name,basename(args[0]),args.slice(1).join(' '),'exit',result.status);
          failed.push(name);
          break;
        }
      }
    }
  } finally {
    rmSync(scratch,{recursive:true,force:true});
  }
  console.log('Native comparison projects passed',entries.length-failed.length,'of',entries.length);
  if (failed.length) {
    console.error('Failed native projects',failed.join(' '));
    process.exitCode = 1;
  }
}

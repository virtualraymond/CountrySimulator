// Desktop parity suite. The weekly regression uses the browser test fixture in scratch storage.
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const scratch = await mkdtemp(join(tmpdir(), (process.env.CODEX_THREAD_ID || 'ledger') + '-unity-'));
const opts = {cwd:import.meta.dirname, stdio:'inherit', windowsHide:true};
try {
  for (const file of ['check.mjs','content.mjs','array-codec.mjs','save-migration.mjs','turmoil-migration.mjs','building-migration.mjs','household-migration.mjs','trade-migration.mjs','wealth-migration.mjs','site-migration.mjs','staff-migration.mjs','weekly-mood.mjs','weekly-buildings.mjs','../InterfaceChecks/openings.mjs','panels.mjs','weekly.mjs','campaign-week.mjs','month-close.mjs','treasury.mjs','projects.mjs','owners.mjs','candidates.mjs','quotes.mjs','leaders.mjs','law-effects.mjs','campaigns.mjs','../BlocMonthChecks/check.mjs',
    'political-orders.mjs','../BlocOrderChecks/check.mjs','../DiplomaticOrderChecks/check.mjs','../OwnershipOrderChecks/check.mjs',
    'treasury-orders.mjs','../BuildingOrderChecks/check.mjs','../ConstructionOrderChecks/check.mjs','../MovementOrderChecks/check.mjs',
    'currency-orders.mjs','../TaxOrderChecks/check.mjs','../ResearchOrderChecks/check.mjs','../TradeOrderChecks/check.mjs',
    '../BankOrderChecks/check.mjs','../WorksPolicyChecks/check.mjs','../InstitutionOrderChecks/check.mjs',
    '../HostCapacityChecks/check.mjs','../SiteCapacityChecks/check.mjs','../PlacementLimitChecks/check.mjs',
    'reopen-levels.mjs','../SwitchCandidateChecks/check.mjs','../SwitchFundingChecks/check.mjs',
    '../DefianceChecks/check.mjs','../MethodGateChecks/check.mjs','../GovernmentRefreshChecks/check.mjs',
    '../DiplomaticMonthChecks/check.mjs','../EmbassyChecks/check.mjs','../ImpositionChecks/check.mjs','../PoliticalEventChecks/check.mjs','../PoliticalMovementChecks/check.mjs','../RevolutionChecks/check.mjs',
    '../AutoBuildChecks/check.mjs','../QueuedBuildChecks/check.mjs','../WeeklyProgressChecks/check.mjs','../WeeklyProgressChecks/verdict.mjs',
    '../PublicServiceChecks/check.mjs','../CommissionChecks/check.mjs','../WeeklyPathChecks/check.mjs',
    '../BudgetDeskChecks/check.mjs','../YearDeskChecks/check.mjs','../WorksDeskChecks/check.mjs','../WorksOrderChecks/check.mjs','../CarrierChecks/check.mjs','../ConstructionNeedChecks/check.mjs',
    '../ExperienceChecks/check.mjs','../RankChecks/check.mjs','../BreadChecks/check.mjs','../DeskRecordChecks/check.mjs','../LeadershipChecks/check.mjs','../ResearchPointChecks/check.mjs','../LicenceChecks/check.mjs',
    '../ResearchCostChecks/check.mjs','../CloutChecks/check.mjs','../ApprovalChecks/check.mjs','../DemandChecks/check.mjs','../CentralDeskChecks/check.mjs','../PoliticalWindowChecks/check.mjs','../TradeDeskChecks/check.mjs',
    '../CrisisDeskChecks/check.mjs','../BlocDeskChecks/check.mjs','../CivicDeskChecks/check.mjs',
    'weekly-ledger.mjs','production.mjs','staffing.mjs','floors.mjs','capacity.mjs',
    '../DecisionChecks/check.mjs','../SignalChecks/check.mjs','../ExpectationChecks/check.mjs','../SeparationChecks/check.mjs',
    '../MatchingChecks/check.mjs','../PlotChecks/check.mjs','../GroupChecks/check.mjs','../PaymentChecks/check.mjs','../WageChecks/check.mjs',
    '../TariffChecks/check.mjs','../OverseasChecks/check.mjs','../TransitChecks/check.mjs',
    '../InventoryChecks/check.mjs','../FlowChecks/check.mjs','../RouteUnitChecks/check.mjs',
    '../RouteCostChecks/check.mjs','../CashChecks/check.mjs','../ImportChecks/check.mjs','../RelayChecks/check.mjs','../OfferGraphChecks/check.mjs','../OfferChecks/check.mjs','../RepriceChecks/check.mjs','../RouteDemandChecks/check.mjs','../BlockChecks/check.mjs','../OrderChecks/check.mjs','../TransportChecks/check.mjs','../ReviewOfferChecks/check.mjs',
    '../HouseholdPlanChecks/check.mjs','../HouseholdGroupChecks/check.mjs','../HouseholdPriceChecks/check.mjs','../BudgetChecks/check.mjs','../OutcomeChecks/check.mjs','../MixChecks/check.mjs','../WeeklyPopChecks/check.mjs','../RecordChecks/check.mjs','../ServantChecks/check.mjs',
    '../SpoilChecks/check.mjs','../DispatchChecks/check.mjs','../TraderChecks/check.mjs',
    'bank-runs.mjs','../BankMonthChecks/check.mjs','../LineChecks/check.mjs','../TaxChecks/check.mjs',
    'currency.mjs','../BullionChecks/check.mjs','../CentralBankChecks/check.mjs','../LoanServiceChecks/check.mjs','../BondChecks/check.mjs','../FirmChecks/check.mjs',
    '../ReturnChecks/check.mjs','../SiteChecks/check.mjs','../InnovationChecks/check.mjs',
    '../PopInputChecks/check.mjs','../CityChecks/check.mjs','../DiseaseChecks/check.mjs','population-totals.mjs','../VitalChecks/check.mjs','emigration.mjs','../ProfessionChecks/check.mjs','../MigrationPlanChecks/check.mjs','../MigrationLimitChecks/check.mjs','../ImmigrationChecks/check.mjs','../DistressChecks/check.mjs',
    '../ServiceChecks/check.mjs','../HarvestChecks/check.mjs','../InputChecks/check.mjs','../CommandChecks/check.mjs','../InstitutionChecks/check.mjs','../MarketChecks/check.mjs','../BookBatchChecks/check.mjs','../ServiceClearingChecks/check.mjs','../ProgressChecks/check.mjs'])
    execFileSync(process.execPath, [file, scratch], opts);
  execFileSync(process.execPath,['campaign-week.mjs',scratch,'2','aurelith','--reload','--orders','--timers'],opts);
  execFileSync(process.execPath,['campaign-week.mjs',scratch,'2','aurelith','--legacy','--reload'],opts);
  // Reload all six possible workday checkpoints using the network freight path.
  execFileSync(process.execPath,['campaign-week.mjs',scratch,'6','aurelith','--network','--reload','--ledger-fault'],opts);
  const input = execFileSync(process.execPath,['../ForecastChecks/check.mjs'],
    {cwd:import.meta.dirname,windowsHide:true,maxBuffer:64*1024*1024});
  execFileSync('dotnet',['run','--project','../ForecastChecks','-c','Release'],
    {...opts,input,stdio:['pipe','inherit','inherit']});
  for (const suite of ['ClockChecks','StorageChecks','EarthChecks'])
    execFileSync('dotnet', ['run','--project','Unity/' + suite,'-c','Release'],{...opts,cwd:resolve(import.meta.dirname,'../..')});
  execFileSync(process.execPath,['native-all.mjs',scratch,'--campaign'],opts);
} finally {
  await rm(scratch, {recursive:true,force:true});
}

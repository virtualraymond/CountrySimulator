// Player-facing rows keyed by law, shared by the law comparison, confirmation and research tips.
// Keep related conditions on their own effect. A neutral step can have no special effects.
import { FX, ORG_LAW } from '../../core/politics/consts.js';
import { AUTHORITY_ADD, AUTHORITY_MULT } from '../../core/politics/authority.js';

const pct = n => Math.round(n * 100) + '%';
const signed = n => n < 0 ? '−' + Math.abs(n) : '+' + n;
const construction = k => ['State construction', pct(FX.stateBuild[k]) + ' while private projects compete for capacity'];
const auction = ['Shortages', 'Highest bids get goods first'];
const bank = [['Reserves', '25% of deposits'], ['Capital', '8% of loans']];
const protection = [['Plantations', 'Worker exploitation ends immediately'], ['Union workers', '+' + ORG_LAW.LEAGUES_HOURS + ' organisation']];
const unions = k => ['Worker organisation', signed(ORG_LAW.COMBINATION[k]) + ' for Laborers, Machinists and Engineers'];
const relief = k => [['Jobless relief', (k === 3 ? '50%' : '40%') + ' of local wages, paid by the treasury'],
  ['Job loss', pct(1 - FX.reliefJobless[k]) + ' fewer new radicals']];
const schools = share => [['Schooling', 'Up to ' + share + '% of children, limited by school places'], ['Funding', 'The education budget pays school running costs']];
const press = k => [
  ...(AUTHORITY_ADD.press[k] ? [['Authority', '+' + AUTHORITY_ADD.press[k]]] : []),
  ['Technology spread', ['−15%', '−10%', 'Normal rate', '+25%'][k]],
  ['Unrest growth', '×' + FX.pressUnrest[k]],
  ['Organisation', signed(ORG_LAW.PRESS[k]) + ' for every profession'],
  ['Confidence', 'Changes ' + pct(Math.abs(FX.confSpeed[k] - 1)) + (k === 3 ? ' faster' : ' slower')],
  ...(k < 2 ? [['Censors', 'Cost 0.02% of output each week']] : []),
];
const franchise = (k, text) => [...(AUTHORITY_ADD.franchise[k] ? [['Authority', '+' + AUTHORITY_ADD.franchise[k]]] : []), ['Political clout', text]];
const rows = {
  'economic_system.traditional_order': [construction(0), ['Shortages', 'State stores first, then elites, then other buyers'], ['Private investment', 'Required return rises by 2 percentage points']],
  'economic_system.market_economy': [construction(1), auction, ['Privatisation', 'Private investors buy state buildings before building new ones']],
  'economic_system.mixed_economy': [construction(2), auction, ['Ownership', 'State and private owners can both invest without forced sales']],
  'economic_system.planned_economy': [construction(3), ['Shortages', 'The state sets the order of priority'], ['Private investment', 'Stops'], ['Ownership', 'The state buys private buildings at book value over 10 years'], ['Authority', '+' + pct(AUTHORITY_MULT.economic_system[3])]],
  'tariff.free_trade_0': [['Tariffs', 'None allowed'], ['Subventions', 'Up to 50% on imports and exports']],
  'tariff.moderate_10': [['Tariff limits', '50% on imports, 20% on exports'], ['Subvention limits', '20% on imports, 50% on exports']],
  'tariff.protectionist_25': [['Tariff limits', '50% on imports and exports'], ['Subvention limits', '50% on imports and exports']],
  'monetary_standard.silver': [['Currency', 'Silver backs banknotes'], ['Exchange rate', 'Fixed against silver currencies, floats against gold'], ['Jade Coast', 'Trade settles in silver']],
  'monetary_standard.bimetallic': [['Currency', '15.5 units of silver equal 1 of gold'], ['Circulation', 'The cheaper metal drives the dearer one out']],
  'monetary_standard.gold_standard': [['Banknotes', 'Limited to about 3× gold reserves'], ['Exchange rate', 'Fixed against gold currencies'], ['Bond premium', '−0.5 percentage points']],
  'monetary_standard.paper_money': [['Banknotes', 'No metal reserve limit'], ['Exchange rate', 'Floats'], ['Bond premium', '+1.5 percentage points'], ['Panic risk', 'The currency can lose 20–40% of its value in months']],
  'banking.no_banking': [['Savings', 'Remain idle'], ['Building loans', 'None. Owners pay the full cost'], ['Bank failures', 'None']],
  'banking.free_banking': [['Reserves', '15% of deposits'], ['Capital', '5% of loans'], ['Credit', 'Cheaper borrowing with greater risk of bank runs']],
  'banking.chartered_banks': [...bank, ['Bank failures', 'Allows bailouts']],
  'banking.central_bank': [...bank, ['Bank rate', 'Set between 2% and 10%'], ['Emergency lending', 'Requires Last-resort lending'], ['Lending limit', 'Bank inspection lets you adjust the capital ratio from 6% to 14%']],
  'working_hours.long_hours': [['Plantations', 'Worker exploitation raises output and worker deaths']],
  'working_hours.factory_acts': protection,
  'working_hours.wage_boards': [...protection, ['Wage floor', '1.2× the Basic basket, higher with wage subsidies or pensions. Excludes Servants and Cottagers'], ['Turmoil', '−10%']],
  'combination.unions_banned': [unions(0), ['Strikes', 'Become riots, adding 10 turmoil in the state'], ['Breaking a strike', '−1 Trade Union approval']],
  'combination.unions_tolerated': [unions(1), ['Strike settlement', 'Raise wages 10% or wait 4–12 weeks'], ['Breaking a strike', '−3 Trade Union approval for 2 years and +15 turmoil']],
  'combination.unions_recognised': [unions(2), ['Wage protection', 'Machinist and Engineer wages cannot fall where they make up at least 15% of workers'], ['Turmoil', '−30%'], ['Strike chance', '−50%'], ['Strike settlement', '+5% wages through bargaining']],
  'poor_relief.none': [['Jobless relief', 'No state payments'], ['Job loss', 'Full rate of new radicals']],
  'poor_relief.parish_relief': relief(1),
  'poor_relief.wage_subsidies': [...relief(2), ['Wage floor', '1.2× the Basic basket, 1.4× with Workers’ Protections']],
  'poor_relief.old_age_pension': [...relief(3), ['Wage floor', '1.3× the Basic basket, 1.5× with Workers’ Protections']],
  'land_reform.serfdom': [['Dues', 'Aristocrats receive 25% of plot output'], ['Subsistence income', '−25%'], ['Leaving the land', 'At most 0.2% of peasant workers each week'], ['Emancipation', 'Redemption dues of 12.5% for 20 years after repeal, total dues capped at 25%']],
  'land_reform.tenant_farmers': [['Rent', 'Aristocrats receive 15% of plot output'], ['Leaving the land', 'No weekly quota']],
  'land_reform.commercialized_agriculture': [['Plot dues', 'None except outstanding redemption dues'], ['Leaving the land', 'No weekly quota']],
  'land_reform.homesteading': [['Plot dues', 'None except outstanding redemption dues'], ['Leaving the land', 'No weekly quota'], ['Farmer support', 'Shifts toward Landowners and the Petite Bourgeoisie']],
  'immigration.closed': [['Arrivals', '10% of the normal rate']],
  'immigration.passports_and_quotas': [['Arrivals', '60% of the normal rate']],
  'immigration.open_door': [['Arrivals', 'Normal rate']],
  'education.no_public_schools': [['Schooling', 'Up to 5% of children, limited by school places']],
  'education.parish_schools': [...schools(20), ['Political support', 'Increases attraction to the Devout']],
  'education.board_schools': schools(50),
  'education.compulsory_schooling': schools(85),
  'press.outlawed_dissent': press(0),
  'press.press_bureau': press(1),
  'press.right_of_assembly': [['Authority', '+' + AUTHORITY_ADD.press[2]], ['Technology spread', 'Normal rate'], ['Unrest and organisation', 'Normal levels']],
  'press.free_press': press(3),
  'public_spending.frugal_treasury': [['Budget limit', '100% of need per spending line']],
  'public_spending.public_works': [['Budget limit', '125% of need per spending line']],
  'public_spending.grand_projects': [['Budget limit', '150% of need per spending line']],
  'factory_smoke.unchecked': [['Factory output', '+3%']],
  'factory_smoke.nuisance_laws': [],
  'factory_smoke.smoke_abatement': [['Factory output', '−4%']],
  'franchise.crown_council': franchise(0, 'Aristocrats have full weight. Laborers have 5% and Servants have none'),
  'franchise.property_franchise': franchise(1, 'Owners have full weight. Laborers have 20% and Servants have none'),
  'franchise.broad_franchise': franchise(2, 'All professions have full headcount weight except Servants at 70%'),
  'patents.none': [['Technology spread', 'Spread discounts increase by 50%'], ['Inventions', 'No patent earnings']],
  'patents.registry': [],
  'patents.strong_patents': [['Innovation', '+10%'], ['Patent term', '15 years for the first inventor'], ['Technology spread', 'Other nations receive half the spread discount without a licence']],
  'housing.no_housing_rules': [['City mortality', 'Up to +20% from slums']],
  'housing.building_codes': [['City mortality', 'Up to +10% from slums']],
  'housing.rent_controls': [['Rent ceiling', '1.2× the state’s five-year average rent']],
};

export const lawEffects = law => rows[law?.id] ?? (law?.effects ? [['Effect', law.effects]] : []);
export const effectCount = list => list.length ? list.length + (list.length === 1 ? ' effect' : ' effects') : 'No special effects';

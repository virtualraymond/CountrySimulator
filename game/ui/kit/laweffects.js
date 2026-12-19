// Player-facing rows keyed by law, shared by the law comparison, confirmation and research tips.
// Keep related conditions on their own effect. A neutral step can have no special effects.
// A third element 'soon' marks a Victoria 3 effect of the law that the game does not simulate yet (laws-interest-groups.md).
import { FX, LEVERAGE_LAW } from '../../core/politics/consts.js';
import { PRESS_FACTOR } from '../../core/politics/movements.js';
import { CONTRIBUTION, PROP_TRAD, poolEfficiency, govSplit } from '../../core/finance/dividends.js';
import { AUTHORITY_ADD, AUTHORITY_MULT } from '../../core/politics/authority.js';

const pct = n => Math.round(n * 100) + '%';
const signed = n => n < 0 ? '−' + Math.abs(n) : '+' + n;
const construction = k => ['State construction', pct(FX.stateBuild[k]) + ' while private projects compete for capacity'];
const auction = ['Shortages', 'Highest bids get goods first'];
// Economic System, by law step (V3 common/laws/01_economic_system.txt; numbers from the model's own constants).
const soon = (label, value) => [label, value, 'soon'];
// Leverage resistance (V3 country_leverage_resistance_mult), for the steps that have one.
const leverage = (g, k) => LEVERAGE_LAW[g][k] ? [['Resistance to foreign leverage', (LEVERAGE_LAW[g][k] > 0 ? '+' : '−') + pct(Math.abs(LEVERAGE_LAW[g][k]))]] : [];
const pool = k => {
  const eff = [poolEfficiency(false, k), poolEfficiency(true, k)];
  if (!eff[0] && !eff[1]) return [];
  const part = (name, base, e) => e ? `${name} ${e > 0 ? '+' : '−'}${pct(Math.abs(e))} (${pct(base * (1 + e))} of dividends reach the pool${e < 0 ? ', as much again is lost' : ', the extra is new money'})` : '';
  return [['Investment pool', [part('Proprietors', CONTRIBUTION.PROPRIETORS, eff[0]), part('Gentry', CONTRIBUTION.GENTRY, eff[1])].filter(Boolean).join('; ')]];
};
const govDiv = k => {
  const s = govSplit(k), bits = [s.pool && pct(s.pool) + ' to the investment pool', s.treasury && pct(s.treasury) + ' to the treasury', s.lost && pct(s.lost) + ' lost'].filter(Boolean);
  return ['State-owned dividends', bits.join(', ')];
};
const trad = PROP_TRAD ? Object.keys(PROP_TRAD).join(', ') : '';
const bank = [['Reserves', '25% of deposits'], ['Capital', '8% of loans']];
// Labor Rights (V3 02_labor_rights.txt): the two upper steps bring the Workplace Safety institution.
const protection = [['Plantations', 'Worker exploitation ends immediately'],
  soon('Workplace Safety institution', 'Working conditions −20% per level')];
// Welfare (V3 02_welfare.txt): the three upper steps bring the Social Security institution (+2% food security a level).
const relief = k => [['Social Security institution', 'Invest 1 to 5 levels (Democracy, Egalitarianism, Social insurance and Feminism raise the cap); each level costs Bureaucracy'],
  ['Welfare payments', 'Tops every wage earner and jobless worker up to ' + (k === 3 ? '30%' : '20%') + ' of local wages per Social Security level, paid by the treasury'],
  ['Job loss', 'Fewer new radicals: half the relief share'], ['Food security', (k === 3 ? '+3%' : '+2%') + ' per Social Security level']];
// Education System (V3 01_education_system.txt): the Schools institution also gives Academics +5 political strength a level.
const schools = share => [['Schools institution', share + '% education access per level (1 to 5)'], ['Funding', 'Each level costs Bureaucracy, not money'],
  ['Academics', '+5 political strength per level']];
const health = cost => [['Health System institution', 'Invest 1 to 5 levels (Teaching hospitals, Public health boards, Trained nursing, Filtered water and Microbe science raise the cap)'],
  ['Funding', 'Each level costs Bureaucracy' + (cost ? `, ${cost}` : '') + ', not money']];
// Bureaucracy (V3 00_bureaucracy.txt) and Church and State (00_church_and_state.txt): who the Government offices and Universities employ
// (forbiddenBy on their method steps), the political strength adds (core/politics/consts.js GOV_LAW) and the Authority add.
const staffOf = (offices, uni) => [['Government offices staff', offices], ['Universities staff', uni]];
const bureau = (who, pol) => [['Government offices staff', who], ['Political strength', pol]];
const faith = (offices, uni, devout, authority) => [...staffOf(offices, uni), ...(devout ? [['Political strength', devout]] : []), ...(authority ? [['Authority', authority]] : [])];
const publicSchools = [...schools(12.5), ['Literacy', 'Grows +0.12 percentage points a year at any level'],
  soon('Assimilation', '+12.5% per level'), soon('Education fervour', '+5 per level')];
// Free Speech (V3 02_free_speech.txt), by step.
const PRESS_V3 = { separatism: ['+50%', '+25%', '−10%', '−25%'], war: [['−20%', '−40%', '−25%'], ['−15%', '−25%', '−15%'], ['+15%', '+15%', '+10%'], ['+30%', '+30%', '+20%']],
  academics: [-5, 0, 5, 10] };
const press = k => [
  ...(AUTHORITY_ADD.press[k] ? [['Authority', '+' + AUTHORITY_ADD.press[k]]] : []),
  ['Technology spread', ['−15%', '−10%', 'Normal rate', '+25%'][k]],
  ...(k === 2 ? [] : [
    ['Confidence', 'Changes ' + pct(Math.abs(FX.confSpeed[k] - 1)) + (k === 3 ? ' faster' : ' slower')]]),
  ...(k < 2 ? [['Censors', 'Cost 0.02% of output each week']] : []),
  // movements.js: the bolster or suppress pull is the base value x (0.5 + this law's attraction factor)
  PRESS_FACTOR[k] ? ['Movements', 'Bolstering and suppressing pull ' + pct(PRESS_FACTOR[k] / 0.5) + ' harder']
    : ['Movements', 'No authority to bolster or suppress'],
  ...leverage('press', k),
  soon('Resistance to separatist support', PRESS_V3.separatism[k]),
  soon('War support', `From won battles ${PRESS_V3.war[k][0]}, from lost battles ${PRESS_V3.war[k][1]}, from casualties ${PRESS_V3.war[k][2]}`),
  ...(PRESS_V3.academics[k] ? [['Academics', signed(PRESS_V3.academics[k]) + ' political strength']] : []),
];
// Distribution of Power (V3 00_distribution_of_power.txt): legitimacy from the government's share of clout and of votes (elections.js).
const LEGIT = { clout: [120, 75, 25], votes: [0, 65, 110] };
const franchise = (k, text) => [...(AUTHORITY_ADD.franchise[k] ? [['Authority', '+' + AUTHORITY_ADD.franchise[k]]] : []), ['Political clout', text],
  ...[[['Aristocrats', '+50% political strength']], [['Votes', 'Each adult at wealth 20 or more votes']], [['Votes', 'Every adult votes']]][k],
  ['Legitimacy', LEGIT.clout[k] + ' × the government’s share of clout' + (LEGIT.votes[k] ? ' + ' + LEGIT.votes[k] + ' × its share of votes' : '')],
  ...(k ? [['Coalitions', 'One more party or independent can govern before the 20 legitimacy penalty per extra group']] : []),
  ...[[['Head of state', '+30 legitimacy when the ruler’s group is in government'], ['Ideological incoherence', '+50% legitimacy penalty'], ['Officers', '+50% political strength']],
    [['Ideological incoherence', '+20% legitimacy penalty'], ['Electoral confidence', '20% less impact on legitimacy and political strength']], []][k]];
const rows = {
  'economic_system.traditional_order': [construction(0), ['Shortages', 'State stores first, then elites, then other buyers'], ...pool(0), govDiv(0),
    ['Landed ownership', 'Proprietors claim half as much of new ' + trad + ' levels; Gentry own more of them'],
    ['Private investment', 'Required return rises by 2 percentage points'],
    soon('Tax capacity', '−25%'), soon('Bureaucracy cost', '−25% per head of population'), ['Nationalisation', 'Costs twice as much (a level: its full build cost), always with compensation; 10% of it goes back to the owners\' investment pool'],
    soon('Self-investment', '+25% chance a building funds its own expansion'), soon('Market access', '−15% price impact'), ...leverage('economic_system', 0)],
  'economic_system.market_economy': [construction(1), auction, ['Privatisation', 'Private investors buy state buildings before building new ones'], ...pool(1), govDiv(1),
    ['Government loan interest', '−' + pct(1 - FX.loanRate[1]) + ' on new bonds'],
    ['Nationalisation', 'Not allowed'], soon('Monopolies', 'Forbidden'), soon('Company charters', '+2 free')],
  'economic_system.mixed_economy': [construction(2), auction, ['Ownership', 'State and private owners can both invest without forced sales'], govDiv(2),
    ['Nationalisation', 'Only with compensation (a level: half its build cost); 50% of it goes back to the owners\' investment pool'], soon('Company charters', '+1 free')],
  'economic_system.planned_economy': [construction(3), ['Shortages', 'The state sets the order of priority'], ['Private investment', 'Stops: no investment pool'], ['Ownership', 'The AI nationalises up to 5 levels a building a month, without compensation while radicals stay under 10%'], ['Authority', '+' + pct(AUTHORITY_MULT.economic_system[3])], govDiv(3),
    ['Bureaucrats', '+25% political strength'], ['Nationalisation', '−50% cost, −75% radicals from it; allowed without compensation'], soon('Company dividends', '75% of company dividends go to the state'),
    soon('Company charters', '+1 free'), ...leverage('economic_system', 3), soon('Foreign relations', 'Nations with overlapping interests grow hostile (+50)')],
  // Trade Policy (V3 common/laws/01_trade_policy.txt)
  'tariff.free_trade_0': [['Tariffs', 'None allowed'], ['Subventions', 'Up to 50% on imports and exports'], ...leverage('tariff', 0), soon('Trade advantage', '+25%')],
  'tariff.moderate_10': [['Tariff limits', '50% on imports, 20% on exports'], ['Subvention limits', '20% on imports, 50% on exports'],
    soon('Import advantage', '−25%'), soon('Export advantage', '+25%')],
  'tariff.protectionist_25': [['Tariff limits', '50% on imports and exports'], ['Subvention limits', '50% on imports and exports'], ...leverage('tariff', 2)],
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
  'working_hours.wage_boards': [...protection, ['Wage floor', '1.2× the Basic basket, higher with wage subsidies or pensions. Excludes Servants and Cottagers']],
  'combination.unions_banned': [['Movement radicals', '+25%'], ['Strikes', 'Become riots, adding 10 turmoil in the state'], ['Breaking a strike', '−1 Trade Union approval']],
  'combination.unions_tolerated': [['Movement radicals', '+10%'], ['Strike settlement', 'Raise wages 10% or wait 4–12 weeks'], ['Breaking a strike', '−3 Trade Union approval for 2 years and +15 turmoil']],
  'combination.unions_recognised': [['Wage protection', 'Machinist and Engineer wages cannot fall where they make up at least 15% of workers'], ['Movement radicals', '−10%'], ['Strike chance', '−50%'], ['Strike settlement', '+5% wages through bargaining']],
  'poor_relief.none': [['Welfare payments', 'No state payments'], ['Job loss', 'Full rate of new radicals']],
  'poor_relief.parish_relief': [...relief(1), soon('Political strength from welfare', '−15% per Social Security level')],
  'poor_relief.wage_subsidies': [...relief(2), ['Wage floor', 'Basic basket +10% per Social Security level, more with Workers’ Protections']],
  'poor_relief.old_age_pension': [...relief(3), ['Wage floor', 'Basic basket +15% per Social Security level, more with Workers’ Protections'],
    soon('Dependants', 'Income +20% of the wage per level'), soon('Working adults', '−1% of the population per level'), soon('Dependants’ political participation', '+2% per level')],
  // Land Reform (V3 01_land_reform.txt; Homesteading is law_peasant_proprietorship)
  'land_reform.serfdom': [['Dues', 'Aristocrats receive 25% of plot output'], ['Subsistence income', '−25%'], ['Leaving the land', 'At most 0.2% of peasant workers each week'], ['Emancipation', 'Redemption dues of 12.5% for 20 years after repeal, total dues capped at 25%'],
    ['Landowners', '+25% political strength'], ['Peasant migration', 'Peasants cannot move to other states or emigrate'],
    soon('Subsistence land', 'Subsistence farms keep at least 75% of arable land'), soon('Subsistence jobs', 'Subsistence farms keep at least 50% of their jobs filled')],
  'land_reform.tenant_farmers': [['Rent', 'Aristocrats receive 15% of plot output'], ['Leaving the land', 'No weekly quota'],
    ['Landowners', '+25% political strength'], ['Peasant migration', 'Peasants can emigrate but cannot move between states at home'], soon('Subsistence land', 'Subsistence farms keep at least 25% of arable land')],
  'land_reform.commercialized_agriculture': [['Plot dues', 'None except outstanding redemption dues'], ['Leaving the land', 'No weekly quota'],
    soon('Farm buyouts', 'Financial districts +75% likely to buy farms')],
  'land_reform.homesteading': [['Plot dues', 'None except outstanding redemption dues'], ['Leaving the land', 'No weekly quota'], ['Farmer support', 'Shifts toward Landowners and the Petite Bourgeoisie'],
    ['Farmers', '+0.25 political strength'], soon('Collectivisation', '+25% of farms and ranches may be collectivised'),
    soon('Farm buyouts', 'Financial districts +25% likely to buy farms'), soon('Subsistence land', 'Subsistence farms keep at least 35% of arable land')],
  // Migration (V3 02_migration.txt)
  'immigration.closed': [['Arrivals', '10% of the normal rate'], ...leverage('immigration', 0), soon('Agitators', 'Cannot be invited from abroad')],
  'immigration.passports_and_quotas': [['Arrivals', '60% of the normal rate']],
  'immigration.open_door': [['Arrivals', 'Normal rate'], ...leverage('immigration', 2)],
  'education.no_public_schools': [['Schools institution', 'None: no schooling']],
  'education.parish_schools': [...schools(10), ['Political support', 'Increases attraction to the Devout'],
    ['Schools cost', '−20% institution cost'], soon('Conversion', '+20% per level'), ['Clergy', '+5 political strength per level']],
  'education.private_schools': [['Schools institution', '0.5% education access per level (1 to 5) for each wealth level of a pop: the well-off are schooled first'],
    ['Funding', 'Each level costs Bureaucracy, not money'], ['Schools cost', '−40% institution cost'], ['Academics', '+5 political strength per level'],
    ['Reform Clubs', '+10% political strength per level']],
  'education.board_schools': publicSchools,
  'education.compulsory_schooling': publicSchools,
  'press.outlawed_dissent': press(0),
  'press.press_bureau': press(1),
  'press.right_of_assembly': press(2),
  'press.free_press': press(3),
  'public_spending.frugal_treasury': [['Budget limit', '100% of need per spending line']],
  'public_spending.public_works': [['Budget limit', '125% of need per spending line']],
  'public_spending.grand_projects': [['Budget limit', '150% of need per spending line']],
  'factory_smoke.unchecked': [['Factory output', '+3%']],
  'factory_smoke.nuisance_laws': [],
  'factory_smoke.smoke_abatement': [['Factory output', '−4%']],
  'franchise.crown_council': franchise(0, 'Wealth determines strength. No parties or elections'),
  'franchise.property_franchise': franchise(1, 'Eligible voters contribute 50 voting power each'),
  'franchise.broad_franchise': franchise(2, 'Every wealth level receives 50 voting power'),
  'patents.none': [['Technology spread', 'Spread discounts increase by 50%'], ['Inventions', 'No patent earnings']],
  'patents.registry': [],
  'patents.strong_patents': [['Innovation', '+10%'], ['Patent term', '15 years for the first inventor'], ['Technology spread', 'Other nations receive half the spread discount without a licence']],
  'housing.no_housing_rules': [['City mortality', 'Up to +20% from slums']],
  'housing.building_codes': [['City mortality', 'Up to +10% from slums']],
  'housing.rent_controls': [['Rent ceiling', '1.2× the state’s five-year average rent']],
  'bureaucracy.hereditary_bureaucrats': [...bureau('250 Aristocrats and 250 Bureaucrats', 'Aristocrats +15, Bureaucrats +5'), soon('Bureaucracy cost of population', '−25%')],
  'bureaucracy.military_bureaucrats': [...bureau('250 Officers and 250 Bureaucrats', 'Aristocrats +10, Bureaucrats +5, Officers +5'), ['Bureaucrats', '+100 Armed Forces attraction'], soon('Bureaucracy cost of population', '−25%')],
  'bureaucracy.appointed_bureaucrats': [...bureau('500 Bureaucrats', 'Aristocrats +10, Bureaucrats +10'), soon('Tax capacity', '+25%')],
  'bureaucracy.elected_bureaucrats': [...bureau('500 Bureaucrats', 'Aristocrats +5, Bureaucrats +10'), ['Bureaucrats', '+50 Petite Bourgeoisie attraction'], ['Institution investment cost', '−15%']],
  'church_and_state.state_religion': [...faith('Religious administration only: 250 Clergymen a level', 'Religious academia only: 250 Clergymen a level', 'Devout +30%', '+200'),
    ['Devout attraction', '+50%'], soon('Wages', 'State religion +10%, other religions −10%'), soon('Acceptance', 'State religion +25, shared faith group −10, no shared trait −25'), soon('Conversion', 'Every form allowed')],
  'church_and_state.freedom_of_conscience': [...faith('Religious or secular administration', 'Religious or secular academia', 'Devout +15%', '+100'), ['Devout attraction', '+25%'],
    soon('Wages', 'State religion +5%, other religions −5%'), soon('Acceptance', 'State religion +20, shared trait +15, shared faith group +5'), soon('Conversion', 'Second-rate citizen and full acceptance cultures protected')],
  'church_and_state.total_separation': [...faith('Secular administration only', 'Secular academia only', null, null),
    soon('Acceptance', '+15 for every religion'), soon('Conversion', 'Forbidden')],
  'church_and_state.state_atheism': [...faith('Secular administration only', 'Secular academia only', 'Devout −50%', '+200'), ['Devout attraction', '-90%'],
    soon('Acceptance', 'State religion +15, shared faith group −5, no shared trait −10'), soon('Conversion', '+25% towards no religion')],
  'policing.no_police': [['Police institution','Disabled']],
  'policing.local_police': [['Turmoil penalties','−15% per level'],['Landowner strength','+5% per level']],
  'policing.dedicated_police': [['Police cap','+2 levels'],['Turmoil penalties','−10% per level'],['Movement radicals','−5% per level']],
  'policing.militarized_police': [['Police cap','+2 levels'],['Turmoil penalties','−10% per level'],['Movement radicals','−5% per level'],['Armed Forces strength','+10% per level'],['Mortality','+0.4% per turmoil point per level']],
  'internal_security.no_home_affairs': [['Home Affairs institution','Disabled']],
  'internal_security.national_guard': [['Revolution progress','−10% per level'],['Movement activism','−3 points per level'],['Flood and drought damage','−5% per level'],['Petty Bourgeoisie strength','+5% per level'],['Officer strength','−25%']],
  'internal_security.secret_police': [['Revolution progress','−10% per level'],['Movement activism','−5 points per level'],['Officer strength','+25%']],
  'internal_security.guaranteed_liberties': [['Requires','Right of Assembly or Protected Speech'],['Revolution progress','−10% per level'],['Movement radicals','−5% per level'],['Movement loyalists','+5% per level']],
  'health_system.none': [['Health System institution', 'None: no public health care']],
  'health_system.charitable': [...health('−20%'), ['Mortality', '−3% per level'], ['Food security', '+2% per level'], ['Political strength', 'Devout +10% per level'], soon('Pollution harm to health', '−10% per level')],
  'health_system.private_insurance': [...health('−40%'), ['Mortality', '−0.2% per level for each point of standard of living'], ['Upper strata standard of living', '+0.5 per level'], ['Political strength', 'Petty Bourgeoisie +10% per level'], soon('Pollution harm to health', '−10% per level')],
  'health_system.public_insurance': [...health(null), ['Mortality', '−5% per level'], ['Standard of living', '+0.5 per level'], soon('Pollution harm to health', '−15% per level')],
};

// What the game does first, then Victoria 3's effects it does not simulate yet.
export const lawEffects = law => {
  const list = rows[law?.id];
  if (!list) return law?.effects ? [['Effect', law.effects]] : [];
  return [...list.filter(r => r[2] !== 'soon'), ...list.filter(r => r[2] === 'soon')];
};
export const SOON = 'Not yet in the game';
export const effectCount = list => {
  if (!list.length) return 'No special effects';
  const later = list.filter(r => r[2] === 'soon').length, live = list.length - later;
  return live + (live === 1 ? ' effect' : ' effects') + (later ? ` · ${later} not yet in the game` : '');
};

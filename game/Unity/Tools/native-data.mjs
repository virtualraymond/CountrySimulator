import { lawEffects, effectCount } from '../../ui/kit/laweffects.js';
import { LAW_COLUMNS } from '../../ui/screens/laws.js';
import { legitimacyLevel } from '../../core/politics/elections.js';
import { TARIFF_LEVELS, LEVEL_FRACTION } from '../../core/trade/tariffs.js';
import { FISCAL, LINE_IDS } from '../../core/fiscal/consts.js';
import { DEP } from '../../core/labour/params.js';
import { BOND } from '../../core/finance/bonds.js';
import { WORKPLACE } from '../../core/politics/workplace.js';
import { reliefRate } from '../../core/fiscal/socialSecurity.js';
import { stapleBuilding } from '../../core/production.js';
import { stapleGood } from '../../core/labour/params.js';
import { slotsOf } from '../../core/pop/professions.js';
import { meta } from '../../core/pop/state.js';
import { RENT_PAYERS } from '../../core/pop/params.js';
import { ARCH_IDS, DEFAULT_ARCH, archRow, TEMPER, DIFF, BUILD_WEIGHT, LAW_LEAN } from '../../core/ai/personality.js';
import { GOALS } from '../../core/progress/paths.js';
import * as politicsConstants from '../../core/politics/consts.js';
import { lawInfo, classMap } from '../../core/politics/laws.js';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { labourParams, V3_PKG, BASKET_WL } from '../../core/labour/params.js';

import { readFileSync } from 'node:fs';
import { techUnlocks } from '../../ui/kit/techunlocks.js';

function unlocks(tables) {
  if (!tables.techs) {
    const techs = JSON.parse(readFileSync(new URL('../../data/tables/techs.json', import.meta.url), 'utf8'));
    techs.index = new Map(techs.rows.map((row, i) => [row.id, i]));
    tables = { ...tables, techs };
  }
  return Object.fromEntries(tables.techs.rows.map(row => [row.id, techUnlocks(tables, row.id).items.map(item=>
    item.lines ? {...item,lines:item.lines.filter(line=>!line.startsWith('Food security ·'))} : item)]));
}

// Build-time constants only. The player never evaluates scripts.
export function nativeParameters(tables) {
  const laws=lawInfo(tables);
  // Keep the shared historical tables immutable and preserve their hash.
  const displayLaws=laws && {...laws,rows:laws.rows.map(row=>row.id==='health_system.charitable'
    ? {...row,effects:row.effects.replace(', food security +2%','')} : row)};
  return {
    lawDisplay: {
      columns: LAW_COLUMNS, levels: [0,25,50,75,90].map(legitimacyLevel),
      tariffs: TARIFF_LEVELS.map(x=>x*LEVEL_FRACTION[1]), caps: FISCAL.CAP, lines: LINE_IDS,
      premium: [0,0,BOND.GOLD,BOND.PAPER], minimum: WORKPLACE.MIN_WAGE,
      welfare: [0,1,2,3].map(k=>reliefRate(k,1)), redemption: DEP.REDEEM, term: DEP.REDEEM_WEEKS,
      dues: ['serfdom','tenant_farmers','commercialized_agriculture','homesteading'].map(id=>DEP.DUES[id]??0),
      effects: (tables.laws?.rows??[]).map(row=>{
        const effects=lawEffects(row).filter(([label])=>label!=='Food security');
        return {effects,effectCount:effectCount(effects)};
      }),
    },
    stapleGood: stapleGood(tables, labourParams(tables)),
    stapleBuildings: tables.goods.rows.map((_, g) => stapleBuilding(tables, g)),
    popSlots: slotsOf(tables),
    populationMeta: { ...meta(tables), rentPayers: RENT_PAYERS },
    labourParams: { ...labourParams(tables), V3_PKG, BASKET_WL },
    aiTuning: {
      ids: ARCH_IDS, defaultArch: DEFAULT_ARCH,
      fallback: Object.fromEntries(ARCH_IDS.map(id => [id, archRow(tables, id)])),
      temper: TEMPER, diff: DIFF, weights: BUILD_WEIGHT, lean: LAW_LEAN
    },
    pathGoals: GOALS, politicsConstants, lawInfo: displayLaws, classMap: classMap(tables),
    techUnlocks: unlocks(tables),
  };
}

export function orderedValue(key, value) {
  if (ArrayBuffer.isView(value)) return Array.from(value);
  if (value instanceof Map) return Object.fromEntries(value);
  if (typeof value === 'number' && !Number.isFinite(value)) throw Error('Invalid number for ' + key);
  return value;
}

export async function writeNativeData(target, id, { tables, hash }) {
  const data = { hash, ...nativeParameters(tables) };
  await writeFile(join(target, id + '.native.json'), JSON.stringify(data, orderedValue));
}

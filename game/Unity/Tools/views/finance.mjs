import { bullionInputs, applyBullion } from './bullion.mjs';
import { currencyInputs, applyCurrency } from './currency.mjs';
import { centralBankInputs, applyCentralBank } from './central-bank.mjs';
import { loanService } from './loan-service.mjs';
import { desktopFiscal } from '../core/fiscal/index.js';
import { bondInputs, applyBonds, bondMonthInputs, applyBondMonth } from './bonds.mjs';
import { firmsWeekly } from './firms.mjs';
import { runInputs, applyRuns } from './bank-runs.mjs';
import { bankMonthInputs, applyBankMonth } from './bank-month.mjs';

export function* finance(ctx) {
  if (!ctx.world.fin) return;
  applyBullion(ctx,yield {phase:'bullion',packet:bullionInputs(ctx,ctx.date.year)});
  applyCurrency(ctx,yield {phase:'currency',packet:currencyInputs(ctx)});
  applyCentralBank(ctx,yield {phase:'centralBank',packet:centralBankInputs(ctx)});
  yield* loanService(ctx);
  yield* desktopFiscal(ctx);
  applyBonds(ctx,yield {phase:'bonds',packet:bondInputs(ctx)});
  if (ctx.date.monthEnd && ctx.world.credit?.bonds)
    applyBondMonth(ctx,yield {phase:'bondMonth',packet:bondMonthInputs(ctx)});
  yield* firmsWeekly(ctx);
  applyRuns(ctx,yield {phase:'bankRuns',packet:runInputs(ctx)});
  if (ctx.date.monthEnd) applyBankMonth(ctx,yield {phase:'bankMonth',packet:bankMonthInputs(ctx)});
}

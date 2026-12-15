import { Body, Controller, Get, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import type { RequestContext } from '../common/context.js';
import { Ctx, RequirePermission, TenantScope } from '../common/decorators.js';
import { parse, zDate, zOptText, zUuid } from '../common/validation.js';
import { AccountingService } from './accounting.service.js';
import { ExpensesService } from './expenses.service.js';
import { TreasuryService } from './treasury.service.js';

const zAmount = z.string().trim().regex(/^\d{1,16}(\.\d{1,2})?$/, 'Montant : nombre positif, 2 décimales au plus')
  .refine((v) => Number(v) > 0, 'Le montant doit être supérieur à 0');
const zAmountOrZero = z.string().trim().regex(/^\d{1,16}(\.\d{1,2})?$/, 'Montant : nombre positif ou nul, 2 décimales au plus');
const zCurrency = z.enum(['USD', 'CDF']);
const Reason = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();
const Period = z.object({ from: zDate.optional(), to: zDate.optional() });

const AccountSchema = z.object({
  code: z.string().trim().regex(/^[1-9][0-9]{1,9}$/, 'Code : chiffres uniquement, 2 à 10 caractères'),
  name: z.string().trim().min(2).max(120),
  kind: z.enum(['asset', 'liability', 'equity', 'income', 'expense']),
  treasuryKind: z.enum(['cash', 'bank', 'mobile_money']).nullable().optional(),
  currency: zCurrency.nullable().optional(),
}).strict();
const AccountUpdate = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  isActive: z.boolean().optional(),
  isDefaultTreasury: z.boolean().optional(),
}).strict();
const ManualEntrySchema = z.object({
  entryDate: zDate.optional(),
  label: z.string().trim().min(2).max(300),
  currency: zCurrency,
  lines: z.array(z.object({
    accountId: zUuid,
    debit: zAmount.optional(),
    credit: zAmount.optional(),
    label: zOptText(300),
  }).strict()).min(2).max(50),
}).strict();
const LockSchema = z.object({ lockedUntil: zDate, reason: z.string().trim().min(3).max(1000) }).strict();
const JournalQuery = Period.extend({ journal: z.enum(['CA', 'BQ', 'MM', 'VI', 'OD', 'PA']).optional(), search: z.string().trim().min(1).max(100).optional() });

const ExpenseSchema = z.object({
  expenseDate: zDate.optional(),
  accountId: zUuid,
  treasuryAccountId: zUuid,
  amount: zAmount,
  beneficiary: z.string().trim().min(2).max(200),
  reference: zOptText(120),
  description: z.string().trim().min(3).max(1000),
  clientRef: zUuid.optional(),
}).strict();
const ExpenseQuery = Period.extend({ status: z.enum(['pending', 'validated', 'rejected', 'cancelled']).optional() });
const Decision = z.object({ note: zOptText(1000) }).strict();
const Rejection = z.object({ note: z.string().trim().min(3).max(1000) }).strict();

const TransferSchema = z.object({
  transferDate: zDate.optional(),
  fromAccountId: zUuid,
  toAccountId: zUuid,
  amountOut: zAmount,
  amountIn: zAmount.optional(),
  note: zOptText(500),
  clientRef: zUuid.optional(),
}).strict();
const CountSchema = z.object({ accountId: zUuid, counted: zAmountOrZero, note: zOptText(1000) }).strict();

function sendCsv(res: Response, r: { filename: string; csv: string }) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${r.filename}"`);
  res.send(r.csv);
}

@TenantScope()
@Controller('school')
export class AccountingController {
  constructor(
    private readonly accounting: AccountingService,
    private readonly treasury: TreasuryService,
    private readonly expenses: ExpensesService,
  ) {}

  // ---------------- Plan comptable ----------------
  @Get('accounting/accounts') @RequirePermission('school.accounting.read')
  accounts(@Ctx() ctx: RequestContext) { return this.accounting.accounts(ctx); }

  @Post('accounting/accounts') @RequirePermission('school.accounting.manage')
  createAccount(@Ctx() ctx: RequestContext, @Body() b: unknown) { return this.accounting.createAccount(ctx, parse(AccountSchema, b)); }

  @Patch('accounting/accounts/:id') @RequirePermission('school.accounting.manage')
  updateAccount(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.accounting.updateAccount(ctx, parse(zUuid, id), parse(AccountUpdate, b));
  }

  // ---------------- Journal, grand livre, balance, résultat ----------------
  @Get('accounting/journal') @RequirePermission('school.accounting.read')
  journal(@Ctx() ctx: RequestContext, @Query() q: unknown) { return this.accounting.journal(ctx, parse(JournalQuery, q)); }

  @Get('accounting/journal.csv') @RequirePermission('school.accounting.export')
  async journalCsv(@Ctx() ctx: RequestContext, @Query() q: unknown, @Res() res: Response) {
    sendCsv(res, await this.accounting.journalCsv(ctx, parse(JournalQuery, q)));
  }

  @Get('accounting/entries/:id') @RequirePermission('school.accounting.read')
  entry(@Ctx() ctx: RequestContext, @Param('id') id: string) { return this.accounting.entry(ctx, parse(zUuid, id)); }

  @Post('accounting/entries') @RequirePermission('school.accounting.create')
  manual(@Ctx() ctx: RequestContext, @Body() b: unknown) { return this.accounting.manualEntry(ctx, parse(ManualEntrySchema, b)); }

  @Post('accounting/entries/:id/reverse') @RequirePermission('school.accounting.create')
  reverse(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.accounting.reverse(ctx, parse(zUuid, id), parse(Reason, b).reason);
  }

  @Get('accounting/ledger/:accountId') @RequirePermission('school.accounting.read')
  ledger(@Ctx() ctx: RequestContext, @Param('accountId') id: string, @Query() q: unknown) {
    return this.accounting.ledger(ctx, parse(zUuid, id), parse(Period, q));
  }

  @Get('accounting/balance') @RequirePermission('school.accounting.read')
  balance(@Ctx() ctx: RequestContext, @Query() q: unknown) { return this.accounting.balance(ctx, parse(Period, q)); }

  @Get('accounting/balance.csv') @RequirePermission('school.accounting.export')
  async balanceCsv(@Ctx() ctx: RequestContext, @Query() q: unknown, @Res() res: Response) {
    sendCsv(res, await this.accounting.balanceCsv(ctx, parse(Period, q)));
  }

  @Get('accounting/income-statement') @RequirePermission('school.accounting.read')
  income(@Ctx() ctx: RequestContext, @Query() q: unknown) { return this.accounting.incomeStatement(ctx, parse(Period, q)); }

  @Get('accounting/settings') @RequirePermission('school.accounting.read')
  settings(@Ctx() ctx: RequestContext) { return this.accounting.settings(ctx); }

  @Post('accounting/lock') @RequirePermission('school.accounting.manage')
  lock(@Ctx() ctx: RequestContext, @Body() b: unknown) {
    const x = parse(LockSchema, b);
    return this.accounting.lock(ctx, x.lockedUntil, x.reason);
  }

  // ---------------- Trésorerie ----------------
  @Get('treasury/options') @RequirePermission('school.payments.create')
  treasuryOptions(@Ctx() ctx: RequestContext) { return this.treasury.options(ctx); }

  @Get('treasury/balances') @RequirePermission('school.treasury.read')
  balances(@Ctx() ctx: RequestContext) { return this.treasury.balances(ctx); }

  @Get('treasury/accounts/:id/movements') @RequirePermission('school.treasury.read')
  movements(@Ctx() ctx: RequestContext, @Param('id') id: string, @Query() q: unknown) {
    return this.treasury.movements(ctx, parse(zUuid, id), parse(Period, q));
  }

  @Get('treasury/transfers') @RequirePermission('school.treasury.read')
  transfers(@Ctx() ctx: RequestContext) { return this.treasury.transfers(ctx); }

  @Post('treasury/transfers') @RequirePermission('school.treasury.transfer')
  transfer(@Ctx() ctx: RequestContext, @Body() b: unknown) { return this.treasury.transfer(ctx, parse(TransferSchema, b)); }

  @Post('treasury/transfers/:id/cancel') @RequirePermission('school.treasury.transfer')
  cancelTransfer(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.treasury.cancelTransfer(ctx, parse(zUuid, id), parse(Reason, b).reason);
  }

  @Get('treasury/counts') @RequirePermission('school.treasury.read')
  counts(@Ctx() ctx: RequestContext, @Query() q: unknown) {
    return this.treasury.counts(ctx, parse(z.object({ accountId: zUuid.optional() }), q).accountId);
  }

  @Post('treasury/counts') @RequirePermission('school.treasury.count')
  count(@Ctx() ctx: RequestContext, @Body() b: unknown) { return this.treasury.count(ctx, parse(CountSchema, b)); }

  // ---------------- Dépenses ----------------
  @Get('expenses/options') @RequirePermission('school.expenses.create')
  expenseOptions(@Ctx() ctx: RequestContext) { return this.expenses.options(ctx); }

  @Get('expenses') @RequirePermission('school.expenses.read')
  listExpenses(@Ctx() ctx: RequestContext, @Query() q: unknown) { return this.expenses.list(ctx, parse(ExpenseQuery, q)); }

  @Get('expenses.csv') @RequirePermission('school.accounting.export')
  async expensesCsv(@Ctx() ctx: RequestContext, @Query() q: unknown, @Res() res: Response) {
    sendCsv(res, await this.expenses.listCsv(ctx, parse(ExpenseQuery, q)));
  }

  @Get('expenses/:id') @RequirePermission('school.expenses.read')
  expense(@Ctx() ctx: RequestContext, @Param('id') id: string) { return this.expenses.get(ctx, parse(zUuid, id)); }

  @Post('expenses') @RequirePermission('school.expenses.create')
  createExpense(@Ctx() ctx: RequestContext, @Body() b: unknown) { return this.expenses.create(ctx, parse(ExpenseSchema, b)); }

  @Post('expenses/:id/validate') @RequirePermission('school.expenses.validate')
  validateExpense(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.expenses.validate(ctx, parse(zUuid, id), parse(Decision, b ?? {}).note);
  }

  @Post('expenses/:id/reject') @RequirePermission('school.expenses.validate')
  rejectExpense(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.expenses.reject(ctx, parse(zUuid, id), parse(Rejection, b).note);
  }

  @Post('expenses/:id/cancel') @RequirePermission('school.expenses.cancel')
  cancelExpense(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.expenses.cancel(ctx, parse(zUuid, id), parse(Reason, b).reason);
  }
}

import { zOfflineAt } from '../common/offline.js';
import { Body, Controller, Get, NotFoundException, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import type { RequestContext } from '../common/context.js';
import { Ctx, Public, RequirePermission, TenantScope } from '../common/decorators.js';
import { parse, zDate, zOptText, zUuid } from '../common/validation.js';
import { FeesService } from './fees.service.js';
import { PaymentsService } from './payments.service.js';
import { RatesService } from './rates.service.js';

/** Montant positif, 2 décimales au plus, transmis en CHAÎNE (jamais en flottant). */
const zAmount = z.string().trim().regex(/^\d{1,16}(\.\d{1,2})?$/, 'Montant : nombre positif, 2 décimales au plus')
  .refine((v) => Number(v) > 0, 'Le montant doit être supérieur à 0');
const zRate = z.string().trim().regex(/^\d{1,12}(\.\d{1,6})?$/, 'Taux : nombre positif, 6 décimales au plus')
  .refine((v) => Number(v) > 0, 'Le taux doit être supérieur à 0');
const zCurrency = z.enum(['USD', 'CDF']);
const zCode = z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{0,19}$/);
const Reason = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();

const RateSchema = z.object({
  rateDate: zDate.optional(),
  rate: zRate,
  source: z.string().trim().min(2).max(80),
  note: zOptText(500),
}).strict();
const FeeTypeSchema = z.object({
  code: zCode,
  name: z.string().trim().min(2).max(80),
  sortOrder: z.number().int().min(0).max(10000).optional(),
  isActive: z.boolean().optional(),
  revenueAccountId: zUuid.nullable().optional(),
}).strict();
const ScheduleSchema = z.object({
  academicYearId: zUuid,
  feeTypeId: zUuid,
  levelId: zUuid.nullable().optional(),
  sectionId: zUuid.nullable().optional(),
  label: z.string().trim().min(2).max(120),
  amount: zAmount,
  currency: zCurrency,
  dueDate: zDate.nullable().optional(),
  isActive: z.boolean().optional(),
}).strict();
const ScheduleUpdate = z.object({
  label: z.string().trim().min(2).max(120).optional(),
  amount: zAmount.optional(),
  dueDate: zDate.nullable().optional(),
  isActive: z.boolean().optional(),
}).strict();
const ChargeSchema = z.object({
  label: z.string().trim().min(2).max(120),
  amount: zAmount,
  currency: zCurrency,
  dueDate: zDate.nullable().optional(),
  feeTypeId: zUuid.nullable().optional(),
}).strict();
const ReductionSchema = z.object({ amount: zAmount, reason: z.string().trim().min(3).max(1000) }).strict();
const PaymentSchema = z.object({
  studentId: zUuid,
  amount: zAmount,
  currency: zCurrency,
  method: z.enum(['cash', 'mobile_money', 'bank_transfer', 'cheque', 'other']),
  paidOn: zDate.optional(),
  reference: zOptText(120),
  payerName: zOptText(200),
  notes: zOptText(1000),
  allocations: z.array(z.object({ chargeId: zUuid, amount: zAmount }).strict()).max(100).optional(),
  clientRef: zUuid.optional(),
  treasuryAccountId: zUuid.nullable().optional(),
  capturedOfflineAt: zOfflineAt.optional(),
}).strict().refine((x) => !x.capturedOfflineAt || (x.clientRef && x.paidOn), {
  message: 'Une saisie hors ligne porte une référence de soumission et une date', path: ['capturedOfflineAt'],
});
const YearQuery = z.object({ yearId: zUuid.optional() });
const JournalQuery = z.object({
  from: zDate.optional(),
  to: zDate.optional(),
  cashierId: zUuid.optional(),
  status: z.enum(['valid', 'cancelled', 'all']).optional(),
});
const DebtorsQuery = z.object({
  yearId: zUuid.optional(),
  classId: zUuid.optional(),
  overdueOnly: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
});

function sendCsv(res: Response, r: { filename: string; csv: string }) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${r.filename}"`);
  res.send(r.csv);
}

@TenantScope()
@Controller('school')
export class FinanceController {
  constructor(
    private readonly rates: RatesService,
    private readonly fees: FeesService,
    private readonly payments: PaymentsService,
  ) {}

  // ---------------- Taux de change ----------------
  @Get('rates') @RequirePermission('school.rates.read')
  listRates(@Ctx() ctx: RequestContext) { return this.rates.list(ctx); }

  @Get('rates/current') @RequirePermission('school.rates.read')
  currentRate(@Ctx() ctx: RequestContext) { return this.rates.current(ctx); }

  @Post('rates') @RequirePermission('school.rates.create')
  createRate(@Ctx() ctx: RequestContext, @Body() b: unknown) { return this.rates.create(ctx, parse(RateSchema, b)); }

  // ---------------- Types de frais et tarifs ----------------
  @Get('fee-types') @RequirePermission('school.fees.read')
  feeTypes(@Ctx() ctx: RequestContext) { return this.fees.listTypes(ctx); }

  @Post('fee-types') @RequirePermission('school.fees.create')
  createFeeType(@Ctx() ctx: RequestContext, @Body() b: unknown) { return this.fees.createType(ctx, parse(FeeTypeSchema, b)); }

  @Post('fee-types/defaults') @RequirePermission('school.fees.create')
  defaultFeeTypes(@Ctx() ctx: RequestContext) { return this.fees.loadSuggestedTypes(ctx); }

  @Patch('fee-types/:id') @RequirePermission('school.fees.update')
  updateFeeType(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.fees.updateType(ctx, parse(zUuid, id), parse(FeeTypeSchema.omit({ code: true }).partial(), b));
  }

  @Get('fee-schedules') @RequirePermission('school.fees.read')
  schedules(@Ctx() ctx: RequestContext, @Query() q: unknown) { return this.fees.listSchedules(ctx, parse(YearQuery, q).yearId); }

  @Post('fee-schedules') @RequirePermission('school.fees.create')
  createSchedule(@Ctx() ctx: RequestContext, @Body() b: unknown) { return this.fees.createSchedule(ctx, parse(ScheduleSchema, b)); }

  @Patch('fee-schedules/:id') @RequirePermission('school.fees.update')
  updateSchedule(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.fees.updateSchedule(ctx, parse(zUuid, id), parse(ScheduleUpdate, b));
  }

  @Post('years/:id/apply-fees') @RequirePermission('school.fees.create')
  applyFees(@Ctx() ctx: RequestContext, @Param('id') id: string) { return this.fees.applyToYear(ctx, parse(zUuid, id)); }

  // ---------------- Compte élève, frais dus, réductions ----------------
  @Get('students/:id/account') @RequirePermission('school.fees.read')
  account(@Ctx() ctx: RequestContext, @Param('id') id: string) { return this.fees.account(ctx, parse(zUuid, id)); }

  @Post('students/:id/charges') @RequirePermission('school.fees.create')
  addCharge(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.fees.addCharge(ctx, parse(zUuid, id), parse(ChargeSchema, b));
  }

  @Post('charges/:id/cancel') @RequirePermission('school.fees.cancel')
  cancelCharge(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.fees.cancelCharge(ctx, parse(zUuid, id), parse(Reason, b).reason);
  }

  @Post('charges/:id/reductions') @RequirePermission('school.fees.validate')
  addReduction(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.fees.addReduction(ctx, parse(zUuid, id), parse(ReductionSchema, b));
  }

  @Post('reductions/:id/cancel') @RequirePermission('school.fees.validate')
  cancelReduction(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.fees.cancelReduction(ctx, parse(zUuid, id), parse(Reason, b).reason);
  }

  // ---------------- Paiements et reçus ----------------
  @Post('payments') @RequirePermission('school.payments.create')
  pay(@Ctx() ctx: RequestContext, @Body() b: unknown) { return this.payments.create(ctx, parse(PaymentSchema, b)); }

  @Get('payments/journal') @RequirePermission('school.payments.read')
  journal(@Ctx() ctx: RequestContext, @Query() q: unknown) { return this.payments.journal(ctx, parse(JournalQuery, q)); }

  @Get('payments/journal.csv') @RequirePermission('school.payments.export')
  async journalCsv(@Ctx() ctx: RequestContext, @Query() q: unknown, @Res() res: Response) {
    sendCsv(res, await this.payments.journalCsv(ctx, parse(JournalQuery, q)));
  }

  @Get('payments/:id') @RequirePermission('school.payments.read')
  payment(@Ctx() ctx: RequestContext, @Param('id') id: string) { return this.payments.get(ctx, parse(zUuid, id)); }

  @Post('payments/:id/print') @RequirePermission('school.payments.read')
  print(@Ctx() ctx: RequestContext, @Param('id') id: string) { return this.payments.print(ctx, parse(zUuid, id)); }

  @Post('payments/:id/cancel') @RequirePermission('school.payments.cancel')
  cancelPayment(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.payments.cancel(ctx, parse(zUuid, id), parse(Reason, b).reason);
  }

  // ---------------- Rapports ----------------
  @Get('finance/summary') @RequirePermission('school.payments.read')
  summary(@Ctx() ctx: RequestContext, @Query() q: unknown) { return this.payments.summary(ctx, parse(YearQuery, q).yearId); }

  @Get('finance/debtors') @RequirePermission('school.payments.read')
  debtors(@Ctx() ctx: RequestContext, @Query() q: unknown) { return this.payments.debtors(ctx, parse(DebtorsQuery, q)); }

  @Get('finance/debtors.csv') @RequirePermission('school.payments.export')
  async debtorsCsv(@Ctx() ctx: RequestContext, @Query() q: unknown, @Res() res: Response) {
    sendCsv(res, await this.payments.debtorsCsv(ctx, parse(DebtorsQuery, q)));
  }
}

/** Vérification publique d'un reçu par son QR code (aucune session). */
@Controller('public')
export class PublicReceiptController {
  constructor(private readonly payments: PaymentsService) {}

  @Public()
  @Get('receipts/:token')
  async verify(@Param('token') token: string) {
    const t = parse(z.string().regex(/^[A-Za-z0-9_-]{20,64}$/), token);
    const r = await this.payments.verify(t);
    if (!r) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Reçu introuvable' });
    return r;
  }
}

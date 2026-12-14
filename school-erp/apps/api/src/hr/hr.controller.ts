import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import type { RequestContext } from '../common/context.js';
import { Ctx, RequirePermission, TenantScope } from '../common/decorators.js';
import { parse, zDate, zEmail, zOptText, zUuid } from '../common/validation.js';
import { EmployeesService } from './employees.service.js';
import { PayrollService } from './payroll.service.js';

const zAmount = z.string().trim().regex(/^\d{1,16}(\.\d{1,2})?$/, 'Montant : nombre positif, 2 décimales au plus')
  .refine((v) => Number(v) > 0, 'Le montant doit être supérieur à 0');
const zRate = z.string().trim().regex(/^\d{1,3}(\.\d{1,4})?$/, 'Taux en % : 4 décimales au plus')
  .refine((v) => Number(v) > 0 && Number(v) <= 100, 'Taux entre 0 et 100 %');
const zCode = z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9_]{1,19}$/, 'Code : lettres majuscules, chiffres, _ (2 à 20)');
const Reason = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();

const EmployeeBase = z.object({
  lastName: z.string().trim().min(1).max(80),
  postName: zOptText(80),
  firstName: zOptText(80),
  gender: z.enum(['M', 'F']),
  birthDate: zDate.nullable().optional(),
  phone: zOptText(40),
  email: zEmail.nullable().optional().or(z.literal('').transform(() => null)),
  address: zOptText(300),
  nationalId: zOptText(60),
  socialSecurityNo: zOptText(60),
  jobTitle: z.string().trim().min(2).max(120),
  department: z.enum(['teaching', 'administration', 'support']),
  contractType: z.enum(['cdi', 'cdd', 'part_time', 'temporary']),
  hireDate: zDate,
  contractEnd: zDate.nullable().optional(),
  payCurrency: z.enum(['USD', 'CDF']),
  paymentMethod: z.enum(['cash', 'bank_transfer', 'mobile_money']).optional(),
  paymentAccount: zOptText(80),
  userId: zUuid.nullable().optional(),
  notes: zOptText(2000),
}).strict();
const EmployeeSchema = EmployeeBase.refine((x) => !x.contractEnd || x.contractEnd >= x.hireDate, { message: 'La fin de contrat précède l\'embauche', path: ['contractEnd'] });
const EmployeeUpdate = EmployeeBase.partial();
const EmployeeQuery = z.object({
  status: z.enum(['active', 'suspended', 'left']).optional(),
  department: z.enum(['teaching', 'administration', 'support']).optional(),
  search: z.string().trim().min(1).max(100).optional(),
});
const StatusSchema = z.object({ status: z.enum(['active', 'suspended']), reason: z.string().trim().min(3).max(1000) }).strict();
const LeaveSchema = z.object({ endDate: zDate, reason: z.string().trim().min(3).max(1000) }).strict();
const ComponentSchema = z.object({
  code: zCode,
  label: z.string().trim().min(2).max(120),
  kind: z.enum(['earning', 'deduction']),
  amount: zAmount,
  contributable: z.boolean().optional(),
  isTax: z.boolean().optional(),
  effectiveFrom: zDate,
}).strict();
const EndComponent = z.object({ effectiveTo: zDate }).strict();

const RuleSchema = z.object({
  code: zCode, label: z.string().trim().min(2).max(120), kind: z.enum(['employee', 'employer']), ratePercent: zRate, liabilityAccountId: zUuid,
}).strict();
const RuleUpdate = z.object({
  label: z.string().trim().min(2).max(120).optional(), ratePercent: zRate.optional(), liabilityAccountId: zUuid.optional(), isActive: z.boolean().optional(),
}).strict();
const RunSchema = z.object({ period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Mois AAAA-MM'), label: zOptText(120) }).strict();
const AdjustmentSchema = z.object({
  employeeId: zUuid, kind: z.enum(['bonus', 'absence', 'deduction']), label: z.string().trim().min(2).max(120), amount: zAmount,
  contributable: z.boolean().optional(),
}).strict();
const PaySchema = z.object({
  treasuryAccountId: zUuid, paidOn: zDate.optional(), payslipIds: z.array(zUuid).max(1000).optional(), clientRef: zUuid.optional(),
}).strict();
const AdvanceSchema = z.object({
  employeeId: zUuid, grantedOn: zDate.optional(), amount: zAmount, installment: zAmount, treasuryAccountId: zUuid,
  reason: z.string().trim().min(3).max(1000), clientRef: zUuid.optional(),
}).strict();
const AdvanceQuery = z.object({ status: z.enum(['valid', 'cancelled']).optional() });

function sendCsv(res: Response, r: { filename: string; csv: string }) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${r.filename}"`);
  res.send(r.csv);
}

@TenantScope()
@Controller('school')
export class HrController {
  constructor(private readonly employees: EmployeesService, private readonly payroll: PayrollService) {}

  // ---------------- Personnel ----------------
  @Get('employees') @RequirePermission('school.hr.read')
  list(@Ctx() ctx: RequestContext, @Query() q: unknown) { return this.employees.list(ctx, parse(EmployeeQuery, q)); }

  @Get('employees.csv') @RequirePermission('school.hr.export')
  async csv(@Ctx() ctx: RequestContext, @Query() q: unknown, @Res() res: Response) {
    sendCsv(res, await this.employees.listCsv(ctx, parse(EmployeeQuery, q)));
  }

  @Get('employees/user-options') @RequirePermission('school.hr.create')
  userOptions(@Ctx() ctx: RequestContext) { return this.employees.userOptions(ctx); }

  @Get('employees/:id') @RequirePermission('school.hr.read')
  get(@Ctx() ctx: RequestContext, @Param('id') id: string) { return this.employees.get(ctx, parse(zUuid, id)); }

  @Post('employees') @RequirePermission('school.hr.create')
  create(@Ctx() ctx: RequestContext, @Body() b: unknown) { return this.employees.create(ctx, parse(EmployeeSchema, b)); }

  @Patch('employees/:id') @RequirePermission('school.hr.update')
  update(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.employees.update(ctx, parse(zUuid, id), parse(EmployeeUpdate, b));
  }

  @Post('employees/:id/status') @RequirePermission('school.hr.update')
  status(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    const x = parse(StatusSchema, b);
    return this.employees.setStatus(ctx, parse(zUuid, id), x.status, x.reason);
  }

  @Post('employees/:id/leave') @RequirePermission('school.hr.update')
  leave(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    const x = parse(LeaveSchema, b);
    return this.employees.leave(ctx, parse(zUuid, id), x.endDate, x.reason);
  }

  @Post('employees/:id/components') @RequirePermission('school.payroll.prepare')
  setComponent(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.employees.setComponent(ctx, parse(zUuid, id), parse(ComponentSchema, b));
  }

  @Post('pay-components/:id/end') @RequirePermission('school.payroll.prepare')
  endComponent(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.employees.endComponent(ctx, parse(zUuid, id), parse(EndComponent, b).effectiveTo);
  }

  // ---------------- Cotisations ----------------
  @Get('payroll/rules') @RequirePermission('school.payroll.read')
  rules(@Ctx() ctx: RequestContext) { return this.payroll.rules(ctx); }

  @Post('payroll/rules') @RequirePermission('school.payroll.validate')
  createRule(@Ctx() ctx: RequestContext, @Body() b: unknown) { return this.payroll.createRule(ctx, parse(RuleSchema, b)); }

  @Post('payroll/rules/suggested') @RequirePermission('school.payroll.validate')
  suggested(@Ctx() ctx: RequestContext) { return this.payroll.loadSuggestedRules(ctx); }

  @Patch('payroll/rules/:id') @RequirePermission('school.payroll.validate')
  updateRule(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.payroll.updateRule(ctx, parse(zUuid, id), parse(RuleUpdate, b));
  }

  // ---------------- Paies ----------------
  @Get('payroll/runs') @RequirePermission('school.payroll.read')
  runs(@Ctx() ctx: RequestContext) { return this.payroll.runs(ctx); }

  @Get('payroll/summary') @RequirePermission('school.payroll.read')
  summary(@Ctx() ctx: RequestContext) { return this.payroll.summary(ctx); }

  @Post('payroll/runs') @RequirePermission('school.payroll.prepare')
  createRun(@Ctx() ctx: RequestContext, @Body() b: unknown) { return this.payroll.createRun(ctx, parse(RunSchema, b)); }

  @Get('payroll/runs/:id') @RequirePermission('school.payroll.read')
  run(@Ctx() ctx: RequestContext, @Param('id') id: string) { return this.payroll.detail(ctx, parse(zUuid, id)); }

  @Get('payroll/runs/:id/payslips.csv') @RequirePermission('school.payroll.export')
  async runCsv(@Ctx() ctx: RequestContext, @Param('id') id: string, @Res() res: Response) {
    sendCsv(res, await this.payroll.runCsv(ctx, parse(zUuid, id)));
  }

  @Get('payroll/runs/:id/contributions.csv') @RequirePermission('school.payroll.export')
  async contributionsCsv(@Ctx() ctx: RequestContext, @Param('id') id: string, @Res() res: Response) {
    sendCsv(res, await this.payroll.contributionsCsv(ctx, parse(zUuid, id)));
  }

  @Post('payroll/runs/:id/recompute') @RequirePermission('school.payroll.prepare')
  recompute(@Ctx() ctx: RequestContext, @Param('id') id: string) { return this.payroll.recompute(ctx, parse(zUuid, id)); }

  @Post('payroll/runs/:id/adjustments') @RequirePermission('school.payroll.prepare')
  addAdjustment(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.payroll.addAdjustment(ctx, parse(zUuid, id), parse(AdjustmentSchema, b));
  }

  @Delete('payroll/runs/:id/adjustments/:adjId') @RequirePermission('school.payroll.prepare')
  removeAdjustment(@Ctx() ctx: RequestContext, @Param('id') id: string, @Param('adjId') adjId: string) {
    return this.payroll.removeAdjustment(ctx, parse(zUuid, id), parse(zUuid, adjId));
  }

  @Post('payroll/runs/:id/validate') @RequirePermission('school.payroll.validate')
  validate(@Ctx() ctx: RequestContext, @Param('id') id: string) { return this.payroll.validate(ctx, parse(zUuid, id)); }

  @Post('payroll/runs/:id/cancel') @RequirePermission('school.payroll.cancel')
  cancelRun(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.payroll.cancelRun(ctx, parse(zUuid, id), parse(Reason, b).reason);
  }

  @Get('payroll/treasury-options') @RequirePermission('school.payroll.pay')
  treasuryOptions(@Ctx() ctx: RequestContext) { return this.payroll.treasuryOptions(ctx); }

  @Post('payroll/runs/:id/pay') @RequirePermission('school.payroll.pay')
  pay(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.payroll.pay(ctx, parse(zUuid, id), parse(PaySchema, b));
  }

  @Post('payroll/payments/:id/cancel') @RequirePermission('school.payroll.cancel')
  cancelPayment(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.payroll.cancelPayment(ctx, parse(zUuid, id), parse(Reason, b).reason);
  }

  @Get('payroll/payslips/:id') @RequirePermission('school.payroll.read')
  payslip(@Ctx() ctx: RequestContext, @Param('id') id: string) { return this.payroll.payslip(ctx, parse(zUuid, id)); }

  // ---------------- Avances ----------------
  @Get('payroll/advances') @RequirePermission('school.payroll.read')
  advances(@Ctx() ctx: RequestContext, @Query() q: unknown) { return this.payroll.advances(ctx, parse(AdvanceQuery, q)); }

  @Post('payroll/advances') @RequirePermission('school.payroll.pay')
  grant(@Ctx() ctx: RequestContext, @Body() b: unknown) { return this.payroll.grantAdvance(ctx, parse(AdvanceSchema, b)); }

  @Post('payroll/advances/:id/cancel') @RequirePermission('school.payroll.cancel')
  cancelAdvance(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.payroll.cancelAdvance(ctx, parse(zUuid, id), parse(Reason, b).reason);
  }
}

import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import type { RequestContext } from '../common/context.js';
import { Ctx, PlatformScope, RequirePermission } from '../common/decorators.js';
import { parse, zEmail, zOptText, zUuid } from '../common/validation.js';
import { ProfileSchema } from '../tenant/school.controller.js';
import { PlatformService } from './platform.service.js';

const Reason = z.string().trim().min(10, 'Motif de 10 caractères minimum').max(1000);
const CreateTenantSchema = z.object({
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/),
  name: z.string().trim().min(2).max(200),
  baseCurrency: z.enum(['USD', 'CDF']).default('USD'),
  country: z.string().regex(/^[A-Z]{2}$/).default('CD'),
  city: zOptText(120),
  address: zOptText(500),
  phone: zOptText(40),
  email: zEmail.nullable().optional(),
  trialDays: z.number().int().min(0).max(365).default(30),
  owner: z.object({
    email: zEmail,
    fullName: z.string().trim().min(2).max(200),
    password: z.string().min(1).max(200).optional(),
  }),
}).strict();
const StatusSchema = z.object({
  status: z.enum(['trial', 'active', 'past_due', 'suspended', 'expired', 'cancelled']),
  reason: Reason,
  trialEndsAt: z.string().datetime().nullable().optional(),
}).strict();
const SupportSchema = z.object({ reason: Reason, minutes: z.number().int().min(5).max(240).default(60) }).strict();
const AuditQuery = z.object({
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  tenantId: zUuid.optional(),
  scope: z.enum(['tenant', 'platform', 'auth', 'support', 'system']).optional(),
});
const StaffSchema = z.object({
  email: zEmail,
  fullName: z.string().trim().min(2).max(200),
  password: z.string().min(1).max(200).optional(),
  roleCode: z.enum(['platform_super_admin', 'platform_tech_admin', 'platform_sales', 'platform_support', 'platform_auditor']),
}).strict();

@PlatformScope()
@Controller('platform')
export class PlatformController {
  constructor(private readonly platform: PlatformService) {}

  @Get('tenants')
  @RequirePermission('platform.tenants.read')
  list(@Ctx() ctx: RequestContext) {
    return this.platform.listTenants(ctx);
  }

  @Post('tenants')
  @RequirePermission('platform.tenants.create')
  create(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return this.platform.createTenant(ctx, parse(CreateTenantSchema, body));
  }

  @Get('tenants/:id')
  @RequirePermission('platform.tenants.read')
  get(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.platform.getTenant(ctx, parse(zUuid, id));
  }

  @Patch('tenants/:id')
  @RequirePermission('platform.tenants.update')
  update(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return this.platform.updateTenant(ctx, parse(zUuid, id), parse(ProfileSchema, body));
  }

  @Post('tenants/:id/status')
  @RequirePermission('platform.tenants.status')
  status(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(StatusSchema, body);
    return this.platform.setStatus(ctx, parse(zUuid, id), b.status, b.reason, b.trialEndsAt);
  }

  @Get('tenants/:id/export')
  @RequirePermission('platform.tenants.export')
  async export(@Ctx() ctx: RequestContext, @Param('id') id: string, @Query('reason') reason: unknown, @Res({ passthrough: true }) res: Response) {
    const data = await this.platform.exportTenant(ctx, parse(zUuid, id), parse(Reason, reason));
    res.setHeader('Content-Disposition', `attachment; filename="export-${data.tenant.slug}-${new Date().toISOString().slice(0, 10)}.json"`);
    return data;
  }

  @Post('tenants/:id/support-sessions')
  @RequirePermission('platform.support.access')
  openSupport(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(SupportSchema, body);
    return this.platform.openSupportSession(ctx, parse(zUuid, id), b.reason, b.minutes);
  }

  @Delete('support-sessions/:id')
  @RequirePermission('platform.support.access')
  closeSupport(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.platform.closeSupportSession(ctx, parse(zUuid, id));
  }

  @Get('audit')
  @RequirePermission('platform.audit.read')
  audit(@Ctx() ctx: RequestContext, @Query() query: unknown) {
    return this.platform.auditLog(ctx, parse(AuditQuery, query));
  }

  @Get('staff')
  @RequirePermission('platform.staff.manage')
  staff(@Ctx() ctx: RequestContext) {
    return this.platform.listStaff(ctx);
  }

  @Post('staff')
  @RequirePermission('platform.staff.manage')
  grant(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return this.platform.grantStaffRole(ctx, parse(StaffSchema, body));
  }

  @Delete('staff/:userId/roles/:roleCode')
  @RequirePermission('platform.staff.manage')
  revoke(@Ctx() ctx: RequestContext, @Param('userId') userId: string, @Param('roleCode') roleCode: string) {
    return this.platform.revokeStaffRole(ctx, parse(zUuid, userId), parse(StaffSchema.shape.roleCode, roleCode));
  }
}

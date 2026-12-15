import { Body, Controller, Get, Param, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import type { RequestContext } from '../common/context.js';
import { Ctx, RequirePermission, TenantScope } from '../common/decorators.js';
import { parse, zEmail, zOptText, zUuid } from '../common/validation.js';
import { SchoolService } from './school.service.js';

export const ProfileSchema = z
  .object({
    name: z.string().trim().min(2).max(200),
    legal_name: zOptText(300),
    logo_url: z.string().trim().url().max(1000).startsWith('https://').nullable().optional(),
    address: zOptText(500),
    city: zOptText(120),
    province: zOptText(120),
    country: z.string().regex(/^[A-Z]{2}$/),
    phone: zOptText(40),
    email: zEmail.nullable().optional(),
    website: zOptText(300),
    base_currency: z.enum(['USD', 'CDF']),
    timezone: z.string().min(3).max(64).refine((tz) => Intl.supportedValuesOf('timeZone').includes(tz), 'Fuseau horaire inconnu'),
  })
  .partial()
  .strict();

const AddUserSchema = z.object({
  email: zEmail,
  fullName: z.string().trim().min(2).max(200),
  initialPassword: z.string().min(1).max(200).optional(),
  title: zOptText(120),
  roleIds: z.array(zUuid).max(20).default([]),
}).strict();
const UpdateMemberSchema = z.object({ status: z.enum(['active', 'disabled']).optional(), title: zOptText(120) }).strict();
const RolesSchema = z.object({ roleIds: z.array(zUuid).max(20) }).strict();
const PermCode = z.string().regex(/^school\.[a-z_]+\.[a-z_]+$/);
const CreateRoleSchema = z.object({
  code: z.string().regex(/^[a-z][a-z0-9_]{1,49}$/),
  name: z.string().trim().min(2).max(120),
  description: zOptText(500),
  permissions: z.array(PermCode).max(500).default([]),
}).strict();
const RolePermsSchema = z.object({ permissions: z.array(PermCode).max(500) }).strict();
const AuditQuery = z.object({
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

@TenantScope()
@Controller('school')
export class SchoolController {
  constructor(private readonly school: SchoolService) {}

  /** Contexte de l'école courante : fiche résumée, mes rôles, mes permissions. */
  @Get('context')
  context(@Ctx() ctx: RequestContext) {
    return this.school.context(ctx);
  }

  @Get('security')
  @RequirePermission('school.users.read')
  security(@Ctx() ctx: RequestContext) {
    return this.school.security(ctx);
  }

  @Post('security/mfa-policy')
  @RequirePermission('school.profile.update')
  setMfaPolicy(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return this.school.setMfaPolicy(ctx, parse(z.object({ required: z.boolean() }).strict(), body).required);
  }

  @Get('profile')
  @RequirePermission('school.profile.read')
  profile(@Ctx() ctx: RequestContext) {
    return this.school.profile(ctx);
  }

  @Patch('profile')
  @RequirePermission('school.profile.update')
  updateProfile(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return this.school.updateProfile(ctx, parse(ProfileSchema, body));
  }

  @Get('users')
  @RequirePermission('school.users.read')
  users(@Ctx() ctx: RequestContext) {
    return this.school.listUsers(ctx);
  }

  @Post('users')
  @RequirePermission('school.users.create')
  addUser(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return this.school.addUser(ctx, parse(AddUserSchema, body));
  }

  @Patch('users/:userId')
  @RequirePermission('school.users.update')
  updateUser(@Ctx() ctx: RequestContext, @Param('userId') userId: string, @Body() body: unknown) {
    return this.school.updateMember(ctx, parse(zUuid, userId), parse(UpdateMemberSchema, body));
  }

  @Put('users/:userId/roles')
  @RequirePermission('school.users.update')
  setRoles(@Ctx() ctx: RequestContext, @Param('userId') userId: string, @Body() body: unknown) {
    return this.school.setMemberRoles(ctx, parse(zUuid, userId), parse(RolesSchema, body).roleIds);
  }

  @Get('roles')
  @RequirePermission('school.roles.read')
  roles(@Ctx() ctx: RequestContext) {
    return this.school.listRoles(ctx);
  }

  @Get('permissions')
  @RequirePermission('school.roles.read')
  permissions(@Ctx() ctx: RequestContext) {
    return this.school.listPermissions(ctx);
  }

  @Post('roles')
  @RequirePermission('school.roles.create')
  createRole(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return this.school.createRole(ctx, parse(CreateRoleSchema, body));
  }

  @Put('roles/:roleId/permissions')
  @RequirePermission('school.roles.update')
  setRolePermissions(@Ctx() ctx: RequestContext, @Param('roleId') roleId: string, @Body() body: unknown) {
    return this.school.setRolePermissions(ctx, parse(zUuid, roleId), parse(RolePermsSchema, body).permissions);
  }

  @Get('audit')
  @RequirePermission('school.audit.read')
  audit(@Ctx() ctx: RequestContext, @Query() query: unknown) {
    const q = parse(AuditQuery, query);
    return this.school.auditLog(ctx, q.before ?? null, q.limit);
  }

  @Get('support-sessions')
  @RequirePermission('school.audit.read')
  supportSessions(@Ctx() ctx: RequestContext) {
    return this.school.supportSessions(ctx);
  }

  @Get('export')
  @RequirePermission('school.data.export')
  async export(@Ctx() ctx: RequestContext, @Res({ passthrough: true }) res: Response) {
    const data = await this.school.exportData(ctx);
    res.setHeader('Content-Disposition', `attachment; filename="export-${data.tenant.slug}-${new Date().toISOString().slice(0, 10)}.json"`);
    return data;
  }
}

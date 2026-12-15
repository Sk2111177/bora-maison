import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import type { RequestContext } from '../common/context.js';
import { Ctx, RequirePermission, TenantScope } from '../common/decorators.js';
import { parse, zEmail, zUuid } from '../common/validation.js';
import { NotificationsService } from './notifications.service.js';
import { PortalService } from './portal.service.js';

const Reason = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();
const OpenAccess = z.object({
  email: zEmail.nullable().optional(),
  initialPassword: z.string().min(1).max(200).nullable().optional(),
}).strict();
const MarkRead = z.object({
  ids: z.array(zUuid).max(500).optional(),
  all: z.boolean().optional(),
}).strict().refine((x) => x.all || (x.ids && x.ids.length), { message: 'ids ou all requis' });
const AudienceSchema = z.enum(['all', 'parents', 'staff', 'class']);
const AnnouncementSchema = z.object({
  title: z.string().trim().min(3).max(150),
  body: z.string().trim().min(1).max(5000),
  audience: AudienceSchema,
  classId: zUuid.nullable().optional(),
}).strict().refine((x) => (x.audience === 'class') === !!x.classId, { message: 'Classe obligatoire (et seulement) pour un communiqué de classe', path: ['classId'] });

@TenantScope()
@Controller('school')
export class ParentsController {
  constructor(
    private readonly portal: PortalService,
    private readonly notifications: NotificationsService,
  ) {}

  // ---------------- Accès à l'espace parent (secrétariat) ----------------
  @Get('guardians/:id/portal') @RequirePermission('school.parents.manage')
  access(@Ctx() ctx: RequestContext, @Param('id') id: string) { return this.portal.access(ctx, parse(zUuid, id)); }

  @Post('guardians/:id/portal-access') @RequirePermission('school.parents.manage')
  openAccess(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.portal.openAccess(ctx, parse(zUuid, id), parse(OpenAccess, b ?? {}));
  }

  @Post('guardians/:id/portal-revoke') @RequirePermission('school.parents.manage')
  revokeAccess(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.portal.revokeAccess(ctx, parse(zUuid, id), parse(Reason, b).reason);
  }

  // ---------------- Espace parent ----------------
  @Get('portal/children') @RequirePermission('school.portal.access')
  children(@Ctx() ctx: RequestContext) { return this.portal.children(ctx); }

  @Get('portal/children/:id') @RequirePermission('school.portal.access')
  child(@Ctx() ctx: RequestContext, @Param('id') id: string) { return this.portal.child(ctx, parse(zUuid, id)); }

  @Get('portal/children/:id/account') @RequirePermission('school.portal.access')
  account(@Ctx() ctx: RequestContext, @Param('id') id: string) { return this.portal.account(ctx, parse(zUuid, id)); }

  @Get('portal/children/:id/payments/:paymentId') @RequirePermission('school.portal.access')
  receipt(@Ctx() ctx: RequestContext, @Param('id') id: string, @Param('paymentId') pid: string) {
    return this.portal.receipt(ctx, parse(zUuid, id), parse(zUuid, pid));
  }

  @Get('portal/children/:id/reports/:pubId') @RequirePermission('school.portal.access')
  report(@Ctx() ctx: RequestContext, @Param('id') id: string, @Param('pubId') pubId: string) {
    return this.portal.report(ctx, parse(zUuid, id), parse(zUuid, pubId));
  }

  @Get('portal/announcements') @RequirePermission('school.portal.access')
  portalAnnouncements(@Ctx() ctx: RequestContext) { return this.portal.announcements(ctx); }

  // ---------------- Notifications (chacun les siennes) ----------------
  @Get('notifications')
  mine(@Ctx() ctx: RequestContext, @Query('unread') unread?: string, @Query('limit') limit?: string) {
    return this.notifications.mine(ctx, {
      unread: unread === '1' || unread === 'true',
      limit: limit ? parse(z.coerce.number().int().min(1).max(200), limit) : undefined,
    });
  }

  @Post('notifications/read')
  markRead(@Ctx() ctx: RequestContext, @Body() b: unknown) { return this.notifications.markRead(ctx, parse(MarkRead, b)); }

  // ---------------- Communiqués ----------------
  @Get('announcements') @RequirePermission('school.announcements.read')
  announcements(@Ctx() ctx: RequestContext) { return this.notifications.list(ctx); }

  @Get('announcements/preview') @RequirePermission('school.announcements.publish')
  preview(@Ctx() ctx: RequestContext, @Query('audience') audience: string, @Query('classId') classId?: string) {
    return this.notifications.preview(ctx, parse(AudienceSchema, audience), classId ? parse(zUuid, classId) : null);
  }

  @Post('announcements') @RequirePermission('school.announcements.publish')
  publish(@Ctx() ctx: RequestContext, @Body() b: unknown) { return this.notifications.publish(ctx, parse(AnnouncementSchema, b)); }

  @Post('announcements/:id/withdraw') @RequirePermission('school.announcements.publish')
  withdraw(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.notifications.withdraw(ctx, parse(zUuid, id), parse(Reason, b).reason);
  }
}

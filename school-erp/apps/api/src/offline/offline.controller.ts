import { Controller, Get } from '@nestjs/common';
import type { RequestContext } from '../common/context.js';
import { Ctx, TenantScope } from '../common/decorators.js';
import { OfflineService } from './offline.service.js';

@TenantScope()
@Controller('school/offline')
export class OfflineController {
  constructor(private readonly offline: OfflineService) {}

  /** Encaissement (school.payments.create) ou stock (school.stock.move) : contrôlé dans le service. */
  @Get('directory')
  directory(@Ctx() ctx: RequestContext) {
    return this.offline.directory(ctx);
  }
}

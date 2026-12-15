import { Controller, Get } from '@nestjs/common';
import { Public } from './common/decorators.js';
import { DbService } from './db/db.service.js';

@Controller('health')
export class HealthController {
  constructor(private readonly db: DbService) {}

  @Public()
  @Get()
  async health() {
    await this.db.tx({}, (c) => c.query('SELECT 1'));
    return { status: 'ok', time: new Date().toISOString() };
  }
}

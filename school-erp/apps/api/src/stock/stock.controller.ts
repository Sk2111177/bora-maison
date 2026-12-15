import { zOfflineAt } from '../common/offline.js';
import { Body, Controller, Get, Param, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import type { RequestContext } from '../common/context.js';
import { Ctx, RequirePermission, TenantScope } from '../common/decorators.js';
import { parse, zDate, zOptText, zUuid } from '../common/validation.js';
import { StockService } from './stock.service.js';

const Reason = z.object({ reason: z.string().trim().min(3).max(500) }).strict();
const zCode = z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{0,19}$/, 'Code : lettres majuscules, chiffres, _ -');
/** Quantité : nombre ≥ 0 (ou > 0), trois décimales au plus, transmise en texte à la base. */
const zQty = (positive: boolean) => z.number().min(0).max(1_000_000_000)
  .refine((v) => !positive || v > 0, 'Quantité positive')
  .refine((v) => Math.round(v * 1000) === v * 1000, 'Trois décimales au plus')
  .transform((v) => v.toFixed(3));
const zMoney = z.number().min(0).max(1_000_000_000).refine((v) => Math.round(v * 100) === v * 100, 'Deux décimales au plus').transform((v) => v.toFixed(2));

const ItemSchema = z.object({
  code: zCode,
  name: z.string().trim().min(2).max(120),
  category: zOptText(60),
  unit: z.string().trim().min(1).max(20),
  minQty: zQty(false).optional(),
  isActive: z.boolean().optional(),
  notes: zOptText(500),
}).strict();
const MovementSchema = z.object({
  itemId: zUuid,
  kind: z.enum(['in', 'out']),
  category: z.enum(['purchase', 'donation', 'return', 'issue', 'loss', 'other']),
  qty: zQty(true),
  movedOn: zDate.optional(),
  unitCost: zMoney.nullable().optional(),
  currency: z.enum(['USD', 'CDF']).nullable().optional(),
  party: zOptText(160),
  reference: zOptText(80),
  notes: zOptText(500),
  expenseId: zUuid.nullable().optional(),
  clientRef: zUuid.optional(),
  capturedOfflineAt: zOfflineAt.optional(),
}).strict().refine((x) => !x.capturedOfflineAt || (x.clientRef && x.movedOn), {
  message: 'Une saisie hors ligne porte une référence de soumission et une date', path: ['capturedOfflineAt'],
});
const JournalQuery = z.object({
  from: zDate.optional(), to: zDate.optional(), itemId: zUuid.optional(), kind: z.enum(['in', 'out', 'adjust', 'reversal']).optional(),
}).strict();
const CountSchema = z.object({ countedOn: zDate.optional(), notes: zOptText(500) }).strict();
const CountLines = z.object({
  lines: z.array(z.object({ itemId: zUuid, countedQty: zQty(false).nullable() }).strict()).max(2000),
}).strict();

function sendCsv(res: Response, r: { filename: string; csv: string }) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${r.filename}"`);
  res.send(r.csv);
}

@TenantScope()
@Controller('school/stock')
export class StockController {
  constructor(private readonly stock: StockService) {}

  @Get('items') @RequirePermission('school.stock.read')
  items(@Ctx() ctx: RequestContext, @Query('all') all?: string) { return this.stock.items(ctx, { includeInactive: all === '1' }); }

  @Post('items') @RequirePermission('school.stock.manage')
  createItem(@Ctx() ctx: RequestContext, @Body() b: unknown) { return this.stock.createItem(ctx, parse(ItemSchema, b)); }

  @Get('items.csv') @RequirePermission('school.stock.export')
  async levelsCsv(@Ctx() ctx: RequestContext, @Res() res: Response) { sendCsv(res, await this.stock.levelsCsv(ctx)); }

  @Get('items/:id') @RequirePermission('school.stock.read')
  item(@Ctx() ctx: RequestContext, @Param('id') id: string) { return this.stock.item(ctx, parse(zUuid, id)); }

  @Patch('items/:id') @RequirePermission('school.stock.manage')
  updateItem(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.stock.updateItem(ctx, parse(zUuid, id), parse(ItemSchema.omit({ code: true }).partial(), b));
  }

  @Post('movements') @RequirePermission('school.stock.move')
  move(@Ctx() ctx: RequestContext, @Body() b: unknown) { return this.stock.move(ctx, parse(MovementSchema, b)); }

  @Get('movements') @RequirePermission('school.stock.read')
  journal(@Ctx() ctx: RequestContext, @Query() q: unknown) { return this.stock.journal(ctx, parse(JournalQuery, q)); }

  @Get('movements.csv') @RequirePermission('school.stock.export')
  async journalCsv(@Ctx() ctx: RequestContext, @Query() q: unknown, @Res() res: Response) {
    sendCsv(res, await this.stock.journalCsv(ctx, parse(JournalQuery, q)));
  }

  @Post('movements/:id/reverse') @RequirePermission('school.stock.validate')
  reverse(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.stock.reverse(ctx, parse(zUuid, id), parse(Reason, b).reason);
  }

  @Get('counts') @RequirePermission('school.stock.read')
  counts(@Ctx() ctx: RequestContext) { return this.stock.counts(ctx); }

  @Post('counts') @RequirePermission('school.stock.count')
  createCount(@Ctx() ctx: RequestContext, @Body() b: unknown) { return this.stock.createCount(ctx, parse(CountSchema, b ?? {})); }

  @Get('counts/:id') @RequirePermission('school.stock.read')
  count(@Ctx() ctx: RequestContext, @Param('id') id: string) { return this.stock.count(ctx, parse(zUuid, id)); }

  @Put('counts/:id/lines') @RequirePermission('school.stock.count')
  saveLines(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.stock.saveCountLines(ctx, parse(zUuid, id), parse(CountLines, b).lines);
  }

  @Post('counts/:id/validate') @RequirePermission('school.stock.validate')
  validateCount(@Ctx() ctx: RequestContext, @Param('id') id: string) { return this.stock.validateCount(ctx, parse(zUuid, id)); }

  @Post('counts/:id/cancel') @RequirePermission('school.stock.count')
  cancelCount(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.stock.cancelCount(ctx, parse(zUuid, id), parse(Reason, b).reason);
  }
}

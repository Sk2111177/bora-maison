import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

export function parse<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
  const r = schema.safeParse(value);
  if (!r.success) {
    throw new BadRequestException({
      code: 'VALIDATION_ERROR',
      message: 'Données invalides',
      issues: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  return r.data;
}

export const zUuid = z.string().uuid();
export const zEmail = z.string().trim().toLowerCase().email().max(254);
export const zOptText = (max: number) =>
  z.string().trim().max(max).transform((v) => (v === '' ? null : v)).nullable().optional();

/** Date calendaire réelle (refuse 2030-02-30), bornée à des années plausibles. */
export const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date AAAA-MM-JJ').refine((d) => {
  const t = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d && d >= '1900-01-01' && d <= '2200-12-31';
}, 'Date invalide');

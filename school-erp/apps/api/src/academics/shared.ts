import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { DbClient } from '../db/db.service.js';

export const notFound = (what: string) => new NotFoundException({ code: 'NOT_FOUND', message: `${what} introuvable` });

export async function one<T = any>(c: DbClient, sql: string, params: unknown[], what: string): Promise<T> {
  const row = (await c.query(sql, params)).rows[0];
  if (!row) throw notFound(what);
  return row as T;
}

/** Vérifie qu'une année existe dans l'école courante et n'est pas clôturée. */
export async function openYear(c: DbClient, yearId: string) {
  const y = await one(c, `SELECT id, status, name, starts_on, ends_on FROM academic_years WHERE id = $1`, [yearId], 'Année scolaire');
  if (y.status === 'closed') throw new ConflictException({ code: 'YEAR_CLOSED', message: `L'année ${y.name} est clôturée` });
  return y;
}

export function requireReason(reason: string | undefined | null) {
  if (!reason || reason.trim().length < 3) throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'Motif obligatoire' });
}

export const STUDENT_COLUMNS = `s.id, s.matricule, s.last_name, s.post_name, s.first_name, s.gender, s.birth_date, s.status`;

export function fullName(s: { last_name: string; post_name?: string | null; first_name?: string | null }) {
  return [s.last_name, s.post_name, s.first_name].filter(Boolean).join(' ');
}

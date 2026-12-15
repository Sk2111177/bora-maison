import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Response } from 'express';
import type { AppRequest } from './context.js';

/**
 * Normalise toutes les erreurs : jamais de trace ni de message SQL brut
 * renvoyé au client. Les erreurs PostgreSQL connues sont traduites.
 */
@Catch()
export class AllErrorsFilter implements ExceptionFilter {
  private readonly log = new Logger('Errors');

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const req = host.switchToHttp().getRequest<AppRequest>();
    const requestId = req.requestId;

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      const payload = typeof body === 'string' ? { message: body } : (body as Record<string, unknown>);
      res.status(status).json({ statusCode: status, code: payload.code ?? httpCode(status), ...payload, requestId });
      return;
    }

    const pgErr = exception as { code?: string; constraint?: string; hint?: string };
    const mapped = pgErr && typeof pgErr.code === 'string'
      ? ((pgErr.hint && HINTS[pgErr.hint]) || mapPg(pgErr.code))
      : null;
    if (mapped) {
      res.status(mapped.status).json({ statusCode: mapped.status, code: mapped.code, message: mapped.message, requestId });
      return;
    }

    this.log.error(`[${requestId}] ${(exception as Error)?.stack ?? exception}`);
    res.status(500).json({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'Erreur interne', requestId });
  }
}

/** Erreurs métier levées par la base (HINT des exceptions PL/pgSQL). */
const HINTS: Record<string, { status: number; code: string; message: string }> = {
  YEAR_CLOSED: { status: 409, code: 'YEAR_CLOSED', message: "L'année scolaire est clôturée" },
  PERIOD_LOCKED: { status: 409, code: 'PERIOD_LOCKED', message: 'Cette date se trouve dans une période comptable clôturée' },
  NO_TREASURY_ACCOUNT: { status: 409, code: 'NO_TREASURY_ACCOUNT', message: 'Aucune caisse active pour ce mode de paiement et cette devise : créez-la dans le plan comptable.' },
  MISSING_ACCOUNT: { status: 409, code: 'MISSING_ACCOUNT', message: 'Un compte système manque dans le plan comptable' },
  UNBALANCED: { status: 400, code: 'UNBALANCED', message: "L'écriture n'est pas équilibrée (débit ≠ crédit)" },
  CURRENCY_MISMATCH: { status: 400, code: 'CURRENCY_MISMATCH', message: "La devise ne correspond pas à celle de la caisse" },
  BASE_CURRENCY_LOCKED: { status: 409, code: 'BASE_CURRENCY_LOCKED', message: 'La devise de référence ne peut plus changer : des paiements ou écritures existent déjà.' },
  PAY_CURRENCY_LOCKED: { status: 409, code: 'PAY_CURRENCY_LOCKED', message: 'La devise de paie ne peut plus changer : des éléments de salaire existent déjà.' },
  PAYSLIP_INCONSISTENT: { status: 409, code: 'PAYSLIP_INCONSISTENT', message: 'Bulletins incohérents : recalculez la paie avant de la valider.' },
  GRADES_EXIST: { status: 409, code: 'GRADES_EXIST', message: 'Des cotes existent déjà : cet élément ne peut plus être modifié.' },
  SCHEME_MISMATCH: { status: 409, code: 'SCHEME_MISMATCH', message: "Cette période n'appartient pas au barème de la classe." },
  SHEET_STATE: { status: 409, code: 'SHEET_STATE', message: "Cette action n'est pas possible dans l'état actuel de la fiche." },
  SHEET_INCOMPLETE: { status: 409, code: 'SHEET_INCOMPLETE', message: 'Fiche incomplète : chaque élève doit avoir une cote ou une absence.' },
  SHEET_LOCKED: { status: 409, code: 'SHEET_LOCKED', message: 'Fiche remise ou validée : les cotes ne peuvent plus être modifiées.' },
  PERIOD_NOT_OPEN: { status: 409, code: 'PERIOD_NOT_OPEN', message: "La période n'est pas ouverte à la saisie." },
  SCORE_ABOVE_MAX: { status: 400, code: 'SCORE_ABOVE_MAX', message: 'Une cote dépasse le maximum du cours pour cette période.' },
  NOT_IN_CLASS: { status: 400, code: 'NOT_IN_CLASS', message: "L'élève n'est pas inscrit dans cette classe." },
  PUBLISHED: { status: 409, code: 'PUBLISHED', message: 'Un bulletin publié couvre cette période : annulez d’abord la publication.' },
  NOT_READY: { status: 409, code: 'NOT_READY', message: 'Toutes les fiches de cotes des périodes concernées doivent être validées.' },
  REASON_REQUIRED: { status: 400, code: 'REASON_REQUIRED', message: 'Motif obligatoire' },
  ANNOUNCEMENT_IMMUTABLE: { status: 409, code: 'ANNOUNCEMENT_IMMUTABLE', message: 'Un communiqué publié ne se modifie pas : retirez-le et publiez-en un nouveau.' },
  ALREADY_WITHDRAWN: { status: 409, code: 'ALREADY_WITHDRAWN', message: 'Ce communiqué est déjà retiré.' },
  ITEM_INACTIVE: { status: 409, code: 'ITEM_INACTIVE', message: 'Cet article est désactivé.' },
  NOT_REVERSIBLE: { status: 409, code: 'NOT_REVERSIBLE', message: 'Seules les entrées et les sorties peuvent être annulées (un écart d’inventaire se corrige par un nouvel inventaire).' },
  SELF_REVERSAL_FORBIDDEN: { status: 403, code: 'SELF_REVERSAL_FORBIDDEN', message: 'Un mouvement est annulé par une autre personne que celle qui l’a saisi.' },
  SELF_VALIDATE_FORBIDDEN: { status: 403, code: 'SELF_VALIDATE_FORBIDDEN', message: 'Vous ne pouvez pas valider ce que vous avez vous-même saisi.' },
  COUNT_STATE: { status: 409, code: 'COUNT_STATE', message: 'Cet inventaire est déjà validé ou annulé.' },
  STOCK_INSUFFICIENT: { status: 409, code: 'STOCK_INSUFFICIENT', message: 'Stock insuffisant pour cette sortie.' },
  NOT_POSTED: { status: 500, code: 'NOT_POSTED', message: "Opération refusée : l'écriture comptable correspondante manque" },
};

function mapPg(code: string) {
  switch (code) {
    case '42501': return { status: 403, code: 'FORBIDDEN', message: 'Opération non autorisée' };
    case '23505': return { status: 409, code: 'CONFLICT', message: 'Cet élément existe déjà' };
    case '23503': return { status: 400, code: 'INVALID_REFERENCE', message: 'Référence invalide' };
    case '23514': return { status: 400, code: 'CONSTRAINT_VIOLATION', message: 'Valeur non conforme' };
    case '23P01': return { status: 409, code: 'OVERLAP', message: 'Chevauchement avec un élément existant' };
    case '22P02': return { status: 400, code: 'INVALID_INPUT', message: 'Format invalide' };
    default: return null;
  }
}

function httpCode(status: number): string {
  return ({ 400: 'BAD_REQUEST', 401: 'UNAUTHENTICATED', 403: 'FORBIDDEN', 404: 'NOT_FOUND', 409: 'CONFLICT', 429: 'TOO_MANY_REQUESTS' } as Record<number, string>)[status] ?? 'ERROR';
}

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
      ? (pgErr.hint === 'YEAR_CLOSED'
          ? { status: 409, code: 'YEAR_CLOSED', message: "L'année scolaire est clôturée" }
          : mapPg(pgErr.code))
      : null;
    if (mapped) {
      res.status(mapped.status).json({ statusCode: mapped.status, code: mapped.code, message: mapped.message, requestId });
      return;
    }

    this.log.error(`[${requestId}] ${(exception as Error)?.stack ?? exception}`);
    res.status(500).json({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'Erreur interne', requestId });
  }
}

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

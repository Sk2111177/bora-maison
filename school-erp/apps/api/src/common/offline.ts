import { BadRequestException, ConflictException } from '@nestjs/common';
import { z } from 'zod';
import type { DbClient } from '../db/db.service.js';

/** Une saisie hors ligne doit être synchronisée dans ce délai, sinon elle est refusée. */
export const OFFLINE_MAX_DAYS = 7;
/** Tolérance sur l'horloge de l'appareil. */
const CLOCK_SKEW_MINUTES = 10;

/** Heure de saisie déclarée par l'appareil (ISO 8601 avec fuseau). */
export const zOfflineAt = z.string().datetime({ offset: true });

/**
 * Contrôle d'une saisie hors ligne au moment de sa synchronisation. L'heure
 * de l'appareil n'est qu'une déclaration : elle ne peut être ni dans le
 * futur, ni plus ancienne que OFFLINE_MAX_DAYS jours (horloge du serveur).
 * Elle est conservée pour la traçabilité ; l'opération n'existe (et n'est
 * encaissée) qu'à partir de son enregistrement par le serveur.
 */
export async function checkOfflineCapture(c: DbClient, capturedAt: string | undefined): Promise<string | null> {
  if (!capturedAt) return null;
  const r = (await c.query(
    `SELECT $1::timestamptz > now() + make_interval(mins => $2) AS future,
            $1::timestamptz < now() - make_interval(days => $3) AS too_old,
            to_char($1::timestamptz AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS at`,
    [capturedAt, CLOCK_SKEW_MINUTES, OFFLINE_MAX_DAYS])).rows[0];
  if (r.future) {
    throw new BadRequestException({ code: 'OFFLINE_CLOCK', message: 'Heure de saisie dans le futur : vérifiez la date et l’heure de l’appareil' });
  }
  if (r.too_old) {
    throw new ConflictException({
      code: 'OFFLINE_TOO_OLD',
      message: `Saisie hors ligne de plus de ${OFFLINE_MAX_DAYS} jours : elle n'est pas enregistrée. Ressaisissez l'opération après vérification.`,
    });
  }
  return r.at as string;
}

import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import pg from 'pg';
import { CONFIG, type AppConfig } from '../config.js';

export type DbClient = pg.PoolClient;

// Les dates SQL (type date, OID 1082) restent des chaînes AAAA-MM-JJ :
// aucune conversion de fuseau horaire ne peut décaler une date de naissance.
pg.types.setTypeParser(1082, (v) => v);

/**
 * Contexte de sécurité d'une transaction. Il est posé par SET LOCAL
 * (set_config(..., true)) au début de CHAQUE transaction : il disparaît
 * au COMMIT/ROLLBACK, donc aucune fuite d'une requête à l'autre via le pool.
 */
export interface DbContext {
  userId?: string | null;
  tenantId?: string | null;
  scope?: 'tenant' | 'platform' | 'user' | 'public';
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class DbService implements OnModuleDestroy {
  readonly pool: pg.Pool;

  constructor(@Inject(CONFIG) config: AppConfig) {
    this.pool = new pg.Pool({
      connectionString: config.DATABASE_URL,
      max: config.DATABASE_POOL_MAX,
      application_name: 'school-erp-api',
      statement_timeout: 30_000,
      idle_in_transaction_session_timeout: 60_000,
    });
  }

  async onModuleDestroy() {
    await this.pool.end();
  }

  /** Exécute fn dans une transaction SQL portant le contexte de sécurité. */
  async tx<T>(ctx: DbContext, fn: (c: DbClient) => Promise<T>): Promise<T> {
    for (const id of [ctx.userId, ctx.tenantId]) {
      if (id != null && !UUID_RE.test(id)) throw new Error('invalid context identifier');
    }
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `SELECT set_config('app.user_id', $1, true),
                set_config('app.tenant_id', $2, true),
                set_config('app.scope', $3, true)`,
        [ctx.userId ?? '', ctx.tenantId ?? '', ctx.scope ?? 'public'],
      );
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }
}

export function isUuid(v: unknown): v is string {
  return typeof v === 'string' && UUID_RE.test(v);
}

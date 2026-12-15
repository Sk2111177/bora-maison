import type { DbClient } from '../db/db.service.js';
import type { RequestContext } from './context.js';

export interface AuditEntry {
  action: string;
  entityType?: string;
  entityId?: string | null;
  reason?: string | null;
  details?: Record<string, unknown>;
  /** Par défaut : l'école du contexte (si périmètre école). */
  tenantId?: string | null;
  scope?: 'tenant' | 'platform' | 'support' | 'system';
}

/**
 * Écrit dans le journal d'audit DANS la même transaction que l'opération :
 * soit les deux sont enregistrés, soit aucun.
 */
export async function audit(c: DbClient, ctx: RequestContext, e: AuditEntry): Promise<void> {
  const scope = e.scope ?? (ctx.supportSessionId ? 'support' : ctx.scope === 'platform' ? 'platform' : 'tenant');
  const tenantId = e.tenantId !== undefined ? e.tenantId : ctx.scope === 'tenant' ? ctx.tenantId : null;
  const details = { ...(e.details ?? {}), ...(ctx.supportSessionId ? { support_session_id: ctx.supportSessionId } : {}) };
  await c.query(
    `INSERT INTO audit_log(tenant_id, actor_user_id, scope, action, entity_type, entity_id, reason, details, ip, user_agent, request_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [tenantId ?? null, ctx.userId, scope, e.action, e.entityType ?? null, e.entityId ?? null, e.reason ?? null,
     JSON.stringify(details), ctx.ip, ctx.userAgent?.slice(0, 500) ?? null, ctx.requestId],
  );
}

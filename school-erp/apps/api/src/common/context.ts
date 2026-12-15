import type { Request } from 'express';

export type Scope = 'public' | 'user' | 'tenant' | 'platform';

/** Identité et autorisations établies par le serveur pour la requête en cours. */
export interface RequestContext {
  requestId: string;
  ip: string | null;
  userAgent: string | null;
  userId: string;
  sessionId: string;
  email: string;
  fullName: string;
  mfaEnabled: boolean;
  mfaVerified: boolean;
  isPlatformUser: boolean;
  scope: Scope;
  /** Renseigné uniquement après vérification de l'appartenance (périmètre école). */
  tenantId?: string;
  tenantStatus?: string;
  membershipId?: string;
  /** Accès support plateforme (lecture seule) au lieu d'une appartenance. */
  supportSessionId?: string;
  /** L'école exige la MFA pour ce compte sensible et la session n'est pas vérifiée. */
  mfaBlocked?: boolean;
  permissions: Set<string>;
}

export interface AppRequest extends Request {
  ctx?: RequestContext;
  requestId?: string;
}

export function dbCtx(ctx: RequestContext) {
  return {
    userId: ctx.userId,
    tenantId: ctx.scope === 'tenant' ? ctx.tenantId : null,
    scope: ctx.scope,
  } as const;
}

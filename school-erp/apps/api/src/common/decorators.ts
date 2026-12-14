import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { AppRequest, RequestContext, Scope } from './context.js';

export const SCOPE_KEY = 'erp:scope';
export const PERMISSION_KEY = 'erp:permission';

/** Route accessible sans session. */
export const Public = () => SetMetadata(SCOPE_KEY, 'public' satisfies Scope);
/** Route accessible à tout utilisateur connecté (son propre compte). */
export const UserScope = () => SetMetadata(SCOPE_KEY, 'user' satisfies Scope);
/** Route de l'espace école : en-tête X-Tenant-Id obligatoire, appartenance vérifiée. */
export const TenantScope = () => SetMetadata(SCOPE_KEY, 'tenant' satisfies Scope);
/** Route de l'administration centrale : rôle plateforme + MFA obligatoires. */
export const PlatformScope = () => SetMetadata(SCOPE_KEY, 'platform' satisfies Scope);
/** Permission exigée (ex. "school.users.create"). */
export const RequirePermission = (code: string) => SetMetadata(PERMISSION_KEY, code);

export const Ctx = createParamDecorator((_: unknown, ec: ExecutionContext): RequestContext => {
  const req = ec.switchToHttp().getRequest<AppRequest>();
  if (!req.ctx) throw new Error('request context missing');
  return req.ctx;
});

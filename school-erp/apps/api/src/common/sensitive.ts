/**
 * Comptes « sensibles » (cahier des charges : MFA pour les comptes
 * sensibles) : ceux qui peuvent faire bouger l'argent, la paie, les
 * utilisateurs et les droits, ou valider / annuler une opération.
 * Calculé sur les permissions effectives : un rôle personnalisé est
 * couvert de la même manière qu'un rôle système.
 */
const SENSITIVE_DOMAINS = new Set([
  'payments', 'fees', 'expenses', 'accounting', 'treasury', 'payroll', 'hr', 'rates', 'users', 'roles', 'profile', 'data',
]);
const SENSITIVE_ACTIONS = new Set(['validate', 'cancel']);

export function isSensitivePermission(code: string): boolean {
  const [scope, domain, action] = code.split('.');
  if (scope !== 'school' || !domain || !action) return false;
  return SENSITIVE_ACTIONS.has(action) || (SENSITIVE_DOMAINS.has(domain) && action !== 'read');
}

export function hasSensitivePermission(perms: Iterable<string>): boolean {
  for (const p of perms) if (isSensitivePermission(p)) return true;
  return false;
}

'use client';

/** Erreur API normalisée (code + message en français fournis par le serveur). */
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public body?: any) {
    super(message);
  }
}

let csrfToken = '';
export function setCsrf(token: string) {
  csrfToken = token;
}

export interface CallOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  tenantId?: string;
}

/**
 * Appel de l'API. L'identifiant d'école envoyé n'est qu'une intention :
 * le serveur vérifie l'appartenance à chaque requête.
 */
export async function api<T = any>(path: string, opts: CallOptions = {}): Promise<T> {
  const method = opts.method ?? 'GET';
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET' && csrfToken) headers['x-csrf-token'] = csrfToken;
  if (opts.tenantId) headers['x-tenant-id'] = opts.tenantId;
  const res = await fetch(`/api/v1${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    if (res.status === 401 && typeof window !== 'undefined' && !path.startsWith('/auth/login')) {
      const next = encodeURIComponent(window.location.pathname);
      // Pages publiques (connexion, vérification d'un reçu) : pas de redirection.
      if (!/^\/(login|verifier)(\/|$)/.test(window.location.pathname)) window.location.href = `/login?next=${next}`;
    }
    const detail = data?.issues?.map((i: any) => `${i.path}: ${i.message}`).join(' · ');
    throw new ApiError(res.status, data?.code ?? 'ERROR', [data?.message ?? 'Erreur', detail].filter(Boolean).join(' — '), data);
  }
  return data as T;
}

export async function download(path: string, tenantId?: string) {
  const res = await fetch(`/api/v1${path}`, { headers: tenantId ? { 'x-tenant-id': tenantId } : {}, credentials: 'same-origin' });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(res.status, data.code ?? 'ERROR', data.message ?? 'Erreur');
  }
  const blob = await res.blob();
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'export.json';
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export interface Me {
  user: { id: string; email: string; fullName: string; mfaEnabled: boolean };
  session: { id: string; mfaVerified: boolean };
  csrfToken: string;
  tenants: { id: string; slug: string; name: string; logo_url: string | null; status: string; base_currency: string; title: string | null }[];
  platform: { roles: { code: string; name: string }[]; mfaRequired: boolean; accessible: boolean };
}

export async function loadMe(): Promise<Me> {
  const me = await api<Me>('/auth/me');
  setCsrf(me.csrfToken);
  return me;
}

export const STATUS_LABELS: Record<string, string> = {
  trial: 'Essai', active: 'Actif', past_due: 'En attente de paiement',
  suspended: 'Suspendu', expired: 'Expiré', cancelled: 'Résilié',
};

export function fmtDate(v: string | null | undefined, withTime = true) {
  if (!v) return '—';
  return new Date(v).toLocaleString('fr-FR', withTime
    ? { dateStyle: 'short', timeStyle: 'short' }
    : { dateStyle: 'medium' });
}

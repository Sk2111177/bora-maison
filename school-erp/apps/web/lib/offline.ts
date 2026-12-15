'use client';

/**
 * Saisie hors ligne : coffre chiffré sur l'appareil et file de synchronisation.
 *
 * - Stockage : IndexedDB, chaque enregistrement chiffré en AES-GCM 256 avec
 *   une clé propre à l'utilisateur, générée sur l'appareil et NON
 *   exportable (le JavaScript peut s'en servir, jamais la lire).
 * - Contenu minimal : liste des élèves (sans montant) et des articles (sans
 *   quantité), opérations saisies. Aucune réponse de l'API n'est mise en
 *   cache par le service worker.
 * - Une opération hors ligne n'est PAS encaissée : elle porte une référence
 *   de soumission (clientRef) et n'existe côté serveur qu'après confirmation.
 *   Renvoyer la même opération ne la duplique jamais (idempotence serveur).
 * - Déconnexion : tout ce qui concerne l'utilisateur est effacé.
 */
import { api, ApiError } from './api';

const DB_NAME = 'school-erp-offline';
const LAST_USER = 'erp_offline_user';

export interface DirectoryStudent { id: string; matricule: string; last_name: string; post_name: string | null; first_name: string | null; class_name: string }
export interface DirectoryItem { id: string; code: string; name: string; unit: string }
export interface Directory {
  school: { id: string; name: string; base_currency: string; today: string; timezone: string };
  generatedAt: string;
  maxOfflineDays: number;
  can: { payments: boolean; stock: boolean };
  students: DirectoryStudent[];
  items: DirectoryItem[];
}

export type OpStatus = 'pending' | 'confirmed' | 'rejected';
export interface OfflineOp {
  clientRef: string;
  tenantId: string;
  kind: 'payment' | 'stock';
  capturedAt: string;
  label: string;
  /** Corps de la requête, sans clientRef ni capturedOfflineAt (ajoutés à l'envoi). */
  body: Record<string, unknown>;
  status: OpStatus;
  attempts: number;
  error?: { code: string; message: string } | null;
  result?: { id: string; receiptNo?: string; replayed?: boolean } | null;
  syncedAt?: string | null;
}

interface Sealed { iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer }

// ---------------------------------------------------------------- IndexedDB
function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('keys');
      r.result.createObjectStore('vault');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function run<T>(store: 'keys' | 'vault', mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

const range = (prefix: string) => IDBKeyRange.bound(prefix, `${prefix}￿`);

// ---------------------------------------------------------------- Chiffrement
async function userKey(userId: string): Promise<CryptoKey> {
  const existing = await run<CryptoKey | undefined>('keys', 'readonly', (s) => s.get(userId));
  if (existing) return existing;
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  await run('keys', 'readwrite', (s) => s.put(key, userId));
  return key;
}

async function seal(userId: string, value: unknown): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(userId) },
    await userKey(userId), new TextEncoder().encode(JSON.stringify(value)));
  return { iv, data };
}

async function open<T>(userId: string, s: Sealed): Promise<T | null> {
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: s.iv, additionalData: new TextEncoder().encode(userId) },
      await userKey(userId), s.data);
    return JSON.parse(new TextDecoder().decode(plain)) as T;
  } catch {
    return null; // clé effacée ou donnée altérée : illisible, ignorée
  }
}

async function putSealed(userId: string, key: string, value: unknown) {
  const sealed = await seal(userId, value);
  await run('vault', 'readwrite', (s) => s.put(sealed, key));
}

async function listSealed<T>(userId: string, prefix: string): Promise<T[]> {
  const rows = await run<Sealed[]>('vault', 'readonly', (s) => s.getAll(range(prefix)));
  const out: T[] = [];
  for (const r of rows) {
    const v = await open<T>(userId, r);
    if (v !== null) out.push(v);
  }
  return out;
}

// ---------------------------------------------------------------- API du coffre
export const offlineSupported = () =>
  typeof window !== 'undefined' && 'indexedDB' in window && !!window.crypto?.subtle;

export function rememberUser(u: { id: string; fullName: string }) {
  localStorage.setItem(LAST_USER, JSON.stringify({ id: u.id, fullName: u.fullName }));
}
export function lastUser(): { id: string; fullName: string } | null {
  try { return JSON.parse(localStorage.getItem(LAST_USER) ?? 'null'); } catch { return null; }
}

const dirKey = (u: string, t: string) => `${u}:dir:${t}`;
const opKey = (u: string, t: string, ref: string) => `${u}:op:${t}:${ref}`;

export const saveDirectory = (userId: string, tenantId: string, d: Directory) => putSealed(userId, dirKey(userId, tenantId), d);
export const listDirectories = (userId: string) => listSealed<Directory>(userId, `${userId}:dir:`);

export function directoryExpired(d: Directory, now = Date.now()) {
  return Date.parse(d.generatedAt) + d.maxOfflineDays * 86_400_000 < now;
}

export async function listOps(userId: string, tenantId?: string): Promise<OfflineOp[]> {
  const ops = await listSealed<OfflineOp>(userId, tenantId ? `${userId}:op:${tenantId}:` : `${userId}:op:`);
  return ops.sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
}

export async function addOp(userId: string, op: Omit<OfflineOp, 'status' | 'attempts' | 'capturedAt' | 'clientRef'>) {
  const full: OfflineOp = { ...op, clientRef: crypto.randomUUID(), capturedAt: new Date().toISOString(), status: 'pending', attempts: 0 };
  await putSealed(userId, opKey(userId, op.tenantId, full.clientRef), full);
  return full;
}

const saveOp = (userId: string, op: OfflineOp) => putSealed(userId, opKey(userId, op.tenantId, op.clientRef), op);

/** Retire de l'appareil une opération refusée ou déjà confirmée (jamais une opération en attente). */
export async function removeOp(userId: string, op: OfflineOp) {
  if (op.status === 'pending') throw new Error('Une opération en attente ne peut pas être retirée');
  await run('vault', 'readwrite', (s) => s.delete(opKey(userId, op.tenantId, op.clientRef)));
}

export async function pendingCount(userId: string) {
  return (await listOps(userId)).filter((o) => o.status === 'pending').length;
}

/** Efface tout ce qui concerne l'utilisateur sur cet appareil (déconnexion). */
export async function purgeUser(userId: string) {
  if (!offlineSupported()) return;
  await run('vault', 'readwrite', (s) => s.delete(range(`${userId}:`)));
  await run('keys', 'readwrite', (s) => s.delete(userId));
  if (lastUser()?.id === userId) localStorage.removeItem(LAST_USER);
}

// ---------------------------------------------------------------- Synchronisation
export interface SyncReport { sent: number; confirmed: number; rejected: number; stopped?: string }

/** Erreurs qui arrêtent la synchronisation sans juger l'opération (on réessaiera). */
const STOP_CODES = new Set(['SCHOOL_MFA_REQUIRED', 'TENANT_ACCESS_DENIED', 'UNAUTHENTICATED', 'SESSION_EXPIRED', 'CSRF_INVALID', 'RATE_LIMITED']);

let running: Promise<SyncReport> | null = null;

/**
 * Envoie les opérations en attente, dans l'ordre de saisie, une par une.
 * Une seule synchronisation à la fois sur l'appareil.
 */
export function syncPending(userId: string): Promise<SyncReport> {
  running ??= (async () => {
    const report: SyncReport = { sent: 0, confirmed: 0, rejected: 0 };
    for (const op of (await listOps(userId)).filter((o) => o.status === 'pending')) {
      const path = op.kind === 'payment' ? '/school/payments' : '/school/stock/movements';
      op.attempts += 1;
      report.sent += 1;
      try {
        const r = await api<any>(path, {
          method: 'POST', tenantId: op.tenantId,
          body: { ...op.body, clientRef: op.clientRef, capturedOfflineAt: op.capturedAt },
        });
        op.status = 'confirmed';
        op.error = null;
        op.syncedAt = new Date().toISOString();
        op.result = op.kind === 'payment'
          ? { id: r.payment.id, receiptNo: r.payment.receipt_no, replayed: r.replayed }
          : { id: r.id, replayed: r.replayed };
        report.confirmed += 1;
        await saveOp(userId, op);
      } catch (e) {
        if (!(e instanceof ApiError)) {
          // Réseau coupé ou serveur injoignable : rien n'est perdu, on réessaiera.
          await saveOp(userId, op);
          report.stopped = 'Connexion impossible avec le serveur';
          break;
        }
        if (e.status >= 500 || e.status === 429 || e.status === 401 || STOP_CODES.has(e.code)) {
          op.error = { code: e.code, message: e.message };
          await saveOp(userId, op);
          report.stopped = e.message;
          break;
        }
        // Refus métier (montant supérieur au reste à payer, saisie trop ancienne, stock insuffisant…) :
        // l'opération n'est PAS enregistrée ; elle reste visible pour être corrigée et ressaisie.
        op.status = 'rejected';
        op.error = { code: e.code, message: e.message };
        op.syncedAt = new Date().toISOString();
        report.rejected += 1;
        await saveOp(userId, op);
      }
    }
    return report;
  })().finally(() => { running = null; });
  return running;
}

'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Spinner } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { Pill } from '@/lib/academics';
import { useSchool } from '@/lib/school';

interface Notification { id: string; kind: string; title: string; body: string | null; link: string | null; created_at: string; read_at: string | null }

const KIND: Record<string, { label: string; tone: 'green' | 'red' | 'blue' | 'amber' | 'slate' }> = {
  payment: { label: 'Paiement', tone: 'green' },
  payment_cancelled: { label: 'Paiement annulé', tone: 'red' },
  report: { label: 'Bulletin', tone: 'blue' },
  report_cancelled: { label: 'Bulletin retiré', tone: 'amber' },
  announcement: { label: 'Communiqué', tone: 'slate' },
  stock_alert: { label: 'Stock bas', tone: 'amber' },
};

/** Mes notifications : seules les siennes sont visibles (garanti par la base). */
export default function NotificationsPage() {
  const { ctx } = useSchool();
  const t = ctx.tenant.id;
  const router = useRouter();
  const [d, setD] = useState<{ items: Notification[]; unread: number } | null>(null);
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api<{ items: Notification[]; unread: number }>(`/school/notifications?limit=100${onlyUnread ? '&unread=1' : ''}`, { tenantId: t })
      .then(setD).catch((e) => setError(e.message));
  }, [t, onlyUnread]);
  useEffect(load, [load]);

  async function markAll() {
    try { await api('/school/notifications/read', { method: 'POST', tenantId: t, body: { all: true } }); load(); } catch (e) { setError((e as Error).message); }
  }
  async function open(n: Notification) {
    if (!n.read_at && !ctx.readOnly) await api('/school/notifications/read', { method: 'POST', tenantId: t, body: { ids: [n.id] } }).catch(() => undefined);
    if (n.link) router.push(`/ecole/${t}/${n.link}`); else load();
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Notifications</h1>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={onlyUnread} onChange={(e) => setOnlyUnread(e.target.checked)} /> Non lues seulement</label>
          {!ctx.readOnly && d && d.unread > 0 && <Button variant="secondary" onClick={markAll}>Tout marquer comme lu</Button>}
        </div>
      </div>
      {error && <Alert>{error}</Alert>}
      {!d ? <Spinner /> : (
        <Card>
          {d.items.length === 0 ? <p className="text-sm text-slate-600">Aucune notification.</p> : (
            <ul className="-my-3 divide-y divide-slate-100">
              {d.items.map((n) => (
                <li key={n.id}>
                  <button onClick={() => open(n)} className={`flex w-full flex-col gap-1 py-3 text-left hover:bg-slate-50 ${n.read_at ? 'text-slate-600' : ''}`}>
                    <div className="flex flex-wrap items-center gap-2">
                      {!n.read_at && <span className="h-2 w-2 rounded-full bg-brand-600" aria-label="Non lue" />}
                      <Pill tone={KIND[n.kind]?.tone ?? 'slate'}>{KIND[n.kind]?.label ?? n.kind}</Pill>
                      <span className={n.read_at ? '' : 'font-semibold'}>{n.title}</span>
                      <span className="ml-auto text-xs text-slate-500">{fmtDate(n.created_at)}</span>
                    </div>
                    {n.body && <div className="whitespace-pre-line text-sm text-slate-600">{n.body}</div>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
      <p className="text-xs text-slate-500">Notifications dans l’application uniquement : aucun SMS ni e-mail n’est envoyé pour l’instant.</p>
    </>
  );
}

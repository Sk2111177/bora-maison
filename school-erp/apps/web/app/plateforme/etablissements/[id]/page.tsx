'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, Card, Field, Input, Select, Spinner, StatusBadge } from '@/components/ui';
import { api, download, fmtDate, STATUS_LABELS } from '@/lib/api';

export default function TenantDetail() {
  const { id } = useParams<{ id: string }>();
  const [t, setT] = useState<any>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const load = useCallback(() => {
    api(`/platform/tenants/${id}`).then(setT).catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, [id]);
  useEffect(load, [load]);

  async function run(fn: () => Promise<unknown>, ok: string) {
    setMsg(null);
    try {
      await fn();
      setMsg({ kind: 'success', text: ok });
      load();
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    }
  }

  function changeStatus(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    void run(() => api(`/platform/tenants/${id}/status`, { method: 'POST', body: { status: f.status, reason: f.reason } }), 'Statut modifié.');
  }

  function openSupport(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    void run(() => api(`/platform/tenants/${id}/support-sessions`, { method: 'POST', body: { reason: f.reason, minutes: Number(f.minutes) } }),
      'Accès support ouvert (lecture seule). Il est visible dans le journal de l\'établissement.');
  }

  function exportData() {
    const reason = window.prompt("Motif de l'export (10 caractères minimum, enregistré dans l'audit) :");
    if (!reason) return;
    download(`/platform/tenants/${id}/export?reason=${encodeURIComponent(reason)}`).catch((e) => setMsg({ kind: 'error', text: e.message }));
  }

  if (!t) return msg ? <Alert>{msg.text}</Alert> : <Spinner />;
  const activeSupport = t.support_sessions.find((s: any) => !s.revoked_at && new Date(s.expires_at) > new Date());

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/plateforme" className="text-sm text-slate-500 hover:underline">← Établissements</Link>
        <h1 className="text-2xl font-semibold">{t.name}</h1>
        <StatusBadge status={t.status} />
      </div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Fiche">
          <dl className="grid grid-cols-[10rem_1fr] gap-y-2 text-sm">
            <dt className="text-slate-500">Identifiant</dt><dd>{t.slug}</dd>
            <dt className="text-slate-500">Devise principale</dt><dd>{t.base_currency}</dd>
            <dt className="text-slate-500">Ville / pays</dt><dd>{[t.city, t.country].filter(Boolean).join(', ')}</dd>
            <dt className="text-slate-500">Contact</dt><dd>{[t.email, t.phone].filter(Boolean).join(' · ') || '—'}</dd>
            <dt className="text-slate-500">Membres actifs</dt><dd>{t.stats.active_members}</dd>
            <dt className="text-slate-500">Fin d'essai</dt><dd>{fmtDate(t.trial_ends_at, false)}</dd>
            <dt className="text-slate-500">Motif du statut</dt><dd>{t.status_reason ?? '—'}</dd>
            <dt className="text-slate-500">Créé le</dt><dd>{fmtDate(t.created_at)}</dd>
          </dl>
          <Button variant="secondary" className="mt-4" onClick={exportData}>Exporter les données</Button>
        </Card>
        <Card title="Statut de l'abonnement">
          <p className="mb-3 text-sm text-slate-600">Une suspension ne supprime aucune donnée : l'établissement garde la consultation et l'export, sans modification possible.</p>
          <form onSubmit={changeStatus} className="space-y-3">
            <Field label="Nouveau statut">
              <Select name="status" defaultValue={t.status}>{Object.entries(STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
            </Field>
            <Field label="Motif (obligatoire)"><Input name="reason" required minLength={10} /></Field>
            <Button>Appliquer</Button>
          </form>
        </Card>
        <Card title="Accès support">
          {activeSupport ? (
            <div className="space-y-3 text-sm">
              <Alert kind="info">Accès ouvert jusqu'à {fmtDate(activeSupport.expires_at)} — motif : {activeSupport.reason}</Alert>
              <div className="flex gap-2">
                <Link href={`/ecole/${id}`}><Button>Consulter l'établissement</Button></Link>
                <Button variant="secondary" onClick={() => run(() => api(`/platform/support-sessions/${activeSupport.id}`, { method: 'DELETE' }), 'Accès support fermé.')}>Fermer l'accès</Button>
              </div>
            </div>
          ) : (
            <form onSubmit={openSupport} className="space-y-3">
              <p className="text-sm text-slate-600">Accès en lecture seule, limité dans le temps, motivé et visible par l'établissement.</p>
              <Field label="Motif (ticket, demande du client…)"><Input name="reason" required minLength={10} /></Field>
              <Field label="Durée"><Select name="minutes" defaultValue="60"><option value="15">15 min</option><option value="60">1 h</option><option value="240">4 h</option></Select></Field>
              <Button>Ouvrir un accès support</Button>
            </form>
          )}
        </Card>
        <Card title="Historique des accès support">
          <ul className="divide-y divide-slate-100 text-sm">
            {t.support_sessions.length === 0 && <li className="py-2 text-slate-500">Aucun.</li>}
            {t.support_sessions.map((s: any) => (
              <li key={s.id} className="py-2"><div className="font-medium">{s.staff_name} — {fmtDate(s.created_at)}</div><div className="text-slate-600">{s.reason}</div></li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}

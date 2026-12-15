'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, Card, Field, Input, Select, Spinner } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { Pill, type ClassRow } from '@/lib/academics';
import { AUDIENCES } from '@/lib/parents';
import { useSchool } from '@/lib/school';

interface Announcement {
  id: string; title: string; body: string; audience: string; class_id: string | null; class_name: string | null; status: 'published' | 'withdrawn';
  recipients: number; published_at: string; published_by_name: string | null; withdrawn_at: string | null; withdraw_reason: string | null; withdrawn_by_name: string | null;
}

export default function AnnouncementsPage() {
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const canPublish = can('school.announcements.publish') && !ctx.readOnly;
  const [list, setList] = useState<Announcement[] | null>(null);
  const [classes, setClasses] = useState<ClassRow[]>([]);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [f, setF] = useState({ title: '', body: '', audience: 'parents', classId: '' });
  const [count, setCount] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<Announcement[]>('/school/announcements', { tenantId: t }).then(setList).catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, [t]);
  useEffect(load, [load]);
  useEffect(() => {
    if (canPublish && can('school.classes.read')) api<ClassRow[]>('/school/classes', { tenantId: t }).then(setClasses).catch(() => undefined);
  }, [t, canPublish, can]);
  // Aperçu du nombre de destinataires, calculé par le serveur.
  useEffect(() => {
    if (!canPublish || (f.audience === 'class' && !f.classId)) { setCount(null); return; }
    const qs = `audience=${f.audience}${f.audience === 'class' ? `&classId=${f.classId}` : ''}`;
    api<{ recipients: number }>(`/school/announcements/preview?${qs}`, { tenantId: t }).then((r) => setCount(r.recipients)).catch(() => setCount(null));
  }, [t, canPublish, f.audience, f.classId]);

  async function publish(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      const r = await api<{ recipients: number }>('/school/announcements', {
        method: 'POST', tenantId: t,
        body: { title: f.title, body: f.body, audience: f.audience, classId: f.audience === 'class' ? f.classId : null },
      });
      setMsg({ kind: 'success', text: `Communiqué publié : ${r.recipients} destinataire(s) notifié(s).` });
      setF({ title: '', body: '', audience: f.audience, classId: f.classId });
      load();
    } catch (err) { setMsg({ kind: 'error', text: (err as Error).message }); } finally { setBusy(false); }
  }
  async function withdraw(a: Announcement) {
    const reason = window.prompt(`Retirer « ${a.title} » ?\n\nIl ne sera plus visible des destinataires ; il reste dans l'historique. Motif (obligatoire) :`);
    if (reason === null) return;
    try {
      await api(`/school/announcements/${a.id}/withdraw`, { method: 'POST', tenantId: t, body: { reason } });
      setMsg({ kind: 'success', text: 'Communiqué retiré.' });
      load();
    } catch (err) { setMsg({ kind: 'error', text: (err as Error).message }); }
  }

  return (
    <>
      <h1 className="text-2xl font-semibold">Communiqués</h1>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {canPublish && (
        <Card title="Nouveau communiqué">
          <form onSubmit={publish} className="grid gap-3 sm:grid-cols-2">
            <Field label="Titre"><Input required minLength={3} maxLength={150} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Destinataires">
                <Select value={f.audience} onChange={(e) => setF({ ...f, audience: e.target.value })}>
                  {Object.entries(AUDIENCES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </Select>
              </Field>
              {f.audience === 'class' && (
                <Field label="Classe">
                  <Select required value={f.classId} onChange={(e) => setF({ ...f, classId: e.target.value })}>
                    <option value="">—</option>
                    {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </Select>
                </Field>
              )}
            </div>
            <div className="sm:col-span-2">
              <Field label="Message">
                <textarea required maxLength={5000} rows={5} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200" />
              </Field>
            </div>
            <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
              <Button type="submit" disabled={busy}>Publier</Button>
              {count !== null && <span className="text-sm text-slate-600">{count} destinataire(s) ayant un compte seront notifiés dans l’application.</span>}
            </div>
            <p className="text-xs text-slate-500 sm:col-span-2">Un communiqué publié ne se modifie pas : pour corriger, retirez-le (motif) et publiez-en un nouveau. Aucun SMS ni e-mail n’est envoyé.</p>
          </form>
        </Card>
      )}
      {!list ? <Spinner /> : list.length === 0 ? <Card><p className="text-sm text-slate-600">Aucun communiqué.</p></Card> : (
        <div className="space-y-3">
          {list.map((a) => (
            <Card key={a.id}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="font-semibold">{a.title}</h2>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <Pill tone="blue">{AUDIENCES[a.audience]}{a.class_name ? ` : ${a.class_name}` : ''}</Pill>
                    {a.status === 'withdrawn' && <Pill tone="red">Retiré</Pill>}
                    <span>{fmtDate(a.published_at)} · {a.published_by_name} · {a.recipients} destinataire(s)</span>
                  </div>
                </div>
                {canPublish && a.status === 'published' && <Button variant="secondary" onClick={() => withdraw(a)}>Retirer</Button>}
              </div>
              <p className={`mt-3 whitespace-pre-line text-sm ${a.status === 'withdrawn' ? 'text-slate-400 line-through' : 'text-slate-700'}`}>{a.body}</p>
              {a.status === 'withdrawn' && <p className="mt-2 text-xs text-red-700">Retiré le {fmtDate(a.withdrawn_at)} par {a.withdrawn_by_name} — {a.withdraw_reason}</p>}
            </Card>
          ))}
        </div>
      )}
    </>
  );
}

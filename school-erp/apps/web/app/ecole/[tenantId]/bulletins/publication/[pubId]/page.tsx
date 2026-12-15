'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { ReportCards } from '@/components/report-cards';
import { Alert, Button, Card, Input, Spinner } from '@/components/ui';
import { api, download, fmtDate } from '@/lib/api';
import { Pill } from '@/lib/academics';
import type { ReportPayload } from '@/lib/pedagogy';
import { useSchool } from '@/lib/school';

export default function PublicationPage() {
  const { pubId } = useParams<{ pubId: string }>();
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const [d, setD] = useState<ReportPayload | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    api<ReportPayload>(`/school/reports/publications/${pubId}`, { tenantId: t }).then(setD).catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, [t, pubId]);
  useEffect(load, [load]);

  if (!d) return msg ? <Alert>{msg.text}</Alert> : <Spinner />;
  const p = d.publication!;
  const cancelled = p.status === 'cancelled';
  async function cancel() {
    setBusy(true);
    setMsg(null);
    try {
      await api(`/school/reports/publications/${pubId}/cancel`, { method: 'POST', tenantId: t, body: { reason } });
      setMsg({ kind: 'success', text: 'Publication annulée. Les fiches de la période peuvent être rouvertes pour correction, puis les bulletins republiés.' });
      setReason('');
      load();
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-2 print:hidden">
        <div>
          <Link href={`/ecole/${t}/bulletins`} className="text-sm text-brand-700 hover:underline">← Bulletins</Link>
          <h1 className="text-2xl font-semibold">{d.class.name} · jusqu'à {d.report.upto.code} <Pill tone={cancelled ? 'red' : 'green'}>{cancelled ? 'Annulé' : 'Publié'}</Pill></h1>
          <p className="text-sm text-slate-600">Publié par {p.published_by_name ?? '—'} le {fmtDate(p.published_at)}{cancelled && <> · annulé le {fmtDate(p.cancelled_at)}</>}</p>
          {cancelled && <p className="text-sm text-red-700">Motif d'annulation : {p.cancel_reason}</p>}
        </div>
        {can('school.grades.export') && (
          <Button variant="secondary" onClick={() => download(`/school/reports/publications/${pubId}/results.csv`, t).catch((e) => setMsg({ kind: 'error', text: e.message }))}>
            Palmarès (CSV)
          </Button>
        )}
      </div>
      {msg && <div className="print:hidden"><Alert kind={msg.kind}>{msg.text}</Alert></div>}
      {!cancelled && can('school.reports.cancel') && !ctx.readOnly && (
        <div className="print:hidden">
          <Card title="Annuler la publication">
            <div className="flex flex-wrap gap-2">
              <Input className="max-w-md" placeholder="Motif (obligatoire)" value={reason} onChange={(e) => setReason(e.target.value)} />
              <Button variant="danger" disabled={busy || reason.trim().length < 3} onClick={cancel}>Annuler la publication</Button>
            </div>
            <p className="mt-2 text-xs text-slate-500">La version annulée reste consultable et marquée « ANNULÉ ».</p>
          </Card>
        </div>
      )}
      <ReportCards data={d} watermark={cancelled ? 'ANNULÉ' : null} />
    </>
  );
}

'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ReportCards } from '@/components/report-cards';
import { Alert, Button, Card, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { SHEET_STATUS, type ReportPayload } from '@/lib/pedagogy';
import { useSchool } from '@/lib/school';

export default function ReportPreviewPage() {
  const { classId, periodId } = useParams<{ classId: string; periodId: string }>();
  const router = useRouter();
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const [d, setD] = useState<(ReportPayload & { publication: { id: string } | null }) | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api(`/school/reports/classes/${classId}/preview?periodId=${periodId}`, { tenantId: t }).then(setD).catch((e) => setMsg(e.message));
  }, [t, classId, periodId]);

  if (!d) return msg ? <Alert>{msg}</Alert> : <Spinner />;
  const missing = d.missing ?? [];
  async function publish() {
    setBusy(true);
    setMsg('');
    try {
      const r = await api<{ id: string }>('/school/reports/publish', { method: 'POST', tenantId: t, body: { classId, periodId } });
      router.push(`/ecole/${t}/bulletins/publication/${r.id}`);
    } catch (e) {
      setMsg((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <>
      <div className="print:hidden">
        <Link href={`/ecole/${t}/bulletins`} className="text-sm text-brand-700 hover:underline">← Bulletins</Link>
        <h1 className="text-2xl font-semibold">{d.class.name} · jusqu'à {d.report.upto.code} <span className="text-base font-normal text-slate-500">(aperçu provisoire)</span></h1>
      </div>
      {msg && <Alert>{msg}</Alert>}
      <div className="print:hidden">
        {d.publication ? (
          <Alert kind="info">Ces bulletins sont publiés : <Link className="underline" href={`/ecole/${t}/bulletins/publication/${d.publication.id}`}>voir la version officielle</Link>.</Alert>
        ) : d.report.courses.length === 0 || d.report.students.length === 0 ? (
          <Alert kind="warning">Publication impossible : {d.report.courses.length === 0 ? 'aucun cours au programme de cette classe (voir « Pédagogie »).' : 'aucun élève inscrit dans cette classe.'}</Alert>
        ) : missing.length > 0 ? (
          <Card title={`Publication impossible : ${missing.length} fiche(s) non validée(s)`}>
            <ul className="list-inside list-disc text-sm">
              {missing.slice(0, 20).map((m, i) => <li key={i}>{m.subject_name} — {m.period_code} : {m.status ? SHEET_STATUS[m.status] : 'non commencée'}</li>)}
            </ul>
            <p className="mt-2 text-xs text-slate-500">L'aperçu ci-dessous utilise les cotes actuelles, même non validées : il n'a aucune valeur officielle.</p>
          </Card>
        ) : (
          <Card title="Prêt à publier">
            <p className="mb-3 text-sm text-slate-600">Toutes les fiches sont validées. La publication fige ces résultats (places comprises) : toute correction ultérieure exigera une annulation motivée.</p>
            {can('school.reports.publish') && !ctx.readOnly && <Button disabled={busy} onClick={publish}>Publier les bulletins de {d.class.name}</Button>}
          </Card>
        )}
      </div>
      <ReportCards data={d} watermark="PROVISOIRE" />
    </>
  );
}

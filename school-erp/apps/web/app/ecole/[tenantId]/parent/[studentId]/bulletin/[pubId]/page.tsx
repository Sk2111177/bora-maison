'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ReportCards } from '@/components/report-cards';
import { Alert, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { type ReportPayload } from '@/lib/pedagogy';
import { useSchool } from '@/lib/school';

/** Bulletin publié d'un enfant : le serveur ne renvoie que sa ligne (place et moyenne de classe incluses). */
export default function ChildReportPage() {
  const { studentId, pubId } = useParams<{ studentId: string; pubId: string }>();
  const { ctx } = useSchool();
  const t = ctx.tenant.id;
  const [d, setD] = useState<(ReportPayload & { classSize: number }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<ReportPayload & { classSize: number }>(`/school/portal/children/${studentId}/reports/${pubId}`, { tenantId: t })
      .then((r) => setD({ ...r, provisional: false })).catch((e) => setError(e.message));
  }, [t, studentId, pubId]);
  if (error) return <Alert>{error}</Alert>;
  if (!d) return <Spinner />;
  return (
    <>
      <div className="print:hidden">
        <Link href={`/ecole/${t}/parent/${studentId}?tab=bulletins`} className="text-sm text-brand-700 hover:underline">← Bulletins</Link>
        <h1 className="mt-1 text-2xl font-semibold">Bulletin — {d.report.upto.name}</h1>
        <p className="text-sm text-slate-600">Classe {d.class.name} · {d.classSize} élèves · {d.year.name}</p>
      </div>
      <ReportCards data={d} watermark={null} single />
    </>
  );
}

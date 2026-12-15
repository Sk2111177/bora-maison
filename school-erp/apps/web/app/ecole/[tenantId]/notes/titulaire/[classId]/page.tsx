'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Alert, Card, Spinner, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { Pill } from '@/lib/academics';
import { PERIOD_STATUS, periodTone, SHEET_STATUS, sheetTone, type Period } from '@/lib/pedagogy';
import { useSchool } from '@/lib/school';

interface Overview {
  class: { id: string; name: string; students: number; scheme_name: string | null };
  periods: Period[];
  courses: { id: string; subject_name: string; teacher_name: string | null }[];
  sheets: { class_course_id: string; period_id: string; status: string; filled: number }[];
}

/** Vue du titulaire : avancement des fiches de sa classe et accès à la conduite. */
export default function HomeroomPage() {
  const { classId } = useParams<{ classId: string }>();
  const { ctx } = useSchool();
  const t = ctx.tenant.id;
  const [d, setD] = useState<Overview | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { api<Overview>(`/school/classes/${classId}/grades-overview`, { tenantId: t }).then(setD).catch((e) => setErr(e.message)); }, [t, classId]);

  if (!d) return err ? <Alert>{err}</Alert> : <Spinner />;
  return (
    <>
      <div>
        <Link href={`/ecole/${t}/notes`} className="text-sm text-brand-700 hover:underline">← Mes cours</Link>
        <h1 className="text-2xl font-semibold">{d.class.name} — titulaire</h1>
        <p className="text-sm text-slate-600">{d.class.students} élèves · {d.class.scheme_name ?? 'barème non défini'}</p>
      </div>
      <Card title="Périodes">
        <Table head={['Période', 'État', 'Fiches validées', 'Conduite et absences']}>
          {d.periods.map((p) => {
            const sheets = d.sheets.filter((s) => s.period_id === p.id);
            return (
              <tr key={p.id}>
                <Td className="font-medium">{p.code} <span className="font-normal text-slate-500">· {p.name}</span></Td>
                <Td><Pill tone={periodTone(p.status)}>{PERIOD_STATUS[p.status]}</Pill></Td>
                <Td>{sheets.filter((s) => s.status === 'validated').length} / {d.courses.length}</Td>
                <Td><Link className="text-brand-700 hover:underline" href={`/ecole/${t}/pedagogie/classes/${d.class.id}/conduite/${p.id}`}>Ouvrir</Link></Td>
              </tr>
            );
          })}
        </Table>
      </Card>
      <Card title="Fiches par cours">
        <Table head={['Cours', 'Enseignant', ...d.periods.map((p) => p.code)]}>
          {d.courses.map((c) => (
            <tr key={c.id}>
              <Td>{c.subject_name}</Td><Td>{c.teacher_name ?? '—'}</Td>
              {d.periods.map((p) => {
                const s = d.sheets.find((x) => x.class_course_id === c.id && x.period_id === p.id);
                return <Td key={p.id}>{s ? <Pill tone={sheetTone(s.status)}>{SHEET_STATUS[s.status]}</Pill> : '—'}</Td>;
              })}
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}

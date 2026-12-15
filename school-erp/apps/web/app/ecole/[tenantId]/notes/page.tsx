'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Alert, Card, Spinner, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { Pill } from '@/lib/academics';
import { fmtScore, SHEET_STATUS, sheetTone } from '@/lib/pedagogy';
import { useSchool } from '@/lib/school';

interface MyCourses {
  courses: {
    id: string; class_id: string; class_name: string; subject_name: string; max_period: string; max_exam: string; students: number;
    periods: { id: string; code: string; status: string; sheet_status: string | null }[];
  }[];
  homeroom: { id: string; name: string }[];
}

export default function MyCoursesPage() {
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const [d, setD] = useState<MyCourses | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { api<MyCourses>('/school/pedagogy/my-courses', { tenantId: t }).then(setD).catch((e) => setErr(e.message)); }, [t]);

  if (!d) return err ? <Alert>{err}</Alert> : <Spinner />;
  return (
    <>
      <div>
        <h1 className="text-2xl font-semibold">Mes cours</h1>
        <p className="text-sm text-slate-600">Cours qui vous sont confiés cette année. Cliquez sur une période ouverte pour saisir les cotes.</p>
      </div>
      {d.courses.length === 0 && (
        <Alert kind="info">
          Aucun cours ne vous est confié pour l'année en cours.
          {can('school.pedagogy.manage') ? ' Désignez les enseignants dans « Pédagogie ».' : " Le préfet des études vous l'attribue dans « Pédagogie »."}
        </Alert>
      )}
      {d.courses.length > 0 && (
        <Card>
          <Table head={['Classe', 'Cours', 'Élèves', 'Maxima', 'Périodes']}>
            {d.courses.map((c) => (
              <tr key={c.id}>
                <Td className="font-medium">{c.class_name}</Td>
                <Td>{c.subject_name}</Td>
                <Td>{c.students}</Td>
                <Td>{fmtScore(c.max_period)} / {fmtScore(c.max_exam)}</Td>
                <Td>
                  {c.periods.length === 0 ? <span className="text-slate-500">Classe sans barème</span> : (
                    <div className="flex flex-wrap gap-1">
                      {c.periods.map((p) => (
                        <Link key={p.id} href={`/ecole/${t}/notes/${c.id}/${p.id}`} title={p.sheet_status ? SHEET_STATUS[p.sheet_status] : p.status === 'open' ? 'Ouverte à la saisie' : 'Non ouverte'}
                          className={`rounded-md px-2 py-1 text-xs font-medium ring-1 ${p.status === 'open' ? 'ring-brand-300 hover:bg-brand-50' : 'text-slate-400 ring-slate-200'}`}>
                          {p.code}{p.sheet_status && <> · <Pill tone={sheetTone(p.sheet_status)}>{SHEET_STATUS[p.sheet_status]}</Pill></>}
                        </Link>
                      ))}
                    </div>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}
      {d.homeroom.length > 0 && (
        <Card title="Classes dont vous êtes titulaire">
          <p className="mb-2 text-sm text-slate-600">Vous saisissez la conduite, les absences et l'appréciation de ces classes.</p>
          <ul className="list-inside list-disc text-sm">
            {d.homeroom.map((c) => <li key={c.id}><Link className="text-brand-700 hover:underline" href={`/ecole/${t}/notes/titulaire/${c.id}`}>{c.name}</Link></li>)}
          </ul>
        </Card>
      )}
    </>
  );
}

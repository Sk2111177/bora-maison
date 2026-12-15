'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Alert, Card, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { Pill } from '@/lib/academics';
import { useSchool } from '@/lib/school';

interface Overview {
  year: { id: string; name: string } | null;
  classes: {
    id: string; name: string; scheme_name: string | null; courses: number; students: number;
    periods: { id: string; code: string; kind: string; status: string; validated: number; publication: { id: string; published_at: string } | null }[];
  }[];
}

export default function ReportsPage() {
  const { ctx } = useSchool();
  const t = ctx.tenant.id;
  const [d, setD] = useState<Overview | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { api<Overview>('/school/reports/overview', { tenantId: t }).then(setD).catch((e) => setErr(e.message)); }, [t]);

  if (!d) return err ? <Alert>{err}</Alert> : <Spinner />;
  const maxPeriods = Math.max(0, ...d.classes.map((c) => c.periods.length));
  return (
    <>
      <div>
        <h1 className="text-2xl font-semibold">Bulletins</h1>
        <p className="text-sm text-slate-600">
          Année {d.year?.name ?? '—'}. Un bulletin se publie classe par classe, jusqu'à une période, quand toutes les fiches de cotes concernées sont validées.
          La publication fige les résultats ; une correction exige d'annuler la publication (motif obligatoire) puis de republier.
        </p>
      </div>
      <Card>
        {d.classes.length === 0 ? <p className="text-sm text-slate-500">Aucune classe.</p> : (
          <div className="-mx-5 overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50">
                <tr><th className="px-4 py-2 text-left">Classe</th>{Array.from({ length: maxPeriods }, (_, i) => <th key={i} className="px-2 py-2" />)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {d.classes.map((c) => (
                  <tr key={c.id}>
                    <td className="px-4 py-2">
                      <div className="font-medium">{c.name}</div>
                      <div className="text-xs text-slate-500">{c.students} élèves · {c.courses} cours · {c.scheme_name ?? 'sans barème'}</div>
                    </td>
                    {c.periods.map((p) => (
                      <td key={p.id} className="px-2 py-2 text-center">
                        {p.publication ? (
                          <Link href={`/ecole/${t}/bulletins/publication/${p.publication.id}`} className="inline-block hover:opacity-80">
                            <div className="text-xs font-semibold">{p.code}</div><Pill tone="green">Publié</Pill>
                          </Link>
                        ) : (
                          <Link href={`/ecole/${t}/bulletins/classe/${c.id}/${p.id}`} className="inline-block hover:opacity-80">
                            <div className="text-xs font-semibold">{p.code}</div>
                            <Pill tone={c.courses > 0 && p.validated === c.courses ? 'blue' : 'slate'}>{p.validated}/{c.courses}</Pill>
                          </Link>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-xs text-slate-500">« 3/5 » : fiches validées sur le nombre de cours de la classe. En bleu : prêt à publier.</p>
      </Card>
    </>
  );
}

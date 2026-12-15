'use client';

import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { Alert, Card, Spinner, Table, Td } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { ENROLLMENT_STATUS, enrollmentTone, fmtDay, Pill } from '@/lib/academics';
import { METHODS, money, type Account } from '@/lib/finance';
import { type ChildDetail } from '@/lib/parents';
import { useSchool } from '@/lib/school';

export default function ChildPage() {
  return <Suspense fallback={<Spinner />}><Child /></Suspense>;
}

const TABS = [['scolarite', 'Scolarité'], ['frais', 'Frais et paiements'], ['bulletins', 'Bulletins']] as const;

function Child() {
  const { studentId } = useParams<{ studentId: string }>();
  const tabParam = useSearchParams().get('tab');
  const tab = TABS.some(([k]) => k === tabParam) ? tabParam! : 'scolarite';
  const { ctx } = useSchool();
  const t = ctx.tenant.id;
  const base = `/ecole/${t}/parent/${studentId}`;
  const [d, setD] = useState<ChildDetail | null>(null);
  const [acc, setAcc] = useState<Account | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<ChildDetail>(`/school/portal/children/${studentId}`, { tenantId: t }).then(setD).catch((e) => setError(e.message));
    api<Account>(`/school/portal/children/${studentId}/account`, { tenantId: t }).then(setAcc).catch(() => undefined);
  }, [t, studentId]);

  if (error) return <Alert>{error}</Alert>;
  if (!d) return <Spinner />;
  const s = d.student;
  const tabCls = (on: boolean) => `rounded-lg px-3 py-1.5 text-sm ${on ? 'bg-brand-600 text-white' : 'ring-1 ring-slate-300 hover:bg-slate-50'}`;
  return (
    <>
      <div>
        <Link href={`/ecole/${t}/parent`} className="text-sm text-brand-700 hover:underline">← Mes enfants</Link>
        <h1 className="mt-1 text-2xl font-semibold">{s.name}</h1>
        <p className="text-sm text-slate-600">Matricule {s.matricule}{s.birth_date ? ` · né(e) le ${fmtDay(s.birth_date)}${s.birth_place ? ` à ${s.birth_place}` : ''}` : ''}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {TABS.map(([k, label]) => <Link key={k} href={`${base}?tab=${k}`} className={tabCls(tab === k)}>{label}</Link>)}
      </div>

      {tab === 'scolarite' && (
        <Card title="Parcours scolaire">
          {d.enrollments.length === 0 ? <p className="text-sm text-slate-600">Aucune inscription.</p> : (
            <Table head={['Année', 'Classe', 'Titulaire', 'Statut']}>
              {d.enrollments.map((e) => (
                <tr key={e.id}>
                  <Td>{e.year_name}{e.is_current && <span className="ml-2"><Pill tone="blue">En cours</Pill></span>}</Td>
                  <Td>{e.class_name}</Td>
                  <Td>{e.homeroom_name ?? '—'}</Td>
                  <Td><Pill tone={enrollmentTone(e.status)}>{ENROLLMENT_STATUS[e.status] ?? e.status}</Pill></Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      )}

      {tab === 'frais' && (!acc ? <Spinner /> : (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            {Object.entries(acc.totals).length === 0 && <Card><p className="text-sm text-slate-600">Aucun frais enregistré.</p></Card>}
            {Object.entries(acc.totals).map(([c, v]) => (
              <Card key={c}>
                <div className="text-sm text-slate-500">Reste à payer en {c}</div>
                <div className="mt-1 text-3xl font-semibold">{money(v!.balance, c)}</div>
                <div className="text-xs text-slate-500">Dû {money(v!.due, c)} · réductions {money(v!.reduced, c)} · payé {money(v!.paid, c)}</div>
              </Card>
            ))}
          </div>
          <p className="text-xs text-slate-500">Les montants en USD et en CDF sont suivis séparément : ils ne s’additionnent jamais.</p>
          <Card title="Frais">
            <Table head={['Frais', 'Échéance', 'Montant', 'Payé', 'Reste']}>
              {acc.charges.filter((c) => c.status === 'open').map((c) => (
                <tr key={c.id}>
                  <Td>{c.label}{c.year_name ? <div className="text-xs text-slate-500">{c.year_name}</div> : null}</Td>
                  <Td>{c.due_date ? fmtDay(c.due_date) : '—'}</Td>
                  <Td className="text-right tabular-nums">{money(c.amount, c.currency)}</Td>
                  <Td className="text-right tabular-nums">{money(c.paid, c.currency)}</Td>
                  <Td className="text-right tabular-nums font-medium">{money(c.balance, c.currency)}</Td>
                </tr>
              ))}
            </Table>
          </Card>
          <Card title="Paiements et reçus">
            {acc.payments.length === 0 ? <p className="text-sm text-slate-600">Aucun paiement.</p> : (
              <Table head={['Reçu', 'Date', 'Montant', 'Mode', 'Statut']}>
                {acc.payments.map((p) => (
                  <tr key={p.id}>
                    <Td><Link className="font-mono text-brand-700 hover:underline" href={`${base}/recu/${p.id}`}>{p.receipt_no}</Link></Td>
                    <Td>{fmtDay(p.paid_on)}</Td>
                    <Td className="text-right tabular-nums">{money(p.amount, p.currency)}</Td>
                    <Td>{METHODS[p.method] ?? p.method}</Td>
                    <Td>{p.status === 'valid' ? <Pill tone="green">Valide</Pill> : <Pill tone="red">Annulé</Pill>}</Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
        </>
      ))}

      {tab === 'bulletins' && (
        <Card title="Bulletins publiés">
          {d.publications.length === 0 ? <p className="text-sm text-slate-600">Aucun bulletin publié pour l’instant. Vous serez notifié dès sa publication.</p> : (
            <Table head={['Année', 'Classe', 'Jusqu’à', 'Publié le']}>
              {d.publications.map((p) => (
                <tr key={p.id}>
                  <Td>{p.year_name}</Td>
                  <Td>{p.class_name}</Td>
                  <Td><Link className="text-brand-700 hover:underline" href={`${base}/bulletin/${p.id}`}>{p.period_name}</Link></Td>
                  <Td>{fmtDate(p.published_at)}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      )}
    </>
  );
}

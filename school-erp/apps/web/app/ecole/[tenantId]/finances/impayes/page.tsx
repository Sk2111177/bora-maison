'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Field, Select, Spinner, Table, Td } from '@/components/ui';
import { api, download } from '@/lib/api';
import { fmtDay, fullName, type ClassRow, type Year } from '@/lib/academics';
import { money, type Currency } from '@/lib/finance';
import { useSchool } from '@/lib/school';

interface DebtorRow {
  student_id: string; matricule: string; last_name: string; post_name: string | null; first_name: string | null;
  class_id: string | null; class_name: string | null; currency: Currency; balance: string; overdue: string | null;
  oldest_due: string | null; open_charges: number;
}
interface Debtors { today: string; rows: DebtorRow[]; totals: Partial<Record<Currency, { balance: string; overdue: string; students: number }>> }

export default function DebtorsPage() {
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const [years, setYears] = useState<Year[]>([]);
  const [classes, setClasses] = useState<ClassRow[]>([]);
  const [f, setF] = useState({ yearId: '', classId: '', overdueOnly: 'false' });
  const [d, setD] = useState<Debtors | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    api<Year[]>('/school/years', { tenantId: t }).then(setYears).catch(() => undefined);
  }, [t]);
  useEffect(() => {
    api<ClassRow[]>(`/school/classes${f.yearId ? `?yearId=${f.yearId}` : ''}`, { tenantId: t }).then(setClasses).catch(() => setClasses([]));
  }, [t, f.yearId]);
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const load = useCallback(() => {
    setD(null);
    api<Debtors>(`/school/finance/debtors?${qs}`, { tenantId: t }).then(setD).catch((e) => setErr(e.message));
  }, [t, qs]);
  useEffect(load, [load]);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Impayés</h1>
        {can('school.payments.export') && <Button variant="secondary" onClick={() => download(`/school/finance/debtors.csv?${qs}`, t).catch((e) => setErr(e.message))}>Exporter (CSV)</Button>}
      </div>
      {err && <Alert>{err}</Alert>}
      <Card>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Année">
            <Select value={f.yearId} onChange={(e) => setF({ ...f, yearId: e.target.value, classId: '' })}>
              <option value="">Année en cours</option>
              {years.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
            </Select>
          </Field>
          <Field label="Classe">
            <Select value={f.classId} onChange={(e) => setF({ ...f, classId: e.target.value })}>
              <option value="">Toutes</option>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          <Field label="Frais pris en compte">
            <Select value={f.overdueOnly} onChange={(e) => setF({ ...f, overdueOnly: e.target.value })}>
              <option value="false">Tout le reste à payer</option>
              <option value="true">Seulement les échéances dépassées</option>
            </Select>
          </Field>
        </div>
      </Card>

      {!d ? <Spinner /> : (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            {(['USD', 'CDF'] as Currency[]).map((c) => (
              <Card key={c}>
                <div className="text-sm text-slate-500">Reste à payer en {c}</div>
                <div className="mt-1 text-2xl font-semibold">{money(d.totals[c]?.balance ?? '0', c)}</div>
                <div className="text-xs text-slate-500">{d.totals[c]?.students ?? 0} élève(s) · dont en retard {money(d.totals[c]?.overdue ?? '0', c)}</div>
              </Card>
            ))}
          </div>
          <Card title={`${new Set(d.rows.map((r) => r.student_id)).size} élève(s) concerné(s)`}>
            {d.rows.length === 0 ? <p className="text-sm text-slate-600">Aucun impayé pour cette sélection.</p> : (
              <Table head={['Classe', 'Élève', 'Reste à payer', 'Dont en retard', 'Plus ancienne échéance', '']}>
                {d.rows.map((r) => (
                  <tr key={`${r.student_id}-${r.currency}`}>
                    <Td className="whitespace-nowrap">{r.class_name ?? '—'}</Td>
                    <Td><Link className="hover:underline" href={`/ecole/${t}/eleves/${r.student_id}`}>{fullName(r)}</Link><span className="block text-xs text-slate-500">{r.matricule}</span></Td>
                    <Td className="whitespace-nowrap text-right font-medium">{money(r.balance, r.currency)}</Td>
                    <Td className={`whitespace-nowrap text-right ${r.overdue && r.overdue !== '0.00' ? 'text-red-700' : 'text-slate-400'}`}>{money(r.overdue ?? '0', r.currency)}</Td>
                    <Td className="whitespace-nowrap">{fmtDay(r.oldest_due)}</Td>
                    <Td className="text-right">
                      {can('school.payments.create') && !ctx.readOnly && <Link className="text-sm text-brand-700 hover:underline" href={`/ecole/${t}/finances/encaisser?studentId=${r.student_id}`}>Encaisser</Link>}
                    </Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
        </>
      )}
    </>
  );
}

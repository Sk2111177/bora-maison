'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Field, Input, Select, Spinner, Table, Td } from '@/components/ui';
import { api, download } from '@/lib/api';
import { fmtDay, fullName, Pill } from '@/lib/academics';
import { fmtRate, METHODS, money, shiftDay, type Currency } from '@/lib/finance';
import { useSchool } from '@/lib/school';

interface JournalRow {
  id: string; receipt_no: string; paid_on: string; amount: string; currency: Currency; method: string; reference: string | null;
  status: 'valid' | 'cancelled'; cancel_reason: string | null; fx_usd_cdf: string | null; matricule: string;
  last_name: string; post_name: string | null; first_name: string | null; cashier: string | null; student_id: string;
}
interface Journal {
  from: string; to: string; rows: JournalRow[]; cancelledCount: number;
  cashiers: { id: string; full_name: string }[];
  totals: Partial<Record<Currency, { total: string; count: number; byMethod: Record<string, string> }>>;
}

export default function JournalPage() {
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const [j, setJ] = useState<Journal | null>(null);
  const [filters, setFilters] = useState({ from: '', to: '', cashierId: '', status: 'all' });
  const [err, setErr] = useState<string | null>(null);
  // Date du jour de l'école : celle que le serveur renvoie au premier chargement (sans filtre).
  const [today, setToday] = useState('');

  const query = (f = filters) => new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const load = useCallback((f = filters) => {
    setErr(null);
    api<Journal>(`/school/payments/journal?${query(f)}`, { tenantId: t })
        .then((r) => { setJ(r); setToday((d) => d || r.to); setFilters((x) => ({ ...x, from: r.from, to: r.to })); })
      .catch((e) => setErr(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t]);
  useEffect(() => { load(); }, [load]);

  function quick(from: string, to: string) {
    const f = { ...filters, from, to };
    setFilters(f);
    load(f);
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Journal de caisse</h1>
        {can('school.payments.export') && j && (
          <Button variant="secondary" onClick={() => download(`/school/payments/journal.csv?${query()}`, t).catch((e) => setErr(e.message))}>Exporter (CSV)</Button>
        )}
      </div>
      {err && <Alert>{err}</Alert>}

      <Card>
        <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5" onSubmit={(e) => { e.preventDefault(); load(); }}>
          <Field label="Du"><Input type="date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} /></Field>
          <Field label="Au"><Input type="date" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} /></Field>
          <Field label="Caissier">
            <Select value={filters.cashierId} onChange={(e) => setFilters({ ...filters, cashierId: e.target.value })}>
              <option value="">Tous</option>
              {j?.cashiers.map((c) => <option key={c.id} value={c.id}>{c.full_name}</option>)}
            </Select>
          </Field>
          <Field label="Statut">
            <Select value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>
              <option value="all">Tous</option><option value="valid">Valides</option><option value="cancelled">Annulés</option>
            </Select>
          </Field>
          <div className="flex items-end"><Button type="submit" className="w-full">Afficher</Button></div>
        </form>
        {today && (
          <div className="mt-3 flex flex-wrap gap-3 text-sm">
            <button className="text-brand-700 hover:underline" onClick={() => quick(today, today)}>Ce jour</button>
            <button className="text-brand-700 hover:underline" onClick={() => quick(shiftDay(today, -6), today)}>7 derniers jours</button>
            <button className="text-brand-700 hover:underline" onClick={() => quick(`${today.slice(0, 7)}-01`, today)}>Mois en cours</button>
          </div>
        )}
      </Card>

      {!j ? <Spinner /> : (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            {(['USD', 'CDF'] as Currency[]).map((c) => {
              const tot = j.totals[c];
              return (
                <Card key={c}>
                  <div className="text-sm text-slate-500">Total encaissé en {c} — {fmtDay(j.from)}{j.to !== j.from && ` → ${fmtDay(j.to)}`}</div>
                  <div className="mt-1 text-2xl font-semibold">{money(tot?.total ?? '0', c)}</div>
                  <div className="text-xs text-slate-500">{tot?.count ?? 0} reçu(s) valide(s)</div>
                  {tot && <ul className="mt-2 text-sm text-slate-700">{Object.entries(tot.byMethod).map(([m, a]) => <li key={m}>{METHODS[m]} : {money(a, c)}</li>)}</ul>}
                </Card>
              );
            })}
          </div>
          {j.cancelledCount > 0 && <Alert kind="warning">{j.cancelledCount} paiement(s) annulé(s) sur la période : ils figurent dans la liste mais pas dans les totaux.</Alert>}
          <Card title={`${j.rows.length} paiement(s)`}>
            {j.rows.length === 0 ? <p className="text-sm text-slate-600">Aucun paiement sur la période.</p> : (
              <Table head={['Date', 'Reçu', 'Élève', 'Montant', 'Mode', 'Taux', 'Caissier', 'Statut']}>
                {j.rows.map((r) => (
                  <tr key={r.id} className={r.status === 'cancelled' ? 'text-slate-400' : ''}>
                    <Td className="whitespace-nowrap">{fmtDay(r.paid_on)}</Td>
                    <Td className="whitespace-nowrap font-mono text-xs"><Link className="text-brand-700 hover:underline" href={`/ecole/${t}/finances/recus/${r.id}`}>{r.receipt_no}</Link></Td>
                    <Td><Link className="hover:underline" href={`/ecole/${t}/eleves/${r.student_id}`}>{fullName(r)}</Link><span className="block text-xs text-slate-500">{r.matricule}</span></Td>
                    <Td className={`whitespace-nowrap text-right font-medium ${r.status === 'cancelled' ? 'line-through' : ''}`}>{money(r.amount, r.currency)}</Td>
                    <Td>{METHODS[r.method]}{r.reference && <span className="block text-xs text-slate-500">{r.reference}</span>}</Td>
                    <Td className="whitespace-nowrap text-xs">{r.fx_usd_cdf ? fmtRate(r.fx_usd_cdf) : '—'}</Td>
                    <Td>{r.cashier ?? '—'}</Td>
                    <Td>{r.status === 'valid' ? <Pill tone="green">Valide</Pill> : <span title={r.cancel_reason ?? ''}><Pill tone="red">Annulé</Pill></span>}</Td>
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

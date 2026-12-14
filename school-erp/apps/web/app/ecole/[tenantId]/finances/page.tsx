'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Alert, Card, Spinner, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { fmtDay } from '@/lib/academics';
import { fmtRate, money, type Currency, type Rate } from '@/lib/finance';
import { useSchool } from '@/lib/school';

interface Summary {
  today: string;
  year: { id: string; name: string } | null;
  byCurrency: { currency: Currency; charged: string; reduced: string; paid: string; balance: string; overdue: string; debtors: number }[];
  collected: { currency: Currency; today: string; month: string; today_count: number }[];
  daily: { day: string; currency: Currency; amount: string }[];
  rate: Rate | null;
}

const BLUE = '#257de0';

export default function FinanceDashboard() {
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const base = `/ecole/${t}/finances`;
  const [s, setS] = useState<Summary | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api<Summary>('/school/finance/summary', { tenantId: t }).then(setS).catch((e) => setErr(e.message)); }, [t]);

  if (err) return <Alert>{err}</Alert>;
  if (!s) return <Spinner />;
  const rateAge = s.rate ? Math.round((Date.parse(s.today) - Date.parse(s.rate.rate_date)) / 86_400_000) : null;
  const currencies: Currency[] = ['USD', 'CDF'];

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Finances</h1>
          <p className="text-sm text-slate-500">{s.year ? `Année ${s.year.name}` : 'Aucune année en cours'} · au {fmtDay(s.today)} · devise de référence {ctx.tenant.base_currency}</p>
        </div>
        {can('school.payments.create') && !ctx.readOnly && (
          <Link href={`${base}/encaisser`} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">Encaisser un paiement</Link>
        )}
      </div>

      {!s.rate ? (
        <Alert kind="warning">Aucun taux USD/CDF enregistré : les paiements qui demandent une conversion seront refusés. {can('school.rates.create') && <Link className="underline" href={`${base}/taux`}>Saisir le taux du jour</Link>}</Alert>
      ) : rateAge! > 0 ? (
        <Alert kind={rateAge! > 7 ? 'warning' : 'info'}>
          Taux en vigueur : 1 USD = {fmtRate(s.rate.rate)} CDF, saisi pour le {fmtDay(s.rate.rate_date)} ({rateAge} jour(s)).
          {rateAge! > 7 && ' Trop ancien : les conversions sont bloquées jusqu\'à la saisie du taux du jour.'}
        </Alert>
      ) : null}

      <p className="text-sm text-slate-600">Les montants en dollars et en francs congolais sont présentés séparément : ils ne sont jamais additionnés.</p>
      <div className="grid gap-4 lg:grid-cols-2">
        {currencies.map((c) => {
          const b = s.byCurrency.find((x) => x.currency === c);
          const col = s.collected.find((x) => x.currency === c);
          return (
            <Card key={c} title={c === 'USD' ? 'Dollars américains (USD)' : 'Francs congolais (CDF)'}>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                <div><dt className="text-slate-500">Encaissé aujourd'hui</dt><dd className="text-xl font-semibold">{money(col?.today ?? '0', c)}</dd><dd className="text-xs text-slate-500">{col?.today_count ?? 0} reçu(s)</dd></div>
                <div><dt className="text-slate-500">Encaissé ce mois</dt><dd className="text-xl font-semibold">{money(col?.month ?? '0', c)}</dd></div>
                <div><dt className="text-slate-500">Facturé (année)</dt><dd className="font-medium">{money(b?.charged ?? '0', c)}</dd></div>
                <div><dt className="text-slate-500">Réductions</dt><dd className="font-medium">{money(b?.reduced ?? '0', c)}</dd></div>
                <div><dt className="text-slate-500">Payé</dt><dd className="font-medium">{money(b?.paid ?? '0', c)}</dd></div>
                <div><dt className="text-slate-500">Reste à payer</dt><dd className="font-medium">{money(b?.balance ?? '0', c)}</dd>
                  <dd className="text-xs text-slate-500">dont échu : {money(b?.overdue ?? '0', c)}</dd><dd className="text-xs text-slate-500">{b?.debtors ?? 0} élève(s) avec un solde</dd></div>
              </dl>
            </Card>
          );
        })}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {currencies.map((c) => {
          const data = s.daily.filter((d) => d.currency === c).map((d) => ({ day: fmtDay(d.day).slice(0, 5), value: Number(d.amount), label: money(d.amount, c) }));
          const total = data.reduce((a, d) => a + d.value, 0);
          return (
            <Card key={c} title={`Encaissements des 30 derniers jours — ${c}`}>
              {total === 0 ? <p className="text-sm text-slate-500">Aucun encaissement en {c} sur la période.</p> : (
                <div className="h-56" role="img" aria-label={`Encaissements quotidiens en ${c} sur 30 jours`}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                      <CartesianGrid vertical={false} stroke="#e2e8f0" />
                      <XAxis dataKey="day" tick={{ fontSize: 11, fill: '#475569' }} tickLine={false} axisLine={{ stroke: '#cbd5e1' }} interval={4} />
                      <YAxis tick={{ fontSize: 11, fill: '#475569' }} tickLine={false} axisLine={false} width={64}
                        tickFormatter={(v: number) => v.toLocaleString('fr-FR', { notation: 'compact' })} />
                      <Tooltip cursor={{ fill: '#f1f5f9' }} contentStyle={{ borderRadius: 8, fontSize: 13 }}
                        formatter={(_v, _n, item) => [item.payload.label, 'Encaissé']} />
                      <Bar dataKey="value" fill={BLUE} radius={[3, 3, 0, 0]} maxBarSize={18} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Card>
          );
        })}
      </div>

      <Card title="Raccourcis">
        <Table head={['Écran', 'Usage']}>
          {[
            can('school.payments.create') && ['encaisser', 'Encaisser', 'Rechercher un élève, voir ses frais dus et imprimer le reçu'],
            ['journal', 'Journal de caisse', 'Paiements du jour ou d\'une période, totaux par devise et par mode, export'],
            ['impayes', 'Impayés', 'Reste à payer par élève et par classe, relances'],
            can('school.fees.read') && ['tarifs', 'Frais et tarifs', 'Types de frais, montants par niveau et section, échéances'],
            can('school.rates.read') && ['taux', 'Taux USD/CDF', 'Taux du jour et historique (jamais modifié)'],
          ].filter(Boolean).map((r) => {
            const [href, label, desc] = r as string[];
            return <tr key={href}><Td><Link className="font-medium text-brand-700 hover:underline" href={`${base}/${href}`}>{label}</Link></Td><Td className="text-slate-600">{desc}</Td></tr>;
          })}
        </Table>
      </Card>
    </>
  );
}

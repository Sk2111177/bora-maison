'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, Card, Field, Input, Spinner, Table, Td } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { fmtDay } from '@/lib/academics';
import { fmtRate, type CurrentRate, type Rate } from '@/lib/finance';
import { useSchool } from '@/lib/school';

export default function RatesPage() {
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const [cur, setCur] = useState<CurrentRate | null>(null);
  const [rows, setRows] = useState<Rate[] | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [form, setForm] = useState({ rate: '', source: 'Banque centrale du Congo', rateDate: '', note: '' });

  const load = useCallback(() => {
    api<CurrentRate>('/school/rates/current', { tenantId: t }).then(setCur).catch((e) => setMsg({ kind: 'error', text: e.message }));
    api<Rate[]>('/school/rates', { tenantId: t }).then(setRows).catch(() => undefined);
  }, [t]);
  useEffect(load, [load]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const rate = form.rate.replace(/[\s ]/g, '').replace(',', '.');
    if (!/^\d{1,12}(\.\d{1,6})?$/.test(rate) || Number(rate) <= 0) return setMsg({ kind: 'error', text: 'Taux invalide (ex. 2850 ou 2850,50).' });
    if (!window.confirm(`Enregistrer 1 USD = ${fmtRate(rate)} CDF${form.rateDate ? ` pour le ${fmtDay(form.rateDate)}` : ' pour aujourd\'hui'} ?\n\nUn taux enregistré ne peut plus être modifié ; en cas d'erreur, saisissez un nouveau taux (le plus récent s'applique aux paiements suivants).`)) return;
    try {
      await api('/school/rates', { method: 'POST', tenantId: t, body: { rate, source: form.source, ...(form.rateDate ? { rateDate: form.rateDate } : {}), ...(form.note ? { note: form.note } : {}) } });
      setMsg({ kind: 'success', text: 'Taux enregistré.' });
      setForm({ ...form, rate: '', note: '', rateDate: '' });
      load();
    } catch (err) { setMsg({ kind: 'error', text: (err as Error).message }); }
  }

  return (
    <>
      <h1 className="text-2xl font-semibold">Taux de change USD / CDF</h1>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {!cur ? <Spinner /> : (
        <Card>
          {cur.rate ? (
            <div className="flex flex-wrap items-end gap-x-8 gap-y-2">
              <div><div className="text-sm text-slate-500">Taux en vigueur</div><div className="text-3xl font-semibold">1 USD = {fmtRate(cur.rate.rate)} CDF</div></div>
              <div className="text-sm text-slate-600">Saisi pour le {fmtDay(cur.rate.rate_date)} · {cur.rate.source}</div>
              {!cur.usable && <Alert kind="warning">Taux de plus de {cur.maxAgeDays} jours : les encaissements qui demandent une conversion sont bloqués.</Alert>}
            </div>
          ) : <Alert kind="warning">Aucun taux enregistré.</Alert>}
          <p className="mt-3 text-sm text-slate-600">
            Chaque paiement garde le taux utilisé au moment de l'encaissement ; un nouveau taux ne modifie jamais les paiements passés.
            Devise de référence de l'établissement : <strong>{cur.baseCurrency}</strong>.
          </p>
        </Card>
      )}

      {can('school.rates.create') && !ctx.readOnly && (
        <Card title="Saisir un taux">
          <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="1 USD = … CDF"><Input inputMode="decimal" value={form.rate} onChange={(e) => setForm({ ...form, rate: e.target.value })} placeholder="2850" required /></Field>
            <Field label="Source"><Input value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })} minLength={2} maxLength={80} required /></Field>
            <Field label="Date" hint="Vide = aujourd'hui"><Input type="date" value={form.rateDate} max={cur?.today} onChange={(e) => setForm({ ...form, rateDate: e.target.value })} /></Field>
            <Field label="Note"><Input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} maxLength={500} /></Field>
            <div><Button type="submit">Enregistrer</Button></div>
          </form>
        </Card>
      )}

      <Card title="Historique">
        {!rows ? <Spinner /> : rows.length === 0 ? <p className="text-sm text-slate-600">Aucun taux.</p> : (
          <Table head={['Date', 'Taux', 'Source', 'Saisi par', 'Paiements', 'Note']}>
            {rows.map((r) => (
              <tr key={r.id}>
                <Td className="whitespace-nowrap">{fmtDay(r.rate_date)}</Td>
                <Td className="whitespace-nowrap font-medium">{fmtRate(r.rate)}</Td>
                <Td>{r.source}</Td>
                <Td>{r.created_by_name ?? '—'}<span className="block text-xs text-slate-500">{fmtDate(r.created_at)}</span></Td>
                <Td>{r.payment_count}</Td>
                <Td className="text-slate-600">{r.note ?? ''}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}

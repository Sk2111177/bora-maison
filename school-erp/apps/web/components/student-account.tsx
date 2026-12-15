'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Spinner, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { fmtDay, Pill } from '@/lib/academics';
import { METHODS, money, parseAmount, type Account, type Charge, type Currency } from '@/lib/finance';
import { useSchool } from '@/lib/school';

/** Carte « Compte de l'élève » : frais, réductions et paiements, totaux par devise. */
export function StudentAccount({ studentId }: { studentId: string }) {
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const w = !ctx.readOnly;
  const [a, setA] = useState<Account | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  const load = useCallback(() => {
    api<Account>(`/school/students/${studentId}/account`, { tenantId: t }).then(setA).catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, [t, studentId]);
  useEffect(load, [load]);

  async function run(fn: () => Promise<unknown>, ok: string) {
    setMsg(null);
    try { await fn(); setMsg({ kind: 'success', text: ok }); load(); } catch (e) { setMsg({ kind: 'error', text: (e as Error).message }); }
  }
  const post = (p: string, body: object) => api(p, { method: 'POST', tenantId: t, body });

  function reduce(c: Charge) {
    const v = window.prompt(`Réduction sur « ${c.label} » — reste à payer ${money(c.balance, c.currency)}.\n\nMontant en ${c.currency} :`);
    if (v === null) return;
    const amount = parseAmount(v);
    if (!amount) return setMsg({ kind: 'error', text: 'Montant invalide.' });
    const reason = window.prompt('Motif de la réduction (obligatoire, ex. bourse, fratrie, enfant d\'enseignant) :');
    if (!reason) return;
    void run(() => post(`/school/charges/${c.id}/reductions`, { amount, reason }), 'Réduction accordée.');
  }
  function cancelCharge(c: Charge) {
    const reason = window.prompt(`Annuler le frais « ${c.label} » (${money(c.amount, c.currency)}) ?\n\nMotif (obligatoire) :`);
    if (reason === null) return;
    void run(() => post(`/school/charges/${c.id}/cancel`, { reason }), 'Frais annulé.');
  }
  function cancelReduction(id: string) {
    const reason = window.prompt('Retirer cette réduction ?\n\nMotif (obligatoire) :');
    if (reason === null) return;
    void run(() => post(`/school/reductions/${id}/cancel`, { reason }), 'Réduction retirée.');
  }
  function addCharge() {
    const label = window.prompt('Libellé du frais (ex. Sortie pédagogique) :');
    if (!label) return;
    const cur = window.prompt('Devise (USD ou CDF) :', 'USD')?.trim().toUpperCase();
    if (cur !== 'USD' && cur !== 'CDF') return setMsg({ kind: 'error', text: 'Devise : USD ou CDF.' });
    const amount = parseAmount(window.prompt(`Montant en ${cur} :`) ?? '');
    if (!amount) return setMsg({ kind: 'error', text: 'Montant invalide.' });
    void run(() => post(`/school/students/${studentId}/charges`, { label, amount, currency: cur }), 'Frais ajouté.');
  }

  const canPay = w && can('school.payments.create');
  return (
    <Card title="Compte de l'élève" actions={
      <div className="flex flex-wrap gap-2">
        {w && can('school.fees.create') && <Button variant="secondary" onClick={addCharge}>Ajouter un frais</Button>}
        {canPay && <Link href={`/ecole/${t}/finances/encaisser?studentId=${studentId}`} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">Encaisser</Link>}
      </div>
    }>
      {msg && <div className="mb-4"><Alert kind={msg.kind}>{msg.text}</Alert></div>}
      {!a ? <Spinner /> : (
        <>
          <div className="mb-4 grid gap-3 sm:grid-cols-2">
            {(['USD', 'CDF'] as Currency[]).filter((c) => a.totals[c]).map((c) => (
              <div key={c} className="rounded-lg p-3 ring-1 ring-slate-200">
                <div className="text-sm text-slate-500">En {c}</div>
                <div className="text-xl font-semibold">{money(a.totals[c]!.balance, c)} <span className="text-sm font-normal text-slate-500">restant</span></div>
                <div className="text-xs text-slate-500">Dû {money(a.totals[c]!.due, c)} · réductions {money(a.totals[c]!.reduced, c)} · payé {money(a.totals[c]!.paid, c)}</div>
              </div>
            ))}
          </div>
          {a.charges.length === 0 ? <p className="text-sm text-slate-600">Aucun frais. Les frais sont créés à l'inscription à partir des tarifs de l'année.</p> : (
            <Table head={['Frais', 'Échéance', 'Montant', 'Payé', 'Reste', '']}>
              {a.charges.map((c) => (
                <tr key={c.id} className={c.status === 'cancelled' ? 'text-slate-400' : ''}>
                  <Td>
                    {c.label} {c.status === 'cancelled' && <Pill tone="red">Annulé</Pill>}
                    {c.year_name && <span className="block text-xs text-slate-500">{c.year_name}</span>}
                    {c.reductions.map((r) => (
                      <span key={r.id} className={`block text-xs ${r.status === 'active' ? 'text-emerald-700' : 'text-slate-400 line-through'}`}>
                        Réduction {money(r.amount, c.currency)} — {r.reason}
                        {r.status === 'active' && w && can('school.fees.validate') && <button className="ml-2 text-brand-700 hover:underline" onClick={() => cancelReduction(r.id)}>retirer</button>}
                      </span>
                    ))}
                    {c.cancel_reason && <span className="block text-xs">Motif : {c.cancel_reason}</span>}
                  </Td>
                  <Td className="whitespace-nowrap">{fmtDay(c.due_date)}</Td>
                  <Td className="whitespace-nowrap text-right">{money(c.amount, c.currency)}</Td>
                  <Td className="whitespace-nowrap text-right">{money(c.paid, c.currency)}</Td>
                  <Td className="whitespace-nowrap text-right font-medium">{money(c.balance, c.currency)}</Td>
                  <Td className="whitespace-nowrap text-right">
                    {c.status === 'open' && w && (
                      <div className="flex justify-end gap-3 text-sm">
                        {can('school.fees.validate') && c.balance !== '0.00' && <button className="text-brand-700 hover:underline" onClick={() => reduce(c)}>Réduction</button>}
                        {can('school.fees.cancel') && c.paid === '0.00' && <button className="text-red-700 hover:underline" onClick={() => cancelCharge(c)}>Annuler</button>}
                      </div>
                    )}
                  </Td>
                </tr>
              ))}
            </Table>
          )}
          {a.payments.length > 0 && can('school.payments.read') && (
            <div className="mt-6">
              <h3 className="mb-2 text-sm font-semibold text-slate-700">Paiements</h3>
              <Table head={['Date', 'Reçu', 'Montant', 'Mode', 'Caissier', 'Statut']}>
                {a.payments.map((p) => (
                  <tr key={p.id} className={p.status === 'cancelled' ? 'text-slate-400' : ''}>
                    <Td className="whitespace-nowrap">{fmtDay(p.paid_on)}</Td>
                    <Td className="whitespace-nowrap font-mono text-xs"><Link className="text-brand-700 hover:underline" href={`/ecole/${t}/finances/recus/${p.id}`}>{p.receipt_no}</Link></Td>
                    <Td className={`whitespace-nowrap text-right ${p.status === 'cancelled' ? 'line-through' : ''}`}>{money(p.amount, p.currency)}</Td>
                    <Td>{METHODS[p.method]}</Td>
                    <Td>{p.cashier ?? '—'}</Td>
                    <Td>{p.status === 'valid' ? <Pill tone="green">Valide</Pill> : <span title={p.cancel_reason ?? ''}><Pill tone="red">Annulé</Pill></span>}</Td>
                  </tr>
                ))}
              </Table>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, Card, Field, Input, Select, Spinner, Table, Td } from '@/components/ui';
import { api, download, fmtDate } from '@/lib/api';
import { fmtDay, newRef, Pill } from '@/lib/academics';
import { EXPENSE_STATUS, expenseTone, type Expense } from '@/lib/accounting';
import { fmtRate, money, parseAmount, type Currency } from '@/lib/finance';
import { useSchool } from '@/lib/school';
import { useSession } from '@/lib/session';

interface Options {
  expenseAccounts: { id: string; code: string; name: string }[];
  treasuryAccounts: { id: string; code: string; name: string; currency: Currency }[];
}
interface List { rows: Expense[]; totals: Partial<Record<Currency, Record<string, string>>>; pendingCount: number }

export default function ExpensesPage() {
  const { ctx, can } = useSchool();
  const { me } = useSession();
  const t = ctx.tenant.id;
  const w = !ctx.readOnly;
  const [status, setStatus] = useState('');
  const [list, setList] = useState<List | null>(null);
  const [opts, setOpts] = useState<Options | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [show, setShow] = useState(false);

  const load = useCallback(() => {
    const q = status ? `?status=${status}` : '';
    api<List>(`/school/expenses${q}`, { tenantId: t }).then(setList).catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, [t, status]);
  useEffect(load, [load]);
  useEffect(() => {
    if (can('school.expenses.create')) api<Options>('/school/expenses/options', { tenantId: t }).then(setOpts).catch(() => undefined);
  }, [t, can]);

  async function run(fn: () => Promise<unknown>, ok: string) {
    setMsg(null);
    try {
      await fn();
      setMsg({ kind: 'success', text: ok });
      load();
      return true;
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
      return false;
    }
  }
  const post = (p: string, body: object) => api(p, { method: 'POST', tenantId: t, body });

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Dépenses</h1>
        <div className="flex gap-2">
          {can('school.accounting.export') && <Button variant="secondary" onClick={() => download(`/school/expenses.csv${status ? `?status=${status}` : ''}`, t).catch((e) => setMsg({ kind: 'error', text: e.message }))}>Exporter (CSV)</Button>}
          {w && can('school.expenses.create') && <Button onClick={() => setShow(!show)}>Nouvelle dépense</Button>}
        </div>
      </div>
      <p className="text-sm text-slate-600">
        Une dépense est d'abord <strong>demandée</strong>, puis <strong>validée par une autre personne</strong> : c'est seulement à la validation que
        l'argent sort de la caisse et que l'écriture comptable est passée. Une dépense validée ne se supprime pas ; elle s'annule avec un motif
        (contre-passation).
      </p>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {show && opts && <ExpenseForm opts={opts} onSubmit={async (b) => { const ok = await run(() => post('/school/expenses', b), 'Dépense enregistrée : en attente de validation.'); if (ok) setShow(false); return ok; }} />}

      <Card title="Liste" actions={
        <div className="w-48"><Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filtrer par statut">
          <option value="">Tous les statuts</option>
          {Object.entries(EXPENSE_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select></div>
      }>
        {!list ? <Spinner /> : (
          <>
            <div className="mb-3 flex flex-wrap gap-4 text-sm">
              {list.pendingCount > 0 && <Pill tone="amber">{list.pendingCount} en attente de validation</Pill>}
              {(Object.entries(list.totals) as [Currency, Record<string, string>][]).map(([c, v]) => (
                <span key={c}>Validées en {c} : <strong>{money(v.validated ?? '0.00', c)}</strong></span>
              ))}
            </div>
            {list.rows.length === 0 ? <p className="text-sm text-slate-600">Aucune dépense.</p> : (
              <Table head={['N° / date', 'Compte', 'Bénéficiaire', 'Montant', 'Caisse', 'Statut', 'Actions']}>
                {list.rows.map((x) => (
                  <tr key={x.id}>
                    <Td className="whitespace-nowrap">{x.expense_no}<span className="block text-xs text-slate-500">{fmtDay(x.expense_date)}</span></Td>
                    <Td>{x.account_code} {x.account_name}<span className="block text-xs text-slate-500">{x.description}</span></Td>
                    <Td>{x.beneficiary}{x.reference && <span className="block text-xs text-slate-500">Réf. {x.reference}</span>}</Td>
                    <Td className="whitespace-nowrap font-medium">{money(x.amount, x.currency)}
                      {x.fx_usd_cdf && x.amount_base && <span className="block text-xs font-normal text-slate-500">= {money(x.amount_base, x.reference_currency!)} (taux {fmtRate(x.fx_usd_cdf)})</span>}
                    </Td>
                    <Td className="whitespace-nowrap">{x.treasury_code}</Td>
                    <Td>
                      <Pill tone={expenseTone(x.status)}>{EXPENSE_STATUS[x.status]}</Pill>
                      <span className="block text-xs text-slate-500">Demandée par {x.requested_by_name}</span>
                      {x.decided_by_name && <span className="block text-xs text-slate-500">{x.status === 'rejected' ? 'Rejetée' : 'Validée'} par {x.decided_by_name}, {fmtDate(x.decided_at)}</span>}
                      {x.decision_note && <span className="block text-xs text-slate-500">« {x.decision_note} »</span>}
                      {x.cancel_reason && <span className="block text-xs text-red-700">Annulée : {x.cancel_reason}</span>}
                    </Td>
                    <Td className="whitespace-nowrap">
                      {w && x.status === 'pending' && can('school.expenses.validate') && (x.requested_by === me?.user.id
                        ? <span className="text-xs text-slate-500">Une autre personne doit valider</span>
                        : <div className="flex flex-col items-start gap-1">
                            <button className="text-sm text-emerald-700 hover:underline" onClick={() => {
                              if (window.confirm(`Valider ${money(x.amount, x.currency)} pour ${x.beneficiary} ?\n\nL'argent sort de ${x.treasury_code} et l'écriture est passée.`)) {
                                void run(() => post(`/school/expenses/${x.id}/validate`, {}), 'Dépense validée et comptabilisée.');
                              }
                            }}>Valider</button>
                            <button className="text-sm text-red-700 hover:underline" onClick={() => {
                              const note = window.prompt('Motif du rejet (obligatoire) :');
                              if (note && note.trim().length >= 3) void run(() => post(`/school/expenses/${x.id}/reject`, { note }), 'Dépense rejetée.');
                            }}>Rejeter</button>
                          </div>)}
                      {w && x.status === 'validated' && can('school.expenses.cancel') && (
                        <button className="text-sm text-red-700 hover:underline" onClick={() => {
                          const reason = window.prompt("Motif de l'annulation (obligatoire). L'argent revient en caisse par contre-passation :");
                          if (reason && reason.trim().length >= 3) void run(() => post(`/school/expenses/${x.id}/cancel`, { reason }), 'Dépense annulée (contre-passation).');
                        }}>Annuler</button>
                      )}
                    </Td>
                  </tr>
                ))}
              </Table>
            )}
          </>
        )}
      </Card>
    </>
  );
}

function ExpenseForm({ opts, onSubmit }: { opts: Options; onSubmit: (b: object) => Promise<boolean> }) {
  const [f, setF] = useState({ accountId: '', treasuryAccountId: '', amount: '', beneficiary: '', reference: '', description: '', expenseDate: '' });
  const [ref] = useState(newRef);
  const [err, setErr] = useState<string | null>(null);
  const tr = opts.treasuryAccounts.find((x) => x.id === f.treasuryAccountId);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    const amount = parseAmount(f.amount);
    if (!amount) return setErr('Montant invalide.');
    await onSubmit({ accountId: f.accountId, treasuryAccountId: f.treasuryAccountId, amount, beneficiary: f.beneficiary, description: f.description,
      ...(f.reference ? { reference: f.reference } : {}), ...(f.expenseDate ? { expenseDate: f.expenseDate } : {}), clientRef: ref });
  }

  return (
    <Card title="Nouvelle demande de dépense">
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {err && <div className="sm:col-span-2 lg:col-span-3"><Alert>{err}</Alert></div>}
        <Field label="Nature (compte de charge)"><Select value={f.accountId} onChange={(e) => setF({ ...f, accountId: e.target.value })} required>
          <option value="">—</option>
          {opts.expenseAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
        </Select></Field>
        <Field label="Payée depuis"><Select value={f.treasuryAccountId} onChange={(e) => setF({ ...f, treasuryAccountId: e.target.value })} required>
          <option value="">—</option>
          {opts.treasuryAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name} ({a.currency})</option>)}
        </Select></Field>
        <Field label={`Montant${tr ? ` (${tr.currency})` : ''}`} hint="La devise est celle de la caisse"><Input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required /></Field>
        <Field label="Bénéficiaire"><Input value={f.beneficiary} minLength={2} maxLength={200} onChange={(e) => setF({ ...f, beneficiary: e.target.value })} required /></Field>
        <Field label="Référence (facture, bon…)"><Input value={f.reference} maxLength={120} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
        <Field label="Date" hint="Vide = aujourd'hui"><Input type="date" value={f.expenseDate} onChange={(e) => setF({ ...f, expenseDate: e.target.value })} /></Field>
        <div className="sm:col-span-2 lg:col-span-3"><Field label="Description"><Input value={f.description} minLength={3} maxLength={1000} onChange={(e) => setF({ ...f, description: e.target.value })} required /></Field></div>
        <div><Button type="submit">Enregistrer la demande</Button></div>
      </form>
    </Card>
  );
}

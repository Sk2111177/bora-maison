'use client';

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Alert, Button, Card, Field, Input, Select, Spinner, Table, Td } from '@/components/ui';
import { api, download, fmtDate } from '@/lib/api';
import { fmtDay, Pill } from '@/lib/academics';
import { ACCOUNT_KINDS, JOURNALS, SOURCES, SYSTEM_ROLES, TREASURY_KINDS, type Entry, type LedgerAccount } from '@/lib/accounting';
import { fmtAmount, fmtRate, money, parseAmount, sumAmounts, type Currency } from '@/lib/finance';
import { useSchool } from '@/lib/school';

const TABS = [
  ['journal', 'Journal'], ['ledger', 'Grand livre'], ['balance', 'Balance'], ['result', 'Compte de résultat'],
  ['chart', 'Plan comptable'], ['manual', 'Écriture manuelle'], ['close', 'Clôture'],
] as const;
type Tab = (typeof TABS)[number][0];

type Msg = { kind: 'error' | 'success'; text: string } | null;

export default function AccountingPage() {
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const [tab, setTab] = useState<Tab>('journal');
  const [accounts, setAccounts] = useState<LedgerAccount[] | null>(null);
  const [base, setBase] = useState<Currency>(ctx.tenant.base_currency as Currency);
  const [msg, setMsg] = useState<Msg>(null);
  const [ledgerAccount, setLedgerAccount] = useState('');

  const loadAccounts = useCallback(() => {
    api<{ baseCurrency: Currency; accounts: LedgerAccount[] }>('/school/accounting/accounts', { tenantId: t })
      .then((r) => { setAccounts(r.accounts); setBase(r.baseCurrency); })
      .catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, [t]);
  useEffect(loadAccounts, [loadAccounts]);

  const visible = TABS.filter(([k]) => (k === 'manual' ? can('school.accounting.create') && !ctx.readOnly : true));
  const openLedger = (id: string) => { setLedgerAccount(id); setTab('ledger'); };

  return (
    <>
      <h1 className="text-2xl font-semibold">Comptabilité</h1>
      <p className="text-sm text-slate-600">
        Partie double : chaque opération (encaissement, dépense, virement, écart de caisse) produit automatiquement une écriture équilibrée.
        Les états sont exprimés en <strong>{base}</strong> (devise de référence), au taux figé de chaque opération ; chaque ligne garde aussi son
        montant et sa devise d'origine.
      </p>
      <nav className="flex flex-wrap gap-1 border-b border-slate-200 print:hidden" role="tablist">
        {visible.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => { setTab(k); setMsg(null); }}
            className={`-mb-px rounded-t-lg border-b-2 px-3 py-2 text-sm font-medium ${tab === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-600 hover:text-slate-900'}`}>
            {label}
          </button>
        ))}
      </nav>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {!accounts ? <Spinner /> : (
        <>
          {tab === 'journal' && <JournalTab t={t} base={base} setMsg={setMsg} onAccount={openLedger} />}
          {tab === 'ledger' && <LedgerTab t={t} base={base} accounts={accounts} accountId={ledgerAccount} setAccountId={setLedgerAccount} setMsg={setMsg} />}
          {tab === 'balance' && <BalanceTab t={t} base={base} setMsg={setMsg} onAccount={openLedger} />}
          {tab === 'result' && <ResultTab t={t} base={base} setMsg={setMsg} onAccount={openLedger} />}
          {tab === 'chart' && <ChartTab t={t} accounts={accounts} reload={loadAccounts} setMsg={setMsg} onAccount={openLedger} />}
          {tab === 'manual' && <ManualTab t={t} base={base} accounts={accounts} setMsg={setMsg} done={() => { loadAccounts(); setTab('journal'); }} />}
          {tab === 'close' && <CloseTab t={t} setMsg={setMsg} />}
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------

function PeriodBar({ from, to, setFrom, setTo, children }: { from: string; to: string; setFrom: (v: string) => void; setTo: (v: string) => void; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end gap-3 print:hidden">
      <Field label="Du"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
      <Field label="Au"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
      {children}
    </div>
  );
}

function usePeriod() {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const qs = [from && `from=${from}`, to && `to=${to}`].filter(Boolean).join('&');
  return { from, to, setFrom, setTo, qs };
}

const Amt = ({ v }: { v: string }) => <>{v === '0.00' ? '' : fmtAmount(v)}</>;

function EntryCard({ e, base, onAccount, actions }: { e: Entry; base: Currency; onAccount?: (id: string) => void; actions?: ReactNode }) {
  return (
    <div className="rounded-lg ring-1 ring-slate-200">
      <div className="flex flex-wrap items-baseline justify-between gap-2 bg-slate-50 px-4 py-2 text-sm">
        <div>
          <span className="font-semibold">{e.entry_no}</span> · {fmtDay(e.entry_date)} · <Pill>{e.journal}</Pill> <span className="ml-1">{e.label}</span>
        </div>
        <div className="text-xs text-slate-500">
          {SOURCES[e.source_type]}{e.created_by_name ? ` · ${e.created_by_name}` : ''}
          {e.reversal_of_no && <> · contre-passe <strong>{e.reversal_of_no}</strong></>}
          {e.reversed_by_no && <> · <span className="text-red-700">contre-passée par {e.reversed_by_no}</span></>}
          {actions}
        </div>
      </div>
      {e.reason && <div className="px-4 pt-2 text-xs text-slate-600">Motif : {e.reason}</div>}
      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead className="text-xs text-slate-500">
            <tr><th className="px-4 py-1 text-left font-medium">Compte</th><th className="px-4 py-1 text-left font-medium">Libellé</th>
              <th className="px-4 py-1 text-right font-medium">Montant d'origine</th><th className="px-4 py-1 text-right font-medium">Débit ({base})</th><th className="px-4 py-1 text-right font-medium">Crédit ({base})</th></tr>
          </thead>
          <tbody>
            {e.lines.map((l) => (
              <tr key={l.line_no} className="border-t border-slate-100">
                <td className={`whitespace-nowrap px-4 py-1.5 ${l.credit !== '0.00' ? 'pl-10' : ''}`}>
                  <button className="text-brand-700 hover:underline" onClick={() => onAccount?.(l.account_id)}>{l.account_code}</button> {l.account_name}
                </td>
                <td className="px-4 py-1.5 text-slate-600">{l.label ?? ''}</td>
                <td className="whitespace-nowrap px-4 py-1.5 text-right text-slate-500">
                  {l.currency !== base ? <>{money(l.debit !== '0.00' ? l.debit : l.credit, l.currency)}{l.fx_usd_cdf && <span className="block text-xs">taux {fmtRate(l.fx_usd_cdf)}</span>}</> : ''}
                </td>
                <td className="whitespace-nowrap px-4 py-1.5 text-right"><Amt v={l.debit_base} /></td>
                <td className="whitespace-nowrap px-4 py-1.5 text-right"><Amt v={l.credit_base} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function JournalTab({ t, base, setMsg, onAccount }: { t: string; base: Currency; setMsg: (m: Msg) => void; onAccount: (id: string) => void }) {
  const { can, ctx } = useSchool();
  const p = usePeriod();
  const [journal, setJournal] = useState('');
  const [search, setSearch] = useState('');
  const [data, setData] = useState<{ from: string; to: string; entries: Entry[]; totals: { debit: string; credit: string }; truncated: boolean } | null>(null);
  const q = [p.qs, journal && `journal=${journal}`, search && `search=${encodeURIComponent(search)}`].filter(Boolean).join('&');

  const load = useCallback(() => {
    api<NonNullable<typeof data>>(`/school/accounting/journal${q ? `?${q}` : ''}`, { tenantId: t })
      .then((r) => { setData(r); if (!p.from) p.setFrom(r.from); if (!p.to) p.setTo(r.to); })
      .catch((e) => setMsg({ kind: 'error', text: e.message }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, q]);
  useEffect(load, [load]);

  async function reverse(e: Entry) {
    const reason = window.prompt(`Contre-passer l'écriture ${e.entry_no} ? Motif (obligatoire) :`);
    if (!reason || reason.trim().length < 3) return;
    try {
      await api(`/school/accounting/entries/${e.id}/reverse`, { method: 'POST', tenantId: t, body: { reason } });
      setMsg({ kind: 'success', text: `Écriture ${e.entry_no} contre-passée.` });
      load();
    } catch (err) { setMsg({ kind: 'error', text: (err as Error).message }); }
  }

  return (
    <Card>
      <PeriodBar {...p}>
        <Field label="Journal"><Select value={journal} onChange={(e) => setJournal(e.target.value)}>
          <option value="">Tous</option>{Object.entries(JOURNALS).map(([k, v]) => <option key={k} value={k}>{k} — {v}</option>)}
        </Select></Field>
        <Field label="Recherche"><Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="N° ou libellé" /></Field>
        {can('school.accounting.export') && <Button variant="secondary" onClick={() => download(`/school/accounting/journal.csv${q ? `?${q}` : ''}`, t).catch((e) => setMsg({ kind: 'error', text: e.message }))}>Exporter (CSV)</Button>}
      </PeriodBar>
      {!data ? <Spinner /> : (
        <div className="mt-4 space-y-3">
          <p className="text-sm">{data.entries.length} écriture(s) · Total débit <strong>{money(data.totals.debit, base)}</strong> · Total crédit <strong>{money(data.totals.credit, base)}</strong></p>
          {data.truncated && <Alert kind="warning">Affichage limité aux 1 000 premières écritures : réduisez la période.</Alert>}
          {data.entries.length === 0 && <p className="text-sm text-slate-600">Aucune écriture sur la période.</p>}
          {data.entries.map((e) => (
            <EntryCard key={e.id} e={e} base={base} onAccount={onAccount} actions={
              e.source_type === 'manual' && !e.reversed_by_no && can('school.accounting.create') && !ctx.readOnly
                ? <> · <button className="text-red-700 hover:underline" onClick={() => reverse(e)}>Contre-passer</button></> : null
            } />
          ))}
        </div>
      )}
    </Card>
  );
}

function LedgerTab({ t, base, accounts, accountId, setAccountId, setMsg }: {
  t: string; base: Currency; accounts: LedgerAccount[]; accountId: string; setAccountId: (v: string) => void; setMsg: (m: Msg) => void;
}) {
  const p = usePeriod();
  const [data, setData] = useState<any>(null);
  useEffect(() => {
    if (!accountId) { setData(null); return; }
    api(`/school/accounting/ledger/${accountId}${p.qs ? `?${p.qs}` : ''}`, { tenantId: t })
      .then((r) => { setData(r); if (!p.from) p.setFrom(r.from); if (!p.to) p.setTo(r.to); })
      .catch((e) => setMsg({ kind: 'error', text: e.message }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, accountId, p.qs]);
  const ccy: Currency | null = data?.account.currency ?? null;
  return (
    <Card>
      <PeriodBar {...p}>
        <Field label="Compte"><Select value={accountId} onChange={(e) => setAccountId(e.target.value)} className="min-w-72">
          <option value="">Choisir un compte…</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
        </Select></Field>
      </PeriodBar>
      {!accountId ? <p className="mt-4 text-sm text-slate-600">Choisissez un compte pour afficher ses mouvements et son solde progressif.</p> : !data ? <Spinner /> : (
        <div className="mt-4 space-y-3">
          <h2 className="font-semibold">{data.account.code} {data.account.name}</h2>
          <p className="text-sm">
            Solde au {fmtDay(data.from)} : <strong>{money(data.opening.base, base)}</strong>{ccy && ccy !== base && <> ({money(data.opening.native, ccy)})</>} ·
            Solde au {fmtDay(data.to)} : <strong>{money(data.closing.base, base)}</strong>{ccy && ccy !== base && <> ({money(data.closing.native, ccy)})</>}
            <span className="block text-xs text-slate-500">Solde positif = débiteur, négatif = créditeur.</span>
          </p>
          {data.rows.length === 0 ? <p className="text-sm text-slate-600">Aucun mouvement sur la période.</p> : (
            <Table head={['Date', 'N°', 'Libellé', ...(ccy && ccy !== base ? [`Montant (${ccy})`] : []), `Débit (${base})`, `Crédit (${base})`, `Solde (${base})`, ...(ccy && ccy !== base ? [`Solde (${ccy})`] : [])]}>
              {data.rows.map((r: any, i: number) => (
                <tr key={i}>
                  <Td className="whitespace-nowrap">{fmtDay(r.entry_date)}</Td>
                  <Td className="whitespace-nowrap text-slate-600">{r.entry_no} <Pill>{r.journal}</Pill></Td>
                  <Td>{r.entry_label}{r.label && <span className="block text-xs text-slate-500">{r.label}</span>}</Td>
                  {ccy && ccy !== base && <Td className="whitespace-nowrap text-right text-slate-500">{r.debit !== '0.00' ? fmtAmount(r.debit) : `−${fmtAmount(r.credit)}`}</Td>}
                  <Td className="whitespace-nowrap text-right"><Amt v={r.debit_base} /></Td>
                  <Td className="whitespace-nowrap text-right"><Amt v={r.credit_base} /></Td>
                  <Td className="whitespace-nowrap text-right font-medium">{fmtAmount(r.balance_base)}</Td>
                  {ccy && ccy !== base && <Td className="whitespace-nowrap text-right font-medium">{fmtAmount(r.balance_native)}</Td>}
                </tr>
              ))}
            </Table>
          )}
          <p className="text-sm">Totaux de la période : débit <strong>{money(data.totals.debit, base)}</strong> · crédit <strong>{money(data.totals.credit, base)}</strong></p>
        </div>
      )}
    </Card>
  );
}

function BalanceTab({ t, base, setMsg, onAccount }: { t: string; base: Currency; setMsg: (m: Msg) => void; onAccount: (id: string) => void }) {
  const { can } = useSchool();
  const p = usePeriod();
  const [data, setData] = useState<any>(null);
  useEffect(() => {
    api(`/school/accounting/balance${p.qs ? `?${p.qs}` : ''}`, { tenantId: t })
      .then((r) => { setData(r); if (!p.from) p.setFrom(r.from); if (!p.to) p.setTo(r.to); })
      .catch((e) => setMsg({ kind: 'error', text: e.message }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, p.qs]);
  const split = (v: string) => (v.startsWith('-') ? ['', v.slice(1)] : [v, '']);
  return (
    <Card>
      <PeriodBar {...p}>
        {can('school.accounting.export') && <Button variant="secondary" onClick={() => download(`/school/accounting/balance.csv${p.qs ? `?${p.qs}` : ''}`, t).catch((e) => setMsg({ kind: 'error', text: e.message }))}>Exporter (CSV)</Button>}
        <Button variant="secondary" onClick={() => window.print()}>Imprimer</Button>
      </PeriodBar>
      {!data ? <Spinner /> : (
        <div className="mt-4 space-y-3">
          <h2 className="font-semibold">Balance générale du {fmtDay(data.from)} au {fmtDay(data.to)} — en {base}</h2>
          {data.balanced ? <Alert kind="success">Balance équilibrée : total des débits = total des crédits.</Alert> : <Alert>Balance déséquilibrée : contactez le support.</Alert>}
          <Table head={['Compte', 'Intitulé', 'Solde initial D', 'Solde initial C', 'Mouvements D', 'Mouvements C', 'Solde final D', 'Solde final C']}>
            {data.rows.map((r: any) => {
              const [od, oc] = split(r.opening);
              const [cd, cc] = split(r.closing);
              return (
                <tr key={r.id}>
                  <Td><button className="text-brand-700 hover:underline" onClick={() => onAccount(r.id)}>{r.code}</button></Td>
                  <Td>{r.name}</Td>
                  <Td className="whitespace-nowrap text-right"><Amt v={od || '0.00'} /></Td>
                  <Td className="whitespace-nowrap text-right"><Amt v={oc || '0.00'} /></Td>
                  <Td className="whitespace-nowrap text-right"><Amt v={r.debit} /></Td>
                  <Td className="whitespace-nowrap text-right"><Amt v={r.credit} /></Td>
                  <Td className="whitespace-nowrap text-right font-medium"><Amt v={cd || '0.00'} /></Td>
                  <Td className="whitespace-nowrap text-right font-medium"><Amt v={cc || '0.00'} /></Td>
                </tr>
              );
            })}
            <tr className="bg-slate-50 font-semibold">
              <Td>Total</Td><Td>{''}</Td><Td>{''}</Td><Td>{''}</Td>
              <Td className="whitespace-nowrap text-right">{fmtAmount(data.totals.debit)}</Td>
              <Td className="whitespace-nowrap text-right">{fmtAmount(data.totals.credit)}</Td>
              <Td className="whitespace-nowrap text-right">{fmtAmount(data.totals.closingDebit)}</Td>
              <Td className="whitespace-nowrap text-right">{fmtAmount(data.totals.closingCredit)}</Td>
            </tr>
          </Table>
        </div>
      )}
    </Card>
  );
}

function ResultTab({ t, base, setMsg, onAccount }: { t: string; base: Currency; setMsg: (m: Msg) => void; onAccount: (id: string) => void }) {
  const p = usePeriod();
  const [data, setData] = useState<any>(null);
  useEffect(() => {
    api(`/school/accounting/income-statement${p.qs ? `?${p.qs}` : ''}`, { tenantId: t })
      .then((r) => { setData(r); if (!p.from) p.setFrom(r.from); if (!p.to) p.setTo(r.to); })
      .catch((e) => setMsg({ kind: 'error', text: e.message }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, p.qs]);
  const section = (title: string, rows: any[], total: string) => (
    <div>
      <h3 className="mb-1 font-semibold">{title}</h3>
      <Table head={['Compte', 'Intitulé', `Montant (${base})`]}>
        {rows.map((r) => (
          <tr key={r.id}>
            <Td><button className="text-brand-700 hover:underline" onClick={() => onAccount(r.id)}>{r.code}</button></Td>
            <Td>{r.name}</Td>
            <Td className="whitespace-nowrap text-right">{fmtAmount(r.amount)}</Td>
          </tr>
        ))}
        <tr className="bg-slate-50 font-semibold"><Td>Total</Td><Td>{''}</Td><Td className="whitespace-nowrap text-right">{fmtAmount(total)}</Td></tr>
      </Table>
    </div>
  );
  const chart = data?.monthly.map((m: any) => ({ month: m.month, Produits: Number(m.income), Charges: Number(m.expense) })) ?? [];
  return (
    <Card>
      <PeriodBar {...p}><Button variant="secondary" onClick={() => window.print()}>Imprimer</Button></PeriodBar>
      {!data ? <Spinner /> : (
        <div className="mt-4 space-y-5">
          <h2 className="font-semibold">Compte de résultat du {fmtDay(data.from)} au {fmtDay(data.to)} — en {base}</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <Card><div className="text-sm text-slate-500">Produits</div><div className="text-xl font-semibold">{money(data.totals.income, base)}</div></Card>
            <Card><div className="text-sm text-slate-500">Charges</div><div className="text-xl font-semibold">{money(data.totals.expense, base)}</div></Card>
            <Card><div className="text-sm text-slate-500">Résultat</div>
              <div className={`text-xl font-semibold ${data.totals.result.startsWith('-') ? 'text-red-700' : 'text-emerald-700'}`}>{money(data.totals.result, base)}</div>
              <div className="text-xs text-slate-500">{data.totals.result.startsWith('-') ? 'Perte' : 'Excédent'}</div></Card>
          </div>
          {chart.length > 0 && (
            <div className="h-64 print:hidden" aria-label="Produits et charges par mois">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chart} margin={{ left: 8, right: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                  <XAxis dataKey="month" tick={{ fontSize: 12 }} />
                  <YAxis tick={{ fontSize: 12 }} width={70} tickFormatter={(v) => new Intl.NumberFormat('fr-FR', { notation: 'compact' }).format(v)} />
                  <Tooltip formatter={(v) => `${new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v))} ${base}`} />
                  <Legend />
                  <Bar dataKey="Produits" fill="#257de0" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="Charges" fill="#e0712f" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
          <div className="grid gap-5 lg:grid-cols-2">
            {section('Produits', data.income, data.totals.income)}
            {section('Charges', data.expense, data.totals.expense)}
          </div>
          <p className="text-xs text-slate-500">
            Les frais scolaires sont constatés en produits à l'encaissement (comptabilité de trésorerie) : les frais dus non encaissés figurent dans
            « Impayés », pas ici.
          </p>
        </div>
      )}
    </Card>
  );
}

function ChartTab({ t, accounts, reload, setMsg, onAccount }: { t: string; accounts: LedgerAccount[]; reload: () => void; setMsg: (m: Msg) => void; onAccount: (id: string) => void }) {
  const { can, ctx } = useSchool();
  const manage = can('school.accounting.manage') && !ctx.readOnly;
  const [f, setF] = useState({ code: '', name: '', kind: 'expense', treasuryKind: '', currency: 'USD' });
  async function run(fn: () => Promise<unknown>, ok: string) {
    try { await fn(); setMsg({ kind: 'success', text: ok }); reload(); } catch (e) { setMsg({ kind: 'error', text: (e as Error).message }); }
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    const body: Record<string, unknown> = { code: f.code.trim(), name: f.name.trim(), kind: f.kind };
    if (f.treasuryKind) { body.treasuryKind = f.treasuryKind; body.currency = f.currency; }
    void run(() => api('/school/accounting/accounts', { method: 'POST', tenantId: t, body }), 'Compte créé.').then(() => setF({ ...f, code: '', name: '' }));
  }
  const classes = [...new Set(accounts.map((a) => a.class))];
  const CLASS_NAMES: Record<number, string> = { 1: 'Capitaux', 2: 'Immobilisations', 3: 'Stocks', 4: 'Tiers', 5: 'Trésorerie', 6: 'Charges', 7: 'Produits', 8: 'Autres' };
  return (
    <>
      {manage && (
        <Card title="Ajouter un compte">
          <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <Field label="Numéro" hint="Ex. 6042, 5713"><Input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} pattern="[1-9][0-9]{1,9}" required /></Field>
            <Field label="Intitulé"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} minLength={2} maxLength={120} required /></Field>
            <Field label="Nature"><Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value, treasuryKind: e.target.value === 'asset' ? f.treasuryKind : '' })}>
              {Object.entries(ACCOUNT_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select></Field>
            {f.kind === 'asset' && <Field label="Trésorerie" hint="Classe 5 uniquement"><Select value={f.treasuryKind} onChange={(e) => setF({ ...f, treasuryKind: e.target.value })}>
              <option value="">Non</option>{Object.entries(TREASURY_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select></Field>}
            {f.treasuryKind && <Field label="Devise"><Select value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}><option>USD</option><option>CDF</option></Select></Field>}
            <div className="flex items-end"><Button type="submit">Ajouter</Button></div>
          </form>
          <p className="mt-2 text-xs text-slate-500">Un compte n'est jamais supprimé : désactivez-le s'il ne sert plus. Son numéro, sa nature et sa devise ne changent plus après création.</p>
        </Card>
      )}
      {classes.map((cl) => (
        <Card key={cl} title={`Classe ${cl} — ${CLASS_NAMES[cl] ?? ''}`}>
          <Table head={['Compte', 'Intitulé', 'Nature', 'Mouvements', '']}>
            {accounts.filter((a) => a.class === cl).map((a) => (
              <tr key={a.id} className={a.is_active ? '' : 'opacity-60'}>
                <Td className="font-medium"><button className="text-brand-700 hover:underline" onClick={() => onAccount(a.id)}>{a.code}</button></Td>
                <Td>{a.name}
                  <span className="mt-1 flex flex-wrap gap-1">
                    {a.treasury_kind && <Pill tone="blue">{TREASURY_KINDS[a.treasury_kind]} {a.currency}</Pill>}
                    {a.is_default_treasury && <Pill tone="green">par défaut</Pill>}
                    {a.system_role && <Pill>{SYSTEM_ROLES[a.system_role]}</Pill>}
                    {!a.is_active && <Pill tone="red">désactivé</Pill>}
                  </span>
                </Td>
                <Td>{ACCOUNT_KINDS[a.kind]}</Td>
                <Td className="whitespace-nowrap">{a.line_count}{a.balance_native && a.line_count > 0 && <span className="block text-xs text-slate-500">Solde {money(a.balance_native, a.currency!)}</span>}</Td>
                <Td className="whitespace-nowrap">
                  {manage && !a.system_role && (
                    <button className="text-sm text-brand-700 hover:underline" onClick={() => run(() => api(`/school/accounting/accounts/${a.id}`, { method: 'PATCH', tenantId: t, body: { isActive: !a.is_active } }), a.is_active ? 'Compte désactivé.' : 'Compte réactivé.')}>
                      {a.is_active ? 'Désactiver' : 'Réactiver'}
                    </button>
                  )}
                  {manage && a.treasury_kind && a.is_active && !a.is_default_treasury && (
                    <button className="ml-3 text-sm text-brand-700 hover:underline" onClick={() => run(() => api(`/school/accounting/accounts/${a.id}`, { method: 'PATCH', tenantId: t, body: { isDefaultTreasury: true } }), 'Compte par défaut modifié.')}>
                      Par défaut
                    </button>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        </Card>
      ))}
    </>
  );
}

function ManualTab({ t, base, accounts, setMsg, done }: { t: string; base: Currency; accounts: LedgerAccount[]; setMsg: (m: Msg) => void; done: () => void }) {
  const [currency, setCurrency] = useState<Currency>(base);
  const [label, setLabel] = useState('');
  const [date, setDate] = useState('');
  const empty = { accountId: '', debit: '', credit: '', label: '' };
  const [lines, setLines] = useState([{ ...empty }, { ...empty }]);
  const usable = accounts.filter((a) => a.is_active && (!a.currency || a.currency === currency));
  const parsed = lines.map((l) => ({ ...l, d: l.debit ? parseAmount(l.debit) : null, c: l.credit ? parseAmount(l.credit) : null }));
  const totalD = sumAmounts(parsed.map((l) => l.d ?? '0'));
  const totalC = sumAmounts(parsed.map((l) => l.c ?? '0'));
  const balanced = totalD === totalC && totalD !== '0.00';
  const set = (i: number, k: keyof typeof empty, v: string) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: v, ...(k === 'debit' && v ? { credit: '' } : k === 'credit' && v ? { debit: '' } : {}) } : l)));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const bad = parsed.find((l) => !l.accountId || (!l.d && !l.c) || (l.debit && !l.d) || (l.credit && !l.c));
    if (bad) return setMsg({ kind: 'error', text: 'Chaque ligne doit avoir un compte et un montant valide au débit ou au crédit.' });
    if (!balanced) return setMsg({ kind: 'error', text: `Écriture déséquilibrée : débit ${fmtAmount(totalD)} ≠ crédit ${fmtAmount(totalC)}.` });
    if (!window.confirm(`Enregistrer l'écriture « ${label} » (${money(totalD, currency)}) ?\n\nUne écriture enregistrée ne se modifie pas ; elle se corrige par contre-passation.`)) return;
    try {
      const r = await api<Entry>('/school/accounting/entries', { method: 'POST', tenantId: t, body: {
        label, currency, ...(date ? { entryDate: date } : {}),
        lines: parsed.map((l) => ({ accountId: l.accountId, ...(l.d ? { debit: l.d } : { credit: l.c }), ...(l.label ? { label: l.label } : {}) })),
      } });
      setMsg({ kind: 'success', text: `Écriture ${r.entry_no} enregistrée.` });
      done();
    } catch (err) { setMsg({ kind: 'error', text: (err as Error).message }); }
  }

  return (
    <Card title="Écriture manuelle (opérations diverses)">
      <form onSubmit={submit} className="space-y-3">
        <p className="text-sm text-slate-600">
          Pour les opérations qui ne passent ni par l'encaissement, ni par les dépenses, ni par la trésorerie (apport du promoteur, dette fournisseur,
          correction…). Une écriture est saisie dans une seule devise et doit être équilibrée dans cette devise.
        </p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Libellé"><Input value={label} onChange={(e) => setLabel(e.target.value)} minLength={2} maxLength={300} required /></Field>
          <Field label="Devise"><Select value={currency} onChange={(e) => setCurrency(e.target.value as Currency)}><option>USD</option><option>CDF</option></Select></Field>
          <Field label="Date" hint="Vide = aujourd'hui"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        </div>
        {currency !== base && <Alert kind="info">Montants convertis en {base} au taux du jour de l'écriture ; un écart d'arrondi éventuel est passé en gain ou perte de change.</Alert>}
        <div className="space-y-2">
          {lines.map((l, i) => (
            <div key={i} className="grid gap-2 sm:grid-cols-[2fr_1fr_1fr_2fr_auto]">
              <Select value={l.accountId} onChange={(e) => set(i, 'accountId', e.target.value)} aria-label={`Compte ligne ${i + 1}`} required>
                <option value="">Compte…</option>
                {usable.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
              </Select>
              <Input placeholder="Débit" inputMode="decimal" value={l.debit} onChange={(e) => set(i, 'debit', e.target.value)} aria-label={`Débit ligne ${i + 1}`} />
              <Input placeholder="Crédit" inputMode="decimal" value={l.credit} onChange={(e) => set(i, 'credit', e.target.value)} aria-label={`Crédit ligne ${i + 1}`} />
              <Input placeholder="Libellé de ligne (facultatif)" value={l.label} maxLength={300} onChange={(e) => set(i, 'label', e.target.value)} />
              <Button type="button" variant="secondary" disabled={lines.length <= 2} onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label="Retirer la ligne">×</Button>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <Button type="button" variant="secondary" onClick={() => setLines([...lines, { ...empty }])} disabled={lines.length >= 50}>Ajouter une ligne</Button>
          <span className="text-sm">Débit <strong>{money(totalD, currency)}</strong> · Crédit <strong>{money(totalC, currency)}</strong></span>
          {balanced ? <Pill tone="green">Équilibrée</Pill> : <Pill tone="amber">Non équilibrée</Pill>}
        </div>
        <Button type="submit" disabled={!balanced}>Enregistrer l'écriture</Button>
      </form>
    </Card>
  );
}

function CloseTab({ t, setMsg }: { t: string; setMsg: (m: Msg) => void }) {
  const { can, ctx } = useSchool();
  const [s, setS] = useState<any>(null);
  const [date, setDate] = useState('');
  const [reason, setReason] = useState('');
  const load = useCallback(() => {
    api('/school/accounting/settings', { tenantId: t }).then(setS).catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, [t, setMsg]);
  useEffect(load, [load]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!window.confirm(`Clôturer la comptabilité jusqu'au ${fmtDay(date)} inclus ?\n\nPlus aucune écriture (encaissement, dépense, annulation, écriture manuelle) ne pourra être datée de cette période. Cette action est IRRÉVERSIBLE.`)) return;
    try {
      await api('/school/accounting/lock', { method: 'POST', tenantId: t, body: { lockedUntil: date, reason } });
      setMsg({ kind: 'success', text: `Comptabilité clôturée jusqu'au ${fmtDay(date)}.` });
      setDate(''); setReason('');
      load();
    } catch (err) { setMsg({ kind: 'error', text: (err as Error).message }); }
  }

  if (!s) return <Spinner />;
  return (
    <Card title="Clôture des périodes">
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <div><dt className="text-slate-500">Clôturée jusqu'au</dt><dd className="font-semibold">{s.locked_until ? fmtDay(s.locked_until) : 'Aucune clôture'}</dd></div>
        <div><dt className="text-slate-500">Dernière clôture</dt><dd>{s.locked_until ? `${s.updated_by_name ?? '—'}, ${fmtDate(s.updated_at)}` : '—'}</dd></div>
        <div><dt className="text-slate-500">Première écriture</dt><dd>{fmtDay(s.first_entry)}</dd></div>
        <div><dt className="text-slate-500">Dernière écriture</dt><dd>{fmtDay(s.last_entry)}</dd></div>
        <div><dt className="text-slate-500">Devise de référence</dt><dd>{s.base_currency} <span className="text-xs text-slate-500">(figée dès le premier paiement)</span></dd></div>
      </dl>
      {can('school.accounting.manage') && !ctx.readOnly && (
        <form onSubmit={submit} className="mt-5 grid gap-3 border-t border-slate-200 pt-4 sm:grid-cols-3">
          <Field label="Clôturer jusqu'au (inclus)" hint="Un jour passé, après le dernier arrêté"><Input type="date" value={date} min={s.locked_until ?? undefined} onChange={(e) => setDate(e.target.value)} required /></Field>
          <div className="sm:col-span-2"><Field label="Motif"><Input value={reason} onChange={(e) => setReason(e.target.value)} minLength={3} maxLength={1000} placeholder="Clôture mensuelle de novembre" required /></Field></div>
          <div><Button type="submit" variant="danger">Clôturer</Button></div>
        </form>
      )}
      <p className="mt-3 text-xs text-slate-500">
        Une clôture ne peut qu'avancer. Les dépenses en attente datées de la période doivent être validées ou rejetées avant. La clôture de l'exercice
        (report à nouveau, bilan d'ouverture) n'est pas encore automatisée.
      </p>
    </Card>
  );
}

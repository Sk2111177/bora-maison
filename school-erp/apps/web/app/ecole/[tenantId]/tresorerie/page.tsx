'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Alert, Button, Card, Field, Input, Select, Spinner, Table, Td } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { fmtDay, newRef, Pill } from '@/lib/academics';
import { SOURCES, TREASURY_KINDS, type TreasuryAccount } from '@/lib/accounting';
import { money, parseAmount, type Currency } from '@/lib/finance';
import { useSchool } from '@/lib/school';

interface Balances { today: string; accounts: TreasuryAccount[]; totals: Partial<Record<Currency, string>> }
interface Transfer {
  id: string; transfer_date: string; amount_out: string; currency_out: Currency; amount_in: string; currency_in: Currency; note: string | null;
  status: 'valid' | 'cancelled'; cancel_reason: string | null; from_code: string; from_name: string; to_code: string; to_name: string; created_by_name: string | null;
}
interface Count {
  id: string; count_date: string; currency: Currency; expected: string; counted: string; difference: string; note: string | null;
  created_at: string; account_code: string; account_name: string; created_by_name: string | null; entry_no: string | null;
}
interface Movements {
  account: { id: string; code: string; name: string; currency: Currency }; from: string; to: string; opening: string; closing: string;
  rows: { entry_no: string; entry_date: string; entry_label: string; source_type: string; label: string | null; debit: string; credit: string; balance: string }[];
}

export default function TreasuryPage() {
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const w = !ctx.readOnly;
  const [data, setData] = useState<Balances | null>(null);
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [counts, setCounts] = useState<Count[]>([]);
  const [mv, setMv] = useState<Movements | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  const load = useCallback(() => {
    api<Balances>('/school/treasury/balances', { tenantId: t }).then(setData).catch((e) => setMsg({ kind: 'error', text: e.message }));
    api<Transfer[]>('/school/treasury/transfers', { tenantId: t }).then(setTransfers).catch(() => undefined);
    api<Count[]>('/school/treasury/counts', { tenantId: t }).then(setCounts).catch(() => undefined);
  }, [t]);
  useEffect(load, [load]);

  async function run(fn: () => Promise<unknown>, ok: string) {
    setMsg(null);
    try {
      await fn();
      setMsg({ kind: 'success', text: ok });
      load();
      if (mv) void showMovements(mv.account.id);
      return true;
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
      return false;
    }
  }

  async function showMovements(id: string) {
    try {
      setMv(await api<Movements>(`/school/treasury/accounts/${id}/movements`, { tenantId: t }));
    } catch (e) { setMsg({ kind: 'error', text: (e as Error).message }); }
  }

  const active = useMemo(() => data?.accounts.filter((a) => a.is_active) ?? [], [data]);

  return (
    <>
      <h1 className="text-2xl font-semibold">Trésorerie</h1>
      <p className="text-sm text-slate-600">
        Solde de chaque caisse, compte bancaire et compte mobile money, dans sa propre devise. Les soldes proviennent uniquement des écritures
        comptables (encaissements, dépenses validées, virements, écarts de caisse) : ils ne se modifient pas à la main.
      </p>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {!data ? <Spinner /> : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            {(['USD', 'CDF'] as Currency[]).filter((c) => data.totals[c] !== undefined).map((c) => (
              <Card key={c}>
                <div className="text-sm text-slate-500">Total disponible en {c}</div>
                <div className="text-2xl font-semibold">{money(data.totals[c], c)}</div>
                <div className="text-xs text-slate-500">Jamais additionné à l'autre devise.</div>
              </Card>
            ))}
          </div>
          <Card title="Comptes de trésorerie">
            <Table head={['Compte', 'Type', 'Solde', "Entrées aujourd'hui", "Sorties aujourd'hui", 'Dernier arrêté', '']}>
              {data.accounts.map((a) => (
                <tr key={a.id} className={a.is_active ? '' : 'opacity-60'}>
                  <Td><span className="font-medium">{a.code}</span> {a.name}{a.is_default_treasury && <span className="ml-2"><Pill tone="blue">par défaut</Pill></span>}{!a.is_active && <span className="ml-2"><Pill>désactivé</Pill></span>}</Td>
                  <Td>{TREASURY_KINDS[a.treasury_kind]}</Td>
                  <Td className={`whitespace-nowrap font-semibold ${a.balance.startsWith('-') ? 'text-red-700' : ''}`}>{money(a.balance, a.currency)}</Td>
                  <Td className="whitespace-nowrap text-emerald-700">{a.in_today !== '0.00' ? money(a.in_today, a.currency) : '—'}</Td>
                  <Td className="whitespace-nowrap text-red-700">{a.out_today !== '0.00' ? money(a.out_today, a.currency) : '—'}</Td>
                  <Td className="whitespace-nowrap text-slate-600">{a.last_count_at ? fmtDate(a.last_count_at) : '—'}</Td>
                  <Td><button className="text-sm text-brand-700 hover:underline" onClick={() => showMovements(a.id)}>Mouvements</button></Td>
                </tr>
              ))}
            </Table>
          </Card>
        </>
      )}

      {mv && (
        <Card title={`Mouvements ${mv.account.code} ${mv.account.name} — du ${fmtDay(mv.from)} au ${fmtDay(mv.to)}`}
          actions={<Button variant="secondary" onClick={() => setMv(null)}>Fermer</Button>}>
          <p className="mb-2 text-sm">Solde au début : <strong>{money(mv.opening, mv.account.currency)}</strong> · Solde à la fin : <strong>{money(mv.closing, mv.account.currency)}</strong></p>
          {mv.rows.length === 0 ? <p className="text-sm text-slate-600">Aucun mouvement ce mois-ci.</p> : (
            <Table head={['Date', 'N°', 'Opération', 'Entrée', 'Sortie', 'Solde']}>
              {mv.rows.map((r, i) => (
                <tr key={i}>
                  <Td className="whitespace-nowrap">{fmtDay(r.entry_date)}</Td>
                  <Td className="whitespace-nowrap text-slate-600">{r.entry_no}</Td>
                  <Td>{r.entry_label}<span className="block text-xs text-slate-500">{SOURCES[r.source_type]}{r.label ? ` · ${r.label}` : ''}</span></Td>
                  <Td className="whitespace-nowrap text-emerald-700">{r.debit !== '0.00' ? money(r.debit, mv.account.currency) : ''}</Td>
                  <Td className="whitespace-nowrap text-red-700">{r.credit !== '0.00' ? money(r.credit, mv.account.currency) : ''}</Td>
                  <Td className="whitespace-nowrap font-medium">{money(r.balance, mv.account.currency)}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        {w && can('school.treasury.transfer') && data && <TransferForm accounts={active} today={data.today} onSubmit={(b) => run(() => api('/school/treasury/transfers', { method: 'POST', tenantId: t, body: b }), 'Virement enregistré.')} />}
        {w && can('school.treasury.count') && data && <CountForm accounts={active} onSubmit={(b, label) => run(() => api('/school/treasury/counts', { method: 'POST', tenantId: t, body: b }), label)} />}
      </div>

      <Card title="Virements et opérations de change">
        {transfers.length === 0 ? <p className="text-sm text-slate-600">Aucun virement.</p> : (
          <Table head={['Date', 'De', 'Vers', 'Envoyé', 'Reçu', 'Note', 'Statut', '']}>
            {transfers.map((x) => (
              <tr key={x.id}>
                <Td className="whitespace-nowrap">{fmtDay(x.transfer_date)}</Td>
                <Td>{x.from_code} {x.from_name}</Td>
                <Td>{x.to_code} {x.to_name}</Td>
                <Td className="whitespace-nowrap">{money(x.amount_out, x.currency_out)}</Td>
                <Td className="whitespace-nowrap">{money(x.amount_in, x.currency_in)}</Td>
                <Td className="text-slate-600">{x.note ?? ''}<span className="block text-xs">{x.created_by_name}</span></Td>
                <Td>{x.status === 'valid' ? <Pill tone="green">Valide</Pill> : <><Pill tone="red">Annulé</Pill><span className="block text-xs text-slate-500">{x.cancel_reason}</span></>}</Td>
                <Td>{w && can('school.treasury.transfer') && x.status === 'valid' && (
                  <button className="text-sm text-red-700 hover:underline" onClick={() => {
                    const reason = window.prompt("Motif de l'annulation (obligatoire) :");
                    if (reason && reason.trim().length >= 3) void run(() => api(`/school/treasury/transfers/${x.id}/cancel`, { method: 'POST', tenantId: t, body: { reason } }), 'Virement annulé (contre-passation).');
                  }}>Annuler</button>
                )}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Card title="Arrêtés de caisse">
        {counts.length === 0 ? <p className="text-sm text-slate-600">Aucun arrêté de caisse.</p> : (
          <Table head={['Date', 'Compte', 'Théorique', 'Compté', 'Écart', 'Justification', 'Par']}>
            {counts.map((x) => (
              <tr key={x.id}>
                <Td className="whitespace-nowrap">{fmtDay(x.count_date)}</Td>
                <Td>{x.account_code} {x.account_name}</Td>
                <Td className="whitespace-nowrap">{money(x.expected, x.currency)}</Td>
                <Td className="whitespace-nowrap">{money(x.counted, x.currency)}</Td>
                <Td className={`whitespace-nowrap font-medium ${x.difference.startsWith('-') ? 'text-red-700' : x.difference === '0.00' ? 'text-emerald-700' : 'text-amber-700'}`}>
                  {x.difference === '0.00' ? 'Aucun' : money(x.difference, x.currency)}{x.entry_no && <span className="block text-xs text-slate-500">Écriture {x.entry_no}</span>}
                </Td>
                <Td className="text-slate-600">{x.note ?? ''}</Td>
                <Td>{x.created_by_name}<span className="block text-xs text-slate-500">{fmtDate(x.created_at)}</span></Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}

function TransferForm({ accounts, today, onSubmit }: { accounts: TreasuryAccount[]; today: string; onSubmit: (b: object) => Promise<boolean> }) {
  const [f, setF] = useState({ from: '', to: '', out: '', inn: '', date: '', note: '' });
  const [ref, setRef] = useState(newRef);
  const [err, setErr] = useState<string | null>(null);
  const from = accounts.find((a) => a.id === f.from);
  const to = accounts.find((a) => a.id === f.to);
  const exchange = from && to && from.currency !== to.currency;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    const out = parseAmount(f.out);
    const inn = exchange ? parseAmount(f.inn) : null;
    if (!from || !to || from.id === to.id) return setErr('Choisissez deux comptes différents.');
    if (!out) return setErr('Montant envoyé invalide.');
    if (exchange && !inn) return setErr(`Indiquez le montant réellement obtenu en ${to.currency}.`);
    const text = exchange
      ? `Change : ${money(out, from.currency)} de ${from.code} contre ${money(inn, to.currency)} sur ${to.code} ?\n\nL'écart avec le taux du jour sera comptabilisé en gain ou perte de change.`
      : `Virer ${money(out, from.currency)} de ${from.code} vers ${to.code} ?`;
    if (!window.confirm(text)) return;
    const ok = await onSubmit({ fromAccountId: from.id, toAccountId: to.id, amountOut: out, ...(inn ? { amountIn: inn } : {}),
      ...(f.date ? { transferDate: f.date } : {}), ...(f.note ? { note: f.note } : {}), clientRef: ref });
    if (ok) { setF({ from: '', to: '', out: '', inn: '', date: '', note: '' }); setRef(newRef()); }
  }

  const opt = (a: TreasuryAccount) => <option key={a.id} value={a.id}>{a.code} {a.name} ({a.currency}) — {money(a.balance, a.currency)}</option>;
  return (
    <Card title="Virement / change entre comptes">
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        {err && <div className="sm:col-span-2"><Alert>{err}</Alert></div>}
        <Field label="Depuis"><Select value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} required><option value="">—</option>{accounts.map(opt)}</Select></Field>
        <Field label="Vers"><Select value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} required><option value="">—</option>{accounts.filter((a) => a.id !== f.from).map(opt)}</Select></Field>
        <Field label={`Montant envoyé${from ? ` (${from.currency})` : ''}`}><Input inputMode="decimal" value={f.out} onChange={(e) => setF({ ...f, out: e.target.value })} required /></Field>
        {exchange && <Field label={`Montant obtenu (${to!.currency})`} hint="Montant réellement reçu au change"><Input inputMode="decimal" value={f.inn} onChange={(e) => setF({ ...f, inn: e.target.value })} required /></Field>}
        <Field label="Date" hint="Vide = aujourd'hui"><Input type="date" max={today} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        <Field label="Note"><Input value={f.note} maxLength={500} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="Dépôt à la banque…" /></Field>
        <div className="sm:col-span-2"><Button type="submit">Enregistrer le virement</Button></div>
      </form>
    </Card>
  );
}

function CountForm({ accounts, onSubmit }: { accounts: TreasuryAccount[]; onSubmit: (b: object, label: string) => Promise<boolean> }) {
  const [f, setF] = useState({ account: '', counted: '', note: '' });
  const [err, setErr] = useState<string | null>(null);
  const a = accounts.find((x) => x.id === f.account);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    const s = f.counted.replace(/[\s  ]/g, '').replace(',', '.');
    if (!a) return setErr('Choisissez la caisse.');
    if (!/^\d{1,16}(\.\d{1,2})?$/.test(s)) return setErr('Montant compté invalide.');
    if (!window.confirm(`Arrêté de ${a.code} : ${money(s, a.currency)} comptés.\n\nUn écart éventuel avec le solde théorique sera comptabilisé (manquant ou excédent) et ne pourra pas être effacé.`)) return;
    const ok = await onSubmit({ accountId: a.id, counted: s, ...(f.note ? { note: f.note } : {}) }, 'Arrêté de caisse enregistré.');
    if (ok) setF({ account: '', counted: '', note: '' });
  }

  return (
    <Card title="Arrêté de caisse">
      <form onSubmit={submit} className="grid gap-3">
        {err && <Alert>{err}</Alert>}
        <p className="text-sm text-slate-600">Comptez l'argent physiquement présent et saisissez le total : il est comparé au solde théorique au moment de l'enregistrement.</p>
        <Field label="Caisse"><Select value={f.account} onChange={(e) => setF({ ...f, account: e.target.value })} required>
          <option value="">—</option>
          {accounts.map((x) => <option key={x.id} value={x.id}>{x.code} {x.name} ({x.currency})</option>)}
        </Select></Field>
        <Field label={`Montant compté${a ? ` (${a.currency})` : ''}`}><Input inputMode="decimal" value={f.counted} onChange={(e) => setF({ ...f, counted: e.target.value })} required /></Field>
        <Field label="Justification" hint="Obligatoire en cas d'écart"><Input value={f.note} maxLength={1000} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        <div><Button type="submit">Enregistrer l'arrêté</Button></div>
      </form>
    </Card>
  );
}

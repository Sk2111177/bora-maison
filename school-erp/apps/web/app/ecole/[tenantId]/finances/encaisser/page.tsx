'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Alert, Button, Card, Field, Input, Select, Spinner, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { fmtDay, fullName, newRef, type StudentRow } from '@/lib/academics';
import { convertPreview, sumAmounts, fmtRate, METHODS, money, parseAmount, type Account, type Currency, type CurrentRate } from '@/lib/finance';
import { useSchool } from '@/lib/school';

export default function CashierPage() {
  return <Suspense fallback={<Spinner />}><Cashier /></Suspense>;
}

function Cashier() {
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const router = useRouter();
  const params = useSearchParams();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<StudentRow[] | null>(null);
  const [studentId, setStudentId] = useState<string | null>(params.get('studentId'));
  const [account, setAccount] = useState<Account | null>(null);
  const [rate, setRate] = useState<CurrentRate | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => { api<CurrentRate>('/school/rates/current', { tenantId: t }).then(setRate).catch(() => undefined); }, [t]);
  const loadAccount = useCallback(() => {
    if (!studentId) return setAccount(null);
    api<Account>(`/school/students/${studentId}/account`, { tenantId: t }).then(setAccount).catch((e) => setErr(e.message));
  }, [t, studentId]);
  useEffect(loadAccount, [loadAccount]);

  async function search(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    try {
      const r = await api<{ rows: StudentRow[] }>(`/school/students?pageSize=15&status=active&q=${encodeURIComponent(q)}`, { tenantId: t });
      setResults(r.rows);
    } catch (e) { setErr((e as Error).message); }
  }

  if (!can('school.payments.create')) return <Alert>Vous n'avez pas la permission d'encaisser.</Alert>;
  if (ctx.readOnly) return <Alert kind="warning">Établissement en lecture seule : aucun encaissement possible.</Alert>;

  return (
    <>
      <h1 className="text-2xl font-semibold">Encaisser un paiement</h1>
      {err && <Alert>{err}</Alert>}
      {rate && !rate.usable && (
        <Alert kind="warning">
          {rate.rate ? `Le dernier taux (${fmtDay(rate.rate.rate_date)}) a plus de ${rate.maxAgeDays} jours.` : 'Aucun taux USD/CDF enregistré.'}
          {' '}Seuls les paiements sans conversion sont possibles (même devise que les frais et que la devise de référence {rate.baseCurrency}).
          {can('school.rates.create') && <> <Link className="underline" href={`/ecole/${t}/finances/taux`}>Saisir le taux du jour</Link></>}
        </Alert>
      )}

      {!account ? (
        <Card title="1. Rechercher l'élève">
          <form onSubmit={search} className="flex flex-wrap gap-2">
            <Input className="max-w-md" placeholder="Nom, prénom ou matricule" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
            <Button type="submit">Rechercher</Button>
          </form>
          {results && (results.length === 0 ? <p className="mt-4 text-sm text-slate-600">Aucun élève actif trouvé.</p> : (
            <div className="mt-4">
              <Table head={['Matricule', 'Élève', 'Classe', '']}>
                {results.map((s) => (
                  <tr key={s.id}>
                    <Td className="whitespace-nowrap font-mono text-xs">{s.matricule}</Td>
                    <Td>{fullName(s)}</Td>
                    <Td>{s.class_name ?? '—'}</Td>
                    <Td className="text-right"><Button variant="secondary" onClick={() => setStudentId(s.id)}>Choisir</Button></Td>
                  </tr>
                ))}
              </Table>
            </div>
          ))}
        </Card>
      ) : (
        <PaymentForm
          account={account} rate={rate} tenantId={t}
          onChangeStudent={() => { setStudentId(null); setAccount(null); router.replace(`/ecole/${t}/finances/encaisser`); }}
          onDone={(id) => router.push(`/ecole/${t}/finances/recus/${id}?nouveau=1`)}
          onReload={loadAccount}
        />
      )}
    </>
  );
}

function PaymentForm({ account, rate, tenantId, onChangeStudent, onDone, onReload }: {
  account: Account; rate: CurrentRate | null; tenantId: string;
  onChangeStudent: () => void; onDone: (paymentId: string) => void; onReload: () => void;
}) {
  const open = account.charges.filter((c) => c.status === 'open' && c.balance !== '0.00');
  const [currency, setCurrency] = useState<Currency>(open[0]?.currency ?? 'USD');
  const [amountInput, setAmountInput] = useState('');
  const [method, setMethod] = useState('cash');
  const [target, setTarget] = useState('auto');
  const [reference, setReference] = useState('');
  const [payerName, setPayerName] = useState('');
  const [paidOn, setPaidOn] = useState('');
  const [clientRef, setClientRef] = useState(newRef);
  const [treasury, setTreasury] = useState('');
  const [treasuries, setTreasuries] = useState<{ id: string; code: string; name: string; currency: Currency; treasury_kind: string; is_default_treasury: boolean }[]>([]);
  useEffect(() => {
    api<typeof treasuries>('/school/treasury/options', { tenantId }).then(setTreasuries).catch(() => undefined);
  }, [tenantId]);
  const kind = method === 'mobile_money' ? 'mobile_money' : method === 'bank_transfer' || method === 'cheque' ? 'bank' : 'cash';
  const choices = treasuries.filter((x) => x.currency === currency && x.treasury_kind === kind);
  useEffect(() => { setTreasury(''); }, [currency, method]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const fx = rate?.usable ? rate.rate!.rate : null;
  const amount = parseAmount(amountInput);
  const base = rate?.baseCurrency ?? 'USD';
  const targetCharge = open.find((c) => c.id === target);
  // Montant qui solderait chaque frais, dans la devise choisie.
  const needed = useMemo(() => open.map((c) => ({ c, need: convertPreview(c.balance, c.currency, currency, fx) })), [open, currency, fx]);

  function fillBalance() {
    if (targetCharge) {
      const n = convertPreview(targetCharge.balance, targetCharge.currency, currency, fx);
      if (n) setAmountInput(n.replace('.', ','));
    } else {
      // Automatique : somme des restes à payer convertis dans la devise reçue (si le taux le permet).
      const all = needed.map((n) => n.need);
      if (all.every((v): v is string => v !== null)) setAmountInput(sumAmounts(all).replace('.', ','));
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!amount) return setErr('Montant invalide : nombre positif avec au plus 2 décimales.');
    const label = `${money(amount, currency)} (${METHODS[method]}) pour ${fullName(account.student)}`;
    if (!window.confirm(`Confirmer l'encaissement de ${label} ?\n\nUn paiement enregistré ne peut plus être modifié ; seul un responsable peut l'annuler, avec un motif.`)) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ payment: { id: string } }>('/school/payments', {
        method: 'POST', tenantId,
        body: {
          studentId: account.student.id, amount, currency, method, clientRef,
          ...(targetCharge ? { allocations: [{ chargeId: targetCharge.id, amount }] } : {}),
          ...(reference.trim() ? { reference: reference.trim() } : {}),
          ...(payerName.trim() ? { payerName: payerName.trim() } : {}),
          ...(paidOn ? { paidOn } : {}),
          ...(treasury ? { treasuryAccountId: treasury } : {}),
        },
      });
      onDone(r.payment.id);
    } catch (e) {
      setErr((e as Error).message);
      // Erreur métier (montant, taux…) : nouvelle référence pour la prochaine tentative corrigée.
      setClientRef(newRef());
      onReload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-6 xl:grid-cols-5">
      <Card className="xl:col-span-3" title={`Frais dus — ${fullName(account.student)}`} actions={
        <div className="flex gap-3 text-sm">
          <Link className="text-brand-700 hover:underline" href={`/ecole/${tenantId}/eleves/${account.student.id}`}>Fiche élève</Link>
          <button className="text-brand-700 hover:underline" onClick={onChangeStudent}>Changer d'élève</button>
        </div>
      }>
        <p className="mb-3 text-sm text-slate-500">Matricule {account.student.matricule}</p>
        {open.length === 0 ? <Alert kind="success">Aucun frais à payer : l'élève est à jour.</Alert> : (
          <Table head={['Frais', 'Échéance', 'Reste à payer', open.some((c) => c.currency !== currency) ? `Équivalent ${currency}` : '']}>
            {needed.map(({ c, need }) => (
              <tr key={c.id} className={target === c.id ? 'bg-brand-50' : ''}>
                <Td>{c.label}{c.year_name && <span className="block text-xs text-slate-500">{c.year_name}</span>}</Td>
                <Td className="whitespace-nowrap">{fmtDay(c.due_date)}</Td>
                <Td className="whitespace-nowrap font-medium">{money(c.balance, c.currency)}</Td>
                <Td className="whitespace-nowrap text-slate-600">{c.currency === currency ? '' : need ? `≈ ${money(need, currency)}` : 'taux requis'}</Td>
              </tr>
            ))}
          </Table>
        )}
        {(['USD', 'CDF'] as Currency[]).filter((c) => account.totals[c]).map((c) => (
          <p key={c} className="mt-3 text-sm">Total restant en {c} : <strong>{money(account.totals[c]!.balance, c)}</strong></p>
        ))}
      </Card>

      {open.length > 0 && (
        <Card className="xl:col-span-2" title="2. Paiement">
          <form onSubmit={submit} className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Devise reçue">
                <Select value={currency} onChange={(e) => setCurrency(e.target.value as Currency)}>
                  <option value="USD">USD — dollar</option>
                  <option value="CDF">CDF — franc congolais</option>
                </Select>
              </Field>
              <Field label="Montant reçu">
                <Input inputMode="decimal" value={amountInput} onChange={(e) => setAmountInput(e.target.value)} placeholder="0,00" required />
              </Field>
            </div>
            <Field label="Affecter à">
              <Select value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="auto">Automatique — frais les plus anciens d'abord</option>
                {open.map((c) => <option key={c.id} value={c.id}>{c.label} ({money(c.balance, c.currency)})</option>)}
              </Select>
            </Field>
            <button type="button" className="text-sm text-brand-700 hover:underline" onClick={fillBalance}>Remplir avec le reste à payer</button>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Mode de paiement">
                <Select value={method} onChange={(e) => setMethod(e.target.value)}>
                  {Object.entries(METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </Select>
              </Field>
              <Field label="Référence" hint="N° de transaction, de chèque…">
                <Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} />
              </Field>
            </div>
            {choices.length > 1 && (
              <Field label="Caisse / compte qui reçoit" hint="Par défaut : le compte principal du mode et de la devise">
                <Select value={treasury} onChange={(e) => setTreasury(e.target.value)}>
                  <option value="">{choices.find((x) => x.is_default_treasury)?.name ?? 'Compte par défaut'}</option>
                  {choices.filter((x) => !x.is_default_treasury).map((x) => <option key={x.id} value={x.id}>{x.code} {x.name}</option>)}
                </Select>
              </Field>
            )}
            <Field label="Versé par" hint="Facultatif : nom du parent ou de la personne">
              <Input value={payerName} onChange={(e) => setPayerName(e.target.value)} maxLength={200} />
            </Field>
            <Field label="Date du paiement" hint={`Vide = aujourd'hui (${fmtDay(rate?.today)}). Au plus 60 jours en arrière.`}>
              <Input type="date" value={paidOn} max={rate?.today} onChange={(e) => setPaidOn(e.target.value)} />
            </Field>

            {amount && (
              <div className="rounded-lg bg-slate-50 p-3 text-sm ring-1 ring-slate-200">
                <div>Reçu : <strong>{money(amount, currency)}</strong></div>
                {currency !== base && (fx
                  ? <div>Contre-valeur : {money(convertPreview(amount, currency, base, fx), base)} <span className="text-slate-500">(1 USD = {fmtRate(fx)} CDF)</span></div>
                  : <div className="text-amber-800">Conversion impossible sans taux du jour valide.</div>)}
                <div className="mt-1 text-xs text-slate-500">Aperçu indicatif : le serveur calcule et fige la conversion au moment de l'enregistrement.</div>
              </div>
            )}
            {err && <Alert>{err}</Alert>}
            <Button type="submit" disabled={busy || !amount} className="w-full">{busy ? 'Enregistrement…' : 'Enregistrer et imprimer le reçu'}</Button>
          </form>
        </Card>
      )}
    </div>
  );
}

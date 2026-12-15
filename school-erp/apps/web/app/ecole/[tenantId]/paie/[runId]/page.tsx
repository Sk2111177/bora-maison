'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Button, Card, Field, Input, Select, Spinner, Table, Td } from '@/components/ui';
import { api, download, fmtDate } from '@/lib/api';
import { fmtDay, newRef, Pill } from '@/lib/academics';
import { fmtRate, money, parseAmount, sumAmounts, type Currency } from '@/lib/finance';
import { ADJ_KINDS, fmtPercent, fmtPeriod, RUN_STATUS, runTone, type RunDetail, type TreasuryOption } from '@/lib/hr';
import { useSchool } from '@/lib/school';
import { useSession } from '@/lib/session';

export default function RunPage() {
  const { runId } = useParams<{ runId: string }>();
  const { ctx, can } = useSchool();
  const { me } = useSession();
  const t = ctx.tenant.id;
  const w = !ctx.readOnly;
  const [d, setD] = useState<RunDetail | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<RunDetail>(`/school/payroll/runs/${runId}`, { tenantId: t }).then(setD).catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, [t, runId]);
  useEffect(load, [load]);

  async function run(fn: () => Promise<RunDetail | unknown>, ok: string) {
    setMsg(null);
    setBusy(true);
    try {
      await fn();
      setMsg({ kind: 'success', text: ok });
      load();
      return true;
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
      return false;
    } finally {
      setBusy(false);
    }
  }
  const post = (p: string, body: object = {}) => api(p, { method: 'POST', tenantId: t, body });

  if (!d) return msg ? <Alert>{msg.text}</Alert> : <Spinner />;
  const r = d.run;
  const draft = r.status === 'draft';
  const validated = r.status === 'validated';
  const mine = r.created_by === me?.user.id;
  const validPayments = d.payments.filter((p) => p.status === 'valid');
  const dl = (path: string) => download(path, t).catch((e) => setMsg({ kind: 'error', text: e.message }));

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <Link href={`/ecole/${t}/paie`} className="text-sm text-brand-700 hover:underline">← Paie</Link>
          <h1 className="text-2xl font-semibold">Paie de {fmtPeriod(r.period)} <Pill tone={runTone(r.status)}>{RUN_STATUS[r.status]}</Pill></h1>
          <p className="text-sm text-slate-600">
            Préparée par {r.created_by_name} le {fmtDate(r.created_at)} · calculée le {fmtDate(r.computed_at)}
            {r.validated_by_name && <> · validée par {r.validated_by_name} le {fmtDate(r.validated_at)} (écriture {r.entry_no}{r.fx_usd_cdf ? `, taux ${fmtRate(r.fx_usd_cdf)}` : ''})</>}
            {r.cancelled_by_name && <> · annulée par {r.cancelled_by_name} le {fmtDate(r.cancelled_at)}{r.reversal_entry_no ? ` (contre-passation ${r.reversal_entry_no})` : ''}</>}
          </p>
          {r.cancel_reason && <p className="text-sm text-red-700">Motif d'annulation : {r.cancel_reason}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {can('school.payroll.export') && <>
            <Button variant="secondary" onClick={() => dl(`/school/payroll/runs/${r.id}/payslips.csv`)}>Journal de paie (CSV)</Button>
            <Button variant="secondary" onClick={() => dl(`/school/payroll/runs/${r.id}/contributions.csv`)}>Cotisations (CSV)</Button>
          </>}
        </div>
      </div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}

      {w && draft && (
        <Card title="Étapes">
          <div className="flex flex-wrap items-center gap-3">
            {can('school.payroll.prepare') && (
              <Button variant="secondary" disabled={busy} onClick={() => run(() => post(`/school/payroll/runs/${r.id}/recompute`), 'Bulletins recalculés à partir des données actuelles.')}>Recalculer</Button>
            )}
            {can('school.payroll.validate') && (mine
              ? <span className="text-sm text-slate-600">Vous avez préparé cette paie : une autre personne doit la valider.</span>
              : <Button disabled={busy || d.payslips.length === 0} onClick={() => {
                  const tot = d.totals.map((x) => `${money(x.net, x.currency)} nets`).join(' et ');
                  if (window.confirm(`Valider la paie de ${fmtPeriod(r.period)} (${d.payslips.length} bulletins, ${tot}) ?\n\nL'écriture des salaires et cotisations sera passée et les bulletins ne pourront plus être modifiés.`)) {
                    void run(() => post(`/school/payroll/runs/${r.id}/validate`), 'Paie validée et comptabilisée.');
                  }
                }}>Valider la paie</Button>)}
            {can('school.payroll.cancel') && (
              <Button variant="secondary" disabled={busy} onClick={() => {
                const reason = window.prompt('Abandonner ce brouillon de paie ?\nMotif (obligatoire) :');
                if (reason && reason.trim().length >= 3) void run(() => post(`/school/payroll/runs/${r.id}/cancel`, { reason }), 'Brouillon abandonné.');
              }}>Abandonner</Button>
            )}
          </div>
          <p className="mt-2 text-sm text-slate-600">Après un changement de salaire, de taux ou une nouvelle avance, recalculez : la validation refuse des bulletins qui ne correspondent plus aux données.</p>
        </Card>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        {d.totals.map((x) => (
          <Card key={x.currency}>
            <div className="text-sm text-slate-500">{x.payslips} bulletin(s) en {x.currency}</div>
            <dl className="mt-1 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
              <dt>Brut</dt><dd className="text-right">{money(x.gross, x.currency)}</dd>
              <dt>Retenues</dt><dd className="text-right">{money(x.deductions, x.currency)}</dd>
              <dt className="font-semibold">Net à payer</dt><dd className="text-right font-semibold">{money(x.net, x.currency)}</dd>
              <dt>Charges patronales</dt><dd className="text-right">{money(x.employer_cost, x.currency)}</dd>
              <dt>Coût total employeur</dt><dd className="text-right">{money(sumAmounts([x.gross, x.employer_cost]), x.currency)}</dd>
            </dl>
          </Card>
        ))}
      </div>

      {validated && w && can('school.payroll.pay') && <PayForm t={t} d={d} onPay={(b) => run(() => post(`/school/payroll/runs/${r.id}/pay`, b), 'Salaires versés et comptabilisés.')} />}

      <Card title="Bulletins">
        {d.payslips.length === 0 ? <p className="text-sm text-slate-600">Aucun bulletin : ajoutez des éléments de salaire aux fiches du personnel, puis recalculez.</p> : (
          <Table head={['Employé', 'Jours', 'Brut', 'Retenues', 'Net', 'Charges patronales', 'Versé']}>
            {d.payslips.map((p) => (
              <tr key={p.id}>
                <Td><Link className="font-medium text-brand-700 hover:underline" href={`/ecole/${t}/paie/bulletins/${p.id}`}>{p.snapshot.name}</Link>
                  <span className="block text-xs text-slate-500">{p.snapshot.employee_no} · {p.snapshot.job_title}</span></Td>
                <Td>{p.worked_days}/{p.period_days}</Td>
                <Td className="whitespace-nowrap">{money(p.gross, p.currency)}</Td>
                <Td className="whitespace-nowrap">{money(p.deductions, p.currency)}</Td>
                <Td className="whitespace-nowrap font-medium">{money(p.net, p.currency)}</Td>
                <Td className="whitespace-nowrap">{money(p.employer_cost, p.currency)}</Td>
                <Td>{p.payment_id ? <Pill tone="green">Oui</Pill> : validated ? <Pill tone="amber">À verser</Pill> : '—'}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      {(draft || d.adjustments.length > 0) && (
        <Card title="Éléments ponctuels du mois">
          {w && draft && can('school.payroll.prepare') && (
            <AdjustmentForm d={d} onAdd={(b) => run(() => post(`/school/payroll/runs/${r.id}/adjustments`, b), 'Élément ajouté ; bulletin recalculé.')} />
          )}
          {d.adjustments.length === 0 ? <p className="text-sm text-slate-600">Aucune prime ni retenue ponctuelle.</p> : (
            <Table head={['Employé', 'Nature', 'Libellé', 'Montant', '']}>
              {d.adjustments.map((a) => (
                <tr key={a.id}>
                  <Td>{a.last_name} {a.first_name ?? ''}</Td>
                  <Td>{ADJ_KINDS[a.kind]}</Td>
                  <Td>{a.label}</Td>
                  <Td className={`whitespace-nowrap ${a.kind === 'bonus' ? '' : 'text-red-700'}`}>{a.kind === 'bonus' ? '' : '− '}{money(a.amount, a.pay_currency)}</Td>
                  <Td>{w && draft && can('school.payroll.prepare') && (
                    <button className="text-sm text-red-700 hover:underline" onClick={() => run(() => api(`/school/payroll/runs/${r.id}/adjustments/${a.id}`, { method: 'DELETE', tenantId: t }), 'Élément retiré ; bulletin recalculé.')}>Retirer</button>
                  )}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      )}

      {d.contributions.length > 0 && (
        <Card title="Cotisations et impôt retenu">
          <Table head={['Code', 'Libellé', 'Part', 'Taux', 'Base', 'Montant']}>
            {d.contributions.map((c) => (
              <tr key={`${c.code}-${c.currency}-${c.kind}`}>
                <Td className="font-mono text-xs">{c.code}</Td>
                <Td>{c.label}</Td>
                <Td>{c.kind === 'employer' ? 'Patronale' : 'Salariale'}</Td>
                <Td>{c.rate_percent ? fmtPercent(c.rate_percent) : '—'}</Td>
                <Td className="whitespace-nowrap">{c.base ? money(c.base, c.currency) : '—'}</Td>
                <Td className="whitespace-nowrap font-medium">{money(c.amount, c.currency)}</Td>
              </tr>
            ))}
          </Table>
          <p className="mt-2 text-xs text-slate-500">Montants à reverser aux organismes (CNSS, INPP, ONEM) et à l'État (IPR). Les reversements se saisissent comme écritures manuelles ou dépenses.</p>
        </Card>
      )}

      {d.payments.length > 0 && (
        <Card title="Versements">
          <Table head={['Date', 'Montant', 'Depuis', 'Bulletins', 'Écriture', 'Statut', '']}>
            {d.payments.map((p) => (
              <tr key={p.id}>
                <Td className="whitespace-nowrap">{fmtDay(p.paid_on)}<span className="block text-xs text-slate-500">{p.created_by_name}</span></Td>
                <Td className="whitespace-nowrap font-medium">{money(p.amount, p.currency)}</Td>
                <Td>{p.treasury_code} {p.treasury_name}</Td>
                <Td>{p.payslips}</Td>
                <Td className="font-mono text-xs">{p.entry_no}</Td>
                <Td><Pill tone={p.status === 'valid' ? 'green' : 'red'}>{p.status === 'valid' ? 'Effectué' : 'Annulé'}</Pill>
                  {p.cancel_reason && <span className="block text-xs text-red-700">{p.cancel_reason}</span>}</Td>
                <Td>{w && p.status === 'valid' && can('school.payroll.cancel') && (
                  <button className="text-sm text-red-700 hover:underline" onClick={() => {
                    const reason = window.prompt("Annuler ce versement ? L'argent revient en caisse par contre-passation et les salaires redeviennent dus.\nMotif (obligatoire) :");
                    if (reason && reason.trim().length >= 3) void run(() => post(`/school/payroll/payments/${p.id}/cancel`, { reason }), 'Versement annulé.');
                  }}>Annuler</button>
                )}</Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}

      {validated && w && can('school.payroll.cancel') && (
        <Card title="Annuler la paie">
          {validPayments.length > 0
            ? <p className="text-sm text-slate-600">Des salaires ont été versés : annulez d'abord les versements pour pouvoir annuler la paie.</p>
            : <div className="flex flex-wrap items-center gap-3">
                <Button variant="secondary" disabled={busy} onClick={() => {
                  const reason = window.prompt("Annuler la paie validée ? L'écriture est contre-passée, les retenues d'avances sont rétablies, et une nouvelle paie du mois pourra être préparée.\nMotif (obligatoire) :");
                  if (reason && reason.trim().length >= 3) void run(() => post(`/school/payroll/runs/${r.id}/cancel`, { reason }), 'Paie annulée (contre-passation).');
                }}>Annuler la paie</Button>
                <span className="text-sm text-slate-600">La paie reste visible avec la mention « Annulée ».</span>
              </div>}
        </Card>
      )}
    </>
  );
}

function PayForm({ t, d, onPay }: { t: string; d: RunDetail; onPay: (b: object) => Promise<boolean> }) {
  const [opts, setOpts] = useState<TreasuryOption[]>([]);
  const [account, setAccount] = useState('');
  const [paidOn, setPaidOn] = useState('');
  const [ref, setRef] = useState(newRef);
  useEffect(() => {
    api<TreasuryOption[]>('/school/payroll/treasury-options', { tenantId: t }).then(setOpts).catch(() => setOpts([]));
  }, [t]);
  const due = useMemo(() => {
    const m: Partial<Record<Currency, { n: number; amounts: string[] }>> = {};
    for (const p of d.payslips) {
      if (p.payment_id || p.net === '0.00') continue;
      m[p.currency] ??= { n: 0, amounts: [] };
      m[p.currency]!.n++;
      m[p.currency]!.amounts.push(p.net);
    }
    return m;
  }, [d]);
  const currencies = Object.keys(due) as Currency[];
  if (currencies.length === 0) return <Alert kind="success">Tous les salaires de cette paie ont été versés.</Alert>;
  const acc = opts.find((o) => o.id === account);
  const target = acc ? due[acc.currency] : null;

  return (
    <Card title="Verser les salaires">
      <p className="mb-3 text-sm text-slate-600">
        Reste à verser : {currencies.map((c) => `${money(sumAmounts(due[c]!.amounts), c)} (${due[c]!.n} bulletin(s))`).join(' · ')}.
        Chaque versement se fait depuis une caisse ou un compte de la devise des bulletins ; le solde est contrôlé.
      </p>
      <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => {
        e.preventDefault();
        if (!acc || !target) return;
        if (!window.confirm(`Verser ${money(sumAmounts(target.amounts), acc.currency)} (${target.n} bulletin(s)) depuis ${acc.code} ${acc.name} ?`)) return;
        void onPay({ treasuryAccountId: account, ...(paidOn ? { paidOn } : {}), clientRef: ref }).then((ok) => { if (ok) { setAccount(''); setRef(newRef()); } });
      }}>
        <div className="w-72"><Field label="Depuis"><Select value={account} onChange={(e) => setAccount(e.target.value)} required>
          <option value="">—</option>
          {opts.filter((o) => due[o.currency]).map((o) => <option key={o.id} value={o.id}>{o.code} {o.name} ({o.currency})</option>)}
        </Select></Field></div>
        <div className="w-44"><Field label="Date" hint="Vide = aujourd'hui"><Input type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} /></Field></div>
        <Button type="submit" disabled={!target}>Verser{target && acc ? ` ${money(sumAmounts(target.amounts), acc.currency)}` : ''}</Button>
      </form>
    </Card>
  );
}

function AdjustmentForm({ d, onAdd }: { d: RunDetail; onAdd: (b: object) => Promise<boolean> }) {
  const [f, setF] = useState({ employeeId: '', kind: 'bonus', label: '', amount: '', contributable: true });
  const [err, setErr] = useState<string | null>(null);
  const emp = d.payslips.find((p) => p.employee_id === f.employeeId);
  return (
    <form className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5" onSubmit={(e) => {
      e.preventDefault();
      setErr(null);
      const amount = parseAmount(f.amount);
      if (!amount) return setErr('Montant invalide.');
      void onAdd({ employeeId: f.employeeId, kind: f.kind, label: f.label, amount, ...(f.kind !== 'deduction' ? { contributable: f.contributable } : {}) })
        .then((ok) => ok && setF({ ...f, label: '', amount: '' }));
    }}>
      {err && <div className="sm:col-span-2 lg:col-span-5"><Alert>{err}</Alert></div>}
      <Field label="Employé"><Select value={f.employeeId} onChange={(e) => setF({ ...f, employeeId: e.target.value })} required>
        <option value="">—</option>
        {d.payslips.map((p) => <option key={p.employee_id} value={p.employee_id}>{p.snapshot.name}</option>)}
      </Select></Field>
      <Field label="Nature"><Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
        {Object.entries(ADJ_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </Select></Field>
      <Field label="Libellé"><Input value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} minLength={2} maxLength={120} required placeholder="Prime d'examens" /></Field>
      <Field label={`Montant${emp ? ` (${emp.currency})` : ''}`}><Input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required /></Field>
      <div className="flex flex-col justify-end gap-2">
        {f.kind !== 'deduction' && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.contributable} onChange={(e) => setF({ ...f, contributable: e.target.checked })} /> Soumis aux cotisations</label>}
        <Button type="submit">Ajouter</Button>
      </div>
    </form>
  );
}

'use client';

import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, Card, Field, Input, Select, Spinner, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { fmtDay, fullName, newRef, Pill } from '@/lib/academics';
import { money, parseAmount } from '@/lib/finance';
import {
  CONTRACTS, DEPARTMENTS, EMPLOYEE_STATUS, employeeTone, fmtPeriod, PAY_METHODS, RUN_STATUS, runTone,
  type EmployeeDetail, type PayComponent, type TreasuryOption,
} from '@/lib/hr';
import { useSchool } from '@/lib/school';
import { useSession } from '@/lib/session';
import { EmployeeForm } from '../employee-form';

export default function EmployeePage() {
  return <Suspense fallback={<Spinner />}><Employee /></Suspense>;
}

function Employee() {
  const { employeeId } = useParams<{ employeeId: string }>();
  const isNew = useSearchParams().get('nouveau') === '1';
  const { ctx, can } = useSchool();
  const { me } = useSession();
  const t = ctx.tenant.id;
  const w = !ctx.readOnly;
  const [d, setD] = useState<EmployeeDetail | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [panel, setPanel] = useState<'edit' | 'leave' | 'component' | 'advance' | null>(null);

  const load = useCallback(() => {
    api<EmployeeDetail>(`/school/employees/${employeeId}`, { tenantId: t }).then(setD).catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, [t, employeeId]);
  useEffect(load, [load]);

  async function run(fn: () => Promise<unknown>, ok: string) {
    setMsg(null);
    try {
      await fn();
      setMsg({ kind: 'success', text: ok });
      setPanel(null);
      load();
      return true;
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
      return false;
    }
  }
  const post = (p: string, body: object) => api(p, { method: 'POST', tenantId: t, body });

  if (!d) return msg ? <Alert>{msg.text}</Alert> : <Spinner />;
  const e = d.employee;
  const open = e.status !== 'left';
  const self = e.user_id !== null && e.user_id === me?.user.id;
  const current = d.pay?.components.filter((c) => c.effective_to === null) ?? [];
  const history = d.pay?.components.filter((c) => c.effective_to !== null) ?? [];

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <Link href={`/ecole/${t}/personnel`} className="text-sm text-brand-700 hover:underline">← Personnel</Link>
          <h1 className="text-2xl font-semibold">{fullName(e)}</h1>
          <p className="text-sm text-slate-600">{e.employee_no} · {e.job_title} · {DEPARTMENTS[e.department]} <Pill tone={employeeTone(e.status)}>{EMPLOYEE_STATUS[e.status]}</Pill></p>
        </div>
        {w && open && can('school.hr.update') && (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setPanel(panel === 'edit' ? null : 'edit')}>Modifier</Button>
            <Button variant="secondary" onClick={() => {
              const next = e.status === 'active' ? 'suspended' : 'active';
              const reason = window.prompt(next === 'suspended'
                ? 'Suspendre ce membre du personnel ? Il ne sera pas payé tant qu\'il est suspendu.\nMotif (obligatoire) :'
                : 'Lever la suspension ?\nMotif (obligatoire) :');
              if (reason && reason.trim().length >= 3) void run(() => post(`/school/employees/${e.id}/status`, { status: next, reason }), next === 'suspended' ? 'Suspension enregistrée.' : 'Suspension levée.');
            }}>{e.status === 'active' ? 'Suspendre' : 'Lever la suspension'}</Button>
            <Button variant="secondary" onClick={() => setPanel(panel === 'leave' ? null : 'leave')}>Enregistrer un départ</Button>
          </div>
        )}
      </div>
      {isNew && !msg && <Alert kind="success">Fiche créée. {can('school.payroll.prepare') ? 'Ajoutez maintenant le salaire de base et les indemnités.' : ''}</Alert>}
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {panel === 'edit' && <EmployeeForm tenantId={t} employee={e} onCancel={() => setPanel(null)} onSaved={() => { setPanel(null); setMsg({ kind: 'success', text: 'Fiche mise à jour.' }); load(); }} />}
      {panel === 'leave' && <LeaveForm onSubmit={(endDate, reason) => run(() => post(`/school/employees/${e.id}/leave`, { endDate, reason }), 'Départ enregistré : les éléments de salaire sont clos à cette date.')} onCancel={() => setPanel(null)} />}

      <Card title="Fiche">
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <Info k="Sexe" v={e.gender === 'F' ? 'Féminin' : 'Masculin'} />
          <Info k="Date de naissance" v={fmtDay(e.birth_date)} />
          <Info k="Téléphone" v={e.phone} />
          <Info k="E-mail" v={e.email} />
          <Info k="Adresse" v={e.address} />
          <Info k="Pièce d'identité" v={e.national_id} />
          <Info k="N° CNSS" v={e.social_security_no} />
          <Info k="Contrat" v={`${CONTRACTS[e.contract_type]}${e.contract_end ? ` jusqu'au ${fmtDay(e.contract_end)}` : ''}`} />
          <Info k="Embauche" v={fmtDay(e.hire_date)} />
          <Info k="Paiement" v={`${PAY_METHODS[e.payment_method]} en ${e.pay_currency}${e.payment_account ? ` — ${e.payment_account}` : ''}`} />
          <Info k="Compte utilisateur" v={e.user_name ? `${e.user_name} (${e.user_email})` : null} />
          {e.end_date && <Info k="Sortie" v={`${fmtDay(e.end_date)} — ${e.end_reason}`} />}
          {e.notes && <Info k="Notes" v={e.notes} />}
        </dl>
      </Card>

      {d.pay === null ? (
        <Alert kind="info">Les salaires, avances et bulletins ne sont visibles qu'avec la permission de consulter la paie.</Alert>
      ) : (
        <>
          <Card title={`Rémunération (${e.pay_currency})`} actions={w && open && can('school.payroll.prepare') && !self && (
            <Button onClick={() => setPanel(panel === 'component' ? null : 'component')}>Ajouter / modifier un élément</Button>
          )}>
            {self && <p className="mb-2 text-sm text-amber-700">C'est votre propre fiche : une autre personne doit gérer votre rémunération.</p>}
            {panel === 'component' && (
              <ComponentForm currency={e.pay_currency} existing={current} onCancel={() => setPanel(null)}
                onSubmit={(b) => run(() => post(`/school/employees/${e.id}/components`, b), 'Élément enregistré. L\'ancien montant reste dans l\'historique.')} />
            )}
            {current.length === 0 ? <p className="text-sm text-slate-600">Aucun élément de salaire en cours : cette personne n'aura pas de bulletin.</p> : (
              <Table head={['Code', 'Libellé', 'Montant', 'Depuis', 'Nature', '']}>
                {current.map((c) => (
                  <tr key={c.id}>
                    <Td className="font-mono text-xs">{c.code}</Td>
                    <Td>{c.label}</Td>
                    <Td className={`whitespace-nowrap font-medium ${c.kind === 'deduction' ? 'text-red-700' : ''}`}>{c.kind === 'deduction' ? '− ' : ''}{money(c.amount, c.currency)}</Td>
                    <Td className="whitespace-nowrap">{fmtDay(c.effective_from)}</Td>
                    <Td className="text-xs text-slate-600">{c.kind === 'earning' ? (c.contributable ? 'Gain soumis aux cotisations' : 'Gain non soumis (indemnité)') : c.is_tax ? 'Impôt retenu (IPR)' : 'Retenue'}</Td>
                    <Td>{w && open && !self && can('school.payroll.prepare') && (
                      <button className="text-sm text-red-700 hover:underline" onClick={() => {
                        const to = window.prompt(`Arrêter « ${c.label} » : dernier jour d'application (AAAA-MM-JJ) :`);
                        if (to) void run(() => post(`/school/pay-components/${c.id}/end`, { effectiveTo: to.trim() }), 'Élément arrêté.');
                      }}>Arrêter</button>
                    )}</Td>
                  </tr>
                ))}
              </Table>
            )}
            {history.length > 0 && (
              <details className="mt-3 text-sm">
                <summary className="cursor-pointer text-slate-600">Historique ({history.length})</summary>
                <Table head={['Code', 'Libellé', 'Montant', 'Période']}>
                  {history.map((c) => (
                    <tr key={c.id}><Td className="font-mono text-xs">{c.code}</Td><Td>{c.label}</Td><Td>{money(c.amount, c.currency)}</Td>
                      <Td className="whitespace-nowrap">{fmtDay(c.effective_from)} → {fmtDay(c.effective_to)}</Td></tr>
                  ))}
                </Table>
              </details>
            )}
          </Card>

          <Card title="Avances sur salaire" actions={w && e.status === 'active' && can('school.payroll.pay') && !self && (
            <Button variant="secondary" onClick={() => setPanel(panel === 'advance' ? null : 'advance')}>Accorder une avance</Button>
          )}>
            {panel === 'advance' && (
              <AdvanceForm tenantId={t} currency={e.pay_currency} onCancel={() => setPanel(null)}
                onSubmit={(b) => run(() => post('/school/payroll/advances', { ...b, employeeId: e.id }), 'Avance versée et comptabilisée ; elle sera retenue sur les prochaines paies.')} />
            )}
            {d.pay.advances.length === 0 ? <p className="text-sm text-slate-600">Aucune avance.</p> : (
              <Table head={['N° / date', 'Montant', 'Mensualité', 'Reste dû', 'Motif', 'Statut', '']}>
                {d.pay.advances.map((a) => (
                  <tr key={a.id}>
                    <Td className="whitespace-nowrap">{a.advance_no}<span className="block text-xs text-slate-500">{fmtDay(a.granted_on)} · {a.treasury_code}</span></Td>
                    <Td className="whitespace-nowrap">{money(a.amount, a.currency)}</Td>
                    <Td className="whitespace-nowrap">{money(a.installment, a.currency)}</Td>
                    <Td className="whitespace-nowrap font-medium">{a.status === 'valid' ? money(a.remaining, a.currency) : '—'}</Td>
                    <Td>{a.reason}{a.cancel_reason && <span className="block text-xs text-red-700">Annulée : {a.cancel_reason}</span>}</Td>
                    <Td><Pill tone={a.status === 'valid' ? 'green' : 'red'}>{a.status === 'valid' ? 'En cours' : 'Annulée'}</Pill></Td>
                    <Td>{w && a.status === 'valid' && a.recovered === '0.00' && can('school.payroll.cancel') && (
                      <button className="text-sm text-red-700 hover:underline" onClick={() => {
                        const reason = window.prompt("Annuler l'avance ? L'argent doit revenir en caisse (contre-passation).\nMotif (obligatoire) :");
                        if (reason && reason.trim().length >= 3) void run(() => post(`/school/payroll/advances/${a.id}/cancel`, { reason }), 'Avance annulée.');
                      }}>Annuler</button>
                    )}</Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>

          <Card title="Bulletins de paie">
            {d.pay.payslips.length === 0 ? <p className="text-sm text-slate-600">Aucun bulletin.</p> : (
              <Table head={['Mois', 'Jours', 'Brut', 'Retenues', 'Net', 'Paie', 'Versé']}>
                {d.pay.payslips.map((p) => (
                  <tr key={p.id}>
                    <Td><Link className="text-brand-700 hover:underline" href={`/ecole/${t}/paie/bulletins/${p.id}`}>{fmtPeriod(p.period)}</Link></Td>
                    <Td>{p.worked_days}/{p.period_days}</Td>
                    <Td className="whitespace-nowrap">{money(p.gross, p.currency)}</Td>
                    <Td className="whitespace-nowrap">{money(p.deductions, p.currency)}</Td>
                    <Td className="whitespace-nowrap font-medium">{money(p.net, p.currency)}</Td>
                    <Td><Link href={`/ecole/${t}/paie/${p.run_id}`}><Pill tone={runTone(p.run_status)}>{RUN_STATUS[p.run_status]}</Pill></Link></Td>
                    <Td>{p.paid ? 'Oui' : '—'}</Td>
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

function Info({ k, v }: { k: string; v: string | null | undefined }) {
  return <div><dt className="text-xs text-slate-500">{k}</dt><dd>{v || '—'}</dd></div>;
}

function LeaveForm({ onSubmit, onCancel }: { onSubmit: (endDate: string, reason: string) => Promise<boolean>; onCancel: () => void }) {
  const [endDate, setEndDate] = useState('');
  const [reason, setReason] = useState('');
  return (
    <Card title="Départ">
      <form className="grid gap-3 sm:grid-cols-3" onSubmit={(ev) => { ev.preventDefault(); void onSubmit(endDate, reason); }}>
        <Field label="Dernier jour de travail"><Input type="date" value={endDate} onChange={(ev) => setEndDate(ev.target.value)} required /></Field>
        <div className="sm:col-span-2"><Field label="Motif" hint="Démission, fin de contrat, licenciement…"><Input value={reason} minLength={3} maxLength={1000} onChange={(ev) => setReason(ev.target.value)} required /></Field></div>
        <p className="text-sm text-slate-600 sm:col-span-3">La fiche sera close : elle reste consultable, avec ses bulletins, mais ne peut plus être modifiée. Le dernier mois est payé au prorata.</p>
        <div className="flex gap-2"><Button type="submit">Enregistrer le départ</Button><Button type="button" variant="secondary" onClick={onCancel}>Annuler</Button></div>
      </form>
    </Card>
  );
}

const PRESETS = [
  { code: 'BASE', label: 'Salaire de base', kind: 'earning', contributable: true },
  { code: 'TRANSPORT', label: 'Indemnité de transport', kind: 'earning', contributable: false },
  { code: 'LOGEMENT', label: 'Indemnité de logement', kind: 'earning', contributable: false },
  { code: 'PRIME_ANC', label: "Prime d'ancienneté", kind: 'earning', contributable: true },
  { code: 'IPR', label: 'Impôt professionnel sur les rémunérations (IPR)', kind: 'deduction', isTax: true },
  { code: 'MUTUELLE', label: 'Cotisation mutuelle', kind: 'deduction' },
] as const;

function ComponentForm({ currency, existing, onSubmit, onCancel }: {
  currency: string; existing: PayComponent[]; onSubmit: (b: object) => Promise<boolean>; onCancel: () => void;
}) {
  const [f, setF] = useState({ code: 'BASE', label: 'Salaire de base', kind: 'earning', contributable: true, isTax: false, amount: '', effectiveFrom: '' });
  const [err, setErr] = useState<string | null>(null);
  const cur = existing.find((c) => c.code === f.code);

  function preset(code: string) {
    const p = PRESETS.find((x) => x.code === code);
    if (!p) return setF({ ...f, code: '', label: '' });
    setF({ ...f, code: p.code, label: p.label, kind: p.kind, contributable: 'contributable' in p ? p.contributable : false, isTax: 'isTax' in p });
  }

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setErr(null);
    const amount = parseAmount(f.amount);
    if (!amount) return setErr('Montant invalide.');
    await onSubmit({ code: f.code.trim().toUpperCase(), label: f.label, kind: f.kind, amount, effectiveFrom: f.effectiveFrom,
      ...(f.kind === 'earning' ? { contributable: f.contributable } : { isTax: f.isTax }) });
  }

  return (
    <form onSubmit={submit} className="mb-4 grid gap-3 rounded-lg bg-slate-50 p-3 ring-1 ring-slate-200 sm:grid-cols-2 lg:grid-cols-3">
      {err && <div className="sm:col-span-2 lg:col-span-3"><Alert>{err}</Alert></div>}
      <Field label="Élément"><Select value={PRESETS.some((p) => p.code === f.code) ? f.code : ''} onChange={(ev) => preset(ev.target.value)}>
        {PRESETS.map((p) => <option key={p.code} value={p.code}>{p.label}</option>)}
        <option value="">Autre…</option>
      </Select></Field>
      <Field label="Code" hint="Majuscules, ex. PRIME_RESP"><Input value={f.code} onChange={(ev) => setF({ ...f, code: ev.target.value.toUpperCase() })} pattern="[A-Z][A-Z0-9_]{1,19}" required /></Field>
      <Field label="Libellé"><Input value={f.label} onChange={(ev) => setF({ ...f, label: ev.target.value })} minLength={2} maxLength={120} required /></Field>
      <Field label="Nature"><Select value={f.kind} onChange={(ev) => setF({ ...f, kind: ev.target.value })}>
        <option value="earning">Gain</option><option value="deduction">Retenue</option>
      </Select></Field>
      <Field label={`Montant mensuel (${currency})`}><Input inputMode="decimal" value={f.amount} onChange={(ev) => setF({ ...f, amount: ev.target.value })} required /></Field>
      <Field label="Prend effet le"><Input type="date" value={f.effectiveFrom} onChange={(ev) => setF({ ...f, effectiveFrom: ev.target.value })} required /></Field>
      {f.kind === 'earning'
        ? <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.contributable} onChange={(ev) => setF({ ...f, contributable: ev.target.checked })} /> Soumis aux cotisations (CNSS…)</label>
        : <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.isTax} onChange={(ev) => setF({ ...f, isTax: ev.target.checked })} /> Impôt retenu à la source (reversé à l'État, compte 447)</label>}
      {cur && <p className="text-sm text-amber-700 sm:col-span-2 lg:col-span-3">
        {cur.label} est actuellement de {money(cur.amount, cur.currency)} depuis le {fmtDay(cur.effective_from)} : il sera clos la veille de la nouvelle date, et l'ancien montant reste dans l'historique.
      </p>}
      {f.isTax && <p className="text-sm text-slate-600 sm:col-span-2 lg:col-span-3">Le barème progressif de l'IPR n'est pas calculé automatiquement : saisissez le montant mensuel calculé selon le barème en vigueur.</p>}
      <div className="flex gap-2 sm:col-span-2 lg:col-span-3"><Button type="submit">Enregistrer</Button><Button type="button" variant="secondary" onClick={onCancel}>Annuler</Button></div>
    </form>
  );
}

function AdvanceForm({ tenantId, currency, onSubmit, onCancel }: {
  tenantId: string; currency: string; onSubmit: (b: object) => Promise<boolean>; onCancel: () => void;
}) {
  const [opts, setOpts] = useState<TreasuryOption[] | null>(null);
  const [f, setF] = useState({ amount: '', installment: '', treasuryAccountId: '', reason: '' });
  const [ref] = useState(newRef);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api<TreasuryOption[]>('/school/payroll/treasury-options', { tenantId }).then((o) => setOpts(o.filter((x) => x.currency === currency))).catch((e) => setErr(e.message));
  }, [tenantId, currency]);

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setErr(null);
    const amount = parseAmount(f.amount);
    const installment = parseAmount(f.installment);
    if (!amount || !installment) return setErr('Montants invalides.');
    await onSubmit({ amount, installment, treasuryAccountId: f.treasuryAccountId, reason: f.reason, clientRef: ref });
  }

  return (
    <form onSubmit={submit} className="mb-4 grid gap-3 rounded-lg bg-slate-50 p-3 ring-1 ring-slate-200 sm:grid-cols-2 lg:grid-cols-4">
      {err && <div className="sm:col-span-2 lg:col-span-4"><Alert>{err}</Alert></div>}
      <Field label={`Montant (${currency})`}><Input inputMode="decimal" value={f.amount} onChange={(ev) => setF({ ...f, amount: ev.target.value })} required /></Field>
      <Field label="Retenue mensuelle"><Input inputMode="decimal" value={f.installment} onChange={(ev) => setF({ ...f, installment: ev.target.value })} required /></Field>
      <Field label="Versée depuis"><Select value={f.treasuryAccountId} onChange={(ev) => setF({ ...f, treasuryAccountId: ev.target.value })} required>
        <option value="">—</option>
        {opts?.map((o) => <option key={o.id} value={o.id}>{o.code} {o.name}</option>)}
      </Select></Field>
      <Field label="Motif"><Input value={f.reason} minLength={3} maxLength={1000} onChange={(ev) => setF({ ...f, reason: ev.target.value })} required /></Field>
      <div className="flex gap-2 sm:col-span-2 lg:col-span-4"><Button type="submit">Verser l'avance</Button><Button type="button" variant="secondary" onClick={onCancel}>Annuler</Button></div>
    </form>
  );
}

'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Alert, Button, Card, Field, Input, Select, Spinner, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { fmtDay, fullName, Pill } from '@/lib/academics';
import { money, sumAmounts, type Currency } from '@/lib/finance';
import { type Advance, fmtPercent, fmtPeriod, RUN_STATUS, runTone, type Rule, type RunRow } from '@/lib/hr';
import { useSchool } from '@/lib/school';

interface Summary { period: string; currency: Currency; gross: string; net: string; employer_cost: string; payslips: number }

export default function PayrollPage() {
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const [tab, setTab] = useState<'runs' | 'rules' | 'advances'>('runs');
  return (
    <>
      <h1 className="text-2xl font-semibold">Paie</h1>
      <p className="text-sm text-slate-600">
        Chaque mois, la paie est <strong>préparée</strong> (bulletins calculés à partir des fiches du personnel), puis <strong>validée par une autre
        personne</strong> : la validation passe l'écriture des salaires et des cotisations. Les nets sont ensuite versés depuis une caisse ou un compte.
        Une paie validée ne se modifie plus ; elle s'annule par contre-passation tant qu'aucun salaire n'a été versé.
      </p>
      <div className="flex gap-1 border-b border-slate-200">
        {([['runs', 'Paies'], ['rules', 'Cotisations'], ['advances', 'Avances']] as const).map(([k, v]) => (
          <button key={k} onClick={() => setTab(k)} className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === k ? 'border-brand-600 font-medium text-brand-700' : 'border-transparent text-slate-600 hover:text-slate-900'}`}>{v}</button>
        ))}
      </div>
      {tab === 'runs' && <Runs t={t} can={can} readOnly={ctx.readOnly} />}
      {tab === 'rules' && <Rules t={t} can={can} readOnly={ctx.readOnly} />}
      {tab === 'advances' && <Advances t={t} />}
    </>
  );
}

function Runs({ t, can, readOnly }: { t: string; can: (p: string) => boolean; readOnly: boolean }) {
  const router = useRouter();
  const [data, setData] = useState<{ runs: RunRow[]; today: string } | null>(null);
  const [summary, setSummary] = useState<Summary[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [period, setPeriod] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<{ runs: RunRow[]; today: string }>('/school/payroll/runs', { tenantId: t }).then((d) => {
      setData(d);
      setPeriod((p) => p || d.today.slice(0, 7));
    }).catch((e) => setMsg(e.message));
    api<Summary[]>('/school/payroll/summary', { tenantId: t }).then(setSummary).catch(() => setSummary([]));
  }, [t]);
  useEffect(load, [load]);

  async function create(ev: FormEvent) {
    ev.preventDefault();
    setMsg(null);
    setBusy(true);
    try {
      const r = await api<{ run: { id: string } }>('/school/payroll/runs', { method: 'POST', tenantId: t, body: { period } });
      router.push(`/ecole/${t}/paie/${r.run.id}`);
    } catch (e) {
      setMsg((e as Error).message);
      setBusy(false);
    }
  }

  const currencies = [...new Set(summary.map((s) => s.currency))];

  return (
    <>
      {msg && <Alert>{msg}</Alert>}
      {!readOnly && can('school.payroll.prepare') && (
        <Card title="Préparer une paie">
          <form onSubmit={create} className="flex flex-wrap items-end gap-3">
            <div className="w-48"><Field label="Mois"><Input type="month" value={period} max={data?.today.slice(0, 7)} onChange={(e) => setPeriod(e.target.value)} required /></Field></div>
            <Button type="submit" disabled={busy}>Calculer les bulletins</Button>
            <p className="text-sm text-slate-600">Les membres du personnel actifs sur le mois et ayant des éléments de salaire reçoivent un bulletin ; les personnes suspendues sont exclues.</p>
          </form>
        </Card>
      )}

      {currencies.map((c) => {
        const rows = summary.filter((s) => s.currency === c).map((s) => ({
          month: `${s.period.slice(5)}/${s.period.slice(2, 4)}`,
          'Net à payer': Number(s.net), 'Coût total employeur': Number(sumAmounts([s.gross, s.employer_cost])),
        }));
        return (
          <Card key={c} title={`Masse salariale en ${c} (paies validées, 12 derniers mois)`}>
            <div className="h-56" aria-label={`Masse salariale en ${c}`}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={rows} margin={{ left: 8, right: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                  <XAxis dataKey="month" tick={{ fontSize: 12 }} />
                  <YAxis tick={{ fontSize: 12 }} width={70} tickFormatter={(v) => new Intl.NumberFormat('fr-FR', { notation: 'compact' }).format(v)} />
                  <Tooltip formatter={(v) => `${new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v))} ${c}`} />
                  <Legend />
                  <Bar dataKey="Net à payer" fill="#257de0" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="Coût total employeur" fill="#e0712f" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>
        );
      })}

      <Card title="Paies">
        {!data ? <Spinner /> : data.runs.length === 0 ? <p className="text-sm text-slate-600">Aucune paie.</p> : (
          <Table head={['Mois', 'Statut', 'Bulletins', 'Brut', 'Net', 'Versé', 'Préparée / validée par']}>
            {data.runs.map((r) => (
              <tr key={r.id} className="hover:bg-slate-50">
                <Td><Link className="font-medium text-brand-700 hover:underline" href={`/ecole/${t}/paie/${r.id}`}>{fmtPeriod(r.period)}</Link>
                  <span className="block text-xs text-slate-500">{r.label}</span></Td>
                <Td><Pill tone={runTone(r.status)}>{RUN_STATUS[r.status]}</Pill>
                  {r.cancel_reason && <span className="block text-xs text-red-700">{r.cancel_reason}</span>}</Td>
                <Td>{r.payslips}</Td>
                <Td className="whitespace-nowrap">{r.totals.map((x) => <span key={x.currency} className="block">{money(x.gross, x.currency)}</span>)}</Td>
                <Td className="whitespace-nowrap font-medium">{r.totals.map((x) => <span key={x.currency} className="block">{money(x.net, x.currency)}</span>)}</Td>
                <Td className="whitespace-nowrap">{r.status === 'validated' ? r.totals.map((x) => <span key={x.currency} className="block">{money(x.paid ?? '0.00', x.currency)}</span>) : '—'}</Td>
                <Td className="text-xs text-slate-600">{r.created_by_name}{r.validated_by_name && <> / {r.validated_by_name}</>}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}

function Rules({ t, can, readOnly }: { t: string; can: (p: string) => boolean; readOnly: boolean }) {
  const [data, setData] = useState<{ rules: Rule[]; liabilityAccounts: { id: string; code: string; name: string }[] } | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [f, setF] = useState({ code: '', label: '', kind: 'employer', ratePercent: '', liabilityAccountId: '' });
  const w = !readOnly && can('school.payroll.validate');

  const load = useCallback(() => {
    api<typeof data>('/school/payroll/rules', { tenantId: t }).then(setData).catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, [t]);
  useEffect(load, [load]);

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

  return (
    <>
      <Alert kind="warning">
        Les taux proposés (CNSS 5 % salarié et 13 % employeur, INPP 1 %, ONEM 0,2 %) sont <strong>indicatifs</strong> : vérifiez-les auprès des
        organismes et de votre conseil avant la première paie. Un changement de taux ne s'applique qu'aux paies calculées ensuite ; les bulletins
        validés gardent le taux appliqué.
      </Alert>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <Card title="Cotisations calculées en pourcentage" actions={w && data && data.rules.length === 0 && (
        <Button onClick={() => run(() => api('/school/payroll/rules/suggested', { method: 'POST', tenantId: t }), 'Taux indicatifs chargés : vérifiez-les.')}>Charger les taux indicatifs</Button>
      )}>
        {!data ? <Spinner /> : data.rules.length === 0 ? <p className="text-sm text-slate-600">Aucune cotisation : les bulletins n'auront ni CNSS ni charges patronales.</p> : (
          <Table head={['Code', 'Libellé', 'Part', 'Taux', 'Compte', 'Statut', '']}>
            {data.rules.map((r) => (
              <tr key={r.id}>
                <Td className="font-mono text-xs">{r.code}</Td>
                <Td>{r.label}</Td>
                <Td>{r.kind === 'employee' ? 'Salariale (retenue)' : 'Patronale (charge)'}</Td>
                <Td className="whitespace-nowrap font-medium">{fmtPercent(r.rate_percent)}</Td>
                <Td>{r.account_code} {r.account_name}</Td>
                <Td><Pill tone={r.is_active ? 'green' : 'slate'}>{r.is_active ? 'Active' : 'Désactivée'}</Pill></Td>
                <Td className="whitespace-nowrap">{w && <div className="flex gap-3">
                  <button className="text-sm text-brand-700 hover:underline" onClick={() => {
                    const v = window.prompt(`Nouveau taux pour ${r.label} (en %, ex. 5 ou 0,2) :`, String(Number(r.rate_percent)).replace('.', ','));
                    if (v) void run(() => api(`/school/payroll/rules/${r.id}`, { method: 'PATCH', tenantId: t, body: { ratePercent: v.trim().replace(',', '.') } }), 'Taux modifié.');
                  }}>Changer le taux</button>
                  <button className="text-sm text-slate-600 hover:underline" onClick={() => run(() => api(`/school/payroll/rules/${r.id}`, { method: 'PATCH', tenantId: t, body: { isActive: !r.is_active } }), r.is_active ? 'Cotisation désactivée.' : 'Cotisation réactivée.')}>
                    {r.is_active ? 'Désactiver' : 'Réactiver'}</button>
                </div>}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      {w && data && (
        <Card title="Ajouter une cotisation">
          <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5" onSubmit={(ev) => {
            ev.preventDefault();
            void run(() => api('/school/payroll/rules', { method: 'POST', tenantId: t, body: { ...f, ratePercent: f.ratePercent.replace(',', '.') } }), 'Cotisation ajoutée.')
              .then((ok) => ok && setF({ code: '', label: '', kind: 'employer', ratePercent: '', liabilityAccountId: '' }));
          }}>
            <Field label="Code"><Input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} pattern="[A-Z][A-Z0-9_]{1,19}" required /></Field>
            <Field label="Libellé"><Input value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} minLength={2} required /></Field>
            <Field label="Part"><Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
              <option value="employee">Salariale</option><option value="employer">Patronale</option>
            </Select></Field>
            <Field label="Taux (%)"><Input inputMode="decimal" value={f.ratePercent} onChange={(e) => setF({ ...f, ratePercent: e.target.value })} required /></Field>
            <Field label="Compte de dette"><Select value={f.liabilityAccountId} onChange={(e) => setF({ ...f, liabilityAccountId: e.target.value })} required>
              <option value="">—</option>
              {data.liabilityAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
            </Select></Field>
            <div><Button type="submit">Ajouter</Button></div>
          </form>
        </Card>
      )}
      <p className="text-sm text-slate-600">
        L'impôt professionnel sur les rémunérations (IPR) suit un barème progressif qui n'est pas calculé automatiquement : il se saisit comme
        retenue mensuelle fixe sur la fiche de chaque employé (case « Impôt retenu à la source »).
      </p>
    </>
  );
}

function Advances({ t }: { t: string }) {
  const [rows, setRows] = useState<Advance[] | null>(null);
  const [status, setStatus] = useState('valid');
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    api<Advance[]>(`/school/payroll/advances${status ? `?status=${status}` : ''}`, { tenantId: t }).then(setRows).catch((e) => setMsg(e.message));
  }, [t, status]);
  return (
    <Card title="Avances sur salaire" actions={<div className="w-40"><Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Statut">
      <option value="valid">En cours</option><option value="cancelled">Annulées</option><option value="">Toutes</option>
    </Select></div>}>
      {msg && <Alert>{msg}</Alert>}
      <p className="mb-3 text-sm text-slate-600">Une avance s'accorde depuis la fiche de l'employé. Elle est retenue automatiquement sur les paies suivantes, mensualité par mensualité, dans la limite du net.</p>
      {!rows ? <Spinner /> : rows.length === 0 ? <p className="text-sm text-slate-600">Aucune avance.</p> : (
        <Table head={['N° / date', 'Employé', 'Montant', 'Mensualité', 'Remboursé', 'Reste dû', 'Motif']}>
          {rows.map((a) => (
            <tr key={a.id}>
              <Td className="whitespace-nowrap">{a.advance_no}<span className="block text-xs text-slate-500">{fmtDay(a.granted_on)} · {a.treasury_code}</span></Td>
              <Td><Link className="text-brand-700 hover:underline" href={`/ecole/${t}/personnel/${a.employee_id}`}>{fullName({ last_name: a.last_name ?? '', post_name: a.post_name, first_name: a.first_name })}</Link></Td>
              <Td className="whitespace-nowrap">{money(a.amount, a.currency)}</Td>
              <Td className="whitespace-nowrap">{money(a.installment, a.currency)}</Td>
              <Td className="whitespace-nowrap">{money(a.recovered, a.currency)}</Td>
              <Td className="whitespace-nowrap font-medium">{a.status === 'valid' ? money(a.remaining, a.currency) : <Pill tone="red">Annulée</Pill>}</Td>
              <Td>{a.reason}</Td>
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
}

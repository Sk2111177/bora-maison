'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Alert, Button, Card, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { fmtDay, Pill } from '@/lib/academics';
import { money, sumAmounts, type Currency } from '@/lib/finance';
import { CONTRACTS, DEPARTMENTS, fmtPercent, fmtPeriod, PAY_METHODS, RUN_STATUS, runTone, type Snapshot } from '@/lib/hr';
import { useSchool } from '@/lib/school';

interface Line { line_no: number; kind: 'earning' | 'deduction' | 'employer'; source: string; code: string; label: string; base: string | null; rate_percent: string | null; amount: string }
interface Data {
  payslip: {
    id: string; run_id: string; employee_id: string; snapshot: Snapshot; currency: Currency; worked_days: number; period_days: number; gross: string;
    contributable: string; deductions: string; net: string; employer_cost: string; period: string; run_label: string; run_status: string;
    validated_at: string | null; school_name: string; school_city: string | null;
  };
  lines: Line[];
  payment: { paid_on: string; treasury_name: string } | null;
}

export default function PayslipPage() {
  const { payslipId } = useParams<{ payslipId: string }>();
  const { ctx } = useSchool();
  const t = ctx.tenant.id;
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api<Data>(`/school/payroll/payslips/${payslipId}`, { tenantId: t }).then(setD).catch((e) => setErr(e.message));
  }, [t, payslipId]);

  if (!d) return err ? <Alert>{err}</Alert> : <Spinner />;
  const p = d.payslip;
  const s = p.snapshot;
  const c = p.currency;
  const earnings = d.lines.filter((l) => l.kind === 'earning');
  const deductions = d.lines.filter((l) => l.kind === 'deduction');
  const employer = d.lines.filter((l) => l.kind === 'employer');
  const final = p.run_status === 'validated';

  const rows = (ls: Line[], sign = '') => ls.map((l) => (
    <tr key={l.line_no} className="border-b border-slate-100">
      <td className="py-1 pr-2">{l.label}</td>
      <td className="py-1 pr-2 text-right text-slate-500">{l.base ? money(l.base, c) : ''}</td>
      <td className="py-1 pr-2 text-right text-slate-500">{l.rate_percent ? fmtPercent(l.rate_percent) : ''}</td>
      <td className="whitespace-nowrap py-1 text-right">{sign}{money(l.amount, c)}</td>
    </tr>
  ));

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex gap-3 text-sm">
          <Link href={`/ecole/${t}/paie/${p.run_id}`} className="text-brand-700 hover:underline">← Paie de {fmtPeriod(p.period)}</Link>
          <Link href={`/ecole/${t}/personnel/${p.employee_id}`} className="text-brand-700 hover:underline">Fiche de l'employé</Link>
        </div>
        <Button onClick={() => window.print()}>Imprimer</Button>
      </div>
      {!final && <div className="print:hidden"><Alert kind="warning">Paie {RUN_STATUS[p.run_status].toLowerCase()} : ce bulletin {p.run_status === 'draft' ? "n'est pas définitif" : "n'est plus valable"}.</Alert></div>}

      <Card className="relative mx-auto max-w-3xl print:max-w-none print:shadow-none print:ring-0">
        {!final && <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-6xl font-bold text-red-200/70 -rotate-12">{p.run_status === 'draft' ? 'PROJET' : 'ANNULÉ'}</div>}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <div className="text-lg font-semibold">{p.school_name}</div>
            {p.school_city && <div className="text-sm text-slate-600">{p.school_city}</div>}
          </div>
          <div className="text-right">
            <div className="text-lg font-semibold">Bulletin de paie</div>
            <div className="text-sm">{fmtPeriod(p.period)} <span className="print:hidden"><Pill tone={runTone(p.run_status)}>{RUN_STATUS[p.run_status]}</Pill></span></div>
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-1 py-3 text-sm">
          <div><dt className="inline text-slate-500">Nom : </dt><dd className="inline font-medium">{s.name}</dd></div>
          <div><dt className="inline text-slate-500">Matricule : </dt><dd className="inline">{s.employee_no}</dd></div>
          <div><dt className="inline text-slate-500">Fonction : </dt><dd className="inline">{s.job_title} ({DEPARTMENTS[s.department]})</dd></div>
          <div><dt className="inline text-slate-500">Contrat : </dt><dd className="inline">{CONTRACTS[s.contract_type]}, depuis le {fmtDay(s.hire_date)}</dd></div>
          {s.social_security_no && <div><dt className="inline text-slate-500">N° CNSS : </dt><dd className="inline">{s.social_security_no}</dd></div>}
          <div><dt className="inline text-slate-500">Jours rémunérés : </dt><dd className="inline">{p.worked_days} / {p.period_days}</dd></div>
          <div><dt className="inline text-slate-500">Paiement : </dt><dd className="inline">{PAY_METHODS[s.payment_method]}{s.payment_account ? ` — ${s.payment_account}` : ''}</dd></div>
          <div><dt className="inline text-slate-500">Devise : </dt><dd className="inline">{c}</dd></div>
        </dl>

        <table className="w-full text-sm">
          <thead><tr className="border-b border-slate-300 text-left text-xs uppercase text-slate-500">
            <th className="py-1">Élément</th><th className="py-1 text-right">Base</th><th className="py-1 text-right">Taux</th><th className="py-1 text-right">Montant</th>
          </tr></thead>
          <tbody>
            {rows(earnings)}
            <tr className="font-semibold"><td className="py-1" colSpan={3}>Salaire brut</td><td className="py-1 text-right">{money(p.gross, c)}</td></tr>
            {rows(deductions, '− ')}
            <tr className="font-semibold"><td className="py-1" colSpan={3}>Total des retenues</td><td className="py-1 text-right">− {money(p.deductions, c)}</td></tr>
          </tbody>
        </table>
        <div className="mt-3 flex items-center justify-between rounded-lg bg-slate-50 px-4 py-3 ring-1 ring-slate-200 print:bg-white">
          <span className="font-semibold">Net à payer</span>
          <span className="text-xl font-semibold">{money(p.net, c)}</span>
        </div>
        {d.payment && <p className="mt-2 text-sm text-slate-600">Versé le {fmtDay(d.payment.paid_on)} — {d.payment.treasury_name}</p>}

        {employer.length > 0 && (
          <div className="mt-4">
            <div className="mb-1 text-xs uppercase text-slate-500">Charges patronales (pour information, non retenues sur le salaire)</div>
            <table className="w-full text-sm"><tbody>
              {rows(employer)}
              <tr className="font-medium"><td className="py-1" colSpan={3}>Coût total employeur</td><td className="py-1 text-right">{money(sumAmounts([p.gross, p.employer_cost]), c)}</td></tr>
            </tbody></table>
          </div>
        )}
        <div className="mt-8 grid grid-cols-2 gap-6 text-sm">
          <div className="border-t border-slate-300 pt-1 text-slate-500">Pour l'établissement</div>
          <div className="border-t border-slate-300 pt-1 text-slate-500">Signature de l'employé(e)</div>
        </div>
      </Card>
    </>
  );
}

'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Input, Select, Spinner, Table, Td } from '@/components/ui';
import { api, download } from '@/lib/api';
import { fmtDay, fullName, Pill } from '@/lib/academics';
import { CONTRACTS, DEPARTMENTS, EMPLOYEE_STATUS, employeeTone, type Employee } from '@/lib/hr';
import { useSchool } from '@/lib/school';
import { EmployeeForm } from './employee-form';

interface List { rows: Employee[]; counts: Record<string, number> }

export default function StaffPage() {
  const { ctx, can } = useSchool();
  const router = useRouter();
  const t = ctx.tenant.id;
  const w = !ctx.readOnly;
  const [status, setStatus] = useState('active');
  const [department, setDepartment] = useState('');
  const [search, setSearch] = useState('');
  const [list, setList] = useState<List | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [show, setShow] = useState(false);

  const query = useCallback(() => {
    const q = new URLSearchParams();
    if (status) q.set('status', status);
    if (department) q.set('department', department);
    if (search.trim()) q.set('search', search.trim());
    return q.toString() ? `?${q}` : '';
  }, [status, department, search]);

  const load = useCallback(() => {
    api<List>(`/school/employees${query()}`, { tenantId: t }).then(setList).catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, [t, query]);
  useEffect(() => {
    const id = setTimeout(load, 200);
    return () => clearTimeout(id);
  }, [load]);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Personnel</h1>
        <div className="flex gap-2">
          {can('school.hr.export') && <Button variant="secondary" onClick={() => download(`/school/employees.csv${query()}`, t).catch((e) => setMsg({ kind: 'error', text: e.message }))}>Exporter (CSV)</Button>}
          {w && can('school.hr.create') && <Button onClick={() => setShow(!show)}>Nouveau membre du personnel</Button>}
        </div>
      </div>
      <p className="text-sm text-slate-600">
        Registre des enseignants et du personnel administratif et d'appui. Une fiche n'est jamais supprimée : un départ s'enregistre avec sa
        date et son motif. Les salaires ne sont visibles que des personnes autorisées à consulter la paie.
      </p>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {show && (
        <EmployeeForm tenantId={t} onCancel={() => setShow(false)} onSaved={(e) => router.push(`/ecole/${t}/personnel/${e.id}?nouveau=1`)} />
      )}

      <Card title="Registre" actions={
        <div className="flex flex-wrap gap-2">
          <div className="w-56"><Input placeholder="Nom, matricule, fonction…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Rechercher" /></div>
          <div className="w-44"><Select value={department} onChange={(e) => setDepartment(e.target.value)} aria-label="Service">
            <option value="">Tous les services</option>
            {Object.entries(DEPARTMENTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select></div>
          <div className="w-40"><Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Statut">
            <option value="">Tous</option>
            {Object.entries(EMPLOYEE_STATUS).map(([k, v]) => <option key={k} value={k}>{v}{list?.counts[k] ? ` (${list.counts[k]})` : ''}</option>)}
          </Select></div>
        </div>
      }>
        {!list ? <Spinner /> : list.rows.length === 0 ? <p className="text-sm text-slate-600">Aucun membre du personnel pour ces critères.</p> : (
          <Table head={['Matricule', 'Nom', 'Fonction', 'Contrat', 'Embauche', 'Paie', 'Statut']}>
            {list.rows.map((e) => (
              <tr key={e.id} className="hover:bg-slate-50">
                <Td className="whitespace-nowrap font-mono text-xs">{e.employee_no}</Td>
                <Td><Link className="font-medium text-brand-700 hover:underline" href={`/ecole/${t}/personnel/${e.id}`}>{fullName(e)}</Link>
                  {e.phone && <span className="block text-xs text-slate-500">{e.phone}</span>}</Td>
                <Td>{e.job_title}<span className="block text-xs text-slate-500">{DEPARTMENTS[e.department]}</span></Td>
                <Td>{CONTRACTS[e.contract_type]}{e.contract_end && <span className="block text-xs text-slate-500">jusqu'au {fmtDay(e.contract_end)}</span>}</Td>
                <Td className="whitespace-nowrap">{fmtDay(e.hire_date)}</Td>
                <Td>{e.pay_currency}</Td>
                <Td><Pill tone={employeeTone(e.status)}>{EMPLOYEE_STATUS[e.status]}</Pill>
                  {e.end_date && <span className="block text-xs text-slate-500">depuis le {fmtDay(e.end_date)}</span>}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}

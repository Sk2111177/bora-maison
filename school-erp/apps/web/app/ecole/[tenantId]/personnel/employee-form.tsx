'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, Card, Field, Input, Select } from '@/components/ui';
import { api } from '@/lib/api';
import { CONTRACTS, DEPARTMENTS, PAY_METHODS, type Employee } from '@/lib/hr';

const EMPTY = {
  lastName: '', postName: '', firstName: '', gender: '', birthDate: '', phone: '', email: '', address: '', nationalId: '', socialSecurityNo: '',
  jobTitle: '', department: 'teaching', contractType: 'cdi', hireDate: '', contractEnd: '', payCurrency: 'USD', paymentMethod: 'cash',
  paymentAccount: '', userId: '', notes: '',
};
type F = typeof EMPTY;

function fromEmployee(e: Employee): F {
  return {
    lastName: e.last_name, postName: e.post_name ?? '', firstName: e.first_name ?? '', gender: e.gender, birthDate: e.birth_date ?? '',
    phone: e.phone ?? '', email: e.email ?? '', address: e.address ?? '', nationalId: e.national_id ?? '', socialSecurityNo: e.social_security_no ?? '',
    jobTitle: e.job_title, department: e.department, contractType: e.contract_type, hireDate: e.hire_date, contractEnd: e.contract_end ?? '',
    payCurrency: e.pay_currency, paymentMethod: e.payment_method, paymentAccount: e.payment_account ?? '', userId: e.user_id ?? '', notes: e.notes ?? '',
  };
}

/** Création (sans `employee`) ou modification d'une fiche. */
export function EmployeeForm({ tenantId, employee, onSaved, onCancel }: {
  tenantId: string; employee?: Employee; onSaved: (e: Employee) => void; onCancel: () => void;
}) {
  const [f, setF] = useState<F>(employee ? fromEmployee(employee) : EMPTY);
  const [users, setUsers] = useState<{ id: string; full_name: string; email: string }[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof F) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  useEffect(() => {
    api<typeof users>('/school/employees/user-options', { tenantId }).then(setUsers).catch(() => setUsers([]));
  }, [tenantId]);

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setErr(null);
    setBusy(true);
    const opt = (v: string) => (v.trim() === '' ? null : v.trim());
    const body: Record<string, unknown> = {
      lastName: f.lastName.trim(), postName: opt(f.postName), firstName: opt(f.firstName), gender: f.gender, birthDate: opt(f.birthDate),
      phone: opt(f.phone), email: opt(f.email), address: opt(f.address), nationalId: opt(f.nationalId), socialSecurityNo: opt(f.socialSecurityNo),
      jobTitle: f.jobTitle.trim(), department: f.department, contractType: f.contractType, hireDate: f.hireDate, contractEnd: opt(f.contractEnd),
      payCurrency: f.payCurrency, paymentMethod: f.paymentMethod, paymentAccount: opt(f.paymentAccount), userId: opt(f.userId), notes: opt(f.notes),
    };
    // La devise de paie est figée dès qu'un élément de salaire existe : on ne la renvoie que si elle change.
    if (employee && body.payCurrency === employee.pay_currency) delete body.payCurrency;
    try {
      const e = await api<Employee>(employee ? `/school/employees/${employee.id}` : '/school/employees',
        { method: employee ? 'PATCH' : 'POST', tenantId, body });
      onSaved(e);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const linkable = employee?.user_id ? [{ id: employee.user_id, full_name: employee.user_name ?? '', email: employee.user_email ?? '' }, ...users] : users;

  return (
    <Card title={employee ? `Modifier la fiche ${employee.employee_no}` : 'Nouveau membre du personnel'}>
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {err && <div className="sm:col-span-2 lg:col-span-3"><Alert>{err}</Alert></div>}
        <Field label="Nom"><Input value={f.lastName} onChange={set('lastName')} maxLength={80} required /></Field>
        <Field label="Post-nom"><Input value={f.postName} onChange={set('postName')} maxLength={80} /></Field>
        <Field label="Prénom"><Input value={f.firstName} onChange={set('firstName')} maxLength={80} /></Field>
        <Field label="Sexe"><Select value={f.gender} onChange={set('gender')} required>
          <option value="">—</option><option value="F">Féminin</option><option value="M">Masculin</option>
        </Select></Field>
        <Field label="Date de naissance"><Input type="date" value={f.birthDate} onChange={set('birthDate')} /></Field>
        <Field label="Téléphone"><Input value={f.phone} onChange={set('phone')} maxLength={40} inputMode="tel" /></Field>
        <Field label="E-mail"><Input type="email" value={f.email} onChange={set('email')} maxLength={254} /></Field>
        <Field label="Adresse"><Input value={f.address} onChange={set('address')} maxLength={300} /></Field>
        <Field label="N° pièce d'identité"><Input value={f.nationalId} onChange={set('nationalId')} maxLength={60} /></Field>
        <Field label="Fonction"><Input value={f.jobTitle} onChange={set('jobTitle')} minLength={2} maxLength={120} required placeholder="Enseignant de mathématiques" /></Field>
        <Field label="Service"><Select value={f.department} onChange={set('department')}>
          {Object.entries(DEPARTMENTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select></Field>
        <Field label="Contrat"><Select value={f.contractType} onChange={set('contractType')}>
          {Object.entries(CONTRACTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select></Field>
        <Field label="Date d'embauche"><Input type="date" value={f.hireDate} onChange={set('hireDate')} required /></Field>
        <Field label="Fin de contrat" hint="CDD : date prévue"><Input type="date" value={f.contractEnd} onChange={set('contractEnd')} /></Field>
        <Field label="N° CNSS"><Input value={f.socialSecurityNo} onChange={set('socialSecurityNo')} maxLength={60} /></Field>
        <Field label="Devise de paie" hint="Figée dès le premier élément de salaire"><Select value={f.payCurrency} onChange={set('payCurrency')}>
          <option value="USD">USD</option><option value="CDF">CDF</option>
        </Select></Field>
        <Field label="Mode de paiement"><Select value={f.paymentMethod} onChange={set('paymentMethod')}>
          {Object.entries(PAY_METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select></Field>
        <Field label="Compte / numéro de paiement" hint="Banque ou mobile money"><Input value={f.paymentAccount} onChange={set('paymentAccount')} maxLength={80} /></Field>
        <Field label="Compte utilisateur lié" hint="Facultatif"><Select value={f.userId} onChange={set('userId')}>
          <option value="">Aucun</option>
          {linkable.map((u) => <option key={u.id} value={u.id}>{u.full_name} ({u.email})</option>)}
        </Select></Field>
        <div className="sm:col-span-2"><Field label="Notes"><Input value={f.notes} onChange={set('notes')} maxLength={2000} /></Field></div>
        <div className="flex gap-2 sm:col-span-2 lg:col-span-3">
          <Button type="submit" disabled={busy}>{employee ? 'Enregistrer' : 'Créer la fiche'}</Button>
          <Button type="button" variant="secondary" onClick={onCancel}>Annuler</Button>
        </div>
      </form>
    </Card>
  );
}

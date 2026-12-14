'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, Card, Field, Input, Select, Spinner, Table, Td } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';

const ROLES: Record<string, string> = {
  platform_super_admin: 'Super administrateur', platform_tech_admin: 'Administrateur technique',
  platform_sales: 'Responsable commercial', platform_support: 'Support technique', platform_auditor: 'Auditeur',
};

export default function StaffPage() {
  const [rows, setRows] = useState<any[] | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const load = useCallback(() => {
    api<any[]>('/platform/staff').then(setRows).catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, []);
  useEffect(load, [load]);

  async function run(fn: () => Promise<unknown>, ok: string) {
    setMsg(null);
    try { await fn(); setMsg({ kind: 'success', text: ok }); load(); } catch (e) { setMsg({ kind: 'error', text: (e as Error).message }); }
  }

  function grant(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    void run(() => api('/platform/staff', { method: 'POST', body: { email: f.email, fullName: f.fullName, roleCode: f.roleCode, password: f.password || undefined } }), 'Rôle attribué.');
  }

  return (
    <>
      <h1 className="text-2xl font-semibold">Équipe plateforme</h1>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <Card title="Attribuer un rôle plateforme">
        <form onSubmit={grant} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="E-mail"><Input name="email" type="email" required /></Field>
          <Field label="Nom complet"><Input name="fullName" required minLength={2} /></Field>
          <Field label="Rôle"><Select name="roleCode">{Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
          <Field label="Mot de passe initial" hint="Si nouveau compte"><Input name="password" type="password" autoComplete="new-password" /></Field>
          <div><Button>Attribuer</Button></div>
        </form>
        <p className="mt-3 text-xs text-slate-500">Les membres de l'équipe doivent activer la MFA avant tout accès à l'administration centrale.</p>
      </Card>
      <Card>
        {!rows ? <Spinner /> : (
          <Table head={['Nom', 'Rôles', 'MFA', 'Dernière connexion']}>
            {rows.map((u) => (
              <tr key={u.id}>
                <Td><div className="font-medium">{u.full_name}</div><div className="text-xs text-slate-500">{u.email}</div></Td>
                <Td>
                  <ul className="space-y-1">{u.roles.map((r: string) => (
                    <li key={r} className="flex items-center gap-2">{ROLES[r] ?? r}
                      <button className="text-xs text-red-600 hover:underline" onClick={() => run(() => api(`/platform/staff/${u.id}/roles/${r}`, { method: 'DELETE' }), 'Rôle retiré.')}>retirer</button>
                    </li>))}
                  </ul>
                </Td>
                <Td>{u.mfa_enabled ? 'Activée' : 'Non activée'}</Td>
                <Td>{fmtDate(u.last_login_at)}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}

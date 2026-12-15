'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, Card, Field, Input, Spinner, StatusBadge, Table, Td } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { useSchool } from '@/lib/school';

interface Role { id: string; code: string; name: string }
interface Member { id: string; email: string; full_name: string; status: string; title: string | null; mfa_enabled: boolean; last_login_at: string | null; roles: Role[] }

export default function UsersPage() {
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const [users, setUsers] = useState<Member[] | null>(null);
  const [roles, setRoles] = useState<Role[]>([]);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [editing, setEditing] = useState<Member | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const writable = !ctx.readOnly;

  const load = useCallback(() => {
    api<Member[]>('/school/users', { tenantId: t }).then(setUsers).catch((e) => setMsg({ kind: 'error', text: e.message }));
    if (can('school.roles.read')) api<Role[]>('/school/roles', { tenantId: t }).then(setRoles).catch(() => undefined);
  }, [t, can]);
  useEffect(load, [load]);

  async function run(fn: () => Promise<unknown>, ok: string) {
    setMsg(null);
    try {
      await fn();
      setMsg({ kind: 'success', text: ok });
      setEditing(null);
      setShowAdd(false);
      load();
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Utilisateurs</h1>
        {can('school.users.create') && writable && <Button onClick={() => setShowAdd(!showAdd)}>Ajouter un utilisateur</Button>}
      </div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {showAdd && <AddUser roles={roles} onSubmit={(b) => run(() => api('/school/users', { method: 'POST', tenantId: t, body: b }), 'Utilisateur ajouté.')} />}
      {editing && (
        <RolesEditor member={editing} roles={roles} onCancel={() => setEditing(null)}
          onSubmit={(roleIds) => run(() => api(`/school/users/${editing.id}/roles`, { method: 'PUT', tenantId: t, body: { roleIds } }), 'Rôles mis à jour.')} />
      )}
      <Card>
        {!users ? <Spinner /> : (
          <Table head={['Nom', 'Rôles', 'Statut', 'MFA', 'Dernière connexion', '']}>
            {users.map((u) => (
              <tr key={u.id}>
                <Td><div className="font-medium">{u.full_name}</div><div className="text-xs text-slate-500">{u.email}{u.title ? ` · ${u.title}` : ''}</div></Td>
                <Td>{u.roles.map((r) => r.name).join(', ') || '—'}</Td>
                <Td><StatusBadge status={u.status} /></Td>
                <Td>{u.mfa_enabled ? 'Oui' : 'Non'}</Td>
                <Td className="whitespace-nowrap">{fmtDate(u.last_login_at)}</Td>
                <Td className="whitespace-nowrap text-right">
                  {can('school.users.update') && writable && (
                    <div className="flex justify-end gap-2">
                      <Button variant="secondary" onClick={() => setEditing(u)}>Rôles</Button>
                      <Button variant={u.status === 'active' ? 'danger' : 'secondary'}
                        onClick={() => run(() => api(`/school/users/${u.id}`, { method: 'PATCH', tenantId: t, body: { status: u.status === 'active' ? 'disabled' : 'active' } }),
                          u.status === 'active' ? 'Accès désactivé.' : 'Accès réactivé.')}>
                        {u.status === 'active' ? 'Désactiver' : 'Réactiver'}
                      </Button>
                    </div>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}

function RoleChecks({ roles, value, onChange }: { roles: Role[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {roles.map((r) => (
        <label key={r.id} className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={value.includes(r.id)} onChange={(e) => onChange(e.target.checked ? [...value, r.id] : value.filter((x) => x !== r.id))} />
          {r.name}
        </label>
      ))}
    </div>
  );
}

function AddUser({ roles, onSubmit }: { roles: Role[]; onSubmit: (b: object) => void }) {
  const [f, setF] = useState({ email: '', fullName: '', initialPassword: '', title: '' });
  const [roleIds, setRoleIds] = useState<string[]>([]);
  function submit(e: FormEvent) {
    e.preventDefault();
    onSubmit({ ...f, initialPassword: f.initialPassword || undefined, title: f.title || null, roleIds });
  }
  return (
    <Card title="Nouvel utilisateur">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="E-mail"><Input type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          <Field label="Nom complet"><Input required value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} /></Field>
          <Field label="Fonction (facultatif)"><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
          <Field label="Mot de passe initial" hint="Obligatoire si la personne n'a pas encore de compte. Un compte existant n'est jamais modifié.">
            <Input type="password" autoComplete="new-password" value={f.initialPassword} onChange={(e) => setF({ ...f, initialPassword: e.target.value })} />
          </Field>
        </div>
        <div><div className="mb-2 text-sm font-medium">Rôles</div><RoleChecks roles={roles} value={roleIds} onChange={setRoleIds} /></div>
        <Button>Ajouter</Button>
      </form>
    </Card>
  );
}

function RolesEditor({ member, roles, onSubmit, onCancel }: { member: Member; roles: Role[]; onSubmit: (ids: string[]) => void; onCancel: () => void }) {
  const [ids, setIds] = useState(member.roles.map((r) => r.id));
  return (
    <Card title={`Rôles de ${member.full_name}`}>
      <RoleChecks roles={roles} value={ids} onChange={setIds} />
      <div className="mt-4 flex gap-2"><Button onClick={() => onSubmit(ids)}>Enregistrer</Button><Button variant="secondary" onClick={onCancel}>Annuler</Button></div>
    </Card>
  );
}

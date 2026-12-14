'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Alert, Button, Card, Field, Input, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { useSchool } from '@/lib/school';

interface Role { id: string; code: string; name: string; description: string | null; is_system: boolean; permissions: string[]; member_count: number }
interface Perm { code: string; module: string; action: string; description: string }

const ACTIONS: Record<string, string> = { read: 'Consulter', create: 'Créer', update: 'Modifier', validate: 'Valider', cancel: 'Annuler', export: 'Exporter', manage: 'Gérer' };

export default function RolesPage() {
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const [roles, setRoles] = useState<Role[] | null>(null);
  const [perms, setPerms] = useState<Perm[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<string[]>([]);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const writable = !ctx.readOnly;

  const load = useCallback(() => {
    api<Role[]>('/school/roles', { tenantId: t }).then(setRoles).catch((e) => setMsg({ kind: 'error', text: e.message }));
    api<Perm[]>('/school/permissions', { tenantId: t }).then(setPerms).catch(() => undefined);
  }, [t]);
  useEffect(load, [load]);

  const modules = useMemo(() => [...new Set(perms.map((p) => p.module))], [perms]);
  const role = roles?.find((r) => r.id === selected) ?? null;

  function select(r: Role) {
    setSelected(r.id);
    setDraft(r.permissions);
    setMsg(null);
  }

  async function save() {
    if (!role) return;
    try {
      await api(`/school/roles/${role.id}/permissions`, { method: 'PUT', tenantId: t, body: { permissions: draft } });
      setMsg({ kind: 'success', text: 'Permissions mises à jour.' });
      load();
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    }
  }

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    try {
      await api('/school/roles', { method: 'POST', tenantId: t, body: { code: fd.get('code'), name: fd.get('name'), permissions: [] } });
      setMsg({ kind: 'success', text: 'Rôle créé. Sélectionnez-le pour définir ses permissions.' });
      (e.target as HTMLFormElement).reset();
      load();
    } catch (err) {
      setMsg({ kind: 'error', text: (err as Error).message });
    }
  }

  if (!roles) return msg ? <Alert>{msg.text}</Alert> : <Spinner />;
  const canEdit = can('school.roles.update') && writable && role && role.code !== 'owner';

  return (
    <>
      <h1 className="text-2xl font-semibold">Rôles et permissions</h1>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <div className="grid gap-6 lg:grid-cols-[18rem_1fr]">
        <Card title="Rôles">
          <ul className="space-y-1">
            {roles.map((r) => (
              <li key={r.id}>
                <button onClick={() => select(r)} className={`w-full rounded-lg px-3 py-2 text-left text-sm ${selected === r.id ? 'bg-brand-50 font-medium text-brand-700' : 'hover:bg-slate-50'}`}>
                  {r.name} <span className="text-xs text-slate-400">({r.member_count})</span>
                  {!r.is_system && <span className="ml-1 text-xs text-slate-400">personnalisé</span>}
                </button>
              </li>
            ))}
          </ul>
          {can('school.roles.create') && writable && (
            <form onSubmit={create} className="mt-4 space-y-2 border-t border-slate-100 pt-4">
              <Field label="Nouveau rôle"><Input name="name" placeholder="Nom" required /></Field>
              <Input name="code" placeholder="code_technique" pattern="[a-z][a-z0-9_]{1,49}" required />
              <Button className="w-full">Créer</Button>
            </form>
          )}
        </Card>
        <Card title={role ? `Permissions : ${role.name}` : 'Sélectionnez un rôle'}>
          {role && (
            <>
              {role.code === 'owner' && <p className="mb-3 text-sm text-slate-500">Le rôle propriétaire détient tous les droits et n'est pas modifiable.</p>}
              <div className="space-y-4">
                {modules.map((m) => (
                  <fieldset key={m}>
                    <legend className="mb-2 text-sm font-semibold capitalize text-slate-700">{m}</legend>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {perms.filter((p) => p.module === m).map((p) => (
                        <label key={p.code} className="flex items-start gap-2 text-sm">
                          <input type="checkbox" className="mt-0.5" disabled={!canEdit} checked={draft.includes(p.code)}
                            onChange={(e) => setDraft(e.target.checked ? [...draft, p.code] : draft.filter((x) => x !== p.code))} />
                          <span><span className="font-medium">{ACTIONS[p.action] ?? p.action}</span> — {p.description}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                ))}
              </div>
              {canEdit && <Button className="mt-4" onClick={save}>Enregistrer</Button>}
            </>
          )}
        </Card>
      </div>
    </>
  );
}

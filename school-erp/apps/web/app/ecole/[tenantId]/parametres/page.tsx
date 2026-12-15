'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, Card, Field, Input, Select, Spinner } from '@/components/ui';
import { api, download } from '@/lib/api';
import { useSchool } from '@/lib/school';

const FIELDS: [string, string, string?][] = [
  ['name', "Nom de l'établissement"], ['legal_name', 'Raison sociale'], ['logo_url', 'Logo (URL https)', 'url'],
  ['address', 'Adresse'], ['city', 'Ville'], ['province', 'Province'], ['phone', 'Téléphone', 'tel'],
  ['email', 'E-mail', 'email'], ['website', 'Site web'],
];

export default function SettingsPage() {
  const { ctx, can, reload } = useSchool();
  const [form, setForm] = useState<Record<string, string> | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const editable = can('school.profile.update') && !ctx.readOnly;

  useEffect(() => {
    api('/school/profile', { tenantId: ctx.tenant.id }).then((p) => {
      setForm(Object.fromEntries([...FIELDS.map(([k]) => k), 'country', 'base_currency', 'timezone'].map((k) => [k, p[k] ?? ''])));
    }).catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, [ctx.tenant.id]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    setBusy(true);
    setMsg(null);
    try {
      await api('/school/profile', { method: 'PATCH', tenantId: ctx.tenant.id, body: form });
      setMsg({ kind: 'success', text: 'Modifications enregistrées.' });
      reload();
    } catch (err) {
      setMsg({ kind: 'error', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  if (!form) return msg ? <Alert>{msg.text}</Alert> : <Spinner />;
  const set = (k: string) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  return (
    <>
      <h1 className="text-2xl font-semibold">Établissement</h1>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <Card title="Fiche et paramètres">
        <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
          {FIELDS.map(([k, label, type]) => (
            <Field key={k} label={label}><Input type={type ?? 'text'} value={form[k]} onChange={set(k)} disabled={!editable} required={k === 'name'} /></Field>
          ))}
          <Field label="Pays (code ISO)"><Input value={form.country} maxLength={2} onChange={(e) => setForm({ ...form, country: e.target.value.toUpperCase() })} disabled={!editable} /></Field>
          <Field label="Devise principale" hint="Devise de référence des rapports consolidés (USD ou CDF).">
            <Select value={form.base_currency} onChange={set('base_currency')} disabled={!editable}>
              <option value="USD">USD — Dollar américain</option>
              <option value="CDF">CDF — Franc congolais</option>
            </Select>
          </Field>
          <Field label="Fuseau horaire"><Input value={form.timezone} onChange={set('timezone')} disabled={!editable} /></Field>
          {editable && <div className="sm:col-span-2"><Button disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer'}</Button></div>}
        </form>
      </Card>
      {can('school.users.read') && <SecurityCard />}
      {can('school.data.export') && (
        <Card title="Export des données">
          <p className="mb-3 text-sm text-slate-600">Téléchargez l'ensemble des données de l'établissement au format JSON (disponible même en cas de suspension). L'export est enregistré dans le journal d'audit.</p>
          <Button variant="secondary" onClick={() => download('/school/export', ctx.tenant.id).catch((e) => setMsg({ kind: 'error', text: e.message }))}>Exporter les données</Button>
        </Card>
      )}
    </>
  );
}

interface Security {
  mfa_required: boolean; mfa_required_changed_at: string | null; mfa_required_changed_by_name: string | null;
  sensitiveMembers: { id: string; full_name: string; email: string; mfa_enabled: boolean; roles: string }[];
  withoutMfa: number;
}

/** Politique MFA : exiger un second facteur pour les comptes sensibles. */
function SecurityCard() {
  const { ctx, can } = useSchool();
  const [s, setS] = useState<Security | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const load = () => { api<Security>('/school/security', { tenantId: ctx.tenant.id }).then(setS).catch((e) => setMsg({ kind: 'error', text: e.message })); };
  useEffect(load, [ctx.tenant.id]);
  async function toggle(required: boolean) {
    const warn = required
      ? `Exiger la MFA ? Les ${s?.withoutMfa ?? 0} compte(s) sensible(s) sans MFA ne pourront plus travailler dans l'établissement tant qu'ils ne l'auront pas activée.`
      : 'Rendre la MFA facultative pour les comptes sensibles ?';
    if (!window.confirm(warn)) return;
    setMsg(null);
    try {
      await api('/school/security/mfa-policy', { method: 'POST', tenantId: ctx.tenant.id, body: { required } });
      setMsg({ kind: 'success', text: required ? 'MFA exigée pour les comptes sensibles.' : 'MFA facultative.' });
      load();
    } catch (e) { setMsg({ kind: 'error', text: (e as Error).message }); }
  }
  return (
    <Card title="Sécurité des comptes">
      <p className="mb-3 text-sm text-slate-600">
        Comptes sensibles : ceux qui peuvent encaisser, dépenser, gérer la paie, les utilisateurs ou les droits, ou valider et
        annuler des opérations. Lorsque la MFA est exigée, ces comptes doivent se connecter avec un code à usage unique
        (application d'authentification) ; ils n'ont accès à rien d'autre que « Mon compte » tant qu'ils ne l'ont pas activée.
      </p>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {s && (
        <div className="space-y-3 text-sm">
          <p>
            MFA des comptes sensibles : <strong>{s.mfa_required ? 'exigée' : 'facultative'}</strong>
            {s.mfa_required_changed_at && <span className="text-slate-500"> (modifié par {s.mfa_required_changed_by_name}, {new Date(s.mfa_required_changed_at).toLocaleString('fr-FR')})</span>}
          </p>
          {can('school.profile.update') && !ctx.readOnly && (
            <Button variant={s.mfa_required ? 'secondary' : 'primary'} onClick={() => toggle(!s.mfa_required)}>
              {s.mfa_required ? 'Rendre facultative' : 'Exiger la MFA'}
            </Button>
          )}
          <ul className="divide-y divide-slate-100">
            {s.sensitiveMembers.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>{m.full_name} <span className="text-slate-500">· {m.roles}</span></span>
                <span className={m.mfa_enabled ? 'text-emerald-700' : 'text-amber-700'}>{m.mfa_enabled ? 'MFA active' : 'Sans MFA'}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

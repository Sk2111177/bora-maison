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
      {can('school.data.export') && (
        <Card title="Export des données">
          <p className="mb-3 text-sm text-slate-600">Téléchargez l'ensemble des données de l'établissement au format JSON (disponible même en cas de suspension). L'export est enregistré dans le journal d'audit.</p>
          <Button variant="secondary" onClick={() => download('/school/export', ctx.tenant.id).catch((e) => setMsg({ kind: 'error', text: e.message }))}>Exporter les données</Button>
        </Card>
      )}
    </>
  );
}

'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Alert, Button, Card, Field, Input, Select, Spinner, StatusBadge, Table, Td } from '@/components/ui';
import { api, fmtDate, STATUS_LABELS } from '@/lib/api';

interface Tenant { id: string; slug: string; name: string; city: string | null; base_currency: string; status: string; trial_ends_at: string | null; created_at: string }

export default function PlatformHome() {
  const [tenants, setTenants] = useState<Tenant[] | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [q, setQ] = useState('');

  const load = useCallback(() => {
    api<Tenant[]>('/platform/tenants').then(setTenants).catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, []);
  useEffect(load, [load]);

  const byStatus = useMemo(
    () => Object.keys(STATUS_LABELS).map((s) => ({ statut: STATUS_LABELS[s], nombre: tenants?.filter((t) => t.status === s).length ?? 0 })),
    [tenants],
  );
  const filtered = tenants?.filter((t) => `${t.name} ${t.slug} ${t.city ?? ''}`.toLowerCase().includes(q.toLowerCase()));

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    try {
      const r = await api('/platform/tenants', {
        method: 'POST',
        body: {
          slug: f.slug, name: f.name, baseCurrency: f.baseCurrency, country: f.country || 'CD', city: f.city || null,
          trialDays: Number(f.trialDays || 30),
          owner: { email: f.ownerEmail, fullName: f.ownerName, password: f.ownerPassword || undefined },
        },
      });
      setMsg({ kind: 'success', text: `Établissement « ${r.tenant.name} » créé${r.ownerAccountCreated ? '' : ' (propriétaire rattaché à son compte existant)'}.` });
      setShowForm(false);
      load();
    } catch (err) {
      setMsg({ kind: 'error', text: (err as Error).message });
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Établissements abonnés</h1>
        <Button onClick={() => setShowForm(!showForm)}>Nouvel établissement</Button>
      </div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {showForm && (
        <Card title="Créer un établissement">
          <form onSubmit={create} className="grid gap-4 sm:grid-cols-2">
            <Field label="Nom"><Input name="name" required minLength={2} /></Field>
            <Field label="Identifiant (slug)" hint="minuscules, chiffres, tirets"><Input name="slug" required pattern="[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?" /></Field>
            <Field label="Devise principale"><Select name="baseCurrency" defaultValue="USD"><option>USD</option><option>CDF</option></Select></Field>
            <Field label="Ville"><Input name="city" /></Field>
            <Field label="Pays (ISO)"><Input name="country" defaultValue="CD" maxLength={2} /></Field>
            <Field label="Durée d'essai (jours)"><Input name="trialDays" type="number" min={0} max={365} defaultValue={30} /></Field>
            <Field label="E-mail du propriétaire"><Input name="ownerEmail" type="email" required /></Field>
            <Field label="Nom du propriétaire"><Input name="ownerName" required minLength={2} /></Field>
            <Field label="Mot de passe initial du propriétaire" hint="Requis si le compte n'existe pas encore."><Input name="ownerPassword" type="password" autoComplete="new-password" /></Field>
            <div className="sm:col-span-2"><Button>Créer</Button></div>
          </form>
        </Card>
      )}
      <Card title="Répartition par statut">
        <div className="h-56">
          <ResponsiveContainer>
            <BarChart data={byStatus}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="statut" tick={{ fontSize: 12 }} />
              <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
              <Tooltip />
              <Bar dataKey="nombre" fill="#1b5fd9" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>
      <Card actions={<Input placeholder="Rechercher…" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-xs" />}>
        {!filtered ? <Spinner /> : (
          <Table head={['Établissement', 'Ville', 'Devise', 'Statut', 'Fin d\'essai', 'Créé le']}>
            {filtered.map((t) => (
              <tr key={t.id}>
                <Td><Link href={`/plateforme/etablissements/${t.id}`} className="font-medium text-brand-700 hover:underline">{t.name}</Link><div className="text-xs text-slate-500">{t.slug}</div></Td>
                <Td>{t.city ?? '—'}</Td>
                <Td>{t.base_currency}</Td>
                <Td><StatusBadge status={t.status} /></Td>
                <Td>{t.status === 'trial' ? fmtDate(t.trial_ends_at, false) : '—'}</Td>
                <Td>{fmtDate(t.created_at, false)}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}

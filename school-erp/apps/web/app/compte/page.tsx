'use client';

import QRCode from 'qrcode';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { TopBar } from '@/components/shell';
import { Alert, Button, Card, Field, Input, Spinner, Table, Td } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { useSession } from '@/lib/session';

export default function AccountPage() {
  const { me, loading, refresh } = useSession();
  const router = useRouter();
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(null);
  const [sessions, setSessions] = useState<any[]>([]);

  const loadSessions = useCallback(() => { api<any[]>('/auth/sessions').then(setSessions).catch(() => undefined); }, []);
  useEffect(() => { if (!loading && !me) router.replace('/login'); }, [loading, me, router]);
  useEffect(() => { if (me) loadSessions(); }, [me, loadSessions]);

  async function run(fn: () => Promise<unknown>, ok: string) {
    setMsg(null);
    try { await fn(); setMsg({ kind: 'success', text: ok }); await refresh(); loadSessions(); } catch (e) { setMsg({ kind: 'error', text: (e as Error).message }); }
  }

  async function startMfa() {
    setMsg(null);
    try {
      const r = await api<{ secret: string; otpauthUri: string }>('/auth/mfa/setup', { method: 'POST' });
      setSetup({ secret: r.secret, qr: await QRCode.toDataURL(r.otpauthUri, { margin: 1, width: 200 }) });
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    }
  }

  function changePassword(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    if (f.newPassword !== f.confirm) { setMsg({ kind: 'error', text: 'Les deux mots de passe ne correspondent pas.' }); return; }
    const form = e.currentTarget;
    void run(() => api('/auth/password', { method: 'POST', body: { currentPassword: f.currentPassword, newPassword: f.newPassword } }).then(() => form.reset()),
      'Mot de passe modifié. Vos autres sessions ont été fermées.');
  }

  if (!me) return <Spinner />;
  return (
    <>
      <TopBar />
      <main className="mx-auto max-w-3xl space-y-6 p-4 sm:p-8">
        <h1 className="text-2xl font-semibold">Mon compte</h1>
        {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
        <Card title="Authentification multifacteur (MFA)">
          {me.user.mfaEnabled ? (
            <form className="space-y-3" onSubmit={(e) => {
              e.preventDefault();
              const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
              void run(() => api('/auth/mfa/disable', { method: 'POST', body: f }), 'MFA désactivée.');
            }}>
              <Alert kind="success">La MFA est activée sur votre compte.</Alert>
              {me.platform.roles.length === 0 && (
                <details><summary className="cursor-pointer text-sm text-slate-600">Désactiver la MFA</summary>
                  <div className="mt-3 grid gap-3 sm:grid-cols-3">
                    <Input name="password" type="password" placeholder="Mot de passe" required />
                    <Input name="code" inputMode="numeric" placeholder="Code à 6 chiffres" pattern="\d{6}" required />
                    <Button variant="danger">Désactiver</Button>
                  </div>
                </details>
              )}
            </form>
          ) : setup ? (
            <form className="space-y-3" onSubmit={(e) => {
              e.preventDefault();
              const code = String(new FormData(e.currentTarget).get('code'));
              void run(() => api('/auth/mfa/enable', { method: 'POST', body: { code } }).then(() => setSetup(null)), 'MFA activée.');
            }}>
              <p className="text-sm text-slate-600">Scannez ce code avec une application d'authentification (Google Authenticator, Microsoft Authenticator, Aegis…), puis saisissez le code affiché.</p>
              <img src={setup.qr} alt="QR code MFA" className="h-48 w-48" />
              <p className="text-xs text-slate-500">Clé manuelle : <code className="break-all">{setup.secret}</code></p>
              <Field label="Code de vérification"><Input name="code" inputMode="numeric" pattern="\d{6}" maxLength={6} required /></Field>
              <Button>Activer</Button>
            </form>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-slate-600">Protégez votre compte avec un code temporaire en plus du mot de passe.{me.platform.roles.length > 0 && ' Obligatoire pour l\'administration centrale.'}</p>
              <Button onClick={startMfa}>Configurer la MFA</Button>
            </div>
          )}
        </Card>
        <Card title="Changer de mot de passe">
          <form onSubmit={changePassword} className="grid gap-4 sm:grid-cols-3">
            <Field label="Mot de passe actuel"><Input name="currentPassword" type="password" autoComplete="current-password" required /></Field>
            <Field label="Nouveau mot de passe" hint="10 caractères min., 3 types"><Input name="newPassword" type="password" autoComplete="new-password" required minLength={10} /></Field>
            <Field label="Confirmation"><Input name="confirm" type="password" autoComplete="new-password" required /></Field>
            <div><Button>Modifier</Button></div>
          </form>
        </Card>
        <Card title="Sessions ouvertes">
          <Table head={['Appareil', 'IP', 'Dernière activité', '']}>
            {sessions.map((s) => (
              <tr key={s.id}>
                <Td className="max-w-xs truncate text-xs">{s.user_agent ?? '—'}</Td>
                <Td className="text-xs">{s.ip ?? '—'}</Td>
                <Td>{fmtDate(s.last_seen_at)}</Td>
                <Td>{s.current ? <span className="text-xs text-emerald-700">cette session</span> : <Button variant="secondary" onClick={() => run(() => api(`/auth/sessions/${s.id}`, { method: 'DELETE' }), 'Session fermée.')}>Fermer</Button>}</Td>
              </tr>
            ))}
          </Table>
        </Card>
      </main>
    </>
  );
}

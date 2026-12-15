'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Alert, Button, Card, Field, Input, Select } from '@/components/ui';
import { api, ApiError, fmtDate } from '@/lib/api';
import { fullName, Pill } from '@/lib/academics';
import { METHODS, money, parseAmount } from '@/lib/finance';
import {
  addOp, directoryExpired, lastUser, listDirectories, listOps, offlineSupported, rememberUser, removeOp, saveDirectory, syncPending,
  type Directory, type OfflineOp,
} from '@/lib/offline';
import { parseQty } from '@/lib/stock';
import { useSession } from '@/lib/session';

/** Date du jour dans le fuseau de l'école, selon l'horloge de l'appareil. */
const todayIn = (tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());

const STATUS: Record<OfflineOp['status'], { label: string; tone: 'amber' | 'green' | 'red' }> = {
  pending: { label: 'En attente — non encaissé', tone: 'amber' },
  confirmed: { label: 'Confirmé par le serveur', tone: 'green' },
  rejected: { label: 'Refusé — non enregistré', tone: 'red' },
};

export default function OfflinePage() {
  const { me, loading } = useSession();
  const [online, setOnline] = useState(true);
  const [user, setUser] = useState<{ id: string; fullName: string } | null>(null);
  const [dirs, setDirs] = useState<Directory[]>([]);
  const [ops, setOps] = useState<OfflineOp[]>([]);
  const [tenantId, setTenantId] = useState('');
  const [msg, setMsg] = useState<{ kind: 'error' | 'success' | 'info' | 'warning'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [slip, setSlip] = useState<OfflineOp | null>(null);
  // Capacités du navigateur : connues seulement côté client (évite un écart d'hydratation).
  const [supported, setSupported] = useState<boolean | null>(null);
  useEffect(() => setSupported(offlineSupported()), []);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);

  // Utilisateur : la session si le serveur répond, sinon le dernier utilisateur de l'appareil.
  useEffect(() => {
    if (loading) return;
    if (me) { rememberUser(me.user); setUser({ id: me.user.id, fullName: me.user.fullName }); }
    else setUser(lastUser());
  }, [me, loading]);

  const reload = useCallback(async () => {
    if (!user || !offlineSupported()) return;
    const d = await listDirectories(user.id);
    setDirs(d);
    setOps(await listOps(user.id));
    setTenantId((t) => t || d[0]?.school.id || '');
  }, [user]);
  useEffect(() => { void reload(); }, [reload]);

  const sync = useCallback(async (silent = false) => {
    if (!user || !me || me.user.id !== user.id) return;
    setBusy(true);
    try {
      const r = await syncPending(user.id);
      if (!silent || r.sent) {
        setMsg(r.stopped
          ? { kind: 'warning', text: `Synchronisation interrompue : ${r.stopped}. Les opérations restent en attente.` }
          : { kind: r.rejected ? 'warning' : 'success', text: `${r.confirmed} opération(s) confirmée(s), ${r.rejected} refusée(s).` });
      }
    } finally {
      setBusy(false);
      await reload();
    }
  }, [user, me, reload]);

  // Envoi automatique au retour de la connexion.
  useEffect(() => {
    if (online && me && user && me.user.id === user.id) void sync(true);
  }, [online, me, user, sync]);

  async function prepare(tid: string) {
    if (!user) return;
    setBusy(true); setMsg(null);
    try {
      const d = await api<Directory>('/school/offline/directory', { tenantId: tid });
      await saveDirectory(user.id, tid, d);
      setTenantId(tid);
      setMsg({ kind: 'success', text: `Appareil prêt pour ${d.school.name} : ${d.students.length} élève(s), ${d.items.length} article(s). Valable ${d.maxOfflineDays} jours.` });
      await reload();
    } catch (e) {
      setMsg({ kind: 'error', text: e instanceof ApiError ? e.message : 'Connexion impossible avec le serveur' });
    } finally { setBusy(false); }
  }

  async function discard(op: OfflineOp) {
    if (!user) return;
    if (!window.confirm('Retirer cette opération de l’appareil ? Elle n’a pas été enregistrée par le serveur.')) return;
    await removeOp(user.id, op);
    await reload();
  }

  function printSlip(op: OfflineOp) {
    setSlip(op);
    setTimeout(() => window.print(), 50);
  }

  if (supported === null || loading) return <Page><p className="text-sm text-slate-500">Chargement…</p></Page>;
  if (!supported) {
    return <Page><Alert>Ce navigateur ne permet pas la saisie hors ligne (IndexedDB ou chiffrement indisponible).</Alert></Page>;
  }
  if (!user) {
    return (
      <Page online={online}>
        <Alert kind="info">
          Aucun appareil préparé. Connectez-vous une première fois avec une connexion internet, puis préparez cet appareil
          depuis cette page.{online && <> <Link className="underline" href="/login?next=/hors-ligne">Se connecter</Link></>}
        </Alert>
      </Page>
    );
  }

  const dir = dirs.find((d) => d.school.id === tenantId) ?? null;
  const schoolOps = ops.filter((o) => o.tenantId === tenantId);
  const pending = ops.filter((o) => o.status === 'pending');
  const sessionMismatch = me && me.user.id !== user.id;

  return (
    <Page online={online} user={user.fullName}>
      <div className="print:hidden space-y-6">
        <Alert kind="warning">
          Une opération saisie hors ligne <strong>n’est pas encaissée</strong> : elle le devient quand le serveur l’a confirmée
          et lui a donné un numéro de reçu. Remettez au payeur le <strong>reçu officiel</strong> après confirmation ; le bon
          provisoire n’est pas un reçu.
        </Alert>
        {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
        {sessionMismatch && (
          <Alert>Les opérations de cet appareil appartiennent à {user.fullName}. Connectez-vous avec ce compte pour les envoyer.</Alert>
        )}
        {online && !me && (
          <Alert kind="info">Session expirée : <Link className="underline" href="/login?next=/hors-ligne">reconnectez-vous</Link> pour envoyer les opérations en attente.</Alert>
        )}

        <Card title="Opérations en attente" actions={
          <Button onClick={() => sync()} disabled={!online || !me || !!sessionMismatch || busy || pending.length === 0}>
            {busy ? 'Envoi…' : 'Synchroniser maintenant'}
          </Button>
        }>
          <p className="text-sm text-slate-600">
            {pending.length === 0 ? 'Aucune opération en attente sur cet appareil.' : `${pending.length} opération(s) en attente de confirmation.`}
            {' '}<PendingTotals ops={pending} />
          </p>
        </Card>

        {me && me.user.id === user.id && online && (
          <Card title="Préparer cet appareil">
            <p className="mb-3 text-sm text-slate-600">
              Télécharge la liste des élèves inscrits (sans montant) et des articles en stock, chiffrée sur cet appareil.
              À refaire au moins chaque semaine. Tout est effacé à la déconnexion.
            </p>
            <div className="flex flex-wrap gap-2">
              {me.tenants.map((t) => {
                const d = dirs.find((x) => x.school.id === t.id);
                return (
                  <Button key={t.id} variant="secondary" disabled={busy} onClick={() => prepare(t.id)}>
                    {d ? 'Actualiser' : 'Préparer'} : {t.name}
                  </Button>
                );
              })}
            </div>
          </Card>
        )}

        {dirs.length > 0 && (
          <Field label="Établissement">
            <Select value={tenantId} onChange={(e) => setTenantId(e.target.value)}>
              {dirs.map((d) => <option key={d.school.id} value={d.school.id}>{d.school.name}</option>)}
            </Select>
          </Field>
        )}

        {dir && (directoryExpired(dir)
          ? <Alert>Liste du {fmtDate(dir.generatedAt)} périmée (plus de {dir.maxOfflineDays} jours) : actualisez-la avec une connexion avant toute nouvelle saisie.</Alert>
          : (
            <>
              <p className="text-xs text-slate-500">Liste préparée le {fmtDate(dir.generatedAt)}.</p>
              {dir.can.payments && <PaymentForm dir={dir} userId={user.id} onSaved={async (op) => { await reload(); setMsg({ kind: 'info', text: `Paiement de ${op.label} enregistré sur l’appareil, en attente de confirmation.` }); if (online && me) void sync(true); }} />}
              {dir.can.stock && <StockForm dir={dir} userId={user.id} onSaved={async (op) => { await reload(); setMsg({ kind: 'info', text: `Mouvement « ${op.label} » enregistré sur l’appareil, en attente de confirmation.` }); if (online && me) void sync(true); }} />}
            </>
          ))}

        {schoolOps.length > 0 && (
          <Card title="Historique sur cet appareil">
            <ul className="divide-y divide-slate-100">
              {[...schoolOps].reverse().map((op) => (
                <li key={op.clientRef} className="flex flex-wrap items-start justify-between gap-2 py-3 text-sm">
                  <div className="min-w-0">
                    <div className="font-medium">{op.label}</div>
                    <div className="text-xs text-slate-500">
                      Saisi le {fmtDate(op.capturedAt)} · réf. {op.clientRef.slice(0, 8)}
                      {op.syncedAt && ` · traité le ${fmtDate(op.syncedAt)}`}
                    </div>
                    {op.error && <div className="text-xs text-red-700">{op.error.message}</div>}
                    {op.result?.receiptNo && (
                      <div className="text-xs">
                        Reçu n° <Link className="text-brand-700 underline" href={`/ecole/${op.tenantId}/finances/recus/${op.result.id}`}>{op.result.receiptNo}</Link>
                        {op.result.replayed && ' (déjà enregistré auparavant : aucun doublon)'}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {op.kind === 'payment' && <span className="tabular-nums">{money(String(op.body.amount), String(op.body.currency))}</span>}
                    <Pill tone={STATUS[op.status].tone}>{STATUS[op.status].label}</Pill>
                    {op.status === 'pending' && op.kind === 'payment' && <button className="text-xs text-brand-700 underline" onClick={() => printSlip(op)}>Bon provisoire</button>}
                    {op.status !== 'pending' && <button className="text-xs text-slate-500 underline" onClick={() => discard(op)}>Retirer</button>}
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>

      {slip && dir && (
        <div className="hidden print:block">
          <h1 className="text-xl font-bold">{dir.school.name}</h1>
          <h2 className="mt-2 text-lg font-semibold">BON DE SAISIE PROVISOIRE — CE N’EST PAS UN REÇU</h2>
          <p className="mt-4">Élève : {slip.label}</p>
          <p>Montant déclaré : {money(String(slip.body.amount), String(slip.body.currency))} ({METHODS[String(slip.body.method)]})</p>
          <p>Saisi hors ligne le {fmtDate(slip.capturedAt)} par {user.fullName}</p>
          <p>Référence : {slip.clientRef}</p>
          <p className="mt-4 font-semibold">Ce paiement n’est pas encore enregistré par l’établissement. Le reçu officiel, numéroté et vérifiable, sera remis après synchronisation.</p>
        </div>
      )}
    </Page>
  );
}

function Page({ children, online, user }: { children: React.ReactNode; online?: boolean; user?: string }) {
  return (
    <div className="min-h-screen">
      <header className="print:hidden sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-slate-200 bg-white/95 px-4">
        <Link href="/espace" className="flex items-center gap-2 font-semibold"><img src="/icon.svg" alt="" className="h-7 w-7" />Saisie hors ligne</Link>
        <div className="ml-auto flex items-center gap-3 text-sm">
          {user && <span className="hidden text-slate-600 sm:inline">{user}</span>}
          {online !== undefined && <Pill tone={online ? 'green' : 'amber'}>{online ? 'En ligne' : 'Hors ligne'}</Pill>}
        </div>
      </header>
      <main className="mx-auto max-w-3xl space-y-6 p-4 sm:p-8">{children}</main>
    </div>
  );
}

function PendingTotals({ ops }: { ops: OfflineOp[] }) {
  const totals = new Map<string, number>();
  for (const o of ops) if (o.kind === 'payment') totals.set(String(o.body.currency), (totals.get(String(o.body.currency)) ?? 0) + Number(o.body.amount));
  if (!totals.size) return null;
  return <span>À confirmer : {[...totals].map(([c, v]) => money(v.toFixed(2), c)).join(' · ')} (devises jamais additionnées).</span>;
}

function useStudentSearch(dir: Directory) {
  const [q, setQ] = useState('');
  const results = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (t.length < 2) return [];
    return dir.students.filter((s) => `${fullName(s)} ${s.matricule} ${s.class_name}`.toLowerCase().includes(t)).slice(0, 20);
  }, [q, dir]);
  return { q, setQ, results };
}

function PaymentForm({ dir, userId, onSaved }: { dir: Directory; userId: string; onSaved: (op: OfflineOp) => void }) {
  const { q, setQ, results } = useStudentSearch(dir);
  const [studentId, setStudentId] = useState('');
  const [f, setF] = useState({ amount: '', currency: dir.school.base_currency, method: 'cash', reference: '', payerName: '', notes: '' });
  const [error, setError] = useState<string | null>(null);
  const student = dir.students.find((s) => s.id === studentId);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const amount = parseAmount(f.amount);
    if (!student) return setError('Choisissez l’élève');
    if (!amount) return setError('Montant invalide (nombre positif, deux décimales au plus)');
    const op = await addOp(userId, {
      tenantId: dir.school.id, kind: 'payment', label: `${fullName(student)} (${student.class_name})`,
      body: {
        studentId: student.id, amount, currency: f.currency, method: f.method, paidOn: todayIn(dir.school.timezone),
        reference: f.reference || null, payerName: f.payerName || null, notes: f.notes || null,
      },
    });
    setStudentId(''); setQ(''); setF({ ...f, amount: '', reference: '', payerName: '', notes: '' });
    onSaved(op);
  }

  return (
    <Card title="Encaissement hors ligne">
      <form onSubmit={submit} className="space-y-3">
        {student ? (
          <div className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm">
            <span><strong>{fullName(student)}</strong> · {student.matricule} · {student.class_name}</span>
            <button type="button" className="text-brand-700 underline" onClick={() => setStudentId('')}>Changer</button>
          </div>
        ) : (
          <Field label="Élève" hint="Nom, matricule ou classe (2 lettres au moins)">
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rechercher…" />
            {results.length > 0 && (
              <ul className="mt-1 max-h-60 overflow-auto rounded-lg ring-1 ring-slate-200">
                {results.map((s) => (
                  <li key={s.id}><button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-slate-50" onClick={() => setStudentId(s.id)}>
                    {fullName(s)} <span className="text-slate-500">· {s.matricule} · {s.class_name}</span>
                  </button></li>
                ))}
              </ul>
            )}
          </Field>
        )}
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Montant"><Input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
          <Field label="Devise">
            <Select value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}><option>USD</option><option>CDF</option></Select>
          </Field>
          <Field label="Mode">
            <Select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>
              {Object.entries(METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          </Field>
          <Field label="Référence (facultatif)"><Input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
          <Field label="Payé par (facultatif)"><Input value={f.payerName} onChange={(e) => setF({ ...f, payerName: e.target.value })} /></Field>
          <Field label="Note (facultatif)"><Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        </div>
        {error && <Alert>{error}</Alert>}
        <p className="text-xs text-slate-500">
          Le reste à payer n’est pas connu hors ligne : le serveur répartit le montant sur les frais les plus anciens à la
          synchronisation et refuse un montant supérieur au reste à payer.
        </p>
        <Button type="submit">Enregistrer sur l’appareil</Button>
      </form>
    </Card>
  );
}

function StockForm({ dir, userId, onSaved }: { dir: Directory; userId: string; onSaved: (op: OfflineOp) => void }) {
  const [f, setF] = useState({ itemId: '', kind: 'out', category: 'issue', qty: '', party: '', notes: '' });
  const [error, setError] = useState<string | null>(null);
  const cats = f.kind === 'in'
    ? { purchase: 'Achat', donation: 'Don', return: 'Retour', other: 'Autre' }
    : { issue: 'Remise / distribution', loss: 'Perte, casse', other: 'Autre' };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const item = dir.items.find((i) => i.id === f.itemId);
    const qty = parseQty(f.qty);
    if (!item) return setError('Choisissez l’article');
    if (qty === null) return setError('Quantité invalide (nombre positif, trois décimales au plus)');
    if (f.kind === 'out' && f.category === 'issue' && !f.party.trim()) return setError('Indiquez à qui l’article est remis');
    if (f.kind === 'out' && f.category === 'loss' && f.notes.trim().length < 3) return setError('Indiquez le motif de la perte');
    const op = await addOp(userId, {
      tenantId: dir.school.id, kind: 'stock',
      label: `${f.kind === 'in' ? 'Entrée' : 'Sortie'} ${qty} ${item.unit} — ${item.name}`,
      body: { itemId: item.id, kind: f.kind, category: f.category, qty, movedOn: todayIn(dir.school.timezone), party: f.party || null, notes: f.notes || null },
    });
    setF({ ...f, qty: '', party: '', notes: '' });
    onSaved(op);
  }

  return (
    <Card title="Mouvement de stock hors ligne">
      <form onSubmit={submit} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Article">
            <Select value={f.itemId} onChange={(e) => setF({ ...f, itemId: e.target.value })}>
              <option value="">—</option>
              {dir.items.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.code})</option>)}
            </Select>
          </Field>
          <Field label="Sens">
            <Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value, category: e.target.value === 'in' ? 'purchase' : 'issue' })}>
              <option value="out">Sortie</option><option value="in">Entrée</option>
            </Select>
          </Field>
          <Field label="Motif">
            <Select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
              {Object.entries(cats).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          </Field>
          <Field label="Quantité"><Input inputMode="decimal" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} /></Field>
          <Field label={f.kind === 'in' ? 'Fournisseur / donateur' : 'Remis à'}><Input value={f.party} onChange={(e) => setF({ ...f, party: e.target.value })} /></Field>
          <Field label="Note"><Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        </div>
        {error && <Alert>{error}</Alert>}
        <p className="text-xs text-slate-500">Le stock disponible n’est pas connu hors ligne : une sortie supérieure au stock sera refusée à la synchronisation. Le coût d’un achat se saisit en ligne.</p>
        <Button type="submit">Enregistrer sur l’appareil</Button>
      </form>
    </Card>
  );
}

'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, Card, Field, Input, Select, Spinner, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { fmtDay, Pill, type Level, type Section, type Year } from '@/lib/academics';
import { money, parseAmount, type Currency } from '@/lib/finance';
import { useSchool } from '@/lib/school';

interface FeeType { id: string; code: string; name: string; sort_order: number; is_active: boolean; revenue_account_id: string | null }
interface Schedule {
  id: string; fee_type_id: string; level_id: string | null; section_id: string | null; label: string; amount: string; currency: Currency;
  due_date: string | null; is_active: boolean; fee_type_name: string; level_name: string | null; section_name: string | null; charge_count: number;
}

export default function FeesPage() {
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const w = !ctx.readOnly;
  const [types, setTypes] = useState<FeeType[]>([]);
  const [years, setYears] = useState<Year[]>([]);
  const [levels, setLevels] = useState<Level[]>([]);
  const [sections, setSections] = useState<Section[]>([]);
  const [yearId, setYearId] = useState('');
  const [rows, setRows] = useState<Schedule[] | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [income, setIncome] = useState<{ id: string; code: string; name: string; system_role: string | null }[]>([]);
  useEffect(() => {
    if (can('school.accounting.read')) {
      api<{ accounts: { id: string; code: string; name: string; kind: string; is_active: boolean; system_role: string | null }[] }>('/school/accounting/accounts', { tenantId: t })
        .then((r) => setIncome(r.accounts.filter((a) => a.kind === 'income' && a.is_active && (!a.system_role || a.system_role === 'fees_income'))))
        .catch(() => undefined);
    }
  }, [t, can]);

  const loadRefs = useCallback(() => {
    api<FeeType[]>('/school/fee-types', { tenantId: t }).then(setTypes).catch(() => undefined);
  }, [t]);
  useEffect(() => {
    loadRefs();
    api<Year[]>('/school/years', { tenantId: t }).then((ys) => { setYears(ys); setYearId((v) => v || ys.find((y) => y.is_current)?.id || ys[0]?.id || ''); }).catch(() => undefined);
    api<Level[]>('/school/levels', { tenantId: t }).then(setLevels).catch(() => undefined);
    api<Section[]>('/school/sections', { tenantId: t }).then(setSections).catch(() => undefined);
  }, [t, loadRefs]);
  const loadRows = useCallback(() => {
    if (!yearId) return setRows([]);
    api<Schedule[]>(`/school/fee-schedules?yearId=${yearId}`, { tenantId: t }).then(setRows).catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, [t, yearId]);
  useEffect(loadRows, [loadRows]);

  async function run(fn: () => Promise<any>, ok: (r: any) => string) {
    setMsg(null);
    try {
      const r = await fn();
      setMsg({ kind: 'success', text: ok(r) });
      setShowForm(false);
      loadRefs();
      loadRows();
    } catch (e) { setMsg({ kind: 'error', text: (e as Error).message }); }
  }
  const post = (p: string, body: object = {}) => api(p, { method: 'POST', tenantId: t, body });
  const patch = (p: string, body: object) => api(p, { method: 'PATCH', tenantId: t, body });

  const year = years.find((y) => y.id === yearId);
  const editable = w && year?.status !== 'closed';

  function editAmount(s: Schedule) {
    const v = window.prompt(`Nouveau montant pour « ${s.label} » (${s.currency}).\n\nLes frais déjà générés (${s.charge_count}) gardent l'ancien montant ; seuls les élèves inscrits ensuite recevront le nouveau.`, s.amount.replace('.', ','));
    if (v === null) return;
    const amount = parseAmount(v);
    if (!amount) return setMsg({ kind: 'error', text: 'Montant invalide.' });
    void run(() => patch(`/school/fee-schedules/${s.id}`, { amount }), () => 'Tarif modifié.');
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Frais et tarifs</h1>
        <div className="w-64"><Select value={yearId} onChange={(e) => setYearId(e.target.value)}>{years.map((y) => <option key={y.id} value={y.id}>{y.name}{y.is_current ? ' (en cours)' : ''}</option>)}</Select></div>
      </div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}

      <Card title={`Tarifs ${year?.name ?? ''}`} actions={editable && can('school.fees.create') && (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => {
            if (!window.confirm('Créer les frais dus pour tous les élèves inscrits qui ne les ont pas encore (sans doublon) ?')) return;
            void run(() => post(`/school/years/${yearId}/apply-fees`), (r) => r.created ? `${r.created} frais créé(s) pour les élèves déjà inscrits.` : 'Tous les élèves inscrits ont déjà leurs frais.');
          }}>Appliquer aux élèves inscrits</Button>
          <Button onClick={() => setShowForm(!showForm)} disabled={!types.some((x) => x.is_active)}>Nouveau tarif</Button>
        </div>
      )}>
        <p className="mb-4 text-sm text-slate-600">
          Un tarif s'applique à tous les niveaux, ou à un niveau et/ou une section. Chaque nouvelle inscription reçoit automatiquement les frais correspondants ;
          le montant est copié au moment de l'inscription et ne change plus ensuite.
        </p>
        {showForm && <ScheduleForm types={types} levels={levels} sections={sections} onSubmit={(b) => run(() => post('/school/fee-schedules', { ...b, academicYearId: yearId }), () => 'Tarif créé.')} />}
        {!rows ? <Spinner /> : rows.length === 0 ? <p className="text-sm text-slate-600">Aucun tarif pour cette année.</p> : (
          <Table head={['Frais', 'S\'applique à', 'Montant', 'Échéance', 'Élèves', 'Statut', '']}>
            {rows.map((s) => (
              <tr key={s.id} className={s.is_active ? '' : 'text-slate-400'}>
                <Td>{s.label}<span className="block text-xs text-slate-500">{s.fee_type_name}</span></Td>
                <Td>{[s.level_name ?? 'Tous les niveaux', s.section_name].filter(Boolean).join(' · ')}</Td>
                <Td className="whitespace-nowrap text-right font-medium">{money(s.amount, s.currency)}</Td>
                <Td className="whitespace-nowrap">{fmtDay(s.due_date)}</Td>
                <Td>{s.charge_count}</Td>
                <Td>{s.is_active ? <Pill tone="green">Actif</Pill> : <Pill>Inactif</Pill>}</Td>
                <Td className="whitespace-nowrap text-right">
                  {editable && can('school.fees.update') && (
                    <div className="flex justify-end gap-3 text-sm">
                      <button className="text-brand-700 hover:underline" onClick={() => editAmount(s)}>Montant</button>
                      <button className="text-brand-700 hover:underline" onClick={() => run(() => patch(`/school/fee-schedules/${s.id}`, { isActive: !s.is_active }), () => 'Tarif mis à jour.')}>{s.is_active ? 'Désactiver' : 'Réactiver'}</button>
                    </div>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Card title="Types de frais" actions={w && can('school.fees.create') && (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => run(() => post('/school/fee-types/defaults'), (r) => r.created ? `${r.created} type(s) ajouté(s).` : 'Tous les types proposés existent déjà.')}>Charger les types proposés</Button>
          <Button variant="secondary" onClick={() => {
            const name = window.prompt('Nom du type de frais (ex. Frais de transport) :');
            if (!name) return;
            const code = window.prompt('Code court (lettres et chiffres, ex. TRANSPORT) :', name.normalize('NFD').replace(/[^A-Za-z0-9]/g, '').slice(0, 12).toUpperCase());
            if (!code) return;
            void run(() => post('/school/fee-types', { code, name }), () => 'Type de frais ajouté.');
          }}>Ajouter</Button>
        </div>
      )}>
        {types.length === 0 ? <p className="text-sm text-slate-600">Aucun type de frais. « Charger les types proposés » ajoute : inscription, minerval, bulletin, examen, uniforme.</p> : (
          <Table head={['Code', 'Nom', ...(income.length ? ['Compte de produits'] : []), 'Statut']}>
            {types.map((ft) => (
              <tr key={ft.id}>
                <Td className="font-mono text-xs">{ft.code}</Td>
                <Td>{ft.name}</Td>
                {income.length > 0 && <Td>
                  <Select value={ft.revenue_account_id ?? ''} disabled={!w || !can('school.fees.update')} className="min-w-56" aria-label={`Compte de produits ${ft.name}`}
                    onChange={(e) => run(() => patch(`/school/fee-types/${ft.id}`, { revenueAccountId: e.target.value || null }), () => 'Compte de produits mis à jour (encaissements futurs).')}>
                    <option value="">{(() => { const d = income.find((a) => a.system_role === 'fees_income'); return d ? `Par défaut — ${d.code} ${d.name}` : 'Par défaut'; })()}</option>
                    {income.filter((a) => !a.system_role).map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
                  </Select>
                </Td>}
                <Td>{w && can('school.fees.update') ? (
                  <button className="text-sm text-brand-700 hover:underline" onClick={() => run(() => patch(`/school/fee-types/${ft.id}`, { isActive: !ft.is_active }), () => 'Type mis à jour.')}>
                    {ft.is_active ? 'Actif — désactiver' : 'Inactif — réactiver'}
                  </button>
                ) : ft.is_active ? 'Actif' : 'Inactif'}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}

function ScheduleForm({ types, levels, sections, onSubmit }: {
  types: FeeType[]; levels: Level[]; sections: Section[]; onSubmit: (b: object) => void;
}) {
  const active = types.filter((x) => x.is_active);
  const [f, setF] = useState({ feeTypeId: active[0]?.id ?? '', levelId: '', sectionId: '', label: active[0]?.name ?? '', amount: '', currency: 'USD', dueDate: '' });
  const [err, setErr] = useState<string | null>(null);
  function submit(e: FormEvent) {
    e.preventDefault();
    const amount = parseAmount(f.amount);
    if (!amount) return setErr('Montant invalide.');
    onSubmit({
      feeTypeId: f.feeTypeId, label: f.label.trim(), amount, currency: f.currency,
      levelId: f.levelId || null, sectionId: f.sectionId || null, dueDate: f.dueDate || null,
    });
  }
  return (
    <form onSubmit={submit} className="mb-6 grid gap-3 rounded-lg bg-slate-50 p-4 ring-1 ring-slate-200 sm:grid-cols-2 lg:grid-cols-4">
      <Field label="Type">
        <Select value={f.feeTypeId} onChange={(e) => setF({ ...f, feeTypeId: e.target.value, label: active.find((x) => x.id === e.target.value)?.name ?? f.label })}>
          {active.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </Select>
      </Field>
      <Field label="Libellé (sur le reçu)"><Input value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} minLength={2} maxLength={120} required /></Field>
      <Field label="Niveau">
        <Select value={f.levelId} onChange={(e) => setF({ ...f, levelId: e.target.value })}>
          <option value="">Tous les niveaux</option>
          {levels.filter((l) => l.is_active).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </Select>
      </Field>
      <Field label="Section">
        <Select value={f.sectionId} onChange={(e) => setF({ ...f, sectionId: e.target.value })}>
          <option value="">Toutes / sans section</option>
          {sections.filter((s) => s.is_active).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </Select>
      </Field>
      <Field label="Montant"><Input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} placeholder="0,00" required /></Field>
      <Field label="Devise">
        <Select value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}><option value="USD">USD</option><option value="CDF">CDF</option></Select>
      </Field>
      <Field label="Échéance" hint="Facultative"><Input type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></Field>
      <div className="flex items-end"><Button type="submit" className="w-full">Créer le tarif</Button></div>
      {err && <div className="sm:col-span-2 lg:col-span-4"><Alert>{err}</Alert></div>}
    </form>
  );
}

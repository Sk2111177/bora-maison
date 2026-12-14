'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, Card, Field, Input, Select, Spinner, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { CYCLES, fmtDay, Pill, YEAR_STATUS, type Level, type Section, type Year } from '@/lib/academics';
import { useSchool } from '@/lib/school';

export default function YearsPage() {
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const w = !ctx.readOnly;
  const [years, setYears] = useState<Year[] | null>(null);
  const [levels, setLevels] = useState<Level[]>([]);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [showYear, setShowYear] = useState(false);
  const [showLevel, setShowLevel] = useState(false);
  const [sections, setSections] = useState<Section[]>([]);
  const [showSection, setShowSection] = useState(false);

  const load = useCallback(() => {
    api<Year[]>('/school/years', { tenantId: t }).then(setYears).catch((e) => setMsg({ kind: 'error', text: e.message }));
    api<Level[]>('/school/levels', { tenantId: t }).then(setLevels).catch(() => undefined);
    api<Section[]>('/school/sections', { tenantId: t }).then(setSections).catch(() => undefined);
  }, [t]);
  useEffect(load, [load]);

  async function run(fn: () => Promise<any>, ok: (r: any) => string) {
    setMsg(null);
    try {
      const r = await fn();
      setMsg({ kind: 'success', text: ok(r) });
      setShowYear(false);
      setShowLevel(false);
      setShowSection(false);
      load();
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    }
  }
  const post = (p: string, body: object = {}) => api(p, { method: 'POST', tenantId: t, body });
  function withReason(label: string, fn: (reason: string) => Promise<any>, ok: (r: any) => string) {
    const reason = window.prompt(`${label}\n\nMotif (obligatoire, conservé dans le journal d'audit) :`);
    if (reason === null) return;
    void run(() => fn(reason), ok);
  }
  function copyClasses(to: Year) {
    const sources = (years ?? []).filter((y) => y.id !== to.id && y.class_count > 0);
    if (!sources.length) return setMsg({ kind: 'error', text: 'Aucune autre année ne contient de classes à recopier.' });
    const from = sources[0];
    if (!window.confirm(`Recopier les ${from.class_count} classes de ${from.name} vers ${to.name} (sans les élèves) ?`)) return;
    void run(() => post(`/school/years/${to.id}/copy-classes`, { fromYearId: from.id }), (r) => `${r.created} classe(s) créée(s) dans ${to.name}.`);
  }

  const canUpdate = can('school.years.update') && w;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Années scolaires et niveaux</h1>
        {can('school.years.create') && w && <Button onClick={() => setShowYear(!showYear)}>Nouvelle année</Button>}
      </div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {showYear && <YearForm onSubmit={(b) => run(() => post('/school/years', b), () => 'Année scolaire créée.')} />}

      <Card title="Années scolaires">
        {!years ? <Spinner /> : years.length === 0 ? (
          <p className="text-sm text-slate-600">Aucune année scolaire. Créez la première (par exemple 2025-2026) pour pouvoir ouvrir des classes.</p>
        ) : (
          <Table head={['Année', 'Période', 'Statut', 'Classes', 'Inscrits', '']}>
            {years.map((y) => (
              <tr key={y.id}>
                <Td><span className="font-medium">{y.name}</span> {y.is_current && <Pill tone="blue">En cours</Pill>}</Td>
                <Td className="whitespace-nowrap">{fmtDay(y.starts_on)} → {fmtDay(y.ends_on)}</Td>
                <Td><Pill tone={y.status === 'open' ? 'green' : y.status === 'closed' ? 'slate' : 'amber'}>{YEAR_STATUS[y.status]}</Pill></Td>
                <Td>{y.class_count}</Td>
                <Td>{y.enrollment_count}</Td>
                <Td className="text-right">
                  {canUpdate && (
                    <div className="flex flex-wrap justify-end gap-2">
                      {!y.is_current && y.status !== 'closed' && (
                        <Button variant="secondary" onClick={() => run(() => post(`/school/years/${y.id}/set-current`), () => `${y.name} est maintenant l'année en cours.`)}>Définir en cours</Button>
                      )}
                      {y.status !== 'closed' && can('school.classes.create') && <Button variant="secondary" onClick={() => copyClasses(y)}>Recopier les classes</Button>}
                      {y.status !== 'closed' ? (
                        <Button variant="danger" onClick={() => withReason(
                          `Clôturer ${y.name} ? Les inscriptions en cours passeront à « terminée » et plus aucune modification ne sera possible sur cette année.`,
                          (reason) => post(`/school/years/${y.id}/close`, { reason }),
                          (r) => `${y.name} clôturée (${r.completedEnrollments} inscription(s) terminée(s)).`,
                        )}>Clôturer</Button>
                      ) : (
                        <Button variant="secondary" onClick={() => withReason(
                          `Réouverture exceptionnelle de ${y.name}.`,
                          (reason) => post(`/school/years/${y.id}/reopen`, { reason }),
                          () => `${y.name} rouverte.`,
                        )}>Rouvrir</Button>
                      )}
                    </div>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Card title="Niveaux d'études" actions={can('school.years.create') && w && (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => run(() => post('/school/levels/defaults'), (r) => r.created ? `${r.created} niveau(x) ajouté(s).` : 'Tous les niveaux du modèle existent déjà.')}>
            Charger les niveaux RDC
          </Button>
          <Button variant="secondary" onClick={() => setShowLevel(!showLevel)}>Ajouter un niveau</Button>
        </div>
      )}>
        {showLevel && <LevelForm onSubmit={(b) => run(() => post('/school/levels', b), () => 'Niveau ajouté.')} />}
        {levels.length === 0 ? (
          <p className="text-sm text-slate-600">Aucun niveau. « Charger les niveaux RDC » crée la maternelle (M1–M3), le primaire (P1–P6), l'éducation de base (EB7–EB8) et les humanités (H1–H4) ; vous pourrez les renommer.</p>
        ) : (
          <Table head={['Code', 'Niveau', 'Cycle', 'Ordre', 'Statut']}>
            {levels.map((l) => (
              <tr key={l.id}>
                <Td className="whitespace-nowrap font-mono text-xs">{l.code}</Td>
                <Td>{l.name}</Td>
                <Td>{CYCLES[l.cycle] ?? l.cycle}</Td>
                <Td>{l.sort_order}</Td>
                <Td>
                  {can('school.years.update') && w ? (
                    <button className="text-sm text-brand-700 hover:underline"
                      onClick={() => run(() => api(`/school/levels/${l.id}`, { method: 'PATCH', tenantId: t, body: { isActive: !l.is_active } }), () => 'Niveau mis à jour.')}>
                      {l.is_active ? 'Actif — désactiver' : 'Inactif — réactiver'}
                    </button>
                  ) : (l.is_active ? 'Actif' : 'Inactif')}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Card title="Sections" actions={can('school.years.create') && w && (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => run(() => post('/school/sections/defaults'), (r) => r.created ? `${r.created} section(s) ajoutée(s).` : 'Toutes les sections proposées existent déjà.')}>
            Charger les sections proposées
          </Button>
          <Button variant="secondary" onClick={() => setShowSection(!showSection)}>Ajouter une section</Button>
        </div>
      )}>
        <p className="mb-4 text-sm text-slate-600">
          Les sections (filières) sont facultatives : utilisez-les par exemple aux humanités (Scientifique, Pédagogique…).
          Vous pouvez en ajouter autant que nécessaire ; une section n'est jamais supprimée, seulement désactivée.
        </p>
        {showSection && <SectionForm onSubmit={(b) => run(() => post('/school/sections', b), () => 'Section ajoutée.')} />}
        {sections.length === 0 ? <p className="text-sm text-slate-500">Aucune section.</p> : (
          <Table head={['Code', 'Section', 'Classes', 'Statut']}>
            {sections.map((x) => (
              <tr key={x.id}>
                <Td className="whitespace-nowrap font-mono text-xs">{x.code}</Td>
                <Td>
                  {can('school.years.update') && w ? (
                    <button className="text-left hover:underline" title="Renommer" onClick={() => {
                      const name = window.prompt('Nouveau nom de la section :', x.name);
                      if (name && name.trim() !== x.name) void run(() => api(`/school/sections/${x.id}`, { method: 'PATCH', tenantId: t, body: { name: name.trim() } }), () => 'Section renommée.');
                    }}>{x.name}</button>
                  ) : x.name}
                </Td>
                <Td>{x.class_count}</Td>
                <Td>
                  {can('school.years.update') && w ? (
                    <button className="text-sm text-brand-700 hover:underline"
                      onClick={() => run(() => api(`/school/sections/${x.id}`, { method: 'PATCH', tenantId: t, body: { isActive: !x.is_active } }), () => 'Section mise à jour.')}>
                      {x.is_active ? 'Active — désactiver' : 'Inactive — réactiver'}
                    </button>
                  ) : (x.is_active ? 'Active' : 'Inactive')}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}

function YearForm({ onSubmit }: { onSubmit: (b: object) => void }) {
  const y = new Date().getFullYear();
  const [f, setF] = useState({ name: `${y}-${y + 1}`, startsOn: `${y}-09-01`, endsOn: `${y + 1}-07-02`, status: 'open' });
  function submit(e: FormEvent) { e.preventDefault(); onSubmit(f); }
  return (
    <Card title="Nouvelle année scolaire">
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-4">
        <Field label="Nom"><Input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Début"><Input type="date" required value={f.startsOn} onChange={(e) => setF({ ...f, startsOn: e.target.value })} /></Field>
        <Field label="Fin"><Input type="date" required value={f.endsOn} onChange={(e) => setF({ ...f, endsOn: e.target.value })} /></Field>
        <Field label="Statut">
          <Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
            <option value="open">Ouverte (inscriptions possibles)</option>
            <option value="planned">Planifiée</option>
          </Select>
        </Field>
        <div className="sm:col-span-4"><Button>Créer</Button></div>
      </form>
    </Card>
  );
}

function LevelForm({ onSubmit }: { onSubmit: (b: object) => void }) {
  const [f, setF] = useState({ code: '', name: '', cycle: 'primaire', sortOrder: '0' });
  function submit(e: FormEvent) { e.preventDefault(); onSubmit({ ...f, sortOrder: Number(f.sortOrder) || 0 }); }
  return (
    <form onSubmit={submit} className="mb-5 grid gap-4 rounded-lg bg-slate-50 p-4 sm:grid-cols-5">
      <Field label="Code"><Input required maxLength={20} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} /></Field>
      <Field label="Nom"><Input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="Cycle">
        <Select value={f.cycle} onChange={(e) => setF({ ...f, cycle: e.target.value })}>
          {Object.entries(CYCLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
      </Field>
      <Field label="Ordre"><Input type="number" min={0} value={f.sortOrder} onChange={(e) => setF({ ...f, sortOrder: e.target.value })} /></Field>
      <div className="flex items-end"><Button>Ajouter</Button></div>
    </form>
  );
}

function SectionForm({ onSubmit }: { onSubmit: (b: object) => void }) {
  const [f, setF] = useState({ code: '', name: '' });
  function submit(e: FormEvent) { e.preventDefault(); onSubmit(f); }
  return (
    <form onSubmit={submit} className="mb-5 grid gap-4 rounded-lg bg-slate-50 p-4 sm:grid-cols-4">
      <Field label="Code" hint="Court, utilisé dans le nom des classes (ex. SC)"><Input required maxLength={20} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} /></Field>
      <div className="sm:col-span-2"><Field label="Nom"><Input required placeholder="ex. Scientifique" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field></div>
      <div className="flex items-end"><Button>Ajouter</Button></div>
    </form>
  );
}

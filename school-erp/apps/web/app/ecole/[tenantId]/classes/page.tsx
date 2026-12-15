'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, Card, Field, Input, Select, Spinner, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { DIVISIONS, YEAR_STATUS, type ClassRow, type Level, type Section, type Year } from '@/lib/academics';
import { useSchool } from '@/lib/school';

export default function ClassesPage() {
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const [years, setYears] = useState<Year[] | null>(null);
  const [yearId, setYearId] = useState('');
  const [levels, setLevels] = useState<Level[]>([]);
  const [sections, setSections] = useState<Section[]>([]);
  const [classes, setClasses] = useState<ClassRow[] | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [show, setShow] = useState(false);

  useEffect(() => {
    api<Year[]>('/school/years', { tenantId: t }).then((ys) => {
      setYears(ys);
      setYearId((ys.find((y) => y.is_current) ?? ys[0])?.id ?? '');
    }).catch((e) => setMsg({ kind: 'error', text: e.message }));
    api<Level[]>('/school/levels', { tenantId: t }).then((ls) => setLevels(ls.filter((l) => l.is_active))).catch(() => undefined);
    api<Section[]>('/school/sections', { tenantId: t }).then((ss) => setSections(ss.filter((x) => x.is_active))).catch(() => undefined);
  }, [t]);

  const load = useCallback(() => {
    if (!yearId) { setClasses([]); return; }
    setClasses(null);
    api<ClassRow[]>(`/school/classes?yearId=${yearId}`, { tenantId: t }).then(setClasses).catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, [t, yearId]);
  useEffect(load, [load]);

  const year = years?.find((y) => y.id === yearId);
  const writable = !ctx.readOnly && year?.status !== 'closed';

  async function run(fn: () => Promise<any>, ok: (r: any) => string) {
    setMsg(null);
    try {
      const r = await fn();
      setMsg({ kind: 'success', text: ok(r) });
      setShow(false);
      load();
    } catch (e) { setMsg({ kind: 'error', text: (e as Error).message }); }
  }
  const createClasses = (b: { single: boolean; body: object }) => run(
    () => api(b.single ? '/school/classes' : '/school/classes/bulk', { method: 'POST', tenantId: t, body: { ...b.body, academicYearId: yearId } }),
    (r) => b.single ? `Classe ${r.name} créée.`
      : `${r.created.length} classe(s) créée(s) : ${r.created.map((c: any) => c.name).join(', ') || '—'}.${r.skipped.length ? ` Déjà existantes : ${r.skipped.map((x: any) => x.division).join(', ')}.` : ''}`,
  );
  const addParallel = (c: ClassRow) => run(
    () => api(`/school/classes/${c.id}/parallel`, { method: 'POST', tenantId: t }),
    (r) => `Classe parallèle ${r.name} créée (même niveau${c.section_name ? ', même section' : ''}, même capacité).`,
  );

  const total = (classes ?? []).reduce((a, c) => a + c.active_count, 0);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Classes</h1>
        <div className="flex flex-wrap items-center gap-2">
          {years && years.length > 0 && (
            <div className="w-64">
              <Select aria-label="Année scolaire" value={yearId} onChange={(e) => setYearId(e.target.value)}>
                {years.map((y) => <option key={y.id} value={y.id}>{y.name}{y.is_current ? ' (en cours)' : ''} — {YEAR_STATUS[y.status]}</option>)}
              </Select>
            </div>
          )}
          {can('school.classes.create') && writable && yearId && <Button onClick={() => setShow(!show)}>Nouvelles classes</Button>}
        </div>
      </div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {year?.status === 'closed' && <Alert kind="info">L'année {year.name} est clôturée : consultation uniquement.</Alert>}
      {years && years.length === 0 && <Alert kind="info">Créez d'abord une année scolaire et des niveaux dans « Années et niveaux ».</Alert>}
      {show && <ClassForm levels={levels} sections={sections} existing={classes ?? []} onSubmit={createClasses} />}
      <Card title={classes ? `${classes.length} classe(s) · ${total} élève(s) inscrit(s)` : undefined}>
        {!classes ? <Spinner /> : classes.length === 0 ? <p className="text-sm text-slate-600">Aucune classe pour cette année.</p> : (
          <Table head={['Classe', 'Niveau', 'Section', 'Salle', 'Effectif', 'Filles / Garçons', '']}>
            {classes.map((c) => {
              const full = c.capacity != null && c.active_count >= c.capacity;
              return (
                <tr key={c.id} className={c.is_active ? '' : 'opacity-60'}>
                  <Td>
                    <Link href={`/ecole/${t}/classes/${c.id}`} className="font-medium text-brand-700 hover:underline">{c.name}</Link>
                    {c.option_label && <div className="text-xs text-slate-500">{c.option_label}</div>}
                    {!c.is_active && <div className="text-xs text-slate-500">désactivée</div>}
                  </Td>
                  <Td>{c.level_name}</Td>
                  <Td>{c.section_name ?? '—'}</Td>
                  <Td>{c.room ?? '—'}</Td>
                  <Td className="whitespace-nowrap">
                    <span className={full ? 'font-semibold text-amber-700' : ''}>{c.active_count}{c.capacity != null ? ` / ${c.capacity}` : ''}</span>
                    {full && <span className="ml-1 text-xs text-amber-700">complète</span>}
                  </Td>
                  <Td>{c.girls} / {c.boys}</Td>
                  <Td className="text-right">
                    {can('school.classes.create') && writable && c.is_active && (
                      <Button variant="secondary" title="Créer la classe suivante (B, C…) du même niveau et de la même section" onClick={() => addParallel(c)}>+ Classe parallèle</Button>
                    )}
                  </Td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>
    </>
  );
}

function ClassForm({ levels, sections, existing, onSubmit }: {
  levels: Level[]; sections: Section[]; existing: ClassRow[];
  onSubmit: (b: { single: boolean; body: object }) => void;
}) {
  const [f, setF] = useState({ levelId: levels[0]?.id ?? '', sectionId: '', optionLabel: '', capacity: '', customName: '' });
  const [letters, setLetters] = useState<string[]>(['A']);
  const [more, setMore] = useState(false);
  // Lettres déjà utilisées pour ce niveau et cette section dans l'année affichée.
  const used = new Set(existing.filter((c) => c.level_id === f.levelId && (c.section_id ?? '') === f.sectionId && c.division).map((c) => c.division!));
  const level = levels.find((l) => l.id === f.levelId);
  const section = sections.find((x) => x.id === f.sectionId);
  const preview = (d: string) => [level?.code, section?.code, d].filter(Boolean).join(' ');
  const shown = more ? [...DIVISIONS, ...'MNOPQRSTUVWXYZ'.split('')] : DIVISIONS;
  const chosen = letters.filter((d) => !used.has(d));

  function submit(e: FormEvent) {
    e.preventDefault();
    const common = { levelId: f.levelId, sectionId: f.sectionId || null, optionLabel: f.optionLabel || null, capacity: f.capacity ? Number(f.capacity) : null };
    if (f.customName.trim()) onSubmit({ single: true, body: { ...common, name: f.customName.trim(), division: chosen.length === 1 ? chosen[0] : null } });
    else onSubmit({ single: false, body: { ...common, divisions: chosen } });
  }
  if (!levels.length) return <Alert kind="info">Ajoutez d'abord des niveaux d'études (page « Années et niveaux »).</Alert>;
  return (
    <Card title="Nouvelles classes">
      <form onSubmit={submit} className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-4">
          <Field label="Niveau">
            <Select required value={f.levelId} onChange={(e) => setF({ ...f, levelId: e.target.value })}>
              {levels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </Select>
          </Field>
          <Field label="Section (facultatif)" hint={sections.length ? undefined : 'Ajoutez des sections dans « Années et niveaux ».'}>
            <Select value={f.sectionId} onChange={(e) => setF({ ...f, sectionId: e.target.value })}>
              <option value="">— Aucune —</option>
              {sections.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </Select>
          </Field>
          <Field label="Capacité par classe"><Input type="number" min={1} max={500} value={f.capacity} onChange={(e) => setF({ ...f, capacity: e.target.value })} /></Field>
          <Field label="Option (facultatif)"><Input placeholder="ex. Biologie-Chimie" value={f.optionLabel} onChange={(e) => setF({ ...f, optionLabel: e.target.value })} /></Field>
        </div>
        <div>
          <div className="mb-2 text-sm font-medium text-slate-700">Classes parallèles à créer</div>
          <div className="flex flex-wrap gap-2">
            {shown.map((d) => {
              const taken = used.has(d);
              const on = letters.includes(d) && !taken;
              return (
                <button type="button" key={d} disabled={taken} aria-pressed={on}
                  title={taken ? `${preview(d)} existe déjà` : preview(d)}
                  onClick={() => setLetters(on ? letters.filter((x) => x !== d) : [...letters, d].sort())}
                  className={`h-10 w-10 rounded-lg text-sm font-semibold ring-1 transition ${taken ? 'cursor-not-allowed bg-slate-100 text-slate-400 line-through ring-slate-200' : on ? 'bg-brand-600 text-white ring-brand-600' : 'bg-white text-slate-700 ring-slate-300 hover:bg-slate-50'}`}>
                  {d}
                </button>
              );
            })}
            {!more && <button type="button" className="px-2 text-sm text-brand-700 hover:underline" onClick={() => setMore(true)}>M → Z…</button>}
          </div>
          <p className="mt-2 text-sm text-slate-600">
            {chosen.length ? <>Seront créées : <strong>{chosen.map(preview).join(', ')}</strong></> : 'Choisissez au moins une lettre.'}
          </p>
        </div>
        <details>
          <summary className="cursor-pointer text-sm text-brand-700">Donner un autre nom (une seule classe)</summary>
          <div className="mt-3 max-w-sm"><Field label="Nom personnalisé" hint="ex. 1re Scientifique A. Laissez vide pour le nom automatique."><Input value={f.customName} onChange={(e) => setF({ ...f, customName: e.target.value })} /></Field></div>
        </details>
        <Button disabled={!chosen.length && !f.customName.trim()}>
          {f.customName.trim() ? 'Créer la classe' : `Créer ${chosen.length} classe(s)`}
        </Button>
      </form>
    </Card>
  );
}

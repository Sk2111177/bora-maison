'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, Card, Field, Input, Select, Spinner, Table, Td } from '@/components/ui';
import { api, download } from '@/lib/api';
import { ENROLLMENT_STATUS, enrollmentTone, fmtDay, fullName, Pill, type ClassRow, type Section, type StudentRow, type Year } from '@/lib/academics';
import { useSchool } from '@/lib/school';

interface RosterRow { enrollment_id: string; enrollment_status: string; enrolled_on: string; left_on: string | null; kind: string; id: string; matricule: string; last_name: string; post_name: string | null; first_name: string | null; gender: string }
interface ClassDetail { id: string; name: string; division: string | null; section_id: string | null; section_name: string | null; option_label: string | null; capacity: number | null; room: string | null; is_active: boolean; academic_year_id: string; level_name: string; year_name: string; year_status: string; roster: RosterRow[] }
interface Candidate { id: string; matricule: string; last_name: string; post_name: string | null; first_name: string | null; gender: string }

export default function ClassPage() {
  const { classId } = useParams<{ classId: string }>();
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const [cls, setCls] = useState<ClassDetail | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [panel, setPanel] = useState<'edit' | 'enroll' | 'promote' | null>(null);
  const [sameYear, setSameYear] = useState<ClassRow[]>([]);

  const load = useCallback(() => {
    api<ClassDetail>(`/school/classes/${classId}`, { tenantId: t }).then((c) => {
      setCls(c);
      api<ClassRow[]>(`/school/classes?yearId=${c.academic_year_id}`, { tenantId: t }).then(setSameYear).catch(() => undefined);
    }).catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, [t, classId]);
  useEffect(load, [load]);

  async function run(fn: () => Promise<any>, ok: (r: any) => string) {
    setMsg(null);
    try {
      const r = await fn();
      setMsg({ kind: 'success', text: ok(r) });
      setPanel(null);
      load();
    } catch (e) { setMsg({ kind: 'error', text: (e as Error).message }); }
  }

  if (!cls) return msg ? <Alert>{msg.text}</Alert> : <Spinner />;
  const writable = !ctx.readOnly && cls.year_status !== 'closed';
  const active = cls.roster.filter((r) => r.enrollment_status === 'active');
  const girls = active.filter((r) => r.gender === 'F').length;
  const others = sameYear.filter((c) => c.id !== cls.id && c.is_active);

  function transfer(r: RosterRow) {
    if (!others.length) return setMsg({ kind: 'error', text: 'Aucune autre classe active dans cette année.' });
    const choice = window.prompt(`Changer ${fullName(r)} de classe.\nNuméro de la classe de destination :\n${others.map((c, i) => `${i + 1}. ${c.name} (${c.active_count}${c.capacity ? `/${c.capacity}` : ''})`).join('\n')}`);
    if (!choice) return;
    const target = others[Number(choice) - 1];
    if (!target) return setMsg({ kind: 'error', text: 'Choix invalide.' });
    const reason = window.prompt('Motif du changement de classe (obligatoire) :');
    if (!reason) return;
    void run(() => api(`/school/enrollments/${r.enrollment_id}/transfer`, { method: 'POST', tenantId: t, body: { classId: target.id, reason } }), () => `${fullName(r)} est passé(e) en ${target.name}.`);
  }
  function withdraw(r: RosterRow) {
    const reason = window.prompt(`Départ de ${fullName(r)} en cours d'année.\nMotif (obligatoire) :`);
    if (!reason) return;
    void run(() => api(`/school/enrollments/${r.enrollment_id}/withdraw`, { method: 'POST', tenantId: t, body: { reason, studentStatus: 'withdrawn' } }), () => 'Départ enregistré.');
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href={`/ecole/${t}/classes`} className="text-sm text-brand-700 hover:underline">← Classes</Link>
          <h1 className="text-2xl font-semibold">{cls.name} <span className="text-base font-normal text-slate-500">· {cls.level_name}{cls.section_name ? ` · ${cls.section_name}` : ''} · {cls.year_name}</span></h1>
        </div>
        <div className="flex flex-wrap gap-2">
          {can('school.students.export') && (
            <Button variant="secondary" onClick={() => download(`/school/classes/${cls.id}/roster.csv`, t).catch((e) => setMsg({ kind: 'error', text: e.message }))}>Liste (CSV)</Button>
          )}
          {writable && can('school.classes.update') && <Button variant="secondary" onClick={() => setPanel(panel === 'edit' ? null : 'edit')}>Modifier</Button>}
          {writable && can('school.classes.create') && cls.is_active && (
            <Button variant="secondary" onClick={() => run(() => api(`/school/classes/${cls.id}/parallel`, { method: 'POST', tenantId: t }), (r) => `Classe parallèle ${r.name} créée.`)}>+ Classe parallèle</Button>
          )}
          {writable && can('school.enrollments.create') && cls.is_active && (
            <>
              <Button variant="secondary" onClick={() => setPanel(panel === 'promote' ? null : 'promote')}>Réinscrire depuis une classe</Button>
              <Button onClick={() => setPanel(panel === 'enroll' ? null : 'enroll')}>Inscrire des élèves</Button>
            </>
          )}
        </div>
      </div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {cls.year_status === 'closed' && <Alert kind="info">Année clôturée : la liste est conservée en consultation.</Alert>}

      <div className="grid gap-4 sm:grid-cols-4">
        <Card><div className="text-sm text-slate-500">Effectif</div><div className="mt-1 text-2xl font-semibold">{active.length}{cls.capacity ? <span className="text-base text-slate-500"> / {cls.capacity}</span> : null}</div></Card>
        <Card><div className="text-sm text-slate-500">Filles / Garçons</div><div className="mt-1 text-2xl font-semibold">{girls} / {active.length - girls}</div></Card>
        <Card><div className="text-sm text-slate-500">Salle</div><div className="mt-1 text-lg font-medium">{cls.room ?? '—'}</div></Card>
        <Card><div className="text-sm text-slate-500">Option</div><div className="mt-1 text-lg font-medium">{cls.option_label ?? '—'}</div></Card>
      </div>

      {panel === 'edit' && <EditClass tenantId={t} cls={cls} onSubmit={(b) => run(() => api(`/school/classes/${cls.id}`, { method: 'PATCH', tenantId: t, body: b }), () => 'Classe mise à jour.')} />}
      {panel === 'enroll' && <EnrollPanel tenantId={t} cls={cls} onDone={(text) => { setMsg({ kind: 'success', text }); setPanel(null); load(); }} onError={(text) => setMsg({ kind: 'error', text })} />}
      {panel === 'promote' && <PromotePanel tenantId={t} cls={cls} onDone={(text) => { setMsg({ kind: 'success', text }); setPanel(null); load(); }} onError={(text) => setMsg({ kind: 'error', text })} />}

      <Card title="Liste des élèves">
        {cls.roster.length === 0 ? <p className="text-sm text-slate-600">Aucun élève inscrit.</p> : (
          <Table head={['Matricule', 'Nom', 'Sexe', 'Inscrit le', 'Statut', '']}>
            {cls.roster.map((r) => (
              <tr key={r.enrollment_id}>
                <Td className="whitespace-nowrap font-mono text-xs">{r.matricule}</Td>
                <Td><Link href={`/ecole/${t}/eleves/${r.id}`} className="font-medium text-brand-700 hover:underline">{fullName(r)}</Link></Td>
                <Td>{r.gender}</Td>
                <Td>{fmtDay(r.enrolled_on)}</Td>
                <Td><Pill tone={enrollmentTone(r.enrollment_status)}>{ENROLLMENT_STATUS[r.enrollment_status]}</Pill>{r.left_on && <div className="text-xs text-slate-500">le {fmtDay(r.left_on)}</div>}</Td>
                <Td className="text-right">
                  {writable && r.enrollment_status === 'active' && (
                    <div className="flex justify-end gap-2">
                      {can('school.enrollments.update') && <Button variant="secondary" onClick={() => transfer(r)}>Changer de classe</Button>}
                      {can('school.enrollments.cancel') && <Button variant="secondary" onClick={() => withdraw(r)}>Départ</Button>}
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

function EditClass({ tenantId, cls, onSubmit }: { tenantId: string; cls: ClassDetail; onSubmit: (b: object) => void }) {
  const [f, setF] = useState({
    name: cls.name, optionLabel: cls.option_label ?? '', capacity: cls.capacity?.toString() ?? '', room: cls.room ?? '', isActive: cls.is_active,
    sectionId: cls.section_id ?? '', division: cls.division ?? '',
  });
  const [sections, setSections] = useState<Section[]>([]);
  useEffect(() => { api<Section[]>('/school/sections', { tenantId }).then(setSections).catch(() => undefined); }, [tenantId]);
  function submit(e: FormEvent) {
    e.preventDefault();
    onSubmit({
      name: f.name, optionLabel: f.optionLabel || null, capacity: f.capacity ? Number(f.capacity) : null, room: f.room || null, isActive: f.isActive,
      sectionId: f.sectionId || null, division: f.division.trim().toUpperCase() || null,
    });
  }
  return (
    <Card title="Modifier la classe">
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-4">
        <Field label="Nom"><Input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Section">
          <Select value={f.sectionId} onChange={(e) => setF({ ...f, sectionId: e.target.value })}>
            <option value="">— Aucune —</option>
            {sections.filter((x) => x.is_active || x.id === cls.section_id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </Select>
        </Field>
        <Field label="Lettre (A, B, C…)"><Input maxLength={2} value={f.division} onChange={(e) => setF({ ...f, division: e.target.value.toUpperCase() })} /></Field>
        <Field label="Option"><Input value={f.optionLabel} onChange={(e) => setF({ ...f, optionLabel: e.target.value })} /></Field>
        <Field label="Capacité" hint="Ne peut pas descendre sous l'effectif actuel."><Input type="number" min={1} value={f.capacity} onChange={(e) => setF({ ...f, capacity: e.target.value })} /></Field>
        <Field label="Salle"><Input value={f.room} onChange={(e) => setF({ ...f, room: e.target.value })} /></Field>
        <label className="flex items-center gap-2 pt-6 text-sm"><input type="checkbox" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} /> Classe active</label>
        <div className="sm:col-span-4"><Button>Enregistrer</Button></div>
      </form>
    </Card>
  );
}

/** Inscription d'élèves déjà enregistrés et non encore inscrits cette année. */
function EnrollPanel({ tenantId, cls, onDone, onError }: { tenantId: string; cls: ClassDetail; onDone: (m: string) => void; onError: (m: string) => void }) {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<StudentRow[] | null>(null);
  const [sel, setSel] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const search = useCallback(() => {
    const p = new URLSearchParams({ notEnrolledInYear: cls.academic_year_id, status: 'active', pageSize: '100' });
    if (q.trim()) p.set('q', q.trim());
    api<{ rows: StudentRow[] }>(`/school/students?${p}`, { tenantId }).then((r) => setRows(r.rows)).catch((e) => onError(e.message));
  }, [q, cls.academic_year_id, tenantId, onError]);
  useEffect(() => { search(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function submit() {
    setBusy(true);
    try {
      const r = await api<{ enrolled: unknown[]; skipped: { message: string }[] }>('/school/enrollments/bulk', { method: 'POST', tenantId, body: { classId: cls.id, studentIds: sel } });
      onDone(`${r.enrolled.length} élève(s) inscrit(s).${r.skipped.length ? ` Non inscrits : ${r.skipped.map((s) => s.message).join(' ; ')}` : ''}`);
    } catch (e) { onError((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Card title={`Inscrire en ${cls.name}`}>
      <p className="mb-3 text-sm text-slate-600">Élèves actifs non encore inscrits en {cls.year_name}. Pour un nouvel élève, utilisez « Élèves → Nouvel élève ».</p>
      <form onSubmit={(e) => { e.preventDefault(); search(); }} className="mb-3 flex gap-2">
        <Input placeholder="Nom ou matricule" value={q} onChange={(e) => setQ(e.target.value)} />
        <Button variant="secondary">Rechercher</Button>
      </form>
      {!rows ? <Spinner /> : rows.length === 0 ? <p className="text-sm text-slate-600">Aucun élève disponible.</p> : (
        <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-lg ring-1 ring-slate-200">
          {rows.map((s) => (
            <li key={s.id}><label className="flex items-center gap-3 px-3 py-2 text-sm">
              <input type="checkbox" checked={sel.includes(s.id)} onChange={(e) => setSel(e.target.checked ? [...sel, s.id] : sel.filter((x) => x !== s.id))} />
              <span className="font-mono text-xs text-slate-500">{s.matricule}</span> {fullName(s)} <span className="text-slate-400">({s.gender})</span>
            </label></li>
          ))}
        </ul>
      )}
      <div className="mt-3"><Button disabled={!sel.length || busy} onClick={submit}>Inscrire {sel.length || ''} élève(s)</Button></div>
    </Card>
  );
}

/** Réinscription : reprend les élèves d'une classe d'une autre année. */
function PromotePanel({ tenantId, cls, onDone, onError }: { tenantId: string; cls: ClassDetail; onDone: (m: string) => void; onError: (m: string) => void }) {
  const [years, setYears] = useState<Year[]>([]);
  const [yearId, setYearId] = useState('');
  const [classes, setClasses] = useState<ClassRow[]>([]);
  const [fromId, setFromId] = useState('');
  const [cands, setCands] = useState<Candidate[] | null>(null);
  const [sel, setSel] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<Year[]>('/school/years', { tenantId }).then((ys) => {
      const others = ys.filter((y) => y.id !== cls.academic_year_id);
      setYears(others);
      setYearId(others[0]?.id ?? '');
    }).catch((e) => onError(e.message));
  }, [tenantId, cls.academic_year_id, onError]);
  useEffect(() => {
    if (!yearId) return;
    api<ClassRow[]>(`/school/classes?yearId=${yearId}`, { tenantId }).then((cs) => { setClasses(cs); setFromId(cs[0]?.id ?? ''); }).catch(() => undefined);
  }, [yearId, tenantId]);
  useEffect(() => {
    if (!fromId) { setCands(null); return; }
    api<Candidate[]>(`/school/enrollments/candidates?fromClassId=${fromId}&toYearId=${cls.academic_year_id}`, { tenantId })
      .then((c) => { setCands(c); setSel(c.map((x) => x.id)); }).catch((e) => onError(e.message));
  }, [fromId, cls.academic_year_id, tenantId, onError]);

  async function submit() {
    setBusy(true);
    try {
      const r = await api<{ enrolled: unknown[]; skipped: { message: string }[] }>('/school/enrollments/bulk', { method: 'POST', tenantId, body: { classId: cls.id, studentIds: sel, kind: 'reenrollment' } });
      onDone(`${r.enrolled.length} élève(s) réinscrit(s).${r.skipped.length ? ` Non réinscrits : ${r.skipped.map((s) => s.message).join(' ; ')}` : ''}`);
    } catch (e) { onError((e as Error).message); } finally { setBusy(false); }
  }
  if (!years.length) return <Alert kind="info">Aucune autre année scolaire.</Alert>;
  return (
    <Card title={`Réinscrire en ${cls.name}`}>
      <div className="mb-3 grid gap-4 sm:grid-cols-2">
        <Field label="Année d'origine"><Select value={yearId} onChange={(e) => setYearId(e.target.value)}>{years.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}</Select></Field>
        <Field label="Classe d'origine"><Select value={fromId} onChange={(e) => setFromId(e.target.value)}>{classes.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.level_name})</option>)}</Select></Field>
      </div>
      {!cands ? null : cands.length === 0 ? <p className="text-sm text-slate-600">Aucun élève à réinscrire (déjà inscrits cette année ou fiches inactives).</p> : (
        <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-lg ring-1 ring-slate-200">
          {cands.map((s) => (
            <li key={s.id}><label className="flex items-center gap-3 px-3 py-2 text-sm">
              <input type="checkbox" checked={sel.includes(s.id)} onChange={(e) => setSel(e.target.checked ? [...sel, s.id] : sel.filter((x) => x !== s.id))} />
              <span className="font-mono text-xs text-slate-500">{s.matricule}</span> {fullName(s)}
            </label></li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-xs text-slate-500">Décochez les élèves qui redoublent ou quittent l'école. La capacité de la classe est contrôlée élève par élève.</p>
      <div className="mt-3"><Button disabled={!sel.length || busy} onClick={submit}>Réinscrire {sel.length || ''} élève(s)</Button></div>
    </Card>
  );
}

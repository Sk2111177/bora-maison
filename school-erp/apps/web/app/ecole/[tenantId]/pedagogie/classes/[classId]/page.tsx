'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Field, Input, Select, Spinner, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { Pill, type ClassRow } from '@/lib/academics';
import { fmtScore, PERIOD_STATUS, periodTone, SHEET_STATUS, sheetTone, type ClassCourse, type Period, type Subject, type TeacherOption } from '@/lib/pedagogy';
import { useSchool } from '@/lib/school';

interface CoursesData {
  class: { id: string; name: string; academic_year_id: string; grading_scheme_id: string | null; scheme_name: string | null; year_name: string; year_status: string;
    level_name: string; homeroom_name: string | null };
  courses: ClassCourse[];
}
interface Overview {
  class: { id: string; name: string; students: number; scheme_name: string | null; homeroom_membership_id: string | null };
  periods: Period[];
  courses: { id: string; subject_name: string; teacher_name: string | null }[];
  sheets: { id: string; class_course_id: string; period_id: string; status: string; filled: number }[];
}
interface SchemeOpt { id: string; name: string }

export default function ClassPedagogyPage() {
  const { classId } = useParams<{ classId: string }>();
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const manage = can('school.pedagogy.manage') && !ctx.readOnly;
  const [d, setD] = useState<CoursesData | null>(null);
  const [ov, setOv] = useState<Overview | null>(null);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [teachers, setTeachers] = useState<TeacherOption[]>([]);
  const [schemes, setSchemes] = useState<SchemeOpt[]>([]);
  const [others, setOthers] = useState<ClassRow[]>([]);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    const fail = (e: Error) => setMsg({ kind: 'error', text: e.message });
    api<CoursesData>(`/school/classes/${classId}/courses`, { tenantId: t }).then((x) => {
      setD(x);
      if (manage) {
        api<{ schemes: SchemeOpt[] }>(`/school/grading-schemes?yearId=${x.class.academic_year_id}`, { tenantId: t }).then((s) => setSchemes(s.schemes)).catch(fail);
        api<ClassRow[]>(`/school/classes?yearId=${x.class.academic_year_id}`, { tenantId: t }).then((c) => setOthers(c.filter((o) => o.id !== classId))).catch(fail);
      }
    }).catch(fail);
    if (can('school.grades.read')) api<Overview>(`/school/classes/${classId}/grades-overview`, { tenantId: t }).then(setOv).catch(fail);
    if (manage) {
      api<Subject[]>('/school/subjects', { tenantId: t }).then((s) => setSubjects(s.filter((x) => x.is_active))).catch(fail);
      api<TeacherOption[]>('/school/pedagogy/teacher-options', { tenantId: t }).then(setTeachers).catch(fail);
    }
  }, [t, classId, manage, can]);
  useEffect(load, [load]);

  async function run(fn: () => Promise<unknown>, ok: (r: any) => string) {
    setMsg(null);
    setBusy(true);
    try {
      const r = await fn();
      setMsg({ kind: 'success', text: ok(r) });
      load();
      return true;
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
      return false;
    } finally {
      setBusy(false);
    }
  }
  const call = (p: string, method: 'POST' | 'PATCH' | 'DELETE', body?: object) => api(p, { method, tenantId: t, body });

  if (!d) return msg ? <Alert>{msg.text}</Alert> : <Spinner />;
  const c = d.class;
  const open = c.year_status !== 'closed';
  const used = new Set(d.courses.map((x) => x.subject_id));

  return (
    <>
      <div>
        <Link href={`/ecole/${t}/pedagogie`} className="text-sm text-brand-700 hover:underline">← Pédagogie</Link>
        <h1 className="text-2xl font-semibold">{c.name} <span className="text-base font-normal text-slate-500">· {c.level_name} · {c.year_name}</span></h1>
        <p className="text-sm text-slate-600">Barème : {c.scheme_name ?? 'non défini'} · Titulaire : {c.homeroom_name ?? 'non désigné (fiche de la classe)'}</p>
      </div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}

      {manage && open && (
        <Card title="Barème de la classe">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Trimestres ou semestres">
              <Select value={c.grading_scheme_id ?? ''} disabled={busy}
                onChange={(e) => run(() => call(`/school/classes/${c.id}/grading-scheme`, 'POST', { schemeId: e.target.value || null }), () => 'Barème enregistré.')}>
                <option value="">— Aucun —</option>
                {schemes.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </Field>
            <p className="text-xs text-slate-500">Le barème ne peut plus changer dès qu'une cote est saisie.</p>
          </div>
        </Card>
      )}

      <Card title={`Programme (${d.courses.length} cours)`}>
        {d.courses.length === 0 ? <p className="text-sm text-slate-500">Aucun cours au programme.</p> : (
          <Table head={['Cours', 'Max. période', 'Max. examen', 'Enseignant', '']}>
            {d.courses.map((x) => (
              <CourseRow key={x.id} course={x} teachers={teachers} manage={manage && open} busy={busy}
                onSave={(b) => run(() => call(`/school/class-courses/${x.id}`, 'PATCH', b), () => `${x.subject_name} mis à jour.`)}
                onDelete={() => run(() => call(`/school/class-courses/${x.id}`, 'DELETE'), () => `${x.subject_name} retiré du programme.`)} />
            ))}
          </Table>
        )}
        {manage && open && (
          <div className="mt-5 grid gap-4 border-t border-slate-200 pt-4 lg:grid-cols-2">
            <AddCourse subjects={subjects.filter((s) => !used.has(s.id))} teachers={teachers} busy={busy}
              onSubmit={(b) => run(() => call('/school/class-courses', 'POST', { classId: c.id, ...b }), () => 'Cours ajouté.')} />
            <CopyCourses classes={others} busy={busy}
              onSubmit={(fromClassId) => run(() => call(`/school/classes/${c.id}/copy-courses`, 'POST', { fromClassId }), (r) => `${r.created} cours recopié(s), ${r.skipped} déjà présent(s).`)} />
          </div>
        )}
      </Card>

      {ov && ov.periods.length > 0 && (
        <Card title={`Fiches de cotes (${ov.class.students} élèves)`}>
          <div className="-mx-5 overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-3 py-2 text-left font-medium text-slate-600">Cours</th>
                  {ov.periods.map((p) => (
                    <th key={p.id} className="px-2 py-2 text-center font-medium text-slate-600">
                      {p.code}<div><Pill tone={periodTone(p.status)}>{PERIOD_STATUS[p.status].split(' ')[0]}</Pill></div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ov.courses.map((x) => (
                  <tr key={x.id}>
                    <td className="px-3 py-2"><div className="font-medium">{x.subject_name}</div><div className="text-xs text-slate-500">{x.teacher_name ?? 'Sans enseignant'}</div></td>
                    {ov.periods.map((p) => {
                      const s = ov.sheets.find((y) => y.class_course_id === x.id && y.period_id === p.id);
                      return (
                        <td key={p.id} className="px-2 py-2 text-center">
                          <Link href={`/ecole/${t}/notes/${x.id}/${p.id}`} className="inline-block hover:opacity-80" title="Ouvrir la fiche">
                            {s ? <Pill tone={sheetTone(s.status)}>{SHEET_STATUS[s.status]} · {s.filled}/{ov.class.students}</Pill> : <span className="text-slate-400">—</span>}
                          </Link>
                        </td>
                      );
                    })}
                  </tr>
                ))}
                <tr className="bg-slate-50">
                  <td className="px-3 py-2 text-slate-600">Conduite et absences</td>
                  {ov.periods.map((p) => (
                    <td key={p.id} className="px-2 py-2 text-center">
                      <Link className="text-brand-700 hover:underline" href={`/ecole/${t}/pedagogie/classes/${c.id}/conduite/${p.id}`}>Saisir</Link>
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  );
}

function CourseRow({ course: x, teachers, manage, busy, onSave, onDelete }: {
  course: ClassCourse; teachers: TeacherOption[]; manage: boolean; busy: boolean; onSave: (b: object) => Promise<boolean>; onDelete: () => void;
}) {
  const [maxP, setMaxP] = useState(x.max_period);
  const [maxE, setMaxE] = useState(x.max_exam);
  const frozen = x.sheet_count > 0;
  const dirty = Number(maxP) !== Number(x.max_period) || Number(maxE) !== Number(x.max_exam);
  return (
    <tr>
      <Td><div className="font-medium">{x.subject_name}</div><div className="text-xs text-slate-500">{x.domain ?? x.subject_code}</div></Td>
      <Td>{manage && !frozen ? <Input className="w-24" type="number" min="0.5" step="0.5" value={maxP} onChange={(e) => setMaxP(e.target.value)} /> : fmtScore(x.max_period)}</Td>
      <Td>{manage && !frozen ? <Input className="w-24" type="number" min="0.5" step="0.5" value={maxE} onChange={(e) => setMaxE(e.target.value)} /> : fmtScore(x.max_exam)}</Td>
      <Td>
        {manage ? (
          <Select value={x.teacher_membership_id ?? ''} disabled={busy} onChange={(e) => onSave({ teacherMembershipId: e.target.value || null })}>
            <option value="">— Aucun —</option>
            {teachers.map((o) => <option key={o.membership_id} value={o.membership_id}>{o.full_name}{o.is_teacher ? '' : ' (non enseignant)'}</option>)}
          </Select>
        ) : (x.teacher_name ?? '—')}
      </Td>
      <Td>
        {manage && (
          <div className="flex gap-2">
            {dirty && <Button disabled={busy} onClick={() => onSave({ maxPeriod: Number(maxP), maxExam: Number(maxE) })}>Enregistrer</Button>}
            {!frozen && <Button variant="secondary" disabled={busy} onClick={onDelete}>Retirer</Button>}
            {frozen && <span className="text-xs text-slate-500">Maxima figés (cotes saisies)</span>}
          </div>
        )}
      </Td>
    </tr>
  );
}

function AddCourse({ subjects, teachers, busy, onSubmit }: { subjects: Subject[]; teachers: TeacherOption[]; busy: boolean; onSubmit: (b: object) => Promise<boolean> }) {
  const [subjectId, setSubjectId] = useState('');
  const [maxPeriod, setMaxPeriod] = useState('10');
  const [maxExam, setMaxExam] = useState('');
  const [teacher, setTeacher] = useState('');
  return (
    <form className="space-y-3" onSubmit={async (e) => {
      e.preventDefault();
      if (await onSubmit({ subjectId, maxPeriod: Number(maxPeriod), maxExam: maxExam ? Number(maxExam) : null, teacherMembershipId: teacher || null })) {
        setSubjectId(''); setMaxExam('');
      }
    }}>
      <h3 className="text-sm font-semibold">Ajouter un cours</h3>
      <Field label="Cours">
        <Select value={subjectId} onChange={(e) => setSubjectId(e.target.value)} required>
          <option value="">— Choisir —</option>
          {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </Select>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Maximum par période"><Input type="number" min="0.5" step="0.5" value={maxPeriod} onChange={(e) => setMaxPeriod(e.target.value)} required /></Field>
        <Field label="Maximum à l'examen" hint="Vide : double de la période"><Input type="number" min="0.5" step="0.5" value={maxExam} onChange={(e) => setMaxExam(e.target.value)} /></Field>
      </div>
      <Field label="Enseignant">
        <Select value={teacher} onChange={(e) => setTeacher(e.target.value)}>
          <option value="">— Plus tard —</option>
          {teachers.map((o) => <option key={o.membership_id} value={o.membership_id}>{o.full_name}</option>)}
        </Select>
      </Field>
      <Button type="submit" disabled={busy || !subjectId}>Ajouter au programme</Button>
    </form>
  );
}

function CopyCourses({ classes, busy, onSubmit }: { classes: ClassRow[]; busy: boolean; onSubmit: (id: string) => Promise<boolean> }) {
  const [from, setFrom] = useState('');
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (from) onSubmit(from); }}>
      <h3 className="text-sm font-semibold">Recopier le programme d'une autre classe</h3>
      <p className="text-xs text-slate-500">Cours et maxima (sans les enseignants) ; les cours déjà présents sont conservés.</p>
      <Field label="Classe modèle">
        <Select value={from} onChange={(e) => setFrom(e.target.value)} required>
          <option value="">— Choisir —</option>
          {classes.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </Select>
      </Field>
      <Button type="submit" variant="secondary" disabled={busy || !from}>Recopier</Button>
    </form>
  );
}

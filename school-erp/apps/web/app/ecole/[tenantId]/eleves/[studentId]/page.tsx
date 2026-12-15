'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, Card, Field, Input, Select, Spinner } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import {
  ENROLLMENT_KIND, ENROLLMENT_STATUS, enrollmentTone, EVENT_LABELS, fmtDay, fullName, newRef, Pill, RELATIONSHIPS, STUDENT_STATUS,
  type ClassRow, type Enrollment, type StudentDetail, type Year,
} from '@/lib/academics';
import { useSchool } from '@/lib/school';
import { StudentAccount } from '@/components/student-account';

export default function StudentPage() {
  const { studentId } = useParams<{ studentId: string }>();
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const w = !ctx.readOnly;
  const [s, setS] = useState<StudentDetail | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [panel, setPanel] = useState<'edit' | 'guardian' | 'enroll' | null>(null);

  const load = useCallback(() => {
    api<StudentDetail>(`/school/students/${studentId}`, { tenantId: t }).then(setS).catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, [t, studentId]);
  useEffect(load, [load]);

  async function run(fn: () => Promise<unknown>, ok: string) {
    setMsg(null);
    try {
      await fn();
      setMsg({ kind: 'success', text: ok });
      setPanel(null);
      load();
    } catch (e) { setMsg({ kind: 'error', text: (e as Error).message }); }
  }
  const post = (p: string, body: object) => api(p, { method: 'POST', tenantId: t, body });

  if (!s) return msg ? <Alert>{msg.text}</Alert> : <Spinner />;
  const hasOpenEnrollment = s.enrollments.some((e) => e.status === 'active' && e.year_status !== 'closed');

  function act(e: Enrollment, kind: 'withdraw' | 'cancel') {
    const label = kind === 'withdraw'
      ? `Départ de l'élève de ${e.class_name} (${e.year_name}). L'inscription reste dans l'historique.`
      : `Annuler l'inscription en ${e.class_name} (erreur de saisie). L'inscription reste visible comme annulée.`;
    const reason = window.prompt(`${label}\n\nMotif (obligatoire) :`);
    if (!reason) return;
    void run(() => post(`/school/enrollments/${e.id}/${kind}`, kind === 'withdraw' ? { reason, studentStatus: 'withdrawn' } : { reason }),
      kind === 'withdraw' ? 'Départ enregistré.' : 'Inscription annulée.');
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href={`/ecole/${t}/eleves`} className="text-sm text-brand-700 hover:underline">← Élèves</Link>
          <h1 className="text-2xl font-semibold">{fullName(s)}</h1>
          <div className="mt-1 flex items-center gap-2 text-sm text-slate-600">
            <span className="font-mono">{s.matricule}</span>
            <Pill tone={s.status === 'active' ? 'green' : 'slate'}>{STUDENT_STATUS[s.status]}</Pill>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {w && can('school.students.update') && <Button variant="secondary" onClick={() => setPanel(panel === 'edit' ? null : 'edit')}>Modifier la fiche</Button>}
          {w && can('school.enrollments.create') && s.status === 'active' && !hasOpenEnrollment && <Button onClick={() => setPanel(panel === 'enroll' ? null : 'enroll')}>Inscrire</Button>}
        </div>
      </div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {panel === 'edit' && <EditStudent s={s} onSubmit={(b) => run(() => api(`/school/students/${s.id}`, { method: 'PATCH', tenantId: t, body: b }), 'Fiche mise à jour.')} />}
      {panel === 'enroll' && <EnrollStudent tenantId={t} studentId={s.id} onSubmit={(b) => run(() => post('/school/enrollments', b), 'Élève inscrit.')} />}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Identité">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
            {([
              ['Sexe', s.gender === 'F' ? 'Féminin' : 'Masculin'], ['Naissance', `${fmtDay(s.birth_date)}${s.birth_place ? ` à ${s.birth_place}` : ''}`],
              ['Nationalité', s.nationality], ['Téléphone', s.phone], ['Adresse', s.address], ['École précédente', s.previous_school],
            ] as [string, string | null][]).map(([k, v]) => (
              <div key={k}><dt className="text-slate-500">{k}</dt><dd className="font-medium">{v || '—'}</dd></div>
            ))}
          </dl>
          {s.medical_notes && <div className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900"><strong>Santé :</strong> {s.medical_notes}</div>}
          {s.notes && <p className="mt-3 text-sm text-slate-600">{s.notes}</p>}
        </Card>

        <Card title="Parents / responsables" actions={w && can('school.students.update') && <Button variant="secondary" onClick={() => setPanel(panel === 'guardian' ? null : 'guardian')}>Ajouter</Button>}>
          {panel === 'guardian' && <AddGuardian tenantId={t} onSubmit={(b) => run(() => post(`/school/students/${s.id}/guardians`, b), 'Responsable ajouté.')} />}
          {s.guardians.length === 0 ? <p className="text-sm text-slate-600">Aucun responsable enregistré.</p> : (
            <ul className="divide-y divide-slate-100 text-sm">
              {s.guardians.map((g) => (
                <li key={g.id} className="flex flex-wrap items-start justify-between gap-2 py-3">
                  <div>
                    <div className="font-medium">{g.full_name} {g.is_primary && <Pill tone="blue">Contact principal</Pill>}</div>
                    <div className="text-slate-600">{RELATIONSHIPS[g.relationship]}{g.phone ? ` · ${g.phone}` : ''}{g.email ? ` · ${g.email}` : ''}</div>
                    {g.profession && <div className="text-xs text-slate-500">{g.profession}</div>}
                    {g.user_id && <div className="mt-1"><Pill tone="green">Espace parent ouvert</Pill></div>}
                    {can('school.parents.manage') && w && (
                      <PortalAccess guardianId={g.id} open={!!g.user_id} email={g.email} tenantId={t}
                        onDone={(text) => { setMsg({ kind: 'success', text }); load(); }} onError={(text) => setMsg({ kind: 'error', text })} />
                    )}
                  </div>
                  {w && can('school.students.update') && (
                    <button className="text-xs text-red-700 hover:underline" onClick={() => {
                      if (window.confirm(`Retirer ${g.full_name} des responsables de cet élève ? (la fiche du responsable est conservée)`)) {
                        void run(() => api(`/school/students/${s.id}/guardians/${g.id}`, { method: 'DELETE', tenantId: t }), 'Responsable retiré.');
                      }
                    }}>Retirer</button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card title="Parcours scolaire">
        {s.enrollments.length === 0 ? <p className="text-sm text-slate-600">Aucune inscription.</p> : (
          <ol className="space-y-4">
            {s.enrollments.map((e) => (
              <li key={e.id} className="rounded-lg p-4 ring-1 ring-slate-200">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold">{e.year_name}</span> · <Link className="text-brand-700 hover:underline" href={`/ecole/${t}/classes/${e.class_id}`}>{e.class_name}</Link>
                    <span className="text-slate-500"> · {e.level_name} · {ENROLLMENT_KIND[e.kind]}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Pill tone={enrollmentTone(e.status)}>{ENROLLMENT_STATUS[e.status]}</Pill>
                    {w && e.status === 'active' && e.year_status !== 'closed' && can('school.enrollments.cancel') && (
                      <>
                        <Button variant="secondary" onClick={() => act(e, 'withdraw')}>Départ</Button>
                        <Button variant="secondary" onClick={() => act(e, 'cancel')}>Annuler</Button>
                      </>
                    )}
                  </div>
                </div>
                <div className="mt-1 text-xs text-slate-500">Inscrit le {fmtDay(e.enrolled_on)}{e.left_on ? ` · parti le ${fmtDay(e.left_on)}` : ''}{e.leave_reason ? ` · motif : ${e.leave_reason}` : ''}</div>
                <ul className="mt-3 space-y-1 border-l-2 border-slate-200 pl-3 text-sm">
                  {e.events.map((ev, i) => (
                    <li key={i}>
                      <span className="text-slate-500">{fmtDate(ev.at)}</span> — <strong>{EVENT_LABELS[ev.event] ?? ev.event}</strong>
                      {ev.event === 'transferred' && <> : {ev.from_class} → {ev.to_class}</>}
                      {ev.reason && <span className="text-slate-600"> ({ev.reason})</span>}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        )}
      </Card>

      {can('school.fees.read') && <StudentAccount key={s.enrollments.length} studentId={s.id} />}
    </>
  );
}

function EditStudent({ s, onSubmit }: { s: StudentDetail; onSubmit: (b: object) => void }) {
  const [f, setF] = useState({
    lastName: s.last_name, postName: s.post_name ?? '', firstName: s.first_name ?? '', gender: s.gender, birthDate: s.birth_date ?? '',
    birthPlace: s.birth_place ?? '', phone: s.phone ?? '', address: s.address ?? '', previousSchool: s.previous_school ?? '',
    medicalNotes: s.medical_notes ?? '', notes: s.notes ?? '', status: s.status,
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  function submit(e: FormEvent) {
    e.preventDefault();
    const n = (v: string) => (v.trim() ? v.trim() : null);
    onSubmit({
      lastName: f.lastName, postName: n(f.postName), firstName: n(f.firstName), gender: f.gender, birthDate: n(f.birthDate),
      birthPlace: n(f.birthPlace), phone: n(f.phone), address: n(f.address), previousSchool: n(f.previousSchool),
      medicalNotes: n(f.medicalNotes), notes: n(f.notes), status: f.status,
    });
  }
  return (
    <Card title="Modifier la fiche">
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-3">
        <Field label="Nom"><Input required value={f.lastName} onChange={set('lastName')} /></Field>
        <Field label="Postnom"><Input value={f.postName} onChange={set('postName')} /></Field>
        <Field label="Prénom"><Input value={f.firstName} onChange={set('firstName')} /></Field>
        <Field label="Sexe"><Select value={f.gender} onChange={set('gender')}><option value="F">Féminin</option><option value="M">Masculin</option></Select></Field>
        <Field label="Date de naissance"><Input type="date" value={f.birthDate} onChange={set('birthDate')} /></Field>
        <Field label="Lieu de naissance"><Input value={f.birthPlace} onChange={set('birthPlace')} /></Field>
        <Field label="Téléphone"><Input value={f.phone} onChange={set('phone')} /></Field>
        <Field label="Adresse"><Input value={f.address} onChange={set('address')} /></Field>
        <Field label="École précédente"><Input value={f.previousSchool} onChange={set('previousSchool')} /></Field>
        <Field label="Statut de la fiche">
          <Select value={f.status} onChange={set('status')}>{Object.entries(STUDENT_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        </Field>
        <Field label="Informations de santé"><Input value={f.medicalNotes} onChange={set('medicalNotes')} /></Field>
        <Field label="Remarques"><Input value={f.notes} onChange={set('notes')} /></Field>
        <div className="sm:col-span-3"><Button>Enregistrer</Button></div>
      </form>
    </Card>
  );
}

function AddGuardian({ tenantId, onSubmit }: { tenantId: string; onSubmit: (b: object) => void }) {
  const [f, setF] = useState({ fullName: '', phone: '', email: '', profession: '', relationship: 'pere', isPrimary: false });
  const [found, setFound] = useState<{ id: string; full_name: string; phone: string | null; children: string | null }[] | null>(null);
  async function search() {
    const q = f.fullName.trim() || f.phone.trim();
    if (q.length >= 2) setFound(await api<any[]>(`/school/guardians?q=${encodeURIComponent(q)}`, { tenantId }).catch(() => []));
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    onSubmit({ fullName: f.fullName, phone: f.phone || null, email: f.email || null, profession: f.profession || null, relationship: f.relationship, isPrimary: f.isPrimary });
  }
  return (
    <form onSubmit={submit} className="mb-4 space-y-3 rounded-lg bg-slate-50 p-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Input required placeholder="Nom complet" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} />
        <Input placeholder="Téléphone" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
        <Input type="email" placeholder="E-mail" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        <Input placeholder="Profession" value={f.profession} onChange={(e) => setF({ ...f, profession: e.target.value })} />
        <Select aria-label="Lien" value={f.relationship} onChange={(e) => setF({ ...f, relationship: e.target.value })}>
          {Object.entries(RELATIONSHIPS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.isPrimary} onChange={(e) => setF({ ...f, isPrimary: e.target.checked })} /> Contact principal</label>
      </div>
      {found && (found.length === 0 ? <p className="text-sm text-slate-500">Aucun responsable existant : il sera créé.</p> : (
        <ul className="text-sm">
          {found.map((g) => (
            <li key={g.id}>
              <button type="button" className="text-brand-700 underline" onClick={() => onSubmit({ guardianId: g.id, relationship: f.relationship, isPrimary: f.isPrimary })}>
                Rattacher {g.full_name}{g.phone ? ` (${g.phone})` : ''}
              </button>{g.children && <span className="text-slate-500"> — enfants : {g.children}</span>}
            </li>
          ))}
        </ul>
      ))}
      <div className="flex gap-2"><Button>Créer et rattacher</Button><Button type="button" variant="secondary" onClick={search}>Rechercher un existant</Button></div>
    </form>
  );
}

function EnrollStudent({ tenantId, studentId, onSubmit }: { tenantId: string; studentId: string; onSubmit: (b: object) => void }) {
  const [years, setYears] = useState<Year[]>([]);
  const [yearId, setYearId] = useState('');
  const [classes, setClasses] = useState<ClassRow[]>([]);
  const [f, setF] = useState({ classId: '', kind: 'new', enrolledOn: '' });
  const [ref] = useState(newRef);
  useEffect(() => {
    api<Year[]>('/school/years', { tenantId }).then((ys) => {
      const open = ys.filter((y) => y.status !== 'closed');
      setYears(open);
      setYearId((open.find((y) => y.is_current) ?? open[0])?.id ?? '');
    }).catch(() => undefined);
  }, [tenantId]);
  useEffect(() => {
    if (yearId) api<ClassRow[]>(`/school/classes?yearId=${yearId}`, { tenantId }).then((cs) => setClasses(cs.filter((c) => c.is_active))).catch(() => undefined);
  }, [yearId, tenantId]);
  function submit(e: FormEvent) {
    e.preventDefault();
    onSubmit({ studentId, classId: f.classId, kind: f.kind, enrolledOn: f.enrolledOn || undefined, clientRef: ref });
  }
  if (!years.length) return <Alert kind="info">Aucune année scolaire ouverte.</Alert>;
  return (
    <Card title="Inscrire l'élève">
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-4">
        <Field label="Année"><Select value={yearId} onChange={(e) => setYearId(e.target.value)}>{years.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}</Select></Field>
        <Field label="Classe">
          <Select required value={f.classId} onChange={(e) => setF({ ...f, classId: e.target.value })}>
            <option value="">— Choisir —</option>
            {classes.map((c) => <option key={c.id} value={c.id} disabled={c.capacity != null && c.active_count >= c.capacity}>{c.name} ({c.active_count}{c.capacity ? `/${c.capacity}` : ''})</option>)}
          </Select>
        </Field>
        <Field label="Type"><Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{Object.entries(ENROLLMENT_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="Date (facultatif)"><Input type="date" value={f.enrolledOn} onChange={(e) => setF({ ...f, enrolledOn: e.target.value })} /></Field>
        <div className="sm:col-span-4"><Button>Inscrire</Button></div>
      </form>
    </Card>
  );
}

/** Ouvre ou retire l'accès à l'espace parent d'un responsable (secrétariat, direction). */
function PortalAccess({ guardianId, open, email, tenantId, onDone, onError }: {
  guardianId: string; open: boolean; email: string | null; tenantId: string; onDone: (msg: string) => void; onError: (msg: string) => void;
}) {
  const [show, setShow] = useState(false);
  const [f, setF] = useState({ email: email ?? '', password: '' });
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api<{ email: string; accountCreated: boolean }>(`/school/guardians/${guardianId}/portal-access`, {
        method: 'POST', tenantId, body: { email: f.email.trim() || null, initialPassword: f.password || null },
      });
      setShow(false);
      onDone(r.accountCreated
        ? `Espace parent ouvert : compte créé pour ${r.email}. Communiquez-lui le mot de passe initial ; il devra le changer.`
        : `Espace parent ouvert pour le compte existant ${r.email}.`);
    } catch (err) { onError((err as Error).message); } finally { setBusy(false); }
  }
  async function revoke() {
    const reason = window.prompt("Retirer l'accès à l'espace parent ?\n\nLe compte ne verra plus cet enfant. Motif (obligatoire) :");
    if (reason === null) return;
    try {
      await api(`/school/guardians/${guardianId}/portal-revoke`, { method: 'POST', tenantId, body: { reason } });
      onDone('Accès à l’espace parent retiré.');
    } catch (err) { onError((err as Error).message); }
  }

  if (open) return <button className="mt-1 block text-xs text-red-700 hover:underline" onClick={revoke}>Retirer l’accès à l’espace parent</button>;
  if (!show) return <button className="mt-1 block text-xs text-brand-700 hover:underline" onClick={() => setShow(true)}>Ouvrir l’espace parent</button>;
  return (
    <form onSubmit={submit} className="mt-2 grid gap-2 rounded-lg bg-slate-50 p-3 sm:grid-cols-2">
      <Field label="E-mail de connexion"><Input type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
      <Field label="Mot de passe initial" hint="Exigé si le compte n’existe pas encore (10 caractères au moins, trois types de caractères)">
        <Input type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
      </Field>
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" disabled={busy}>Ouvrir l’accès</Button>
        <Button type="button" variant="secondary" onClick={() => setShow(false)}>Annuler</Button>
      </div>
    </form>
  );
}

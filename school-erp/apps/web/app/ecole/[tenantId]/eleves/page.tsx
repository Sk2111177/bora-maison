'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Alert, Button, Card, Field, Input, Select, Spinner, Table, Td } from '@/components/ui';
import { api, ApiError, download } from '@/lib/api';
import { fmtDay, fullName, newRef, Pill, RELATIONSHIPS, STUDENT_STATUS, type ClassRow, type StudentRow } from '@/lib/academics';
import { useSchool } from '@/lib/school';

interface Page { total: number; page: number; pageSize: number; rows: StudentRow[] }
const PAGE_SIZE = 50;

export default function StudentsPage() {
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const [data, setData] = useState<Page | null>(null);
  const [classes, setClasses] = useState<ClassRow[]>([]);
  const [f, setF] = useState({ q: '', classId: '', status: '' });
  const [page, setPage] = useState(1);
  const [show, setShow] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  useEffect(() => {
    if (can('school.classes.read')) api<ClassRow[]>('/school/classes', { tenantId: t }).then(setClasses).catch(() => undefined);
  }, [t, can]);

  const load = useCallback(() => {
    const p = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
    if (f.q.trim()) p.set('q', f.q.trim());
    if (f.classId) p.set('classId', f.classId);
    if (f.status) p.set('status', f.status);
    setData(null);
    api<Page>(`/school/students?${p}`, { tenantId: t }).then(setData).catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, [t, f, page]);
  useEffect(load, [load]);

  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Élèves</h1>
        <div className="flex gap-2">
          {can('school.students.export') && (
            <Button variant="secondary" onClick={() => download('/school/students/export.csv', t).catch((e) => setMsg({ kind: 'error', text: e.message }))}>Exporter (CSV)</Button>
          )}
          {can('school.students.create') && !ctx.readOnly && <Button onClick={() => setShow(!show)}>Nouvel élève</Button>}
        </div>
      </div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {show && <NewStudent tenantId={t} classes={classes.filter((c) => c.is_active)} canEnroll={can('school.enrollments.create')} onCancel={() => setShow(false)} />}

      <Card>
        <form className="mb-4 grid gap-3 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); setPage(1); load(); }}>
          <Input placeholder="Nom, postnom, prénom ou matricule" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} className="sm:col-span-2" />
          <Select aria-label="Classe" value={f.classId} onChange={(e) => { setPage(1); setF({ ...f, classId: e.target.value }); }}>
            <option value="">Toutes les classes</option>
            {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
          <Select aria-label="Statut" value={f.status} onChange={(e) => { setPage(1); setF({ ...f, status: e.target.value }); }}>
            <option value="">Tous les statuts</option>
            {Object.entries(STUDENT_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
        </form>
        {!data ? <Spinner /> : data.rows.length === 0 ? <p className="text-sm text-slate-600">Aucun élève trouvé.</p> : (
          <>
            <Table head={['Matricule', 'Nom', 'Sexe', 'Naissance', 'Classe (année en cours)', 'Statut']}>
              {data.rows.map((s) => (
                <tr key={s.id}>
                  <Td className="whitespace-nowrap font-mono text-xs">{s.matricule}</Td>
                  <Td><Link href={`/ecole/${t}/eleves/${s.id}`} className="font-medium text-brand-700 hover:underline">{fullName(s)}</Link></Td>
                  <Td>{s.gender}</Td>
                  <Td className="whitespace-nowrap">{fmtDay(s.birth_date)}</Td>
                  <Td>{s.class_name ? <>{s.class_name}{s.enrollment_status !== 'active' && <span className="text-xs text-slate-500"> (parti)</span>}</> : <span className="text-slate-400">non inscrit</span>}</Td>
                  <Td><Pill tone={s.status === 'active' ? 'green' : 'slate'}>{STUDENT_STATUS[s.status]}</Pill></Td>
                </tr>
              ))}
            </Table>
            <div className="mt-4 flex items-center justify-between text-sm text-slate-600">
              <span>{data.total} élève(s)</span>
              <div className="flex items-center gap-2">
                <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Précédent</Button>
                <span>Page {page} / {pages}</span>
                <Button variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>Suivant</Button>
              </div>
            </div>
          </>
        )}
      </Card>
    </>
  );
}

interface GuardianDraft { guardianId?: string; label?: string; fullName: string; phone: string; relationship: string; isPrimary: boolean }
const emptyGuardian = (primary: boolean): GuardianDraft => ({ fullName: '', phone: '', relationship: 'pere', isPrimary: primary });

function NewStudent({ tenantId, classes, canEnroll, onCancel }: { tenantId: string; classes: ClassRow[]; canEnroll: boolean; onCancel: () => void }) {
  const router = useRouter();
  // Une référence unique par formulaire : un double clic ou un renvoi après
  // coupure réseau ne crée jamais deux fiches (le serveur rejoue la première).
  const clientRef = useRef(newRef());
  const [s, setS] = useState({ lastName: '', postName: '', firstName: '', gender: 'F', birthDate: '', birthPlace: '', phone: '', address: '', previousSchool: '' });
  const [guardians, setGuardians] = useState<GuardianDraft[]>([emptyGuardian(true)]);
  const [classId, setClassId] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [dups, setDups] = useState<{ id: string; matricule: string; last_name: string; post_name: string | null; first_name: string | null; birth_date: string | null }[] | null>(null);
  const [lookup, setLookup] = useState<{ idx: number; results: { id: string; full_name: string; phone: string | null; children: string | null }[] } | null>(null);

  async function findGuardian(idx: number) {
    const q = guardians[idx].fullName.trim() || guardians[idx].phone.trim();
    if (q.length < 2) return;
    const results = await api<any[]>(`/school/guardians?q=${encodeURIComponent(q)}`, { tenantId }).catch(() => []);
    setLookup({ idx, results });
  }

  async function submit(e: FormEvent | null, confirmDuplicate = false) {
    e?.preventDefault();
    setBusy(true);
    setErr(null);
    const body = {
      lastName: s.lastName, postName: s.postName || null, firstName: s.firstName || null, gender: s.gender,
      birthDate: s.birthDate || null, birthPlace: s.birthPlace || null, phone: s.phone || null, address: s.address || null,
      previousSchool: s.previousSchool || null,
      guardians: guardians.filter((g) => g.guardianId || g.fullName.trim()).map((g) => g.guardianId
        ? { guardianId: g.guardianId, relationship: g.relationship, isPrimary: g.isPrimary }
        : { fullName: g.fullName.trim(), phone: g.phone || null, relationship: g.relationship, isPrimary: g.isPrimary }),
      ...(classId ? { enrollment: { classId } } : {}),
      clientRef: clientRef.current,
      ...(confirmDuplicate ? { confirmDuplicate: true } : {}),
    };
    try {
      const r = await api<{ id: string }>('/school/students', { method: 'POST', tenantId, body });
      router.push(`/ecole/${tenantId}/eleves/${r.id}`);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'POSSIBLE_DUPLICATE') setDups(e.body.matches);
      else setErr((e as Error).message);
    } finally { setBusy(false); }
  }
  const setG = (i: number, patch: Partial<GuardianDraft>) => setGuardians(guardians.map((g, j) => (j === i ? { ...g, ...patch } : patch.isPrimary ? { ...g, isPrimary: false } : g)));

  return (
    <Card title="Nouvel élève">
      <form onSubmit={(e) => submit(e)} className="space-y-6">
        {err && <Alert>{err}</Alert>}
        {dups && (
          <Alert kind="warning">
            <div className="font-medium">Un élève semblable existe déjà :</div>
            <ul className="my-2 list-disc pl-5">
              {dups.map((d) => <li key={d.id}><Link className="underline" href={`/ecole/${tenantId}/eleves/${d.id}`}>{d.matricule} — {fullName(d)}</Link>{d.birth_date ? `, né(e) le ${fmtDay(d.birth_date)}` : ''}</li>)}
            </ul>
            <Button type="button" variant="secondary" disabled={busy} onClick={() => submit(null, true)}>Ce n'est pas la même personne : créer quand même</Button>
          </Alert>
        )}
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Nom *"><Input required value={s.lastName} onChange={(e) => setS({ ...s, lastName: e.target.value })} /></Field>
          <Field label="Postnom"><Input value={s.postName} onChange={(e) => setS({ ...s, postName: e.target.value })} /></Field>
          <Field label="Prénom"><Input value={s.firstName} onChange={(e) => setS({ ...s, firstName: e.target.value })} /></Field>
          <Field label="Sexe *"><Select value={s.gender} onChange={(e) => setS({ ...s, gender: e.target.value })}><option value="F">Féminin</option><option value="M">Masculin</option></Select></Field>
          <Field label="Date de naissance"><Input type="date" value={s.birthDate} onChange={(e) => setS({ ...s, birthDate: e.target.value })} /></Field>
          <Field label="Lieu de naissance"><Input value={s.birthPlace} onChange={(e) => setS({ ...s, birthPlace: e.target.value })} /></Field>
          <Field label="Adresse"><Input value={s.address} onChange={(e) => setS({ ...s, address: e.target.value })} /></Field>
          <Field label="Téléphone"><Input value={s.phone} onChange={(e) => setS({ ...s, phone: e.target.value })} /></Field>
          <Field label="École précédente"><Input value={s.previousSchool} onChange={(e) => setS({ ...s, previousSchool: e.target.value })} /></Field>
        </div>

        <div>
          <div className="mb-2 text-sm font-medium">Parents / responsables</div>
          <div className="space-y-3">
            {guardians.map((g, i) => (
              <div key={i} className="grid gap-3 rounded-lg bg-slate-50 p-3 sm:grid-cols-5">
                {g.guardianId ? (
                  <div className="sm:col-span-2 text-sm">Responsable existant : <strong>{g.label}</strong> <button type="button" className="text-brand-700 underline" onClick={() => setG(i, { guardianId: undefined, label: undefined })}>changer</button></div>
                ) : (
                  <>
                    <Input placeholder="Nom complet" value={g.fullName} onChange={(e) => setG(i, { fullName: e.target.value })} />
                    <Input placeholder="Téléphone" value={g.phone} onChange={(e) => setG(i, { phone: e.target.value })} />
                  </>
                )}
                <Select aria-label="Lien" value={g.relationship} onChange={(e) => setG(i, { relationship: e.target.value })}>
                  {Object.entries(RELATIONSHIPS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </Select>
                <label className="flex items-center gap-2 text-sm"><input type="radio" name="primary" checked={g.isPrimary} onChange={() => setG(i, { isPrimary: true })} /> Contact principal</label>
                <div className="flex gap-2">
                  {!g.guardianId && <Button type="button" variant="secondary" onClick={() => findGuardian(i)} title="Retrouver un parent déjà enregistré (frères et sœurs)">Rechercher</Button>}
                  {guardians.length > 1 && <Button type="button" variant="secondary" onClick={() => setGuardians(guardians.filter((_, j) => j !== i))}>Retirer</Button>}
                </div>
                {lookup?.idx === i && (
                  <div className="sm:col-span-5 text-sm">
                    {lookup.results.length === 0 ? <span className="text-slate-500">Aucun responsable existant trouvé — il sera créé.</span> : (
                      <ul className="space-y-1">
                        {lookup.results.map((r) => (
                          <li key={r.id}><button type="button" className="text-brand-700 underline" onClick={() => { setG(i, { guardianId: r.id, label: r.full_name }); setLookup(null); }}>
                            {r.full_name}{r.phone ? ` (${r.phone})` : ''}</button>{r.children && <span className="text-slate-500"> — enfants : {r.children}</span>}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
          {guardians.length < 4 && <button type="button" className="mt-2 text-sm text-brand-700 hover:underline" onClick={() => setGuardians([...guardians, { ...emptyGuardian(false), relationship: 'mere' }])}>+ Ajouter un responsable</button>}
        </div>

        {canEnroll && (
          <Field label="Inscrire dans une classe de l'année en cours (facultatif)">
            <Select value={classId} onChange={(e) => setClassId(e.target.value)}>
              <option value="">— Ne pas inscrire maintenant —</option>
              {classes.map((c) => <option key={c.id} value={c.id} disabled={c.capacity != null && c.active_count >= c.capacity}>
                {c.name} ({c.active_count}{c.capacity ? `/${c.capacity}` : ''}){c.capacity != null && c.active_count >= c.capacity ? ' — complète' : ''}
              </option>)}
            </Select>
          </Field>
        )}
        <div className="flex gap-2">
          <Button disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer'}</Button>
          <Button type="button" variant="secondary" onClick={onCancel}>Annuler</Button>
        </div>
      </form>
    </Card>
  );
}

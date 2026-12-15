'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Field, Input, Spinner, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { fmtDay, Pill, type ClassRow } from '@/lib/academics';
import { KIND, PERIOD_STATUS, periodTone, type Scheme, type Subject } from '@/lib/pedagogy';
import { useSchool } from '@/lib/school';

type Tab = 'classes' | 'schemes' | 'subjects';
const TABS: [Tab, string][] = [['classes', 'Classes et programmes'], ['schemes', 'Trimestres / semestres'], ['subjects', 'Catalogue des cours']];

interface SchemesData { year: { id: string; name: string; status: string } | null; schemes: Scheme[]; unassigned: { id: string; name: string }[] }

export default function PedagogyPage() {
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const [tab, setTab] = useState<Tab>('classes');
  const [schemes, setSchemes] = useState<SchemesData | null>(null);
  const [classes, setClasses] = useState<ClassRow[] | null>(null);
  const [subjects, setSubjects] = useState<Subject[] | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const manage = can('school.pedagogy.manage') && !ctx.readOnly;
  const validator = can('school.grades.validate') && !ctx.readOnly;

  const load = useCallback(() => {
    const fail = (e: Error) => setMsg({ kind: 'error', text: e.message });
    api<SchemesData>('/school/grading-schemes', { tenantId: t }).then(setSchemes).catch(fail);
    api<ClassRow[]>('/school/classes', { tenantId: t }).then(setClasses).catch(fail);
    api<Subject[]>('/school/subjects', { tenantId: t }).then(setSubjects).catch(fail);
  }, [t]);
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
  const post = (p: string, body: object = {}) => api(p, { method: 'POST', tenantId: t, body });

  if (!schemes || !classes || !subjects) return msg ? <Alert>{msg.text}</Alert> : <Spinner />;
  const schemeOf = new Map<string, Scheme>();
  for (const s of schemes.schemes) for (const c of s.classes) schemeOf.set(c.id, s);

  return (
    <>
      <div>
        <h1 className="text-2xl font-semibold">Pédagogie</h1>
        <p className="text-sm text-slate-600">
          Année {schemes.year?.name ?? '—'} : cours et maxima de chaque classe, enseignants, trimestres ou semestres et ouverture des périodes de cotation.
        </p>
      </div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {!schemes.year && <Alert kind="warning">Aucune année scolaire en cours : créez-la dans « Années et niveaux ».</Alert>}

      <div className="flex flex-wrap gap-1 border-b border-slate-200">
        {TABS.map(([k, label]) => (
          <button key={k} onClick={() => setTab(k)}
            className={`-mb-px px-4 py-2 text-sm font-medium ${tab === k ? 'border-b-2 border-brand-600 text-brand-700' : 'text-slate-600 hover:text-slate-900'}`}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'classes' && (
        <Card title="Classes de l'année">
          {schemes.unassigned.length > 0 && (
            <div className="mb-4"><Alert kind="warning">
              {schemes.unassigned.length} classe(s) sans barème : {schemes.unassigned.map((c) => c.name).join(', ')}. Utilisez l'onglet « Trimestres / semestres ».
            </Alert></div>
          )}
          {classes.length === 0 ? <p className="text-sm text-slate-500">Aucune classe cette année.</p> : (
            <Table head={['Classe', 'Niveau', 'Élèves', 'Barème', '']}>
              {classes.map((c) => (
                <tr key={c.id}>
                  <Td className="font-medium">{c.name}</Td>
                  <Td>{c.level_name}</Td>
                  <Td>{c.active_count}</Td>
                  <Td>{schemeOf.get(c.id)?.name ?? <Pill tone="amber">À définir</Pill>}</Td>
                  <Td><Link className="text-brand-700 hover:underline" href={`/ecole/${t}/pedagogie/classes/${c.id}`}>Cours et cotes →</Link></Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      )}

      {tab === 'schemes' && (
        <>
          {manage && schemes.year && schemes.year.status !== 'closed' && (
            <Card title="Barèmes usuels">
              <p className="mb-3 text-sm text-slate-600">
                Crée « Primaire — trimestres » (P1, P2, examen ×3) et « Secondaire — semestres » (P1, P2, examen ×2) et y rattache chaque classe sans barème selon son cycle.
              </p>
              <Button disabled={busy} onClick={() => run(() => post('/school/grading-schemes/defaults', { academicYearId: schemes.year!.id }),
                (r) => `${r.assigned} classe(s) rattachée(s).`)}>Créer les barèmes usuels</Button>
            </Card>
          )}
          {schemes.schemes.map((s) => (
            <Card key={s.id} title={`${s.name} — ${s.classes.length} classe(s)`}>
              <p className="mb-3 text-sm text-slate-600">Classes : {s.classes.map((c) => c.name).join(', ') || '—'}</p>
              <Table head={['Code', 'Nom', 'Type', s.term_label, 'Dates', 'Fiches validées', 'État', '']}>
                {s.periods.map((p) => (
                  <tr key={p.id}>
                    <Td className="font-mono">{p.code}</Td>
                    <Td>{p.name}</Td>
                    <Td>{KIND[p.kind]}</Td>
                    <Td>{p.term_no}</Td>
                    <Td>{p.starts_on ? `${fmtDay(p.starts_on)} → ${fmtDay(p.ends_on)}` : '—'}</Td>
                    <Td>{p.validated_count ?? 0} / {p.sheet_count ?? 0}</Td>
                    <Td><Pill tone={periodTone(p.status)}>{PERIOD_STATUS[p.status]}</Pill></Td>
                    <Td>
                      {validator && (
                        <div className="flex gap-2">
                          {p.status !== 'open' && <Button variant="secondary" disabled={busy}
                            onClick={() => run(() => post(`/school/evaluation-periods/${p.id}/status`, { status: 'open' }), () => `${p.code} ouverte à la saisie.`)}>Ouvrir</Button>}
                          {p.status === 'open' && <Button variant="secondary" disabled={busy}
                            onClick={() => run(() => post(`/school/evaluation-periods/${p.id}/status`, { status: 'closed' }), () => `${p.code} clôturée : plus aucune saisie.`)}>Clôturer</Button>}
                        </div>
                      )}
                    </Td>
                  </tr>
                ))}
              </Table>
            </Card>
          ))}
          {schemes.schemes.length === 0 && <Card><p className="text-sm text-slate-500">Aucun barème pour cette année.</p></Card>}
        </>
      )}

      {tab === 'subjects' && (
        <>
          {manage && <SubjectForm busy={busy} onSubmit={(b) => run(() => post('/school/subjects', b), () => 'Cours ajouté au catalogue.')}
            onDefaults={() => run(() => post('/school/subjects/defaults'), (r) => `${r.created} cours ajouté(s).`)} />}
          <Card title={`Catalogue (${subjects.length})`}>
            <Table head={['Code', 'Cours', 'Domaine', 'Classes', 'État', '']}>
              {subjects.map((s) => (
                <tr key={s.id}>
                  <Td className="font-mono">{s.code}</Td>
                  <Td>{s.name}</Td>
                  <Td>{s.domain ?? '—'}</Td>
                  <Td>{s.usage}</Td>
                  <Td>{s.is_active ? <Pill tone="green">Actif</Pill> : <Pill>Désactivé</Pill>}</Td>
                  <Td>
                    {manage && <Button variant="secondary" disabled={busy}
                      onClick={() => run(() => api(`/school/subjects/${s.id}`, { method: 'PATCH', tenantId: t, body: { isActive: !s.is_active } }),
                        () => (s.is_active ? 'Cours désactivé.' : 'Cours réactivé.'))}>{s.is_active ? 'Désactiver' : 'Réactiver'}</Button>}
                  </Td>
                </tr>
              ))}
            </Table>
          </Card>
        </>
      )}
    </>
  );
}

function SubjectForm({ busy, onSubmit, onDefaults }: { busy: boolean; onSubmit: (b: object) => Promise<boolean>; onDefaults: () => void }) {
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [domain, setDomain] = useState('');
  return (
    <Card title="Ajouter un cours" actions={<Button variant="secondary" disabled={busy} onClick={onDefaults}>Charger les cours usuels</Button>}>
      <form className="grid gap-3 sm:grid-cols-4" onSubmit={async (e) => {
        e.preventDefault();
        if (await onSubmit({ code, name, domain: domain || null })) { setCode(''); setName(''); setDomain(''); }
      }}>
        <Field label="Code"><Input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} required maxLength={20} placeholder="MATH" /></Field>
        <Field label="Intitulé"><Input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={80} /></Field>
        <Field label="Domaine (facultatif)"><Input value={domain} onChange={(e) => setDomain(e.target.value)} maxLength={80} placeholder="Sciences" /></Field>
        <div className="flex items-end"><Button type="submit" disabled={busy}>Ajouter</Button></div>
      </form>
    </Card>
  );
}

'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, Card, Field, Input, Select, Spinner, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { YEAR_STATUS, type ClassRow, type Level, type Year } from '@/lib/academics';
import { useSchool } from '@/lib/school';

export default function ClassesPage() {
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const [years, setYears] = useState<Year[] | null>(null);
  const [yearId, setYearId] = useState('');
  const [levels, setLevels] = useState<Level[]>([]);
  const [classes, setClasses] = useState<ClassRow[] | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [show, setShow] = useState(false);

  useEffect(() => {
    api<Year[]>('/school/years', { tenantId: t }).then((ys) => {
      setYears(ys);
      setYearId((ys.find((y) => y.is_current) ?? ys[0])?.id ?? '');
    }).catch((e) => setMsg({ kind: 'error', text: e.message }));
    api<Level[]>('/school/levels', { tenantId: t }).then((ls) => setLevels(ls.filter((l) => l.is_active))).catch(() => undefined);
  }, [t]);

  const load = useCallback(() => {
    if (!yearId) { setClasses([]); return; }
    setClasses(null);
    api<ClassRow[]>(`/school/classes?yearId=${yearId}`, { tenantId: t }).then(setClasses).catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, [t, yearId]);
  useEffect(load, [load]);

  const year = years?.find((y) => y.id === yearId);
  const writable = !ctx.readOnly && year?.status !== 'closed';

  async function create(b: object) {
    setMsg(null);
    try {
      await api('/school/classes', { method: 'POST', tenantId: t, body: { ...b, academicYearId: yearId } });
      setMsg({ kind: 'success', text: 'Classe créée.' });
      setShow(false);
      load();
    } catch (e) { setMsg({ kind: 'error', text: (e as Error).message }); }
  }

  const total = (classes ?? []).reduce((a, c) => a + c.active_count, 0);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Classes</h1>
        <div className="flex flex-wrap items-center gap-2">
          {years && years.length > 0 && (
            <Select aria-label="Année scolaire" value={yearId} onChange={(e) => setYearId(e.target.value)} className="w-auto">
              {years.map((y) => <option key={y.id} value={y.id}>{y.name}{y.is_current ? ' (en cours)' : ''} — {YEAR_STATUS[y.status]}</option>)}
            </Select>
          )}
          {can('school.classes.create') && writable && yearId && <Button onClick={() => setShow(!show)}>Nouvelle classe</Button>}
        </div>
      </div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {year?.status === 'closed' && <Alert kind="info">L'année {year.name} est clôturée : consultation uniquement.</Alert>}
      {years && years.length === 0 && <Alert kind="info">Créez d'abord une année scolaire et des niveaux dans « Années et niveaux ».</Alert>}
      {show && <ClassForm levels={levels} onSubmit={create} />}
      <Card title={classes ? `${classes.length} classe(s) · ${total} élève(s) inscrit(s)` : undefined}>
        {!classes ? <Spinner /> : classes.length === 0 ? <p className="text-sm text-slate-600">Aucune classe pour cette année.</p> : (
          <Table head={['Classe', 'Niveau', 'Salle', 'Titulaire', 'Effectif', 'Filles / Garçons']}>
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
                  <Td>{c.room ?? '—'}</Td>
                  <Td>{c.homeroom_name ?? '—'}</Td>
                  <Td className="whitespace-nowrap">
                    <span className={full ? 'font-semibold text-amber-700' : ''}>{c.active_count}{c.capacity != null ? ` / ${c.capacity}` : ''}</span>
                    {full && <span className="ml-1 text-xs text-amber-700">complète</span>}
                  </Td>
                  <Td>{c.girls} / {c.boys}</Td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>
    </>
  );
}

function ClassForm({ levels, onSubmit }: { levels: Level[]; onSubmit: (b: object) => void }) {
  const [f, setF] = useState({ levelId: levels[0]?.id ?? '', name: '', optionLabel: '', capacity: '', room: '' });
  function submit(e: FormEvent) {
    e.preventDefault();
    onSubmit({ levelId: f.levelId, name: f.name, optionLabel: f.optionLabel || null, capacity: f.capacity ? Number(f.capacity) : null, room: f.room || null });
  }
  if (!levels.length) return <Alert kind="info">Ajoutez d'abord des niveaux d'études (page « Années et niveaux »).</Alert>;
  return (
    <Card title="Nouvelle classe">
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-5">
        <Field label="Niveau">
          <Select required value={f.levelId} onChange={(e) => setF({ ...f, levelId: e.target.value })}>
            {levels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </Select>
        </Field>
        <Field label="Nom de la classe"><Input required placeholder="ex. 1re A" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Option (facultatif)"><Input placeholder="ex. Pédagogie" value={f.optionLabel} onChange={(e) => setF({ ...f, optionLabel: e.target.value })} /></Field>
        <Field label="Capacité"><Input type="number" min={1} max={500} value={f.capacity} onChange={(e) => setF({ ...f, capacity: e.target.value })} /></Field>
        <Field label="Salle"><Input value={f.room} onChange={(e) => setF({ ...f, room: e.target.value })} /></Field>
        <div className="sm:col-span-5"><Button>Créer la classe</Button></div>
      </form>
    </Card>
  );
}

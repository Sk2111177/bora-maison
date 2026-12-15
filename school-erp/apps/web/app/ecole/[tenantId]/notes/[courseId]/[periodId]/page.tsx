'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Input, Select, Spinner, Table, Td } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { fullName, Pill } from '@/lib/academics';
import { ABSENCE, fmtScore, KIND, parseScore, PERIOD_STATUS, periodTone, SHEET_STATUS, sheetTone } from '@/lib/pedagogy';
import { useSchool } from '@/lib/school';

interface SheetStudent {
  enrollment_id: string; matricule: string; last_name: string; post_name: string | null; first_name: string | null; gender: string;
  score: string | null; absence: 'justified' | 'unjustified' | null; comment: string | null;
}
interface SheetData {
  course: { id: string; class_id: string; class_name: string; subject_name: string; teacher_name: string | null; year_name: string };
  period: { id: string; code: string; name: string; kind: string; status: string };
  max: string;
  sheet: { id: string; status: string; submitted_by_name: string | null; submitted_at: string | null; validated_by_name: string | null; validated_at: string | null; last_reason: string | null } | null;
  published: boolean;
  students: SheetStudent[];
  can: { edit: boolean; submit: boolean; validate: boolean; sendBack: boolean; reopen: boolean };
}
interface History {
  changes: { id: number; at: string; old_score: string | null; new_score: string | null; old_absence: string | null; new_absence: string | null; actor: string | null;
    last_name: string; post_name: string | null; first_name: string | null }[];
  workflow: { at: string; action: string; reason: string | null; actor: string | null }[];
}
type Row = { score: string; absence: '' | 'justified' | 'unjustified'; comment: string };
const WF: Record<string, string> = { submitted: 'Remise', validated: 'Validation', returned: 'Renvoi à l’enseignant', reopened: 'Réouverture' };
const val = (v: string | null, a: string | null) => (a ? ABSENCE[a] : fmtScore(v));

export default function GradeSheetPage() {
  const { courseId, periodId } = useParams<{ courseId: string; periodId: string }>();
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const [d, setD] = useState<SheetData | null>(null);
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [msg, setMsg] = useState<{ kind: 'error' | 'success' | 'warning'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [history, setHistory] = useState<History | null>(null);

  const load = useCallback(() => {
    api<SheetData>(`/school/grade-sheets/${courseId}/${periodId}`, { tenantId: t }).then((x) => {
      setD(x);
      setRows(Object.fromEntries(x.students.map((s) => [s.enrollment_id, {
        score: s.score == null ? '' : fmtScore(s.score), absence: s.absence ?? '', comment: s.comment ?? '',
      }])));
    }).catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, [t, courseId, periodId]);
  useEffect(load, [load]);

  if (!d) return msg ? <Alert>{msg.text}</Alert> : <Spinner />;
  const max = Number(d.max);
  const editable = d.can.edit && !ctx.readOnly;
  const status = d.sheet?.status ?? null;

  const problems = d.students.filter((s) => {
    const r = rows[s.enrollment_id];
    if (!r) return false;
    const v = parseScore(r.score);
    return v === 'invalid' || (typeof v === 'number' && v > max) || (v !== null && r.absence !== '');
  });
  const filled = d.students.filter((s) => { const r = rows[s.enrollment_id]; return r && (r.score.trim() !== '' || r.absence !== ''); }).length;
  const set = (id: string, patch: Partial<Row>) => setRows((x) => ({ ...x, [id]: { ...x[id], ...patch } }));

  async function act(fn: () => Promise<any>, ok: (r: any) => string, kind: 'success' | 'warning' = 'success') {
    setMsg(null);
    setBusy(true);
    try {
      const r = await fn();
      setMsg({ kind, text: ok(r) });
      load();
      if (history) loadHistory();
      return true;
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
      return false;
    } finally {
      setBusy(false);
    }
  }
  function save() {
    const grades = d!.students.map((s) => {
      const r = rows[s.enrollment_id];
      const v = parseScore(r.score);
      return { enrollmentId: s.enrollment_id, score: typeof v === 'number' ? v : null, absence: r.absence || null, comment: r.comment.trim() || null };
    });
    return act(() => api(`/school/grade-sheets/${courseId}/${periodId}/grades`, { method: 'PUT', tenantId: t, body: { grades } }),
      (r) => `${r.changed} cote(s) enregistrée(s)${r.missing ? ` · ${r.missing} élève(s) sans cote` : ' · fiche complète'}.`);
  }
  const post = (p: string, body: object = {}) => api(p, { method: 'POST', tenantId: t, body });
  function loadHistory() {
    if (!d?.sheet) return;
    api<History>(`/school/grade-sheets/${d.sheet.id}/history`, { tenantId: t }).then(setHistory).catch((e) => setMsg({ kind: 'error', text: e.message }));
  }

  return (
    <>
      <div>
        <div className="flex gap-4 text-sm print:hidden">
          {can('school.grades.enter') && <Link href={`/ecole/${t}/notes`} className="text-brand-700 hover:underline">← Mes cours</Link>}
          {can('school.grades.read') && <Link href={`/ecole/${t}/pedagogie/classes/${d.course.class_id}`} className="text-brand-700 hover:underline">← Classe {d.course.class_name}</Link>}
        </div>
        <h1 className="text-2xl font-semibold">{d.course.subject_name} · {d.course.class_name} · {d.period.code}</h1>
        <p className="text-sm text-slate-600">
          {d.period.name} ({KIND[d.period.kind]}) · maximum {fmtScore(d.max)} · enseignant : {d.course.teacher_name ?? '—'} · {d.course.year_name}
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Pill tone={periodTone(d.period.status)}>{PERIOD_STATUS[d.period.status]}</Pill>
          <Pill tone={sheetTone(status)}>{status ? SHEET_STATUS[status] : 'Pas encore commencée'}</Pill>
          {d.published && <Pill tone="blue">Bulletin publié</Pill>}
        </div>
        {d.sheet?.submitted_by_name && <p className="mt-1 text-xs text-slate-500">Remise par {d.sheet.submitted_by_name} le {fmtDate(d.sheet.submitted_at)}</p>}
        {d.sheet?.validated_by_name && <p className="text-xs text-slate-500">Validée par {d.sheet.validated_by_name} le {fmtDate(d.sheet.validated_at)}</p>}
        {status === 'draft' && d.sheet?.last_reason && <p className="mt-1 text-sm text-amber-800">Motif du dernier renvoi / réouverture : {d.sheet.last_reason}</p>}
      </div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {d.period.status !== 'open' && status !== 'validated' && <Alert kind="info">La période n'est pas ouverte à la saisie ; le préfet des études l'ouvre dans « Pédagogie ».</Alert>}

      <Card title={`Élèves (${filled}/${d.students.length} renseignés)`} actions={editable && (
        <Button disabled={busy || problems.length > 0} onClick={save}>Enregistrer</Button>
      )}>
        {problems.length > 0 && <div className="mb-3"><Alert kind="warning">{problems.length} ligne(s) à corriger : cote au-delà de {fmtScore(d.max)}, format invalide, ou cote et absence ensemble.</Alert></div>}
        <Table head={['#', 'Élève', `Cote / ${fmtScore(d.max)}`, 'Absence', 'Observation']}>
          {d.students.map((s, i) => {
            const r = rows[s.enrollment_id];
            const v = r ? parseScore(r.score) : null;
            const bad = v === 'invalid' || (typeof v === 'number' && v > max);
            return (
              <tr key={s.enrollment_id}>
                <Td className="text-slate-500">{i + 1}</Td>
                <Td><div className="font-medium">{fullName(s)}</div><div className="text-xs text-slate-500">{s.matricule}</div></Td>
                <Td>
                  {editable && r ? (
                    <Input aria-label={`Cote de ${fullName(s)}`} inputMode="decimal" className={`w-24 ${bad ? 'border-red-500 ring-red-200' : ''}`} value={r.score}
                      onChange={(e) => set(s.enrollment_id, { score: e.target.value, ...(e.target.value.trim() ? { absence: '' as const } : {}) })} />
                  ) : val(s.score, null)}
                </Td>
                <Td>
                  {editable && r ? (
                    <Select aria-label={`Absence de ${fullName(s)}`} value={r.absence}
                      onChange={(e) => set(s.enrollment_id, { absence: e.target.value as Row['absence'], ...(e.target.value ? { score: '' } : {}) })}>
                      <option value="">—</option>
                      <option value="justified">Justifiée (exclue du calcul)</option>
                      <option value="unjustified">Non justifiée (0)</option>
                    </Select>
                  ) : (s.absence ? ABSENCE[s.absence] : '—')}
                </Td>
                <Td>{editable && r ? <Input value={r.comment} maxLength={200} onChange={(e) => set(s.enrollment_id, { comment: e.target.value })} /> : (s.comment ?? '')}</Td>
              </tr>
            );
          })}
        </Table>
      </Card>

      {!ctx.readOnly && (d.can.submit || d.can.validate || d.can.sendBack || d.can.reopen) && (
        <Card title="Circuit de la fiche">
          <p className="mb-3 text-sm text-slate-600">
            L'enseignant remet la fiche complète ; le préfet des études la valide (jamais celui qui l'a remise) ou la renvoie avec un motif.
            Une fiche validée est verrouillée ; sa réouverture est motivée et impossible tant qu'un bulletin publié couvre la période.
          </p>
          <div className="flex flex-wrap items-end gap-3">
            {d.can.submit && (
              <Button disabled={busy} onClick={() => act(() => post(`/school/grade-sheets/${d.sheet!.id}/submit`), () => 'Fiche remise au préfet des études.')}>
                Remettre la fiche
              </Button>
            )}
            {d.can.validate && (
              <Button disabled={busy} onClick={() => act(() => post(`/school/grade-sheets/${d.sheet!.id}/validate`), () => 'Fiche validée et verrouillée.')}>Valider</Button>
            )}
            {(d.can.sendBack || d.can.reopen) && (
              <>
                <Input className="max-w-sm" placeholder="Motif (obligatoire)" value={reason} onChange={(e) => setReason(e.target.value)} />
                {d.can.sendBack && <Button variant="secondary" disabled={busy || reason.trim().length < 3}
                  onClick={() => act(() => post(`/school/grade-sheets/${d.sheet!.id}/return`, { reason }), () => { setReason(''); return 'Fiche renvoyée à l’enseignant.'; })}>Renvoyer à l'enseignant</Button>}
                {d.can.reopen && <Button variant="danger" disabled={busy || reason.trim().length < 3}
                  onClick={() => act(() => post(`/school/grade-sheets/${d.sheet!.id}/reopen`, { reason }), () => { setReason(''); return 'Fiche rouverte : elle repasse en brouillon.'; }, 'warning')}>Rouvrir</Button>}
              </>
            )}
          </div>
          {status === 'submitted' && !d.can.validate && d.can.sendBack && <p className="mt-2 text-xs text-slate-500">Vous avez remis cette fiche : une autre personne doit la valider.</p>}
        </Card>
      )}

      {d.sheet && (
        <Card title="Historique" actions={!history && <Button variant="secondary" onClick={loadHistory}>Afficher</Button>}>
          {!history ? <p className="text-sm text-slate-500">Chaque modification de cote est conservée (avant / après, auteur, date).</p> : (
            <div className="space-y-4">
              <Table head={['Date', 'Étape', 'Par', 'Motif']}>
                {history.workflow.map((w, i) => (
                  <tr key={i}><Td>{fmtDate(w.at)}</Td><Td>{WF[w.action.split('.').pop()!] ?? w.action}</Td><Td>{w.actor ?? '—'}</Td><Td>{w.reason ?? ''}</Td></tr>
                ))}
              </Table>
              <Table head={['Date', 'Élève', 'Avant', 'Après', 'Par']}>
                {history.changes.map((h) => (
                  <tr key={h.id}>
                    <Td>{fmtDate(h.at)}</Td><Td>{fullName(h)}</Td>
                    <Td>{h.old_score == null && h.old_absence == null ? '—' : val(h.old_score, h.old_absence)}</Td>
                    <Td>{h.new_score == null && h.new_absence == null ? '—' : val(h.new_score, h.new_absence)}</Td>
                    <Td>{h.actor ?? '—'}</Td>
                  </tr>
                ))}
              </Table>
            </div>
          )}
        </Card>
      )}
    </>
  );
}

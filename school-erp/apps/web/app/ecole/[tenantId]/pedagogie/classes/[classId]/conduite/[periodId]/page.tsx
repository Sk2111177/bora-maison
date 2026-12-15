'use client';

import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Input, Select, Spinner, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { fullName, Pill } from '@/lib/academics';
import { CONDUCT, PERIOD_STATUS, periodTone } from '@/lib/pedagogy';
import { useSchool } from '@/lib/school';

interface ConductData {
  class: { id: string; name: string };
  period: { id: string; code: string; name: string; status: string };
  published: boolean;
  canEdit: boolean;
  students: { enrollment_id: string; matricule: string; last_name: string; post_name: string | null; first_name: string | null;
    conduct: string | null; absences: number | null; remark: string | null }[];
}
type Row = { conduct: string; absences: string; remark: string };

export default function ConductPage() {
  const { classId, periodId } = useParams<{ classId: string; periodId: string }>();
  const router = useRouter();
  const { ctx } = useSchool();
  const t = ctx.tenant.id;
  const [d, setD] = useState<ConductData | null>(null);
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<ConductData>(`/school/classes/${classId}/conduct/${periodId}`, { tenantId: t }).then((x) => {
      setD(x);
      setRows(Object.fromEntries(x.students.map((s) => [s.enrollment_id, { conduct: s.conduct ?? '', absences: s.absences == null ? '' : String(s.absences), remark: s.remark ?? '' }])));
    }).catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, [t, classId, periodId]);
  useEffect(load, [load]);

  if (!d) return msg ? <Alert>{msg.text}</Alert> : <Spinner />;
  const editable = d.canEdit && !ctx.readOnly;
  const set = (id: string, p: Partial<Row>) => setRows((x) => ({ ...x, [id]: { ...x[id], ...p } }));
  const invalid = Object.values(rows).some((r) => r.absences !== '' && !/^\d{1,3}$/.test(r.absences));

  async function save() {
    setMsg(null);
    setBusy(true);
    try {
      const entries = d!.students.map((s) => {
        const r = rows[s.enrollment_id];
        return { enrollmentId: s.enrollment_id, conduct: r.conduct || null, absences: r.absences === '' ? null : Number(r.absences), remark: r.remark.trim() || null };
      });
      const r = await api<{ changed: number }>(`/school/classes/${classId}/conduct/${periodId}`, { method: 'PUT', tenantId: t, body: { entries } });
      setMsg({ kind: 'success', text: `${r.changed} fiche(s) mise(s) à jour.` });
      load();
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div>
        <button onClick={() => router.back()} className="text-sm text-brand-700 hover:underline">← Retour</button>
        <h1 className="text-2xl font-semibold">Conduite et absences · {d.class.name} · {d.period.code}</h1>
        <div className="mt-1 flex gap-2">
          <Pill tone={periodTone(d.period.status)}>{PERIOD_STATUS[d.period.status]}</Pill>
          {d.published && <Pill tone="blue">Bulletin publié : figé</Pill>}
        </div>
      </div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <Card actions={editable && <Button disabled={busy || invalid} onClick={save}>Enregistrer</Button>}>
        <Table head={['Élève', 'Conduite', "Jours d'absence", 'Appréciation du titulaire']}>
          {d.students.map((s) => {
            const r = rows[s.enrollment_id];
            return (
              <tr key={s.enrollment_id}>
                <Td><div className="font-medium">{fullName(s)}</div><div className="text-xs text-slate-500">{s.matricule}</div></Td>
                <Td>
                  {editable ? (
                    <Select value={r.conduct} onChange={(e) => set(s.enrollment_id, { conduct: e.target.value })}>
                      <option value="">—</option>
                      {Object.entries(CONDUCT).map(([k, v]) => <option key={k} value={k}>{k} — {v}</option>)}
                    </Select>
                  ) : (s.conduct ? `${s.conduct} — ${CONDUCT[s.conduct]}` : '—')}
                </Td>
                <Td>{editable ? <Input className="w-20" inputMode="numeric" value={r.absences} onChange={(e) => set(s.enrollment_id, { absences: e.target.value })} /> : (s.absences ?? '—')}</Td>
                <Td>{editable ? <Input maxLength={300} value={r.remark} onChange={(e) => set(s.enrollment_id, { remark: e.target.value })} /> : (s.remark ?? '')}</Td>
              </tr>
            );
          })}
        </Table>
      </Card>
    </>
  );
}

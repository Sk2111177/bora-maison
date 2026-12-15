'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Field, Input, Select, Spinner, Table, Td } from '@/components/ui';
import { api, download } from '@/lib/api';
import { fmtDay } from '@/lib/academics';
import { money } from '@/lib/finance';
import { CATEGORY_LABELS, fmtQty, KIND_LABELS, type Movement } from '@/lib/stock';
import { useSchool } from '@/lib/school';

export default function StockJournalPage() {
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const [range, setRange] = useState({ from: '', to: '', kind: '' });
  const [d, setD] = useState<{ from: string; to: string; rows: Movement[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const qs = () => new URLSearchParams(Object.entries(range).filter(([, v]) => v)).toString();

  const load = useCallback(() => {
    api<{ from: string; to: string; rows: Movement[] }>(`/school/stock/movements?${qs()}`, { tenantId: t })
      .then((r) => { setD(r); setRange((x) => ({ ...x, from: x.from || r.from, to: x.to || r.to })); }).catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t]);
  useEffect(load, [load]);

  return (
    <>
      <div>
        <Link href={`/ecole/${t}/stocks`} className="text-sm text-brand-700 hover:underline">← Stocks</Link>
        <h1 className="mt-1 text-2xl font-semibold">Mouvements de stock</h1>
      </div>
      {error && <Alert>{error}</Alert>}
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Du"><Input type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></Field>
          <Field label="Au"><Input type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></Field>
          <Field label="Type">
            <Select value={range.kind} onChange={(e) => setRange({ ...range, kind: e.target.value })}>
              <option value="">Tous</option>
              {Object.entries(KIND_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          </Field>
          <Button onClick={load}>Afficher</Button>
          {can('school.stock.export') && <Button variant="secondary" onClick={() => download(`/school/stock/movements.csv?${qs()}`, t)}>Exporter (CSV)</Button>}
        </div>
      </Card>
      {!d ? <Spinner /> : (
        <Card title={`${d.rows.length} mouvement(s) du ${fmtDay(d.from)} au ${fmtDay(d.to)}`}>
          <Table head={['Date', 'Article', 'Mouvement', 'Quantité', 'Détails', 'Saisi par']}>
            {d.rows.map((m) => (
              <tr key={m.id} className={m.reversed_by_id ? 'text-slate-400' : ''}>
                <Td>{fmtDay(m.moved_on)}</Td>
                <Td><Link className="text-brand-700 hover:underline" href={`/ecole/${t}/stocks/${m.item_id}`}>{m.item_name}</Link></Td>
                <Td>{KIND_LABELS[m.kind]}<div className="text-xs text-slate-500">{CATEGORY_LABELS[m.category]}{m.reversed_by_id ? ' · annulé' : ''}</div></Td>
                <Td className="text-right tabular-nums">{Number(m.qty) > 0 ? '+' : ''}{fmtQty(m.qty)} {m.unit}</Td>
                <Td className="text-xs">{[m.party, m.reference, m.unit_cost ? money(m.unit_cost, m.currency!) : null, m.notes].filter(Boolean).join(' · ') || '—'}</Td>
                <Td className="text-xs">{m.created_by_name}</Td>
              </tr>
            ))}
          </Table>
          {d.rows.length === 0 && <p className="pt-3 text-sm text-slate-600">Aucun mouvement sur la période.</p>}
        </Card>
      )}
    </>
  );
}

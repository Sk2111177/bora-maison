'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Spinner, Table, Td } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { fmtDay, Pill } from '@/lib/academics';
import { COUNT_STATUS, type StockCount } from '@/lib/stock';
import { useSchool } from '@/lib/school';

export default function CountsPage() {
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const router = useRouter();
  const [list, setList] = useState<StockCount[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api<StockCount[]>('/school/stock/counts', { tenantId: t }).then(setList).catch((e) => setError(e.message));
  }, [t]);
  useEffect(load, [load]);

  async function start() {
    try {
      const r = await api<{ id: string }>('/school/stock/counts', { method: 'POST', tenantId: t, body: {} });
      router.push(`/ecole/${t}/stocks/inventaires/${r.id}`);
    } catch (e) { setError((e as Error).message); }
  }
  const open = list?.find((c) => c.status === 'draft');
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href={`/ecole/${t}/stocks`} className="text-sm text-brand-700 hover:underline">← Stocks</Link>
          <h1 className="mt-1 text-2xl font-semibold">Inventaires</h1>
        </div>
        {!ctx.readOnly && can('school.stock.count') && !open && <Button onClick={start}>Commencer un inventaire</Button>}
      </div>
      <p className="text-sm text-slate-600">L’économe compte les quantités réelles ; une autre personne (comptable, direction) valide. Les écarts deviennent des ajustements datés et tracés.</p>
      {error && <Alert>{error}</Alert>}
      {!list ? <Spinner /> : (
        <Card>
          {list.length === 0 ? <p className="text-sm text-slate-600">Aucun inventaire.</p> : (
            <Table head={['Date', 'Statut', 'Articles comptés', 'Ajustements', 'Compté par', 'Validé par']}>
              {list.map((c) => (
                <tr key={c.id}>
                  <Td><Link className="text-brand-700 hover:underline" href={`/ecole/${t}/stocks/inventaires/${c.id}`}>{fmtDay(c.counted_on)}</Link></Td>
                  <Td><Pill tone={c.status === 'validated' ? 'green' : c.status === 'draft' ? 'amber' : 'slate'}>{COUNT_STATUS[c.status]}</Pill></Td>
                  <Td>{c.lines}</Td>
                  <Td>{c.status === 'validated' ? c.adjustments : '—'}</Td>
                  <Td className="text-xs">{c.created_by_name}<div className="text-slate-500">{fmtDate(c.created_at)}</div></Td>
                  <Td className="text-xs">{c.validated_by_name ?? (c.cancel_reason ? `Annulé : ${c.cancel_reason}` : '—')}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      )}
    </>
  );
}

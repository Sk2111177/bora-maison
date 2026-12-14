'use client';

import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Spinner, Table, Td } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { useSchool } from '@/lib/school';

interface Entry { id: number; at: string; scope: string; action: string; entity_type: string | null; reason: string | null; details: Record<string, unknown>; ip: string | null; actor_name: string | null; actor_email: string | null }
const SCOPES: Record<string, string> = { tenant: 'École', platform: 'Plateforme', support: 'Support', system: 'Système', auth: 'Connexion' };

export default function AuditPage() {
  const { ctx } = useSchool();
  const [rows, setRows] = useState<Entry[] | null>(null);
  const [more, setMore] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (before?: number) => {
    try {
      const page = await api<Entry[]>(`/school/audit?limit=50${before ? `&before=${before}` : ''}`, { tenantId: ctx.tenant.id });
      setRows((prev) => (before ? [...(prev ?? []), ...page] : page));
      setMore(page.length === 50);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [ctx.tenant.id]);
  useEffect(() => { void load(); }, [load]);

  return (
    <>
      <h1 className="text-2xl font-semibold">Journal d'audit</h1>
      <p className="text-sm text-slate-600">Historique inaltérable de toutes les opérations, y compris les accès du support de la plateforme.</p>
      {error && <Alert>{error}</Alert>}
      <Card>
        {!rows ? <Spinner /> : (
          <Table head={['Date', 'Origine', 'Action', 'Auteur', 'Motif / détails']}>
            {rows.map((r) => (
              <tr key={r.id}>
                <Td className="whitespace-nowrap">{fmtDate(r.at)}</Td>
                <Td>{SCOPES[r.scope] ?? r.scope}</Td>
                <Td><code className="text-xs">{r.action}</code></Td>
                <Td>{r.actor_name ?? (r.scope === 'support' || r.scope === 'platform' ? 'Équipe plateforme' : '—')}</Td>
                <Td className="max-w-md">
                  {r.reason && <div className="font-medium">{r.reason}</div>}
                  <details><summary className="cursor-pointer text-xs text-slate-500">détails</summary><pre className="mt-1 overflow-x-auto whitespace-pre-wrap text-xs text-slate-600">{JSON.stringify(r.details, null, 2)}</pre></details>
                </Td>
              </tr>
            ))}
          </Table>
        )}
        {rows && more && <Button variant="secondary" className="mt-4" onClick={() => load(rows[rows.length - 1]?.id)}>Plus ancien</Button>}
      </Card>
    </>
  );
}

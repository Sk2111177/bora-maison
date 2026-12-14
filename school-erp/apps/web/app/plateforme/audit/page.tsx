'use client';

import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Select, Spinner, Table, Td } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';

export default function PlatformAudit() {
  const [rows, setRows] = useState<any[] | null>(null);
  const [scope, setScope] = useState('');
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async (before?: number) => {
    try {
      const qs = new URLSearchParams({ limit: '50', ...(scope ? { scope } : {}), ...(before ? { before: String(before) } : {}) });
      const page = await api<any[]>(`/platform/audit?${qs}`);
      setRows((prev) => (before ? [...(prev ?? []), ...page] : page));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [scope]);
  useEffect(() => { void load(); }, [load]);

  return (
    <>
      <h1 className="text-2xl font-semibold">Journal d'audit global</h1>
      {error && <Alert>{error}</Alert>}
      <Card actions={
        <Select value={scope} onChange={(e) => setScope(e.target.value)} className="max-w-xs">
          <option value="">Toutes origines</option><option value="platform">Plateforme</option><option value="support">Support</option>
          <option value="auth">Connexions</option><option value="tenant">Écoles</option><option value="system">Système</option>
        </Select>}>
        {!rows ? <Spinner /> : (
          <Table head={['Date', 'Origine', 'Établissement', 'Action', 'Auteur', 'IP', 'Motif / détails']}>
            {rows.map((r) => (
              <tr key={r.id}>
                <Td className="whitespace-nowrap">{fmtDate(r.at)}</Td>
                <Td>{r.scope}</Td>
                <Td>{r.tenant_name ?? '—'}</Td>
                <Td><code className="text-xs">{r.action}</code></Td>
                <Td>{r.actor_name ?? '—'}</Td>
                <Td className="text-xs">{r.ip ?? '—'}</Td>
                <Td className="max-w-sm">{r.reason && <div className="font-medium">{r.reason}</div>}<details><summary className="cursor-pointer text-xs text-slate-500">détails</summary><pre className="whitespace-pre-wrap text-xs">{JSON.stringify(r.details, null, 2)}</pre></details></Td>
              </tr>
            ))}
          </Table>
        )}
        {rows && rows.length > 0 && rows.length % 50 === 0 && <Button variant="secondary" className="mt-4" onClick={() => load(rows[rows.length - 1].id)}>Plus ancien</Button>}
      </Card>
    </>
  );
}

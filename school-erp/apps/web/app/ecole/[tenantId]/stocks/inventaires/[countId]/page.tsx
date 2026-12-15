'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Input, Spinner, Table, Td } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { fmtDay, Pill } from '@/lib/academics';
import { COUNT_STATUS, fmtQty, parseQty, type StockCount } from '@/lib/stock';
import { useSchool } from '@/lib/school';

interface Line { item_id: string; code: string; name: string; unit: string; category: string | null; system_qty: string; counted_qty: string | null }
interface Detail { count: StockCount & { created_by: string; cancelled_by_name: string | null; cancelled_at: string | null }; lines: Line[]; canValidate: boolean }

export default function CountPage() {
  const { countId } = useParams<{ countId: string }>();
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const [d, setD] = useState<Detail | null>(null);
  const [vals, setVals] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<Detail>(`/school/stock/counts/${countId}`, { tenantId: t }).then((r) => {
      setD(r);
      setVals(Object.fromEntries(r.lines.map((l) => [l.item_id, l.counted_qty == null ? '' : fmtQty(l.counted_qty).replace(/\s/g, '')])));
    }).catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, [t, countId]);
  useEffect(load, [load]);

  const invalid = Object.entries(vals).filter(([, v]) => v.trim() !== '' && parseQty(v, true) === null).map(([k]) => k);
  async function save() {
    setBusy(true); setMsg(null);
    try {
      const lines = Object.entries(vals).map(([itemId, v]) => ({ itemId, countedQty: v.trim() === '' ? null : parseQty(v, true) }));
      const r = await api<{ saved: number }>(`/school/stock/counts/${countId}/lines`, { method: 'PUT', tenantId: t, body: { lines } });
      setMsg({ kind: 'success', text: `${r.saved} article(s) compté(s) enregistré(s).` });
      load();
    } catch (e) { setMsg({ kind: 'error', text: (e as Error).message }); } finally { setBusy(false); }
  }
  async function act(path: string, ok: string, body?: object) {
    setMsg(null);
    try { await api(`/school/stock/counts/${countId}/${path}`, { method: 'POST', tenantId: t, body }); setMsg({ kind: 'success', text: ok }); load(); }
    catch (e) { setMsg({ kind: 'error', text: (e as Error).message }); }
  }

  if (!d) return msg ? <Alert>{msg.text}</Alert> : <Spinner />;
  const c = d.count;
  const draft = c.status === 'draft' && !ctx.readOnly;
  const editable = draft && can('school.stock.count');
  return (
    <>
      <div>
        <Link href={`/ecole/${t}/stocks/inventaires`} className="text-sm text-brand-700 hover:underline">← Inventaires</Link>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold">Inventaire du {fmtDay(c.counted_on)}</h1>
          <Pill tone={c.status === 'validated' ? 'green' : c.status === 'draft' ? 'amber' : 'slate'}>{COUNT_STATUS[c.status]}</Pill>
        </div>
        <p className="text-sm text-slate-600">
          Compté par {c.created_by_name}{c.validated_by_name ? ` · validé par ${c.validated_by_name} le ${fmtDate(c.validated_at)}` : ''}
          {c.status === 'cancelled' ? ` · annulé par ${c.cancelled_by_name} : ${c.cancel_reason}` : ''}
        </p>
      </div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {draft && <Alert kind="info">Saisissez la quantité réellement comptée pour chaque article vérifié (laissez vide un article non compté). À la validation, le stock théorique du moment est comparé au comptage et chaque écart devient un ajustement.</Alert>}
      <Card>
        <Table head={['Article', 'Stock théorique', 'Compté', 'Écart']}>
          {d.lines.map((l) => {
            const v = vals[l.item_id] ?? '';
            const n = v.trim() === '' ? null : parseQty(v, true);
            const diff = n === null ? null : Math.round((n - Number(l.system_qty)) * 1000) / 1000;
            return (
              <tr key={l.item_id}>
                <Td>{l.name}<div className="text-xs text-slate-500">{l.code}{l.category ? ` · ${l.category}` : ''}</div></Td>
                <Td className="text-right tabular-nums">{fmtQty(l.system_qty)} {l.unit}</Td>
                <Td className={editable ? '' : 'text-right'}>
                  {editable ? (
                    <Input inputMode="decimal" aria-label={`Quantité comptée ${l.name}`} value={v} onChange={(e) => setVals({ ...vals, [l.item_id]: e.target.value })}
                      className={invalid.includes(l.item_id) ? 'border-red-500' : ''} />
                  ) : <span className="tabular-nums">{fmtQty(l.counted_qty)}</span>}
                </Td>
                <Td className={`text-right tabular-nums ${diff ? (diff < 0 ? 'text-red-700' : 'text-emerald-700') : ''}`}>{diff === null ? '—' : `${diff > 0 ? '+' : ''}${fmtQty(diff)}`}</Td>
              </tr>
            );
          })}
        </Table>
      </Card>
      {draft && (
        <div className="flex flex-wrap gap-2">
          {editable && <Button onClick={save} disabled={busy || invalid.length > 0}>Enregistrer le comptage</Button>}
          {can('school.stock.validate') && (d.canValidate
            ? <Button variant="secondary" onClick={() => { if (window.confirm('Valider cet inventaire ? Les écarts seront enregistrés comme ajustements ; l’inventaire sera figé.')) void act('validate', 'Inventaire validé.'); }}>Valider l’inventaire</Button>
            : <span className="self-center text-sm text-slate-500">Vous avez saisi cet inventaire : une autre personne doit le valider.</span>)}
          {editable && <Button variant="danger" onClick={() => { const reason = window.prompt('Annuler cet inventaire ? Motif (obligatoire) :'); if (reason !== null) void act('cancel', 'Inventaire annulé.', { reason }); }}>Annuler l’inventaire</Button>}
        </div>
      )}
      {invalid.length > 0 && <Alert>Quantité invalide sur {invalid.length} ligne(s) (nombre positif, 3 décimales au plus).</Alert>}
    </>
  );
}

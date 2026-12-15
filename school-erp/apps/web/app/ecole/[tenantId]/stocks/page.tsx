'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, Card, Field, Input, Spinner, Table, Td } from '@/components/ui';
import { api, download } from '@/lib/api';
import { Pill } from '@/lib/academics';
import { money } from '@/lib/finance';
import { fmtQty, parseQty, type StockItem } from '@/lib/stock';
import { useSchool } from '@/lib/school';

export default function StockPage() {
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const base = `/ecole/${t}/stocks`;
  const [d, setD] = useState<{ items: StockItem[]; value: { currency: string; value: string; items: number }[]; alerts: number } | null>(null);
  const [all, setAll] = useState(false);
  const [q, setQ] = useState('');
  const [show, setShow] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [f, setF] = useState({ code: '', name: '', category: '', unit: 'pièce', minQty: '0' });

  const load = useCallback(() => {
    api<typeof d>(`/school/stock/items${all ? '?all=1' : ''}`, { tenantId: t }).then(setD).catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, [t, all]);
  useEffect(load, [load]);

  async function create(e: FormEvent) {
    e.preventDefault();
    const minQty = parseQty(f.minQty, true);
    if (minQty === null) return setMsg({ kind: 'error', text: 'Seuil d’alerte invalide.' });
    try {
      await api('/school/stock/items', { method: 'POST', tenantId: t, body: { code: f.code, name: f.name, category: f.category || null, unit: f.unit, minQty } });
      setMsg({ kind: 'success', text: `Article ${f.code.toUpperCase()} créé.` });
      setF({ code: '', name: '', category: f.category, unit: f.unit, minQty: '0' });
      setShow(false);
      load();
    } catch (err) { setMsg({ kind: 'error', text: (err as Error).message }); }
  }

  const w = !ctx.readOnly;
  const items = (d?.items ?? []).filter((i) => !q || `${i.code} ${i.name} ${i.category ?? ''}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Stocks</h1>
        <div className="flex flex-wrap gap-2">
          <Link href={`${base}/mouvements`} className="rounded-lg px-3 py-2 text-sm ring-1 ring-slate-300 hover:bg-slate-50">Mouvements</Link>
          <Link href={`${base}/inventaires`} className="rounded-lg px-3 py-2 text-sm ring-1 ring-slate-300 hover:bg-slate-50">Inventaires</Link>
          {can('school.stock.export') && <Button variant="secondary" onClick={() => download('/school/stock/items.csv', t)}>Exporter (CSV)</Button>}
          {w && can('school.stock.manage') && <Button onClick={() => setShow(!show)}>Nouvel article</Button>}
        </div>
      </div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {show && (
        <Card title="Nouvel article">
          <form onSubmit={create} className="grid gap-3 sm:grid-cols-5">
            <Field label="Code"><Input required maxLength={20} placeholder="CRAIE" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} /></Field>
            <div className="sm:col-span-2"><Field label="Désignation"><Input required minLength={2} maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field></div>
            <Field label="Catégorie"><Input maxLength={60} placeholder="Fournitures" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} /></Field>
            <Field label="Unité"><Input required maxLength={20} value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} /></Field>
            <Field label="Seuil d’alerte" hint="0 = pas d’alerte"><Input inputMode="decimal" value={f.minQty} onChange={(e) => setF({ ...f, minQty: e.target.value })} /></Field>
            <div className="flex items-end sm:col-span-4"><Button type="submit">Créer</Button></div>
          </form>
        </Card>
      )}
      {!d ? <Spinner /> : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Card><div className="text-sm text-slate-500">Articles suivis</div><div className="mt-1 text-3xl font-semibold">{d.items.filter((i) => i.is_active).length}</div></Card>
            <Card><div className="text-sm text-slate-500">Sous le seuil d’alerte</div><div className={`mt-1 text-3xl font-semibold ${d.alerts ? 'text-amber-700' : ''}`}>{d.alerts}</div></Card>
            <Card>
              <div className="text-sm text-slate-500">Valeur estimée (dernier prix d’achat)</div>
              {d.value.length === 0 ? <div className="mt-1 text-slate-500">—</div> : d.value.map((v) => <div key={v.currency} className="mt-1 text-xl font-semibold">{money(v.value, v.currency)}</div>)}
              <div className="text-xs text-slate-500">Par devise, jamais additionnées.</div>
            </Card>
          </div>
          <Card>
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <Input placeholder="Rechercher un article…" value={q} onChange={(e) => setQ(e.target.value)} />
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Inclure les articles désactivés</label>
            </div>
            <Table head={['Code', 'Article', 'Catégorie', 'Stock', 'Seuil', 'Dernier coût', '']}>
              {items.map((i) => (
                <tr key={i.id} className={i.is_active ? '' : 'text-slate-400'}>
                  <Td className="font-mono">{i.code}</Td>
                  <Td><Link href={`${base}/${i.id}`} className="text-brand-700 hover:underline">{i.name}</Link></Td>
                  <Td>{i.category ?? '—'}</Td>
                  <Td className="text-right tabular-nums font-medium">{fmtQty(i.qty)} {i.unit}</Td>
                  <Td className="text-right tabular-nums">{Number(i.min_qty) > 0 ? fmtQty(i.min_qty) : '—'}</Td>
                  <Td className="text-right">{i.last_cost ? money(i.last_cost, i.last_cost_currency!) : '—'}</Td>
                  <Td>{!i.is_active ? <Pill>Désactivé</Pill> : i.below_min ? <Pill tone="amber">Stock bas</Pill> : null}</Td>
                </tr>
              ))}
            </Table>
            {items.length === 0 && <p className="pt-3 text-sm text-slate-600">Aucun article.</p>}
          </Card>
        </>
      )}
    </>
  );
}

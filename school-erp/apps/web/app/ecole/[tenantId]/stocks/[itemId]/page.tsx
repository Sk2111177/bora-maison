'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, Card, Field, Input, Select, Spinner, Table, Td } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { fmtDay, newRef, Pill } from '@/lib/academics';
import { money, parseAmount } from '@/lib/finance';
import { CATEGORY_LABELS, fmtQty, IN_CATEGORIES, KIND_LABELS, OUT_CATEGORIES, parseQty, type Movement, type StockItem } from '@/lib/stock';
import { useSchool } from '@/lib/school';

export default function StockItemPage() {
  const { itemId } = useParams<{ itemId: string }>();
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const w = !ctx.readOnly;
  const [d, setD] = useState<{ item: StockItem; movements: Movement[] } | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [kind, setKind] = useState<'in' | 'out'>('out');
  const [f, setF] = useState({ category: 'issue', qty: '', movedOn: '', unitCost: '', currency: 'USD', party: '', reference: '', notes: '' });
  const [ref, setRef] = useState(newRef());
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<{ item: StockItem; movements: Movement[] }>(`/school/stock/items/${itemId}`, { tenantId: t }).then(setD).catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, [t, itemId]);
  useEffect(load, [load]);

  function switchKind(k: 'in' | 'out') {
    setKind(k);
    setF({ ...f, category: k === 'in' ? 'purchase' : 'issue', unitCost: '' });
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    const qty = parseQty(f.qty);
    if (qty === null) return setMsg({ kind: 'error', text: 'Quantité invalide (nombre positif, 3 décimales au plus).' });
    let unitCost: number | null = null;
    if (kind === 'in' && f.unitCost.trim()) {
      const a = parseAmount(f.unitCost);
      if (!a) return setMsg({ kind: 'error', text: 'Coût unitaire invalide.' });
      unitCost = Number(a);
    }
    setBusy(true);
    try {
      const r = await api<Movement>('/school/stock/movements', {
        method: 'POST', tenantId: t,
        body: {
          itemId, kind, category: f.category, qty, movedOn: f.movedOn || undefined,
          unitCost, currency: unitCost !== null ? f.currency : null,
          party: f.party || null, reference: f.reference || null, notes: f.notes || null, clientRef: ref,
        },
      });
      setMsg({ kind: 'success', text: `${KIND_LABELS[kind]} enregistrée. Stock : ${fmtQty(r.qty_after)} ${d?.item.unit ?? ''}.` });
      setF({ ...f, qty: '', party: kind === 'out' ? f.party : '', reference: '', notes: '', unitCost: '' });
      setRef(newRef());
      load();
    } catch (err) { setMsg({ kind: 'error', text: (err as Error).message }); } finally { setBusy(false); }
  }

  async function reverse(m: Movement) {
    const reason = window.prompt(`Annuler ce mouvement (${KIND_LABELS[m.kind]} de ${fmtQty(m.qty.replace('-', ''))} ${m.unit}) ?\n\nUn mouvement inverse sera enregistré. Motif (obligatoire) :`);
    if (reason === null) return;
    try {
      await api(`/school/stock/movements/${m.id}/reverse`, { method: 'POST', tenantId: t, body: { reason } });
      setMsg({ kind: 'success', text: 'Mouvement annulé.' });
      load();
    } catch (err) { setMsg({ kind: 'error', text: (err as Error).message }); }
  }

  async function edit(patch: Record<string, unknown>, ok: string) {
    try {
      await api(`/school/stock/items/${itemId}`, { method: 'PATCH', tenantId: t, body: patch });
      setMsg({ kind: 'success', text: ok });
      load();
    } catch (err) { setMsg({ kind: 'error', text: (err as Error).message }); }
  }

  if (!d) return msg ? <Alert>{msg.text}</Alert> : <Spinner />;
  const i = d.item;
  const canMove = w && can('school.stock.move') && i.is_active;
  return (
    <>
      <div>
        <Link href={`/ecole/${t}/stocks`} className="text-sm text-brand-700 hover:underline">← Stocks</Link>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold">{i.name}</h1>
          <span className="font-mono text-sm text-slate-500">{i.code}</span>
          {!i.is_active && <Pill>Désactivé</Pill>}
          {i.is_active && i.below_min && <Pill tone="amber">Stock bas</Pill>}
        </div>
      </div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <div className="grid gap-4 sm:grid-cols-3">
        <Card><div className="text-sm text-slate-500">En stock</div><div className="mt-1 text-3xl font-semibold">{fmtQty(i.qty)} <span className="text-base font-normal">{i.unit}</span></div></Card>
        <Card>
          <div className="text-sm text-slate-500">Seuil d’alerte</div>
          <div className="mt-1 text-3xl font-semibold">{Number(i.min_qty) > 0 ? fmtQty(i.min_qty) : '—'}</div>
          {w && can('school.stock.manage') && (
            <button className="text-xs text-brand-700 hover:underline" onClick={() => {
              const v = window.prompt('Nouveau seuil d’alerte (0 = aucune alerte) :', fmtQty(i.min_qty).replace(/\s/g, ''));
              if (v === null) return;
              const n = parseQty(v, true);
              if (n === null) return setMsg({ kind: 'error', text: 'Seuil invalide.' });
              void edit({ minQty: n }, 'Seuil modifié.');
            }}>Modifier</button>
          )}
        </Card>
        <Card>
          <div className="text-sm text-slate-500">Dernier coût d’achat</div>
          <div className="mt-1 text-xl font-semibold">{i.last_cost ? money(i.last_cost, i.last_cost_currency!) : '—'}</div>
          {i.last_cost_on && <div className="text-xs text-slate-500">le {fmtDay(i.last_cost_on)}</div>}
          {w && can('school.stock.manage') && (
            <button className="mt-1 text-xs text-slate-600 hover:underline" onClick={() => edit({ isActive: !i.is_active }, i.is_active ? 'Article désactivé.' : 'Article réactivé.')}>
              {i.is_active ? 'Désactiver l’article' : 'Réactiver l’article'}
            </button>
          )}
        </Card>
      </div>

      {canMove && (
        <Card title="Enregistrer un mouvement">
          <div className="mb-3 flex rounded-lg ring-1 ring-slate-300 sm:w-fit">
            <button onClick={() => switchKind('in')} className={`rounded-l-lg px-4 py-1.5 text-sm ${kind === 'in' ? 'bg-brand-600 text-white' : ''}`}>Entrée</button>
            <button onClick={() => switchKind('out')} className={`rounded-r-lg px-4 py-1.5 text-sm ${kind === 'out' ? 'bg-brand-600 text-white' : ''}`}>Sortie</button>
          </div>
          <form onSubmit={submit} className="grid gap-3 sm:grid-cols-4">
            <Field label="Motif">
              <Select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
                {(kind === 'in' ? IN_CATEGORIES : OUT_CATEGORIES).map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
              </Select>
            </Field>
            <Field label={`Quantité (${i.unit})`}><Input required inputMode="decimal" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} /></Field>
            <Field label="Date" hint="Vide = aujourd’hui"><Input type="date" value={f.movedOn} onChange={(e) => setF({ ...f, movedOn: e.target.value })} /></Field>
            <Field label={kind === 'in' ? 'Fournisseur / donateur' : 'Remis à (classe, service, personne)'}>
              <Input required={kind === 'out' && f.category === 'issue'} maxLength={160} value={f.party} onChange={(e) => setF({ ...f, party: e.target.value })} />
            </Field>
            {kind === 'in' && (
              <>
                <Field label="Coût unitaire (facultatif)"><Input inputMode="decimal" value={f.unitCost} onChange={(e) => setF({ ...f, unitCost: e.target.value })} /></Field>
                <Field label="Devise"><Select value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}><option>USD</option><option>CDF</option></Select></Field>
              </>
            )}
            <Field label="Référence (bon, facture)"><Input maxLength={80} value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
            <Field label={kind === 'out' && f.category === 'loss' ? 'Motif de la perte (obligatoire)' : 'Note'}>
              <Input required={kind === 'out' && f.category === 'loss'} maxLength={500} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
            </Field>
            <div className="flex items-end sm:col-span-4"><Button type="submit" disabled={busy}>Enregistrer {kind === 'in' ? 'l’entrée' : 'la sortie'}</Button></div>
          </form>
          <p className="mt-2 text-xs text-slate-500">Une sortie supérieure au stock est refusée. Un mouvement ne se modifie ni ne se supprime : il s’annule (motif) par une autre personne.</p>
        </Card>
      )}

      <Card title="Mouvements">
        {d.movements.length === 0 ? <p className="text-sm text-slate-600">Aucun mouvement.</p> : (
          <Table head={['Date', 'Mouvement', 'Quantité', 'Stock après', 'Détails', 'Saisi par', '']}>
            {d.movements.map((m) => (
              <tr key={m.id} className={m.reversed_by_id ? 'text-slate-400' : ''}>
                <Td>{fmtDay(m.moved_on)}</Td>
                <Td>{KIND_LABELS[m.kind]}<div className="text-xs text-slate-500">{CATEGORY_LABELS[m.category]}</div></Td>
                <Td className={`text-right tabular-nums font-medium ${Number(m.qty) < 0 ? 'text-red-700' : 'text-emerald-700'}`}>{Number(m.qty) > 0 ? '+' : ''}{fmtQty(m.qty)}</Td>
                <Td className="text-right tabular-nums">{fmtQty(m.qty_after)}</Td>
                <Td>
                  <div className="text-xs">{[m.party, m.reference, m.unit_cost ? `${money(m.unit_cost, m.currency!)} / ${m.unit}` : null, m.notes].filter(Boolean).join(' · ') || '—'}</div>
                  {m.reversed_by_id && <div className="text-xs text-red-700">Annulé par {m.reversed_by_name} : {m.reversal_reason}</div>}
                </Td>
                <Td><div className="text-xs">{m.created_by_name}</div><div className="text-xs text-slate-500">{fmtDate(m.created_at)}</div></Td>
                <Td>
                  {w && can('school.stock.validate') && (m.kind === 'in' || m.kind === 'out') && !m.reversed_by_id && (
                    <button className="text-xs text-red-700 hover:underline" onClick={() => reverse(m)}>Annuler</button>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}

'use client';

export interface StockItem {
  id: string; code: string; name: string; category: string | null; unit: string; min_qty: string; is_active: boolean; notes: string | null;
  qty: string; below_min: boolean; last_cost: string | null; last_cost_currency: string | null; last_cost_on: string | null; last_move_on: string | null;
}
export interface Movement {
  id: string; item_id: string; item_code: string; item_name: string; unit: string; moved_on: string; kind: 'in' | 'out' | 'adjust' | 'reversal';
  category: string; qty: string; qty_after: string; unit_cost: string | null; currency: string | null; party: string | null; reference: string | null;
  notes: string | null; count_id: string | null; reversal_of: string | null; created_by: string; created_by_name: string | null; created_at: string;
  reversed_by_id: string | null; reversed_at: string | null; reversal_reason: string | null; reversed_by_name: string | null;
}
export interface StockCount {
  id: string; counted_on: string; notes: string | null; status: 'draft' | 'validated' | 'cancelled'; created_at: string;
  created_by_name: string | null; validated_at: string | null; validated_by_name: string | null; cancel_reason: string | null; lines: number; adjustments: number;
}

export const KIND_LABELS: Record<string, string> = { in: 'Entrée', out: 'Sortie', adjust: 'Ajustement', reversal: 'Annulation' };
export const CATEGORY_LABELS: Record<string, string> = {
  purchase: 'Achat', donation: 'Don', return: 'Retour', issue: 'Remise / distribution', loss: 'Perte, casse', other: 'Autre',
  inventory: 'Écart d’inventaire', reversal: 'Annulation',
};
export const IN_CATEGORIES = ['purchase', 'donation', 'return', 'other'];
export const OUT_CATEGORIES = ['issue', 'loss', 'other'];
export const COUNT_STATUS: Record<string, string> = { draft: 'En cours', validated: 'Validé', cancelled: 'Annulé' };

/** "18.500" → "18,5" */
export function fmtQty(v: string | number | null | undefined) {
  if (v == null || v === '') return '—';
  return Number(v).toLocaleString('fr-FR', { maximumFractionDigits: 3 });
}

/** Saisie d'une quantité (virgule acceptée, 3 décimales au plus) ; null si invalide. */
export function parseQty(s: string, allowZero = false): number | null {
  const t = s.trim().replace(/\s/g, '').replace(',', '.');
  if (!/^\d{1,10}(\.\d{1,3})?$/.test(t)) return null;
  const n = Number(t);
  return n > 0 || (allowZero && n === 0) ? n : null;
}

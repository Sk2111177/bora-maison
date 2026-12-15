'use client';

import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import QRCode from 'qrcode';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Spinner } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { fmtDay, fullName, Pill } from '@/lib/academics';
import { fmtRate, METHODS, money, type Payment } from '@/lib/finance';
import { useSchool } from '@/lib/school';

export default function ReceiptPage() {
  return <Suspense fallback={<Spinner />}><Receipt /></Suspense>;
}

function Receipt() {
  const { paymentId } = useParams<{ paymentId: string }>();
  const isNew = useSearchParams().get('nouveau') === '1';
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const [p, setP] = useState<Payment | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [copy, setCopy] = useState<'ORIGINAL' | 'DUPLICATA' | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  const load = useCallback(() => {
    api<Payment>(`/school/payments/${paymentId}`, { tenantId: t }).then(setP).catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, [t, paymentId]);
  useEffect(load, [load]);
  useEffect(() => {
    if (!p) return;
    const url = `${window.location.origin}/verifier/${p.verify_token}`;
    QRCode.toDataURL(url, { margin: 1, width: 240, errorCorrectionLevel: 'M' }).then(setQr).catch(() => setQr(null));
  }, [p]);

  /** Le serveur compte les impressions : la première est l'ORIGINAL, les suivantes des DUPLICATA. */
  async function print() {
    setMsg(null);
    try {
      const r = await api<Payment>(`/school/payments/${paymentId}/print`, { method: 'POST', tenantId: t });
      setP(r);
      setCopy(r.copy ?? null);
      setTimeout(() => window.print(), 100);
    } catch (e) { setMsg({ kind: 'error', text: (e as Error).message }); }
  }

  async function cancel() {
    const reason = window.prompt("Annuler ce paiement ?\n\nLe reçu restera visible avec la mention ANNULÉ et le solde de l'élève sera rétabli.\nMotif (obligatoire) :");
    if (reason === null) return;
    try {
      await api(`/school/payments/${paymentId}/cancel`, { method: 'POST', tenantId: t, body: { reason } });
      setMsg({ kind: 'success', text: 'Paiement annulé.' });
      load();
    } catch (e) { setMsg({ kind: 'error', text: (e as Error).message }); }
  }

  if (!p) return msg ? <Alert>{msg.text}</Alert> : <Spinner />;
  const cancelled = p.status === 'cancelled';
  const canPrint = !ctx.readOnly;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-semibold">Reçu n° {p.receipt_no}</h1>
          {cancelled ? <Pill tone="red">Annulé</Pill> : <Pill tone="green">Valide</Pill>}
        </div>
        <div className="flex flex-wrap gap-2">
          {canPrint && <Button onClick={print}>{p.print_count === 0 ? 'Imprimer le reçu' : 'Imprimer un duplicata'}</Button>}
          {can('school.payments.create') && !ctx.readOnly && <Link href={`/ecole/${t}/finances/encaisser`} className="rounded-lg px-4 py-2 text-sm ring-1 ring-slate-300 hover:bg-slate-50">Nouvel encaissement</Link>}
          {can('school.payments.cancel') && !ctx.readOnly && !cancelled && <Button variant="danger" onClick={cancel}>Annuler le paiement</Button>}
        </div>
      </div>
      {isNew && !msg && p.print_count === 0 && <div className="print:hidden"><Alert kind="success">Paiement enregistré. Imprimez le reçu et remettez-le au parent.</Alert></div>}
      {msg && <div className="print:hidden"><Alert kind={msg.kind}>{msg.text}</Alert></div>}
      <p className="text-sm text-slate-500 print:hidden">Impressions : {p.print_count} · Encaissé par {p.cashier ?? '—'} le {fmtDate(p.created_at)}
        {p.offline_captured_at && <> · saisi hors ligne le {fmtDate(p.offline_captured_at)}, enregistré à la synchronisation</>}</p>

      <Card className="relative mx-auto max-w-2xl print:max-w-none print:shadow-none print:ring-0">
        {cancelled && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="-rotate-12 rounded border-4 border-red-600 px-6 py-2 text-5xl font-bold tracking-widest text-red-600 opacity-60">ANNULÉ</span>
          </div>
        )}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <div className="text-lg font-semibold">{p.school_name}</div>
            {p.school_address && <div className="text-sm text-slate-600">{p.school_address}</div>}
            {p.school_phone && <div className="text-sm text-slate-600">Tél. {p.school_phone}</div>}
          </div>
          <div className="text-right">
            <div className="text-sm uppercase tracking-wide text-slate-500">Reçu de paiement</div>
            <div className="font-mono text-lg font-semibold">{p.receipt_no}</div>
            {copy && <div className={`mt-1 inline-block rounded px-2 py-0.5 text-xs font-bold ${copy === 'ORIGINAL' ? 'bg-slate-900 text-white' : 'ring-1 ring-slate-900'}`}>{copy}</div>}
          </div>
        </div>

        <dl className="grid grid-cols-1 gap-x-6 gap-y-2 py-4 text-sm sm:grid-cols-2 print:grid-cols-2">
          <div><dt className="text-slate-500">Élève</dt><dd className="font-medium">{fullName(p)}</dd></div>
          <div><dt className="text-slate-500">Matricule / classe</dt><dd className="font-medium">{p.matricule}{p.class_name ? ` — ${p.class_name}` : ''}</dd></div>
          <div><dt className="text-slate-500">Date du paiement</dt><dd className="font-medium">{fmtDay(p.paid_on)}</dd></div>
          <div><dt className="text-slate-500">Mode</dt><dd className="font-medium">{METHODS[p.method]}{p.reference ? ` — réf. ${p.reference}` : ''}</dd></div>
          {p.payer_name && <div><dt className="text-slate-500">Versé par</dt><dd className="font-medium">{p.payer_name}</dd></div>}
        </dl>

        <div className="rounded-lg bg-slate-50 p-4 text-center ring-1 ring-slate-200 print:bg-white">
          <div className="text-sm text-slate-500">Montant reçu</div>
          <div className="text-3xl font-bold">{money(p.amount, p.currency)}</div>
          {p.fx_usd_cdf && (
            <div className="mt-1 text-xs text-slate-600">
              Taux appliqué : 1 USD = {fmtRate(p.fx_usd_cdf)} CDF ({p.fx_rate_source}, {fmtDay(p.fx_rate_date)})
              {p.currency !== p.reference_currency && <> · contre-valeur {money(p.amount_reference, p.reference_currency)}</>}
            </div>
          )}
        </div>

        <table className="mt-4 w-full text-sm">
          <thead><tr className="border-b border-slate-200 text-left text-slate-500"><th className="py-2 font-medium">Affecté à</th><th className="py-2 text-right font-medium">Montant</th><th className="py-2 text-right font-medium">Reste dû</th></tr></thead>
          <tbody>
            {p.allocations.map((a) => (
              <tr key={a.charge_id} className="border-b border-slate-100">
                <td className="py-2">{a.label}</td>
                <td className="py-2 text-right">{money(a.applied_amount, a.charge_currency)}{a.charge_currency !== p.currency && <span className="block text-xs text-slate-500">payé {money(a.amount, p.currency)}</span>}</td>
                <td className="py-2 text-right">{money(a.balance_now, a.charge_currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-1 text-xs text-slate-500">« Reste dû » : situation à la date d'impression.</p>

        {cancelled && <Alert>Paiement annulé le {fmtDate(p.cancelled_at)} par {p.cancelled_by_name ?? '—'}. Motif : {p.cancel_reason}</Alert>}

        <div className="mt-6 flex items-end justify-between gap-4">
          <div className="text-xs text-slate-600">
            <div>Caissier : {p.cashier ?? '—'}</div>
            <div className="mt-8 border-t border-slate-400 pt-1">Signature et cachet</div>
          </div>
          <div className="text-center">
            {qr && <img src={qr} alt="QR code de vérification du reçu" className="h-28 w-28" />}
            <div className="max-w-[9rem] text-[10px] leading-tight text-slate-500">Scannez pour vérifier l'authenticité de ce reçu</div>
          </div>
        </div>
      </Card>
    </>
  );
}

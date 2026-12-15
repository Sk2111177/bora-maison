'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { Alert, Button, Card, Spinner } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { fmtDay, fullName, Pill } from '@/lib/academics';
import { fmtRate, METHODS, money, type Payment } from '@/lib/finance';
import { useSchool } from '@/lib/school';

/** Reçu consulté par le parent : copie en ligne, vérifiable par QR code (ce n'est pas l'original papier). */
export default function ParentReceiptPage() {
  const { studentId, paymentId } = useParams<{ studentId: string; paymentId: string }>();
  const { ctx } = useSchool();
  const t = ctx.tenant.id;
  const [p, setP] = useState<Payment | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Payment>(`/school/portal/children/${studentId}/payments/${paymentId}`, { tenantId: t }).then(setP).catch((e) => setError(e.message));
  }, [t, studentId, paymentId]);
  useEffect(() => {
    if (!p) return;
    QRCode.toDataURL(`${window.location.origin}/verifier/${p.verify_token}`, { margin: 1, width: 240, errorCorrectionLevel: 'M' }).then(setQr).catch(() => setQr(null));
  }, [p]);
  if (error) return <Alert>{error}</Alert>;
  if (!p) return <Spinner />;
  const cancelled = p.status === 'cancelled';
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div>
          <Link href={`/ecole/${t}/parent/${studentId}?tab=frais`} className="text-sm text-brand-700 hover:underline">← Frais et paiements</Link>
          <h1 className="mt-1 flex items-center gap-3 text-2xl font-semibold">Reçu n° {p.receipt_no} {cancelled ? <Pill tone="red">Annulé</Pill> : <Pill tone="green">Valide</Pill>}</h1>
        </div>
        <Button variant="secondary" onClick={() => window.print()}>Imprimer cette copie</Button>
      </div>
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
          </div>
          <div className="text-right">
            <div className="text-sm uppercase tracking-wide text-slate-500">Reçu de paiement</div>
            <div className="font-mono text-lg font-semibold">{p.receipt_no}</div>
            <div className="mt-1 inline-block rounded px-2 py-0.5 text-xs font-bold ring-1 ring-slate-500">COPIE EN LIGNE</div>
          </div>
        </div>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-2 py-4 text-sm sm:grid-cols-2 print:grid-cols-2">
          <div><dt className="text-slate-500">Élève</dt><dd className="font-medium">{fullName(p)}</dd></div>
          <div><dt className="text-slate-500">Matricule / classe</dt><dd className="font-medium">{p.matricule}{p.class_name ? ` — ${p.class_name}` : ''}</dd></div>
          <div><dt className="text-slate-500">Date du paiement</dt><dd className="font-medium">{fmtDay(p.paid_on)}</dd></div>
          <div><dt className="text-slate-500">Mode</dt><dd className="font-medium">{METHODS[p.method]}{p.reference ? ` — réf. ${p.reference}` : ''}</dd></div>
        </dl>
        <div className="rounded-lg bg-slate-50 p-4 text-center ring-1 ring-slate-200 print:bg-white">
          <div className="text-sm text-slate-500">Montant reçu</div>
          <div className="text-3xl font-bold">{money(p.amount, p.currency)}</div>
          {p.fx_usd_cdf && <div className="mt-1 text-xs text-slate-600">Taux appliqué : 1 USD = {fmtRate(p.fx_usd_cdf)} CDF ({fmtDay(p.fx_rate_date)})</div>}
        </div>
        <table className="mt-4 w-full text-sm">
          <thead><tr className="border-b border-slate-200 text-left text-slate-500"><th className="py-2 font-medium">Affecté à</th><th className="py-2 text-right font-medium">Montant</th></tr></thead>
          <tbody>
            {p.allocations.map((a) => (
              <tr key={a.charge_id} className="border-b border-slate-100"><td className="py-2">{a.label}</td><td className="py-2 text-right">{money(a.applied_amount, a.charge_currency)}</td></tr>
            ))}
          </tbody>
        </table>
        {cancelled && <div className="mt-3"><Alert>Paiement annulé le {fmtDate(p.cancelled_at)}. Motif : {p.cancel_reason}</Alert></div>}
        <div className="mt-6 flex justify-end">
          <div className="text-center">
            {qr && <img src={qr} alt="QR code de vérification du reçu" className="h-28 w-28" />}
            <div className="max-w-[9rem] text-[10px] leading-tight text-slate-500">Scannez pour vérifier l'authenticité de ce reçu</div>
          </div>
        </div>
      </Card>
    </>
  );
}

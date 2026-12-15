'use client';

import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Alert, Card, Spinner } from '@/components/ui';
import { fmtDate } from '@/lib/api';
import { fmtDay } from '@/lib/academics';
import { money } from '@/lib/finance';

interface Verified {
  school_name: string; receipt_no: string; paid_on: string; amount: string; currency: string;
  student: string; status: 'valid' | 'cancelled'; cancelled_at: string | null;
}

/**
 * Page publique ouverte par le QR code d'un reçu : aucune connexion requise,
 * seules les informations imprimées sur le reçu sont confirmées.
 */
export default function VerifyReceipt() {
  const { token } = useParams<{ token: string }>();
  const [r, setR] = useState<Verified | null | 'notfound'>(null);
  useEffect(() => {
    fetch(`/api/v1/public/receipts/${encodeURIComponent(token)}`, { cache: 'no-store' })
      .then(async (res) => setR(res.ok ? await res.json() : 'notfound'))
      .catch(() => setR('notfound'));
  }, [token]);

  return (
    <main className="mx-auto max-w-md space-y-4 p-6">
      <div className="flex items-center gap-2 font-semibold"><img src="/icon.svg" alt="" className="h-7 w-7" /> Vérification d'un reçu</div>
      {r === null ? <Spinner /> : r === 'notfound' ? (
        <Alert>Ce reçu est inconnu. Il ne provient pas de notre système ou le lien est incomplet : ne l'acceptez pas comme preuve de paiement.</Alert>
      ) : (
        <>
          {r.status === 'valid'
            ? <Alert kind="success">Reçu authentique et valide.</Alert>
            : <Alert>Reçu authentique mais <strong>ANNULÉ</strong>{r.cancelled_at ? ` le ${fmtDate(r.cancelled_at)}` : ''} : il ne vaut plus preuve de paiement.</Alert>}
          <Card>
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between gap-4"><dt className="text-slate-500">Établissement</dt><dd className="text-right font-medium">{r.school_name}</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-slate-500">N° de reçu</dt><dd className="font-mono font-medium">{r.receipt_no}</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-slate-500">Date</dt><dd className="font-medium">{fmtDay(r.paid_on)}</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-slate-500">Élève</dt><dd className="font-medium">{r.student}</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-slate-500">Montant</dt><dd className="text-lg font-semibold">{money(r.amount, r.currency)}</dd></div>
            </dl>
          </Card>
          <p className="text-xs text-slate-500">Comparez ces informations avec le reçu papier. Toute différence signale un document modifié.</p>
        </>
      )}
    </main>
  );
}

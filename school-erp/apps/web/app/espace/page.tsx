'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { TopBar } from '@/components/shell';
import { Alert, Card, Spinner, StatusBadge } from '@/components/ui';
import { useSession } from '@/lib/session';

/** Sélection de l'espace : une école dont je suis membre, ou l'administration centrale. */
export default function EspacePage() {
  const { me, loading } = useSession();
  const router = useRouter();
  useEffect(() => {
    if (!loading && !me) router.replace('/login');
  }, [loading, me, router]);
  if (!me) return <Spinner />;

  return (
    <>
      <TopBar />
      <main className="mx-auto max-w-4xl space-y-6 p-4 sm:p-8">
        <h1 className="text-2xl font-semibold">Bonjour {me.user.fullName}</h1>
        {me.platform.roles.length > 0 && (
          <Card title="Administration centrale">
            {me.platform.accessible ? (
              <Link href="/plateforme" className="font-medium text-brand-700 hover:underline">Ouvrir l'administration de la plateforme →</Link>
            ) : (
              <Alert kind="warning">
                L'authentification multifacteur est obligatoire pour l'administration centrale.{' '}
                <Link href="/compte" className="font-medium underline">Activez-la dans votre compte</Link>, puis reconnectez-vous.
              </Alert>
            )}
            <p className="mt-2 text-sm text-slate-500">Rôles : {me.platform.roles.map((r) => r.name).join(', ')}</p>
          </Card>
        )}
        <Card title="Mes établissements">
          {me.tenants.length === 0 ? (
            <p className="text-sm text-slate-500">Vous n'êtes membre d'aucun établissement.</p>
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2">
              {me.tenants.map((t) => (
                <li key={t.id}>
                  <Link href={`/ecole/${t.id}`} className="flex items-center gap-3 rounded-lg p-4 ring-1 ring-slate-200 transition hover:bg-brand-50 hover:ring-brand-200">
                    {t.logo_url ? <img src={t.logo_url} alt="" className="h-10 w-10 rounded object-cover" /> : <div className="flex h-10 w-10 items-center justify-center rounded bg-brand-100 font-semibold text-brand-700">{t.name[0]}</div>}
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{t.name}</div>
                      <div className="text-xs text-slate-500">Devise principale : {t.base_currency}</div>
                    </div>
                    <StatusBadge status={t.status} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </main>
    </>
  );
}

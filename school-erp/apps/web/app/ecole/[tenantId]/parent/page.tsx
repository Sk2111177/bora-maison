'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { Alert, Card, Spinner } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { Pill } from '@/lib/academics';
import { money } from '@/lib/finance';
import { type Child, type PortalAnnouncement } from '@/lib/parents';
import { useSchool } from '@/lib/school';

export default function ParentHome() {
  return <Suspense fallback={<Spinner />}><Home /></Suspense>;
}

function Home() {
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const tab = useSearchParams().get('tab') === 'communiques' ? 'communiques' : 'enfants';
  const [kids, setKids] = useState<Child[] | null>(null);
  const [ann, setAnn] = useState<PortalAnnouncement[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!can('school.portal.access')) return;
    api<Child[]>('/school/portal/children', { tenantId: t }).then(setKids).catch((e) => setError(e.message));
    api<PortalAnnouncement[]>('/school/portal/announcements', { tenantId: t }).then(setAnn).catch(() => setAnn([]));
  }, [t, can]);

  if (!can('school.portal.access')) return <Alert>Cet espace est réservé aux parents.</Alert>;
  const tabCls = (on: boolean) => `rounded-lg px-3 py-1.5 text-sm ${on ? 'bg-brand-600 text-white' : 'ring-1 ring-slate-300 hover:bg-slate-50'}`;
  return (
    <>
      <div>
        <h1 className="text-2xl font-semibold">Espace parent</h1>
        <p className="text-sm text-slate-600">Vous voyez uniquement les enfants dont vous êtes responsable auprès de {ctx.tenant.name}.</p>
      </div>
      <div className="flex gap-2">
        <Link href={`/ecole/${t}/parent`} className={tabCls(tab === 'enfants')}>Mes enfants</Link>
        <Link href={`/ecole/${t}/parent?tab=communiques`} className={tabCls(tab === 'communiques')}>Communiqués{ann && ann.length ? ` (${ann.length})` : ''}</Link>
      </div>
      {error && <Alert>{error}</Alert>}
      {tab === 'enfants' ? (
        !kids ? <Spinner /> : kids.length === 0 ? (
          <Card><p className="text-sm text-slate-600">Aucun enfant n’est rattaché à votre compte. Adressez-vous au secrétariat de l’école.</p></Card>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {kids.map((k) => (
              <Link key={k.id} href={`/ecole/${t}/parent/${k.id}`} className="block rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-200 hover:ring-brand-300">
                <div className="text-lg font-semibold">{k.name}</div>
                <div className="text-sm text-slate-600">Matricule {k.matricule}{k.class_name ? ` · ${k.class_name} (${k.year_name})` : ''}</div>
                <div className="mt-3 flex flex-wrap gap-2 text-sm">
                  {Object.keys(k.balances).length === 0
                    ? <Pill tone="green">Aucun montant dû</Pill>
                    : Object.entries(k.balances).map(([c, v]) => <Pill key={c} tone="amber">Reste à payer : {money(v, c)}</Pill>)}
                  {k.reportCount > 0 && <Pill tone="blue">{k.reportCount} bulletin(s)</Pill>}
                </div>
              </Link>
            ))}
          </div>
        )
      ) : (
        !ann ? <Spinner /> : ann.length === 0 ? <Card><p className="text-sm text-slate-600">Aucun communiqué.</p></Card> : (
          <div className="space-y-3">
            {ann.map((a) => (
              <Card key={a.id}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="font-semibold">{a.title}</h2>
                  <span className="text-xs text-slate-500">{fmtDate(a.published_at)}{a.class_name ? ` · classe ${a.class_name}` : ''}</span>
                </div>
                <p className="mt-2 whitespace-pre-line text-sm text-slate-700">{a.body}</p>
              </Card>
            ))}
          </div>
        )
      )}
    </>
  );
}

'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, StatusBadge, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { useSchool } from '@/lib/school';

interface Stats {
  year: { id: string; name: string; status: string } | null;
  totals: { enrolled: number; girls: number; boys: number; withdrawn: number; new_students: number; classes: number } | null;
  byLevel: { level: string; cycle: string; girls: number; boys: number }[];
}

// Palette catégorielle validée (contrôle daltonisme) : emplacement 1 = filles, 2 = garçons.
const GIRLS = '#257de0';
const BOYS = '#f47230';

const UPCOMING = [
  ['Phase 8', 'Mode hors ligne, synchronisation, déploiement'],
];

export default function SchoolDashboard() {
  const { ctx, can } = useSchool();
  const t = ctx.tenant.id;
  const [stats, setStats] = useState<Stats | null>(null);
  const router = useRouter();
  // Un parent (sans accès à la gestion) arrive directement dans son espace.
  const parentOnly = can('school.portal.access') && !can('school.students.read');
  useEffect(() => { if (parentOnly) router.replace(`/ecole/${t}/parent`); }, [parentOnly, router, t]);
  useEffect(() => {
    if (can('school.enrollments.read')) api<Stats>('/school/stats/enrollment', { tenantId: t }).then(setStats).catch(() => undefined);
  }, [t, can]);

  const tot = stats?.totals;
  const levels = (stats?.byLevel ?? []).filter((l) => l.girls + l.boys > 0);
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">{ctx.tenant.name}</h1>
        <StatusBadge status={ctx.tenant.status} />
        {stats?.year && <span className="text-sm text-slate-500">Année en cours : <strong>{stats.year.name}</strong></span>}
      </div>

      {can('school.enrollments.read') && stats && !stats.year && (
        <Card><p className="text-sm text-slate-600">Aucune année scolaire en cours. {can('school.years.create') && <Link className="text-brand-700 underline" href={`/ecole/${t}/annees`}>Créer l'année scolaire</Link>}</p></Card>
      )}

      {tot && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card><div className="text-sm text-slate-500">Élèves inscrits</div><div className="mt-1 text-3xl font-semibold">{tot.enrolled}</div><div className="text-xs text-slate-500">{tot.new_students} nouvelle(s) inscription(s)</div></Card>
          <Card><div className="text-sm text-slate-500">Filles / Garçons</div><div className="mt-1 text-3xl font-semibold">{tot.girls} / {tot.boys}</div>
            <div className="text-xs text-slate-500">{tot.enrolled ? `${Math.round((tot.girls / tot.enrolled) * 100)} % de filles` : '—'}</div></Card>
          <Card><div className="text-sm text-slate-500">Classes</div><div className="mt-1 text-3xl font-semibold">{tot.classes}</div></Card>
          <Card><div className="text-sm text-slate-500">Départs en cours d'année</div><div className="mt-1 text-3xl font-semibold">{tot.withdrawn}</div></Card>
        </div>
      )}

      {levels.length > 0 && (
        <Card title={`Effectifs par niveau — ${stats!.year!.name}`}>
          <div className="h-72" role="img" aria-label="Effectifs par niveau, filles et garçons">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={levels} margin={{ top: 8, right: 8, bottom: 0, left: -16 }} barCategoryGap="30%">
                <CartesianGrid vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="level" tick={{ fontSize: 12, fill: '#475569' }} tickLine={false} axisLine={{ stroke: '#cbd5e1' }} interval={0} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#475569' }} tickLine={false} axisLine={false} />
                <Tooltip cursor={{ fill: '#f1f5f9' }} contentStyle={{ borderRadius: 8, fontSize: 13 }} />
                <Legend wrapperStyle={{ fontSize: 13 }} iconType="square" />
                <Bar dataKey="girls" name="Filles" stackId="g" fill={GIRLS} stroke="#fff" strokeWidth={2} maxBarSize={48} />
                <Bar dataKey="boys" name="Garçons" stackId="g" fill={BOYS} stroke="#fff" strokeWidth={2} radius={[4, 4, 0, 0]} maxBarSize={48} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <details className="mt-4">
            <summary className="cursor-pointer text-sm text-brand-700">Voir le tableau des effectifs</summary>
            <div className="mt-3">
              <Table head={['Niveau', 'Filles', 'Garçons', 'Total']}>
                {levels.map((l) => (
                  <tr key={l.level}><Td>{l.level}</Td><Td>{l.girls}</Td><Td>{l.boys}</Td><Td className="font-medium">{l.girls + l.boys}</Td></tr>
                ))}
              </Table>
            </div>
          </details>
        </Card>
      )}

      <Card title="Modules">
        <p className="mb-3 text-sm text-slate-600">Version actuelle : <strong>Phase 7</strong> — établissement, utilisateurs, rôles, audit, export, années scolaires, classes, élèves, responsables, inscriptions, frais scolaires, paiements, reçus, taux USD/CDF, comptabilité en partie double, caisses, dépenses, états comptables, personnel et paie, cours et maxima, saisie et validation des cotes, bulletins et palmarès, espace parents, notifications, communiqués, stocks et inventaires. Les modules suivants seront livrés et validés phase par phase :</p>
        <ul className="divide-y divide-slate-100 text-sm">
          {UPCOMING.map(([p, d]) => (
            <li key={p} className="flex gap-3 py-2"><span className="w-20 shrink-0 font-medium text-slate-500">{p}</span><span className="text-slate-700">{d}</span><span className="ml-auto shrink-0 text-xs text-slate-400">non disponible</span></li>
          ))}
        </ul>
      </Card>
    </>
  );
}

'use client';

import { Card, StatusBadge } from '@/components/ui';
import { useSchool } from '@/lib/school';

const UPCOMING = [
  ['Phase 2', 'Élèves, inscriptions, classes et années scolaires'],
  ['Phase 3', 'Frais scolaires, paiements, reçus, multidevise USD/CDF'],
  ['Phase 4', 'Comptabilité en partie double, caisses, dépenses, rapports'],
  ['Phase 5', 'Ressources humaines et paie'],
  ['Phase 6', 'Gestion pédagogique et bulletins'],
  ['Phase 7', 'Espace parents, notifications, stocks'],
  ['Phase 8', 'Mode hors ligne, synchronisation, déploiement'],
];

export default function SchoolDashboard() {
  const { ctx } = useSchool();
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">{ctx.tenant.name}</h1>
        <StatusBadge status={ctx.tenant.status} />
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Card><div className="text-sm text-slate-500">Devise principale</div><div className="mt-1 text-2xl font-semibold">{ctx.tenant.base_currency}</div></Card>
        <Card><div className="text-sm text-slate-500">Mes rôles</div><div className="mt-1 font-medium">{ctx.roles.map((r) => r.name).join(', ') || '—'}</div></Card>
        <Card><div className="text-sm text-slate-500">Mes permissions</div><div className="mt-1 text-2xl font-semibold">{ctx.permissions.length}</div></Card>
      </div>
      <Card title="Modules">
        <p className="mb-3 text-sm text-slate-600">Version actuelle : <strong>Phase 1</strong> — établissement, utilisateurs, rôles, permissions, audit et export. Les modules suivants seront livrés et validés phase par phase :</p>
        <ul className="divide-y divide-slate-100 text-sm">
          {UPCOMING.map(([p, d]) => (
            <li key={p} className="flex gap-3 py-2"><span className="w-20 shrink-0 font-medium text-slate-500">{p}</span><span className="text-slate-700">{d}</span><span className="ml-auto shrink-0 text-xs text-slate-400">non disponible</span></li>
          ))}
        </ul>
      </Card>
    </>
  );
}

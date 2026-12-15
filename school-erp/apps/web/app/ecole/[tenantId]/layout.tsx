'use client';

import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { AppShell } from '@/components/shell';
import { Alert, Spinner } from '@/components/ui';
import { api, STATUS_LABELS } from '@/lib/api';
import { SchoolCtx, type SchoolContext } from '@/lib/school';

export default function SchoolLayout({ children }: { children: ReactNode }) {
  const { tenantId } = useParams<{ tenantId: string }>();
  const [ctx, setCtx] = useState<SchoolContext | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api<SchoolContext>('/school/context', { tenantId }).then(setCtx).catch((e) => setError(e.message));
  }, [tenantId]);
  useEffect(load, [load]);

  if (error) return <div className="mx-auto max-w-lg p-8"><Alert>{error}</Alert></div>;
  if (!ctx) return <Spinner />;
  const can = (p: string) => ctx.permissions.includes(p);
  const base = `/ecole/${tenantId}`;
  const nav = [
    { href: base, label: 'Tableau de bord' },
    can('school.students.read') && { href: `${base}/eleves`, label: 'Élèves' },
    can('school.classes.read') && { href: `${base}/classes`, label: 'Classes' },
    can('school.years.read') && { href: `${base}/annees`, label: 'Années et niveaux' },
    can('school.pedagogy.read') && (can('school.pedagogy.manage') || can('school.grades.read')) && { href: `${base}/pedagogie`, label: 'Pédagogie' },
    can('school.grades.enter') && { href: `${base}/notes`, label: 'Mes cours' },
    can('school.reports.read') && { href: `${base}/bulletins`, label: 'Bulletins' },
    can('school.payments.read') && { href: `${base}/finances`, label: 'Finances' },
    can('school.payments.create') && { href: `${base}/finances/encaisser`, label: 'Encaisser' },
    can('school.payments.read') && { href: `${base}/finances/journal`, label: 'Journal de caisse' },
    can('school.payments.read') && { href: `${base}/finances/impayes`, label: 'Impayés' },
    can('school.fees.read') && { href: `${base}/finances/tarifs`, label: 'Frais et tarifs' },
    can('school.rates.read') && { href: `${base}/finances/taux`, label: 'Taux USD/CDF' },
    can('school.treasury.read') && { href: `${base}/tresorerie`, label: 'Trésorerie' },
    can('school.expenses.read') && { href: `${base}/depenses`, label: 'Dépenses' },
    can('school.accounting.read') && { href: `${base}/comptabilite`, label: 'Comptabilité' },
    can('school.hr.read') && { href: `${base}/personnel`, label: 'Personnel' },
    can('school.payroll.read') && { href: `${base}/paie`, label: 'Paie' },
    can('school.profile.read') && { href: `${base}/parametres`, label: 'Établissement' },
    can('school.users.read') && { href: `${base}/utilisateurs`, label: 'Utilisateurs' },
    can('school.roles.read') && { href: `${base}/roles`, label: 'Rôles et permissions' },
    can('school.audit.read') && { href: `${base}/audit`, label: "Journal d'audit" },
  ].filter(Boolean) as { href: string; label: string }[];

  const banner = ctx.support ? (
    <Alert kind="warning">Accès support de la plateforme — <strong>lecture seule</strong>. Chaque consultation est enregistrée dans le journal de l'établissement.</Alert>
  ) : ctx.readOnly ? (
    <Alert kind="warning">Abonnement « {STATUS_LABELS[ctx.tenant.status]} » : les données restent consultables et exportables, mais aucune modification n'est possible.</Alert>
  ) : null;

  return (
    <SchoolCtx.Provider value={{ ctx, can, reload: load }}>
      <AppShell title={ctx.tenant.name} subtitle={ctx.roles.map((r) => r.name).join(', ') || (ctx.support ? 'Support plateforme' : '')} nav={nav} banner={banner}>
        {children}
      </AppShell>
    </SchoolCtx.Provider>
  );
}

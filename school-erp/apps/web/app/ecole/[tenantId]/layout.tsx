'use client';

import Link from 'next/link';
import { useParams, usePathname } from 'next/navigation';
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
  // Compteur de notifications non lues, rafraîchi à chaque changement de page.
  const pathname = usePathname();
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    if (!ctx || ctx.support) return;
    api<{ unread: number }>('/school/notifications?limit=1', { tenantId }).then((r) => setUnread(r.unread)).catch(() => undefined);
  }, [ctx, tenantId, pathname]);

  if (error) return <div className="mx-auto max-w-lg p-8"><Alert>{error}</Alert></div>;
  if (!ctx) return <Spinner />;
  if (ctx.mfaBlocked) {
    return (
      <div className="mx-auto max-w-lg space-y-4 p-8">
        <Alert kind="warning">
          <strong>{ctx.tenant.name}</strong> exige l'authentification multifacteur pour les comptes qui gèrent l'argent,
          la paie, les utilisateurs ou qui valident des opérations. Activez-la dans votre compte, puis revenez.
        </Alert>
        <Link href="/compte" className="inline-block rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white">Activer la MFA</Link>
      </div>
    );
  }
  const can = (p: string) => ctx.permissions.includes(p);
  const base = `/ecole/${tenantId}`;
  const parentOnly = can('school.portal.access') && !can('school.students.read');
  const nav = [
    !parentOnly && { href: base, label: 'Tableau de bord' },
    can('school.portal.access') && { href: `${base}/parent`, label: 'Mes enfants' },
    !ctx.support && { href: `${base}/notifications`, label: unread ? `Notifications (${unread})` : 'Notifications' },
    can('school.announcements.read') && { href: `${base}/communiques`, label: 'Communiqués' },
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
    can('school.stock.read') && { href: `${base}/stocks`, label: 'Stocks' },
    (can('school.payments.create') || can('school.stock.move')) && { href: '/hors-ligne', label: 'Saisie hors ligne' },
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

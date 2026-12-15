'use client';

import { useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { AppShell } from '@/components/shell';
import { Spinner } from '@/components/ui';
import { useSession } from '@/lib/session';

export default function PlatformLayout({ children }: { children: ReactNode }) {
  const { me, loading } = useSession();
  const router = useRouter();
  useEffect(() => {
    if (!loading && (!me || !me.platform.accessible)) router.replace(me ? '/espace' : '/login');
  }, [loading, me, router]);
  if (!me?.platform.accessible) return <Spinner />;
  const nav = [
    { href: '/plateforme', label: 'Établissements' },
    { href: '/plateforme/audit', label: "Journal d'audit" },
    { href: '/plateforme/equipe', label: 'Équipe plateforme' },
  ];
  return <AppShell title="Administration centrale" subtitle={me.platform.roles.map((r) => r.name).join(', ')} nav={nav}>{children}</AppShell>;
}

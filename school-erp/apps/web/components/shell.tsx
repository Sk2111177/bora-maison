'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { offlineSupported, pendingCount, purgeUser } from '@/lib/offline';
import { useSession } from '@/lib/session';

export function TopBar({ title, children }: { title?: string; children?: ReactNode }) {
  const { me, refresh } = useSession();
  const router = useRouter();
  async function logout() {
    // Les données hors ligne de l'utilisateur (liste chiffrée, opérations) sont effacées de l'appareil.
    if (me && offlineSupported()) {
      const pending = await pendingCount(me.user.id).catch(() => 0);
      if (pending && !window.confirm(`${pending} opération(s) saisie(s) hors ligne n'ont pas encore été envoyées. Se déconnecter les effacera de cet appareil : elles ne seront jamais enregistrées. Continuer ?`)) return;
      await purgeUser(me.user.id).catch(() => undefined);
    }
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
    await refresh();
    router.replace('/login');
  }
  return (
    <header className="print:hidden sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-slate-200 bg-white/95 px-4 backdrop-blur">
      {children}
      <Link href="/espace" className="flex items-center gap-2 font-semibold">
        <img src="/icon.svg" alt="" className="h-7 w-7" />
        <span className="hidden sm:inline">{title ?? 'School ERP'}</span>
      </Link>
      <div className="ml-auto flex items-center gap-3 text-sm">
        {me && <Link href="/compte" className="hidden text-slate-600 hover:text-slate-900 sm:inline">{me.user.fullName}</Link>}
        <button onClick={logout} className="rounded-lg px-3 py-1.5 text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50">Déconnexion</button>
      </div>
    </header>
  );
}

export interface NavItem { href: string; label: string }

export function AppShell({ title, subtitle, nav, banner, children }: { title: string; subtitle?: string; nav: NavItem[]; banner?: ReactNode; children: ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const matches = (href: string) => pathname === href || (href.split('/').length > 3 && pathname.startsWith(`${href}/`));
  // Seule l'entrée la plus précise est active (« Finances » ne s'allume pas sur « Journal de caisse »).
  const best = nav.filter((n) => matches(n.href)).sort((a, b) => b.href.length - a.href.length)[0]?.href;
  const active = (href: string) => href === best;
  return (
    <div className="min-h-screen">
      <TopBar title={title}>
        <button className="rounded p-1.5 ring-1 ring-slate-200 md:hidden" onClick={() => setOpen(!open)} aria-label="Menu">☰</button>
      </TopBar>
      <div className="flex">
        <nav className={`${open ? 'block' : 'hidden'} print:hidden fixed inset-x-0 top-14 z-10 border-b border-slate-200 bg-white p-3 md:sticky md:block md:h-[calc(100vh-3.5rem)] md:w-60 md:border-b-0 md:border-r`}>
          <div className="mb-3 px-3">
            <div className="truncate font-semibold">{title}</div>
            {subtitle && <div className="text-xs text-slate-500">{subtitle}</div>}
          </div>
          <ul className="space-y-1">
            {nav.map((n) => (
              <li key={n.href}>
                <Link href={n.href} onClick={() => setOpen(false)} className={`block rounded-lg px-3 py-2 text-sm ${active(n.href) ? 'bg-brand-50 font-medium text-brand-700' : 'text-slate-700 hover:bg-slate-50'}`}>{n.label}</Link>
              </li>
            ))}
          </ul>
        </nav>
        <main className="min-w-0 flex-1 space-y-6 p-4 sm:p-8 print:p-0">
          {banner}
          {children}
        </main>
      </div>
    </div>
  );
}

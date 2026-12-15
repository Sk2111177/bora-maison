'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';

/** Enregistre le service worker (production) et signale la perte de connexion. */
export function Pwa() {
  const pathname = usePathname();
  const [online, setOnline] = useState(true);
  useEffect(() => {
    if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') {
      navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    }
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  if (online || pathname.startsWith('/hors-ligne')) return null;
  return (
    <div role="status" className="print:hidden fixed inset-x-0 bottom-0 z-50 flex flex-wrap items-center justify-center gap-2 bg-amber-100 px-4 py-2 text-sm text-amber-900 ring-1 ring-amber-300">
      <span>Vous êtes hors ligne : les pages ne peuvent pas charger de données.</span>
      <Link href="/hors-ligne" className="font-medium underline">Saisie hors ligne</Link>
    </div>
  );
}

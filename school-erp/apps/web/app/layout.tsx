import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { Pwa } from '@/components/pwa';
import { SessionProvider } from '@/lib/session';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'School ERP', template: '%s · School ERP' },
  description: 'Gestion scolaire multi-établissements',
  applicationName: 'School ERP',
  appleWebApp: { capable: true, title: 'School ERP', statusBarStyle: 'default' },
  icons: { icon: '/icon.svg', apple: '/icon-192.png' },
};

export const viewport: Viewport = {
  themeColor: '#1b5fd9',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fr">
      <body>
        <SessionProvider>{children}</SessionProvider>
        <Pwa />
      </body>
    </html>
  );
}

import type { MetadataRoute } from 'next';

/** Manifeste PWA (installation). Service worker : public/sw.js ; saisie hors ligne : /hors-ligne. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'School ERP — Gestion scolaire',
    short_name: 'School ERP',
    description: 'Gestion scolaire multi-établissements et multidevise',
    start_url: '/espace',
    display: 'standalone',
    background_color: '#f8fafc',
    theme_color: '#1b5fd9',
    lang: 'fr',
    icons: [
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [{ name: 'Saisie hors ligne', url: '/hors-ligne' }],
  };
}

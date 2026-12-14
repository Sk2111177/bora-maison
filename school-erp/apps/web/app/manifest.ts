import type { MetadataRoute } from 'next';

/** Manifeste PWA (installation). Le mode hors ligne et la synchronisation
 *  sont prévus en Phase 8 : aucun service worker n'est encore enregistré. */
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
    icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
  };
}

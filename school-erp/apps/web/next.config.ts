import path from 'node:path';
import type { NextConfig } from 'next';

const api = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';

/**
 * Le navigateur ne parle qu'au serveur Next.js (même origine) : les appels
 * /api/* sont relayés vers l'API NestJS. Le cookie de session reste donc
 * « first-party », httpOnly et SameSite, sans CORS.
 */
const dev = process.env.NODE_ENV !== 'production';
/**
 * Politique de sécurité du contenu : tout vient de la même origine (l'API
 * est relayée par /api). Les logos d'école sont des URL https. Next.js
 * injecte des scripts en ligne : 'unsafe-inline' reste nécessaire pour les
 * scripts (pas de nonce par requête) ; 'unsafe-eval' seulement en dév.
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  `connect-src 'self'${dev ? ' ws:' : ''}`,
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const securityHeaders = [
  { key: 'Content-Security-Policy', value: csp },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

const nextConfig: NextConfig = {
  output: 'standalone',
  // Monorepo (workspaces npm) : tracer les dépendances depuis la racine.
  outputFileTracingRoot: path.join(import.meta.dirname, '../..'),
  poweredByHeader: false,
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${api}/api/:path*` }];
  },
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      // Le service worker doit toujours être revalidé (mise à jour de l'application).
      { source: '/sw.js', headers: [{ key: 'Cache-Control', value: 'no-cache, max-age=0' }] },
    ];
  },
};

export default nextConfig;

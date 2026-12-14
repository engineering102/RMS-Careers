import type { MetadataRoute } from 'next';

// Web App Manifest, served at /manifest.webmanifest. Makes the public site installable as a PWA.
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'RMS Careers',
    short_name: 'RMS Careers',
    description:
      'A six-month career readiness program, run with partner colleges.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#f9f8f5',
    theme_color: '#181716',
    categories: ['education'],
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
    ],
    shortcuts: [
      { name: 'How It Works', url: '/#program' },
      { name: 'Partner With RMS', url: '/#partner' }
    ]
  };
}

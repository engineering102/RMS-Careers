import type { NextConfig } from 'next';
import { buildSecurityHeaders } from './security-headers';

const nextConfig: NextConfig = {
  transpilePackages: ['@rms/db'],
  devIndicators: false,
  images: {
    dangerouslyAllowSVG: true,
    contentDispositionType: 'attachment',
    contentSecurityPolicy: "default-src 'self'; script-src 'none'; sandbox;",
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'avatars.githubusercontent.com',
        search: ''
      }
    ]
  },
  // Programs, Students (/learn) and Resources (/curriculum) were retired from the public site.
  // Temporary redirects so old links, bookmarks and installed-PWA shortcuts land on the homepage.
  async redirects() {
    return ['/programs', '/programs/:path*', '/learn', '/learn/:path*', '/curriculum'].map((source) => ({
      source,
      destination: '/',
      permanent: false
    }));
  },
  async headers() {
    return [
      { source: '/:path*', headers: buildSecurityHeaders({ isDev: process.env.NODE_ENV === 'development' }) },
      { source: '/sw.js', headers: [{ key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' }] }
    ];
  }
};

export default nextConfig;

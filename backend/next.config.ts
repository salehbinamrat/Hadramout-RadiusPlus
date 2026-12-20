import type { NextConfig } from 'next'
import path from 'path'
import { buildApiCorsHeaders } from './src/lib/cors-policy'

const nextConfig: NextConfig = {
  output: 'standalone',
  images: { unoptimized: true },
  // Node.js-only packages used in API routes
  serverExternalPackages: ['pdfkit', 'node-routeros', 'iconv-lite', 'source-map-support', 'ssh2', 'cpu-features', 'sshcrypto'],
  // Fix workspace root detection issue in pnpm monorepo
  turbopack: {
    root: path.resolve(__dirname, '..'),
  },
  experimental: {
    workerThreads: false,
    cpus: 1,
  },
  productionBrowserSourceMaps: false,
  poweredByHeader: false,
  compress: true,
  async rewrites() {
    return {
      beforeFiles: [{ source: '/uploads/:path*', destination: '/api/uploads/:path*' }],
      afterFiles: [], fallback: [],
    }
  },
  // CORS — explicit trusted origin (never '*' with Access-Control-Allow-Credentials: true)
  async headers() {
    return [
      {
        source: '/api/:path*',
        headers: buildApiCorsHeaders(),
      },
    ]
  },
}

export default nextConfig

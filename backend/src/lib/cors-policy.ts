/**
 * Safe CORS Configuration Policy
 * Hadramout RADIUS — P0 Security Hardening
 *
 * Eliminates the invalid/insecure combination of
 * `Access-Control-Allow-Origin: '*'` + `Access-Control-Allow-Credentials: 'true'`.
 */

export interface CorsHeaderEntry {
  key: string;
  value: string;
}

export function resolveAllowedOrigin(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = (env.ALLOWED_ORIGINS || env.CORS_ALLOWED_ORIGIN || '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== '*');

  if (explicit.length > 0) {
    return explicit[0];
  }

  const nextAuthUrl = (env.NEXTAUTH_URL || '').trim();
  if (nextAuthUrl) {
    try {
      return new URL(nextAuthUrl).origin;
    } catch {
      // fall through
    }
  }

  return 'http://localhost:3000';
}

export function buildApiCorsHeaders(env: NodeJS.ProcessEnv = process.env): CorsHeaderEntry[] {
  const allowedOrigin = resolveAllowedOrigin(env);
  return [
    { key: 'Access-Control-Allow-Origin', value: allowedOrigin },
    { key: 'Vary', value: 'Origin' },
    { key: 'Access-Control-Allow-Methods', value: 'GET,POST,PUT,DELETE,PATCH,OPTIONS' },
    { key: 'Access-Control-Allow-Headers', value: 'Content-Type, Authorization, x-cron-secret, x-requested-with' },
    { key: 'Access-Control-Allow-Credentials', value: 'true' },
    { key: 'Cache-Control', value: 'no-store, no-cache, must-revalidate' },
  ];
}

import { extractPortalToken } from './portal-cookie';

// Native clients send a bearer token. Browser clients must opt in on each
// same-origin fetch, including login. Never use another portal as fallback.
export const portalHeader = 'x-hadramout-agent';
export const portalMarker = 'portal';

export function agentLoginChannel(request: Request): 'web' | 'native' | null {
  const headers = request.headers;
  if (headers.has(portalHeader)) {
    return headers.get(portalHeader) === portalMarker &&
      headers.get('sec-fetch-site') === 'same-origin' &&
      !headers.has('authorization') ? 'web' : null;
  }
  // Older browsers must refresh the portal before signing in. A browser
  // form POST must not turn into a native sign-in that sets a cookie.
  if (headers.has('sec-fetch-site') || headers.has('origin')) return null;
  return 'native';
}

export function agentRequestToken(request: Request) {
  const { headers } = request;
  if (!headers.has(portalHeader)) {
    const bearer = headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
    return bearer ? { token: bearer, web: false, binding: null } : null;
  }
  if (headers.has('authorization') || headers.get('sec-fetch-site') !== 'same-origin') return null;
  const token = extractPortalToken('agent', headers);
  if (!token) return null;
  const marker = headers.get(portalHeader);
  // Only a minimal, read-only identity response can initialize a new tab.
  if (marker === portalMarker && request.method === 'GET') {
    const url = new URL(request.url);
    if (url.pathname === '/api/agent/dashboard' && url.searchParams.get('view') === 'identity') {
      return { token, web: true, binding: null };
    }
  }
  return marker && /^[a-f0-9-]{36}$/.test(marker)
    ? { token, web: true, binding: marker } : null;
}

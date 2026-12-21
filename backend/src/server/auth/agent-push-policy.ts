// Accept public Web Push services used by supported browsers only. Validate
// at delivery as well so old rows never become arbitrary outbound requests.
const providers = new Set([
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
]);

export function agentPushEndpoint(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 500 || /[\\\s#]/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.port && !url.username && !url.password &&
      url.pathname.length > 1 && url.href === value &&
      (providers.has(url.hostname) || url.hostname.endsWith('.notify.windows.com'));
  } catch {
    return false;
  }
}

export function agentPushKeys(keys: { auth?: unknown; p256dh?: unknown } | undefined) {
  return typeof keys?.auth === 'string' && /^[\w-]{22}(?:==)?$/.test(keys.auth) &&
    typeof keys.p256dh === 'string' && /^[\w-]{87}=?$/.test(keys.p256dh);
}

import 'server-only';

/** Fiber integration intentionally disabled in this distribution; keep legacy callers buildable. */
export async function getGenieACSCredentials(): Promise<{ host: string; username: string; password: string } | null> {
  return null;
}

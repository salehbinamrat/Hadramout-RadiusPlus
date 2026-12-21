// The JWT stays in an HttpOnly cookie. This per-tab identifier only binds
// requests to the session that supplied the currently rendered account.
let binding: string | null = null;
let generation = 0;
export const agentExpired = 'hadramout-agent-expired';
export const agentChannel = 'hadramout-agent-session';
export const agentIdentity = '/api/agent/dashboard?view=identity';
export const getAgentBinding = () => binding;
export const agentGeneration = () => generation;
export const agentPortalHeaders = () => ({ 'X-Hadramout-Agent': binding ?? 'unbound' });

export function bindAgentSession(value: string) {
  if (!/^[a-f0-9-]{36}$/.test(value) || (binding && binding !== value)) return false;
  binding = value;
  return true;
}

export function clearAgentSession(notifyTabs = false) {
  binding = null;
  generation++;
  if (notifyTabs && typeof BroadcastChannel !== 'undefined') {
    const channel = new BroadcastChannel(agentChannel);
    channel.postMessage('changed');
    channel.close();
  }
}

// Only a received packet determines the result. Never expose the command's
// complete transcript: radtest prints credentials in the outgoing request.
const numericReplyAttributes = new Set([
  'Session-Timeout', 'Idle-Timeout', 'Acct-Interim-Interval',
  'Mikrotik-Total-Limit', 'Mikrotik-Total-Limit-Gigawords',
  'Mikrotik-Recv-Limit', 'Mikrotik-Recv-Limit-Gigawords',
  'Mikrotik-Xmit-Limit', 'Mikrotik-Xmit-Limit-Gigawords',
]);

export function parseRadtestResponse(stdout: string, stderr: string, processFailed = false, timedOut = false) {
  const received: string[] = [];
  let attributes: { name: string; value: string }[] = [];
  let inReply = false;
  for (const line of (stdout + '\n' + stderr).split(/\r?\n/)) {
    const packet = line.match(/^\s*Received (Access-Accept|Access-Reject|Access-Challenge)\s+Id\s+\d+\b/);
    if (packet) {
      received.push(packet[1]);
      attributes = [];
      inReply = true;
      continue;
    }
    if (!inReply) continue;
    const attribute = line.match(/^\s+([A-Za-z][A-Za-z0-9-]*)\s*=\s*(\d{1,10})\s*$/);
    if (attribute && numericReplyAttributes.has(attribute[1]) && Number(attribute[2]) <= 4294967295) {
      attributes.push({ name: attribute[1], value: attribute[2] });
    } else if (!/^\s+\S+\s*=/.test(line)) {
      inReply = false;
    }
  }
  const distinct = new Set(received);
  let responseType = 'Unknown';
  if (!timedOut && distinct.size === 1) {
    const packet = received[0];
    if (packet !== 'Access-Accept' || !processFailed) responseType = packet;
  }
  if (responseType === 'Unknown' && (timedOut || /\bNo reply from server\b/i.test(stdout + '\n' + stderr))) {
    responseType = 'Timeout';
  }
  const success = responseType === 'Access-Accept';
  if (responseType !== 'Access-Accept') attributes = [];
  const responseCode = success ? '200' : responseType === 'Access-Reject' ? '401' : responseType === 'Timeout' ? '408' : responseType === 'Access-Challenge' ? '202' : '502';
  const reason = success ? 'Received Access-Accept' : responseType === 'Access-Reject' ? 'Received Access-Reject; consult the protected RADIUS authentication log for the server-side policy reason.' : responseType === 'Timeout' ? 'No confirmed RADIUS reply (timeout).' : responseType === 'Access-Challenge' ? 'Received Access-Challenge; authentication is not complete.' : 'No unambiguous RADIUS response was confirmed.';
  // A derived diagnostic, not the original transcript. Do not include request
  // attributes, arbitrary reply strings, passwords, shared secrets or errors.
  const rawOutput = [reason, ...attributes.map(a => a.name + ' = ' + a.value)].join('\n');
  return { success, responseCode, responseType, attributes, rawOutput };
}

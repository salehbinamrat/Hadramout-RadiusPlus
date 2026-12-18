import { isIP } from 'node:net';

// radtest user password radius-server[:port] nas-port-number secret
// The destination UDP port and NAS-Port request attribute are distinct.
export function buildRadtestArgs(username: string, password: string, host: string, port: number, secret: string): string[] {
  const cleanHost = host.trim();
  const ipVersion = isIP(cleanHost);
  if (!username.trim() || username.startsWith('-') || !password ||
      [username, password, secret].some(value => /[\r\n\0]/.test(value)) || !secret.trim()) {
    throw new Error('بيانات اختبار المصادقة غير صالحة');
  }
  if (!ipVersion && !/^[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?$/.test(cleanHost)) {
    throw new Error('عنوان خادم RADIUS غير صالح');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('منفذ المصادقة غير صالح');
  }
  const destination = ipVersion === 6 ? '[' + cleanHost + ']:' + port : cleanHost + ':' + port;
  // Stock radtest defaults to NAS-IP-Address; -6 also selects IPv6 in radclient.
  return [...(ipVersion === 6 ? ['-6'] : []), username, password, destination, '0', secret];
}

import { X509Certificate } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { isIPv4 } from 'node:net'

// Consume only the root-managed public certificate. Never fetch an operator-supplied URL.
export function checkedLocalPairing(payload: string, config: string, certificate: string) {
  const request = JSON.parse(payload)
  const { origin, localCa } = JSON.parse(config)
  const { hostname } = new URL(request.origin)
  if (request.origin !== origin || origin !== 'https://' + hostname || !isIPv4(hostname) ||
      !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(hostname) ||
      typeof localCa !== 'string' || localCa.length > 1400) throw Error('Invalid local origin')
  const ca = new X509Certificate(Buffer.from(localCa, 'base64'))
  const leaf = new X509Certificate(certificate)
  if (!ca.ca || leaf.ca || ca.raw.toString('base64') !== localCa ||
      !ca.verify(ca.publicKey) || !leaf.verify(ca.publicKey) || leaf.checkIP(hostname) !== hostname ||
      [ca, leaf].some(cert => !(Date.parse(cert.validFrom) <= Date.now() && Date.now() < Date.parse(cert.validTo)))) {
    throw Error('Invalid local certificate')
  }
  return JSON.stringify({ ...request, localCa })
}

export async function localPairing(payload: string) {
  const [config, certificate] = await Promise.all([
    readFile('/etc/hadramout-mobile/pairing.json', 'utf8'),
    readFile('/etc/ssl/certs/nginx-selfsigned.crt', 'utf8'),
  ])
  return checkedLocalPairing(payload, config, certificate)
}

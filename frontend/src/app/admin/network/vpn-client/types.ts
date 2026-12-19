// Modularized types and helpers for Admin VPN Client page

export interface VpnClient {
  id: string
  name: string
  vpnServerId: string
  vpnIp: string
  username: string
  password: string
  vpnType: string
  description?: string
  winboxPort?: number
  apiUsername?: string
  apiPassword?: string
  clientPublicKey?: string | null
  clientPrivateKey?: string | null
  isActive: boolean
  isRadiusServer: boolean
  createdAt: string
  vpnServer?: VpnServer
  nasSecret?: string | null
}

export type VpnClientSummary = Omit<VpnClient,
  'password' | 'apiUsername' | 'apiPassword' | 'clientPublicKey' | 'clientPrivateKey' | 'nasSecret' | 'vpnServer'>

export interface VpnServer {
  id: string
  host: string
  name: string
  subnet: string
  gateway?: string | null
  l2tpEnabled?: boolean
  sstpEnabled?: boolean
  pptpEnabled?: boolean
  wgPublicKey?: string | null
  wgPort?: number | null
  wgEnabled?: boolean
}

export interface Credentials {
  server: string
  username: string
  password: string
  vpnIp: string
  winboxPort?: number
  winboxRemote?: string
  apiUsername?: string
  apiPassword?: string
  vpnType?: string
  nasSecret?: string        // RADIUS shared secret for this NAS
  radiusServerIp?: string  // RADIUS server VPN IP
  ipsecPsk?: string                 // IPsec pre-shared key for L2TP
  clientPrivateKey?: string | null  // WireGuard private key
  serverPublicKey?: string | null   // WireGuard server public key
  wgPort?: number | null            // WireGuard listen port
  serverHost?: string               // VPN server host (for WG endpoint)
  wgSubnet?: string                 // WireGuard VPN subnet e.g. 10.200.0.0/24
  wgGatewayIp?: string              // VPS tunnel gateway IP e.g. 10.200.0.1
  nasName?: string                  // Display name of the NAS (used for interface naming)
}

export interface WgPeerInfo {
  publicKey: string;
  endpoint?: string;
  allowedIps?: string;
  lastHandshake?: string;
}

export interface VpsWgServerInfoResponse {
  installed: boolean;
  publicIp?: string;
  publicKey?: string;
  listenPort?: number;
  subnet?: string;
  poolStart?: number | string;
  poolEnd?: number | string;
  gatewayIp?: string;
  peers?: WgPeerInfo[];
  message?: string;
}

export interface VpsWgPeerMutateResponse {
  success: boolean;
  error?: string;
  vpnIp?: string;
  vpnSubnet?: string;
  serverEndpoint?: string;
  clientPrivateKey?: string;
  serverPublicKey?: string;
  wgPort?: number;
  gatewayIp?: string;
  allowedIps?: string;
  nasSecret?: string;
  apiUsername?: string;
  apiPassword?: string;
  routerosScript?: string;
  poolStart?: number | string;
  poolEnd?: number | string;
  subnet?: string;
}

export interface VpsL2tpInfoResponse {
  installed: boolean;
  publicIp?: string;
  ipsecPsk?: string;
  subnet?: string;
  localIp?: string;
  poolStart?: number | string;
  poolEnd?: number | string;
  gateway?: string;
}

export interface VpsL2tpPeerMutateResponse {
  success: boolean;
  error?: string;
  ipsecPsk?: string;
  apiPassword?: string;
  username?: string;
  password?: string;
  vpnIp?: string;
  nasSecret?: string;
  routerosScript?: string;
  poolStart?: number | string;
  poolEnd?: number | string;
  gateway?: string;
}

export interface VpnClientListResponse {
  clients: VpnClientSummary[];
  vpnServers: VpnServer[];
}

export interface VpnClientCreateResponse {
  success: boolean;
  credentials?: Credentials;
  error?: string;
}

export interface VpnClientPatchResponse {
  success: boolean;
  newIp?: string;
  error?: string;
}

export interface VpnRoutingResponse {
  success: boolean;
  output?: string;
  message?: string;
}

/** Convert a NAS name to a safe MikroTik interface name segment (max 12 chars, alphanumeric + dash) */
export function toSafeIfaceName(prefix: string, name: string): string {
  const safe = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 12)
  return `${prefix}-${safe || 'vpn'}`
}

/** Extract error message from unknown catch value */
export function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

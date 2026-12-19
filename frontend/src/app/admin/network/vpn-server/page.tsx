'use client';
import { sanitizeHtml } from '@/lib/sanitize-html';

import { useState, useEffect, useMemo, useRef } from 'react';
import { configuredServer, vpnStatistics } from '@/lib/vpn-overview';
import { createPortal } from 'react-dom';
import { showSuccess, showError, showConfirm } from '@/lib/sweetalert';
import { useToast } from '@/components/cyberpunk/CyberToast';
import { useTranslation } from '@/hooks/useTranslation';
import { Shield, Server, Plus, Pencil, Trash2, Zap, Activity, CheckCircle, XCircle, Settings, Terminal, RefreshCw, FileText, X, Wifi, ChevronDown, ChevronUp, Info } from 'lucide-react';
import { PageHeader, ActionButton, StatCard } from '@/components/ao';
import { apiAdmin, buildUrl } from '@/lib/api';
import { useApiQuery, useQueryClient, buildQueryKey } from '@/lib/api/hooks';
import { formatWIB } from '@/lib/timezone';
import { NumberInput } from '@/components/ui/number-input';

interface VpnServer {
  id: string
  name: string
  host: string
  username: string
  apiPort: number
  subnet: string
  poolStart: number
  poolEnd: number
  gateway: string | null
  l2tpEnabled: boolean
  sstpEnabled: boolean
  pptpEnabled: boolean
  openVpnEnabled: boolean
  wgEnabled: boolean
  wgPublicKey?: string | null
  wgPort?: number | null
  isActive: boolean
}

interface WgPeer {
  publicKey: string
  endpoint?: string
  allowedIps?: string
  lastHandshake?: string
  transfer?: string
}

interface VpnClientData {
  id: string
  name: string
  username: string
  password: string
  vpnType: string
  vpnServerId: string
  vpnServerHost: string
  isRadiusServer: boolean
}

interface VpnServerListResponse {
  servers: VpnServer[];
}

interface VpnClientListForServerResponse {
  clients: {
    id: string;
    name: string;
    username: string;
    password: string;
    vpnType?: string;
    vpnServerId: string;
    isRadiusServer?: boolean;
  }[];
  vpnServers: { id: string; host: string }[];
}

interface VpnControlStatus {
  connected?: boolean;
  vpnIp?: string;
  vpnPeer?: string;
  pppIface?: string;
}

interface L2tpControlResponse {
  success: boolean;
  message?: string;
  result?: VpnControlStatus & {
    logs?: string[];
    connections?: string;
  };
}

interface PptpControlResponse {
  success: boolean;
  message?: string;
  result?: VpnControlStatus & {
    logs?: string[];
    output?: string;
  };
}

interface VpnServerTestResponse {
  success: boolean;
  message: string;
  identity?: string;
}

interface WgServerInfoResponse {
  installed: boolean;
  message?: string;
  publicIp?: string;
  publicKey?: string;
  listenPort?: number;
  subnet?: string;
  peersAvailable?: boolean
  peers?: WgPeer[];
}

interface WgPeerAddResponse {
  success: boolean;
  error?: string;
  vpnIp: string;
  clientPrivateKey?: string;
  serverPublicKey?: string;
  serverEndpoint?: string;
  wgPort?: number;
  allowedIps?: string;
}

/** @deprecated Retained for compatibility with the former redundancy panel. */
function _VpnServerRedundancyPanel(_props: Record<string, unknown>) {
  return null;
}

/** Extract error message from unknown catch value */
function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export default function VpnServerPage() {
  const { t } = useTranslation();
  const { addToast } = useToast();

  const [showModal, setShowModal] = useState(false);
  const [editingServer, setEditingServer] = useState<VpnServer | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [settingUpId, setSettingUpId] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{
    success: boolean;
    message: string;
    identity?: string;
  } | null>(null);

  // L2TP VPN Control States
  const [showL2tpControl, setShowL2tpControl] = useState(false);
  const [l2tpStatus, setL2tpStatus] = useState<VpnControlStatus | null>(null);
  const [l2tpLoading, setL2tpLoading] = useState(false);
  const [l2tpLogs, setL2tpLogs] = useState<string[]>([]);
  const [_l2tpConnections, setL2tpConnections] = useState<string>('');

  // PPTP VPN Control States
  const [_showPptpControl, _setShowPptpControl] = useState(false);
  const [_pptpStatus, setPptpStatus] = useState<VpnControlStatus | null>(null);
  const [_pptpLoading, setPptpLoading] = useState(false);
  const [_pptpLogs, setPptpLogs] = useState<string[]>([]);

  // WireGuard VPN Server States
  const [showWgPanel, setShowWgPanel] = useState(false);
  const wgReadId = useRef(0);
  const [savingWg, setSavingWg] = useState(false);
  const [wgPanelServer, setWgPanelServer] = useState<VpnServer | null>(null);
  const [wgServerInfo, setWgServerInfo] = useState<WgServerInfoResponse | null>(null);
  const [wgPeers, setWgPeers] = useState<WgPeer[]>([]);
  const [wgLoading, setWgLoading] = useState(false);
  const [wgAddingPeer, setWgAddingPeer] = useState(false);
  const [wgNewPeerName, setWgNewPeerName] = useState('');
  const [wgGeneratedScript, setWgGeneratedScript] = useState<string | null>(null);

  // --- Modal States --------------------------------------------------------
  const [_showL2tpSshModal, _setShowL2tpSshModal] = useState(false);
  const [_pendingL2tpAction, _setPendingL2tpAction] = useState('');
  const [_pendingL2tpServer, _setPendingL2tpServer] = useState<VpnServer | null>(null);
  const [l2tpSshForm, setL2tpSshForm] = useState({ host: '', port: '22', username: 'root', password: '', vpnServerIp: '', l2tpUsername: '', l2tpPassword: '' });
  const [_showPptpSshModal, _setShowPptpSshModal] = useState(false);
  const [_pendingPptpAction, _setPendingPptpAction] = useState('');
  const [_pendingPptpServer, _setPendingPptpServer] = useState<VpnServer | null>(null);
  const [pptpSshForm, _setPptpSshForm] = useState({ host: '', port: '22', username: 'root', password: '', pptpServer: '', pptpUser: '', pptpPass: '' });
  const [showTestPasswordModal, setShowTestPasswordModal] = useState(false);
  const [testPasswordServer, setTestPasswordServer] = useState<VpnServer | null>(null);
  const [testPasswordValue, setTestPasswordValue] = useState('');
  const [showSetupPasswordModal, setShowSetupPasswordModal] = useState(false);
  const [setupPasswordServer, setSetupPasswordServer] = useState<VpnServer | null>(null);
  const [setupPasswordValue, setSetupPasswordValue] = useState('');
  const [setupResultModal, setSetupResultModal] = useState<{ success: boolean | null; title: string; message: string; stepsHtml: string } | null>(null);
  const [showVpnScriptModal, setShowVpnScriptModal] = useState(false);
  const [vpnScriptData, setVpnScriptData] = useState<{ ros7: string; ros6: string } | null>(null);


  // Store SSH credentials and L2TP config
  const [savedSshCredentials, setSavedSshCredentials] = useState<{
    host: string;
    port: string;
    username: string;
    password: string;
  } | null>(null);

  const [l2tpConfig, setL2tpConfig] = useState({
    vpnServerIp: '',
    l2tpUsername: '',
    l2tpPassword: '',
  });

  const [formData, setFormData] = useState({
    name: '',
    host: '',
    username: 'admin',
    password: '',
    apiPort: '8728',
    subnet: '10.20.30.0/24',
    poolStart: '10',
    poolEnd: '254',
    gateway: '',
    l2tpEnabled: false,
    sstpEnabled: false,
    pptpEnabled: false,
    openVpnEnabled: false,
  });
  const [showTutorial, setShowTutorial] = useState(true);

  // ── React Query data loading ──────────────────────────────────────────────
  const queryClient = useQueryClient();
  const serversQuery = useApiQuery<VpnServerListResponse>('/api/network/vpn-server', { staleTime: 30000 });
  const vpnClientsQuery = useApiQuery<VpnClientListForServerResponse>('/api/network/vpn-client', {
    params:{view:'l2tp'}, enabled:showL2tpControl, staleTime:0, queryOptions:{gcTime:0,retry:false},
  });
  const servers = serversQuery.data?.servers || [];
  const loading = serversQuery.isLoading;
  const vpnClients = useMemo<VpnClientData[]>(() => {
    if (!showL2tpControl || !vpnClientsQuery.data || vpnClientsQuery.isError) return [];
    const hosts = new Map(vpnClientsQuery.data.vpnServers.map(s => [s.id,s.host]));
    return vpnClientsQuery.data.clients.map(c => ({
      ...c, vpnType:(c.vpnType || 'l2tp').toLowerCase(),
      vpnServerHost:hosts.get(c.vpnServerId) || '', isRadiusServer:!!c.isRadiusServer,
    }));
  },[showL2tpControl,vpnClientsQuery.data,vpnClientsQuery.isError]);

  useEffect(() => {
    // Restore saved SSH + L2TP credentials from localStorage
    // Note: password is NOT stored in localStorage for security (C8 fix),
    // so savedSshCredentials is only restored for display purposes.
    // The user will be prompted to re-enter the password on next action.
    try {
      const savedCreds = localStorage.getItem('l2tp_ssh_credentials');
      const savedConf = localStorage.getItem('l2tp_config');
      if (savedCreds) {
        const parsed = JSON.parse(savedCreds);
        // Only restore if password was previously stored (backward compat)
        // Otherwise just pre-fill the form fields
        if (parsed.password) {
          setSavedSshCredentials(parsed);
        }
      }
      if (savedConf) setL2tpConfig(JSON.parse(savedConf));
    } catch {}
  }, []);

  const handleL2tpAction = async (action: string, server: VpnServer) => {
    if (!savedSshCredentials) {
      addToast({ type: 'error', title: 'أدخل أولًا بيانات الاتصال عبر SSH في لوحة التحكم' });
      return;
    }
    await executeL2tpAction(action, server, savedSshCredentials);
  };

  const handleConnectL2tp = async () => {
    const { host, port, username, password, vpnServerIp, l2tpUsername, l2tpPassword } = l2tpSshForm;
    if (!host || !username || !password) { addToast({ type: 'error', title: 'أدخل بيانات الاتصال عبر SSH.' }); return; }
    if (!vpnServerIp || !l2tpUsername || !l2tpPassword) { addToast({ type: 'error', title: 'جميع بيانات اتصال L2TP مطلوبة' }); return; }
    // Only a designated RADIUS client can supply the connection.
    const matchedClient = vpnClients.find(c => c.username === l2tpUsername && c.vpnType === 'l2tp');
    if (matchedClient && !matchedClient.isRadiusServer) {
      addToast({ type: 'error', title: `"${matchedClient.name}" غير مهيأ كخادم RADIUS. افتح عملاء VPN وفعّل «تعيين كخادم RADIUS».` });
      return;
    }
    const server = editingServer!;
    const sshCreds = { host, port, username, password };
    setSavedSshCredentials(sshCreds);
    setL2tpConfig({ vpnServerIp, l2tpUsername, l2tpPassword });
    // Persist non-sensitive SSH info to localStorage (passwords are NOT stored)
    try {
      localStorage.setItem('l2tp_ssh_credentials', JSON.stringify({ host, port, username }));
      localStorage.setItem('l2tp_config', JSON.stringify({ vpnServerIp, l2tpUsername }));
    } catch {}
    await executeL2tpAction('status', server, sshCreds);
  };

  const executeL2tpAction = async (action: string, server: VpnServer, formValues: { host: string; port: string; username: string; password: string }) => {
    if (!l2tpConfig.l2tpPassword) {
      addToast({ type: 'error', title: 'يرجى إعادة إدخال كلمة مرور L2TP (لا تُحفظ لأسباب أمنية)' });
      return;
    }
    setL2tpLoading(true);
    try {
      const result = await apiAdmin<L2tpControlResponse>('/api/network/vpn-server/l2tp-control', {
        method: 'POST',
        body: JSON.stringify({
          action,
          host: formValues.host,
          username: formValues.username,
          password: formValues.password,
          port: parseInt(formValues.port) || 22,
          vpnServerIp: l2tpConfig.vpnServerIp,
          l2tpUsername: l2tpConfig.l2tpUsername,
          l2tpPassword: l2tpConfig.l2tpPassword,
        }),
      });
      if (result.success) {
        if (action === 'status') setL2tpStatus(result.result ?? null);
        else if (action === 'logs') setL2tpLogs(result.result?.logs || []);
        else if (action === 'connections') setL2tpConnections(result.result?.connections || '');
        showSuccess(result.message || 'Success');
        if (action !== 'status' && action !== 'logs' && action !== 'connections') {
          setTimeout(() => handleL2tpAction('status', server), 1000);
        }
      } else {
        showError(result.message || t('network.operationFailed'));
      }
    } catch (error: unknown) {
      showError(t('network.failedExecuteL2tpCommand') + ': ' + errMsg(error));
    } finally {
      setL2tpLoading(false);
    }
  };

  // handleL2tpSshSubmit removed - form is now inline in the L2TP Control modal via handleConnectL2tp


  // --- PPTP Control Handler ----------------------------------------------------
  const handlePptpAction = async (action: string, server: VpnServer) => {
    if (!savedSshCredentials) {
      addToast({ type: 'error', title: 'أدخل أولًا بيانات الاتصال عبر SSH في لوحة التحكم' });
      return;
    }
    if (action === 'configure') {
      setPptpLoading(true);
      try {
        const res = await apiAdmin<PptpControlResponse>('/api/network/vpn-server/pptp-control', {
          method: 'POST',
          body: JSON.stringify({ action: 'configure', ...savedSshCredentials, port: parseInt(savedSshCredentials.port), vpnServerIp: pptpSshForm.pptpServer, pptpUsername: pptpSshForm.pptpUser, pptpPassword: pptpSshForm.pptpPass }),
        });
        if (res.success) { showSuccess(res.message || 'تم إعداد PPTP بنجاح'); setTimeout(() => handlePptpAction('status', server), 2000); }
        else showError(res.message || 'فشل إعداد PPTP');
      } catch (e: unknown) { showError('فشل: ' + errMsg(e)); } finally { setPptpLoading(false); }
      return;
    }
    setPptpLoading(true);
    try {
      const res = await apiAdmin<PptpControlResponse>('/api/network/vpn-server/pptp-control', {
        method: 'POST',
        body: JSON.stringify({ action, ...savedSshCredentials, port: parseInt(savedSshCredentials.port) }),
      });
      if (res.success) {
        if (action === 'status') setPptpStatus(res.result ?? null);
        else if (action === 'logs') setPptpLogs(res.result?.logs || [res.result?.output || '']);
        showSuccess(res.message || 'Success');
      } else showError(res.message || 'فشلت العملية');
    } catch (e: unknown) { showError('فشل: ' + errMsg(e)); } finally { setPptpLoading(false); }
  };

  const _handleConnectPptp = async () => {
    const { host, port, username, password } = pptpSshForm;
    if (!host || !username || !password) { addToast({ type: 'error', title: 'أدخل بيانات الاتصال عبر SSH.' }); return; }
    const server = editingServer!;
    const sshCreds = { host, port, username, password };
    setSavedSshCredentials(sshCreds);
    if (pptpSshForm.pptpServer && pptpSshForm.pptpUser && pptpSshForm.pptpPass) {
      setPptpLoading(true);
      try {
        const res = await apiAdmin<PptpControlResponse>('/api/network/vpn-server/pptp-control', {
          method: 'POST',
          body: JSON.stringify({ action: 'configure', ...sshCreds, port: parseInt(port), vpnServerIp: pptpSshForm.pptpServer, pptpUsername: pptpSshForm.pptpUser, pptpPassword: pptpSshForm.pptpPass }),
        });
        if (res.success) { showSuccess(res.message || 'تم إعداد PPTP بنجاح'); setTimeout(() => handlePptpAction('status', server), 2000); }
        else showError(res.message || 'فشل إعداد PPTP');
      } catch (e: unknown) { showError('فشل: ' + errMsg(e)); } finally { setPptpLoading(false); }
      return;
    }
    setPptpLoading(true);
    try {
      const res = await apiAdmin<PptpControlResponse>('/api/network/vpn-server/pptp-control', { method: 'POST', body: JSON.stringify({ action: 'status', ...sshCreds, port: parseInt(port) }) });
      if (res.success) { setPptpStatus(res.result ?? null); showSuccess(res.message || 'Success'); }
      else showError(res.message || 'فشل');
    } catch (e: unknown) { showError('فشل: ' + errMsg(e)); } finally { setPptpLoading(false); }
  };

  // --- Manual Script Generator -------------------------------------------------
  const handleManualScript = (server: VpnServer) => {
    const [network] = server.subnet.split('/');
    const parts = network.split('.');
    const base = `${parts[0]}.${parts[1]}.${parts[2]}`;
    const poolRange = `${base}.10-${base}.254`;
    const localAddr = `${base}.1`;
    const vpnNet = `${base}.0/24`;

    const ros7Script = `# -------------------------------------------------------
# MikroTik RouterOS 7 - VPN Server Setup Script
# Server: ${server.name} (${server.host})
# Subnet: ${server.subnet}
# Generated: ${new Date().toISOString().split('T')[0]}
# -------------------------------------------------------

# --- Step 1: IP Pool ---
/ip/pool/add name=vpn-pool ranges=${poolRange}

# --- Step 2: PPP Profile ---
/ppp/profile/add name=vpn-profile local-address=${localAddr} remote-address=vpn-pool dns-server=8.8.8.8,8.8.4.4

# --- Step 3: L2TP Server ---
/interface/l2tp-server/server/set enabled=yes default-profile=vpn-profile use-ipsec=no

# --- Step 4: PPTP Server ---
/interface/pptp-server/server/set enabled=yes default-profile=vpn-profile

# --- Step 5: NAT Masquerade ---
/ip/firewall/nat/add chain=srcnat action=masquerade comment="VPN NAT"

# --- Step 6: Firewall Forward ---
/ip/firewall/filter/add chain=forward src-address=${vpnNet} dst-address=${vpnNet} action=accept comment="SALFANET-VPN-Forward"
/ip/firewall/filter/add chain=input protocol=udp src-address=${vpnNet} dst-port=1812,1813,3799 action=accept comment="SALFANET-VPN-Forward-RADIUS"
/ip/firewall/filter/add chain=input protocol=tcp src-address=${vpnNet} dst-port=8291,8728,8729 action=accept comment="SALFANET-VPN-Forward-API"
`;

    const ros6Script = `# -------------------------------------------------------
# MikroTik RouterOS 6 - VPN Server Setup Script
# Server: ${server.name} (${server.host})
# Subnet: ${server.subnet}
# Generated: ${new Date().toISOString().split('T')[0]}
# -------------------------------------------------------

# --- Step 1: IP Pool ---
/ip pool add name=vpn-pool ranges=${poolRange}

# --- Step 2: PPP Profile ---
/ppp profile add name=vpn-profile local-address=${localAddr} remote-address=vpn-pool dns-server=8.8.8.8,8.8.4.4

# --- Step 3: L2TP Server ---
/interface l2tp-server server set enabled=yes default-profile=vpn-profile use-ipsec=no

# --- Step 4: PPTP Server ---
/interface pptp-server server set enabled=yes default-profile=vpn-profile

# --- Step 5: NAT Masquerade ---
/ip firewall nat add chain=srcnat action=masquerade comment="VPN NAT"

# --- Step 6: Firewall Forward ---
/ip firewall filter add chain=forward src-address=${vpnNet} dst-address=${vpnNet} action=accept comment="SALFANET-VPN-Forward"
/ip firewall filter add chain=input protocol=udp src-address=${vpnNet} dst-port=1812,1813,3799 action=accept comment="SALFANET-VPN-Forward-RADIUS"
/ip firewall filter add chain=input protocol=tcp src-address=${vpnNet} dst-port=8291,8728,8729 action=accept comment="SALFANET-VPN-Forward-API"

# --- Verify ---
/interface l2tp-server server print
/interface pptp-server server print
/ip pool print where name=vpn-pool
/ppp profile print where name=vpn-profile`;

    setVpnScriptData({ ros7: ros7Script, ros6: ros6Script });
    setShowVpnScriptModal(true);
  };

  // ── WireGuard Handlers ──────────────────────────────────────────────────
  const closeWgPanel = () => {
    if (savingWg || wgAddingPeer) return;
    wgReadId.current++;
    setShowWgPanel(false);
    setWgGeneratedScript(null);
    setWgNewPeerName('');
  };

  const openWgPanel = async (server: VpnServer, refresh = false) => {
    const request = ++wgReadId.current;
    setWgPanelServer(server);
    setWgServerInfo(null);
    setWgPeers([]);
    if (!refresh) setWgGeneratedScript(null);
    setShowWgPanel(true);
    setWgLoading(true);
    try {
      const data = await apiAdmin<WgServerInfoResponse>('/api/network/vps-wg-peer',{cache:'no-store'});
      if (request !== wgReadId.current) return;
      if (data.installed) {
        setWgServerInfo(data);
        setWgPeers(data.peers || []);
      } else {
        setWgServerInfo({ installed: false, message: data.message });
      }
    } catch (e: unknown) {
      if (request !== wgReadId.current) return;
      addToast({ type: 'error', title: 'تعذّرت قراءة حالة WireGuard', description: errMsg(e) });
    } finally {
      if (request === wgReadId.current) setWgLoading(false);
    }
  };


  const saveWgAssociation = async () => {
    const server = wgPanelServer;
    const info = wgServerInfo;
    if (!server || !info?.publicKey || !info.listenPort || savingWg) return;
    const request = wgReadId.current;
    const confirm = await showConfirm(
      'سيُحفظ المفتاح العام ومنفذ WireGuard المحليان في سجل ' + server.name + ' (' + server.host + '). تأكد أن النفق يخص هذا الخادم.',
      'تأكيد ربط WireGuard');
    if (!confirm || request !== wgReadId.current) return;
    setSavingWg(true);
    try {
      const patch = {wgEnabled:true, wgPublicKey:info.publicKey, wgPort:info.listenPort};
      await apiAdmin('/api/network/vpn-server',{method:'PUT',body:JSON.stringify({id:server.id,...patch})});
      setWgPanelServer({...server,...patch});
      for (const path of ['/api/network/vpn-server','/api/network/vpn-client'])
        void queryClient.invalidateQueries({queryKey:buildQueryKey(path)});
      addToast({type:'success',title:'حُفظ الربط بالخادم المحدد.'});
    } catch (error) {
      addToast({type:'error',title:'تعذّر حفظ الربط.',description:errMsg(error)});
    } finally {
      setSavingWg(false);
    }
  };

  const handleWgAddPeer = async () => {
    if (!wgNewPeerName.trim()) { addToast({ type: 'error', title: 'اسم جهاز NAS مطلوب' }); return; }
    setWgAddingPeer(true);
    try {
      const data = await apiAdmin<WgPeerAddResponse>('/api/network/vps-wg-peer', {
        method: 'POST',
        body: JSON.stringify({ action: 'add', nasName: wgNewPeerName.trim() }),
      });
      if (!data.success) throw new Error(data.error || 'فشل إضافة النظير');

      const _parts = data.vpnIp.split('.');
      const script = `# WireGuard NAS Setup - ${wgNewPeerName}
# Generated: ${new Date().toISOString().split('T')[0]}
# ────────────────────────────────────────────────

/interface/wireguard/add name=wg-salfanet private-key="${data.clientPrivateKey || '<PASTE_NAS_PRIVATE_KEY>'}"
/interface/wireguard/peers/add interface=wg-salfanet public-key="${data.serverPublicKey}" endpoint-address="${data.serverEndpoint?.split(':')[0]}" endpoint-port=${data.wgPort} allowed-address="${data.allowedIps}" persistent-keepalive=25
/ip/address/add address=${data.vpnIp}/32 interface=wg-salfanet
/ip/route/add dst-address=${data.allowedIps?.includes('/') ? data.allowedIps : (data.allowedIps ?? '') + '/32'} gateway=wg-salfanet

# FreeRADIUS server source IP via WireGuard
/radius/add address=${data.allowedIps?.split('/')[0] || data.serverEndpoint?.split(':')[0]} secret=<RADIUS_SECRET> service=ppp,login timeout=3000

# RADIUS auth via WireGuard tunnel
/ip/firewall/filter/add chain=input src-address=${data.vpnIp}/32 protocol=udp dst-port=1812,1813,3799 action=accept comment="RADIUS via WG"
`;
      setWgGeneratedScript(script);
      setWgNewPeerName('');
      addToast({ type: 'success', title: `تمت إضافة النظير "${wgNewPeerName}"`, description: `VPN IP: ${data.vpnIp}` });
      // Refresh peer list
      await openWgPanel(wgPanelServer!,true);
    } catch (e: unknown) {
      addToast({ type: 'error', title: 'فشل إضافة نظير WireGuard', description: errMsg(e) });
    } finally {
      setWgAddingPeer(false);
    }
  };

  const handleWgRemovePeer = async (pubKey: string) => {
    const confirmed = await showConfirm('هل تريد حذف طرف WireGuard هذا؟ سينقطع اتصال جهاز NAS.', 'حذف الطرف');
    if (!confirmed) return;
    try {
      const data = await apiAdmin<{ success: boolean; error?: string }>('/api/network/vps-wg-peer', {
        method: 'POST',
        body: JSON.stringify({ action: 'remove', publicKey: pubKey }),
      });
      if (!data.success) throw new Error(data.error || 'فشل حذف النظير');
      addToast({ type: 'success', title: 'تم حذف النظير' });
      setWgPeers(prev => prev.filter(p => p.publicKey !== pubKey));
    } catch (e: unknown) {
      addToast({ type: 'error', title: 'فشل حذف النظير', description: errMsg(e) });
    }
  };

  // ── End WireGuard Handlers ──────────────────────────────────────────────

  const handleAdd = () => {
    setEditingServer(null);
    setTestResult(null);
    setFormData({ name: '', host: '', username: 'admin', password: '', apiPort: '8728', subnet: '10.20.30.0/24', poolStart: '10', poolEnd: '254', gateway: '', l2tpEnabled: false, sstpEnabled: false, pptpEnabled: false, openVpnEnabled: false });
    setShowModal(true);
  }

  const handleEdit = (server: VpnServer) => {
    setEditingServer(server)
    setTestResult(null)
    setFormData({ name: server.name, host: server.host, username: server.username, password: '', apiPort: server.apiPort.toString(), subnet: server.subnet, poolStart: String(server.poolStart ?? 10), poolEnd: String(server.poolEnd ?? 254), gateway: server.gateway ?? '', l2tpEnabled: server.l2tpEnabled, sstpEnabled: server.sstpEnabled, pptpEnabled: server.pptpEnabled, openVpnEnabled: server.openVpnEnabled })
    setShowModal(true)
  }

  const handleTestInModal = async () => {
    if (!formData.host || !formData.username || !formData.password) {
      showError(t('network.fillHostUsernamePassword'))
      return
    }

    setTestingId('modal')
    setTestResult(null)

    try {
      const result = await apiAdmin<{ success: boolean; message: string; identity?: string }>('/api/network/vpn-server/test', {
        method: 'POST',
        body: JSON.stringify({ host: formData.host, username: formData.username, password: formData.password, apiPort: parseInt(formData.apiPort) || 8728 }),
      })

      setTestResult(result);

      if (result.success) {
        showSuccess(`Router Identity: ${result.identity}\n${result.message}`, t('network.connectionSuccess'));
      } else {
        showError(result.message, t('network.connectionFailed'));
      }
    } catch (error: unknown) {
      const errorResult = { success: false, message: errMsg(error) || t('network.failedTestConnection') }
      setTestResult(errorResult);
      showError(errorResult.message);
    } finally {
      setTestingId(null)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    try {
      if (!editingServer) {
        // Save new server to DB (use Auto Setup button to configure MikroTik protocols)
        await apiAdmin('/api/network/vpn-server', {
          method: 'POST',
          body: JSON.stringify({ ...formData }),
        })
        showSuccess(t('network.vpnServerUpdated') || 'تم حفظ خادم VPN بنجاح');
        setShowModal(false)
        queryClient.invalidateQueries({ queryKey: buildQueryKey('/api/network/vpn-server') });
      } else {
        await apiAdmin('/api/network/vpn-server', {
          method: 'PUT',
          body: JSON.stringify({ ...formData, id: editingServer.id }),
        })
        showSuccess(t('network.vpnServerUpdated'));
        setShowModal(false)
        queryClient.invalidateQueries({ queryKey: buildQueryKey('/api/network/vpn-server') });
      }
    } catch (error: unknown) {
      showError(errMsg(error) || t('common.error'));
    }
  }

  const handleDelete = async (id: string, name: string) => {
    const confirmed = await showConfirm(t('network.deleteConfirm').replace('{name}', name), t('network.deleteVpnServer'));

    if (confirmed) {
      try {
        await apiAdmin(`/api/network/vpn-server?id=${id}`, { method: 'DELETE' })
        showSuccess(t('network.vpnServerDeleted'), t('common.deleted'));
        queryClient.invalidateQueries({ queryKey: buildQueryKey('/api/network/vpn-server') });
      } catch (error: unknown) {
        showError(errMsg(error) || t('network.failedDeleteVpnServer'));
      }
    }
  }

  const handleTest = async (server: VpnServer) => {
    setTestPasswordServer(server);
    setTestPasswordValue('');
    setShowTestPasswordModal(true);
  };

  const handleSubmitTestPassword = async () => {
    const server = testPasswordServer;
    if (!server || !testPasswordValue) { addToast({ type: 'error', title: t('network.passwordRequired') || 'كلمة المرور مطلوبة' }); return; }
    setShowTestPasswordModal(false);
    setTestingId(server.id);
    try {
      const result = await apiAdmin<VpnServerTestResponse>('/api/network/vpn-server/test', {
        method: 'POST',
        body: JSON.stringify({ host: server.host, username: server.username, password: testPasswordValue, apiPort: server.apiPort }),
      });
      if (result.success) {
        addToast({ type: 'success', title: t('network.connectionSuccess') || 'تم الاتصال بنجاح', description: `Identity: ${result.identity || '-'} - ${result.message || ''}` });
      } else {
        addToast({ type: 'error', title: t('network.connectionFailed') || 'فشل الاتصال', description: result.message || 'تعذر الاتصال بواجهة RouterOS API' });
      }
    } catch (error: unknown) {
      const msg = errMsg(error);
      if (msg.includes('401')) {
        addToast({ type: 'error', title: 'انتهت الجلسة، يرجى تسجيل الدخول مجددًا' });
        return;
      }
      addToast({ type: 'error', title: 'فشل اختبار الاتصال', description: msg });
    } finally {
      setTestingId(null);
      setTestPasswordValue('');
    }
  };

  const handleSetup = async (server: VpnServer) => {
    setSetupPasswordServer(server);
    setSetupPasswordValue('');
    setShowSetupPasswordModal(true);
  };

  const handleSubmitSetupPassword = async () => {
    const server = setupPasswordServer;
    if (!server || !setupPasswordValue) { addToast({ type: 'error', title: t('network.passwordRequired') }); return; }
    setShowSetupPasswordModal(false);
    setSettingUpId(server.id);

    const formatStep = (s: string) => {
      const cls = s.startsWith('') ? 'text-green-600 dark:text-green-400' : s.startsWith('') ? 'text-red-600 dark:text-red-400' : s.startsWith('') ? 'text-yellow-600 dark:text-yellow-400' : 'text-gray-300';
      return `<p class="text-xs ${cls}">${s}</p>`;
    };

    // Show live modal immediately so user sees progress
    setSetupResultModal({ success: null, title: 'جاري تنفيذ الإعداد...', message: 'جاري الاتصال بواجهة RouterOS API...', stepsHtml: '<p class="text-xs text-gray-400 animate-pulse">جاري الاتصال...</p>' });

    const liveSteps: string[] = [];
    try {
      const response = await fetch(buildUrl('/api/network/vpn-server/setup'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ serverId: server.id, host: server.host, username: server.username, password: setupPasswordValue, apiPort: server.apiPort.toString(), subnet: server.subnet, name: server.name }),
        credentials: 'include',
      });

      if (!response.body) {
        throw new Error(`No response body (HTTP ${response.status})`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const data = JSON.parse(trimmed);
            if (data.step) {
              liveSteps.push(data.step);
              setSetupResultModal({
                success: null,
                title: 'جاري تنفيذ الإعداد...',
                message: 'جاري تهيئة RouterOS API، يُرجى الانتظار...',
                stepsHtml: liveSteps.map(formatStep).join(''),
              });
            }
            if (data.done) {
              const allSteps: string[] = data.steps || liveSteps;
              const stepsHtml = allSteps.map(formatStep).join('');
              if (data.success) {
                const protocols: string[] = [];
                if (data.l2tp) protocols.push('L2TP');
                if (data.sstp) protocols.push('SSTP');
                if (data.pptp) protocols.push('PPTP');
                const successMsg = (t('network.protocolsEnabled') || 'البروتوكولات النشطة: {protocols}').replace('{protocols}', protocols.join(', ')) + (data.rosVersion ? ` | RouterOS: ${data.rosVersion}` : '');
                setSetupResultModal({ success: true, title: t('network.setupComplete') || 'اكتمل الإعداد', message: successMsg, stepsHtml });
                addToast({ type: 'success', title: t('network.setupComplete') || 'تم إعداد VPN بنجاح', description: `البروتوكولات النشطة: ${protocols.join(', ') || '-'}` });
                queryClient.invalidateQueries({ queryKey: buildQueryKey('/api/network/vpn-server') });
              } else {
                const errMsg = data.message || 'فشل الإعداد — تحقق من الاتصال بـ CHR';
                setSetupResultModal({ success: false, title: t('network.connectionFailed') || 'Setup فشل', message: errMsg, stepsHtml });
                addToast({ type: 'error', title: 'Setup VPN فشل', description: errMsg });
              }
            }
          } catch (e: unknown) { /* ignore JSON parse errors on partial lines */ console.warn('JSON parse error on partial line:', e); }
        }
      }
    } catch (error: unknown) {
      const msg = (error instanceof Error ? error.message : undefined) || t('network.failedSetupVpnServer') || 'فشل إعداد VPN';
      const stepsHtml = liveSteps.map(formatStep).join('') + `<p class="text-xs text-red-600 dark:text-red-400">Error: ${msg}</p>`;
      addToast({ type: 'error', title: 'Setup VPN فشل', description: msg });
      setSetupResultModal({ success: false, title: 'Setup فشل', message: msg, stepsHtml });
    } finally {
      setSettingUpId(null);
      setSetupPasswordValue('');
    }
  };

  const {totalServers,activeServers,l2tpServers,sstpServers} = vpnStatistics(servers);
  if (serversQuery.isError && !serversQuery.data) {
    return <div className="ao-card p-5" role="alert">تعذّر تحميل خوادم VPN.
      <button type="button" className="mx-2 underline" onClick={() => serversQuery.refetch()}>إعادة المحاولة</button>
    </div>;
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="relative z-10 flex flex-col items-center gap-4">
          <div className="w-16 h-16 border-4 border-brand-500 border-t-transparent rounded-full animate-spin "></div>
          <p className="text-brand-500 font-medium animate-pulse">{t('network.loadingVpnServers')}</p>
        </div>
      </div>
    );
  }

  return (
    <>
      {/* L2TP SSH Credential Modal - removed, form is now inline in L2TP Control modal */}
      {/* PPTP SSH Credential Modal - removed, form is now inline in PPTP Control modal */}
      {/* Test Password Modal */}
      {showTestPasswordModal && createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950/45 dark:bg-black/60 backdrop-blur-sm" onClick={() => setShowTestPasswordModal(false)}>
          <div className="bg-card border border-border rounded-xl w-full max-w-sm max-h-[90vh] overflow-y-auto mx-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between p-4 border-b border-border">
              <h2 className="font-bold text-brand-500">{t('network.enterPassword')}</h2>
              <button onClick={() => setShowTestPasswordModal(false)} aria-label="إغلاق"><X className="w-5 h-5 text-muted-foreground hover:text-foreground" /></button>
            </div>
            <div className="p-4">
              <p className="text-sm text-muted-foreground mb-3">{t('network.mikrotikPassword')} - {testPasswordServer?.name}</p>
              <input className="w-full px-3 py-2 bg-input border border-border rounded-lg text-foreground text-sm" type="password" placeholder={t('network.mikrotikPassword')} value={testPasswordValue} onChange={(e) => setTestPasswordValue(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && handleSubmitTestPassword()} autoFocus />
            </div>
            <div className="flex gap-2 p-4 border-t border-border">
              <button onClick={() => setShowTestPasswordModal(false)} className="flex-1 px-4 py-2 text-sm border border-gray-600 rounded-lg text-muted-foreground hover:text-foreground">{t('common.cancel')}</button>
              <button onClick={handleSubmitTestPassword} className="flex-1 px-4 py-2 text-sm font-bold bg-brand-500 text-muted rounded-lg">Test</button>
            </div>
          </div>
        </div>,
        document.body
      )}
      {/* Setup Password Modal */}
      {showSetupPasswordModal && createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950/45 dark:bg-black/60 backdrop-blur-sm" onClick={() => setShowSetupPasswordModal(false)}>
          <div className="bg-card border border-border rounded-xl w-full max-w-md max-h-[90vh] overflow-y-auto mx-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between p-4 border-b border-border">
              <h2 className="font-bold text-brand-500">Auto-Setup VPN Server?</h2>
              <button onClick={() => setShowSetupPasswordModal(false)} aria-label="إغلاق"><X className="w-5 h-5 text-muted-foreground hover:text-foreground" /></button>
            </div>
            <div className="p-4">
              <p className="text-sm text-muted-foreground mb-3">This will configure: L2TP, SSTP (port 992), PPTP, IP Pool ({setupPasswordServer?.subnet}), PPP Profile, NAT.</p>
              <label className="block text-sm font-medium text-foreground mb-1.5">MikroTik Password:</label>
              <input className="w-full px-3 py-2 bg-input border border-border rounded-lg text-foreground text-sm" type="password" placeholder="Enter password..." value={setupPasswordValue} onChange={(e) => setSetupPasswordValue(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && handleSubmitSetupPassword()} autoFocus />
            </div>
            <div className="flex gap-2 p-4 border-t border-border">
              <button onClick={() => setShowSetupPasswordModal(false)} className="flex-1 px-4 py-2 text-sm border border-gray-600 rounded-lg text-muted-foreground hover:text-foreground">{t('common.cancel')}</button>
              <button onClick={handleSubmitSetupPassword} className="flex-1 px-4 py-2 text-sm font-bold bg-brand-500 text-muted rounded-lg">{t('network.yesSetupNow')}</button>
            </div>
          </div>
        </div>,
        document.body
      )}
      {/* Setup Result Modal */}
      {setupResultModal && createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950/45 dark:bg-black/60 backdrop-blur-sm" onClick={() => setupResultModal?.success !== null && setSetupResultModal(null)}>
          <div className="bg-card border border-border rounded-xl w-full max-w-lg max-h-[90vh] overflow-y-auto mx-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between p-4 border-b border-border">
              <h2 className={`font-bold ${setupResultModal.success === false ? 'text-red-600 dark:text-red-400' : 'text-brand-500'}`}>{setupResultModal.title}</h2>
              <button onClick={() => setupResultModal.success !== null && setSetupResultModal(null)} disabled={setupResultModal.success === null} aria-label="إغلاق">
                <X className={`w-5 h-5 ${setupResultModal.success === null ? 'text-muted-foreground/30' : 'text-muted-foreground hover:text-foreground'}`} />
              </button>
            </div>
            <div className="p-4 max-h-96 overflow-y-auto">
              <p className="text-sm mb-3 text-gray-300">{setupResultModal.message}</p>
              {setupResultModal.stepsHtml && <div className="space-y-1" dangerouslySetInnerHTML={{ __html: sanitizeHtml(setupResultModal.stepsHtml) }} />}
            </div>
            <div className="p-4 border-t border-border">
              <button onClick={() => setSetupResultModal(null)} disabled={setupResultModal.success === null} className={`w-full px-4 py-2 text-sm font-bold rounded-lg ${setupResultModal.success === null ? 'bg-muted/30 text-foreground/40 cursor-not-allowed' : 'bg-muted text-foreground'}`}>Close</button>
            </div>
          </div>
        </div>,
        document.body
      )}
      {/* VPN Script Modal */}
      {showVpnScriptModal && vpnScriptData && createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950/45 dark:bg-black/60 backdrop-blur-sm" onClick={() => setShowVpnScriptModal(false)}>
          <div className="bg-card border border-border rounded-xl w-full max-w-2xl mx-4 max-h-[90vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between p-4 border-b border-border">
              <h2 className="font-bold text-brand-500">سكربت الإعداد اليدوي</h2>
              <button onClick={() => setShowVpnScriptModal(false)} aria-label="إغلاق"><X className="w-5 h-5 text-muted-foreground hover:text-foreground" /></button>
            </div>
            <div className="p-4 overflow-y-auto flex-1">
              <p className="text-xs text-muted-foreground mb-3">انسخ الأوامر والصقها في طرفية MikroTik عبر Winbox.</p>
              <div className="flex gap-2 mb-3">
                <button id="vpnbtn-ros7" className="px-3 py-1.5 bg-teal-500/30 border border-teal-500/50 text-teal-300 rounded-lg text-xs font-bold ring-2 ring-teal-400" onClick={() => { document.getElementById('vpnscript-ros7')?.classList.remove('hidden'); document.getElementById('vpnscript-ros6')?.classList.add('hidden'); }}>RouterOS 7 (CHR)</button>
                <button id="vpnbtn-ros6" className="px-3 py-1.5 bg-orange-500/30 border border-orange-500/50 text-orange-700 dark:text-orange-300 rounded-lg text-xs font-bold" onClick={() => { document.getElementById('vpnscript-ros6')?.classList.remove('hidden'); document.getElementById('vpnscript-ros7')?.classList.add('hidden'); }}>RouterOS 6</button>
              </div>
              <div id="vpnscript-ros7">
                <div className="flex justify-between items-center mb-1"><span className="text-xs text-teal-400 font-bold">RouterOS 7</span><button className="text-xs text-brand-500 bg-muted dark:bg-slate-800 px-2 py-1 rounded" onClick={() => { navigator.clipboard.writeText(vpnScriptData.ros7); addToast({ type: 'success', title: 'Script ROS7 تم النسخ' }); }}>نسخ</button></div>
                <pre className="bg-gray-100 dark:bg-slate-900 text-green-700 dark:text-green-300 p-3 rounded-lg text-xs overflow-auto max-h-64 whitespace-pre font-mono border border-teal-500/20">{vpnScriptData.ros7}</pre>
              </div>
              <div id="vpnscript-ros6" className="hidden">
                <div className="flex justify-between items-center mb-1"><span className="text-xs text-orange-600 dark:text-orange-400 font-bold">RouterOS 6</span><button className="text-xs text-brand-500 bg-muted dark:bg-slate-800 px-2 py-1 rounded" onClick={() => { navigator.clipboard.writeText(vpnScriptData.ros6); addToast({ type: 'success', title: 'Script ROS6 تم النسخ' }); }}>نسخ</button></div>
                <pre className="bg-gray-100 dark:bg-slate-900 text-yellow-700 dark:text-yellow-300 p-3 rounded-lg text-xs overflow-auto max-h-64 whitespace-pre font-mono border border-orange-500/20">{vpnScriptData.ros6}</pre>
              </div>
            </div>
            <div className="p-4 border-t border-border">
              <button onClick={() => setShowVpnScriptModal(false)} className="w-full px-4 py-2 text-sm bg-muted text-foreground rounded-lg">إغلاق</button>
            </div>
          </div>
        </div>,
        document.body
      )}
      <main className="bg-background relative">
        <div className="relative space-y-6">
          <PageHeader
            icon={<Shield />}
            title={t('network.vpnServerManagement')}
            description={t('network.vpnServerManagementDesc')}
            actions={<ActionButton variant="primary" icon={<Plus />} onClick={handleAdd}>{t('network.addVpnServer')}</ActionButton>}
          />

          {/* ── Tutorial / Flow Banner ───────────────────────────────── */}
          <div>
            <div className="ao-card border border-brand-500/20 rounded-2xl overflow-hidden">
              <button
                onClick={() => setShowTutorial(!showTutorial)}
                className="w-full flex items-center justify-between px-6 py-4 text-left hover:bg-brand-500/5 transition-colors"
              >
                <div className="flex items-center gap-3">
                  <div className="p-1.5 bg-brand-500/20 rounded-lg flex items-center justify-center">
                    <Info className="w-4 h-4 text-brand-500" />
                  </div>
                  <span className="text-sm font-bold text-brand-500">كيفية إعداد خادم VPN</span>
                </div>
                {showTutorial ? <ChevronUp className="w-4 h-4 text-muted-foreground" /> : <ChevronDown className="w-4 h-4 text-muted-foreground" />}
              </button>
              {showTutorial && (
                <div className="px-6 pb-6 border-t border-brand-500/10">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-5">
                    {[
                      { step: 1, icon: <Terminal className='w-5 h-5' />, color: 'border-border bg-primary/10', title: 'التثبيت على الخادم (VPS)', desc: 'شغّل سكربت تثبيت حضرموت راديوس على الخادم لتثبيت FreeRADIUS وNode.js وPM2 تلقائيًا.', link: null, linkLabel: null },
                      { step: 2, icon: <Server className='w-5 h-5' />, color: 'border-brand-500/40 bg-brand-500/5', title: 'إضافة VPN Server', desc: 'أدخل عنوان IP لـ MikroTik CHR واسم مستخدم الإدارة وشبكة VPN (مثال: 10.20.30.0/24) ثم اضغط اختبار الاتصال واحفظ.', link: null, linkLabel: null },
                      { step: 3, icon: <Settings className='w-5 h-5' />, color: 'border-green-500/40 bg-green-500/5', title: 'إعداد البروتوكولات', desc: 'اضغط زر "إعداد" في بطاقة الخادم لتهيئة L2TP/SSTP/PPTP على MikroTik CHR تلقائيًا، ولـ WireGuard (RouterOS 7+) اضغط زر WireGuard.', link: null, linkLabel: null },
                      { step: 4, icon: <Plus className='w-5 h-5' />, color: 'border-amber-500/40 bg-amber-500/5', title: 'إضافة VPN Client', desc: 'بعد جاهزية الخادم، انتقل إلى قائمة عملاء VPN لإضافة كل جهاز NAS كعميل وتوليد سكربت RouterOS تلقائيًا.', link: '/admin/network/vpn-client', linkLabel: '← قائمة عملاء VPN' },
                    ].map(item => (
                      <div key={item.step} className={`rounded-xl border ${item.color} p-4`}>
                        <div className="flex items-center gap-2 mb-2">
                          <span className="text-xl">{item.icon}</span>
                          <span className="text-xs font-bold text-muted-foreground bg-muted/50 dark:bg-slate-800/80 px-2 py-0.5 rounded-full">Step {item.step}</span>
                        </div>
                        <p className="text-sm font-bold text-foreground mb-1">{item.title}</p>
                        <p className="text-xs text-muted-foreground leading-relaxed">{item.desc}</p>
                        {item.link && (
                          <a href={item.link} className="inline-block mt-2 text-xs font-medium text-brand-500 hover:underline">{item.linkLabel}</a>
                        )}
                      </div>
                    ))}
                  </div>
                  <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="p-3 rounded-xl border border-border bg-primary/10">
                      <p className="text-xs font-bold text-primary mb-1">WireGuard (RouterOS 7+)</p>
                      <p className="text-xs text-muted-foreground">معمارية حديثة: يعمل الخادم (VPS) كخادم WireGuard ويتصل به كل جهاز NAS مباشرة. يمكن استخدامه دون خادم CHR.</p>
                    </div>
                    <div className="p-3 rounded-xl border border-brand-500/20 bg-brand-500/5">
                      <p className="text-xs font-bold text-brand-500 mb-1">L2TP/SSTP (RouterOS 6+)</p>
                      <p className="text-xs text-muted-foreground">معمارية تقليدية: يتصل الخادم بـ MikroTik CHR عبر L2TP/SSTP ثم تتصل أجهزة NAS بـ CHR. استخدمها إذا لم يتم تحديث RouterOS.</p>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>



          {serversQuery.isError && <p role="alert" className="text-destructive">تعذر التحديث. تظهر آخر قراءة للخوادم.</p>}
          {/* Stats Cards */}
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <StatCard title="إجمالي الخوادم" value={totalServers} icon={<Server />} tone="blue" />
            <StatCard title="خوادم مفعّلة ومهيأة" value={activeServers} icon={<Activity />} tone="emerald" />
            <StatCard title="L2TP مفعّل" value={l2tpServers} icon={<Shield />} tone="violet" />
            <StatCard title="SSTP مفعّل" value={sstpServers} icon={<Shield />} tone="sky" />
          </div>

          {/* Server List */}
          {servers.length === 0 ? (
            <div className="ao-card rounded-2xl border-2 border-dashed border-border p-16 text-center">
              <div className="w-20 h-20 mx-auto mb-6 bg-primary/20 rounded-2xl flex items-center justify-center">
                <Shield className="w-10 h-10 text-primary" />
              </div>
              <h3 className="text-lg sm:text-2xl font-bold text-foreground mb-3">{t('network.noVpnServersYet')}</h3>
              <p className="text-muted-foreground mb-8 max-w-md mx-auto">
                {t('network.noVpnServersDesc')}
              </p>
              <button
                onClick={handleAdd}
                className="inline-flex items-center gap-2 px-8 py-4 bg-brand-500 text-black font-bold rounded-xl transition duration-300 transform hover:scale-105"
              >
                <Plus className="w-5 h-5" />
                {t('network.addFirstVpnServer')}
              </button>
            </div>
          ) : (
            <div className="grid gap-6">
              {servers.map((server) => (
                <div
                  key={server.id}
                  className="ao-card rounded-2xl border border-border overflow-hidden hover:border-brand-500/50 transition duration-300 group"
                >
                  {/* Server Header */}
                  <div className="p-6 border-b border-border">
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                      <div className="flex items-center gap-4">
                        <div className="p-3 bg-primary/30 rounded-xl group-hover:bg-primary/40 transition-colors flex items-center justify-center">
                          <Server className="w-7 h-7 text-brand-500" />
                        </div>
                        <div>
                          <h3 className="text-xl font-bold text-foreground group-hover:text-brand-500 transition-colors">{server.name}</h3>
                          <p className="text-muted-foreground text-sm mt-0.5">{server.host}:{server.apiPort}</p>
                        </div>
                      </div>

                      {/* Protocol Badges */}
                      <div className="flex flex-wrap gap-2">
                        {server.l2tpEnabled && (
                          <span className="px-3 py-1.5 bg-green-500/20 text-green-600 dark:text-green-400 border border-green-500/40 text-xs font-bold rounded-lg ">
                            L2TP/IPSec
                          </span>
                        )}
                        {server.sstpEnabled && (
                          <span className="px-3 py-1.5 bg-cyan-500/20 text-cyan-600 dark:text-cyan-400 border border-cyan-500/40 text-xs font-bold rounded-lg ">
                            SSTP
                          </span>
                        )}
                        {server.pptpEnabled && (
                          <span className="px-3 py-1.5 bg-primary/10 text-primary border border-border text-xs font-bold rounded-lg ">
                            PPTP
                          </span>
                        )}
                        {server.wgEnabled && (
                          <span className="px-3 py-1.5 bg-teal-500/20 text-teal-400 border border-teal-500/40 text-xs font-bold rounded-lg  flex items-center gap-1">
                            <Wifi className="w-3 h-3" />
                            WireGuard
                          </span>
                        )}
                        {server.openVpnEnabled && <span className="px-3 py-1.5 text-xs font-bold rounded-lg bg-muted">OpenVPN</span>}
                        {!server.isActive && <span className="text-xs text-destructive">الخادم معطّل</span>}
                        {!configuredServer(server) && (
                          <span className="px-3 py-1.5 bg-amber-500/20 text-amber-400 border border-amber-500/40 text-xs font-bold rounded-lg">
                            {t('network.notConfigured')}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Server Details */}
                  <div className="p-6">
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-6 mb-6">
                      <div>
                        <p className="text-[13px] font-medium text-muted-foreground mb-1">{t('network.hostAddress')}</p>
                        <p className="font-mono text-foreground">{server.host}</p>
                      </div>
                      <div>
                        <p className="text-[13px] font-medium text-muted-foreground mb-1">{t('network.username')}</p>
                        <p className="font-mono text-foreground">{server.username}</p>
                      </div>
                      <div>
                        <p className="text-[13px] font-medium text-muted-foreground mb-1">{t('network.apiPort')}</p>
                        <p className="font-mono text-foreground">{server.apiPort}</p>
                      </div>
                      <div>
                        <p className="text-[13px] font-medium text-muted-foreground mb-1">{t('network.vpnSubnet')}</p>
                        <p className="font-mono text-foreground text-sm">{server.subnet}</p>
                      </div>
                    </div>

                    {/* Pool Config Info */}
                    <div className="mb-4 px-4 py-3 rounded-xl bg-brand-500/5 border border-brand-500/20 flex flex-wrap gap-4 text-xs">
                      <span className="text-muted-foreground">Pool IP: <span className="font-mono text-foreground">{server.subnet.split('.').slice(0,3).join('.')}.{server.poolStart ?? 10} - {server.subnet.split('.').slice(0,3).join('.')}.{server.poolEnd ?? 254}</span></span>
                      <span className="text-muted-foreground">Gateway: <span className="font-mono text-foreground">{server.gateway || (server.subnet.split('.').slice(0,3).join('.') + '.1')}</span></span>
                      <button onClick={() => handleEdit(server)} className="ml-auto text-brand-500 hover:underline flex items-center gap-1"><Settings className="w-3 h-3" /> تعديل نطاق العناوين</button>
                    </div>

                    {/* Action Buttons */}
                    <div className="flex flex-wrap gap-3">
                      <button
                        onClick={() => handleTest(server)}
                        disabled={testingId === server.id}
                        className="flex items-center gap-2 px-4 py-2.5 bg-muted border border-border text-foreground rounded-xl hover:bg-accent hover:border-brand-500/50 transition disabled:opacity-50"
                      >
                        {testingId === server.id ? (
                          <RefreshCw className="w-4 h-4 animate-spin text-brand-500" />
                        ) : (
                          <Activity className="w-4 h-4" />
                        )}
                        <span className="text-sm font-medium">{testingId === server.id ? t('network.testing') : t('network.testConnection')}</span>
                      </button>

                      <button
                        onClick={() => handleSetup(server)}
                        disabled={settingUpId === server.id}
                        className="flex items-center gap-2 px-4 py-2.5 bg-brand-500 text-black font-bold rounded-xl transition disabled:opacity-50"
                      >
                        {settingUpId === server.id ? (
                          <RefreshCw className="w-4 h-4 animate-spin" />
                        ) : (
                          <Zap className="w-4 h-4" />
                        )}
                        <span className="text-sm">{settingUpId === server.id ? t('network.settingUp') : t('network.autoSetup')}</span>
                      </button>

                      <button
                        onClick={() => handleManualScript(server)}
                        className="flex items-center gap-2 px-4 py-2.5 bg-amber-500/20 border border-amber-500/50 text-amber-300 rounded-xl hover:bg-amber-500/30 transition"
                      >
                        <FileText className="w-4 h-4" />
                        <span className="text-sm font-medium">سكربت يدوي</span>
                      </button>

                      {server.l2tpEnabled && (
                        <button
                          onClick={() => {
                            setShowL2tpControl(true);
                            setEditingServer(server);
                            setL2tpSshForm(f => ({
                              ...f,
                              host: savedSshCredentials?.host || '',
                              port: savedSshCredentials?.port || '22',
                              username: savedSshCredentials?.username || 'root',
                              password: savedSshCredentials?.password || '',
                              vpnServerIp: l2tpConfig.vpnServerIp || server.host,
                              l2tpUsername: l2tpConfig.l2tpUsername,
                              l2tpPassword: l2tpConfig.l2tpPassword,
                            }));
                            if (savedSshCredentials) {
                              setTimeout(() => executeL2tpAction('status', server, savedSshCredentials), 150);
                            }
                          }}
                          className="flex items-center gap-2 px-4 py-2.5 bg-primary/10 border border-border text-primary rounded-xl hover:bg-primary/10 transition"
                        >
                          <Terminal className="w-4 h-4" />
                          <span className="text-sm font-medium">التحكم في L2TP</span>
                        </button>
                      )}

                      <button
                        onClick={() => openWgPanel(server)}
                        className="flex items-center gap-2 px-4 py-2.5 bg-teal-500/20 border border-teal-500/50 text-teal-300 rounded-xl hover:bg-teal-500/30 transition"
                        title="عرض WireGuard على الخادم المحلي"
                      >
                        <Wifi className="w-4 h-4" />
                        <span className="text-sm font-medium">WireGuard</span>
                      </button>

                      <button
                        onClick={() => handleEdit(server)}
                        className="flex items-center gap-2 px-4 py-2.5 bg-muted border border-border text-foreground rounded-xl hover:bg-accent hover:border-amber-500/50 transition"
                      >
                        <Pencil className="w-4 h-4" />
                        <span className="text-sm font-medium">{t('common.edit')}</span>
                      </button>

                      <button
                        onClick={() => handleDelete(server.id, server.name)}
                        className="flex items-center gap-2 px-4 py-2.5 bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400 rounded-xl hover:bg-red-500/20 hover:border-red-500/50 transition ml-auto"
                      >
                        <Trash2 className="w-4 h-4" />
                        <span className="text-sm font-medium">{t('common.delete')}</span>
                      </button>
                    </div>
                  </div>
                </div >
              ))
              }
            </div >
          )}
        </div >

        {/* Add/Edit Modal */}
        {
          showModal && (
            <div className="fixed inset-0 bg-slate-950/45 dark:bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-2.5 sm:p-4">
              <div className="ao-card border border-border rounded-2xl max-w-[calc(100%-2rem)] sm:max-w-lg w-full p-4 sm:p-6  max-h-[90vh] overflow-y-auto">
                <div className="flex items-center gap-3 mb-6">
                  <div className="p-2 bg-primary rounded-lg flex items-center justify-center">
                    <Shield className="w-5 h-5 text-white" />
                  </div>
                  <h2 className="text-xl font-bold text-foreground">
                    {editingServer ? t('network.editVpnServer') : t('network.addNewVpnServer')}
                  </h2>
                </div>

                <form onSubmit={handleSubmit} className="space-y-5">
                  <div>
                    <label className="block text-sm font-medium text-foreground mb-1.5">{t('network.serverName')}</label>
                    <input
                      type="text"
                      value={formData.name}
                      onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                      className="w-full px-4 py-3 bg-card border border-border rounded-[10px] text-foreground placeholder:text-muted-foreground/70 focus:border-primary focus:ring-4 focus:ring-primary/15 transition hover:border-primary/40"
                      placeholder={t('network.mainVpnServerPlaceholder')}
                      required
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-foreground mb-1.5">{t('network.hostIp')}</label>
                      <input
                        type="text"
                        value={formData.host}
                        onChange={(e) => setFormData({ ...formData, host: e.target.value })}
                        className="w-full px-4 py-3 bg-card border border-border rounded-[10px] text-foreground placeholder:text-muted-foreground/70 focus:border-primary focus:ring-4 focus:ring-primary/15 transition hover:border-primary/40"
                        placeholder={t('network.ipAddressPlaceholder')}
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-foreground mb-1.5">{t('network.apiPort')}</label>
                      <NumberInput
                        type="number"
                        value={formData.apiPort}
                        onChange={(e) => setFormData({ ...formData, apiPort: e.target.value })}
                        className="w-full px-4 py-3 bg-card border border-border rounded-[10px] text-foreground placeholder:text-muted-foreground/70 focus:border-primary focus:ring-4 focus:ring-primary/15 transition hover:border-primary/40"
                        placeholder={t('network.apiPortPlaceholder')}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-foreground mb-1.5">{t('network.username')}</label>
                      <input
                        type="text"
                        value={formData.username}
                        onChange={(e) => setFormData({ ...formData, username: e.target.value })}
                        className="w-full px-4 py-3 bg-card border border-border rounded-[10px] text-foreground placeholder:text-muted-foreground/70 focus:border-primary focus:ring-4 focus:ring-primary/15 transition hover:border-primary/40"
                        placeholder={t('network.adminPlaceholder')}
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-foreground mb-1.5">{t('network.password')}</label>
                      <input
                        type="password"
                        value={formData.password}
                        onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                        className="w-full px-4 py-3 bg-card border border-border rounded-[10px] text-foreground placeholder:text-muted-foreground/70 focus:border-primary focus:ring-4 focus:ring-primary/15 transition hover:border-primary/40"
                        placeholder={t('network.passwordPlaceholder')}
                        required={!editingServer}
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-foreground mb-1.5">{t('network.vpnSubnet')}</label>
                    <input
                      type="text"
                      value={formData.subnet}
                      onChange={(e) => setFormData({ ...formData, subnet: e.target.value })}
                      className="w-full px-4 py-3 bg-card border border-border rounded-[10px] text-foreground placeholder:text-muted-foreground/70 focus:border-primary focus:ring-4 focus:ring-primary/15 transition font-mono hover:border-primary/40"
                      placeholder={t('network.vpnSubnetPlaceholder')}
                      required
                    />
                  </div>

                  {/* Pool Config */}
                  <div className="p-4 rounded-xl border border-brand-500/20 bg-brand-500/5">
                    <label className="block text-sm font-semibold text-brand-500 mb-3">إعداد نطاق عناوين IP</label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
                      <div>
                        <label className="block text-xs text-muted-foreground mb-1">أول عنوان IP</label>
                        <div className="flex items-center gap-1">
                          <span className="text-xs text-muted-foreground font-mono">x.x.x.</span>
                          <NumberInput
                            type="number"
                            min={2}
                            max={253}
                            value={formData.poolStart}
                            onChange={(e) => setFormData({ ...formData, poolStart: e.target.value })}
                            className="flex-1 px-3 py-2 bg-card border border-border rounded-[10px] text-foreground font-mono focus:border-primary focus:ring-4 focus:ring-primary/15 transition hover:border-primary/40"
                            placeholder="10"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs text-muted-foreground mb-1">آخر عنوان IP</label>
                        <div className="flex items-center gap-1">
                          <span className="text-xs text-muted-foreground font-mono">x.x.x.</span>
                          <NumberInput
                            type="number"
                            min={3}
                            max={254}
                            value={formData.poolEnd}
                            onChange={(e) => setFormData({ ...formData, poolEnd: e.target.value })}
                            className="flex-1 px-3 py-2 bg-card border border-border rounded-[10px] text-foreground font-mono focus:border-primary focus:ring-4 focus:ring-primary/15 transition hover:border-primary/40"
                            placeholder="254"
                          />
                        </div>
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs text-muted-foreground mb-1">Gateway Override <span className="text-gray-500">(اتركه فارغًا للاعتماد التلقائي على .1 من الشبكة)</span></label>
                      <input
                        type="text"
                        value={formData.gateway}
                        onChange={(e) => setFormData({ ...formData, gateway: e.target.value })}
                        className="w-full px-3 py-2 bg-card border border-border rounded-[10px] text-foreground font-mono placeholder:text-muted-foreground/70 focus:border-primary focus:ring-4 focus:ring-primary/15 transition hover:border-primary/40"
                        placeholder="مثال: 10.20.30.1 (اختياري)"
                      />
                    </div>
                    <p className="mt-2 text-xs text-muted-foreground">Pool: x.x.x.<strong>{formData.poolStart || '10'}</strong> - x.x.x.<strong>{formData.poolEnd || '254'}</strong> · Gateway: <strong>{formData.gateway || (formData.subnet ? formData.subnet.split('.').slice(0,3).join('.') + '.1' : 'auto')}</strong></p>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-brand-500 mb-3">بروتوكول VPN</label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {([
                        { key: 'l2tpEnabled' as const, label: 'L2TP/IPSec', color: 'green' },
                        { key: 'sstpEnabled' as const, label: 'SSTP (port 992)', color: 'cyan' },
                        { key: 'pptpEnabled' as const, label: 'PPTP', color: 'purple' },
                      ]).map(({ key, label, color }) => (
                        <label key={key} className={`flex items-center gap-3 p-3 rounded-xl border cursor-pointer transition ${formData[key] ? `bg-${color}-500/20 border-${color}-500/40` : 'bg-muted/50 dark:bg-slate-900/50 border-border/50 dark:border-slate-700/50 hover:border-slate-600'}`}>
                          <input
                            type="checkbox"
                            checked={formData[key]}
                            onChange={(e) => setFormData({ ...formData, [key]: e.target.checked })}
                            className="w-4 h-4 rounded accent-brand-500"
                          />
                          <span className={`text-sm font-medium ${formData[key] ? 'text-foreground' : 'text-muted-foreground'}`}>{label}</span>
                        </label>
                      ))}
                    </div>
                  </div>

                  {/* Test Result */}
                  {testResult && (
                    <div className={`p-4 rounded-xl border ${testResult.success ? 'bg-green-500/10 border-green-500/30' : 'bg-red-500/10 border-red-500/30'}`}>
                      <div className="flex items-center gap-2">
                        {testResult.success ? (
                          <CheckCircle className="w-5 h-5 text-green-600 dark:text-green-400" />
                        ) : (
                          <XCircle className="w-5 h-5 text-red-600 dark:text-red-400" />
                        )}
                        <span className={testResult.success ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}>
                          {testResult.success ? `Connected: ${testResult.identity}` : testResult.message}
                        </span>
                      </div>
                    </div>
                  )}

                  <div className="flex gap-3 pt-4">
                    <button
                      type="button"
                      onClick={handleTestInModal}
                      disabled={testingId === 'modal'}
                      className="flex-1 px-4 py-3 bg-muted border border-border text-foreground rounded-xl hover:bg-accent transition font-medium disabled:opacity-50"
                    >
                      {testingId === 'modal' ? t('network.testing') : t('network.testConnection')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowModal(false)}
                      className="flex-1 px-4 py-3 bg-muted border border-border text-foreground rounded-xl hover:bg-accent transition font-medium"
                    >
                      {t('common.cancel')}
                    </button>
                    <button
                      type="submit"
                      className="flex-1 px-4 py-3 bg-brand-500 text-black font-bold rounded-xl transition"
                    >
                      {editingServer ? t('common.update') : t('common.save')}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )
        }

        {/* ── WireGuard Panel Modal ── */}
        {showWgPanel && wgPanelServer && (
          <div className="fixed inset-0 bg-slate-950/45 dark:bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-2.5 sm:p-4" onClick={closeWgPanel}>
            <div className="ao-card border border-teal-500/50 rounded-2xl max-w-[calc(100%-2rem)] sm:max-w-3xl w-full p-4 sm:p-6  max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center justify-between mb-6">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-teal-500 rounded-lg flex items-center justify-center">
                    <Wifi className="w-5 h-5 text-white" />
                  </div>
                  <h2 className="text-xl font-bold text-foreground">WireGuard على الخادم المحلي</h2>
                </div>
                <button onClick={closeWgPanel} className="p-2 text-muted-foreground hover:text-foreground transition-colors" aria-label="إغلاق">
                  <XCircle className="w-6 h-6" />
                </button>
              </div>

              {wgLoading && <p className="text-sm text-teal-400 animate-pulse">جاري قراءة حالة WireGuard من الخادم...</p>}

              {!wgLoading && !wgServerInfo && (
                <div role="alert">تعذّرت قراءة الحالة. <button type="button" className="underline" onClick={() => openWgPanel(wgPanelServer,true)}>إعادة المحاولة</button></div>
              )}
              {!wgLoading && wgServerInfo && !wgServerInfo.installed && (
                <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 mb-4">
                  <p className="text-sm text-amber-400 font-bold mb-1">خادم WireGuard غير مثبت بعد</p>
                  <p className="text-xs text-muted-foreground mb-3">{wgServerInfo.message}</p>
                  <p className="text-xs text-muted-foreground">التشغيل على الخادم الافتراضي</p>
                  <pre className="text-xs font-mono bg-slate-900 text-green-700 dark:text-green-300 p-3 rounded-lg mt-1 overflow-x-auto">bash /var/www/salfanet-radius/frontend/vps-install/install-wg-server.sh</pre>
                </div>
              )}

              {!wgLoading && wgServerInfo?.installed && (
                <>
                  {/* Server Info */}
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
                    {[
                      { label: 'عنوان IP العام', value: wgServerInfo.publicIp },
                      { label: 'منفذ الاستماع', value: `${wgServerInfo.listenPort}/UDP` },
                      { label: 'الشبكة الفرعية', value: wgServerInfo.subnet },
                      { label: 'النظراء المهيّأون', value: wgServerInfo.peersAvailable === false ? 'غير متاح' : wgPeers.length.toString() },
                    ].map(({ label, value }) => (
                      <div key={label} className="bg-teal-500/10 border border-teal-500/20 rounded-xl p-3">
                        <p className="text-teal-400 text-xs mb-1">{label}</p>
                        <p className="font-mono text-sm text-foreground">{value}</p>
                      </div>
                    ))}
                  </div>

                  {/* Server Public Key */}
                  <div className="mb-5 p-3 rounded-xl bg-slate-900 border border-teal-500/20">
                    <p className="text-xs text-teal-400 mb-1">المفتاح العام للخادم (لإعدادات الراوتر)</p>
                    <div className="flex items-center gap-2">
                      <code className="text-xs font-mono text-green-700 dark:text-green-300 flex-1 break-all">{wgServerInfo.publicKey}</code>
                      <button onClick={() => { navigator.clipboard.writeText(wgServerInfo.publicKey || ''); addToast({ type: 'success', title: 'نُسخ المفتاح العام' }); }} className="text-xs text-brand-500 bg-muted px-2 py-1 rounded shrink-0">نسخ</button>
                    </div>
                  </div>

                  {wgServerInfo.publicKey && !!wgServerInfo.listenPort &&
                    (!wgPanelServer.wgEnabled || wgPanelServer.wgPublicKey !== wgServerInfo.publicKey || wgPanelServer.wgPort !== wgServerInfo.listenPort) && (
                    <button type="button" className="mb-4 rounded-lg border border-border px-3 py-2 text-sm" disabled={savingWg}
                      onClick={saveWgAssociation}>
                      {savingWg ? 'جارٍ الحفظ…' : 'ربط المفتاح والمنفذ بسجل ' + wgPanelServer.name}
                    </button>
                  )}

                  <div className="mb-5">
                    <p className="text-sm font-bold text-teal-300 mb-2">أجهزة NAS النظيرة</p>
                    {wgServerInfo.peersAvailable === false ? (
                      <p role="alert">تعذّر جلب النظراء. <button type="button" className="underline" onClick={() => openWgPanel(wgPanelServer,true)}>إعادة المحاولة</button></p>
                    ) : wgPeers.length === 0 ? (
                      <p className="text-xs text-muted-foreground p-3 bg-muted/30 rounded-xl">لا يوجد نظراء مهيّأون حاليًا.</p>
                    ) : (
                      <div className="space-y-2">
                        {wgPeers.map((peer) => (
                          <div key={peer.publicKey} className="flex items-center justify-between p-3 rounded-xl bg-slate-900/60 border border-teal-500/20">
                            <div>
                              <p className="text-xs font-mono text-foreground">{peer.allowedIps || '-'}</p>
                              <p className="text-xs text-muted-foreground">{peer.endpoint || 'العنوان غير متاح'} • {peer.transfer || '-'}</p>
                              <p className="text-xs text-muted-foreground truncate max-w-[200px]">{peer.publicKey}</p>
                              {peer.lastHandshake && <p className="text-xs text-teal-400">آخر مصافحة {formatWIB(peer.lastHandshake, 'dd MMM HH:mm')}</p>}
                            </div>
                            <button onClick={() => handleWgRemovePeer(peer.publicKey)} className="p-1.5 text-red-600 dark:text-red-400 hover:text-red-300 hover:bg-red-500/10 rounded-lg transition-colors" title="حذف النظير">
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Add New Peer */}
                  <div className="p-4 rounded-xl border border-teal-500/30 bg-teal-500/5">
                    <p className="text-sm font-bold text-teal-300 mb-2">إضافة راوتر NAS جديد عبر WireGuard</p>
                    <div className="flex gap-2">
                      <input
                        className="flex-1 px-3 py-2 bg-input border border-border rounded-lg text-foreground text-sm"
                        placeholder="اسم جهاز NAS / الراوتر (مثال: NAS-Mukalla-01)"
                        value={wgNewPeerName}
                        onChange={(e) => setWgNewPeerName(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && handleWgAddPeer()}
                      />
                      <button
                        onClick={handleWgAddPeer}
                        disabled={wgServerInfo.peersAvailable === false || wgAddingPeer || !wgNewPeerName.trim()}
                        className="px-4 py-2 ao-gradient-primary text-white text-sm font-bold rounded-xl hover:brightness-110 transition-colors disabled:opacity-50"
                      >
                        {wgAddingPeer ? '...' : '+ إضافة'}
                      </button>
                    </div>
                    <p className="text-xs text-muted-foreground mt-2">سيولّد الخادم زوج المفاتيح ويخصص عنوان VPN، ثم يظهر سكربت RouterOS 7 تلقائيًا.</p>
                  </div>

                  {/* Generated RouterOS Script */}
                  {wgGeneratedScript && (
                    <div className="mt-4 p-4 rounded-xl bg-slate-900 border border-teal-500/30">
                      <div className="flex items-center justify-between mb-2 min-w-0">
                        <p className="text-sm font-bold text-teal-300">أوامر RouterOS 7 للنسخ إلى طرفية Winbox</p>
                        <button onClick={() => { navigator.clipboard.writeText(wgGeneratedScript); addToast({ type: 'success', title: 'نُسخت الأوامر' }); }} className="text-xs text-brand-500 bg-muted px-2 py-1 rounded">نسخ</button>
                      </div>
                      <pre className="text-xs font-mono text-green-700 dark:text-green-300 whitespace-pre overflow-x-auto max-h-64">{wgGeneratedScript}</pre>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}

        {/* L2TP Control Modal */}
        {showL2tpControl && editingServer && (
          <div className="fixed inset-0 bg-slate-950/45 dark:bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-2.5 sm:p-4">
            <div className="ao-card border border-border rounded-2xl max-w-[calc(100%-2rem)] sm:max-w-2xl w-full p-4 sm:p-6  max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between mb-6">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-primary rounded-lg flex items-center justify-center">
                    <Terminal className="w-5 h-5 text-white" />
                  </div>
                  <h2 className="text-xl font-bold text-foreground">التحكم في L2TP - {editingServer.name}</h2>
                </div>
                <button
                  onClick={() => setShowL2tpControl(false)}
                  className="p-2 text-muted-foreground hover:text-foreground transition-colors"
                 aria-label="إغلاق">
                  <XCircle className="w-6 h-6" />
                </button>
              </div>

              {/* Inline SSH + L2TP Credentials */}
              {!savedSshCredentials ? (
                <div className="mb-6 p-4 rounded-xl border border-border bg-muted/50 dark:bg-slate-900/60">
                  <p className="text-xs font-bold text-brand-500 mb-1">اتصال SSH بخادم RADIUS</p>
                  <p className="text-xs text-muted-foreground mb-3">Target: <span className="text-primary font-medium">{editingServer.name}</span> ({editingServer.host})</p>
                  <input className="w-full px-3 py-2 bg-input border border-border rounded-lg text-foreground text-sm mb-2" placeholder="عنوان الخادم أو اسمه" value={l2tpSshForm.host} onChange={(e) => setL2tpSshForm(p => ({...p, host: e.target.value}))} />
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-2">
                    <NumberInput className="px-3 py-2 bg-input border border-border rounded-lg text-foreground text-sm" placeholder="منفذ SSH" type="number" value={l2tpSshForm.port} onChange={(e) => setL2tpSshForm(p => ({...p, port: e.target.value}))} />
                    <input className="px-3 py-2 bg-input border border-border rounded-lg text-foreground text-sm" placeholder="اسم مستخدم SSH" value={l2tpSshForm.username} onChange={(e) => setL2tpSshForm(p => ({...p, username: e.target.value}))} />
                  </div>
                  <input className="w-full px-3 py-2 bg-input border border-border rounded-lg text-foreground text-sm mb-3" placeholder="كلمة مرور SSH" type="password" value={l2tpSshForm.password} onChange={(e) => setL2tpSshForm(p => ({...p, password: e.target.value}))} />
                  <div className="border-t border-border pt-3">
                    <p className="text-xs font-bold text-brand-500 mb-2">بيانات اتصال L2TP</p>
                    {vpnClientsQuery.isLoading && <p role="status">جارٍ تحميل عملاء L2TP…</p>}
                    {vpnClientsQuery.isError && <p role="alert" className="text-destructive">تعذّر تحميل عملاء L2TP. راجع صلاحيات الإدارة أو <button type="button" className="underline" onClick={() => vpnClientsQuery.refetch()}>أعد المحاولة</button>.</p>}
                    {(() => {
                      const radiusClients = vpnClients.filter(c => c.vpnType === 'l2tp' && c.isRadiusServer);
                      const allL2tp = vpnClients.filter(c => c.vpnType === 'l2tp');
                      return (
                        <div className="mb-2">
                          {allL2tp.length > 0 && radiusClients.length === 0 && (
                            <p className="text-xs text-amber-400 mb-2 p-2 bg-amber-500/10 rounded-lg border border-amber-500/30">لا يوجد عميل VPN (L2TP) مهيأ كخادم RADIUS. افتح قائمة عملاء VPN وفعّل خيار &ldquo;تعيين كخادم RADIUS&rdquo;.</p>
                          )}
                          {radiusClients.length > 0 && (
                            <select
                              className="w-full px-3 py-2 bg-input border border-border rounded-lg text-foreground text-sm"
                              defaultValue=""
                              onChange={(e) => {
                                const client = radiusClients.find(c => c.id === e.target.value);
                                if (client) {
                                  setL2tpSshForm(p => ({
                                    ...p,
                                    l2tpUsername: client.username,
                                    l2tpPassword: client.password,
                                    vpnServerIp: client.vpnServerHost || p.vpnServerIp,
                                  }));
                                }
                              }}
                            >
                              <option value="" disabled>اختر حساب عميل VPN (خادم RADIUS)...</option>
                              {radiusClients.map(c => (
                                <option key={c.id} value={c.id}>
                                  {c.name} - {c.username} ({c.vpnServerHost || 'no host'})
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                      );
                    })()}
                    <input className="w-full px-3 py-2 bg-input border border-border rounded-lg text-foreground text-sm mb-2" placeholder="VPN Server IP (CHR/MikroTik)" value={l2tpSshForm.vpnServerIp} onChange={(e) => setL2tpSshForm(p => ({...p, vpnServerIp: e.target.value}))} />
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-3">
                      <input className="px-3 py-2 bg-input border border-border rounded-lg text-foreground text-sm" placeholder="L2TP Username" value={l2tpSshForm.l2tpUsername} onChange={(e) => setL2tpSshForm(p => ({...p, l2tpUsername: e.target.value}))} />
                      <input className="px-3 py-2 bg-input border border-border rounded-lg text-foreground text-sm" placeholder="L2TP Password" type="password" value={l2tpSshForm.l2tpPassword} onChange={(e) => setL2tpSshForm(p => ({...p, l2tpPassword: e.target.value}))} />
                    </div>
                  </div>
                  <button onClick={handleConnectL2tp} disabled={l2tpLoading} className="w-full px-4 py-2.5 text-sm font-bold bg-brand-500 text-muted rounded-lg hover:bg-cyber-teal transition-colors disabled:opacity-50">
                    {l2tpLoading ? 'جارٍ الاتصال…' : 'الاتصال وفحص الحالة'}
                  </button>
                </div>
              ) : (
                <div className="mb-4 flex items-center justify-between p-3 rounded-xl bg-green-500/10 border border-green-500/30">
                  <p className="text-sm text-green-600 dark:text-green-400">SSH: <span className="font-mono text-foreground">{savedSshCredentials.username}@{savedSshCredentials.host}</span></p>
                  <button onClick={() => { setSavedSshCredentials(null); setL2tpStatus(null); setL2tpLogs([]); try { localStorage.removeItem('l2tp_ssh_credentials'); localStorage.removeItem('l2tp_config'); } catch {} }} className="text-xs text-muted-foreground hover:text-foreground px-2 py-1 bg-muted dark:bg-slate-700 rounded-lg transition-colors">تعديل</button>
                </div>
              )}

              {/* VPN Connection Status */}
              {l2tpStatus && (
                <div className="mb-6">
                  <div className={`p-4 rounded-xl border ${l2tpStatus.connected ? 'bg-green-500/10 border-green-500/40' : 'bg-muted/80 dark:bg-slate-900/80 border-border/40 dark:border-slate-600/40'}`}>
                    <div className="flex items-center gap-3">
                      {l2tpStatus.connected ? <CheckCircle className="w-6 h-6 text-green-600 dark:text-green-400" /> : <XCircle className="w-6 h-6 text-red-600 dark:text-red-400" />}
                      <div>
                        <p className="text-xs text-muted-foreground mb-0.5">نفق VPN</p>
                        <p className={`font-semibold ${l2tpStatus.connected ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
                          {l2tpStatus.connected ? 'Connected' : 'Disconnected'}
                        </p>
                      </div>
                    </div>
                    {l2tpStatus.connected && (
                      <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="bg-muted/50 dark:bg-slate-900/60 rounded-lg p-2">
                          <p className="text-[11px] text-gray-500 mb-0.5">عنوان الخادم في نفق VPN</p>
                          <p className="text-sm font-mono text-foreground">{l2tpStatus.vpnIp ?? '-'}</p>
                        </div>
                        <div className="bg-muted/50 dark:bg-slate-900/60 rounded-lg p-2">
                          <p className="text-[11px] text-gray-500 mb-0.5">Remote (CHR)</p>
                          <p className="text-sm font-mono text-foreground">{l2tpStatus.vpnPeer ?? '-'}</p>
                        </div>
                        <div className="bg-muted/50 dark:bg-slate-900/60 rounded-lg p-2">
                          <p className="text-[11px] text-gray-500 mb-0.5">Interface</p>
                          <p className="text-sm font-mono text-foreground">{l2tpStatus.pppIface ?? '-'}</p>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Pool Config moved to VPN Client page → Konfigurasi VPS Built-in VPN */}

              {/* Control Buttons */}
              <div className="flex flex-wrap gap-3 mb-6">
                <button onClick={() => handleL2tpAction('status', editingServer)} disabled={l2tpLoading} className="px-4 py-2 bg-muted border border-border text-foreground rounded-xl hover:bg-accent transition disabled:opacity-50">
                  {l2tpLoading ? 'Loading...' : 'Refresh Status'}
                </button>
                <button onClick={() => handleL2tpAction('start', editingServer)} disabled={l2tpLoading} className="px-4 py-2 bg-green-500/20 border border-green-500/40 text-green-600 dark:text-green-400 rounded-xl hover:bg-green-500/30 transition disabled:opacity-50">
                  Start Services
                </button>
                <button onClick={() => handleL2tpAction('stop', editingServer)} disabled={l2tpLoading} className="px-4 py-2 bg-red-500/20 border border-red-500/40 text-red-600 dark:text-red-400 rounded-xl hover:bg-red-500/30 transition disabled:opacity-50">
                  Stop Services
                </button>
                <button onClick={() => handleL2tpAction('restart', editingServer)} disabled={l2tpLoading} className="px-4 py-2 bg-amber-500/20 border border-amber-500/40 text-amber-400 rounded-xl hover:bg-amber-500/30 transition disabled:opacity-50">
                  Restart
                </button>
                <button onClick={() => handleL2tpAction('configure', editingServer)} disabled={l2tpLoading} className="px-4 py-2 bg-primary/10 border border-border text-primary rounded-xl hover:bg-primary/10 transition disabled:opacity-50">
                  Configure
                </button>
                <button onClick={() => handleL2tpAction('logs', editingServer)} disabled={l2tpLoading} className="px-4 py-2 bg-muted border border-border text-foreground rounded-xl hover:bg-accent transition disabled:opacity-50">
                  Logs
                </button>
              </div>

              {l2tpLogs.length > 0 && (
                <div className="p-4 bg-slate-950 rounded-xl border border-border max-h-60 overflow-y-auto">
                  <p className="text-brand-500 text-xs mb-2">{t('network.recentLogs')}</p>
                  <pre className="text-xs text-muted-foreground font-mono whitespace-pre-wrap">{l2tpLogs.join('\n')}</pre>
                </div>
              )}
            </div>
          </div>
        )}

      </main >
    </>
  );
}

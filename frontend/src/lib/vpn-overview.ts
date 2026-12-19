type ServerFlags = {
  isActive:boolean;
  l2tpEnabled:boolean;
  sstpEnabled:boolean;
  pptpEnabled:boolean;
  openVpnEnabled:boolean;
  wgEnabled:boolean;
};

// These flags describe enabled configuration. They do not prove that a tunnel is connected.
export function configuredServer(server:ServerFlags) {
  return server.l2tpEnabled || server.sstpEnabled || server.pptpEnabled || server.wgEnabled || server.openVpnEnabled;
}

export function vpnStatistics(servers:ServerFlags[]) {
  const counts = {totalServers:servers.length,activeServers:0,l2tpServers:0,sstpServers:0};
  for (const server of servers) {
    if (!server.isActive || !configuredServer(server)) continue;
    counts.activeServers++;
    if (server.l2tpEnabled) counts.l2tpServers++;
    if (server.sstpEnabled) counts.sstpServers++;
  }
  return counts;
}

export function builtinNeeds(clients:{vpnServerId:string}[],settings:boolean,adding:boolean,type:string) {
  return {
    wg:settings || (adding && type === 'wireguard') || clients.some(c => c.vpnServerId === '__vps_wg_server__'),
    l2tp:settings || (adding && type === 'l2tp') || clients.some(c => c.vpnServerId === '__vps_l2tp_server__'),
  };
}

export interface RouterSettings {
  id: string
  name: string
  type: string
  authMode: string
  ipAddress: string
  nasname: string
  username?: string
  port: number
  vpnClientId?: string
  description?: string
  latitude?: number | null
  longitude?: number | null
  updatedAt?: string
}

export function routerForm(router?: RouterSettings) {
  return {
    name: router?.name ?? '', type: router?.type ?? 'mikrotik', authMode: router?.authMode ?? 'radius',
    ipAddress: router?.ipAddress ?? '', nasIpAddress: router?.nasname ?? '',
    username: router?.username ?? '', port: String(router?.port ?? 8728),
    password: '', secret: '', description: router?.description ?? '', vpnClientId: router?.vpnClientId ?? '',
    latitude: String(router?.latitude ?? ''), longitude: String(router?.longitude ?? ''),
  }
}

export function routerPayload(form: ReturnType<typeof routerForm>, current: RouterSettings | null) {
  const before = routerForm(current ?? undefined)
  const data: Record<string, string | number | null> = {}
  for (const key of ['name', 'type', 'ipAddress', 'nasIpAddress', 'description', 'vpnClientId', 'latitude', 'longitude',
    'username', 'password', 'port', 'authMode', 'secret'] as const) {
    if (form.type !== 'mikrotik' && ['username', 'password', 'port', 'authMode'].includes(key)) continue
    const value = key === 'password' ? form[key] : form[key].trim()
    if ((key === 'password' || key === 'secret' || key === 'nasIpAddress') && !value.trim()) continue
    if (current && value === before[key]) continue
    if (key === 'latitude' || key === 'longitude') {
      if (current && value && before[key] && Number(value) === Number(before[key])) continue
      data[key] = value ? Number(value) : null
    } else {
      data[key] = key === 'port' ? Number(value) : value
    }
  }
  return current ? { id: current.id, expectedUpdatedAt: current.updatedAt, ...data } : data
}

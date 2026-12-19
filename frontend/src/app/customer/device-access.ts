'use client';

import { useEffect, useState } from 'react';
import { apiCustomer } from '@/lib/api';

interface Availability { available: boolean; reason?: string }
interface Profile<T> {
  success: boolean;
  user: T;
  capabilities?: { wifi?: Availability; modemRestart?: Availability };
}

const unavailable = {
  available: false,
  reason: 'لم تؤكد الشبكة توفر إدارة المودم لهذا الحساب. تواصل مع الدعم.',
  restartReason: 'إعادة تشغيل المودم عن بُعد غير مدعومة في هذا الإصدار.',
};

export function deviceAccess(profile?: Profile<unknown>) {
  const wifi = profile?.capabilities?.wifi;
  return {
    available: profile?.success === true && wifi?.available === true,
    reason: wifi?.reason || unavailable.reason,
    restartReason: profile?.capabilities?.modemRestart?.reason || unavailable.restartReason,
  };
}

// The layout and the page often mount together. Share only an in-flight
// profile read for the same session. Never persist a device grant in storage.
let current: { token: string; request: Promise<Profile<unknown>> } | undefined;
export function readCustomerProfile<T = unknown>() {
  const token = localStorage.getItem('customer_token');
  if (!token) return Promise.reject(new Error('تسجيل الدخول مطلوب.'));
  if (!current || current.token !== token) {
    const request = apiCustomer<Profile<unknown>>('/api/customer/me', { cache: 'no-store' })
      .finally(() => { if (current?.request === request) current = undefined; });
    current = { token, request };
  }
  return current.request as Promise<Profile<T>>;
}

export function useDeviceAccess(enabled = true) {
  const [access, setAccess] = useState<typeof unavailable | null>(null);
  useEffect(() => {
    setAccess(null);
    if (!enabled) return;
    let active = true;
    readCustomerProfile().then(profile => {
      if (active) setAccess(deviceAccess(profile));
    }).catch(() => { if (active) setAccess(unavailable); });
    return () => { active = false; };
  }, [enabled]);
  return enabled ? access : null;
}

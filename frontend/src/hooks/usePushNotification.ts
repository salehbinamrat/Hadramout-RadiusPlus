'use client';

import { agentPortalHeaders, getAgentBinding } from '@/lib/api/agent-session';
import { useCallback, useEffect, useMemo, useState } from 'react';

export type PushRole = 'customer' | 'agent' | 'admin' | 'technician';

interface PushRoleConfig {
  /** localStorage key for Bearer token (customer). null = use cookies (agent/admin/technician) */
  tokenKey?: string | null;
  /** Subscribe endpoint */
  subscribeUrl: string;
  /** Unsubscribe endpoint */
  unsubscribeUrl: string;
  /** Extra body fields to send with subscribe (e.g. technicianId) */
  extraBody?: Record<string, string>;
  /** Credentials mode for fetch */
  credentials?: RequestCredentials;
  /** Session label for error messages */
  sessionLabel: string;
}

const ROLE_CONFIGS: Record<PushRole, PushRoleConfig> = {
  customer: {
    tokenKey: 'customer_token',
    subscribeUrl: '/api/push/subscribe',
    unsubscribeUrl: '/api/push/unsubscribe',
    sessionLabel: 'جلسة المشترك',
  },
  agent: {
    tokenKey: null,
    credentials: 'same-origin',
    subscribeUrl: '/api/push/agent-subscribe',
    unsubscribeUrl: '/api/push/agent-unsubscribe',
    sessionLabel: 'جلسة الموزع',
  },
  admin: {
    tokenKey: null,
    subscribeUrl: '/api/push/admin-subscribe',
    unsubscribeUrl: '/api/push/admin-unsubscribe',
    credentials: 'include',
    sessionLabel: 'جلسة الإدارة',
  },
  technician: {
    tokenKey: null,
    subscribeUrl: '/api/push/technician-subscribe',
    unsubscribeUrl: '/api/push/technician-unsubscribe',
    credentials: 'same-origin',
    sessionLabel: 'جلسة الفني',
  },
};

function urlBase64ToUint8Array(base64String: string) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);

  for (let index = 0; index < rawData.length; index += 1) {
    outputArray[index] = rawData.charCodeAt(index);
  }

  return outputArray;
}

async function registerServiceWorker() {
  const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  await navigator.serviceWorker.ready;
  return registration;
}

export function usePushNotification(role: PushRole = 'customer', extraBody?: Record<string, string>) {
  // Memoized: without this, `config` is a new object every render, so the
  // `refresh` useCallback below (and the useEffect that runs it) got a new
  // identity every render too — re-running the subscription check +
  // "silent sync" POST on every re-render of whatever mounts this hook,
  // not just on mount/focus as intended. `extraBody` is usually an inline
  // literal (e.g. `{ technicianId: id }`), so it is serialized for a stable
  // dependency instead of being compared by reference.
  const extraBodyKey = extraBody ? JSON.stringify(extraBody) : '';
  const config = useMemo(
    () => ({ ...ROLE_CONFIGS[role], extraBody: { ...ROLE_CONFIGS[role].extraBody, ...(extraBodyKey ? JSON.parse(extraBodyKey) : {}) } }),
    [role, extraBodyKey]
  );

  const [isSupported, setIsSupported] = useState(false);
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission>('default');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const binding = role === 'agent' ? getAgentBinding() : null;
  const buildHeaders = useCallback(() => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (config.tokenKey) {
      const token = localStorage.getItem(config.tokenKey);
      if (token) headers.Authorization = `Bearer ${token}`;
    }
    if (role === 'agent') {
      if (!binding || binding !== getAgentBinding()) throw new Error('تغيّرت الجلسة.');
      Object.assign(headers, agentPortalHeaders());
    }
    return headers;
  }, [config.tokenKey, role, binding]);

  const getToken = useCallback(() => {
    if (role === 'agent') return getAgentBinding();
    return config.tokenKey ? localStorage.getItem(config.tokenKey) : 'cookie';
  }, [config.tokenKey, role]);

  const refresh = useCallback(async () => {
    if (typeof window === 'undefined') return;

    const supported = 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;
    setIsSupported(supported);

    if (!supported) {
      setPermission('default');
      setIsSubscribed(false);
      return;
    }

    setPermission(Notification.permission);

    try {
      const registration = await registerServiceWorker();
      const subscription = await registration.pushManager.getSubscription();
      if (role !== 'agent' || !subscription) setIsSubscribed(Boolean(subscription));

      if (subscription) {
        const token = getToken();
        if (token) {
          const sync = fetch(config.subscribeUrl, {
            method: 'POST',
            headers: buildHeaders(),
            credentials: config.credentials,
            ...(role === 'agent' ? { mode: 'same-origin', redirect: 'error' } as const : {}),
            body: JSON.stringify({ ...config.extraBody, subscription: subscription.toJSON() }),
          });
          if (role === 'agent') {
            const response = await sync;
            const saved = response.ok && (await response.json()).success === true;
            setIsSubscribed(saved);
            if (!saved) setError('لم يؤكد الخادم تسجيل هذا الجهاز للإشعارات.');
          } else {
            void sync.catch(() => { /* silent sync */ });
          }
        }
      }
    } catch {
      if (role === 'agent') setIsSubscribed(false);
      setError('تعذر تهيئة خدمة الإشعارات الفورية.');
    }
  }, [config, buildHeaders, getToken, role]);

  useEffect(() => {
    void refresh();

    const handleFocus = () => { void refresh(); };
    window.addEventListener('focus', handleFocus);
    return () => window.removeEventListener('focus', handleFocus);
  }, [refresh]);

  const subscribe = useCallback(async () => {
    if (typeof window === 'undefined') return false;

    setError(null);
    setIsLoading(true);

    try {
      if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
        throw new Error('لا يدعم هذا المتصفح الإشعارات الفورية.');
      }

      const token = getToken();
      if (!token) {
        throw new Error(`لم يتم العثور على ${config.sessionLabel}. يرجى تسجيل الدخول مجددًا.`);
      }

      let currentPermission = Notification.permission;
      if (currentPermission !== 'granted') {
        currentPermission = await Notification.requestPermission();
      }
      setPermission(currentPermission);

      if (currentPermission !== 'granted') {
        throw new Error('لم يُمنح إذن الإشعارات.');
      }

      const vapidResponse = await fetch('/api/push/vapid-public-key');
      const vapidData = await vapidResponse.json();

      if (!vapidResponse.ok || !vapidData.publicKey) {
        throw new Error(vapidData.error || 'مفتاح VAPID العام غير متاح.');
      }

      const registration = await registerServiceWorker();
      let subscription = await registration.pushManager.getSubscription();

      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidData.publicKey),
        });
      }

      const response = await fetch(config.subscribeUrl, {
        method: 'POST',
        headers: buildHeaders(),
        credentials: config.credentials,
        ...(role === 'agent' ? { mode: 'same-origin', redirect: 'error' } as const : {}),
        body: JSON.stringify({ ...config.extraBody, subscription: subscription.toJSON() }),
      });

      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(result.error || 'تعذر حفظ اشتراك الإشعارات.');
      }

      setIsSubscribed(true);
      return true;
    } catch (subscribeError: unknown) {
      setError((subscribeError instanceof Error ? subscribeError.message : String(subscribeError)) || 'تعذر تفعيل الإشعارات الفورية.');
      setIsSubscribed(false);
      return false;
    } finally {
      setIsLoading(false);
    }
  }, [config, buildHeaders, getToken, role]);

  const unsubscribe = useCallback(async () => {
    if (typeof window === 'undefined') return false;

    setError(null);
    setIsLoading(true);

    try {
      const token = getToken();
      if (!token) {
        throw new Error(`لم يتم العثور على ${config.sessionLabel}. يرجى تسجيل الدخول مجددًا.`);
      }

      const registration = await registerServiceWorker();
      const subscription = await registration.pushManager.getSubscription();
      const endpoint = subscription?.endpoint;

      if (!endpoint && role === 'agent') {
        setIsSubscribed(false);
        return true;
      }
      if (role === 'agent' && token !== getToken()) throw new Error('تغيّرت الجلسة.');
      if (subscription) await subscription.unsubscribe();

      const response = await fetch(config.unsubscribeUrl, {
        method: 'POST',
        headers: buildHeaders(),
        credentials: config.credentials,
        ...(role === 'agent' ? { mode: 'same-origin', redirect: 'error' } as const : {}),
        body: JSON.stringify({ ...config.extraBody, endpoint }),
      });

      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(result.error || 'تعذر إزالة اشتراك الإشعارات.');
      }

      setIsSubscribed(false);
      return true;
    } catch (unsubscribeError: unknown) {
      setError((unsubscribeError instanceof Error ? unsubscribeError.message : String(unsubscribeError)) || 'تعذر تعطيل الإشعارات الفورية.');
      return false;
    } finally {
      setIsLoading(false);
    }
  }, [config, buildHeaders, getToken, role]);

  return {
    isSupported,
    isSubscribed,
    permission,
    isLoading,
    error,
    subscribe,
    unsubscribe,
    refresh,
  };
}
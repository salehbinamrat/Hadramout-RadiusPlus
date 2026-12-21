'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { Bell, Check, CheckCheck, Trash2, X, AlertTriangle, TrendingUp, TrendingDown } from 'lucide-react';
import { formatWIB, nowWIB } from '@/lib/timezone';
import { useToast } from '@/components/cyberpunk/CyberToast';
import { useVisibleRead } from '@/hooks/useVisibleRead';
import { apiAgent } from '@/lib/api';

interface Notification {
  id: string;
  type: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

const getToastType = (type: string): 'success' | 'warning' | 'info' | 'error' => {
  switch (type) {
    case 'deposit_success': return 'success';
    case 'deposit_request_submitted': return 'info';
    case 'deposit_rejected': return 'warning';
    case 'voucher_generated': return 'success';
    case 'voucher_sold': return 'success';
    case 'low_balance': return 'warning';
    case 'voucher_deleted': return 'warning';
    default: return 'info';
  }
};

export default function AgentNotificationDropdown() {
  const [isOpen, setIsOpen] = useState(false);
  const [anchors, setAnchors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const seen = useRef<Set<string> | null>(null);
  const { addToast } = useToast();
  const read = useCallback(async (signal: AbortSignal) => {
    const after = anchors.at(-1);
    const query = new URLSearchParams({ limit: '10' });
    if (after) query.set('after', after);
    const data = await apiAgent<{
      success: boolean;
      notifications: Notification[];
      unreadCount: number;
      nextCursor: string | null;
    }>(`/api/agent/notifications?${query}`, { signal });
    if (!data?.success || !Array.isArray(data.notifications) || !Number.isInteger(data.unreadCount)) throw new Error();
    return data;
  }, [anchors]);
  const result = useVisibleRead(read, 15000);
  const notifications = result?.data?.notifications ?? [];
  const unreadCount = result?.data?.unreadCount ?? 0;
  const next = result?.data?.nextCursor;

  useEffect(() => {
    if (!result?.data || anchors.length) return;
    const last = seen.current;
    const recent = nowWIB().getTime() - 15 * 60000;
    const fresh = result.data.notifications.filter(n => !n.isRead && !last?.has(n.id) && Date.parse(n.createdAt) > recent);
    for (const n of fresh.slice(0, 3)) {
      addToast({ type: getToastType(n.type), title: n.title, description: n.message, duration: 7000 });
    }
    // Bound the deduplication history for tabs kept open for days.
    seen.current = new Set([...(last ?? []), ...result.data.notifications.map(n => n.id)].slice(-100));
  }, [result, anchors, addToast]);

  useEffect(() => {
    if (!isOpen) return;
    function close() {
      setIsOpen(false);
      if (anchors.length) setAnchors([]);
    }
    const outside = (event: MouseEvent) => {
      if (!dropdownRef.current?.contains(event.target as Node)) close();
    };
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    document.addEventListener('mousedown', outside);
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('mousedown', outside);
      document.removeEventListener('keydown', keydown);
    };
  }, [isOpen, anchors]);

  async function update(action: 'delete' | 'read' | 'all', id?: string) {
    if (saving) return;
    setSaving(true);
    try {
      if (action === 'delete' && id) {
        await apiAgent(`/api/agent/notifications?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
      } else {
        await apiAgent('/api/agent/notifications', {
          method: 'PUT', body: JSON.stringify(action === 'all' ? { markAll: true } : { notificationIds: [id] }),
        });
      }
      setAnchors(previous => action === 'delete' && notifications.length === 1 ? [] : [...previous]);
    } catch {
      addToast({ type: 'error', title: 'تعذّر تحديث الإشعارات. أعد المحاولة.' });
    } finally {
      setSaving(false);
    }
  }

  const getNotificationIcon = (type: string) => {
    const iconClass = 'w-5 h-5';
    switch (type) {
      case 'voucher_generated':
        return <Bell className={`${iconClass} text-cyber-cyan drop-`} />;
      case 'deposit_success':
        return <Check className={`${iconClass} text-cyber-green drop-`} />;
      case 'deposit_request_submitted':
        return <Bell className={`${iconClass} text-cyber-cyan drop-`} />;
      case 'deposit_rejected':
        return <X className={`${iconClass} text-cyber-pink drop-`} />;
      case 'low_balance':
        return <AlertTriangle className={`${iconClass} text-cyber-pink drop-`} />;
      case 'voucher_sold':
        return <CheckCheck className={`${iconClass} text-cyber-green drop-`} />;
      case 'voucher_deleted':
        return <Trash2 className={`${iconClass} text-cyber-pink drop-`} />;
      case 'balance_added':
        return <TrendingUp className={`${iconClass} text-cyber-green drop-`} />;
      case 'balance_deducted':
        return <TrendingDown className={`${iconClass} text-cyber-pink drop-`} />;
      default:
        return <Bell className={`${iconClass} text-cyber-purple drop-`} />;
    }
  };

  const getNotificationBg = (type: string) => {
    switch (type) {
      case 'voucher_generated':
        return 'bg-cyber-cyan/30 border-cyber-cyan/70';
      case 'deposit_success':
        return 'bg-cyber-green/30 border-cyber-green/70';
      case 'deposit_request_submitted':
        return 'bg-cyber-cyan/30 border-cyber-cyan/70';
      case 'deposit_rejected':
        return 'bg-cyber-red/30 border-cyber-red/70';
      case 'low_balance':
        return 'bg-cyber-red/30 border-cyber-red/70';
      case 'voucher_sold':
        return 'bg-cyber-green/30 border-cyber-green/70';
      case 'voucher_deleted':
        return 'bg-cyber-red/30 border-cyber-red/70';
      case 'balance_added':
        return 'bg-cyber-green/30 border-cyber-green/70';
      case 'balance_deducted':
        return 'bg-cyber-red/30 border-cyber-red/70';
      default:
        return 'bg-cyber-purple/30 border-cyber-purple/70';
    }
  };

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        aria-label="الإشعارات"
        aria-expanded={isOpen}
        onClick={() => {
          if (isOpen && anchors.length) setAnchors([]);
          setIsOpen(!isOpen);
        }}
        className="relative p-2 rounded-xl hover:bg-primary/10 dark:hover:bg-cyber-purple/10 transition"
      >
        <Bell className="h-5 w-5 text-foreground dark:text-cyber-lavender" />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 bg-brand-500 text-white text-xs font-bold rounded-full w-5 h-5 flex items-center justify-center ">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {isOpen && (
        <div className="fixed inset-x-3 top-16 sm:absolute sm:inset-x-auto sm:end-0 sm:top-full sm:mt-2 sm:w-80 md:w-96 bg-card border border-purple-200 dark:border-cyber-cyan/50 rounded-2xl  z-[9999] overflow-hidden">
          <div className="px-4 py-3 bg-cyan-50 dark:bg-brand-500 border-b border-purple-200 dark:border-cyber-cyan/30 flex items-center justify-between">
            <h3 className="text-base font-bold text-foreground">الإشعارات</h3>
            {notifications.length > 0 && (
              <button
                disabled={saving} onClick={() => update('all')}
                className="text-xs text-cyber-green hover:text-cyber-cyan transition font-bold"
              >
                تحديد الكل كمقروء
              </button>
            )}
          </div>

          <div className="max-h-[min(400px,60dvh)] overflow-y-auto" key={anchors.length}>
            {!result ? <p role="status" className="p-4">تحميل الإشعارات…</p> : result.error ? (
              <div role="alert" className="p-4">
                <p>تعذّر تحديث الإشعارات.</p>
                <button className="py-2 underline" onClick={() => setAnchors([])}>إعادة تحميل الأحدث</button>
              </div>
            ) : notifications.length === 0 ? (
              <div className="p-4 sm:p-8 text-center">
                <Bell className="h-12 w-12 text-purple-300 dark:text-cyber-cyan/40 mx-auto mb-3" />
                <p className="text-sm font-medium text-foreground">لا توجد إشعارات بعد</p>
                <p className="text-xs text-slate-500 dark:text-cyber-lavender/60 mt-1">ستظهر الإشعارات هنا</p>
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-cyber-purple/20">
                {notifications.map((notification) => (
                  <div
                    key={notification.id}
                    className={`p-4 hover:bg-purple-50 dark:hover:bg-cyber-purple/10 transition ${
                      !notification.isRead ? 'bg-cyan-50 dark:bg-brand-500 border-l-4 border-purple-400 dark:border-cyber-cyan' : 'bg-card'
                    }`}
                  >
                    <div className="flex gap-3">
                      <div className={`p-2.5 rounded-xl border-2 ${getNotificationBg(notification.type)} `}>
                        {getNotificationIcon(notification.type)}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between gap-2 min-w-0 mb-1.5">
                          <h4 className="text-sm font-bold text-foreground truncate">
                            {notification.title}
                          </h4>
                          <button
                            disabled={saving} onClick={() => update('delete', notification.id)}
                            className="p-1.5 hover:bg-cyber-red/30 rounded-lg transition flex-shrink-0 border border-cyber-red/30"
                           aria-label="حذف">
                            <Trash2 className="h-3.5 w-3.5 text-cyber-pink" />
                          </button>
                        </div>
                        <p className="text-xs text-slate-800 dark:text-cyber-lavender/90 mb-2 line-clamp-2 leading-relaxed">
                          {notification.message}
                        </p>
                        <div className="flex items-center justify-between">
                          <span className="text-xs text-slate-600 dark:text-cyber-cyan/80 font-medium">
                            {formatWIB(new Date(notification.createdAt), 'dd MMM HH:mm')}
                          </span>
                          {!notification.isRead && (
                            <button
                              disabled={saving} onClick={() => update('read', notification.id)}
                              className="text-xs text-cyber-green hover:text-cyber-cyan transition font-bold px-2 py-1 rounded-lg bg-cyber-green/10 hover:bg-cyber-green/20 border border-cyber-green/30"
                            >
                              تحديد كمقروء
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
          {(anchors.length > 0 || next) && (
            <nav aria-label="صفحات الإشعارات" className="border-t flex justify-between gap-3 px-4 text-sm">
              <button className="py-3 disabled:opacity-50" disabled={!anchors.length || saving}
                onClick={() => setAnchors(anchors.slice(0, -1))}>الأحدث</button>
              <button className="py-3 disabled:opacity-50" disabled={!next || saving}
                onClick={() => next && setAnchors([...anchors, next])}>الأقدم</button>
            </nav>
          )}
        </div>
      )}
    </div>
  );
}

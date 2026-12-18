'use client';

export const dynamic = 'force-dynamic';

import { useState, useEffect, useCallback, useRef } from 'react';
import {
  Loader2,
  MapPin,
  MessageCircle,
  MessageSquare,
  Phone,
  Play,
  RefreshCcw,
  Search,
  Ticket,
  X,
} from 'lucide-react';
import { useToast } from '@/components/cyberpunk/CyberToast';
import { formatWIB } from '@/lib/timezone';
import { useTranslation } from '@/hooks/useTranslation';
import { apiAdmin, ApiError } from '@/lib/api/client';
import { normalizeStoredCustomerWhatsApp } from '@/lib/customer-support-whatsapp';
import {
  CategoryBadge,
  Fact,
  PriorityBadge,
  ReplyComposer,
  StatusBadge,
  TicketThread,
  uploadAll,
  type ReplyPayload,
  type ThreadMessage,
} from '@/components/tickets/ticket-ui';

interface TicketData {
  id: string;
  ticketNumber: string;
  customerName: string;
  customerPhone: string;
  subject: string;
  description: string;
  attachments: string | null;
  priority: string;
  status: string;
  assignedToId: string | null;
  assignedToType: string | null;
  createdAt: string;
  resolvedAt: string | null;
  estimatedRepair?: string | null;
  category: { id: string; name: string; color: string | null } | null;
  customer: { id: string; username: string; name: string; phone: string } | null;
  _count: { messages: number };
}

function formatDate(d: string) {
  return formatWIB(d, 'd MMM yyyy, HH:mm');
}

const BTN = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50';
const BTN_PRIMARY = `${BTN} bg-primary text-primary-foreground hover:bg-primary/90`;
const BTN_OUTLINE = `${BTN} border border-border text-foreground hover:bg-muted`;

export default function TechnicianTicketsPage() {
  const { t } = useTranslation();
  const { addToast } = useToast();

  const STATUS_TABS: { value: string; label: string }[] = [
    { value: '', label: 'الكل' },
    { value: 'OPEN', label: t('techPortal.statusOpen') },
    { value: 'IN_PROGRESS', label: t('techPortal.statusInProgress') },
    { value: 'WAITING_CUSTOMER', label: t('techPortal.statusWaitingCustomer') },
    { value: 'RESOLVED', label: t('techPortal.statusResolved') },
    { value: 'CLOSED', label: t('techPortal.statusClosed') },
  ];
  const statusLabel = (s: string) => STATUS_TABS.find((tab) => tab.value === s)?.label ?? s;

  const [tickets, setTickets] = useState<TicketData[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const listRequestRef = useRef(0);
  const threadRequestRef = useRef(0);
  const activeTicketRef = useRef<string | null>(null);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [filterStatus, setFilterStatus] = useState('');
  const [filterPriority, setFilterPriority] = useState('');
  const [search, setSearch] = useState('');
  const [showMine, setShowMine] = useState(false);

  const [detailTicket, setDetailTicket] = useState<TicketData | null>(null);
  const [messages, setMessages] = useState<ThreadMessage[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [mobileTab, setMobileTab] = useState<'chat' | 'info'>('chat');
  const [gpsLoading, setGpsLoading] = useState(false);

  const threadEndRef = useRef<HTMLDivElement>(null);

  const loadTickets = useCallback(async () => {
    const request = ++listRequestRef.current;
    setLoading(true);
    setLoadError(false);
    try {
      const p = new URLSearchParams();
      if (filterStatus) p.set('status', filterStatus);
      if (filterPriority) p.set('priority', filterPriority);
      if (search) p.set('search', search);
      if (showMine) p.set('mine', 'true');
      const data = await apiAdmin<{ tickets?: TicketData[] }>(`/api/technician/tickets?${p}`);
      if (request !== listRequestRef.current) return;
      if (!Array.isArray(data.tickets)) throw new Error('استجابة التذاكر غير صالحة');
      setTickets(data.tickets);
    } catch {
      if (request === listRequestRef.current) {
        setLoadError(true);
        addToast({ type: 'error', title: t('techPortal.failedLoadTickets') });
      }
    } finally {
      if (request === listRequestRef.current) setLoading(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterStatus, filterPriority, search, showMine]);

  useEffect(() => { loadTickets(); }, [loadTickets]);

  // `silent` is the background refresh: no spinner, no scrolling, no error toast.
  const loadMessages = useCallback(async (ticketId: string, silent = false) => {
    if (activeTicketRef.current !== ticketId) return;
    const request = ++threadRequestRef.current;
    const isCurrent = () => activeTicketRef.current === ticketId && request === threadRequestRef.current;
    if (!silent) setMessagesLoading(true);
    try {
      const data = await apiAdmin<ThreadMessage[]>(`/api/technician/tickets?ticketId=${encodeURIComponent(ticketId)}`);
      if (!isCurrent()) return;
      if (!Array.isArray(data)) throw new Error('استجابة الرسائل غير صالحة');
      setMessages(data);
      if (!silent) setTimeout(() => { if (isCurrent()) threadEndRef.current?.scrollIntoView({ block: 'end' }); }, 50);
    } catch (error) {
      if (!isCurrent()) return;
      if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
        // Revoked access must clear the active thread even during silent polling.
        closeDetail();
        ++listRequestRef.current;
        setLoading(false);
        setTickets(prev => error.status === 401 ? [] : prev.filter(ticket => ticket.id !== ticketId));
        addToast({ type: 'error', title: 'لم تعد لديك صلاحية الوصول إلى هذه التذكرة.' });
      } else if (!silent) {
        addToast({ type: 'error', title: 'تعذر تحميل رسائل التذكرة' });
      }
    } finally {
      if (isCurrent()) setMessagesLoading(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Replies, photos and notes from the customer, admin or another technician show up without reopening the ticket.
  useEffect(() => {
    if (!detailTicket) return;
    const id = detailTicket.id;
    const timer = setInterval(() => { void loadMessages(id, true); }, 15000);
    return () => clearInterval(timer);
  }, [detailTicket, loadMessages]);

  // Escape closes the ticket window, as a dialog should.
  useEffect(() => {
    if (!detailTicket) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeDetail(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [detailTicket]);

  async function openDetail(ticket: TicketData) {
    activeTicketRef.current = ticket.id;
    setDetailTicket(ticket);
    setMobileTab('chat');
    setMessages([]);
    await loadMessages(ticket.id);
  }

  function closeDetail() {
    activeTicketRef.current = null;
    ++threadRequestRef.current;
    setMessagesLoading(false);
    setDetailTicket(null);
    setMessages([]);
  }

  async function doAction(ticketId: string, action: string, extra?: Record<string, unknown>) {
    setActionLoading(ticketId + action);
    try {
      const result = await apiAdmin<{ ticket?: { id: string; status: string; assignedToId: string | null; assignedToType: string | null } }>('/api/technician/tickets', {
        method: 'PATCH',
        body: JSON.stringify({ ticketId, action, ...extra }),
      });
      addToast({ type: 'success', title: t('techPortal.actionCompleted') });
      await loadTickets();
      if (activeTicketRef.current === ticketId && result.ticket?.id === ticketId) {
        const updated = result.ticket;
        setDetailTicket(prev => prev?.id === ticketId ? { ...prev, status: updated.status, assignedToId: updated.assignedToId, assignedToType: updated.assignedToType } : prev);
        await loadMessages(ticketId, true);
      }
    } catch (e: unknown) {
      addToast({ type: 'error', title: 'تعذر تنفيذ الإجراء', description: (e as Error).message });
    } finally {
      setActionLoading(null);
    }
  }

  function addGps(insert: (text: string) => void) {
    if (!navigator.geolocation) {
      addToast({ type: 'error', title: 'تحديد الموقع غير متاح على هذا الجهاز' });
      return;
    }
    setGpsLoading(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        insert(`الموقع: ${latitude.toFixed(6)}, ${longitude.toFixed(6)}\nhttps://maps.google.com/?q=${latitude},${longitude}`);
        setGpsLoading(false);
      },
      (err) => {
        setGpsLoading(false);
        addToast({ type: 'error', title: 'تعذر تحديد الموقع', description: err.message });
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
    );
  }

  async function sendReply({ text, files, internal }: ReplyPayload) {
    if (!detailTicket) return false;
    try {
      const attachments = await uploadAll(files, (form) =>
        apiAdmin<{ url?: string; error?: string }>('/api/technician/upload', { method: 'POST', body: form }),
      );
      await apiAdmin('/api/technician/tickets', {
        method: 'PATCH',
        body: JSON.stringify({
          ticketId: detailTicket.id,
          action: 'reply',
          message: text || undefined,
          attachments: attachments.length > 0 ? attachments : undefined,
          isInternal: internal,
        }),
      });
      await loadMessages(detailTicket.id);
      return true;
    } catch (e: unknown) {
      addToast({ type: 'error', title: 'تعذر إرسال الرد', description: (e as Error).message });
      return false;
    }
  }

  /** The next step a technician takes on a ticket in this state, or null when there is none. */
  function nextActions(ticket: TicketData, full: boolean) {
    const busy = !!actionLoading?.startsWith(ticket.id);
    const spin = busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null;
    const done = ticket.status === 'RESOLVED' || ticket.status === 'CLOSED';
    const w = full ? ' w-full' : '';
    return (
      <>
        {!ticket.assignedToId && !done && (
          <button onClick={() => doAction(ticket.id, 'claim')} disabled={busy} className={BTN_PRIMARY + w}>
            {spin ?? <Play className="h-4 w-4" aria-hidden="true" />} استلام التذكرة
          </button>
        )}
      </>
    );
  }

  const FIELD = 'min-h-10 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary';

  const whatsappNumber = normalizeStoredCustomerWhatsApp(detailTicket?.customerPhone);
  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4 lg:p-6">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold text-foreground">{t('techPortal.tickets')}</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">{t('techPortal.ticketsSubtitle')}</p>
        </div>
        <button onClick={loadTickets} disabled={loading} className={BTN_OUTLINE}>
          <RefreshCcw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span className="hidden sm:inline">{t('techPortal.refresh')}</span>
        </button>
      </header>

      <div className="space-y-3">
        <div role="tablist" aria-label="تصفية الحالة" className="flex flex-wrap gap-1.5">
          {STATUS_TABS.map((tab) => (
            <button
              key={tab.value || 'all'}
              role="tab"
              aria-selected={filterStatus === tab.value}
              onClick={() => setFilterStatus(tab.value)}
              className={`min-h-9 shrink-0 rounded-lg px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                filterStatus === tab.value ? 'bg-foreground text-background' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-0 flex-1 basis-56">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('techPortal.searchTicket')}
              aria-label={t('techPortal.searchTicket')}
              className={`${FIELD} w-full pl-9`}
            />
          </div>
          <select value={filterPriority} onChange={(e) => setFilterPriority(e.target.value)} aria-label="الأولوية" className={FIELD}>
            <option value="">{t('techPortal.allPriority')}</option>
            <option value="URGENT">{t('techPortal.priorityUrgent')}</option>
            <option value="HIGH">{t('techPortal.priorityHigh')}</option>
            <option value="MEDIUM">{t('techPortal.priorityMedium')}</option>
            <option value="LOW">{t('techPortal.priorityLow')}</option>
          </select>
          <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-border px-3 text-sm text-foreground">
            <input type="checkbox" checked={showMine} onChange={(e) => setShowMine(e.target.checked)} className="h-4 w-4 accent-primary" />
            {t('techPortal.myTickets')}
          </label>
        </div>
      </div>

      {loadError && (
        <div role="alert" className="rounded-lg border border-destructive/30 p-3 text-sm text-destructive">
          تعذر تحميل التذاكر. قد تكون النتائج المعروضة قديمة.
          <button type="button" onClick={loadTickets} className="ms-2 font-semibold underline">إعادة المحاولة</button>
        </div>
      )}
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> جارٍ تحميل التذاكر
        </div>
      ) : loadError && tickets.length === 0 ? null : tickets.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border py-14 text-center">
          <Ticket className="mx-auto mb-2 h-8 w-8 text-muted-foreground" aria-hidden="true" />
          <p className="text-sm font-medium text-foreground">{t('techPortal.noTickets')}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {filterStatus || filterPriority || search || showMine ? 'جرّب تغيير عوامل التصفية أعلاه.' : 'تظهر هنا التذاكر الجديدة من الإدارة أو المشتركين.'}
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {tickets.map((ticket) => (
            <li key={ticket.id}>
              <article className="rounded-xl border border-border bg-card p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">
                      <span className="font-mono font-medium text-foreground">#{ticket.ticketNumber}</span>
                      <span className="mx-1.5" aria-hidden="true">·</span>
                      {formatDate(ticket.createdAt)}
                    </p>
                    <h2 className="mt-1 line-clamp-2 text-base font-semibold leading-snug text-foreground">{ticket.subject}</h2>
                  </div>
                  <PriorityBadge priority={ticket.priority} />
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <StatusBadge status={ticket.status} label={statusLabel(ticket.status)} />
                  {ticket.category && <CategoryBadge name={ticket.category.name} color={ticket.category.color} />}
                </div>
                {ticket.description && <p className="mt-2 line-clamp-2 text-sm text-muted-foreground">{ticket.description}</p>}
                <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-foreground">
                  <span>{ticket.customerName}</span>
                  <a href={`tel:${ticket.customerPhone}`} className="text-muted-foreground hover:text-foreground">{ticket.customerPhone}</a>
                  <span className="inline-flex items-center gap-1 text-muted-foreground">
                    <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" /> الرسائل: {ticket._count.messages}
                  </span>
                </p>
                <div className="mt-3 flex flex-wrap gap-2 border-t border-border pt-3">
                  {nextActions(ticket, false)}
                  <button onClick={() => openDetail(ticket)} className={`${BTN_OUTLINE} sm:ml-auto`}>
                    <MessageSquare className="h-4 w-4" aria-hidden="true" /> فتح التذكرة
                  </button>
                </div>
              </article>
            </li>
          ))}
        </ul>
      )}

      {detailTicket && (
        <div className="fixed inset-0 z-50 flex items-stretch justify-center bg-slate-950/45 dark:bg-black/60 sm:items-center sm:p-4" onClick={closeDetail}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="ticket-dialog-title"
            onClick={(e) => e.stopPropagation()}
            className="flex h-dvh w-full flex-col bg-background sm:h-[90vh] sm:max-w-5xl sm:rounded-xl sm:border sm:border-border sm:shadow-xl"
          >
            <header className="flex items-start gap-3 border-b border-border px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-xs text-muted-foreground">
                  <span className="font-mono font-medium text-foreground">#{detailTicket.ticketNumber}</span>
                  <span className="mx-1.5" aria-hidden="true">·</span>
                  {formatDate(detailTicket.createdAt)}
                </p>
                <h2 id="ticket-dialog-title" className="mt-0.5 line-clamp-2 text-base font-semibold leading-snug text-foreground">{detailTicket.subject}</h2>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  <StatusBadge status={detailTicket.status} label={statusLabel(detailTicket.status)} />
                  <PriorityBadge priority={detailTicket.priority} withPrefix />
                </div>
              </div>
              <button onClick={closeDetail} aria-label="إغلاق" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </header>

            <div role="tablist" aria-label="أقسام التذكرة" className="flex border-b border-border lg:hidden">
              {([['chat', 'المحادثة'], ['info', 'المعلومات والإجراءات']] as const).map(([value, label]) => (
                <button
                  key={value}
                  role="tab"
                  aria-selected={mobileTab === value}
                  onClick={() => setMobileTab(value)}
                  className={`min-h-11 flex-1 border-b-2 text-sm font-medium ${mobileTab === value ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground'}`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex min-h-0 flex-1">
              <section className={`min-h-0 min-w-0 flex-1 flex-col ${mobileTab === 'chat' ? 'flex' : 'hidden'} lg:flex`}>
                <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
                  <TicketThread
                    viewer="TECHNICIAN"
                    messages={messages}
                    loading={messagesLoading}
                    opening={{ name: detailTicket.customerName, text: detailTicket.description || '', attachments: detailTicket.attachments, createdAt: detailTicket.createdAt }}
                  />
                  <div ref={threadEndRef} />
                </div>
                {detailTicket.status !== 'CLOSED' && (
                  <div className="border-t border-border p-3">
                    <ReplyComposer
                      allowInternal
                      allowPdf={false}
                      maxBytes={5 * 1024 * 1024}
                      onSend={sendReply}
                      onReject={(reason) => addToast({ type: 'error', title: reason })}
                      tools={(insert, busy) => (
                        <button
                          type="button"
                          onClick={() => addGps(insert)}
                          disabled={busy || gpsLoading}
                          className="inline-flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
                        >
                          {gpsLoading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <MapPin className="h-4 w-4" aria-hidden="true" />}
                          الموقع
                        </button>
                      )}
                    />
                  </div>
                )}
              </section>

              <aside className={`min-h-0 w-full overflow-y-auto border-border p-4 lg:block lg:w-80 lg:border-l ${mobileTab === 'info' ? 'block' : 'hidden'}`}>
                <div className="space-y-5">
                  {detailTicket.status !== 'CLOSED' && detailTicket.status !== 'RESOLVED' && (
                    <section className="space-y-2">
                      <h3 className="text-sm font-semibold text-foreground">الإجراءات</h3>
                      <div className="flex flex-col gap-2">{nextActions(detailTicket, true)}</div>
                    </section>
                  )}
                  <section className="space-y-3">
                    <h3 className="text-sm font-semibold text-foreground">المشترك</h3>
                    <dl className="space-y-3">
                      <Fact label="الاسم">{detailTicket.customerName}</Fact>
                      <Fact label="اسم المستخدم">{detailTicket.customer?.username && <span className="font-mono">{detailTicket.customer.username}</span>}</Fact>
                      <Fact label="الهاتف">{detailTicket.customerPhone}</Fact>
                    </dl>
                    {detailTicket.customerPhone && (
                      <div className="flex flex-wrap gap-2">
                        <a href={`tel:${detailTicket.customerPhone}`} className={BTN_OUTLINE}>
                          <Phone className="h-4 w-4" aria-hidden="true" /> اتصال
                        </a>
                        {whatsappNumber ? (
                          <a href={`https://wa.me/${whatsappNumber}`} target="_blank" rel="noopener noreferrer" className={BTN_OUTLINE}>
                            <MessageCircle className="h-4 w-4" aria-hidden="true" /> واتساب
                          </a>
                        ) : <span className="text-xs text-muted-foreground">يتطلب واتساب رقمًا دوليًا صريحًا (+ أو 00).</span>}
                      </div>
                    )}
                  </section>
                  <section className="space-y-3">
                    <h3 className="text-sm font-semibold text-foreground">التفاصيل</h3>
                    <dl className="space-y-3">
                      <Fact label="التصنيف">{detailTicket.category && <CategoryBadge name={detailTicket.category.name} color={detailTicket.category.color} />}</Fact>
                      <Fact label="الوقت المتوقع للإصلاح">{detailTicket.estimatedRepair}</Fact>
                      <Fact label="تاريخ الإنشاء">{formatDate(detailTicket.createdAt)}</Fact>
                      <Fact label="تاريخ الحل">{detailTicket.resolvedAt ? formatDate(detailTicket.resolvedAt) : null}</Fact>
                    </dl>
                  </section>
                </div>
              </aside>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

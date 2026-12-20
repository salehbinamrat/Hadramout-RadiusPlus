'use client';

import { sharedTicketMessages } from '@/lib/ticket-policy';
import { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Loader2, MapPin } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { useToast } from '@/components/cyberpunk/CyberToast';
import { formatWIB } from '@/lib/timezone';
import { apiCustomer, ApiError } from '@/lib/api';
import {
  CategoryBadge,
  Fact,
  Panel,
  PriorityBadge,
  ReplyComposer,
  StatusBadge,
  TicketThread,
  uploadAll,
  type ReplyPayload,
  type ThreadMessage,
  type TicketPriority,
  type TicketStatus,
} from '@/components/tickets/ticket-ui';

interface TicketDetail {
  id: string;
  ticketNumber: string;
  subject: string;
  description: string;
  status: TicketStatus;
  priority: TicketPriority;
  createdAt: string;
  resolvedAt?: string | null;
  customerName: string;
  estimatedRepair?: string | null;
  assignedToId?: string | null;
  assignedToName?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  locationTag?: string | null;
  attachments?: string | null;
  category?: { name: string; color: string | null } | null;
}

/** What the customer can expect next, said in their terms. */
const STATUS_HINT: Record<TicketStatus, string> = {
  OPEN: 'استلمنا بلاغك وهو بانتظار المعالجة.',
  IN_PROGRESS: 'يعمل الموظف المختص على معالجة بلاغك.',
  WAITING_CUSTOMER: 'ينتظر الموظف المختص ردك. أرسل ردًا أدناه لمتابعة المعالجة.',
  RESOLVED: 'حدد الموظف المختص المشكلة كمحلولة. أرسل ردًا إذا استمرت المشكلة.',
  CLOSED: 'أُغلقت هذه التذكرة. أنشئ تذكرة جديدة إذا ظهرت مشكلة أخرى.',
};

export default function TicketDetailPage() {
  const { t } = useTranslation();
  const { addToast } = useToast();
  const params = useParams();
  const router = useRouter();
  const ticketId = params.id as string;

  const [ticket, setTicket] = useState<TicketDetail | null>(null);
  const [messages, setMessages] = useState<ThreadMessage[]>([]);
  const [loading, setLoading] = useState(true);
  // The shared thread service is retired. Keep the scoped ticket status readable.
  const [messagesDisabled, setMessagesDisabled] = useState(!sharedTicketMessages);
  const [messagesLoading, setMessagesLoading] = useState(sharedTicketMessages);

  const fail = useCallback(
    (msg: string) => addToast({ type: 'error', title: 'فشل', description: msg, duration: 8000 }),
    [addToast],
  );

  const fetchMessages = useCallback(async (signal?: AbortSignal) => {
    const token = localStorage.getItem('customer_token');
    try {
      const data = await apiCustomer<ThreadMessage[]>(`/api/tickets/messages?ticketId=${encodeURIComponent(ticketId)}&includeInternal=false`, { cache: 'no-store', signal });
      if (!signal?.aborted && token && token === localStorage.getItem('customer_token')) {
        setMessages(data.filter(message => message.isInternal === false));
      }
    } catch (error) {
      if (!signal?.aborted) {
        setMessages([]);
        if (error instanceof ApiError && error.status === 410) setMessagesDisabled(true);
      }
    } finally {
      if (!signal?.aborted) setMessagesLoading(false);
    }
  }, [ticketId]);

  useEffect(() => {
    const token = localStorage.getItem('customer_token');
    if (!token) { router.push('/customer/login'); return; }
    const controller = new AbortController();
    const { signal } = controller;
    void apiCustomer<TicketDetail[]>('/api/customer/tickets', { cache: 'no-store', signal }).then(data => {
      if (signal.aborted || token !== localStorage.getItem('customer_token')) return;
      const item = data.find(row => row.id === ticketId);
      setTicket(item ?? null);
    }).catch(() => {
      if (!signal.aborted) setTicket(null);
    }).finally(() => { if (!signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [ticketId, router]);

  useEffect(() => {
    if (messagesDisabled || ticket?.id !== ticketId) return;
    const controller = new AbortController();
    void fetchMessages(controller.signal);
    const timer = setInterval(() => { void fetchMessages(controller.signal); }, 20000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [messagesDisabled, ticket?.id, ticketId, fetchMessages]);

  const sendReply = async ({ text, files }: ReplyPayload) => {
    if (messagesDisabled) return false;
    let senderName = ticket?.customerName || 'المشترك';
    try {
      const user = JSON.parse(localStorage.getItem('customer_user') || '{}');
      senderName = user.name || user.username || senderName;
    } catch {
      // keep the name from the ticket
    }
    try {
      const attachments = await uploadAll(files, (form) =>
        apiCustomer<{ url?: string; error?: string }>('/api/customer/tickets/upload', { method: 'POST', body: form }),
      );
      await apiCustomer('/api/tickets/messages', {
        method: 'POST',
        body: JSON.stringify({ ticketId, senderType: 'CUSTOMER', senderName, message: text, isInternal: false, attachments }),
      });
      await fetchMessages();
      return true;
    } catch (error) {
      fail(error instanceof ApiError || error instanceof Error ? error.message : t('ticket.replyFailed'));
      return false;
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> جارٍ تحميل التذكرة
      </div>
    );
  }

  if (!ticket || ticket.id !== ticketId) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        <h1 className="text-lg font-semibold text-foreground">{t('ticket.ticketNotFound')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">ربما حُذفت التذكرة أو كان الرابط غير صحيح.</p>
        <Link href="/customer/tickets" className="mt-4 inline-flex min-h-10 items-center gap-2 text-sm font-medium text-primary hover:underline">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {t('ticket.backToTickets')}
        </Link>
      </div>
    );
  }

  const isClosed = ticket.status === 'CLOSED';
  const hasCoords = ticket.latitude != null && ticket.longitude != null;

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 p-3 lg:p-5">
      <Link href="/customer/tickets" className="inline-flex min-h-10 items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> تذاكري
      </Link>

      <header className="space-y-2">
        <p className="text-sm text-muted-foreground">
          <span className="font-mono font-medium text-foreground">#{ticket.ticketNumber}</span>
          <span className="mx-2" aria-hidden="true">·</span>
          تاريخ الإنشاء {formatWIB(ticket.createdAt, 'd MMM yyyy, HH:mm')}
        </p>
        <h1 className="text-xl font-semibold leading-snug text-foreground sm:text-2xl">{ticket.subject}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={ticket.status} label={t(`ticket.status_${ticket.status}`)} />
          <PriorityBadge priority={ticket.priority} withPrefix />
          {ticket.category && <CategoryBadge name={ticket.category.name} color={ticket.category.color} />}
        </div>
        <p className="text-sm text-muted-foreground">{messagesDisabled ? 'يمكنك متابعة حالة البلاغ هنا. المحادثة غير متاحة.' : STATUS_HINT[ticket.status]}</p>
        {ticket.estimatedRepair && !isClosed && ticket.status !== 'RESOLVED' && (
          <p className="text-sm text-foreground">
            الوقت التقديري للإصلاح: <span className="font-medium">{ticket.estimatedRepair}</span>
          </p>
        )}
      </header>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start">
        <div className="min-w-0 space-y-4">
          <Panel title="المحادثة">
            <TicketThread
              viewer="CUSTOMER"
              messages={messages}
              loading={messagesLoading}
              opening={{ name: ticket.customerName, text: ticket.description, attachments: ticket.attachments, createdAt: ticket.createdAt }}
            />
          </Panel>
          {messagesDisabled || messagesLoading ? null : isClosed ? (
            <p className="rounded-xl border border-border bg-muted px-4 py-3 text-sm text-muted-foreground">{t('ticket.ticketClosed')}</p>
          ) : (
            <ReplyComposer onSend={sendReply} onReject={fail} />
          )}
        </div>

        <Panel title="الملخص">
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-1">
            <Fact label="المسؤول عن المعالجة">{ticket.assignedToId ? ticket.assignedToName || 'الموظف المختص' : 'لم يُعيّن موظف بعد'}</Fact>
            <Fact label="الوقت التقديري للإصلاح">{ticket.estimatedRepair}</Fact>
            <Fact label="الفئة">{ticket.category?.name}</Fact>
            <Fact label="تاريخ الحل">{ticket.resolvedAt ? formatWIB(ticket.resolvedAt, 'd MMM yyyy, HH:mm') : null}</Fact>
            <Fact label="الموقع">{ticket.locationTag}</Fact>
          </dl>
          {hasCoords && (
            <a
              href={`https://maps.google.com/?q=${ticket.latitude},${ticket.longitude}`}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-lg border border-border px-3 text-sm font-medium text-foreground hover:bg-muted"
            >
              <MapPin className="h-4 w-4" aria-hidden="true" /> فتح في خرائط Google
            </a>
          )}
        </Panel>
      </div>
    </div>
  );
}

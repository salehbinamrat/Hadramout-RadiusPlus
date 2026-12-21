'use client';

import { agentGeneration, agentPortalHeaders } from '@/lib/api/agent-session';
import { useEffect, useState } from 'react';
import { FileText } from 'lucide-react';
import { uploadReference } from '@/lib/upload-reference';
import { parseTicketAttachments } from './TicketAttachments';

/** Text the server stores for a message that carries only photos (old rows lack the camera mark). */
const PHOTO_ONLY = /^(?:📷\s*)?(?:تم إرسال صورة|أُرسلت صورة|تم إرسال الصورة)$/i;

/** False for a photo-only message: the photos say it, the placeholder text would only repeat it. */
export function hasVisibleText(message: string, attachments?: string | null): boolean {
  return !(PHOTO_ONLY.test(message.trim()) && parseTicketAttachments(attachments).length > 0);
}

type Viewer = 'CUSTOMER' | 'TECHNICIAN' | 'ADMIN' | 'AGENT';

function TicketFile({ url, viewer, index }: { url: string; viewer: Viewer; index: number }) {
  const pdf = url.toLowerCase().endsWith('.pdf');
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const generation = agentGeneration();
    const key = viewer === 'CUSTOMER' ? 'customer_token' : null;
    const token = key ? localStorage.getItem(key) : null;
    let blobUrl: string | undefined;
    function reset() {
      controller.abort();
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    }
    function checkSession() {
      if ((viewer === 'AGENT' && generation !== agentGeneration()) ||
          (key && token !== localStorage.getItem(key))) {
        reset();
        setSrc(null);
        setFailed(true);
      }
    }
    async function load() {
      const path = uploadReference(url);
      if (!path?.startsWith('/api/uploads/tickets/') || (key && !token)) throw new Error();
      const filename = path.slice("/api/uploads/tickets/".length);
      const response = await fetch(`/api/uploads/tickets/${encodeURIComponent(filename)}`, {
        method: 'GET', redirect: 'error', cache: 'no-store', signal: controller.signal, referrerPolicy: 'no-referrer',
        credentials: key ? 'omit' : 'same-origin',
        headers: viewer === 'AGENT' ? agentPortalHeaders() : token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!response.ok) throw new Error();
      const file = await response.blob();
      if (pdf ? file.type !== 'application/pdf' : !/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new Error();
      checkSession();
      if (controller.signal.aborted) return;
      blobUrl = URL.createObjectURL(file);
      setSrc(blobUrl);
    }
    void load().catch(() => { if (!controller.signal.aborted) setFailed(true); });
    window.addEventListener('storage', checkSession);
    window.addEventListener('focus', checkSession);
    return () => {
      reset();
      window.removeEventListener('storage', checkSession);
      window.removeEventListener('focus', checkSession);
    };
  }, [url, viewer, pdf]);

  if (failed) return <span role="status" className="text-xs">تعذّر عرض المرفق</span>;
  if (!src) return <span className="text-xs">جارٍ تحميل المرفق…</span>;
  return (
    <a href={src} target="_blank" rel="noopener noreferrer" download={pdf ? `ticket-${index + 1}.pdf` : undefined}
      aria-label={pdf ? `فتح PDF ${index + 1}` : `فتح الصورة ${index + 1}`}
      className="block h-24 w-24 overflow-hidden rounded-lg border border-border bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
      {pdf ? (
        <span className="flex h-full w-full flex-col items-center justify-center gap-1 text-xs text-muted-foreground">
          <FileText size={22} className="text-red-500" /> PDF {index + 1}
        </span>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={`صورة ${index + 1}`} loading="lazy" className="h-full w-full object-cover" />
      )}
    </a>
  );
}

export default function MessageAttachments({ attachments, viewer }: { attachments?: string | null; viewer: Viewer }) {
  const files = parseTicketAttachments(attachments);
  if (files.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {files.map((url, index) => <TicketFile key={`${viewer}:${url}`} url={url} viewer={viewer} index={index} />)}
    </div>
  );
}

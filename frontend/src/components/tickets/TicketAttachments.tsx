import { FileText, Paperclip } from 'lucide-react';
import { UploadImage } from '@/components/UploadImage';
import { uploadReference } from '@/lib/upload-reference';

/** Only the server's canonical ticket folder is valid for a conversation. */
export function parseTicketAttachments(raw?: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.filter((u): u is string =>
      typeof u === 'string' && uploadReference(u)?.startsWith('/api/uploads/tickets/') === true))].slice(0, 5);
  } catch {
    return [];
  }
}

export default function TicketAttachments({ attachments }: { attachments?: string | null }) {
  const files = parseTicketAttachments(attachments);
  if (files.length === 0) return null;

  return (
    <div>
      <div className="flex items-center gap-2 mb-2">
        <Paperclip size={14} className="text-cyan-400" />
        <p className="text-xs text-muted-foreground">المرفقات ({files.length})</p>
      </div>
      <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
        {files.map((url, idx) =>
          url.toLowerCase().endsWith('.pdf') ? (
            <a
              key={url}
              href={uploadReference(url)}
              target="_blank"
              rel="noopener noreferrer"
              className="flex flex-col items-center justify-center gap-1 aspect-square rounded-lg border border-border bg-background hover:border-cyan-500/40"
            >
              <FileText size={22} className="text-red-400" />
              <span className="text-[11px] text-muted-foreground">PDF {idx + 1}</span>
            </a>
          ) : (
            <a key={url} href={uploadReference(url)} target="_blank" rel="noopener noreferrer" className="block aspect-square">
              <UploadImage
                path={url}
                alt={`مرفق ${idx + 1}`}
                loading="lazy"
                className="w-full h-full object-cover rounded-lg border border-border hover:border-cyan-500/40"
              />
            </a>
          ),
        )}
      </div>
    </div>
  );
}

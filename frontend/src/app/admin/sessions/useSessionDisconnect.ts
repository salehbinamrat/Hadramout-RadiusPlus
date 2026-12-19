'use client';

import { useCallback, useState } from 'react';
import { useToast } from '@/components/cyberpunk/CyberToast';
import { apiAdmin } from '@/lib/api';
import { buildQueryKey, useQueryClient } from '@/lib/api/hooks';
import { canDisconnect, disconnectSessions, type DisconnectResponse, type SessionRow } from './disconnect';

export function useSessionDisconnect(sessions: SessionRow[], stale: boolean) {
  const { addToast, confirm } = useToast();
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState(new Set<string>());
  const [pending, setDisconnecting] = useState(false);
  const disconnecting = pending || stale;

  // Only rows still on the current page may be submitted after a refresh or filter change.
  const available = sessions.filter(canDisconnect);
  const selectedSessions = available.filter(row => selected.has(row.id));
  const allSelected = available.length > 0 && selectedSessions.length === available.length;

  const clearSelection = useCallback(() => setSelected(new Set()), []);
  const handleSelectAll = (checked: boolean) => {
    setSelected(new Set(checked ? available.map(row => row.id) : []));
  };

  const handleSelectSession = (id: string, checked: boolean) => {
    const next = new Set(selectedSessions.map(row => row.id));
    if (checked) next.add(id);
    else next.delete(id);
    setSelected(next);
  };

  const handleDisconnect = async (rows: SessionRow[]) => {
    if (disconnecting || !rows.length) return;
    const ok = await confirm({
      title: 'قطع الاتصال',
      message: rows.length === 1
        ? `هل تريد قطع جلسة ${rows[0].username} على الراوتر ${rows[0].router?.name}؟`
        : `هل تريد قطع الجلسات المحددة وعددها ${rows.length}؟`,
      confirmText: 'قطع الاتصال',
      cancelText: 'إلغاء',
      variant: 'danger',
    });
    if (!ok) return;

    setDisconnecting(true);
    try {
      const confirmed = await disconnectSessions(rows, body => apiAdmin<DisconnectResponse>('/api/sessions/disconnect', {
        method: 'POST', body: JSON.stringify(body),
      }));
      setSelected(previous => {
        const next = new Set(previous);
        for (const row of rows) {
          if (confirmed.has(row.id)) next.delete(row.id);
          else next.add(row.id);
        }
        return next;
      });
      const complete = confirmed.size === rows.length;
      addToast({
        type: complete ? 'success' : confirmed.size ? 'warning' : 'error',
        title: `تأكد فصل ${confirmed.size} من ${rows.length} جلسة`,
        description: complete ? undefined : 'لم يتأكد فصل بقية الجلسات. راجع حالتها قبل إعادة المحاولة.',
      });
      await queryClient.invalidateQueries({ queryKey: buildQueryKey('/api/sessions') });
    } finally {
      setDisconnecting(false);
    }
  };

  return { selected, selectedSessions, allSelected, disconnecting, clearSelection, handleSelectAll, handleSelectSession, handleDisconnect };
}

'use client';

import { useToast } from '@/components/cyberpunk/CyberToast';
import { buildQueryKey, useApiMutation } from '@/lib/api/hooks';
import { ApiError } from '@/lib/api/client';

interface SyncResponse {
  success: boolean;
  partial: boolean;
  message: string;
  result?: Partial<Record<'pppoe' | 'hotspot', { errors?: string[] }>>;
}

export function useSessionSync(type: 'pppoe' | 'hotspot', resetPage: () => void) {
  const { addToast } = useToast();
  const sync = useApiMutation<SyncResponse, undefined>(`/api/sessions/sync?type=${type}`, {
    method: 'POST',
    invalidateQueries: [buildQueryKey('/api/sessions')],
  });

  const handleSync = async () => {
    if (sync.isPending) return;
    try {
      const result = await sync.mutateAsync(undefined);
      // Older servers marked the request successful even when a job returned errors.
      const jobErrors = result?.result?.[type]?.errors;
      if (result?.partial === true || jobErrors?.length) {
        addToast({
          type: 'warning', title: 'اكتملت المزامنة جزئيًا',
          description: result.partial ? result.message : 'تعذر تأكيد مزامنة جميع البيانات.',
        });
      } else if (result?.success === true) {
        resetPage();
        addToast({ type: 'success', title: 'اكتملت المزامنة', description: result.message });
      } else {
        addToast({ type: 'error', title: 'تعذرت المزامنة', description: result?.message });
      }
    } catch (error) {
      addToast({ type: 'error', title: 'تعذرت المزامنة', description: error instanceof ApiError ? error.message : 'تحقق من الاتصال ثم أعد المحاولة.' });
    }
  };

  return { syncing: sync.isPending, handleSync };
}

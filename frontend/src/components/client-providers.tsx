'use client';

import { useEffect, useState } from 'react';
import { Toaster } from '@/components/ui/toaster';
import { PwaInstallPrompt } from '@/components/pwa-install-prompt';
import { useAppStore } from '@/lib/store';

export function ClientProviders() {
  const [mounted, setMounted] = useState(false);
  const initializeTimezone = useAppStore((s) => s.initializeTimezone);
  const locale = useAppStore((s) => s.locale);

  useEffect(() => {
    setMounted(true);
    initializeTimezone().catch((e) => {
      console.warn('Failed to initialize timezone:', e);
    });
  }, [initializeTimezone]);

  useEffect(() => {
    const html = document.documentElement;
    const isRtl = locale === 'ar';
    html.lang = locale || 'ar';
    html.dir = isRtl ? 'rtl' : 'ltr';
  }, [locale]);

  if (!mounted) return null;
  return (
    <>
      <Toaster />
      <PwaInstallPrompt />
    </>
  );
}

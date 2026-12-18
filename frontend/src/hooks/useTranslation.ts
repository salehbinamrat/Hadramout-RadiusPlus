'use client';

import idTranslations from '@/locales/id.json';
import arTranslations from '@/locales/ar.json';

export type Locale = 'ar' | 'id';

const translations = {
  ar: arTranslations,
  id: idTranslations,
} as const;

type TranslationKeys = typeof idTranslations;

// Helper to get nested value
function getNestedValue(obj: unknown, path: string): string {
  const keys = path.split('.');
  let result: unknown = obj;

  for (const key of keys) {
    if (result && typeof result === 'object' && key in result) {
      result = (result as Record<string, unknown>)[key];
    } else {
      return path;
    }
  }

  return typeof result === 'string' ? result : path;
}

// Arabic first during staged localization; untranslated keys retain their original values.
function translate(
  key: string,
  params?: Record<string, string | number>
): string {
  let text = getNestedValue(arTranslations, key);
  if (text === key) text = getNestedValue(idTranslations, key);
  
  if (params) {
    Object.entries(params).forEach(([k, v]) => {
      text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
    });
  }
  
  return text;
}

// React hook for translations
export function useTranslation() {
  const t = (key: string, params?: Record<string, string | number>): string => {
    return translate(key, params);
  };
  
  return {
    t,
    locale: 'ar' as const,
    setLocale: (_newLocale: string) => {},
    isID: false,
    isAR: true,
    isEN: false,
  };
}

// Non-hook version for use outside React components
export function getTranslation(_locale?: string) {
  return {
    t: (key: string, params?: Record<string, string | number>) => 
      translate(key, params),
  };
}

// Export raw translations for direct access
export { translations };

// Type helpers
export type TranslationKey = keyof TranslationKeys['common'] 
  | keyof TranslationKeys['auth']
  | keyof TranslationKeys['nav']
  | keyof TranslationKeys['dashboard']
  | keyof TranslationKeys['pppoe']
  | keyof TranslationKeys['hotspot']
  | keyof TranslationKeys['invoices']
  | keyof TranslationKeys['keuangan']
  | keyof TranslationKeys['sessions']
  | keyof TranslationKeys['whatsapp']
  | keyof TranslationKeys['network']
  | keyof TranslationKeys['settings']
  | keyof TranslationKeys['management']
  | keyof TranslationKeys['notifications']
  | keyof TranslationKeys['errors']
  | keyof TranslationKeys['table']
  | keyof TranslationKeys['time']
  | keyof TranslationKeys['system'];

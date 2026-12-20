'use client';

import { useCallback, useState, type ComponentPropsWithoutRef } from 'react';
import { uploadImage } from '@/lib/upload-reference';

// A newly uploaded file isn't readable until it belongs to a saved record.
// Keep the original File separate from the path submitted by the form.
export function useUploadPreviews(active: string[]) {
  const [files, setFiles] = useState<Map<string, File>>(() => new Map());
  const remember = (path: string, file: File) => {
    setFiles(previous => {
      const next = new Map([...previous].filter(([key]) => active.includes(key)));
      next.set(path, file);
      return next;
    });
  };
  return { remember, fileFor: (path: string) => files.get(path) };
}

type Props = Omit<ComponentPropsWithoutRef<'img'>, 'src' | 'srcSet'> & {
  path: string;
  file?: File;
  receiptFilename?: boolean;
};

export function UploadImage({ path, file, receiptFilename, alt, ...rest }: Props) {
  const [failed, setFailed] = useState<string | null>(null);
  const preview = useCallback((node: HTMLImageElement | null) => {
    if (!node || !file) return;
    const url = URL.createObjectURL(file);
    node.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const src = file ? undefined : uploadImage(path, receiptFilename);
  if ((!file && !src) || failed === path) {
    return <span className="block p-2 text-xs text-muted-foreground" role="status">تعذّر عرض الصورة</span>;
  }
  // The Next image optimizer must never cache identity documents or receipts.
  // eslint-disable-next-line @next/next/no-img-element
  return <img {...rest} key={path} ref={preview} src={src} referrerPolicy="no-referrer" alt={alt ?? ''} onError={() => setFailed(path)} />;
}

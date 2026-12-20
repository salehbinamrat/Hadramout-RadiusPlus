'use client';

import { useEffect, useRef, useState, type PointerEvent, type ChangeEvent } from 'react';
import {
  CARD_FIELDS,
  CARD_FONTS,
  CARD_DEFAULT_SIZE,
  DEFAULT_A4_SETTINGS,
  normalizeCardSize,
  constrainElement,
  moveCardElement,
  sampleCardElement,
  acceptableCardImage,
  cardImageDimensionsAllowed,
  compileVisualDesignToHtml,
  type A4PrintSettings,
  type CardElement,
  type CardField,
  type CardSize,
} from '@/lib/voucher-visual-layout';
import { parseCardDesign, decodeDesignImage, designImageFromDataUrl, MAX_DESIGN_BYTES, MAX_IMAGE_BYTES, type CardDesign } from '@/lib/voucher-design-file';

interface ServerTemplate {
  updatedAt?: string;
  id: string;
  name: string;
  htmlTemplate: string;
  visualConfig?: {
    size?: CardSize;
    mode?: 'username-only' | 'same' | 'different';
    fit?: 'contain' | 'cover' | 'fill';
    items?: CardElement[];
    a4?: A4PrintSettings;
  } | null;
  backgroundImage?: string | null;
  isDefault: boolean;
  profiles?: Array<{ id: string; name: string }>;
}

interface HotspotProfileOption {
  id: string;
  name: string;
  voucherTemplateId?: string | null;
}

const API_BASE = (typeof process !== 'undefined' && process.env?.NEXT_PUBLIC_API_URL ? process.env.NEXT_PUBLIC_API_URL : '').replace(/\/$/, '');
const resolveApiUrl = (path: string) => (API_BASE ? `${API_BASE}${path}` : path);

const input = 'w-full rounded-lg border border-border bg-background px-2 py-1.5 text-sm text-foreground';
const button = 'rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50';
const primaryBtn = 'rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50';

export default function VoucherVisualEditor({
  onValidateDesign,
  onTemplatesChanged,
  externalTemplateId,
  onExternalTemplateHandled,
}: {
  onValidateDesign?: (design: CardDesign) => Promise<void>;
  onTemplatesChanged?: () => void;
  externalTemplateId?: string | null;
  onExternalTemplateHandled?: () => void;
} = {}) {
  const [open, setOpen] = useState(false);
  const [templates, setTemplates] = useState<ServerTemplate[]>([]);
  const [profiles, setProfiles] = useState<HotspotProfileOption[]>([]);
  const [loadedVersion, setLoadedVersion] = useState<string>();
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null);
  const [isLegacyHtmlTemplate, setIsLegacyHtmlTemplate] = useState(false);
  const [isDefault, setIsDefault] = useState(false);
  const [linkedProfileIds, setLinkedProfileIds] = useState<string[]>([]);
  const [a4, setA4] = useState<A4PrintSettings>(DEFAULT_A4_SETTINGS);

  const [previewMode, setPreviewMode] = useState<'username-only' | 'same' | 'different'>('different');
  const [size, setSize] = useState<CardSize>(CARD_DEFAULT_SIZE);
  const [items, setItems] = useState<CardElement[]>(() => [
    sampleCardElement('username', 'username-1', CARD_DEFAULT_SIZE),
    constrainElement({ ...sampleCardElement('password', 'password-2', CARD_DEFAULT_SIZE), y: 13 }, CARD_DEFAULT_SIZE),
  ]);
  const [selected, setSelected] = useState<string | null>('username-1');
  const [field, setField] = useState<CardField>('username');
  const [image, setImage] = useState<string | null>(null);
  const [backgroundDataUrl, setBackgroundDataUrl] = useState<string | null>(null);
  const [fit, setFit] = useState<'contain' | 'cover' | 'fill'>('contain');
  const [error, setError] = useState('');
  const [name, setName] = useState('قالب جديد');
  const [fileBusy, setFileBusy] = useState(false);
  const [fileNotice, setFileNotice] = useState('');

  const fileLock = useRef(false);
  const imageRef = useRef<string | null>(null);
  const imageGeneration = useRef(0);
  const serial = useRef(2);
  const canvas = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    id: string;
    pointer: number;
    startX: number;
    startY: number;
    element: CardElement;
    width: number;
    height: number;
    size: CardSize;
  } | null>(null);
  const [scale, setScale] = useState(1);

  const visibleItems = items.filter((e) => previewMode !== 'username-only' || e.field !== 'password');
  const active = visibleItems.find((e) => e.id === selected);

  useEffect(() => {
    if (window.location.hash === '#voucher-visual-editor') setOpen(true);
  }, []);

  useEffect(
    () => () => {
      imageGeneration.current++;
      if (imageRef.current?.startsWith('blob:')) URL.revokeObjectURL(imageRef.current);
    },
    [],
  );

  useEffect(() => {
    if (!open || !canvas.current) return;
    const node = canvas.current;
    const observer = new ResizeObserver(() => setScale(node.clientWidth / size.width));
    observer.observe(node);
    setScale(node.clientWidth / size.width);
    return () => observer.disconnect();
  }, [open, size.width]);

  async function refreshServerData() {
    try {
      const [tplRes, profRes] = await Promise.all([
        fetch(resolveApiUrl('/api/voucher-templates'), { credentials: 'include', cache: 'no-store' }),
        fetch(resolveApiUrl('/api/hotspot/profiles'), { credentials: 'include', cache: 'no-store' }),
      ]);
      if (tplRes.ok) {
        const data = await tplRes.json();
        if (Array.isArray(data)) setTemplates(data);
      }
      if (profRes.ok) {
        const pdata = await profRes.json();
        const list = Array.isArray(pdata) ? pdata : Array.isArray(pdata?.profiles) ? pdata.profiles : [];
        setProfiles(list);
      }
    } catch {
      /* ignore network errors until explicit save */
    }
  }

  useEffect(() => {
    if (open) void refreshServerData();
  }, [open]);

  useEffect(() => {
    if (!externalTemplateId) return;
    setOpen(true);
    const existing = templates.find((t) => t.id === externalTemplateId);
    if (existing) {
      loadTemplate(existing);
      onExternalTemplateHandled?.();
    } else {
      void refreshServerData().then(() => {
        onExternalTemplateHandled?.();
      });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalTemplateId, templates.length]);

  function resize(next: CardSize) {
    drag.current = null;
    const normalized = normalizeCardSize(next);
    setSize(normalized);
    setItems((old) => old.map((e) => constrainElement(e, normalized)));
  }

  function patch(id: string, change: Partial<CardElement>) {
    setItems((old) => old.map((e) => (e.id === id ? constrainElement({ ...e, ...change }, size) : e)));
  }

  function add() {
    if (items.length >= 32 || (previewMode === 'username-only' && field === 'password')) return;
    let id: string;
    do {
      id = `field-${++serial.current}`;
    } while (items.some((item) => item.id === id));
    const next = sampleCardElement(field, id, size);
    setItems((old) => [...old, next]);
    setSelected(next.id);
  }

  async function chooseImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || fileLock.current) return;
    const generation = ++imageGeneration.current;
    setError('');
    if (!acceptableCardImage(file)) {
      setError('اختر صورة PNG أو JPG أو WebP لا يتجاوز حجمها 5 MB.');
      return;
    }
    fileLock.current = true;
    setFileBusy(true);
    setFileNotice('');
    const candidate = URL.createObjectURL(file);
    try {
      const probe = new Image();
      probe.src = candidate;
      await probe.decode();
      if (generation !== imageGeneration.current) {
        URL.revokeObjectURL(candidate);
        return;
      }
      if (!cardImageDimensionsAllowed(probe.naturalWidth, probe.naturalHeight)) throw new Error('dimensions');
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => (typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('image')));
        reader.onerror = () => reject(new Error('image'));
        reader.readAsDataURL(file);
      });
      if (generation !== imageGeneration.current) {
        URL.revokeObjectURL(candidate);
        return;
      }
      designImageFromDataUrl(dataUrl);
      if (imageRef.current?.startsWith('blob:')) URL.revokeObjectURL(imageRef.current);
      imageRef.current = candidate;
      setImage(candidate);
      setBackgroundDataUrl(dataUrl);
    } catch {
      URL.revokeObjectURL(candidate);
      if (generation === imageGeneration.current) setError('تعذر قراءة الصورة أو أن أبعادها كبيرة جدًا.');
    } finally {
      fileLock.current = false;
      setFileBusy(false);
    }
  }

  function clearImage() {
    imageGeneration.current++;
    if (imageRef.current?.startsWith('blob:')) URL.revokeObjectURL(imageRef.current);
    imageRef.current = null;
    setImage(null);
    setBackgroundDataUrl(null);
    setError('');
  }

  function removeImage() {
    if (fileLock.current) return;
    clearImage();
  }

  function loadTemplate(tpl: ServerTemplate) {
    if (fileLock.current) return;
    clearImage();
    drag.current = null;
    setLoadedVersion(tpl.updatedAt);
    setEditingTemplateId(tpl.id);
    setName(tpl.name);
    setIsDefault(tpl.isDefault);
    setLinkedProfileIds((tpl.profiles || []).map((p) => p.id));
    const config = tpl.visualConfig;
    const nextSize = normalizeCardSize(config?.size ?? CARD_DEFAULT_SIZE);
    setSize(nextSize);
    setPreviewMode(config?.mode ?? 'different');
    setFit(config?.fit ?? 'contain');
    setA4(config?.a4 ?? DEFAULT_A4_SETTINGS);
    setItems(Array.isArray(config?.items) ? config.items : [
      sampleCardElement('username', 'username-1', nextSize),
      constrainElement({ ...sampleCardElement('password', 'password-2', nextSize), y: 13 }, nextSize),
    ]);
    setField('username');
    setBackgroundDataUrl(tpl.backgroundImage || null);
    setImage(tpl.backgroundImage || null);
    setSelected(null);
    const legacy = !config;
    setIsLegacyHtmlTemplate(legacy);
    setFileNotice(
      legacy
        ? `تم تحميل القالب التقليدي "${tpl.name}". تنبيه: هذا قالب HTML تقليدي بدون إعدادات مرئية؛ حفظه من المصمم المرئي سيستبدل HTML القديم، أو يمكنك تعديله من محرر HTML في الجدول.`
        : `تم تحميل القالب "${tpl.name}" من الخادم.`,
    );
    setError('');
  }

  function startNewTemplate() {
    setLoadedVersion(undefined);
    setEditingTemplateId(null);
    setIsLegacyHtmlTemplate(false);
    setName('قالب جديد');
    setIsDefault(false);
    setLinkedProfileIds([]);
    drag.current = null;
    setSize(CARD_DEFAULT_SIZE);
    setA4(DEFAULT_A4_SETTINGS);
    setPreviewMode('different');
    setFit('contain');
    setSelected(null);
    setField('username');
    setItems([
      sampleCardElement('username', 'username-1', CARD_DEFAULT_SIZE),
      constrainElement({ ...sampleCardElement('password', 'password-2', CARD_DEFAULT_SIZE), y: 13 }, CARD_DEFAULT_SIZE),
    ]);
    clearImage();
    setFileNotice('جاهز لإنشاء قالب كرت جديد.');
  }

  async function saveToServer(asDuplicate = false) {
    if (fileLock.current) return;
    fileLock.current = true;
    drag.current = null;
    setFileBusy(true);
    setError('');
    setFileNotice('');
    try {
      const targetName = asDuplicate ? `${name} (نسخة)` : name.trim() || 'قالب كرت';
      const htmlTemplate = compileVisualDesignToHtml({
        size,
        mode: previewMode,
        fit,
        items,
        backgroundDataUrl,
        backgroundPlaceholder: true,
        a4,
      });
      if (backgroundDataUrl && new Blob([backgroundDataUrl]).size > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 64) {
        setError('حجم صورة الخلفية يتجاوز الحد الأقصى المسموح به (5 MB). لم تُغيّر الصورة الأصلية.');
        return;
      }
      if (new Blob([htmlTemplate]).size > 65535) {
        setError('محتوى HTML للقالب يتجاوز سعة التخزين الحالية (64 KB). قلّل عدد العناصر ثم أعد المحاولة.');
        return;
      }
      const payload = {
        expectedUpdatedAt: editingTemplateId && !asDuplicate ? loadedVersion : undefined,
        name: targetName,
        htmlTemplate,
        visualConfig: { size, mode: previewMode, fit, items, a4 },
        backgroundImage: backgroundDataUrl,
        isDefault: asDuplicate ? false : isDefault,
        profileIds: asDuplicate ? [] : linkedProfileIds,
      };
      const isUpdate = Boolean(editingTemplateId) && !asDuplicate;
      const res = await fetch(resolveApiUrl(isUpdate ? `/api/voucher-templates/${editingTemplateId}` : '/api/voucher-templates'), {
        method: isUpdate ? 'PUT' : 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const fallback = res.status === 413 ? 'حجم القالب كبير جداً. قلّل حجم صورة الخلفية وأعد المحاولة.'
          : res.status === 401 || res.status === 403 ? 'انتهت جلسة الدخول أو لا تملك صلاحية حفظ القالب.'
          : `تعذر حفظ القالب على الخادم (HTTP ${res.status}).`;
        setError(typeof data?.error === 'string' ? data.error : fallback);
        return;
      }
      if (!data || typeof data.id !== 'string' || !data.id || typeof data.name !== 'string' ||
          (isUpdate && data.id !== editingTemplateId)) {
        setError('لم يؤكد الخادم حفظ القالب. حدّث قائمة القوالب قبل إعادة المحاولة.');
        return;
      }
      setLoadedVersion(data.updatedAt);
      setEditingTemplateId(data.id);
      setName(data.name);
      setIsLegacyHtmlTemplate(false);
      const confirmedProfiles = Array.isArray(data.profiles)
        ? data.profiles.filter((p: unknown): p is { id: string } => Boolean(p && typeof (p as { id?: unknown }).id === 'string')).map((p: { id: string }) => p.id)
        : (asDuplicate ? [] : linkedProfileIds);
      setLinkedProfileIds(asDuplicate ? [] : confirmedProfiles);
      setIsDefault(asDuplicate ? false : Boolean(data.isDefault));
      await refreshServerData();
      onTemplatesChanged?.();
      if (asDuplicate) {
        setFileNotice(`تم إنشاء نسخة مستقلة "${data.name}" وحفظها على الخادم دون التأثير على القالب الأصلي أو باقاته.`);
      } else if (isUpdate) {
        setFileNotice(
          confirmedProfiles.length > 0
            ? `تم تحديث القالب وحفظه على الخادم وربطه بـ ${confirmedProfiles.length} باقة بنجاح.`
            : 'تم تحديث القالب وحفظه على الخادم بنجاح.',
        );
      } else {
        setFileNotice(
          confirmedProfiles.length > 0
            ? 'تم حفظ القالب على الخادم وربطه بالباقات بنجاح.'
            : 'تم حفظ القالب الجديد على الخادم بنجاح.',
        );
      }
    } catch {
      setError('تعذر الاتصال بالخادم لحفظ القالب.');
    } finally {
      fileLock.current = false;
      setFileBusy(false);
    }
  }

  async function deleteCurrentTemplate() {
    if (!editingTemplateId || fileLock.current) return;
    fileLock.current = true;
    setFileBusy(true);
    setError('');
    setFileNotice('');
    try {
      const res = await fetch(resolveApiUrl(`/api/voucher-templates/${editingTemplateId}`), { method: 'DELETE', credentials: 'include' });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || 'تعذر حذف القالب.');
        return;
      }
      startNewTemplate();
      await refreshServerData();
      onTemplatesChanged?.();
      setFileNotice('تم حذف القالب من الخادم وفك ارتباطه بأي باقات مرتبطة.');
    } catch {
      setError('تعذر الاتصال بالخادم لحذف القالب.');
    } finally {
      fileLock.current = false;
      setFileBusy(false);
    }
  }

  function printA4Preview() {
    if (fileLock.current) return;
    const safeTitle = name.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const cardHtml = compileVisualDesignToHtml({
      size,
      mode: previewMode,
      fit,
      items,
      backgroundDataUrl,
      a4,
    });
    const sampleFilled = CARD_FIELDS.reduce(
      (acc, f) => (f.token ? acc.replaceAll(f.token, f.key === 'qr' ? '<div style="width:100%;height:100%;border:1px solid #000;display:flex;align-items:center;justify-content:center;font-size:8pt;">QR</div>' : f.sample) : acc),
      cardHtml,
    );
    const totalPerPage = Math.max(1, a4.columns * a4.rows);
    const cards = Array.from({ length: totalPerPage }, () => sampleFilled).join('');
    const win = window.open('', '_blank', 'width=900,height=700');
    if (!win) return;
    win.document.write(`<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"/><title>معاينة طباعة A4 — ${safeTitle}</title><style>@page{size:A4;margin:${a4.marginMm}mm;}body{margin:0;padding:${a4.marginMm}mm;background:#fff;}.grid{display:grid;grid-template-columns:repeat(${a4.columns}, ${size.width}mm);gap:${a4.gapMm}mm;justify-content:center;}</style></head><body><div class="grid">${cards}</div><script>window.print();</script></body></html>`);
    win.document.close();
  }

  function snapshotDesign(): CardDesign {
    const snapshot = { version: 1, name, size, mode: previewMode, fit, items };
    return parseCardDesign({ ...snapshot, background: designImageFromDataUrl(backgroundDataUrl) });
  }

  async function checkDesign() {
    if (fileLock.current || !onValidateDesign) return;
    fileLock.current = true;
    setFileBusy(true);
    setError('');
    setFileNotice('');
    try {
      const design = snapshotDesign();
      if (new Blob([JSON.stringify(design)]).size > MAX_DESIGN_BYTES) throw new Error('size');
      await onValidateDesign(design);
      setFileNotice('اجتازت النسخة فحص الخادم بنجاح.');
    } catch {
      setError('لم يؤكد الخادم صلاحية التصميم.');
    } finally {
      fileLock.current = false;
      setFileBusy(false);
    }
  }

  async function exportDesign() {
    if (fileLock.current) return;
    fileLock.current = true;
    setFileBusy(true);
    setError('');
    setFileNotice('');
    try {
      const design = snapshotDesign();
      const result = new Blob([JSON.stringify(design)], { type: 'application/json' });
      if (result.size > MAX_DESIGN_BYTES) throw new Error('size');
      const url = URL.createObjectURL(result);
      try {
        const a = document.createElement('a');
        a.href = url;
        a.download = `${name.replace(/\s+/g, '-') || 'hadramout-card-design'}.json`;
        a.click();
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      setFileNotice('تم تصدير ملف القالب بنجاح.');
    } catch {
      setError('تعذر تصدير التصميم.');
    } finally {
      fileLock.current = false;
      setFileBusy(false);
    }
  }

  async function importDesign(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || fileLock.current) return;
    if (file.size === 0 || file.size > MAX_DESIGN_BYTES) {
      setError('ملف التصميم فارغ أو أكبر من 8 MB.');
      return;
    }
    fileLock.current = true;
    setFileBusy(true);
    setError('');
    setFileNotice('');
    const generation = ++imageGeneration.current;
    let url: string | null = null;
    try {
      const design = parseCardDesign(JSON.parse(await file.text()));
      let blob: Blob | null = null;
      let importedDataUrl: string | null = null;
      if (design.background) {
        const decoded = decodeDesignImage(design.background);
        const buffer = new ArrayBuffer(decoded.bytes.byteLength);
        new Uint8Array(buffer).set(decoded.bytes);
        blob = new Blob([buffer], { type: decoded.type });
        url = URL.createObjectURL(blob);
        importedDataUrl = `data:${decoded.type};base64,${design.background.base64}`;
        const probe = new Image();
        probe.src = url;
        await probe.decode();
        if (!cardImageDimensionsAllowed(probe.naturalWidth, probe.naturalHeight)) throw new Error('dimensions');
      }
      if (generation !== imageGeneration.current) return;
      drag.current = null;
      if (imageRef.current?.startsWith('blob:')) URL.revokeObjectURL(imageRef.current);
      imageRef.current = url;
      setImage(url);
      setBackgroundDataUrl(importedDataUrl);
      url = null;
      setName(design.name);
      setSize(design.size);
      setPreviewMode(design.mode);
      setFit(design.fit);
      setItems(design.items);
      setSelected(null);
      setField('username');
      setFileNotice('تم استيراد التصميم بنجاح — اضغط "حفظ القالب على الخادم" لاعتماده.');
    } catch {
      if (generation === imageGeneration.current) setError('ملف التصميم غير صالح أو الصورة غير قابلة للقراءة.');
    } finally {
      if (url) URL.revokeObjectURL(url);
      fileLock.current = false;
      setFileBusy(false);
    }
  }

  function begin(e: PointerEvent<HTMLButtonElement>, item: CardElement) {
    if (fileLock.current || e.button !== 0 || !canvas.current) return;
    const bounds = canvas.current.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    setSelected(item.id);
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      id: item.id,
      pointer: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      element: item,
      width: bounds.width,
      height: bounds.height,
      size: { ...size },
    };
  }

  function move(e: PointerEvent<HTMLButtonElement>) {
    const d = drag.current;
    if (fileLock.current || !d || d.pointer !== e.pointerId) return;
    const next = moveCardElement(d.element, d.size, e.clientX - d.startX, e.clientY - d.startY, d.width, d.height);
    patch(d.id, { x: next.x, y: next.y });
  }

  function stop(e: PointerEvent<HTMLButtonElement>) {
    if (drag.current?.pointer === e.pointerId) drag.current = null;
  }

  return (
    <section id="voucher-visual-editor" dir="rtl" className="ao-card p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-bold text-foreground">مصمم قوالب الكروت والطباعة (حضرموت راديوس)</h2>
          <p className="text-sm text-muted-foreground">
            صمم قوالب الكروت واحفظها مركزيًا على الخادم واربطها بالباقات مع معاينة وطباعة A4 مطابقة.
          </p>
        </div>
        <button
          type="button"
          className={button}
          aria-expanded={open}
          onClick={() => {
            drag.current = null;
            setOpen((v) => !v);
          }}
        >
          {open ? 'إغلاق المصمم' : 'فتح مصمم الكروت'}
        </button>
      </div>

      {open && (
        <div className="space-y-4">
          {/* Saved templates bar */}
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 p-3">
            <select
              aria-label="القوالب المحفوظة على الخادم"
              className="rounded-lg border border-border bg-background px-3 py-1.5 text-sm"
              value={editingTemplateId || ''}
              disabled={fileBusy}
              onChange={(e) => {
                if (fileLock.current) return;
                const tpl = templates.find((t) => t.id === e.target.value);
                if (tpl) loadTemplate(tpl);
                else startNewTemplate();
              }}
            >
              <option value="">-- قالب جديد --</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} {t.isDefault ? '(افتراضي)' : ''}
                </option>
              ))}
            </select>
            <button type="button" className={primaryBtn} disabled={fileBusy} onClick={() => void saveToServer(false)}>
              {editingTemplateId ? 'تحديث القالب على الخادم' : 'حفظ القالب على الخادم'}
            </button>
            {editingTemplateId && (
              <>
                <button type="button" className={button} disabled={fileBusy} onClick={() => void saveToServer(true)}>
                  نسخ القالب
                </button>
                <button type="button" className={button} disabled={fileBusy} onClick={() => void deleteCurrentTemplate()}>
                  حذف القالب
                </button>
              </>
            )}
            <button type="button" className={button} disabled={fileBusy} onClick={printA4Preview}>
              معاينة طباعة A4 / PDF
            </button>
          </div>

          <fieldset disabled={fileBusy} className="grid min-w-0 gap-4 border-0 p-0 xl:grid-cols-[minmax(0,1fr)_300px]">
            <div className="space-y-3 min-w-0">
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="block text-sm">
                  اسم القالب
                  <input className={input} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
                </label>
                <label className="flex items-center gap-2 pt-5 text-sm">
                  <input type="checkbox" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} />
                  تعيين كقالب افتراضي للنظام
                </label>
              </div>

              {/* Profile linking */}
              {profiles.length > 0 && (
                <div className="rounded-lg border border-border p-2.5 space-y-1.5">
                  <div className="text-xs font-semibold text-muted-foreground">ربط القالب بالباقات</div>
                  {linkedProfileIds.length === 1 && profiles.filter(p => p.id === linkedProfileIds[0]).map(p =>
                    <button type="button" key={p.id} className="text-xs text-primary underline" onClick={() => setName(p.name.slice(0, 80))}>استخدام اسم الباقة · {p.name}</button>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {profiles.map((p) => {
                      const checked = linkedProfileIds.includes(p.id);
                      return (
                        <label key={p.id} className="inline-flex items-center gap-1.5 rounded border border-border px-2 py-1 text-xs cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              const next = e.target.checked ? [...linkedProfileIds, p.id] : linkedProfileIds.filter(id => id !== p.id);
                              setLinkedProfileIds(next);
                              if (!editingTemplateId && (!name.trim() || name === 'قالب جديد') && next.length === 1) {
                                setName(profiles.find(profile => profile.id === next[0])?.name.slice(0, 80) || name);
                              }
                            }}
                          />
                          {p.name}
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className={button} disabled={fileBusy} onClick={() => void exportDesign()}>
                  تصدير JSON
                </button>
                {onValidateDesign && (
                  <button type="button" className={button} disabled={fileBusy} onClick={() => void checkDesign()}>
                    فحص التصميم
                  </button>
                )}
                <label className="block text-sm">
                  استيراد قالب JSON
                  <input type="file" accept=".json,application/json" className={input} disabled={fileBusy} onChange={importDesign} />
                </label>
              </div>

              {fileNotice && <p role="status" className="text-sm text-emerald-600">{fileNotice}</p>}
              {error && <p role="alert" className="text-sm text-red-600">{error}</p>}

              <div className="grid gap-2 sm:grid-cols-2">
                <label className="text-sm sm:col-span-2">
                  نمط تسجيل الدخول في الكرت
                  <select
                    aria-label="نمط معاينة الكرت"
                    className={input}
                    value={previewMode}
                    onChange={(e) => {
                      drag.current = null;
                      setPreviewMode(e.target.value as typeof previewMode);
                      setSelected(null);
                      setField('username');
                    }}
                  >
                    <option value="username-only">اسم المستخدم فقط</option>
                    <option value="same">اسم المستخدم وكلمة المرور متطابقان</option>
                    <option value="different">اسم المستخدم وكلمة المرور مختلفان</option>
                  </select>
                </label>
                <label className="text-sm">
                  عرض الكرت (mm)
                  <input className={input} type="number" min={20} max={210} step={0.5} value={size.width} onChange={(e) => resize({ ...size, width: e.target.valueAsNumber })} />
                </label>
                <label className="text-sm">
                  ارتفاع الكرت (mm)
                  <input className={input} type="number" min={10} max={297} step={0.5} value={size.height} onChange={(e) => resize({ ...size, height: e.target.valueAsNumber })} />
                </label>
                <label className="text-sm">
                  صورة خلفية الكرت
                  <input className={input} type="file" accept="image/png,image/jpeg,image/webp" disabled={fileBusy} onChange={chooseImage} />
                </label>
                <label className="text-sm">
                  ملاءمة الصورة
                  <select aria-label="ملاءمة الصورة" className={input} value={fit} onChange={(e) => setFit(e.target.value as typeof fit)}>
                    <option value="contain">احتواء</option>
                    <option value="cover">تعبئة</option>
                    <option value="fill">تمديد</option>
                  </select>
                </label>
              </div>

              {/* A4 Sheet settings */}
              <div className="grid grid-cols-4 gap-2 rounded-lg border border-border p-2.5" dir="ltr">
                <label className="text-xs">الأعمدة (A4)<input type="number" min={1} max={10} className={input} value={a4.columns} onChange={(e) => setA4({ ...a4, columns: Math.max(1, e.target.valueAsNumber || 1) })} /></label>
                <label className="text-xs">الصفوف (A4)<input type="number" min={1} max={20} className={input} value={a4.rows} onChange={(e) => setA4({ ...a4, rows: Math.max(1, e.target.valueAsNumber || 1) })} /></label>
                <label className="text-xs">الهوامش (mm)<input type="number" min={0} max={30} className={input} value={a4.marginMm} onChange={(e) => setA4({ ...a4, marginMm: Math.max(0, e.target.valueAsNumber || 0) })} /></label>
                <label className="text-xs">المسافة (mm)<input type="number" min={0} max={20} className={input} value={a4.gapMm} onChange={(e) => setA4({ ...a4, gapMm: Math.max(0, e.target.valueAsNumber || 0) })} /></label>
              </div>

              {image && (
                <button type="button" className={button} disabled={fileBusy} onClick={removeImage}>
                  إزالة صورة الخلفية
                </button>
              )}

              <div className="overflow-auto rounded-lg border border-border bg-muted p-3">
                <div
                  ref={canvas}
                  dir="ltr"
                  className="relative mx-auto overflow-hidden bg-white text-black shadow-sm"
                  style={{ width: '100%', maxWidth: Math.min(700, size.width * 8), aspectRatio: `${size.width}/${size.height}` }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {image && <img src={image} alt="خلفية الكرت" className="pointer-events-none absolute inset-0 h-full w-full" style={{ objectFit: fit }} />}
                  {visibleItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      aria-label={CARD_FIELDS.find((f) => f.key === item.field)?.label}
                      aria-pressed={selected === item.id}
                      onFocus={() => setSelected(item.id)}
                      onClick={() => setSelected(item.id)}
                      onPointerDown={(e) => begin(e, item)}
                      onPointerMove={move}
                      onPointerUp={stop}
                      onPointerCancel={stop}
                      onLostPointerCapture={stop}
                      onKeyDown={(e) => {
                        const delta: Record<string, [number, number]> = {
                          ArrowLeft: [-0.5, 0],
                          ArrowRight: [0.5, 0],
                          ArrowUp: [0, -0.5],
                          ArrowDown: [0, 0.5],
                        };
                        const step = delta[e.key];
                        if (step) {
                          e.preventDefault();
                          patch(item.id, { x: item.x + step[0], y: item.y + step[1] });
                        }
                      }}
                      className={`absolute overflow-hidden cursor-move touch-none border border-dashed ${
                        selected === item.id ? 'border-red-700 bg-white/25' : 'border-transparent'
                      }`}
                      style={{
                        left: `${(item.x / size.width) * 100}%`,
                        top: `${(item.y / size.height) * 100}%`,
                        width: `${(item.width / size.width) * 100}%`,
                        height: `${(item.height / size.height) * 100}%`,
                        fontSize: ((item.fontPt * 25.4) / 72) * scale,
                        fontFamily: item.fontFamily || 'Cairo, sans-serif',
                        fontWeight: item.bold ? 700 : 400,
                        textAlign: item.align,
                        color: item.color,
                        lineHeight: 1.1,
                      }}
                    >
                      <span dir={item.field === 'username' || item.field === 'password' || item.field === 'serial' ? 'ltr' : 'auto'} className="block break-all">
                        {item.field === 'qr' ? '[QR]' : item.field === 'password' && previewMode === 'same' ? 'USER1234' : item.text}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <label className="block text-sm">
                إضافة عنصر
                <select aria-label="إضافة عنصر" className={input} value={field} onChange={(e) => setField(e.target.value as CardField)}>
                  {CARD_FIELDS.filter((f) => previewMode !== 'username-only' || f.key !== 'password').map((f) => (
                    <option key={f.key} value={f.key}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" className={button} onClick={add} disabled={items.length >= 32}>
                إضافة إلى الكرت
              </button>

              <label className="block text-sm">
                العنصر المحدد
                <select aria-label="العنصر المحدد" className={input} value={selected || ''} onChange={(e) => setSelected(e.target.value || null)}>
                  <option value="">اختر عنصرًا</option>
                  {visibleItems.map((e, i) => (
                    <option key={e.id} value={e.id}>
                      {CARD_FIELDS.find((f) => f.key === e.field)?.label} {i + 1}
                    </option>
                  ))}
                </select>
              </label>

              {active && (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2" dir="ltr">
                    {(
                      [
                        { key: 'x', label: 'X (mm)', min: 0, max: size.width },
                        { key: 'y', label: 'Y (mm)', min: 0, max: size.height },
                        { key: 'width', label: 'العرض (mm)', min: 2, max: size.width },
                        { key: 'height', label: 'الارتفاع (mm)', min: 2, max: size.height },
                        { key: 'fontPt', label: 'الخط (pt)', min: 4, max: 72 },
                      ] as const
                    ).map((p) => (
                      <label key={p.key} className="text-xs">
                        {p.label}
                        <input
                          type="number"
                          className={input}
                          min={p.min}
                          max={p.max}
                          step={0.1}
                          value={active[p.key]}
                          onChange={(e) => patch(active.id, { [p.key]: e.target.valueAsNumber })}
                        />
                      </label>
                    ))}
                    <label className="text-xs">
                      لون الخط
                      <input className={input} type="color" value={active.color} onChange={(e) => patch(active.id, { color: e.target.value })} />
                    </label>
                  </div>

                  <label className="block text-sm">
                    نوع الخط
                    <select className={input} value={active.fontFamily || 'Cairo, sans-serif'} onChange={(e) => patch(active.id, { fontFamily: e.target.value })}>
                      {CARD_FONTS.map((f) => (
                        <option key={f.value} value={f.value}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block text-sm">
                    المحاذاة
                    <select className={input} value={active.align} onChange={(e) => patch(active.id, { align: e.target.value as CardElement['align'] })}>
                      <option value="left">يسار</option>
                      <option value="center">وسط</option>
                      <option value="right">يمين</option>
                    </select>
                  </label>

                  <label className="flex gap-2 items-center text-sm">
                    <input type="checkbox" checked={active.bold} onChange={(e) => patch(active.id, { bold: e.target.checked })} />
                    خط عريض
                  </label>

                  {active.field === 'custom' && (
                    <label className="block text-sm">
                      النص المخصص
                      <input className={input} maxLength={120} value={active.text} onChange={(e) => patch(active.id, { text: e.target.value })} />
                    </label>
                  )}

                  <button
                    type="button"
                    className={button}
                    onClick={() => {
                      drag.current = null;
                      setItems((old) => old.filter((e) => e.id !== active.id));
                      setSelected(null);
                    }}
                  >
                    إزالة العنصر
                  </button>
                </div>
              )}
            </div>
          </fieldset>
        </div>
      )}
    </section>
  );
}

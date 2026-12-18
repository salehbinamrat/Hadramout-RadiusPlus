'use client';
import { sanitizeHtml } from '@/lib/sanitize-html';

import { useState } from 'react';
import HotspotLoginExport from '@/components/hotspot/HotspotLoginExport';
import VoucherVisualEditor from '@/components/hotspot/VoucherVisualEditor';
import type { CardDesign } from '@/lib/voucher-design-file';
import { useAdminPermissions } from '../../admin-context';
import { showSuccess, showError, showConfirm } from '@/lib/sweetalert';
import { Plus, Edit2, Trash2, Eye, RefreshCw, FileCode, Copy, Paintbrush, LayoutTemplate } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { VOUCHER_COLOR_SWATCHES, canEnableVoucherColor, enableVoucherColor, getVoucherColor, setVoucherColor } from '@/lib/utils/voucherTemplateColor';
import { renderVoucherTemplate } from '@/lib/utils/templateRenderer';
import { apiAdmin } from '@/lib/api';
import { useApiQuery, useQueryClient, buildQueryKey } from '@/lib/api/hooks';
import {
  SimpleModal,
  ModalHeader,
  ModalTitle,
  ModalDescription,
  ModalBody,
  ModalFooter,
  ModalInput,
  ModalTextarea,
  ModalLabel,
  ModalButton,
} from '@/components/cyberpunk';

const DEFAULT_TEMPLATE = `{include file="rad-template-header.tpl"}
<style>
@media (max-width: 640px) {
  .voucher-preview-container { display: flex !important; flex-direction: column !important; padding: 0 8px !important; gap: 10px !important; }
  .voucher-card { display: block !important; width: calc(100% - 16px) !important; max-width: none !important; margin: 0 auto 10px auto !important; }
  .voucher-single { order: 1; }
  .voucher-dual { order: 2; }
  .voucher-header { font-size: 12px !important; padding: 6px 10px !important; }
  .voucher-label { font-size: 9px !important; }
  .voucher-code-single { font-size: 13px !important; }
  .voucher-code-dual { font-size: 10px !important; }
  .voucher-footer { font-size: 10px !important; padding: 6px 10px !important; }
}
@media (min-width: 641px) and (max-width: 1024px) {
  .voucher-card { width: calc(33.33% - 8px) !important; }
}
@media (min-width: 1025px) {
  .voucher-card { width: 155px !important; }
}
</style>
{foreach $v as $vs}
{if $vs['code'] eq $vs['secret']}
<div class="voucher-card voucher-single" style="display: inline-block; width: 155px; height: auto; min-height: 115px; border: 1px solid #ccc; border-radius: 4px; font-family: Arial, sans-serif; margin: 4px; padding: 0; vertical-align: top; background: #fff; page-break-inside: avoid; box-sizing: border-box;">
<div class="voucher-header" style="background: #ff8c00; color: #fff; padding: 6px 10px; font-size: 13px; font-weight: bold; border-radius: 3px 3px 0 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
{$vs['router_name']}
</div>
<div style="padding: 8px 10px; min-height: 50px;">
<div class="voucher-label" style="color: #ff8c00; font-size: 10px; font-weight: 600; margin-bottom: 3px;">رمز الكرت</div>
<div class="voucher-code-single" style="font-family: 'Courier New', monospace; font-size: 14px; font-weight: bold; color: #000; line-height: 1.4; word-break: break-all;">{$vs['code']}</div>
</div>
<div class="voucher-footer" style="border-top: 1px dashed #ffa500; padding: 7px 10px; font-size: 11px; font-weight: bold; color: #333; background: #fffaf0;">
{$vs['validity']} - {$_c['currency_code']}. {number_format($vs['total'], 0, ',', '.')}
</div>
<div style="padding: 5px 10px; font-size: 9px; color: #666; background: #f9f9f9; border-top: 1px solid #eee;">
<div>السعة: {$vs['quota']}</div>
<div>المدة: {$vs['duration']}</div>
</div>
</div>
{else}
<div class="voucher-card voucher-dual" style="display: inline-block; width: 155px; height: auto; min-height: 115px; border: 1px solid #ccc; border-radius: 4px; font-family: Arial, sans-serif; margin: 4px; padding: 0; vertical-align: top; background: #fff; page-break-inside: avoid; box-sizing: border-box;">
<div class="voucher-header" style="background: #ff8c00; color: #fff; padding: 6px 10px; font-size: 13px; font-weight: bold; border-radius: 3px 3px 0 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
{$vs['router_name']}
</div>
<div style="padding: 8px 10px; min-height: 50px; display: flex; gap: 6px;">
<div style="flex: 1; min-width: 0;">
<div class="voucher-label" style="color: #ff8c00; font-size: 10px; font-weight: 600; margin-bottom: 2px;">اسم المستخدم</div>
<div class="voucher-code-dual" style="font-family: 'Courier New', monospace; font-size: 11px; font-weight: bold; color: #000; line-height: 1.3; word-break: break-all;">{$vs['code']}</div>
</div>
<div style="flex: 1; min-width: 0;">
<div class="voucher-label" style="color: #ff8c00; font-size: 10px; font-weight: 600; margin-bottom: 2px;">كلمة المرور</div>
<div class="voucher-code-dual" style="font-family: 'Courier New', monospace; font-size: 11px; font-weight: bold; color: #000; line-height: 1.3; word-break: break-all;">{$vs['secret']}</div>
</div>
</div>
<div class="voucher-footer" style="border-top: 1px dashed #ffa500; padding: 7px 10px; font-size: 11px; font-weight: bold; color: #333; background: #fffaf0;">
{$vs['validity']} - {$_c['currency_code']}. {number_format($vs['total'], 0, ',', '.')}
</div>
<div style="padding: 5px 10px; font-size: 9px; color: #666; background: #f9f9f9; border-top: 1px solid #eee;">
<div>السعة: {$vs['quota']}</div>
<div>المدة: {$vs['duration']}</div>
</div>
</div>
{/if}
{/foreach}
{include file="rad-template-footer.tpl"}`;

// New templates start with the colour line in place so the picker works.
const DEFAULT_TEMPLATE_COLORED = enableVoucherColor(DEFAULT_TEMPLATE);

interface VoucherTemplatePreset {
  key: string;
  name: string;
  description: string;
  perA4: number;
  htmlTemplate: string;
}

interface HotspotProfileBrief {
  id: string;
  name: string;
  voucherTemplateId?: string | null;
}

interface VoucherTemplate {
  id: string;
  name: string;
  htmlTemplate: string;
  visualConfig?: unknown;
  backgroundImage?: string | null;
  isDefault: boolean;
  isActive: boolean;
  profiles?: Array<{ id: string; name: string }>;
  createdAt: string;
  updatedAt: string;
}

export default function VoucherTemplatesPage() {
  const canValidateDesign = useAdminPermissions().includes('hotspot.manage');
  async function validateDesign(design:CardDesign) {
    const result=await apiAdmin<{success:boolean;version:number;elementCount:number}>('/api/voucher-designs/validate',{method:'POST',body:JSON.stringify(design)});
    if(result?.success!==true||result.version!==1||result.elementCount!==design.items.length)throw new Error('unconfirmed validation');
  }
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [showDialog, setShowDialog] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<VoucherTemplate | null>(null);
  const [externalVisualTemplateId, setExternalVisualTemplateId] = useState<string | null>(null);
  const [formData, setFormData] = useState({
    name: '',
    htmlTemplate: DEFAULT_TEMPLATE_COLORED,
    isDefault: false,
    isActive: true,
    profileIds: [] as string[],
  });

  // ─── React Query: Templates list ─────────────────────────────────────────────
  const { data: templatesData, isLoading: loading } = useApiQuery<VoucherTemplate[]>('/api/voucher-templates', { staleTime: 30000 })
  const templates = templatesData || []
  const { data: profilesRaw } = useApiQuery<HotspotProfileBrief[] | { profiles?: HotspotProfileBrief[] }>('/api/hotspot/profiles', { staleTime: 30000 })
  const profiles: HotspotProfileBrief[] = Array.isArray(profilesRaw) ? profilesRaw : Array.isArray(profilesRaw?.profiles) ? profilesRaw.profiles : []
  const { data: presetsData } = useApiQuery<{ presets: VoucherTemplatePreset[] }>('/api/voucher-templates/presets', { staleTime: 300000 })
  const presets = presetsData?.presets || []
  const [presetKey, setPresetKey] = useState('')
  const [installing, setInstalling] = useState(false)

  const handleInstallPresets = async () => {
    setInstalling(true);
    try {
      const res = await apiAdmin<{ message?: string }>('/api/voucher-templates/presets', { method: 'POST', body: JSON.stringify({}) });
      await showSuccess(res.message || 'تمت إضافة القوالب الجاهزة.');
      queryClient.invalidateQueries({ queryKey: buildQueryKey('/api/voucher-templates') });
    } catch (error: unknown) {
      await showError((error instanceof Error ? error.message : String(error)) || 'تعذر إضافة القوالب الجاهزة');
    } finally {
      setInstalling(false);
    }
  };

  const templateColor = getVoucherColor(formData.htmlTemplate);
  const changeColor = (hex: string) => setFormData((prev) => ({ ...prev, htmlTemplate: setVoucherColor(prev.htmlTemplate, hex) }));

  const applyPreset = async (key: string) => {
    const preset = presets.find((p) => p.key === key);
    if (!preset) { setPresetKey(key); return; }
    // Editing an existing template replaces its HTML — confirm first.
    if (editingTemplate && !(await showConfirm(`استبدال محتوى هذا القالب بالنموذج "${preset.name}"؟ سيبقى الاسم والحالة، ويُستبدل محتوى HTML القديم.`))) return;
    setPresetKey(key);
    setFormData((prev) => ({ ...prev, htmlTemplate: preset.htmlTemplate, name: prev.name.trim() ? prev.name : preset.name }));
  };

  const syncTemplateCaches = () => {
    queryClient.invalidateQueries({ queryKey: buildQueryKey('/api/voucher-templates') });
    queryClient.invalidateQueries({ queryKey: buildQueryKey('/api/hotspot/profiles') });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const url = editingTemplate ? `/api/voucher-templates/${editingTemplate.id}` : '/api/voucher-templates';
      const method = editingTemplate ? 'PUT' : 'POST';
      const payload = editingTemplate?.updatedAt
        ? { ...formData, expectedUpdatedAt: editingTemplate.updatedAt }
        : formData;
      const saved = await apiAdmin<VoucherTemplate>(url, {
        method,
        body: JSON.stringify(payload)
      });
      if (!saved || typeof saved.id !== 'string' || !saved.id || (editingTemplate && saved.id !== editingTemplate.id)) {
        await showError('لم يؤكد الخادم حفظ القالب. حدّث القائمة قبل إعادة المحاولة.');
        return;
      }
      syncTemplateCaches();
      await showSuccess(editingTemplate ? t('common.updated') : t('common.created'));
      handleCloseDialog();
    } catch (error: unknown) {
      await showError((error instanceof Error ? error.message : String(error)) || t('hotspot.failedSaveTemplate'));
    }
  };

  const handleDuplicate = async (template: VoucherTemplate) => {
    try {
      const saved = await apiAdmin<VoucherTemplate>('/api/voucher-templates', {
        method: 'POST',
        body: JSON.stringify({
          name: `${template.name} (نسخة)`,
          htmlTemplate: template.htmlTemplate,
          visualConfig: template.visualConfig ?? null,
          backgroundImage: template.backgroundImage ?? null,
          isDefault: false,
          isActive: template.isActive,
          profileIds: [],
        }),
      });
      if (!saved || typeof saved.id !== 'string' || !saved.id) {
        await showError('لم يؤكد الخادم إنشاء نسخة القالب.');
        return;
      }
      syncTemplateCaches();
      await showSuccess(`تم إنشاء نسخة مستقلة "${saved.name}" دون تعديل القالب الأصلي.`);
    } catch (error: unknown) {
      await showError((error instanceof Error ? error.message : String(error)) || 'تعذر نسخ القالب');
    }
  };

  const handleDelete = async (id: string) => {
    const confirmed = await showConfirm(t('common.deleteConfirm'));
    if (!confirmed) return;
    try {
      await apiAdmin(`/api/voucher-templates/${id}`, { method: 'DELETE' });
      syncTemplateCaches();
      await showSuccess(t('hotspot.templateDeleted'));
    } catch (error: unknown) {
      await showError((error instanceof Error ? error.message : String(error)) || t('hotspot.failedDeleteTemplate'));
    }
  };

  const handleEdit = (template: VoucherTemplate) => {
    setEditingTemplate(template);
    setPresetKey('');
    setFormData({
      name: template.name,
      htmlTemplate: template.htmlTemplate,
      isDefault: template.isDefault,
      isActive: template.isActive,
      profileIds: (template.profiles || []).map((p) => p.id),
    });
    setShowDialog(true);
  };

  const handleAdd = () => {
    setEditingTemplate(null);
    setFormData({ name: '', htmlTemplate: DEFAULT_TEMPLATE_COLORED, isDefault: false, isActive: true, profileIds: [] });
    setPresetKey('');
    setShowDialog(true);
  };

  const handleCloseDialog = () => {
    setShowDialog(false);
    setEditingTemplate(null);
  };

  const sampleVouchers = [
    {
      code: 'DEMO1234',
      secret: 'DEMO1234',
      total: 500,
      profile: {
        name: '3 ساعات',
        validityValue: 3,
        validityUnit: 'HOURS',
        usageQuota: 5 * 1024 * 1024 * 1024, // 5GB
        usageDuration: 180 // 3 hours
      },
      router: { name: 'حضرموت راديوس', shortname: 'HR' }
    },
    {
      code: 'USER5678',
      secret: 'PASS9999',
      total: 1000,
      profile: {
        name: 'يوم واحد',
        validityValue: 1,
        validityUnit: 'DAYS',
        usageQuota: 10 * 1024 * 1024 * 1024, // 10GB
        usageDuration: 1440 // 24 hours
      },
      router: { name: 'حضرموت راديوس', shortname: 'HR' }
    }
  ];

  const safePreviewBg =
    typeof editingTemplate?.backgroundImage === 'string' &&
    /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(editingTemplate.backgroundImage)
      ? editingTemplate.backgroundImage
      : '';
  const previewHtml = renderVoucherTemplate(
    formData.htmlTemplate.replace(/\{\{backgroundImage\}\}/g, safePreviewBg),
    Array.from({ length: 10 }, (_, i) => sampleVouchers[i % 2]),
    { currencyCode: 'YER', companyName: 'حضرموت راديوس' }
  );

  return (
    <div className="bg-background relative">
      <div className="relative z-10 space-y-6">
        {/* Header */}
        <div className="ao-card p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between" dir="rtl">
          <div>
            <h1 className="text-[1.375rem] sm:text-2xl font-bold text-foreground flex items-center gap-3 tracking-tight">
              <span aria-hidden className="ao-gradient-primary hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-sm sm:inline-flex"><FileCode className="h-5 w-5" /></span>
              {t('hotspot.templateTitle')}
            </h1>
            <p className="text-xs sm:text-sm text-muted-foreground mt-1">{t('hotspot.templateSubtitle')}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => queryClient.invalidateQueries({ queryKey: buildQueryKey('/api/voucher-templates') })}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs bg-card border border-border rounded-md hover:bg-muted"
              title="تحديث البيانات"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={handleInstallPresets}
              disabled={installing}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs bg-card border border-border rounded-md hover:bg-muted disabled:opacity-50"
              title="إضافة القوالب الجاهزة غير الموجودة"
            >
              <LayoutTemplate className="w-3.5 h-3.5" />
              {installing ? 'جارٍ الإضافة…' : 'القوالب الجاهزة'}
            </button>
            <button
              onClick={handleAdd}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs ao-gradient-primary text-white rounded-xl hover:brightness-110"
            >
              <Plus className="w-3.5 h-3.5" />
              {t('hotspot.addTemplate')}
            </button>
          </div>
        </div>

        <VoucherVisualEditor onValidateDesign={canValidateDesign?validateDesign:undefined} onTemplatesChanged={syncTemplateCaches} externalTemplateId={externalVisualTemplateId} onExternalTemplateHandled={() => setExternalVisualTemplateId(null)} />
        <HotspotLoginExport />

        {/* Mobile Card View */}
        <div className="block md:hidden space-y-3">
          {loading ? (
            <div className="text-center py-8 text-xs text-muted-foreground">{t('common.loading')}</div>
          ) : templates.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground"><LayoutTemplate className="w-8 h-8 mx-auto mb-2 opacity-40" /><p className="text-xs">{t('hotspot.noTemplates')}</p></div>
          ) : (
            templates.map((template) => (
              <div key={template.id} className="ao-card p-3">
                <div className="flex items-start justify-between mb-2 min-w-0">
                  <div className="font-medium text-sm text-foreground">{template.name}</div>
                  <div className="flex items-center gap-1">
                    {template.isDefault && (
                      <span className="px-1.5 py-0.5 rounded text-[11px] font-medium bg-primary/20 text-primary">
                        {t('common.default')}
                      </span>
                    )}
                    <span className={`px-1.5 py-0.5 rounded text-[11px] font-medium ${template.isActive ? 'bg-success/10 text-success' : 'bg-muted text-muted-foreground'}`}>
                      {template.isActive ? t('common.active') : t('common.inactive')}
                    </span>
                  </div>
                </div>
                {template.profiles && template.profiles.length > 0 && (
                  <div className="flex flex-wrap gap-1 mb-2">
                    {template.profiles.map((p) => (
                      <span key={p.id} className="px-1.5 py-0.5 rounded bg-muted text-[10px] text-foreground">{p.name}</span>
                    ))}
                  </div>
                )}
                <div className="flex justify-end gap-1 border-t border-border pt-2">
                  {Boolean(template.visualConfig) && (
                    <button onClick={() => setExternalVisualTemplateId(template.id)} className="p-2 text-primary hover:bg-primary/10 rounded" title="فتح في المصمم المرئي">
                      <Paintbrush className="w-4 h-4" />
                    </button>
                  )}
                  <button onClick={() => handleDuplicate(template)} className="p-2 text-foreground hover:bg-muted rounded" title="نسخ القالب">
                    <Copy className="w-4 h-4" />
                  </button>
                  <button onClick={() => handleEdit(template)} className="p-2 text-primary hover:bg-primary/10 rounded" title="تعديل القالب">
                    <Edit2 className="w-4 h-4" />
                  </button>
                  <button onClick={() => handleDelete(template.id)} className="p-2 text-destructive hover:bg-destructive/10 rounded" title="حذف القالب">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Table - Desktop */}
        {loading ? (
          <div className="hidden md:block text-center py-8 text-xs text-muted-foreground">{t('common.loading')}</div>
        ) : (
          <div className="hidden md:block bg-card rounded-lg border border-border overflow-hidden">
            <table className="ao-table w-full">
              <thead className="hr-sticky bg-muted border-b border-border">
                <tr>
                  <th className="px-3 py-2 text-right text-[11px] font-semibold text-muted-foreground">{t('common.name')}</th>
                  <th className="px-3 py-2 text-right text-[11px] font-semibold text-muted-foreground">{t('common.status')}</th>
                  <th className="px-3 py-2 text-right text-[11px] font-semibold text-muted-foreground">{t('common.default')}</th>
                  <th className="px-3 py-2 text-right text-[11px] font-semibold text-muted-foreground">الباقات المرتبطة</th>
                  <th className="px-3 py-2 text-right text-[11px] font-semibold text-muted-foreground">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {templates.map((template) => (
                  <tr key={template.id} className="hover:bg-muted">
                    <td className="px-3 py-2">
                      <span className="font-medium text-xs text-foreground">{template.name}</span>
                    </td>
                    <td className="px-3 py-2">
                      <span className={`px-1.5 py-0.5 rounded text-[11px] font-medium ${template.isActive
                          ? 'bg-success/10 text-success'
                          : 'bg-muted text-muted-foreground'
                        }`}>
                        {template.isActive ? t('common.active') : t('common.inactive')}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      {template.isDefault && (
                        <span className="px-1.5 py-0.5 rounded text-[11px] font-medium bg-primary/20 text-primary dark:text-primary">
                          {t('common.default')}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {template.profiles && template.profiles.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {template.profiles.map((p) => (
                            <span key={p.id} className="px-1.5 py-0.5 rounded bg-muted text-[10px] text-foreground">{p.name}</span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-[11px] text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex gap-1">
                        {Boolean(template.visualConfig) && (
                          <button
                            onClick={() => setExternalVisualTemplateId(template.id)}
                            className="p-1 text-primary hover:bg-primary/10 rounded"
                            title="فتح في المصمم المرئي"
                          >
                            <Paintbrush className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          onClick={() => handleDuplicate(template)}
                          className="p-1 text-foreground hover:bg-muted rounded"
                          title="نسخ القالب"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleEdit(template)}
                          className="p-1 text-primary hover:bg-primary/10 rounded"
                          title="تعديل القالب"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleDelete(template.id)}
                          className="p-1 text-destructive hover:bg-destructive/10 rounded"
                          title="حذف القالب"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {templates.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-3 py-8 text-center text-muted-foreground text-xs">
                      {t('hotspot.noTemplates')}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Add/Edit Dialog */}
        <SimpleModal isOpen={showDialog} onClose={handleCloseDialog} size="xl">
          <ModalHeader>
            <ModalTitle>{editingTemplate ? t('hotspot.editTemplate') : t('hotspot.addTemplate')}</ModalTitle>
            <ModalDescription>{t('hotspot.configureTemplate')}</ModalDescription>
          </ModalHeader>
          <form onSubmit={handleSubmit}>
            <ModalBody className="space-y-4">
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#800020]/20 bg-[#800020]/5 dark:bg-[#800020]/15 px-3 py-2 text-[11px] text-foreground">
                <span className="font-bold text-[#800020] dark:text-rose-300">معايير الطباعة والقالب:</span>
                <span className="hr-mono-num rounded-md bg-background/80 border border-border px-2 py-0.5">A4 / 58mm / 80mm</span>
                <span className="hr-mono-num rounded-md bg-background/80 border border-border px-2 py-0.5">300 DPI · mm</span>
                <span className="rounded-md bg-background/80 border border-border px-2 py-0.5">أنماط الدخول: اسم فقط · متطابقان · مختلفان</span>
                <span className="rounded-md bg-background/80 border border-border px-2 py-0.5">QR محلي + خلفية كاملة الجودة</span>
              </div>
              {presets.length > 0 && (
                <div>
                  <ModalLabel>{editingTemplate ? 'استبدال المحتوى بنموذج' : 'البدء من نموذج'}</ModalLabel>
                  <select
                    value={presetKey}
                    onChange={(e) => applyPreset(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-border rounded-lg bg-background"
                  >
                    <option value="">— اختر نموذجًا جاهزًا —</option>
                    {presets.map((p) => (
                      <option key={p.key} value={p.key}>{p.name} ({p.perA4}/A4)</option>
                    ))}
                  </select>
                  {presetKey && (
                    <p className="text-[11px] text-muted-foreground mt-1">{presets.find((p) => p.key === presetKey)?.description}</p>
                  )}
                </div>
              )}
              <div>
                <ModalLabel>لون الكرت</ModalLabel>
                {templateColor ? (
                  <div className="flex flex-wrap items-center gap-2">
                    {VOUCHER_COLOR_SWATCHES.map((c) => (
                      <button
                        key={c.hex}
                        type="button"
                        title={c.name}
                        aria-label={c.name}
                        onClick={() => changeColor(c.hex)}
                        className={`w-7 h-7 rounded-full border-2 ${templateColor === c.hex ? 'border-foreground ring-2 ring-primary/40' : 'border-border'}`}
                        style={{ background: c.hex }}
                      />
                    ))}
                    <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
                      <input type="color" value={templateColor.length === 7 ? templateColor : '#000000'} onChange={(e) => changeColor(e.target.value)} className="w-8 h-7 p-0 border border-border rounded bg-transparent cursor-pointer" />
                      لون آخر
                    </label>
                    <span className="text-[11px] font-mono text-muted-foreground">{templateColor}</span>
                    <button type="button" onClick={() => setShowPreview(true)} className="text-[11px] text-primary hover:underline">معاينة النتيجة</button>
                  </div>
                ) : canEnableVoucherColor(formData.htmlTemplate) ? (
                  <button
                    type="button"
                    onClick={() => setFormData((prev) => ({ ...prev, htmlTemplate: enableVoucherColor(prev.htmlTemplate) }))}
                    className="px-3 py-1.5 text-xs border border-primary/50 text-primary rounded-lg hover:bg-primary/10"
                  >
                    تفعيل إعدادات اللون
                  </button>
                ) : (
                  <p className="text-[11px] text-muted-foreground">
                    هذا القالب لا يستخدم متغيرات اللون؛ يمكن تغيير لونه من HTML مباشرة. القوالب الجاهزة والجديدة تدعم اختيار اللون.
                  </p>
                )}
              </div>
              <div>
                <ModalLabel required>{t('hotspot.templateName')}</ModalLabel>
                <ModalInput type="text" value={formData.name} onChange={(e) => setFormData({ ...formData, name: e.target.value })} required placeholder="مثال: قالب الكرت الافتراضي" />
              </div>
              <div>
                <ModalLabel>{t('hotspot.htmlTemplate')}</ModalLabel>
                <ModalTextarea value={formData.htmlTemplate} onChange={(e) => setFormData({ ...formData, htmlTemplate: e.target.value })} required rows={12} className="font-mono text-[11px]" placeholder="أدخل قالب HTML..." />
                <p className="text-[11px] text-muted-foreground mt-1">
                  Use Smarty: {`{$vs['code']}, {$vs['secret']}, {$vs['total']}, {$_c['currency_code']}`}
                </p>
              </div>
              {profiles.length > 0 && (
                <div className="space-y-1.5">
                  <ModalLabel>ربط القالب بالباقات (اختياري)</ModalLabel>
                  <div className="flex flex-wrap gap-2 rounded-lg border border-border bg-muted/30 p-2 max-h-32 overflow-y-auto">
                    {profiles.map((p) => {
                      const checked = formData.profileIds.includes(p.id);
                      return (
                        <label key={p.id} className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2 py-1 text-xs cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setFormData((prev) => ({
                                ...prev,
                                profileIds: e.target.checked
                                  ? [...prev.profileIds, p.id]
                                  : prev.profileIds.filter((id) => id !== p.id),
                              }))
                            }
                            className="rounded border-border accent-brand-500 w-3.5 h-3.5"
                          />
                          <span>{p.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
              <div className="flex items-center gap-4">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={formData.isDefault} onChange={(e) => setFormData({ ...formData, isDefault: e.target.checked })} className="rounded border-border bg-background dark:bg-card accent-brand-500 dark:accent-brand-500 w-3.5 h-3.5" />
                  <span className="text-xs text-foreground">{t('hotspot.setDefault')}</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={formData.isActive} onChange={(e) => setFormData({ ...formData, isActive: e.target.checked })} className="rounded border-border bg-background dark:bg-card accent-brand-500 dark:accent-brand-500 w-3.5 h-3.5" />
                  <span className="text-xs text-foreground">{t('common.active')}</span>
                </label>
              </div>
            </ModalBody>
            <ModalFooter className="justify-between">
              <button type="button" onClick={() => setShowPreview(true)} className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-brand-500 border border-brand-500/50 rounded-lg hover:bg-brand-500/10 transition">
                <Eye className="w-3.5 h-3.5" /> {t('hotspot.previewTemplate')}
              </button>
              <div className="flex gap-2">
                <ModalButton type="button" variant="secondary" onClick={handleCloseDialog}>{t('common.cancel')}</ModalButton>
                <ModalButton type="submit" variant="primary">{editingTemplate ? t('common.update') : t('common.create')}</ModalButton>
              </div>
            </ModalFooter>
          </form>
        </SimpleModal>

        {/* Preview Dialog */}
        <SimpleModal isOpen={showPreview} onClose={() => setShowPreview(false)} size="md">
          <ModalHeader>
            <ModalTitle>{t('hotspot.previewTemplate')}</ModalTitle>
          </ModalHeader>
          <ModalBody className="p-4 overflow-y-auto">
            <div style={{ display: 'flex', justifyContent: 'center', maxHeight: '65vh', overflowY: 'auto' }}>
              <div
                style={{
                  background: '#fff',
                  borderRadius: '8px',
                  padding: '12px',
                  width: '100%',
                  maxWidth: '420px',
                  boxSizing: 'border-box',
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignContent: 'flex-start',
                  overflowX: 'hidden',
                }}
                dangerouslySetInnerHTML={{ __html: sanitizeHtml(previewHtml) }}
              />
            </div>
          </ModalBody>
          <ModalFooter className="justify-center">
            <ModalButton variant="secondary" onClick={() => setShowPreview(false)}>{t('common.close')}</ModalButton>
          </ModalFooter>
        </SimpleModal>
      </div>
    </div>
  );
}

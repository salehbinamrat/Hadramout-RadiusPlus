'use client';
import { showSuccess, showError, showConfirm } from '@/lib/sweetalert';
import { usePermissions } from '@/hooks/usePermissions';
import { PERMISSIONS } from '@/lib/permissions';
import { useTranslation } from '@/hooks/useTranslation';
import { useState, useEffect, useRef, useMemo, type ReactNode } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useApiQuery, useQueryClient, buildQueryKey } from '@/lib/api/hooks';
import type {
  PppoeUserListResponse,
  PppoeProfileListResponse,
  PppoeAreaListResponse,
  PppoeOnlineStatusResponse,
  RouterListResponse,
} from '@/types/api';
import { Plus, Pencil, Trash2, Users, CheckCircle2, MapPin, Map, MoreVertical, Shield, ShieldOff, Ban, Download, Upload, Search, Filter, X, Eye, EyeOff, RefreshCcw, DollarSign, Loader2, Zap, UserPlus, UserCheck, RefreshCw, Clock, Bell, Send, ArrowUpDown, Printer, FileText, Calendar, CreditCard, Camera, ImageIcon, Info, AlertTriangle, XCircle, Hand, GitCompareArrows, AlertCircle, CheckCheck, ChevronDown, ChevronRight, BookOpen } from 'lucide-react';
import { Pagination } from '@/components/Pagination';
import MapPicker from '@/components/MapPicker';
import { CameraPhotoInput } from '@/components/CameraPhotoInput';
import { CameraViewfinder } from '@/components/CameraViewfinder';
import UserDetailModal from '@/components/UserDetailModal';
import { InstallerFilter, InstallerOptions } from '@/components/InstallerFilter';
import { INSTALLER_UNSET_LABEL } from '@/lib/api/installers';
import { formatWIB, isExpiredWIB as isExpired, endOfDayWIBtoUTC, nowWIB, todayWIBStr } from '@/lib/timezone';
import {
  SimpleModal,
  ModalHeader,
  ModalTitle,
  ModalDescription,
  ModalBody,
  ModalFooter,
  ModalInput,
  ModalSelect,
  ModalTextarea,
  ModalLabel,
  ModalButton,
} from '@/components/cyberpunk';
import { PageHeader, StatCard, ActionButton, SearchField, Skeleton, SkeletonRows, EmptyState, StatusPill } from '@/components/ao';
import { pppoeApi, invoiceApi, apiAdmin, buildUrl } from '@/lib/api';

import type {
  PppoeUser,
  Profile,
  Router,
  Area,
  FileUploadResponse,
  InvoiceCountsResponse,
  InvoicePrintData,
  InvoicePrintApiResponse,
  ExportPdfResponse,
  MarkPaidResult,
  ExtendResult,
  SyncPreviewSecretExtended,
  SyncPreviewResult,
  SyncImportResult,
  ImportResult,
  SyncAuditDiff,
  SyncAuditResult,
  SyncAuditFixResult,
  BulkUploadResponse,
} from './types';
import { AddPppoeUserModal } from './_components/AddPppoeUserModal';

export default function PppoeUsersPage() {
  const { hasPermission, loading: permLoading } = usePermissions();
  const { t } = useTranslation();
  const router = useRouter();
  const searchParams = useSearchParams();

  const [loading, setLoading] = useState(true);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<PppoeUser | null>(null);
  const [deleteUserId, setDeleteUserId] = useState<string | null>(null);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [bulkDeletePassword, setBulkDeletePassword] = useState('');
  const [bulkDeleteModalOpen, setBulkDeleteModalOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [showMapPicker, setShowMapPicker] = useState(false);
  const [modalLatLng, setModalLatLng] = useState<{ lat: string; lng: string } | undefined>();
  const [selectedUsers, setSelectedUsers] = useState<Set<string>>(new Set());
  const [actionMenuOpen, setActionMenuOpen] = useState<string | null>(null);
  const [actionMenuPos, setActionMenuPos] = useState<{ top: number; right: number } | null>(null);
  const [mapPickerLat, setMapPickerLat] = useState('');
  const [mapPickerLon, setMapPickerLon] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [filterProfile, setFilterProfile] = useState('');
  const [filterRouter, setFilterRouter] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterSession, setFilterSession] = useState('');
  const [filterPaymentStatus, setFilterPaymentStatus] = useState('');
  // '' = semua, 'none' = belum ditentukan, else installer id. Can come from a
  // link on the Instalatur page (?installerId=...).
  const [filterInstaller, setFilterInstaller] = useState(() => searchParams.get('installerId') || '');
  const [showFilters, setShowFilters] = useState(true);
  const [sortBy, setSortBy] = useState<string>('createdAt');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [isImportDialogOpen, setIsImportDialogOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [importPreview, setImportPreview] = useState<Record<string, string>[]>([]);
  const [importPreviewLoading, setImportPreviewLoading] = useState(false);
  const [showImportGuide, setShowImportGuide] = useState(false);

  // Sync from MikroTik states
  const [isSyncDialogOpen, setIsSyncDialogOpen] = useState(false);
  const [syncRouterId, setSyncRouterId] = useState('');
  const [syncProfileId, setSyncProfileId] = useState('');
  const [syncLoading, setSyncLoading] = useState(false);
  const [syncPreview, setSyncPreview] = useState<SyncPreviewResult | null>(null);
  const [syncSelectedUsers, setSyncSelectedUsers] = useState<Set<string>>(new Set());
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<SyncImportResult | null>(null);
  // Sync Audit states
  const [isSyncAuditOpen, setIsSyncAuditOpen] = useState(false);
  const [auditRouterId, setAuditRouterId] = useState('');
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditData, setAuditData] = useState<SyncAuditResult | null>(null);
  const [auditFixing, setAuditFixing] = useState(false);
  const [auditFixResult, setAuditFixResult] = useState<SyncAuditFixResult | null>(null);
  const [auditSelectedFixes, setAuditSelectedFixes] = useState<Set<string>>(new Set());

  const [markingPaid, setMarkingPaid] = useState<string | null>(null);
  const [extending, setExtending] = useState<string | null>(null);
  const [isExtendModalOpen, setIsExtendModalOpen] = useState(false);
  const [selectedUserForExtend, setSelectedUserForExtend] = useState<PppoeUser | null>(null);
  const [selectedProfileForExtend, setSelectedProfileForExtend] = useState('');
  // Keep the same confirmation across double taps, timeouts and retries.
  const extensionKey = useRef('');

  // Bulk edit states
  const [bulkEditModalOpen, setBulkEditModalOpen] = useState(false);
  const [bulkEditLoading, setBulkEditLoading] = useState(false);
  const [bulkEditRouter, setBulkEditRouter] = useState<string>('__unchanged__');
  const [bulkEditBillingDay, setBulkEditBillingDay] = useState<string>('__unchanged__');
  const [bulkEditAutoIsolation, setBulkEditAutoIsolation] = useState<string>('__unchanged__');
  const [bulkEditIsolirMode, setBulkEditIsolirMode] = useState<string>('__unchanged__');

  // Broadcast notification states
  const [isBroadcastDialogOpen, setIsBroadcastDialogOpen] = useState(false);
  const [notificationType, setNotificationType] = useState<'outage' | 'invoice' | 'payment'>('outage');
  const [showNotificationMenu, setShowNotificationMenu] = useState(false);
  const [broadcastData, setBroadcastData] = useState({
    issueType: 'عطل في الشبكة',
    description: '',
    estimatedTime: '',
    affectedArea: '',
    status: 'in_progress',
    notificationMethod: 'both',
  });
  const [sendingBroadcast, setSendingBroadcast] = useState(false);
  const [printDialogUser, setPrintDialogUser] = useState<PppoeUser | null>(null);

  // ─── React Query data fetching ──────────────────────────────────────
  const queryClient = useQueryClient();

  // Read search param from URL (e.g. from header global search)
  useEffect(() => {
    const urlSearch = searchParams.get('search');
    if (urlSearch) setSearchQuery(urlSearch);
  }, [searchParams]);

  // Debounce search input (300ms) to avoid request on every keystroke
  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(searchQuery);
      setCurrentPage(1); // Reset to first page on new search
    }, 300);
    return () => clearTimeout(t);
  }, [searchQuery]);

  // Reset to first page when filters change
  useEffect(() => { setCurrentPage(1); }, [filterProfile, filterRouter, filterStatus, filterInstaller]);

  // Users list - server-side pagination, search, filter, sort
  const serverParams: Record<string, string> = {
    page: String(currentPage),
    limit: String(pageSize),
    sortBy,
    sortOrder,
  };
  if (debouncedSearch) serverParams.search = debouncedSearch;
  if (filterProfile) serverParams.profileId = filterProfile;
  if (filterRouter && filterRouter !== 'global') serverParams.routerId = filterRouter;
  if (filterStatus) serverParams.status = filterStatus;
  if (filterInstaller) serverParams.installerId = filterInstaller;

  const usersQuery = useApiQuery<PppoeUserListResponse>('/api/pppoe/users', {
    params: serverParams,
    staleTime: 30000,
    placeholderData: 'keepPreviousData',
  });
  // API PppoeUser uses pppoe_profiles/nas/pppoe_areas; local PppoeUser uses profile/router/area
  const users = useMemo(() => (usersQuery.data?.users as unknown as PppoeUser[]) || [], [usersQuery.data?.users]);
  const totalCount = usersQuery.data?.total || 0;
  const totalPages = usersQuery.data?.totalPages || 1;
  const summary = usersQuery.data?.summary;

  // Realtime online/offline + status polling - refresh every 10 seconds
  // without reloading the entire page. Fetches online username set + status map
  // (isolated/active/stop/blocked) so status changes from cron auto-isolir
  // or manual actions by other admins are reflected in realtime.
  const usernames = useMemo(() => users.map(u => u.username).join(','), [users]);
  const onlineQuery = useApiQuery<PppoeOnlineStatusResponse>(
    '/api/pppoe/users/online-status',
    {
      params: { usernames },
      refetchInterval: 10000,
      enabled: users.length > 0,
    },
  );
  const onlineSet = useMemo(
    () => new Set(onlineQuery.data?.online || []),
    [onlineQuery.data],
  );
  const statusMap = useMemo(
    () => onlineQuery.data?.statusMap || {},
    [onlineQuery.data],
  );
  // Merge online status AND user status (isolated/active/stop) into users
  // - only updates if there's an actual change to avoid unnecessary re-renders
  const usersWithOnline = useMemo(() => {
    let changed = false;
    const next = users.map(u => {
      const isOnline = onlineSet.has(u.username);
      const newStatus = statusMap[u.username];
      const statusChanged = newStatus && newStatus !== u.status;
      if (u.isOnline !== isOnline || statusChanged) {
        changed = true;
        return { ...u, isOnline, status: statusChanged ? newStatus : u.status };
      }
      return u;
    });
    return changed ? next : users;
  }, [users, onlineSet, statusMap]);

  // Profiles - rarely changes, cache for 5 minutes
  const profilesQuery = useApiQuery<PppoeProfileListResponse>('/api/pppoe/profiles', {
    staleTime: 300000,
  });
  const profiles: Profile[] = (profilesQuery.data?.profiles as unknown as Profile[]) || [];

  // Routers/NAS - rarely changes, cache for 5 minutes
  const routersQuery = useApiQuery<RouterListResponse>('/api/network/routers', {
    staleTime: 300000,
  });
  const routers: Router[] = (routersQuery.data?.routers as unknown as Router[]) || [];

  // Areas - rarely changes, cache for 5 minutes
  const areasQuery = useApiQuery<PppoeAreaListResponse>('/api/pppoe/areas', {
    staleTime: 300000,
  });
  const areas: Area[] = (areasQuery.data?.areas as unknown as Area[]) || [];

  // Invoice counts for all users - enabled only when users are loaded
  const userIds = useMemo(() => users.map(u => u.id).join(','), [users]);
  const invoiceCountsQuery = useApiQuery<InvoiceCountsResponse>(
    '/api/invoices/counts',
    {
      params: { userIds },
      // Roles without invoices.view (Marketing) would only get a 403.
      enabled: users.length > 0 && hasPermission('invoices.view'),
    },
  );
  const invoiceCounts: Record<string, number> = invoiceCountsQuery.data?.counts || {};

  // Sync loading state with queries
  useEffect(() => {
    if (!usersQuery.isLoading) setLoading(false);
  }, [usersQuery.isLoading]);

  // Helper to invalidate all user-related queries (replaces loadData)
  const invalidateUserData = () => {
    queryClient.refetchQueries({ queryKey: buildQueryKey('/api/pppoe/users') });
    queryClient.invalidateQueries({ queryKey: buildQueryKey('/api/invoices/counts') });
  };

  const handleSaveUser = async (data: Record<string, unknown>) => {
    try {
      await pppoeApi.updateUser(data as { id: string; [key: string]: unknown });
      invalidateUserData(); await showSuccess(t('management.userUpdated'));
    } catch (error: unknown) { console.error('Save user error:', error); await showError(error instanceof Error ? error.message : t('management.failedSaveUser')); throw error; }
  };

  const handlePrintStandard = async (invoice: { id: string }) => {
    try {
      const data = await apiAdmin<InvoicePrintApiResponse>(`/api/invoices/${invoice.id}/pdf`);
      if (!data.success || !data.data) { await showError('تعذر جلب data فاتورة'); return; }
      const inv = data.data;
      const fmtCurr = (n: number) => `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(Number(n) || 0)} ر.ي`;
      const win = window.open('', '_blank', 'width=850,height=1100');
      if (!win) return;
      win.document.write(`<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>فاتورة ${inv.invoice.number}</title>
      <style>
        @media print {
          @page { size: A4; margin: 10mm; }
          html, body { width: 100% !important; max-width: 100% !important; margin: 0 !important; padding: 0 !important; }
          body { background: #fff !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          .no-print { display: none !important; }
          .topbar { display: none !important; }
          .sheet { border: none !important; border-radius: 0 !important; box-shadow: none !important; overflow: visible !important; max-width: 100% !important; width: 100% !important; margin: 0 !important; }
          .content { padding: 6mm 8mm !important; }
          .header-right { padding-top: 0 !important; overflow: visible !important; }
          .inv-title { overflow: visible !important; padding-top: 0 !important; line-height: 1.3 !important; }
          .inv-number { overflow: visible !important; line-height: 1.4 !important; }
          .meta-card, .payment-card, .paid-stamp { break-inside: avoid; page-break-inside: avoid; }
          table { table-layout: fixed; }
          th, td { word-break: break-word; }
        }
        * { box-sizing: border-box; }
        @font-face { font-family: 'Cairo'; src: url('/fonts/Cairo-Regular.ttf') format('truetype'); font-weight: 400; font-style: normal; }
        @font-face { font-family: 'Cairo'; src: url('/fonts/Cairo-Bold.ttf') format('truetype'); font-weight: 700; font-style: normal; }
        body { font-family: 'Cairo', Tahoma, Arial, sans-serif; font-size: 11px; color: #1f2937; margin: 0; padding: 24px 24px 80px; background: #f8fafc; }
        .sheet { background: #fff; border: 1px solid #dbe7e4; border-radius: 18px; overflow: visible; max-width: 980px; margin: 0 auto; }
        .topbar { height: 7px; background: #0d9488; }
        .content { padding: 24px; }
        .header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 18px; gap: 20px; }
        .brand-wrap { display:flex; align-items:center; gap:14px; }
        .header-right { text-align:right; padding-top: 2px; }
        .logo-box { width: 78px; height: 78px; border-radius: 16px; background: #f0fdfa; border: 1px solid #c7f9f1; display:flex; align-items:center; justify-content:center; padding: 10px; }
        .company-name { font-size: 20px; font-weight: bold; color: #0d9488; }
        .company-sub { color: #555; margin-top: 3px; font-size: 10px; line-height: 1.6; }
        .inv-title { font-size: 26px; font-weight: bold; color: #111; letter-spacing: 2px; line-height: 1.25; padding-top: 1px; }
        .inv-number { font-size: 13px; font-weight: bold; color: #0d9488; margin: 4px 0; line-height: 1.35; }
        .status-badge { display: inline-block; padding: 3px 12px; border-radius: 20px; font-size: 11px; font-weight: bold; }
        .paid-badge { background: #d1fae5; color: #065f46; border: 1px solid #6ee7b7; }
        .pending-badge { background: #fef3c7; color: #92400e; border: 1px solid #fcd34d; }
        .divider { border: none; border-top: 2px solid #0d9488; margin: 14px 0; }
        .section-title { font-weight: bold; font-size: 10px; color: #888; text-transform: uppercase; letter-spacing: 0.8px; margin-bottom: 6px; }
        .bill-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-bottom: 18px; }
        .meta-card { background: #f8fafc; border: 1px solid #e5e7eb; border-radius: 14px; padding: 14px 16px; }
        .info-row { margin-bottom: 3px; }
        .info-label { color: #555; }
        table { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
        th { background: #0d9488; color: #fff; padding: 8px 10px; text-align: left; font-size: 11px; }
        td { padding: 7px 10px; border-bottom: 1px solid #f0f0f0; font-size: 11px; }
        .td-right { text-align: right; }
        .total-row td { font-weight: bold; font-size: 13px; background: #f0fdfa; border-top: 2px solid #0d9488; }
        .actions-grid { display:grid; grid-template-columns: 1.2fr 1fr; gap: 14px; margin: 18px 0 6px; }
        .payment-card { padding: 16px; border-radius: 14px; border: 1px solid #99f6e4; background: #f0fdfa; }
        .payment-card-title { font-size: 13px; font-weight: 700; color: #0f766e; margin-bottom: 6px; }
        .payment-cta { display:inline-block; margin-top: 10px; padding: 8px 14px; border-radius: 999px; background: #0d9488; color: #fff; text-decoration: none; font-size: 11px; font-weight: 700; }
        .payment-link { display:block; margin-top: 10px; padding: 10px 12px; border-radius: 10px; background: #0f172a; color: #fff; text-decoration: none; font-size: 11px; line-height: 1.5; word-break: break-all; }
        .payment-note { margin: 0; color: #475569; font-size: 11px; line-height: 1.6; }
        .paid-stamp { display: block; margin: 20px auto; padding: 12px 28px; border: 4px solid #10b981; border-radius: 10px; text-align: center; width: fit-content; }
        .paid-stamp-text { font-size: 24px; font-weight: bold; color: #10b981; letter-spacing: 6px; }
        .paid-stamp-sub { font-size: 11px; color: #555; margin-top: 2px; }
        .footer { margin-top: 28px; text-align: center; color: #aaa; font-size: 10px; border-top: 1px solid #e5e7eb; padding-top: 12px; }
        .action-bar { position: fixed; bottom: 0; left: 0; right: 0; display: flex; gap: 10px; padding: 12px 16px; background: #fff; border-top: 1px solid #e5e7eb; box-shadow: 0 -4px 12px rgba(0,0,0,0.08); z-index: 100; }
        .btn-print { flex: 1; padding: 12px; background: #0d9488; color: #fff; border: none; border-radius: 8px; font-size: 14px; font-weight: bold; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 6px; }
        .btn-close { flex: 1; padding: 12px; background: #6b7280; color: #fff; border: none; border-radius: 8px; font-size: 14px; font-weight: bold; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 6px; }
        @media (max-width: 640px) {
          body { padding: 8px 8px 80px !important; }
          .sheet { border-radius: 10px !important; max-width: 100% !important; }
          .content { padding: 14px !important; }
          .header { flex-direction: column; gap: 10px; }
          .header-right { text-align: left; padding-top: 0; }
          .inv-title { font-size: 20px; }
          .inv-number { font-size: 12px; }
          .bill-grid { grid-template-columns: 1fr; gap: 12px; }
          .meta-card { padding: 10px 12px; }
          .actions-grid { grid-template-columns: 1fr; }
          table { font-size: 10px; }
          th, td { padding: 5px 6px; }
          .paid-stamp-text { font-size: 18px; }
        }
      </style></head><body>
      <div class="sheet">
      <div class="topbar"></div>
      <div class="content">
      <div class="header">
        <div class="brand-wrap">
          ${inv.company.logo ? `<div class="logo-box"><img src="${inv.company.logo}" style="max-height:58px;max-width:58px;width:auto;object-fit:contain" alt="Logo" loading="lazy"></div>` : ''}
          <div>
            <div class="company-name">${inv.company.name}</div>
            <div class="company-sub">
              ${inv.company.address ? `${inv.company.address}<br>` : ''}
              ${inv.company.phone ? `الهاتف: ${inv.company.phone}<br>` : ''}
              ${inv.company.email ? `${inv.company.email}` : ''}
            </div>
          </div>
        </div>
        <div class="header-right">
          <div class="inv-title">فاتورة</div>
          <div class="inv-number">${inv.invoice.number}</div>
          <div>${inv.invoice.status === 'PAID' ? '<span class="status-badge paid-badge">&#10003; تم السداد</span>' : '<span class="status-badge pending-badge">غير مدفوعة</span>'}</div>
        </div>
      </div>
      <hr class="divider">
      <div class="bill-grid">
        <div class="meta-card">
          <div class="section-title">من</div>
          <div class="info-row"><strong>${inv.company.name}</strong></div>
          ${inv.company.address ? `<div class="info-row">${inv.company.address}</div>` : ''}
          ${inv.company.phone ? `<div class="info-row">الهاتف: ${inv.company.phone}</div>` : ''}
        </div>
        <div class="meta-card">
          <div class="section-title">إلى</div>
          <div class="info-row"><strong>${inv.customer.name}</strong></div>
          ${inv.customer.customerId ? `<div class="info-row"><span class="info-label">ID المشترك: </span>${inv.customer.customerId}</div>` : ''}
          ${inv.customer.phone ? `<div class="info-row"><span class="info-label">الهاتف: </span>${inv.customer.phone}</div>` : ''}
          ${inv.customer.username ? `<div class="info-row"><span class="info-label">اسم المستخدم </span>${inv.customer.username}</div>` : ''}
          ${inv.customer.area ? `<div class="info-row"><span class="info-label">المنطقة </span>${inv.customer.area}</div>` : ''}
        </div>
      </div>
      <div class="bill-grid">
        <div class="meta-card">
          <div class="section-title">تفاصيل الفاتورة</div>
          <div class="info-row"><span class="info-label">رقم الفاتورة: </span><strong>${inv.invoice.number}</strong></div>
          <div class="info-row"><span class="info-label">التاريخ: </span>${inv.invoice.date}</div>
          <div class="info-row"><span class="info-label">تاريخ الاستحقاق: </span>${inv.invoice.dueDate}</div>
          ${inv.invoice.paidAt ? `<div class="info-row"><span class="info-label">تاريخ الدفع: </span>${inv.invoice.paidAt}</div>` : ''}
        </div>
        <div class="meta-card">
          <div class="section-title">حالة الدفع</div>
          <div class="info-row"><span class="info-label">الحالة: </span><strong>${inv.invoice.status === 'PAID' ? '&#10003; مدفوعة' : inv.invoice.status === 'OVERDUE' ? '&#9888; متأخرة' : '&#9203; غير مدفوعة'}</strong></div>
          ${inv.invoice.paidAt ? `<div class="info-row"><span class="info-label">تاريخ السداد: </span>${inv.invoice.paidAt}</div><div class="info-row"><span class="info-label">طريقة الدفع </span>${inv.paidVia === 'gateway' ? 'بوابة دفع' : inv.paidVia === 'transfer' ? 'تحويل بنكي يدوي' : 'اعتمدته الإدارة'}</div>` : ''}
        </div>
      </div>
      <div class="section-title">تفاصيل الخدمة</div>
      <table className="ao-table">
        <thead><tr><th>الوصف</th><th style="width:60px;text-align:center">الكمية</th><th style="width:130px;text-align:right">السعر</th><th style="width:130px;text-align:right">الإجمالي</th></tr></thead>
        <tbody>
          ${inv.items.map((item: { description: string; quantity: number; price: number; total: number }) => `
            <tr><td>${item.description}</td><td style="text-align:center">${item.quantity}</td><td class="td-right">${fmtCurr(item.price)}</td><td class="td-right">${fmtCurr(item.total)}</td></tr>
          `).join('')}
          ${(inv.additionalFees || []).map((fee: { name: string; amount: number }) => `
            <tr><td>${fee.name}</td><td style="text-align:center">1</td><td class="td-right">${fmtCurr(fee.amount)}</td><td class="td-right">${fmtCurr(fee.amount)}</td></tr>
          `).join('')}
          ${inv.tax && inv.tax.hasTax ? `
            <tr style="background:#f9fafb"><td colspan="3" style="text-align:right;font-size:11px;color:#555;padding:5px 10px">المجموع الفرعي</td><td class="td-right" style="color:#555;font-size:11px;padding:5px 10px">${fmtCurr(inv.tax.baseAmount)}</td></tr>
            <tr style="background:#fffbeb"><td colspan="3" style="text-align:right;font-size:11px;color:#d97706;padding:5px 10px">الضريبة ${inv.tax.taxRate}%</td><td class="td-right" style="color:#d97706;font-size:11px;padding:5px 10px">${fmtCurr(inv.tax.taxAmount)}</td></tr>
          ` : ''}
          <tr class="total-row"><td colspan="3" class="td-right">الإجمالي</td><td class="td-right">${inv.amountFormatted}</td></tr>
        </tbody>
      </table>
      ${!inv.invoice.paidAt && inv.paymentLink ? `
        <div class="actions-grid">
          <div class="payment-card">
            <div class="payment-card-title">رابط الدفع Online</div>
            <p class="payment-note">يمكن للمشترك فتح الرابط التالي لإتمام السداد مباشرة.</p>
            <a class="payment-cta" href="${inv.paymentLink}" target="_blank" rel="noopener noreferrer">فتح صفحة السداد</a>
            <a class="payment-link" href="${inv.paymentLink}" target="_blank" rel="noopener noreferrer">${inv.paymentLink}</a>
          </div>
          <div class="payment-card">
            <div class="payment-card-title">تعليمات السداد</div>
            <p class="payment-note">وجّه المشترك لاستخدام رابط الدفع الإلكتروني أو التحويل اليدوي.</p>
          </div>
        </div>
      ` : ''}
      ${inv.invoice.paidAt ? `<div class="paid-stamp"><div class="paid-stamp-text">مدفوعة</div><div class="paid-stamp-sub">تاريخ السداد: ${inv.invoice.paidAt}</div></div>` :
        (inv.company.bankAccounts && inv.company.bankAccounts.length > 0 ? `
        <div style="margin:18px 0;padding:16px;border:1px solid #6ee7b7;border-radius:8px;background:#f0fdfa">
          <div class="section-title" style="margin-bottom:10px">الدفع اليدوي</div>
          <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:10px">
            ${inv.company.bankAccounts.map((ba: { bankName: string; accountNumber: string; accountName: string }) => `
              <div style="border:1px solid #0d948840;border-radius:8px;padding:10px 14px;background:#fff">
                <div style="font-weight:bold;font-size:12px;color:#0d9488;margin-bottom:4px">${ba.bankName}</div>
                <div style="font-size:14px;font-weight:bold;letter-spacing:1px">${ba.accountNumber}</div>
                <div style="font-size:11px;color:#555;margin-top:2px">باسم ${ba.accountName}</div>
              </div>
            `).join('')}
          </div>
        </div>
      ` : '')}
      <div class="footer">شكرًا لثقتكم بنا &mdash; ${inv.company.name}${inv.company.poweredBy ? `<br><span style="font-size:9px">بدعم من ${inv.company.poweredBy}</span>` : ''}</div>
      </div>
      </div>
      <div class="action-bar no-print">
        <button class="btn-print" onclick="window.print()">&#128438; طباعة</button>
        <button class="btn-close" onclick="window.close()">&#10005; إغلاق</button>
      </div>
      </body></html>`);
      win.document.close();
    } catch (error) { console.error('Print standard error:', error); await showError('تعذر طباعة الفاتورة'); }
  };

  const handlePrintThermal = async (invoice: { id: string }) => {
    try {
      const data = await apiAdmin<InvoicePrintApiResponse>(`/api/invoices/${invoice.id}/pdf`);
      if (!data.success || !data.data) { await showError('تعذر جلب data فاتورة'); return; }
      const inv = data.data;
      const fmtCurr = (n: number) => `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(Number(n) || 0)} ر.ي`;
      const win = window.open('', '_blank', 'width=400,height=650');
      if (!win) return;
      win.document.write(`<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>إيصال ${inv.invoice.number}</title>
      <style>
        @media print { @page { margin: 0; width: 80mm; } body { padding: 0 !important; } .no-print { display: none !important; } }
        * { box-sizing: border-box; }
        body { font-family: 'Courier New', Courier, monospace; font-size: 11px; width: 80mm; max-width: 100%; padding: 0 0 70px; margin: 0 auto; color: #000; background: #fff; }
        .receipt { border-top: 4px solid #0d9488; padding: 5mm 4mm; }
        .logo { display:block; max-width: 34mm; max-height: 14mm; margin: 0 auto 3px; object-fit: contain; }
        .center { text-align: center; }
        .bold { font-weight: bold; }
        .big { font-size: 14px; }
        .dashed { border-top: 1px dashed #000; margin: 5px 0; }
        .row { display: flex; justify-content: space-between; margin-bottom: 2px; }
        .row span:first-child { color: #444; flex-shrink: 0; margin-right: 8px; }
        .row span:last-child { text-align: right; }
        .total-row { font-weight: bold; font-size: 13px; }
        .lunas-stamp { display: block; text-align: center; font-size: 17px; font-weight: bold; border: 3px double #000; padding: 4px 14px; margin: 8px auto; width: fit-content; letter-spacing: 3px; }
        .sm { font-size: 10px; color: #555; }
        .bank-box { border: 1px dashed #000; padding: 5px; margin: 4px 0; }
        .pay-box { border: 1px solid #0d9488; background: #f0fdfa; padding: 6px; margin: 6px 0; }
        .pay-link { display:block; color:#0f172a; text-decoration:none; word-break:break-all; margin-top:4px; }
        .action-bar { position: fixed; bottom: 0; left: 0; right: 0; display: flex; gap: 8px; padding: 10px 12px; background: #fff; border-top: 1px solid #e5e7eb; box-shadow: 0 -4px 12px rgba(0,0,0,0.08); z-index: 100; }
        .btn-print { flex: 1; padding: 10px; background: #0d9488; color: #fff; border: none; border-radius: 6px; font-size: 13px; font-weight: bold; cursor: pointer; }
        .btn-close { flex: 1; padding: 10px; background: #6b7280; color: #fff; border: none; border-radius: 6px; font-size: 13px; font-weight: bold; cursor: pointer; }
      </style></head><body>
      <div class="receipt">
      ${inv.company.logo ? `<img class="logo" src="${inv.company.logo}" alt="Logo" loading="lazy">` : ''}
      <div class="center bold big">${inv.company.name}</div>
      ${inv.company.address ? `<div class="center sm">${inv.company.address}</div>` : ''}
      ${inv.company.phone ? `<div class="center sm">الهاتف: ${inv.company.phone}</div>` : ''}
      <div class="dashed"></div>
      <div class="row"><span>الرقم</span><span>${inv.invoice.number}</span></div>
      <div class="row"><span>التاريخ</span><span>${inv.invoice.date}</span></div>
      <div class="dashed"></div>
      <div class="row"><span>المشترك</span><span>${inv.customer.name}</span></div>
      ${inv.customer.customerId ? `<div class="row"><span>رقم المشترك</span><span>${inv.customer.customerId}</span></div>` : ''}
      ${inv.customer.phone ? `<div class="row"><span>الهاتف</span><span>${inv.customer.phone}</span></div>` : ''}
      ${inv.customer.area ? `<div class="row"><span>المنطقة</span><span>${inv.customer.area}</span></div>` : ''}
      <div class="dashed"></div>
      ${inv.items.map((item: { description: string; quantity: number; price: number }) => `
        <div style="margin-bottom:3px">${item.description}</div>
        <div class="row"><span>&nbsp;&nbsp;${item.quantity} x</span><span>${fmtCurr(item.price)}</span></div>
      `).join('')}
      ${(inv.additionalFees || []).map((fee: { name: string; amount: number }) => `
        <div style="margin-bottom:3px">${fee.name}</div>
        <div class="row"><span>&nbsp;&nbsp;1 x</span><span>${fmtCurr(fee.amount)}</span></div>
      `).join('')}
      <div class="dashed"></div>
      ${inv.tax && inv.tax.hasTax ? `<div class="row"><span>المجموع الفرعي</span><span>${fmtCurr(inv.tax.baseAmount)}</span></div><div class="row"><span>الضريبة ${inv.tax.taxRate}%</span><span>${fmtCurr(inv.tax.taxAmount)}</span></div><div class="dashed"></div>` : ''}
      <div class="row total-row"><span>الإجمالي</span><span>${inv.amountFormatted}</span></div>
      <div class="dashed"></div>
      <div class="row"><span>تاريخ الاستحقاق</span><span>${inv.invoice.dueDate}</span></div>
      ${inv.invoice.paidAt ? `
        <div class="dashed"></div>
        <div class="row"><span>تاريخ الدفع</span><span>${inv.invoice.paidAt}</span></div>
        <div class="row"><span>طريقة الدفع</span><span>${inv.paidVia === 'gateway' ? 'بوابة دفع' : inv.paidVia === 'transfer' ? 'تحويل بنكي' : 'اعتمدته الإدارة'}</span></div>
        <div class="lunas-stamp">** مدفوعة **</div>
      ` : `${inv.paymentLink ? `<div class="pay-box"><div class="center bold">رابط الدفع</div><a class="pay-link" href="${inv.paymentLink}" target="_blank" rel="noopener noreferrer">${inv.paymentLink}</a></div>` : ''}${inv.company.bankAccounts && inv.company.bankAccounts.length > 0 ? `<div style="margin:6px 0"><div class="center bold">تحويل بنكي يدوي</div>${inv.company.bankAccounts.map((ba: { bankName: string; accountNumber: string; accountName: string }) => `<div class="bank-box"><div class="bold">${ba.bankName}</div><div>${ba.accountNumber}</div><div class="sm">باسم ${ba.accountName}</div></div>`).join('')}</div>` : `<div class="center sm" style="margin:6px 0">يرجى السداد قبل تاريخ الاستحقاق</div>`}`}
      <div class="dashed"></div>
      <div class="center sm" style="margin-top:4px">شكرًا لكم</div>
      ${inv.company.poweredBy ? `<div class="center sm" style="margin-top:2px">بدعم من ${inv.company.poweredBy}</div>` : ''}
      </div>
      <div class="action-bar no-print">
        <button class="btn-print" onclick="window.print()">&#128438; طباعة</button>
        <button class="btn-close" onclick="window.close()">&#10005; إغلاق</button>
      </div>
      </body></html>`);
      win.document.close();
    } catch (error) { console.error('Print thermal error:', error); await showError('تعذر طباعة الإيصال'); }
  };

  const handlePrintFromUser = async (user: PppoeUser, type: 'standard' | 'thermal') => {
    try {
      const data = await invoiceApi.list({ userId: user.id, limit: '1' });
      if (data.invoices?.length > 0) {
        setPrintDialogUser(null);
        const inv = data.invoices[0];
        if (type === 'standard') handlePrintStandard({ id: inv.id });
        else handlePrintThermal({ id: inv.id });
      } else {
        await showError('لا توجد فواتير لهذا المشترك');
      }
    } catch (e: unknown) { await showError(e instanceof Error ? e.message : 'فشل تحميل البيانات فاتورة'); }
  };

  const handleEdit = (user: PppoeUser) => {
    setEditingUser(user);
    setMapPickerLat(user.latitude?.toString() || '');
    setMapPickerLon(user.longitude?.toString() || '');
    setIsDialogOpen(true);
  };

  const handleDelete = async () => {
    if (!deleteUserId) return;
    if (!deletePassword.trim()) { await showError('يرجى إدخال كلمة مرور المدير العام لتأكيد حذف المشترك.'); return; }
    setDeleting(true);
    try {
      await pppoeApi.deleteUser(deleteUserId, deletePassword);
      await showSuccess(t('management.userDeleted'));
      invalidateUserData();
    } catch (error: unknown) {
      console.error('Delete error:', error);
      await showError(error instanceof Error ? error.message : t('common.failed'));
    } finally {
      setDeleting(false);
      setDeleteUserId(null);
      setDeletePassword('');
    }
  };

  const handleStatusChange = async (userId: string, newStatus: string) => {
    try {
      await pppoeApi.updateStatus(userId, newStatus);
      // Optimistic update: update user status in list immediately
      queryClient.setQueryData(buildQueryKey('/api/pppoe/users'), (old: PppoeUserListResponse | undefined) => {
        if (!old) return old;
        return { ...old, users: (old.users as unknown as PppoeUser[]).map(u => u.id === userId ? { ...u, status: newStatus } : u) };
      });
      await showSuccess(`Status: ${newStatus}`);
      invalidateUserData();
      setActionMenuOpen(null);
    } catch (error: unknown) { console.error('Status error:', error); await showError(error instanceof Error ? error.message : t('common.failed')); }
  };

  const handleSyncToRadius = async (user: PppoeUser) => {
    try {
      await pppoeApi.syncRadius(user.id);
      await showSuccess(`تمت مزامنة ${user.username} مع RADIUS بنجاح`); invalidateUserData();
    } catch (e: unknown) { await showError(e instanceof Error ? e.message : 'تعذرت المزامنة مع RADIUS'); }
  };

  const handleMarkAllPaid = async (userId: string, userName: string) => {
    const confirmed = await showConfirm(
      t('pppoe.markAllInvoicesPaid').replace('{name}', userName),
      t('pppoe.confirmPayment')
    );
    if (!confirmed) return;

    setMarkingPaid(userId);
    try {
      const result = await pppoeApi.markPaid(userId) as MarkPaidResult;
      await showSuccess(
        t('pppoe.invoicesMarkedPaid').replace('{count}', String(result.invoicesCount)).replace('{amount}', String(result.totalAmount?.toLocaleString('en-US'))),
        t('common.success')
      );
      invalidateUserData();
    } catch (error: unknown) {
      console.error('Mark paid error:', error);
      await showError(error instanceof Error ? error.message : t('pppoe.failedMarkPaid'));
    } finally {
      setMarkingPaid(null);
    }
  };

  const extensionProfile = profiles.find(p => p.id === selectedProfileForExtend) as
    (Profile & { ppnActive?: boolean; ppnRate?: number; updatedAt?: string; isActive?: boolean }) | undefined;
  const extensionBase = Math.max(0, (extensionProfile?.price ?? 0) - (selectedUserForExtend?.discount ?? 0));
  const extensionTax = extensionProfile?.ppnActive ? Math.max(0, extensionProfile.ppnRate ?? 0) : 0;
  const extensionAmount = Math.round(extensionBase + extensionBase * extensionTax / 100);

  const handleManualExtend = (user: PppoeUser) => {
    extensionKey.current = Array.from(crypto.getRandomValues(new Uint8Array(16)),
      byte => byte.toString(16).padStart(2, '0')).join('');
    setSelectedUserForExtend(user);
    setSelectedProfileForExtend(user.profile?.id || '');
    setIsExtendModalOpen(true);
  };

  const handleConfirmExtend = async () => {
    if (!selectedUserForExtend || !extensionProfile || extending || !extensionAmount) return;

    setExtending(selectedUserForExtend.id);
    try {
      const result = await pppoeApi.extend(selectedUserForExtend.id, {
        profileId: selectedProfileForExtend, idempotencyKey: extensionKey.current,
        expectedExpiredAt: selectedUserForExtend.expiredAt, expectedAmount: extensionAmount,
        expectedProfileUpdatedAt: extensionProfile.updatedAt,
      }) as ExtendResult & { activationPending?: boolean; replay?: boolean; invoiceNumber?: string; newExpiredAt?: string };
      await showSuccess([
        result.replay ? 'سبق اعتماد الطلب. لم تُسجّل دفعة إضافية.' : 'تم تسجيل التجديد.',
        result.invoiceNumber && `الفاتورة ${result.invoiceNumber}`,
        t('pppoe.paymentRecorded').replace('{amount}', String(result.amount?.toLocaleString('en-US'))),
        result.newExpiredAt && `الصلاحية حتى ${formatWIB(result.newExpiredAt, 'dd/MM/yyyy HH:mm')}`,
        result.activationPending && 'سُدّدت الفاتورة والتفعيل بانتظار تأكيد الشبكة.',
      ].filter(Boolean).join('\n'), t('common.success'));
      setIsExtendModalOpen(false);
      invalidateUserData();
    } catch (error: unknown) {
      await showError(error instanceof Error ? error.message : t('pppoe.failedExtendValidity'));
    } finally {
      setExtending(null);
    }
  };

  const handleBulkStatusChange = async (newStatus: string) => {
    if (selectedUsers.size === 0) return;
    const confirmed = await showConfirm(t('pppoe.updateConfirmUsers').replace('{count}', String(selectedUsers.size)).replace('{status}', newStatus));
    if (!confirmed) return;
    try {
      await pppoeApi.bulkUpdateStatus(Array.from(selectedUsers), newStatus);
      await showSuccess(t('pppoe.usersUpdated').replace('{count}', String(selectedUsers.size))); setSelectedUsers(new Set()); invalidateUserData();
    } catch (error: unknown) { console.error('Bulk error:', error); await showError(error instanceof Error ? error.message : t('common.failed')); }
  };

  const toggleSelectUser = (userId: string) => { const n = new Set(selectedUsers); if (n.has(userId)) { n.delete(userId); } else { n.add(userId); } setSelectedUsers(n); };
  const toggleSelectAll = () => { if (selectedUsers.size === filteredUsers.length && filteredUsers.length > 0) { setSelectedUsers(new Set()); } else { setSelectedUsers(new Set(filteredUsers.map(u => u.id))); } };

  const handleStopSubscription = async (user: PppoeUser) => {
    const confirmed = await showConfirm(
      `إيقاف الاشتراك وحذف ${user.name} (${user.username})؟\nسيتم حذف المشترك نهائيًا من النظام.`,
      t('pppoe.stop')
    );
    if (!confirmed) return;
    setDeleteUserId(user.id);
  };

  const handleBulkDelete = async () => {
    if (selectedUsers.size === 0) return;
    setBulkDeletePassword('');
    setBulkDeleteModalOpen(true);
  };

  const confirmBulkDelete = async () => {
    if (!bulkDeletePassword.trim()) { await showError('يرجى إدخال كلمة مرور المدير العام لتأكيد حذف المشترك.'); return; }
    setBulkDeleting(true);
    try {
      await Promise.all(Array.from(selectedUsers).map(id => pppoeApi.deleteUser(id, bulkDeletePassword)));
      await showSuccess(t('pppoe.usersDeleted').replace('{count}', String(selectedUsers.size))); setSelectedUsers(new Set()); invalidateUserData();
      setBulkDeleteModalOpen(false);
    } catch (error: unknown) { console.error('Bulk delete error:', error); await showError(error instanceof Error ? error.message : t('common.failed')); }
    finally { setBulkDeleting(false); setBulkDeletePassword(''); }
  };

  const handleBulkEdit = () => {
    if (selectedUsers.size === 0) return;
    setBulkEditRouter('__unchanged__');
    setBulkEditBillingDay('__unchanged__');
    setBulkEditAutoIsolation('__unchanged__');
    setBulkEditModalOpen(true);
  };

  const confirmBulkEdit = async () => {
    if (selectedUsers.size === 0) return;
    const fields: { routerId?: string | null; billingDay?: number; autoIsolationEnabled?: boolean; postpaidIsolirMode?: string } = {};
    const changes: string[] = [];
    if (bulkEditRouter !== '__unchanged__') {
      fields.routerId = bulkEditRouter === '' ? null : bulkEditRouter;
      changes.push('Router');
    }
    if (bulkEditBillingDay !== '__unchanged__') {
      fields.billingDay = parseInt(bulkEditBillingDay, 10);
      changes.push('يوم الفوترة');
    }
    if (bulkEditAutoIsolation !== '__unchanged__') {
      fields.autoIsolationEnabled = bulkEditAutoIsolation === 'true';
      changes.push('العزل التلقائي');
    }
    if (bulkEditIsolirMode !== '__unchanged__') {
      fields.postpaidIsolirMode = bulkEditIsolirMode;
      changes.push('تاريخ العزل');
    }
    if (changes.length === 0) {
      await showError('اختر حقلًا واحدًا على الأقل لتعديله.');
      return;
    }
    const confirmed = await showConfirm(
      `تعديل (${changes.join('، ')}) لعدد ${selectedUsers.size} مشترك؟`
    );
    if (!confirmed) return;
    setBulkEditLoading(true);
    try {
      const result = await pppoeApi.bulkUpdate(Array.from(selectedUsers), fields);
      await showSuccess(`تم تحديث ${result.updated} مشترك بنجاح (${changes.join('، ')}).`);
      setSelectedUsers(new Set());
      invalidateUserData();
      setBulkEditModalOpen(false);
    } catch (error: unknown) {
      console.error('Bulk edit error:', error);
      await showError(error instanceof Error ? error.message : t('common.failed'));
    } finally {
      setBulkEditLoading(false);
    }
  };

  const handleOpenNotificationMenu = (type: 'outage' | 'invoice' | 'payment') => {
    if (selectedUsers.size === 0) {
      showError(t('pppoe.selectUserFirst'));
      return;
    }
    setNotificationType(type);
    setShowNotificationMenu(false);
    setIsBroadcastDialogOpen(true);
  };

  const handleSendBroadcast = async () => {
    // Validation based on notification type and status
    if (notificationType === 'outage') {
      if (broadcastData.status === 'resolved') {
        // For resolved status, only description is required
        if (!broadcastData.description) {
          await showError(t('pppoe.fillOutageInfo'));
          return;
        }
      } else {
        // For in_progress status, all fields are required
        if (!broadcastData.issueType || !broadcastData.description || !broadcastData.estimatedTime || !broadcastData.affectedArea) {
          await showError(t('pppoe.fillAllOutageFields'));
          return;
        }
      }
    }

    const selectedUsersList = users.filter(u => selectedUsers.has(u.id));

    // Confirmation message based on type
    const methodText = broadcastData.notificationMethod === 'both' ? 'WhatsApp & Email' : broadcastData.notificationMethod === 'whatsapp' ? 'WhatsApp' : 'Email';
    let confirmMessage = '';
    if (notificationType === 'outage') {
      confirmMessage = t('pppoe.sendOutageConfirm').replace('{count}', String(selectedUsersList.length)).replace('{method}', methodText);
    } else if (notificationType === 'invoice') {
      confirmMessage = t('pppoe.sendInvoiceConfirm').replace('{count}', String(selectedUsersList.length)).replace('{method}', methodText);
    } else if (notificationType === 'payment') {
      confirmMessage = t('pppoe.sendPaymentProofConfirm').replace('{count}', String(selectedUsersList.length)).replace('{method}', methodText);
    }

    const confirmed = await showConfirm(confirmMessage);
    if (!confirmed) return;

    setSendingBroadcast(true);
    try {
      const data = await pppoeApi.sendNotification({
        userIds: Array.from(selectedUsers),
        notificationType: notificationType,
        issueType: broadcastData.issueType,
        description: broadcastData.description,
        estimatedTime: broadcastData.estimatedTime,
        affectedArea: broadcastData.affectedArea,
        status: broadcastData.status,
        notificationMethod: broadcastData.notificationMethod,
      });

      await showSuccess(data.message || t('common.success'));
      setIsBroadcastDialogOpen(false);
      setBroadcastData({
        issueType: 'عطل في الشبكة',
        description: '',
        estimatedTime: '',
        affectedArea: '',
        status: 'in_progress',
        notificationMethod: 'both',
      });
      setSelectedUsers(new Set());
    } catch (error: unknown) {
      await showError(error instanceof Error ? error.message : t('pppoe.failedSend'));
    } finally {
      setSendingBroadcast(false);
    }
  };

  const handleExportSelected = async () => {
    if (selectedUsers.size === 0) return;
    try {
      const selectedUsersData = users.filter(u => selectedUsers.has(u.id));
      const usersWithPasswords = await Promise.all(selectedUsersData.map(async (u) => {
        try { const data = await pppoeApi.getUser(u.id); return { ...u, password: data.user?.password || '' }; }
        catch { return { ...u, password: '' }; }
      }));
      const csvContent = [['Username', 'Password', 'Name', 'Phone', 'Email', 'Address', 'IP', 'Profile', 'Router', 'Status', 'Expired'].join(','),
      ...usersWithPasswords.map(u => [u.username, u.password, u.name, u.phone, u.email || '', u.address || '', u.ipAddress || '', u.profile?.name || '-', u.router?.name || 'Global', u.status, u.expiredAt ? formatWIB(u.expiredAt) : ''].join(','))].join('\n');
      const blob = new Blob([csvContent], { type: 'text/csv' }); const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = `pppoe-users-${new Date().toISOString().split('T')[0]}.csv`;
      document.body.appendChild(a); a.click(); document.body.removeChild(a); window.URL.revokeObjectURL(url);
    } catch (error) { console.error('Export error:', error); await showError(t('pppoe.exportFailed')); }
  };

  const handleDownloadTemplate = async (format: 'csv' | 'xlsx' = 'xlsx') => {
    try {
      const res = await fetch(buildUrl(`/api/pppoe/users/bulk?type=template&format=${format}`), { credentials: 'include' });
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = format === 'xlsx' ? 'pppoe-template.xlsx' : 'pppoe-template.csv';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Template error:', error);
      await showError(t('pppoe.downloadTemplateFailed'));
    }
  };
  const _handleExportData = async () => { try { const exportParams = new URLSearchParams({ type: 'export' }); if (filterPaymentStatus) exportParams.set('paymentStatus', filterPaymentStatus); const res = await fetch(buildUrl(`/api/pppoe/users/bulk?${exportParams}`), { credentials: 'include' }); const blob = await res.blob(); const url = window.URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `pppoe-export-${new Date().toISOString().split('T')[0]}.csv`; document.body.appendChild(a); a.click(); document.body.removeChild(a); window.URL.revokeObjectURL(url); } catch (error) { console.error('Export error:', error); await showError(t('pppoe.exportFailed')); } };

  const handleExportExcel = async () => {
    try {
      const params = new URLSearchParams();
      params.set('format', 'excel');
      if (filterProfile) params.set('profileId', filterProfile);
      if (filterRouter) params.set('routerId', filterRouter);
      if (filterStatus) params.set('status', filterStatus);
      if (filterPaymentStatus) params.set('paymentStatus', filterPaymentStatus);
      if (filterInstaller) params.set('installerId', filterInstaller);
      if (debouncedSearch) params.set('search', debouncedSearch);
      const res = await fetch(buildUrl(`/api/pppoe/users/export?${params}`), { credentials: 'include' });
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = `PPPoE-Users-${new Date().toISOString().split('T')[0]}.xlsx`;
      document.body.appendChild(a); a.click(); document.body.removeChild(a); window.URL.revokeObjectURL(url);
    } catch (error) { console.error('Export error:', error); await showError(t('pppoe.exportFailed')); }
  };

  const _handleExportPDF = async () => {
    try {
      const params = new URLSearchParams();
      params.set('format', 'pdf');
      if (filterProfile) params.set('profileId', filterProfile);
      if (filterRouter) params.set('routerId', filterRouter);
      if (filterStatus) params.set('status', filterStatus);
      if (filterPaymentStatus) params.set('paymentStatus', filterPaymentStatus);
      if (filterInstaller) params.set('installerId', filterInstaller);
      if (debouncedSearch) params.set('search', debouncedSearch);
      const data = await apiAdmin<ExportPdfResponse>(`/api/pppoe/users/export?${params}`);
      if (data.pdfData) {
        const jsPDF = (await import('jspdf')).default;
        const autoTable = (await import('jspdf-autotable')).default;
        const doc = new jsPDF({ orientation: 'landscape' });
        doc.setFontSize(14); doc.text(data.pdfData.title, 14, 15);
        if (data.pdfData.subtitle) { doc.setFontSize(10); doc.text(data.pdfData.subtitle, 14, 21); }
        doc.setFontSize(8); doc.text(`Generated: ${data.pdfData.generatedAt}`, 14, 27);
        autoTable(doc, { head: [data.pdfData.headers], body: data.pdfData.rows, startY: 32, styles: { fontSize: 7 }, headStyles: { fillColor: [13, 148, 136] } });
        if (data.pdfData.summary) {
          // jspdf-autotable adds lastAutoTable to the doc instance at runtime
          const finalY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;
          doc.setFontSize(9); doc.setFont('helvetica', 'bold');
          data.pdfData.summary.forEach((s: { label: string; value: string }, i: number) => { doc.text(`${s.label}: ${s.value}`, 14, finalY + (i * 5)); });
        }
        doc.save(`PPPoE-Users-${new Date().toISOString().split('T')[0]}.pdf`);
      }
    } catch (error) { console.error('PDF error:', error); await showError(t('pppoe.pdfExportFailed')); }
  };

  // Sync Audit functions
  const handleSyncAudit = async () => {
    if (!auditRouterId) { await showError('اختر الراوتر أولًا'); return; }
    setAuditLoading(true); setAuditData(null); setAuditFixResult(null); setAuditSelectedFixes(new Set());
    try {
      const data = await pppoeApi.syncAudit(auditRouterId) as SyncAuditResult;
      if (data.success) {
        setAuditData(data);
        // Auto-select all fixes
        const allKeys = new Set<string>();
        // Deleting a secret from MikroTik cannot be undone, so it is never ticked for you.
        data.differences.forEach((d, i) => { if (d.type !== 'missing_in_db') allKeys.add(`${d.username}::${d.type}::${i}`); });
        setAuditSelectedFixes(allKeys);
      } else {
        await showError(data.error || 'تعذرت مراجعة المزامنة');
      }
    } catch (error: unknown) { console.error('Sync audit error:', error); await showError(error instanceof Error ? error.message : 'تعذر الاتصال بفحص المزامنة'); }
    finally { setAuditLoading(false); }
  };

  const getFixAction = (type: string): string => {
    switch (type) {
      case 'missing_in_mikrotik': return 'create_secret';
      case 'missing_in_db': return 'delete_secret';
      case 'password_mismatch': return 'update_password';
      case 'profile_mismatch': return 'update_profile';
      case 'status_mismatch': return 'update_status';
      default: return 'full_sync';
    }
  };

  const handleSyncAuditFix = async () => {
    if (!auditRouterId || auditSelectedFixes.size === 0) return;
    setAuditFixing(true); setAuditFixResult(null);
    try {
      const fixes = Array.from(auditSelectedFixes).map(key => {
        const [username] = key.split('::');
        const diffEntry = auditData?.differences.find((d, i) => `${d.username}::${d.type}::${i}` === key);
        return { username, action: getFixAction(diffEntry?.type || '') };
      });
      const deletes = fixes.filter(f => f.action === 'delete_secret').map(f => f.username);
      if (deletes.length > 0) {
        const shown = deletes.slice(0, 15).join(', ') + (deletes.length > 15 ? ` و ${deletes.length - 15} آخرين` : '');
        const ok = await showConfirm(
          `حذف ${deletes.length} سجل PPP Secret من MikroTik؟ لا يمكن التراجع عن هذا الإجراء. سيتم حذف السجلات غير الموجودة في قاعدة البيانات فقط: ${shown}`,
          'حذف حساب PPP MikroTik'
        );
        if (!ok) { setAuditFixing(false); return; }
      }
      const data = await pppoeApi.syncAuditFix(auditRouterId, fixes, { confirmDelete: deletes.length > 0 }) as SyncAuditFixResult;
      setAuditFixResult(data);
      if (data.success) {
        await showSuccess(data.message);
        // Re-run audit to see remaining issues
        setTimeout(() => handleSyncAudit(), 500);
      }
    } catch (error: unknown) { console.error('Sync audit fix error:', error); await showError(error instanceof Error ? error.message : 'تعذر تطبيق الإصلاحات'); }
    finally { setAuditFixing(false); }
  };

  // Sync from MikroTik functions
  const handleSyncPreview = async () => {
    if (!syncRouterId) { await showError(t('pppoe.selectRouterFirst')); return; }
    setSyncLoading(true); setSyncPreview(null); setSyncSelectedUsers(new Set()); setSyncResult(null);
    try {
      const data = await pppoeApi.syncMikrotik(syncRouterId) as SyncPreviewResult;
      if (data.success) {
        setSyncPreview(data);
        // Auto-select all new users
        const newUsers = data.data.secrets.filter((s: SyncPreviewSecretExtended) => s.isNew && !s.disabled);
        setSyncSelectedUsers(new Set(newUsers.map((s: SyncPreviewSecretExtended) => s.username)));
      } else {
        await showError(data.error || t('pppoe.failedFetchMikrotik'));
      }
    } catch (error: unknown) { console.error('Sync preview error:', error); await showError(error instanceof Error ? error.message : t('pppoe.failedConnectMikrotik')); }
    finally { setSyncLoading(false); }
  };

  const handleSyncImport = async () => {
    if (!syncRouterId || !syncProfileId || syncSelectedUsers.size === 0) {
      await showError(t('pppoe.selectRouterProfileUser'));
      return;
    }
    setSyncing(true); setSyncResult(null);
    try {
      const data = await pppoeApi.syncMikrotikProfiles({
        routerId: syncRouterId,
        profileId: syncProfileId,
        selectedUsernames: Array.from(syncSelectedUsers),
        syncToRadius: true,
      }) as SyncImportResult;
      if (data.success) {
        setSyncResult(data);
        invalidateUserData();
        if (data.stats.failed === 0) {
          await showSuccess(t('common.success'));
        }
      } else {
        await showError(data.error || t('pppoe.failedImportUsers'));
      }
    } catch (error: unknown) { console.error('Sync import error:', error); await showError(error instanceof Error ? error.message : t('pppoe.failedImportUsers')); }
    finally { setSyncing(false); }
  };

  const toggleSyncSelectUser = (username: string) => {
    const newSelected = new Set(syncSelectedUsers);
    if (newSelected.has(username)) { newSelected.delete(username); }
    else { newSelected.add(username); }
    setSyncSelectedUsers(newSelected);
  };

  const toggleSyncSelectAll = (selectNew: boolean) => {
    if (!syncPreview?.data?.secrets) return;
    if (selectNew) {
      const newUsers = syncPreview.data.secrets.filter((s: SyncPreviewSecretExtended) => s.isNew && !s.disabled);
      setSyncSelectedUsers(new Set(newUsers.map((s: SyncPreviewSecretExtended) => s.username)));
    } else {
      setSyncSelectedUsers(new Set());
    }
  };

  const handleImport = async () => {
    if (!importFile) { await showError(t('pppoe.selectFile')); return; }
    setImporting(true); setImportResult(null);
    try {
      const formData = new FormData(); formData.append('file', importFile);
      const data = await pppoeApi.bulkUpload(formData) as BulkUploadResponse;
      setImportResult(data.results);
      invalidateUserData();
      if (data.results.failed === 0) {
        setTimeout(() => {
          setIsImportDialogOpen(false);
          setImportFile(null);
          setImportResult(null);
          setImportPreview([]);
        }, 3000);
      }
    } catch (error: unknown) { console.error('Import error:', error); await showError(t('pppoe.importFailed') + ': ' + (error instanceof Error ? error.message : '')); }
    finally { setImporting(false); }
  };

  const handleImportFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) { setImportFile(null); setImportPreview([]); return; }
    setImportFile(file);
    setImportResult(null);
    setImportPreview([]);
    setImportPreviewLoading(true);

    const isXlsx = /\.(xlsx|xls)$/i.test(file.name);
    if (isXlsx) {
      const reader = new FileReader();
      reader.onload = async (event) => {
        try {
          // xlsx (~400 KB) dimuat hanya saat file Excel dipilih
          const XLSX = await import('xlsx');
          const wb = XLSX.read(new Uint8Array(event.target!.result as ArrayBuffer), { type: 'array' });
          const ws = wb.Sheets[wb.SheetNames[0]];
          const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '', raw: false });
          const normalized = rows.map(row => {
            const obj: Record<string, string> = {};
            Object.keys(row).forEach(k => {
              const cleanKey = k.replace(/\*/g, '').toLowerCase().trim().replace(/\s+/g, '');
              const val = String(row[k] || '').trim();
              if (val) obj[cleanKey] = val;
            });
            return obj;
          });
          setImportPreview(normalized);
        } catch (err) {
          console.error('Excel parse error:', err);
        } finally {
          setImportPreviewLoading(false);
        }
      };
      reader.readAsArrayBuffer(file);
    } else {
      const reader = new FileReader();
      reader.onload = (event) => {
        try {
          const text = event.target!.result as string;
          const lines = text.split('\n').filter(l => l.trim());
          if (lines.length < 2) { setImportPreviewLoading(false); return; }
          const parseCsvLine = (line: string): string[] => {
            const matches = line.match(/(".*?"|[^",]+)(?=\s*,|\s*$)/g) || [];
            return matches.map(v => v.replace(/^"|"$/g, '').trim());
          };
          const rawHeaders = parseCsvLine(lines[0]).map(h => h.replace(/\*/g, '').toLowerCase().trim().replace(/\s+/g, ''));
          const data: Record<string, string>[] = [];
          for (let i = 1; i < lines.length; i++) {
            const values = parseCsvLine(lines[i]);
            const obj: Record<string, string> = {};
            rawHeaders.forEach((header, idx) => {
              const val = values[idx] || '';
              if (val) obj[header] = val;
            });
            if (Object.keys(obj).length > 0) data.push(obj);
          }
          setImportPreview(data);
        } catch (err) {
          console.error('CSV parse error:', err);
        } finally {
          setImportPreviewLoading(false);
        }
      };
      reader.readAsText(file, 'UTF-8');
    }
  };

  const handleSort = (column: string) => {
    if (sortBy === column) {
      setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
    } else {
      setSortBy(column);
      setSortOrder('asc');
    }
    setCurrentPage(1); // Reset to first page on sort change
  };

  // Server-side filtering handles: search, profile, router, status, sort
  // Client-side filtering handles: session (online/offline), paymentStatus (needs invoice data)
  // Also handle 'global' router filter (users with no routerId) client-side
  const filteredUsers = usersWithOnline.filter((user) => {
    const matchesRouterGlobal = filterRouter !== 'global' || !user.routerId;
    const matchesSession = filterSession === '' || (filterSession === 'online' ? user.isOnline === true : user.isOnline !== true);
    const matchesPaymentStatus = filterPaymentStatus === '' ||
      (filterPaymentStatus === 'unpaid' && (invoiceCounts[user.id] || 0) > 0) ||
      (filterPaymentStatus === 'paid' && !(invoiceCounts[user.id] > 0)) ||
      (filterPaymentStatus === 'isolated' && user.status === 'isolated');
    return matchesRouterGlobal && matchesSession && matchesPaymentStatus;
  });

  const now = nowWIB();
  const startOfMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const registrationsThisMonth = usersWithOnline.filter((u) => new Date(u.createdAt) >= startOfMonth).length;
  const renewalsThisMonth = usersWithOnline.filter((u) => {
    const updated = new Date(u.updatedAt);
    const created = new Date(u.createdAt);
    return updated >= startOfMonth && updated.getTime() !== created.getTime();
  }).length;
  const isolatedExpired = summary ? summary.isolated : usersWithOnline.filter((u) => u.status === 'isolated' || (u.expiredAt && isExpired(u.expiredAt))).length;
  const blockedUsers = summary ? summary.blocked : usersWithOnline.filter((u) => u.status === 'blocked').length;

  const canView = hasPermission('customers.view');
  const canExtend = hasPermission('customers.edit') && hasPermission('invoices.edit');
  const canCreate = hasPermission(PERMISSIONS.CUSTOMERS_CREATE);

  if (!permLoading && !canView) {
    return (<div className="flex flex-col items-center justify-center min-h-[60vh]">
      <Shield className="w-12 h-12 text-muted-foreground mb-3" /><h2 className="text-lg font-bold text-foreground mb-1">{t('pppoe.accessDenied')}</h2>
      <p className="text-xs text-muted-foreground">{t('pppoe.noPermission')}</p></div>);
  }

  if (loading) {
    return (
      <div className="space-y-6" aria-busy="true">
        <div className="space-y-2"><Skeleton className="h-7 w-52" /><Skeleton className="h-4 w-40" /></div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 sm:gap-4">
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-[124px] rounded-[18px]" />)}
        </div>
        <div className="ao-card p-4 sm:p-5"><SkeletonRows rows={6} /></div>
      </div>
    );
  }

  const activeFilterCount = [filterProfile, filterRouter, filterStatus, filterSession, filterPaymentStatus, filterInstaller].filter(Boolean).length;
  const hasAnyFilter = Boolean(searchQuery) || activeFilterCount > 0;
  const statusTone = (st: string) => (st === 'active' ? 'emerald' : st === 'isolated' ? 'amber' : st === 'stop' ? 'slate' : 'red') as 'emerald' | 'amber' | 'slate' | 'red';
  const statusLabel = (st: string) => (st === 'active' ? t('pppoe.active') : st === 'isolated' ? t('pppoe.isolir') : st === 'blocked' ? t('pppoe.block') : st === 'stop' ? 'Stop' : st);
  const filterSelectClass = 'h-9 w-full rounded-xl border border-border bg-card px-2.5 text-xs text-foreground transition hover:border-primary/40 focus:border-primary focus:outline-none focus:ring-4 focus:ring-primary/15';

  return (
    <div>
      <div className="space-y-5 sm:space-y-6">
        <PageHeader
          icon={<Users />}
          title={t('pppoe.title')}
          description={t('pppoe.subtitle')}
          actions={
            <>
              <ActionButton icon={<Download />} onClick={() => handleDownloadTemplate('xlsx')}>{t('pppoe.templateExcel')}</ActionButton>
              <ActionButton variant="success" icon={<Download />} onClick={handleExportExcel}>Export</ActionButton>
              <ActionButton icon={<Upload />} onClick={() => setIsImportDialogOpen(true)}>{t('common.import')}</ActionButton>
              <ActionButton icon={<GitCompareArrows />} onClick={() => { setIsSyncAuditOpen(true); setAuditData(null); setAuditFixResult(null); setAuditSelectedFixes(new Set()); }}>Sync Audit</ActionButton>
              {canCreate && <ActionButton variant="primary" icon={<Plus />} onClick={() => router.push('/admin/pppoe/users/new')}>{t('pppoe.addUser')}</ActionButton>}
            </>
          }
        />

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5 sm:gap-4">
          <div className="col-span-2 lg:col-span-1">
            <StatCard title={t('pppoe.activeCustomers')} value={summary?.active ?? 0} icon={<UserCheck />} tone="emerald" footer={`${t('pppoe.totalCustomers')}: ${summary?.total ?? totalCount}`} />
          </div>
          <StatCard title={t('pppoe.registrationsThisMonth')} value={registrationsThisMonth} icon={<UserPlus />} tone="blue" />
          <StatCard title={t('pppoe.renewalsThisMonth')} value={renewalsThisMonth} icon={<RefreshCw />} tone="emerald" />
          <StatCard title={t('pppoe.isolatedExpired')} value={isolatedExpired} icon={<Clock />} tone="amber" />
          <StatCard title={t('pppoe.blockedUsers')} value={blockedUsers} icon={<Ban />} tone="red" />
        </div>

        {/* Daftar pengguna: cari, filter, aksi massal, tabel dalam satu kartu */}
        <div className="ao-card min-w-0 overflow-hidden">
          <header className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4 sm:px-5">
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold text-foreground">{t('pppoe.usersList')}</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">{t('table.showing')} {filteredUsers.length} {t('table.of')} {totalCount}</p>
            </div>
            {selectedUsers.size > 0 && (
              <div className="relative">
                <ActionButton variant="primary" size="sm" icon={<Bell />} onClick={() => setShowNotificationMenu(!showNotificationMenu)} aria-expanded={showNotificationMenu}>
                  {t('pppoe.sendNotification')}
                  <span className="ml-0.5 rounded-full bg-white/25 px-1.5 text-[11px] tabular-nums">{selectedUsers.size}</span>
                </ActionButton>
                {showNotificationMenu && (
                  <div className="absolute right-0 top-full z-50 mt-1.5 min-w-[200px] overflow-hidden rounded-xl border border-border bg-popover shadow-[var(--ao-shadow-md)]">
                    <button onClick={() => handleOpenNotificationMenu('outage')} className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-xs hover:bg-muted">
                      <Bell className="h-3.5 w-3.5 text-destructive" /><span>{t('pppoe.outageNotification')}</span>
                    </button>
                    <button onClick={() => handleOpenNotificationMenu('invoice')} className="flex w-full items-center gap-2 border-t border-border px-3 py-2.5 text-left text-xs hover:bg-muted">
                      <DollarSign className="h-3.5 w-3.5 text-warning" /><span>{t('pppoe.sendInvoice')}</span>
                    </button>
                    <button onClick={() => handleOpenNotificationMenu('payment')} className="flex w-full items-center gap-2 border-t border-border px-3 py-2.5 text-left text-xs hover:bg-muted">
                      <CheckCircle2 className="h-3.5 w-3.5 text-success" /><span>{t('pppoe.paymentReceipt')}</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </header>

          <div className="flex items-center gap-2 px-4 pt-3 sm:px-5">
            <SearchField value={searchQuery} onChange={setSearchQuery} placeholder={t('common.search')} />
            <ActionButton
              variant={showFilters ? 'primary' : 'outline'}
              icon={<Filter />}
              onClick={() => setShowFilters(!showFilters)}
              aria-expanded={showFilters}
            >
              <span className="hidden sm:inline">{t('common.filter') || 'Filter'}</span>
              {activeFilterCount > 0 && <span className={`inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[11px] font-bold ${showFilters ? 'bg-white/25 text-white' : 'bg-primary text-primary-foreground'}`}>{activeFilterCount}</span>}
            </ActionButton>
            {hasAnyFilter && (
              <ActionButton variant="ghost" icon={<X />} onClick={() => { setSearchQuery(''); setFilterProfile(''); setFilterRouter(''); setFilterStatus(''); setFilterSession(''); setFilterPaymentStatus(''); setFilterInstaller(''); }} aria-label={t('common.reset')}>
                <span className="hidden sm:inline">{t('common.reset')}</span>
              </ActionButton>
            )}
          </div>

          {showFilters && (
            <div className="mx-4 mt-3 grid grid-cols-2 gap-2.5 rounded-2xl border border-border bg-muted/40 p-3 sm:mx-5 md:grid-cols-3 lg:grid-cols-6">
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">{t('pppoe.profile')}</label>
                <select value={filterProfile} onChange={(e) => setFilterProfile(e.target.value)} className={filterSelectClass}>
                  <option value="">{t('pppoe.allProfiles')}</option>
                  {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">NAS / Router</label>
                <select value={filterRouter} onChange={(e) => setFilterRouter(e.target.value)} className={filterSelectClass}>
                  <option value="">{t('pppoe.allNas')}</option>
                  <option value="global">{t('pppoe.global')}</option>
                  {routers.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">{t('common.status')}</label>
                <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} className={filterSelectClass}>
                  <option value="">{t('common.all')}</option>
                  <option value="active">{t('pppoe.active')}</option>
                  <option value="isolated">{t('pppoe.isolir')}</option>
                  <option value="blocked">{t('pppoe.block')}</option>
                  <option value="stop">Stop</option>
                </select>
              </div>
              <div>
                <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">الجلسات
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-1.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400" title="Live">
                    <span className="h-1 w-1 rounded-full bg-emerald-500 motion-safe:animate-pulse" />Live
                  </span>
                </label>
                <select value={filterSession} onChange={(e) => setFilterSession(e.target.value)} className={filterSelectClass}>
                  <option value="">الكل</option>
                  <option value="online">Online</option>
                  <option value="offline">Offline</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">الدفع</label>
                <select value={filterPaymentStatus} onChange={(e) => setFilterPaymentStatus(e.target.value)} className={filterSelectClass}>
                  <option value="">الكل</option>
                  <option value="paid">مدفوعة</option>
                  <option value="unpaid">غير مدفوع</option>
                  <option value="isolated">معزول</option>
                </select>
              </div>
              <div>
                <label htmlFor="filter-installer" className="mb-1 block text-xs font-medium text-muted-foreground">فنّي التركيب</label>
                <InstallerFilter id="filter-installer" value={filterInstaller} onChange={setFilterInstaller} />
              </div>
            </div>
          )}

          {selectedUsers.size > 0 && (
            <div className="mx-4 mt-3 flex flex-wrap items-center gap-1.5 rounded-2xl border border-primary/25 bg-primary/5 p-2 sm:mx-5">
              <span className="px-1.5 text-xs font-semibold text-primary">{selectedUsers.size} {t('pppoe.selected')}</span>
              <ActionButton size="sm" variant="success" icon={<Shield />} onClick={() => handleBulkStatusChange('active')}>{t('pppoe.active')}</ActionButton>
              <ActionButton size="sm" icon={<ShieldOff />} onClick={() => handleBulkStatusChange('isolated')} className="border-amber-500/40 text-amber-700 hover:bg-amber-500/10 dark:text-amber-400">{t('pppoe.isolir')}</ActionButton>
              <ActionButton size="sm" variant="danger" icon={<Ban />} onClick={() => handleBulkStatusChange('blocked')}>{t('pppoe.block')}</ActionButton>
              <ActionButton size="sm" icon={<Download />} onClick={handleExportSelected}>{t('common.export')}</ActionButton>
              <ActionButton size="sm" variant="primary" icon={<Pencil />} onClick={handleBulkEdit}>Edit</ActionButton>
              <ActionButton size="sm" variant="danger" icon={<Trash2 />} onClick={handleBulkDelete}>{t('common.delete')}</ActionButton>
            </div>
          )}

          <div className="mt-3 border-t border-border" />
          {/* Mobile Card View */}
          <div className="block md:hidden divide-y divide-border">
            {filteredUsers.length === 0 ? (
              <EmptyState compact icon={users.length === 0 ? <Users /> : <Search />} title={users.length === 0 ? t('pppoe.noUsers') : t('pppoe.noMatch')} />
            ) : (
              filteredUsers.map((user) => (
                <div key={user.id} className="p-3 space-y-2 active:bg-muted/50 transition-colors">
                  {/* Header: checkbox + username + status badges */}
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <input type="checkbox" checked={selectedUsers.has(user.id)} onChange={() => toggleSelectUser(user.id)} className="rounded border-gray-300 w-3.5 h-3.5 flex-shrink-0" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1 flex-wrap">
                          <span className="text-xs font-mono font-medium">{user.username}</span>
                          {user.syncedToRadius && (
                            <span className="inline-flex items-center px-1 py-0.5 rounded text-[8px] font-medium bg-accent/20 text-accent">
                              <CheckCircle2 className="h-2 w-2 mr-0.5" />R
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground truncate">
                          {user.name}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 flex-shrink-0">
                      {invoiceCounts[user.id] > 0 && (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-medium bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-400">
                          <DollarSign className="h-2 w-2 mr-0.5" />{invoiceCounts[user.id]}
                        </span>
                      )}
                      <StatusPill tone={statusTone(user.status)}>{statusLabel(user.status)}</StatusPill>
                      {user.isOnline
                        ? <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[11px] font-medium bg-success/20 text-success"><span className="w-1.5 h-1.5 rounded-full bg-success animate-pulse flex-shrink-0" />Online</span>
                        : <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-medium bg-muted text-muted-foreground">Offline</span>
                      }
                    </div>
                  </div>
                  {/* Info grid */}
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] pl-6">
                    <div className="flex justify-between gap-1">
                      <span className="text-muted-foreground">ID:</span>
                      <span className="font-mono font-medium truncate">{user.customerId || '-'}</span>
                    </div>
                    <div className="flex justify-between gap-1">
                      <span className="text-muted-foreground">الهاتف</span>
                      <span className="truncate">{user.phone}</span>
                    </div>
                    <div className="flex justify-between gap-1">
                      <span className="text-muted-foreground">{t('pppoe.profile')}:</span>
                      <span className="font-medium truncate">{user.profile?.name || '-'}</span>
                    </div>
                    <div className="flex justify-between gap-1">
                      <span className="text-muted-foreground">{t('common.area')}:</span>
                      <span className="truncate">{user.area?.name || '-'}</span>
                    </div>
                    <div className="flex justify-between gap-1">
                      <span className="text-muted-foreground">فنّي التركيب:</span>
                      <span className={`truncate ${user.installer ? '' : 'text-muted-foreground'}`}>{user.installer?.name || INSTALLER_UNSET_LABEL}</span>
                    </div>
                    <div className="flex justify-between gap-1">
                      <span className="text-muted-foreground">{t('pppoe.expired')}:</span>
                      <span className={user.expiredAt && isExpired(user.expiredAt) ? 'text-destructive font-medium' : ''}>
                        {user.expiredAt ? formatWIB(user.expiredAt, 'dd/MM/yyyy') : '-'}
                      </span>
                    </div>
                    <div className="flex justify-between gap-1">
                      <span className="text-muted-foreground">Router:</span>
                      <span className="truncate">{user.router?.name || '-'}</span>
                    </div>
                    <div className="flex justify-between gap-1 col-span-2">
                      <span className="text-muted-foreground">النوع:</span>
                      <span>
                        {user.subscriptionType === 'PREPAID'
                          ? <span className="text-amber-500">Prepaid</span>
                          : <span className="text-blue-500">دفع آجل{user.billingDay ? ` (يوم ${user.billingDay})` : ''}</span>
                        }
                      </span>
                    </div>
                    {user.ipAddress && (
                      <div className="flex justify-between gap-1 col-span-2">
                        <span className="text-muted-foreground">IP:</span>
                        <span className="font-mono">{user.ipAddress}</span>
                      </div>
                    )}
                  </div>
                  {/* Actions */}
                  <div className="flex items-center gap-1 pt-1 border-t border-border/50 flex-wrap">
                    <button onClick={() => handleEdit(user)} className="compact-action p-1.5 text-muted-foreground hover:text-foreground hover:bg-muted rounded cursor-pointer flex items-center justify-center focus:outline-none" aria-label="عرض التفاصيل" title="عرض التفاصيل"><Eye className="h-3.5 w-3.5 pointer-events-none" /></button>
                    <button onClick={() => handleEdit(user)} className="compact-action p-1.5 text-brand-500 hover:bg-brand-500/10 rounded cursor-pointer flex items-center justify-center focus:outline-none" aria-label="Edit" title="Edit"><Pencil className="h-3.5 w-3.5 pointer-events-none" /></button>
                    <button onClick={() => handleSyncToRadius(user)} className="compact-action p-1.5 text-muted-foreground hover:text-foreground hover:bg-muted rounded cursor-pointer flex items-center justify-center focus:outline-none" aria-label="Sync RADIUS" title="Sync RADIUS"><RefreshCw className="h-3.5 w-3.5 pointer-events-none" /></button>
                    <button
                      onClick={() => handleStatusChange(user.id, user.status === 'isolated' ? 'active' : 'isolated')}
                      className={`compact-action p-1.5 rounded cursor-pointer flex items-center justify-center focus:outline-none ${user.status === 'isolated' ? 'text-success hover:bg-success/10' : 'text-orange-500 hover:bg-orange-500/10'}`}
                      aria-label={user.status === 'isolated' ? 'إلغاء العزل' : 'عزل'}
                      title={user.status === 'isolated' ? 'إلغاء العزل' : 'عزل'}
                    >
                      <Shield className="h-3.5 w-3.5 pointer-events-none" />
                    </button>
                    <button onClick={() => setPrintDialogUser(user)} className="compact-action p-1.5 text-primary hover:bg-primary/10 rounded cursor-pointer flex items-center justify-center focus:outline-none" aria-label="طباعة الفاتورة" title="طباعة الفاتورة"><Printer className="h-3.5 w-3.5 pointer-events-none" /></button>
                    {invoiceCounts[user.id] > 0 ? (
                      <button onClick={() => handleMarkAllPaid(user.id, user.name)} disabled={markingPaid === user.id} className="compact-action px-2 py-1 text-[11px] font-medium ao-gradient-primary text-white rounded hover:brightness-110 disabled:opacity-50 ml-auto cursor-pointer focus:outline-none">
                        {markingPaid === user.id ? <Loader2 className="h-3 w-3 animate-spin" /> : t('pppoe.markPaid')}
                      </button>
                    ) : (
                      <button onClick={() => handleManualExtend(user)} disabled={!canExtend || extending === user.id} className="compact-action p-1.5 text-warning hover:bg-warning/10 rounded disabled:opacity-50 ml-auto cursor-pointer focus:outline-none" aria-label={t('pppoe.extendManual')} title={t('pppoe.extendManual')}>
                        {extending === user.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Zap className="h-3.5 w-3.5 pointer-events-none" />}
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Desktop Table */}
          <div className="overflow-x-auto hidden md:block">
            <table className="ao-table w-full">
              <thead>
                <tr>
                  <th className="px-2 py-2 text-center w-8"><input type="checkbox" checked={selectedUsers.size === filteredUsers.length && filteredUsers.length > 0} onChange={toggleSelectAll} className="rounded border-gray-300 w-3 h-3" /></th>
                  <th className="px-3 py-2 text-left text-[11px] font-semibold text-muted-foreground">رقم الخدمة</th>
                  <th className="px-3 py-2 text-left text-[11px] font-semibold text-muted-foreground cursor-pointer hover:bg-muted" onClick={() => handleSort('name')}>
                    <div className="flex items-center gap-1">بيانات المشترك <ArrowUpDown className="w-3 h-3" /></div>
                  </th>
                  <th className="px-3 py-2 text-left text-[11px] font-semibold text-muted-foreground cursor-pointer hover:bg-muted" onClick={() => handleSort('username')}>
                    <div className="flex items-center gap-1">PPPoE <ArrowUpDown className="w-3 h-3" /></div>
                  </th>
                  <th className="px-3 py-2 text-left text-[11px] font-semibold text-muted-foreground hidden lg:table-cell cursor-pointer hover:bg-muted" onClick={() => handleSort('profile')}>
                    <div className="flex items-center gap-1">الباقة <ArrowUpDown className="w-3 h-3" /></div>
                  </th>
                  <th className="px-3 py-2 text-left text-[11px] font-semibold text-muted-foreground hidden lg:table-cell">Router/NAS</th>
                  <th className="px-3 py-2 text-left text-[11px] font-semibold text-muted-foreground hidden xl:table-cell">الموقع</th>
                  <th className="px-3 py-2 text-left text-[11px] font-semibold text-muted-foreground hidden sm:table-cell cursor-pointer hover:bg-muted" onClick={() => handleSort('createdAt')}>
                    <div className="flex items-center gap-1">التاريخ <ArrowUpDown className="w-3 h-3" /></div>
                  </th>
                  <th className="px-3 py-2 text-left text-[11px] font-semibold text-muted-foreground cursor-pointer hover:bg-muted" onClick={() => handleSort('status')}>
                    <div className="flex items-center gap-1">Status <ArrowUpDown className="w-3 h-3" /></div>
                  </th>
                  <th className="px-3 py-2 text-left text-[11px] font-semibold text-muted-foreground">Online</th>
                  <th className="px-3 py-2 text-left text-[11px] font-semibold text-muted-foreground hidden md:table-cell">RADIUS</th>
                  <th className="px-2 py-2 text-center w-10 text-[11px] font-semibold text-muted-foreground sticky right-0 bg-muted/50 z-20">الإجراء</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredUsers.length === 0 ? (
                  <tr><td colSpan={12}><EmptyState compact icon={users.length === 0 ? <Users /> : <Search />} title={users.length === 0 ? t('pppoe.noUsers') : t('pppoe.noMatch')} /></td></tr>
                ) : (
                  filteredUsers.map((user) => (
                    <tr key={user.id} className="hover:bg-muted/50">
                      <td className="px-2 py-2 text-center"><input type="checkbox" checked={selectedUsers.has(user.id)} onChange={() => toggleSelectUser(user.id)} className="rounded border-gray-300 w-3 h-3" /></td>
                      {/* ID */}
                      <td className="px-3 py-2 text-[11px] font-mono font-medium text-muted-foreground">{user.customerId || '-'}</td>
                      {/* Data Pelanggan */}
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-2">
                          <Users className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" />
                          <div>
                            <>
                              <p className="text-xs font-semibold">{user.name}</p>
                              <p className="text-[11px] text-muted-foreground">{user.phone}</p>
                              {user.email && <p className="text-[11px] text-brand-500 truncate max-w-[140px]">{user.email}</p>}
                            </>
                            {user.area && (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-medium bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400 mt-0.5">
                                <MapPin className="h-2 w-2 mr-0.5" />{user.area.name}
                              </span>
                            )}
                          </div>
                        </div>
                      </td>
                      {/* PPPoE */}
                      <td className="px-3 py-2">
                        <p className="text-xs font-mono font-medium flex items-center gap-1"><span className="text-muted-foreground text-[11px]">User:</span> {user.username}</p>
                        <p className="text-[11px] text-muted-foreground flex items-center gap-1"><span className="text-[11px]">Pass:</span> ••••••</p>
                        {user.ipAddress && <p className="text-[11px] text-muted-foreground flex items-center gap-1"><span className="text-[11px]">IP:</span> {user.ipAddress}</p>}
                        {user.macAddress && <p className="text-[11px] text-muted-foreground flex items-center gap-1"><span className="text-[11px]">MAC:</span> {user.macAddress}</p>}
                        {user.subscriptionType && (
                          <span className={`inline-flex items-center px-1 py-0.5 rounded text-[11px] font-medium mt-0.5 ${user.subscriptionType === 'POSTPAID' ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400' : 'bg-gray-100 text-gray-700 dark:bg-gray-900/30 dark:text-gray-400'}`}>{user.subscriptionType}</span>
                        )}
                      </td>
                      {/* Paket */}
                      <td className="px-3 py-2 hidden lg:table-cell">
                        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-primary/10 text-primary">{user.profile?.name || '-'}</span>
                        <p className="text-[11px] text-muted-foreground font-mono mt-0.5">{user.profile?.groupName || ''}</p>
                        <p className="text-[11px] mt-0.5" title="فنّي التركيب">
                          <span className="text-muted-foreground">فنّي التركيب:</span>{' '}
                          <span className={user.installer ? 'text-foreground' : 'text-muted-foreground'}>{user.installer?.name || INSTALLER_UNSET_LABEL}</span>
                        </p>
                      </td>
                      {/* Network */}
                      <td className="px-3 py-2 hidden lg:table-cell">
                        <p className="text-[11px]"><span className="text-muted-foreground">NAS:</span> {user.router?.name || '-'}</p>
                        <p className="text-[11px]"><span className="text-muted-foreground">IP NAS:</span> {user.router?.ipAddress || user.router?.nasname || '-'}</p>
                      </td>
                      {/* Teknis */}
                      <td className="px-3 py-2 hidden xl:table-cell">
                        {user.address && <p className="text-[11px] text-muted-foreground truncate max-w-[140px] flex items-center gap-0.5"><MapPin className="h-2.5 w-2.5 flex-shrink-0" />{user.address}</p>}
                        {user.latitude && user.longitude && (
                          <a
                            href={`https://www.google.com/maps?q=${Number(user.latitude)},${Number(user.longitude)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-0.5 text-[11px] text-brand-500 hover:text-brand-500/80 hover:underline cursor-pointer"
                            title="فتح في خرائط جوجل"
                          >
                            <MapPin className="h-2.5 w-2.5 flex-shrink-0" />
                            {Number(user.latitude).toFixed(4)}, {Number(user.longitude).toFixed(4)}
                          </a>
                        )}
                        {user.followRoad && <span className="inline-flex items-center px-1 py-0.5 rounded text-[11px] font-medium bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400">Follow Road</span>}
                      </td>
                      {/* Tanggal */}
                      <td className="px-3 py-2 text-[11px] hidden sm:table-cell">
                        <p><span className="text-muted-foreground">التسجيل:</span> {formatWIB(user.createdAt, 'dd MMM yyyy')}</p>
                        <p className={user.expiredAt && isExpired(user.expiredAt) ? 'text-destructive font-medium' : ''}><span className="text-muted-foreground">Expired:</span> {user.expiredAt ? formatWIB(user.expiredAt, 'dd MMM yyyy') : '-'}</p>
                      </td>
                      {/* Status */}
                      <td className="px-3 py-2">
                        <StatusPill tone={statusTone(user.status)}>{statusLabel(user.status)}</StatusPill>
                      </td>
                      {/* Sesi */}
                      <td className="px-3 py-2">
                        {user.isOnline
                          ? <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium bg-emerald-100 text-emerald-600 dark:bg-emerald-900/30 dark:text-emerald-400"><span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse flex-shrink-0" />Online</span>
                          : <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-medium bg-muted text-muted-foreground">Offline</span>
                        }
                      </td>
                      {/* RADIUS */}
                      <td className="px-3 py-2 hidden md:table-cell">
                        {user.syncedToRadius ? (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-medium bg-accent/20 text-accent dark:bg-purple-900/30"><CheckCircle2 className="h-2 w-2 mr-0.5" />Synced</span>
                        ) : (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-medium bg-muted text-muted-foreground">Not synced</span>
                        )}
                      </td>
                      {/* Aksi - Sticky right + Dropdown */}
                      <td className="px-2 py-2 text-center sticky right-0 bg-background z-20 border-l border-border/30">
                        <button
                          onClick={(e) => {
                            const rect = e.currentTarget.getBoundingClientRect();
                            if (actionMenuOpen === user.id) {
                              setActionMenuOpen(null);
                            } else {
                              setActionMenuOpen(user.id);
                              setActionMenuPos({ top: rect.bottom + 4, right: window.innerWidth - rect.right });
                            }
                          }}
                          className="compact-action p-1.5 text-muted-foreground hover:bg-muted rounded cursor-pointer focus:outline-none inline-flex items-center justify-center"
                          aria-label="قائمة الإجراءات"
                          title="قائمة الإجراءات"
                        >
                          <MoreVertical className="h-4 w-4 pointer-events-none" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Server-side Pagination Controls */}
          <div className="border-t border-border px-4 py-3 sm:px-5">
            <Pagination
              page={currentPage}
              totalPages={totalPages}
              total={totalCount}
              limit={pageSize}
              onPageChange={setCurrentPage}
              disabled={usersQuery.isFetching}
              pageSizeOptions={[25, 50, 100, 200]}
              onLimitChange={(v) => { setPageSize(v); setCurrentPage(1); }}
              alwaysVisible
            />
          </div>
        </div>

        {/* Action Dropdown Menu - di luar tabel, fixed positioning agar tidak terpotong */}
        {actionMenuOpen && actionMenuPos && (() => {
          const user = filteredUsers.find(u => u.id === actionMenuOpen);
          if (!user) return null;
          return (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setActionMenuOpen(null)} />
              <div
                className="fixed min-w-[180px] max-h-[calc(100vh-20px)] overflow-y-auto bg-background border border-border rounded-lg shadow-lg py-1 text-left z-50"
                style={{ top: Math.min(actionMenuPos.top, window.innerHeight - 260), right: actionMenuPos.right }}
              >
                <button onClick={() => { handleEdit(user); setActionMenuOpen(null); }} className="w-full px-3 py-2 text-xs text-left hover:bg-muted flex items-center gap-2 cursor-pointer">
                  <Eye className="h-3.5 w-3.5 text-green-500" /> عرض التفاصيل
                </button>
                <button onClick={() => { handleEdit(user); setActionMenuOpen(null); }} className="w-full px-3 py-2 text-xs text-left hover:bg-muted flex items-center gap-2 cursor-pointer">
                  <Pencil className="h-3.5 w-3.5 text-brand-500" /> Edit
                </button>
                <button onClick={() => { handleSyncToRadius(user); setActionMenuOpen(null); }} className="w-full px-3 py-2 text-xs text-left hover:bg-muted flex items-center gap-2 cursor-pointer">
                  <RefreshCw className="h-3.5 w-3.5 text-blue-500" /> Sync RADIUS
                </button>
                <button onClick={() => { handleStatusChange(user.id, user.status === 'isolated' ? 'active' : 'isolated'); setActionMenuOpen(null); }} className="w-full px-3 py-2 text-xs text-left hover:bg-muted flex items-center gap-2 cursor-pointer">
                  <Shield className={`h-3.5 w-3.5 ${user.status === 'isolated' ? 'text-success' : 'text-orange-500'}`} />
                  {user.status === 'isolated' ? 'إلغاء العزل' : 'عزل'}
                </button>
                <button onClick={() => { handleStopSubscription(user); setActionMenuOpen(null); }} className="w-full px-3 py-2 text-xs text-left hover:bg-destructive/10 text-destructive flex items-center gap-2 cursor-pointer">
                  <Ban className="h-3.5 w-3.5" /> Stop & حذف
                </button>
                <button onClick={() => { setPrintDialogUser(user); setActionMenuOpen(null); }} className="w-full px-3 py-2 text-xs text-left hover:bg-muted flex items-center gap-2 cursor-pointer">
                  <Printer className="h-3.5 w-3.5 text-primary" /> طباعة الفاتورة
                </button>
                <button onClick={() => { handleManualExtend(user); setActionMenuOpen(null); }} disabled={!canExtend || extending === user.id} className="w-full px-3 py-2 text-xs text-left hover:bg-muted flex items-center gap-2 cursor-pointer disabled:opacity-50">
                  {extending === user.id ? <Loader2 className="h-3.5 w-3.5 animate-spin text-warning" /> : <Zap className="h-3.5 w-3.5 text-warning" />}
                  {t('pppoe.extendManual')}
                </button>
                <button onClick={() => { handleEdit(user); setActionMenuOpen(null); }} className="w-full px-3 py-2 text-xs text-left hover:bg-muted flex items-center gap-2 cursor-pointer">
                  <Hand className="h-3.5 w-3.5 text-amber-500" /> وعد بالسداد
                </button>
              </div>
            </>
          );
        })()}

        {/* Add New User Dialog */}
        <AddPppoeUserModal
          isOpen={isDialogOpen && !editingUser}
          onClose={() => { setIsDialogOpen(false); setEditingUser(null); }}
          onSuccess={() => invalidateUserData()}
          profiles={profiles}
          routers={routers}
          areas={areas}
        />

        {/* Map Picker (edit flow only - add flow has its own MapPicker inside AddPppoeUserModal) */}
        <MapPicker isOpen={showMapPicker} onClose={() => setShowMapPicker(false)} onSelect={(lat, lng) => { const latStr = lat.toFixed(6); const lonStr = lng.toFixed(6); setMapPickerLat(latStr); setMapPickerLon(lonStr); setModalLatLng({ lat: latStr, lng: lonStr }); }} initialLat={mapPickerLat ? parseFloat(mapPickerLat) : undefined} initialLng={mapPickerLon ? parseFloat(mapPickerLon) : undefined} />

        {/* Import Dialog */}
        <SimpleModal isOpen={isImportDialogOpen} onClose={() => { setIsImportDialogOpen(false); setImportFile(null); setImportResult(null); setImportPreview([]); }} size="xl">
          <ModalHeader>
            <ModalTitle className="flex items-center gap-2"><Upload className="h-4 w-4 text-primary" />{t('pppoe.importCsv')}</ModalTitle>
            <ModalDescription>{t('pppoe.uploadCsvOrExcel')}</ModalDescription>
          </ModalHeader>
          <ModalBody className="space-y-4 max-h-[65vh] overflow-y-auto">
            {/* Info banner */}
            <div className="p-3 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-500/30 rounded-lg text-xs text-blue-700 dark:text-blue-300">
              سيتم جلب الباقة والراوتر تلقائيًا من عمودي <strong>Profile</strong> و<strong>Router</strong> في الملف. إذا لم تكن الباقة موجودة، سيتم استيراد المشترك ويمكن تعيين الباقة له يدويًا لاحقًا. استخدم الملف المصدّر لضمان صحة التنسيق.
            </div>

            {/* Collapsible Column Guide */}
            <div className="border border-border dark:border-border rounded-lg overflow-hidden">
              <button
                onClick={() => setShowImportGuide(!showImportGuide)}
                className="w-full flex items-center justify-between px-3 py-2.5 bg-muted/50 dark:bg-card/50 hover:bg-muted transition-colors text-xs font-medium text-foreground"
              >
                <span className="flex items-center gap-2"><BookOpen className="h-3.5 w-3.5 text-primary" />دليل أعمدة القالب والمرجع</span>
                {showImportGuide ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
              </button>
              {showImportGuide && (
                <div className="p-3 space-y-3 bg-card/50 dark:bg-card/30">
                  {/* Required columns */}
                  <div>
                    <h5 className="text-[11px] font-bold text-red-500 dark:text-red-400 mb-1.5 flex items-center gap-1"><span className="inline-block w-1.5 h-1.5 bg-red-500 rounded-full" />إلزامي</h5>
                    <div className="space-y-1">
                      {[
                        { col: 'Username', desc: 'اسم مستخدم فريد لتسجيل دخول PPPoE بدون مسافات', ex: '' },
                        { col: 'Password', desc: 'كلمة مرور PPPoE (تركها فارغة يولّدها النظام تلقائيًا)', ex: '' },
                        { col: 'الاسم الكامل', desc: 'الاسم الكامل للمشترك', ex: 'أحمد سالم' },
                        { col: 'رقم الهاتف', desc: 'رقم هاتف المشترك', ex: '+967 7XX XXX XXX' },
                      ].map(item => (
                        <div key={item.col} className="flex items-start gap-2 text-[11px] py-1 border-b border-border/50 last:border-0">
                          <code className="bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 px-1.5 py-0.5 rounded font-mono whitespace-nowrap truncate overflow-hidden flex-shrink-0 min-w-[110px]">{item.col}</code>
                          <div className="flex-1 min-w-0">
                            <span className="text-foreground">{item.desc}</span>
                            <span className="text-muted-foreground ml-1.5">- مثال: <code className="bg-muted px-1 rounded text-[11px]">{item.ex}</code></span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Recommended columns */}
                  <div>
                    <h5 className="text-[11px] font-bold text-amber-500 dark:text-amber-400 mb-1.5 flex items-center gap-1"><span className="inline-block w-1.5 h-1.5 bg-amber-500 rounded-full" />Disarankan</h5>
                    <div className="space-y-1">
                      {[
                        { col: 'Profile', desc: 'اسم باقة PPPoE مطابقًا للنظام (إذا لم توجد يُستورد المشترك بدون باقة)', ex: 'باقة 10 ميجابت' },
                        { col: 'نوع الاشتراك', desc: 'POSTPAID (فوترة شهرية) أو PREPAID (دفع مسبق). الافتراضي POSTPAID', ex: 'POSTPAID' },
                        { col: 'Router', desc: 'اسم الراوتر المسجل في النظام (فارغ = عام لجميع الراوترات)', ex: 'الراوتر الرئيسي' },
                        { col: 'الفاتورة الأولى', desc: 'none = بدون فاتورة، prorate = احتساب نسبي، full = مبلغ كامل (للدفع المسبق فقط)', ex: 'prorate' },
                      ].map(item => (
                        <div key={item.col} className="flex items-start gap-2 text-[11px] py-1 border-b border-border/50 last:border-0">
                          <code className="bg-amber-50 dark:bg-amber-900/20 text-amber-600 dark:text-amber-400 px-1.5 py-0.5 rounded font-mono whitespace-nowrap truncate overflow-hidden flex-shrink-0 min-w-[110px]">{item.col}</code>
                          <div className="flex-1 min-w-0">
                            <span className="text-foreground">{item.desc}</span>
                            <span className="text-muted-foreground ml-1.5">- مثال: <code className="bg-muted px-1 rounded text-[11px]">{item.ex}</code></span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Optional columns */}
                  <div>
                    <h5 className="text-[11px] font-bold text-blue-500 dark:text-blue-400 mb-1.5 flex items-center gap-1"><span className="inline-block w-1.5 h-1.5 bg-blue-500 rounded-full" />اختياري</h5>
                    <div className="space-y-1">
                      {[
                        { col: 'رقم المشترك', desc: 'اتركه فارغًا للتوليد التلقائي، أو أدخل رقمًا مخصصًا', ex: '(فارغ)' },
                        { col: 'البريد الإلكتروني', desc: 'بريد المشترك لإشعارات الفواتير', ex: 'user@example.com' },
                        { col: 'العنوان', desc: 'العنوان الكامل للمشترك', ex: 'تريم - حضرموت' },
                        { col: 'المنطقة', desc: 'اسم المنطقة المسجلة في النظام (يُطابق بالاسم تلقائيًا)', ex: 'Cluster A' },
                        { col: 'IP Address', desc: 'عنوان IP ثابت للمشترك (Framed-IP-Address). اتركه فارغاً لـ DHCP', ex: '10.10.10.2' },
                        { col: 'MAC Address', desc: 'عنوان MAC لجهاز المشترك بصيغة AA:BB:CC:DD:EE:FF', ex: 'AA:BB:CC:DD:EE:FF' },
                        { col: 'تاريخ الانتهاء', desc: 'بصيغة YYYY-MM-DD (خاص باشتراكات PREPAID)', ex: '2026-12-31' },
                        { col: 'يوم الفوترة', desc: 'يوم إصدار الفاتورة الشهرية (1-31) لاشتراكات POSTPAID', ex: '1' },
                        { col: 'Latitude', desc: 'إحداثي خط العرض GPS', ex: '15.979722' },
                        { col: 'Longitude', desc: 'إحداثي خط الطول GPS', ex: '49.020000' },
                        { col: 'العزل التلقائي', desc: 'true = عزل تلقائي عند الانتهاء، false = بدون عزل (الافتراضي true)', ex: 'true' },
                        { col: 'ملاحظات', desc: 'ملاحظات داخلية للمشترك', ex: 'مشترك VIP' },
                        { col: 'تاريخ التسجيل', desc: 'بصيغة YYYY-MM-DD (تركه فارغًا يعتمد تاريخ اليوم)', ex: '2026-01-15' },
                      ].map(item => (
                        <div key={item.col} className="flex items-start gap-2 text-[11px] py-1 border-b border-border/50 last:border-0">
                          <code className="bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400 px-1.5 py-0.5 rounded font-mono whitespace-nowrap truncate overflow-hidden flex-shrink-0 min-w-[110px]">{item.col}</code>
                          <div className="flex-1 min-w-0">
                            <span className="text-foreground">{item.desc}</span>
                            <span className="text-muted-foreground ml-1.5">- مثال: <code className="bg-muted px-1 rounded text-[11px]">{item.ex}</code></span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Legend */}
                  <div className="flex items-center gap-3 px-2 py-1.5 bg-muted/30 dark:bg-card/40 rounded text-[11px] border border-border/50">
                    <span className="text-red-500 font-semibold">● إلزامي</span>
                    <span className="text-amber-500 font-semibold">● Disarankan</span>
                    <span className="text-muted-foreground">● اختياري</span>
                  </div>

                  {/* Tips */}
                  <div className="p-2.5 bg-amber-50 dark:bg-amber-900/15 border border-amber-200 dark:border-amber-500/25 rounded text-[11px] text-amber-700 dark:text-amber-300">
                    <p className="font-medium flex items-center gap-1 mb-1"><Info className="h-3 w-3" />إرشادات الاستيراد</p>
                    <ul className="space-y-0.5 ml-4 list-disc">
                      <li>قم بتنزيل قالب Excel/CSV أولًا لضمان التنسيق الصحيح</li>
                      <li>يجب أن يتطابق عمودا <strong>Profile</strong> و<strong>Router</strong> تمامًا مع الأسماء المسجلة في النظام</li>
                      <li>لنظام <strong>PREPAID</strong> أدخل تاريخ الانتهاء، ولنظام <strong>POSTPAID</strong> أدخل يوم الفاتورة</li>
                      <li>إذا كان اسم المستخدم موجودًا مسبقًا فسيتم تحديث بياناته تلقائيًا</li>
                      <li>كلمة المرور الفارغة تُولّد تلقائيًا، واسم المستخدم وكلمة المرور مطلوبان لـ PPPoE</li>
                      <li>إذا لم توجد الباقة، يُستورد المشترك ويمكن تعيين الباقة له يدويًا بعد الاستيراد</li>
                      <li>الحد الأقصى 1000 صف في كل عملية استيراد</li>
                    </ul>
                  </div>
                </div>
              )}
            </div>

            {/* File input */}
            <div>
              <ModalLabel required>{t('pppoe.selectFile')}</ModalLabel>
              <input type="file" accept=".csv,.xlsx,.xls" onChange={handleImportFileChange} className="w-full px-3 py-2 text-xs bg-background dark:bg-card border border-border dark:border-border rounded-lg text-foreground file:mr-4 file:py-1 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-medium file:bg-primary/20 dark:file:bg-primary/10 file:text-foreground hover:file:bg-primary/30 dark:hover:file:bg-primary/10 focus:border-primary dark:focus:border-brand-500 focus:ring-1 focus:ring-primary/30 dark:focus:ring-brand-500/30 transition" />
              <p className="text-[11px] text-muted-foreground mt-1">{t('pppoe.csvExcelFormat')}</p>
            </div>

            {/* File selected + Preview */}
            {importFile && (
              <div className="p-3 border border-border dark:border-border rounded-lg bg-muted/30 dark:bg-card/50 text-xs space-y-3">
                {/* File info */}
                <div className="flex items-center gap-2">
                  <FileText className="h-4 w-4 text-primary flex-shrink-0" />
                  <span className="font-medium text-foreground truncate">{importFile.name}</span>
                  <span className="text-muted-foreground flex-shrink-0">({(importFile.size / 1024).toFixed(1)} KB)</span>
                </div>

                {/* Loading state */}
                {importPreviewLoading && (
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <RefreshCcw className="h-3 w-3 animate-spin" />
                    <span>جاري تحميل المعاينة...</span>
                  </div>
                )}

                {/* Preview summary + table */}
                {!importPreviewLoading && importPreview.length > 0 && (() => {
                  const validRows = importPreview.filter(r => r.username && r.name && r.phone);
                  const skipRows = importPreview.filter(r => !r.username || !r.name || !r.phone);
                  const noProfileRows = importPreview.filter(r => r.username && r.name && r.phone && !r.profile);
                  return (
                    <div className="space-y-2">
                      {/* Summary badges */}
                      <div className="flex gap-2 flex-wrap items-center">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400 rounded text-[11px] font-semibold">
                          <CheckCircle2 className="h-3 w-3" />{validRows.length} جاهز للاستيراد
                        </span>
                        {noProfileRows.length > 0 && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400 rounded text-[11px] font-semibold">
                            <AlertTriangle className="h-3 w-3" />{noProfileRows.length} بدون باقة
                          </span>
                        )}
                        {skipRows.length > 0 && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-400 rounded text-[11px] font-semibold">
                            <XCircle className="h-3 w-3" />{skipRows.length} سيتم تخطيها (بيانات ناقصة)
                          </span>
                        )}
                      </div>

                      {/* Preview table */}
                      <div className="overflow-x-auto rounded border border-border/50">
                        <table className="ao-table w-full border-collapse text-[11px]">
                          <thead>
                            <tr className="bg-muted/50 dark:bg-card/60 text-left">
                              <th className="px-2 py-1 font-medium text-muted-foreground">#</th>
                              <th className="px-2 py-1 font-medium text-muted-foreground">Username</th>
                              <th className="px-2 py-1 font-medium text-muted-foreground">الاسم</th>
                              <th className="px-2 py-1 font-medium text-muted-foreground">الهاتف</th>
                              <th className="px-2 py-1 font-medium text-muted-foreground">Profile</th>
                              <th className="px-2 py-1 font-medium text-muted-foreground">Status</th>
                            </tr>
                          </thead>
                          <tbody>
                            {importPreview.slice(0, 8).map((row, i) => {
                              const isValid = row.username && row.name && row.phone;
                              const hasProfile = !!row.profile;
                              return (
                                <tr key={i} className={`border-t border-border/40 ${!isValid ? 'opacity-50' : ''}`}>
                                  <td className="px-2 py-1 text-muted-foreground">{i + 1}</td>
                                  <td className="px-2 py-1 font-medium text-foreground">{row.username || <span className="text-red-500 italic">فارغ</span>}</td>
                                  <td className="px-2 py-1 text-foreground">{row.name || <span className="text-muted-foreground">-</span>}</td>
                                  <td className="px-2 py-1 text-foreground">{row.phone || <span className="text-muted-foreground">-</span>}</td>
                                  <td className="px-2 py-1 text-foreground">{row.profile || <span className="text-amber-500 italic">بدون باقة</span>}</td>
                                  <td className="px-2 py-1">
                                    {!isValid ? (
                                      <span className="text-red-500 font-semibold">✗ تم التخطي</span>
                                    ) : !hasProfile ? (
                                      <span className="text-amber-500 font-semibold">بدون باقة</span>
                                    ) : (
                                      <span className="text-green-600 dark:text-green-400">✓ OK</span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                      {importPreview.length > 8 && (
                        <p className="text-[11px] text-muted-foreground italic text-center">... و {importPreview.length - 8} صفوف أخرى</p>
                      )}
                    </div>
                  );
                })()}

                {/* Empty preview (parsed but no valid rows) */}
                {!importPreviewLoading && importPreview.length === 0 && (
                  <p className="text-[11px] text-muted-foreground">تم اختيار الملف. اضغط على زر الاستيراد لبدء الرفع.</p>
                )}
              </div>
            )}
            {importResult && (
              <div className="p-3 border border-border dark:border-border rounded-lg bg-muted/30 dark:bg-card/50 text-xs max-h-60 overflow-y-auto">
                <div className="flex items-center gap-1 text-green-600 dark:text-green-500 mb-2"><CheckCircle2 className="h-3 w-3" />{importResult.success} {t('common.create')}{importResult.updated > 0 && <span className="ml-2 text-blue-500 dark:text-brand-500">· {importResult.updated} تم التحديث</span>}</div>
                {importResult.failed > 0 && (
                  <div className="text-red-500 dark:text-red-500">
                    <div className="font-medium mb-1">{importResult.failed} {t('notifications.failed')}</div>
                    {importResult.errors && importResult.errors.length > 0 && (
                      <div className="space-y-1 mt-2 text-[11px]">
                        {importResult.errors.map((error: { line: number; username?: string; error: string }, idx: number) => (
                          <div key={idx} className="p-1.5 bg-red-50 dark:bg-red-500/10 rounded border border-red-300 dark:border-red-500/30">
                            <div className="font-medium text-foreground">الصف {error.line}: {error.username || 'N/A'}</div>
                            <div className="text-red-500 dark:text-red-500">{error.error}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </ModalBody>
          <ModalFooter>
            <ModalButton variant="secondary" onClick={() => { setIsImportDialogOpen(false); setImportFile(null); setImportResult(null); setImportPreview([]); }}>{t('common.cancel')}</ModalButton>
            <ModalButton variant="primary" onClick={handleImport} disabled={!importFile || importing}>{importing ? t('notifications.processing') : t('common.import')}</ModalButton>
          </ModalFooter>
        </SimpleModal>

        {/* Edit User Modal */}
        <UserDetailModal isOpen={isDialogOpen && !!editingUser} onClose={() => { setIsDialogOpen(false); setEditingUser(null); setModalLatLng(undefined); }} user={editingUser} onSave={handleSaveUser} profiles={profiles} routers={routers} areas={areas} currentLatLng={modalLatLng} onLatLngChange={(lat, lng) => { setMapPickerLat(lat); setMapPickerLon(lng); setShowMapPicker(true); }} />

        {/* Delete Dialog */}
        <SimpleModal isOpen={!!deleteUserId} onClose={() => { setDeleteUserId(null); setDeletePassword(''); }} size="sm">
          <ModalBody className="text-center py-6">
            <div className="w-14 h-14 bg-red-500/20 rounded-full flex items-center justify-center mx-auto mb-4 border border-red-500/50">
              <Trash2 className="w-7 h-7 text-rose-700 dark:text-rose-400" />
            </div>
            <h2 className="text-base font-bold text-foreground mb-2">{t('pppoe.deleteUser')}</h2>
            <p className="text-xs text-muted-foreground mb-4">{t('pppoe.deleteConfirm')}</p>
            <div className="text-left">
              <label className="block text-xs font-medium text-muted-foreground mb-1">
                Password Superadmin
              </label>
              <input
                type="password"
                value={deletePassword}
                onChange={(e) => setDeletePassword(e.target.value)}
                placeholder="أدخل كلمة مرور المدير العام"
                className="w-full px-3 py-2 text-sm bg-background border border-border rounded dark:bg-card dark:border-border focus:ring-2 focus:ring-destructive/30"
                autoFocus
                onKeyDown={(e) => { if (e.key === 'Enter' && !deleting) handleDelete(); }}
              />
              <p className="text-[11px] text-muted-foreground mt-1">
                لدواعي الأمان، أدخل كلمة مرور المشرف العام لتأكيد حذف المشترك. المشرف العام فقط يمكنه حذف المشتركين.
              </p>
            </div>
          </ModalBody>
          <ModalFooter className="justify-center">
            <ModalButton variant="secondary" onClick={() => { setDeleteUserId(null); setDeletePassword(''); }}>{t('common.cancel')}</ModalButton>
            <ModalButton variant="danger" onClick={handleDelete} disabled={deleting || !deletePassword.trim()}>
              {deleting ? 'جاري الحذف...' : t('common.delete')}
            </ModalButton>
          </ModalFooter>
        </SimpleModal>

        {/* Bulk Delete Dialog */}
        <SimpleModal isOpen={bulkDeleteModalOpen} onClose={() => { setBulkDeleteModalOpen(false); setBulkDeletePassword(''); }} size="sm">
          <ModalBody className="text-center py-6">
            <div className="w-14 h-14 bg-red-500/20 rounded-full flex items-center justify-center mx-auto mb-4 border border-red-500/50">
              <Trash2 className="w-7 h-7 text-rose-700 dark:text-rose-400" />
            </div>
            <h2 className="text-base font-bold text-foreground mb-2">{t('pppoe.deleteUser')}</h2>
            <p className="text-xs text-muted-foreground mb-4">سيتم حذف {selectedUsers.size} مشترك نهائيًا.</p>
            <div className="text-left">
              <label className="block text-xs font-medium text-muted-foreground mb-1">
                Password Superadmin
              </label>
              <input
                type="password"
                value={bulkDeletePassword}
                onChange={(e) => setBulkDeletePassword(e.target.value)}
                placeholder="أدخل كلمة مرور المدير العام"
                className="w-full px-3 py-2 text-sm bg-background border border-border rounded dark:bg-card dark:border-border focus:ring-2 focus:ring-destructive/30"
                autoFocus
                onKeyDown={(e) => { if (e.key === 'Enter' && !bulkDeleting && bulkDeletePassword.trim()) confirmBulkDelete(); }}
              />
              <p className="text-[11px] text-muted-foreground mt-1">
                لدواعي الأمان، أدخل كلمة مرور المشرف العام لتأكيد الحذف الجماعي للمشتركين.
              </p>
            </div>
          </ModalBody>
          <ModalFooter className="justify-center">
            <ModalButton variant="secondary" onClick={() => { setBulkDeleteModalOpen(false); setBulkDeletePassword(''); }}>{t('common.cancel')}</ModalButton>
            <ModalButton variant="danger" onClick={confirmBulkDelete} disabled={bulkDeleting || !bulkDeletePassword.trim()}>
              {bulkDeleting ? 'جاري الحذف...' : t('common.delete')}
            </ModalButton>
          </ModalFooter>
        </SimpleModal>

        {/* Bulk Edit Dialog */}
        <SimpleModal isOpen={bulkEditModalOpen} onClose={() => setBulkEditModalOpen(false)} size="md">
          <ModalHeader>
            <ModalTitle className="flex items-center gap-2"><Pencil className="h-4 w-4 text-blue-500" />تعديل المشتركين دفعة واحدة</ModalTitle>
            <ModalDescription>تعديل الراوتر ويوم الفوترة والعزل التلقائي وتاريخ العزل لعدد {selectedUsers.size} مشترك محدد دفعة واحدة.</ModalDescription>
          </ModalHeader>
          <ModalBody className="space-y-4">
            {/* Router */}
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1">Router / NAS</label>
              <select
                value={bulkEditRouter}
                onChange={(e) => setBulkEditRouter(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-background border border-border rounded dark:bg-card dark:border-border"
              >
                <option value="__unchanged__">— بدون تغيير —</option>
                <option value="">عام (بدون راوتر)</option>
                {routers.map((r) => (
                  <option key={r.id} value={r.id} className="dark:bg-card">{r.name} ({r.ipAddress})</option>
                ))}
              </select>
              <p className="text-[11px] text-muted-foreground mt-1">نقل الراوتر يقوم بمزامنة RADIUS تلقائيًا.</p>
            </div>

            {/* Billing Day */}
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1">يوم الفوترة (تاريخ الاستحقاق)</label>
              <select
                value={bulkEditBillingDay}
                onChange={(e) => setBulkEditBillingDay(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-background border border-border rounded dark:bg-card dark:border-border"
              >
                <option value="__unchanged__">— بدون تغيير —</option>
                {Array.from({ length: 28 }, (_, i) => i + 1).map(day => (
                  <option key={day} value={day} className="dark:bg-card">يوم {day}</option>
                ))}
              </select>
              <p className="text-[11px] text-muted-foreground mt-1">يوم إصدار الفاتورة الشهرية لمشتركي الدفع الآجل (1–28).</p>
            </div>

            {/* Auto Isolation */}
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1">الإجراء تاريخ الاستحقاق (العزل التلقائي)</label>
              <select
                value={bulkEditAutoIsolation}
                onChange={(e) => setBulkEditAutoIsolation(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-background border border-border rounded dark:bg-card dark:border-border"
              >
                <option value="__unchanged__">— بدون تغيير —</option>
                <option value="true">نشط (عزل تلقائي عند الاستحقاق)</option>
                <option value="false">غير نشط (بدون عزل تلقائي)</option>
              </select>
              <p className="text-[11px] text-muted-foreground mt-1">عند التفعيل، يُعزل المشترك تلقائيًا عند استحقاق الفاتورة.</p>
            </div>

            {/* Postpaid isolir date */}
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1">تاريخ العزل يتبع</label>
              <select
                value={bulkEditIsolirMode}
                onChange={(e) => setBulkEditIsolirMode(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-background border border-border rounded dark:bg-card dark:border-border"
              >
                <option value="__unchanged__">— بدون تغيير —</option>
                <option value="DUE_DATE">نفس تاريخ الفاتورة</option>
                <option value="PAYMENT_DATE">تلقائيًا حسب تاريخ السداد</option>
              </select>
              <p className="text-[11px] text-muted-foreground mt-1">ينطبق فقط على مشتركي الدفع الآجل المحددين.</p>
            </div>
          </ModalBody>
          <ModalFooter>
            <ModalButton variant="secondary" onClick={() => setBulkEditModalOpen(false)}>{t('common.cancel')}</ModalButton>
            <ModalButton variant="primary" onClick={confirmBulkEdit} disabled={bulkEditLoading}>
              {bulkEditLoading ? 'جاري الحفظ...' : 'حفظ التغييرات'}
            </ModalButton>
          </ModalFooter>
        </SimpleModal>

        {/* Sync Audit Dialog */}
        <SimpleModal isOpen={isSyncAuditOpen} onClose={() => { setIsSyncAuditOpen(false); setAuditData(null); setAuditFixResult(null); setAuditSelectedFixes(new Set()); }} size="xl">
          <ModalHeader>
            <ModalTitle className="flex items-center gap-2"><GitCompareArrows className="h-4 w-4 text-blue-500" />Sync Audit: DB vs MikroTik</ModalTitle>
            <ModalDescription>مقارنة بيانات PPPoE في قاعدة البيانات مع MikroTik لاكتشاف فروقات كلمات المرور والباقات والحالات والحسابات المفقودة.</ModalDescription>
          </ModalHeader>
          <ModalBody className="space-y-4">
            {/* Router selector */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <ModalLabel>اختر Router/NAS</ModalLabel>
                <ModalSelect value={auditRouterId} onChange={(e) => setAuditRouterId(e.target.value)}>
                  <option value="">- اختر الراوتر -</option>
                  {routers.map(r => (
                    <option key={r.id} value={r.id} className="dark:bg-gray-800">{r.name} ({r.ipAddress || r.nasname})</option>
                  ))}
                </ModalSelect>
              </div>
              <div className="flex items-end">
                <button onClick={handleSyncAudit} disabled={!auditRouterId || auditLoading} className="w-full px-3 py-2 text-xs ao-gradient-primary text-white hover:brightness-110 rounded-xl shadow-md disabled:opacity-50 flex items-center justify-center gap-2 transition">
                  {auditLoading ? (<><RefreshCcw className="h-3 w-3 animate-spin" />جاري الفحص...</>) : (<><Search className="h-3 w-3" />بدء التدقيق</>)}
                </button>
              </div>
            </div>

            {/* Error */}
            {auditData?.error && (
              <div className="p-3 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-500/30 rounded-lg text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
                <AlertCircle className="h-4 w-4 flex-shrink-0 mt-0.5" />
                <div>
                  <p className="font-medium">فشل الاتصال بجهاز MikroTik</p>
                  <p className="mt-0.5">{auditData.error}</p>
                </div>
              </div>
            )}

            {/* Stats */}
            {auditData && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="bg-card border border-border rounded-lg p-3 text-center">
                  <p className="text-2xl font-bold text-foreground">{auditData.stats.dbCount}</p>
                  <p className="text-[11px] text-muted-foreground mt-1">DB Users</p>
                </div>
                <div className="bg-card border border-border rounded-lg p-3 text-center">
                  <p className="text-2xl font-bold text-foreground">{auditData.stats.mtCount}</p>
                  <p className="text-[11px] text-muted-foreground mt-1">MikroTik Secrets</p>
                </div>
                <div className="bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-500/30 rounded-lg p-3 text-center">
                  <p className="text-2xl font-bold text-green-600 dark:text-green-400">{auditData.stats.matched}</p>
                  <p className="text-[11px] text-green-700 dark:text-green-300 mt-1">Matched</p>
                </div>
                <div className="bg-orange-50 dark:bg-orange-900/20 border border-orange-200 dark:border-orange-500/30 rounded-lg p-3 text-center">
                  <p className="text-2xl font-bold text-orange-600 dark:text-orange-400">{auditData.differences.length}</p>
                  <p className="text-[11px] text-orange-700 dark:text-orange-300 mt-1">Differences</p>
                </div>
              </div>
            )}

            {/* Differences list */}
            {auditData && auditData.differences.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-medium text-foreground flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 text-orange-500" />
                    الاختلافات المكتشفة ({auditData.differences.length})
                  </h4>
                  <div className="flex gap-2">
                    <button onClick={() => { const all = new Set<string>(); auditData.differences.forEach((d, i) => { if (d.type !== 'missing_in_db') all.add(`${d.username}::${d.type}::${i}`); }); setAuditSelectedFixes(all); }} className="text-[11px] px-2 py-1 border border-border rounded hover:bg-muted">تحديد الكل (دون الحذف)</button>
                    <button onClick={() => setAuditSelectedFixes(new Set())} className="text-[11px] px-2 py-1 border border-border rounded hover:bg-muted">Clear</button>
                  </div>
                </div>
                <div className="max-h-80 overflow-y-auto space-y-1.5">
                  {auditData.differences.map((diff, i) => {
                    const fixKey = `${diff.username}::${diff.type}::${i}`;
                    const isSelected = auditSelectedFixes.has(fixKey);
                    const typeColors: Record<string, string> = {
                      missing_in_mikrotik: 'border-l-red-500 bg-red-50 dark:bg-red-900/10',
                      missing_in_db: 'border-l-blue-500 bg-blue-50 dark:bg-blue-900/10',
                      password_mismatch: 'border-l-orange-500 bg-orange-50 dark:bg-orange-900/10',
                      profile_mismatch: 'border-l-yellow-500 bg-yellow-50 dark:bg-yellow-900/10',
                      status_mismatch: 'border-l-purple-500 bg-purple-50 dark:bg-purple-900/10',
                    };
                    const typeIcons: Record<string, ReactNode> = {
                      missing_in_mikrotik: <XCircle className="h-3.5 w-3.5 text-red-500" />,
                      missing_in_db: <AlertCircle className="h-3.5 w-3.5 text-blue-500" />,
                      password_mismatch: <AlertTriangle className="h-3.5 w-3.5 text-orange-500" />,
                      profile_mismatch: <AlertTriangle className="h-3.5 w-3.5 text-yellow-500" />,
                      status_mismatch: <AlertTriangle className="h-3.5 w-3.5 text-primary" />,
                    };
                    return (
                      <label key={fixKey} className={`flex items-start gap-2 p-2.5 border-l-4 rounded-r-lg cursor-pointer transition ${typeColors[diff.type] || 'border-l-gray-500'} ${isSelected ? 'ring-1 ring-primary' : ''}`}>
                        <input
                          type="checkbox"
                          checked={isSelected}
                          disabled={diff.type === 'missing_in_db' && !diff.deletable}
                          onChange={(e) => {
                            const next = new Set(auditSelectedFixes);
                            if (e.target.checked) next.add(fixKey); else next.delete(fixKey);
                            setAuditSelectedFixes(next);
                          }}
                          className="mt-0.5 rounded border-gray-300"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {typeIcons[diff.type]}
                            <span className="text-xs font-mono font-medium text-foreground">{diff.username}</span>
                            <span className="text-[11px] px-1.5 py-0.5 bg-muted text-muted-foreground rounded">{diff.type.replace(/_/g, ' ')}</span>
                          </div>
                          <p className="text-[11px] text-muted-foreground mt-1">{diff.message}</p>
                          {diff.type === 'missing_in_db' && (
                            <p className="text-[11px] mt-1 text-amber-600">{diff.deletable ? 'أُنشئ بواسطة النظام. حدده يدويًا إذا رغبت في حذفه.' : 'لم يُنشأ بواسطة النظام ولا يمكن حذفه من هنا.'}</p>
                          )}
                          {(diff.db.password || diff.mikrotik.password) && diff.type === 'password_mismatch' && (
                            <div className="text-[11px] mt-1 flex gap-3">
                              <span className="text-foreground">DB: <code className="bg-muted px-1 rounded">{diff.db.password}</code></span>
                              <span className="text-foreground">MT: <code className="bg-muted px-1 rounded">{diff.mikrotik.password}</code></span>
                            </div>
                          )}
                          {(diff.db.profile || diff.mikrotik.profile) && diff.type === 'profile_mismatch' && (
                            <div className="text-[11px] mt-1 flex gap-3">
                              <span className="text-foreground">DB: <code className="bg-muted px-1 rounded">{diff.db.profile || '(فارغ)'}</code></span>
                              <span className="text-foreground">MT: <code className="bg-muted px-1 rounded">{diff.mikrotik.profile || '(فارغ)'}</code></span>
                            </div>
                          )}
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {/* No differences */}
            {auditData && auditData.differences.length === 0 && !auditData.error && (
              <div className="flex flex-col items-center justify-center py-8 text-center">
                <CheckCheck className="h-10 w-10 sm:h-12 sm:w-12 text-green-500 mb-2" />
                <p className="text-sm font-medium text-foreground">جميع البيانات متزامنة بالكامل!</p>
                <p className="text-xs text-muted-foreground mt-1">لا توجد فروقات بين قاعدة البيانات وMikroTik</p>
              </div>
            )}

            {/* Fix result */}
            {auditFixResult && (
              <div className={`p-3 rounded-lg border text-xs ${auditFixResult.stats.failed > 0 ? 'bg-orange-50 dark:bg-orange-900/20 border-orange-200 dark:border-orange-500/30 text-orange-700 dark:text-orange-300' : 'bg-green-50 dark:bg-green-900/20 border-green-200 dark:border-green-500/30 text-green-700 dark:text-green-300'}`}>
                <p className="font-medium">{auditFixResult.message}</p>
                {auditFixResult.results.some(r => !r.success) && (
                  <div className="mt-2 space-y-1">
                    <p className="font-medium">Detail kegagalan:</p>
                    {auditFixResult.results.filter(r => !r.success).map((r, i) => (
                      <p key={i} className="text-[11px]">• {r.username}: {r.message}</p>
                    ))}
                  </div>
                )}
              </div>
            )}
          </ModalBody>
          <ModalFooter>
            <ModalButton variant="secondary" onClick={() => { setIsSyncAuditOpen(false); setAuditData(null); setAuditFixResult(null); setAuditSelectedFixes(new Set()); }}>إغلاق</ModalButton>
            <ModalButton variant="primary" onClick={handleSyncAuditFix} disabled={auditSelectedFixes.size === 0 || auditFixing}>
              {auditFixing ? (<><RefreshCcw className="h-3 w-3 animate-spin mr-1" />Memperbaiki...</>) : (<><CheckCheck className="h-3 w-3 mr-1" />Fix Selected ({auditSelectedFixes.size})</>)}
            </ModalButton>
          </ModalFooter>
        </SimpleModal>

        {/* Sync from MikroTik Dialog */}
        <SimpleModal isOpen={isSyncDialogOpen} onClose={() => { setIsSyncDialogOpen(false); setSyncPreview(null); setSyncResult(null); }} size="xl">
          <ModalHeader>
            <ModalTitle className="flex items-center gap-2"><RefreshCcw className="h-4 w-4 text-brand-500" />{t('pppoe.syncPppoeTitle')}</ModalTitle>
            <ModalDescription>{t('pppoe.syncPppoeDesc')}</ModalDescription>
          </ModalHeader>
          <ModalBody className="space-y-4 max-h-[60vh] overflow-y-auto">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <ModalLabel required>{t('pppoe.selectRouter')}</ModalLabel>
                <ModalSelect value={syncRouterId} onChange={(e) => { setSyncRouterId(e.target.value); setSyncPreview(null); setSyncResult(null); }}>
                  <option value="" className="dark:bg-card">-- اختر الراوتر --</option>
                  {routers.map((r) => <option key={r.id} value={r.id} className="dark:bg-card">{r.name} ({r.ipAddress})</option>)}
                </ModalSelect>
              </div>
              <div>
                <ModalLabel required>{t('pppoe.targetProfile')}</ModalLabel>
                <ModalSelect value={syncProfileId} onChange={(e) => setSyncProfileId(e.target.value)}>
                  <option value="" className="dark:bg-card">{t('pppoe.selectProfile')}</option>
                  {profiles.map((p) => <option key={p.id} value={p.id} className="dark:bg-card">{p.name} - {p.price.toLocaleString('en-US')} ر.ي</option>)}
                </ModalSelect>
              </div>
            </div>
            <button onClick={handleSyncPreview} disabled={!syncRouterId || syncLoading} className="w-full px-3 py-2 text-xs ao-gradient-primary text-white hover:brightness-110 rounded-xl shadow-md disabled:opacity-50 disabled:shadow-none flex items-center justify-center gap-2 transition dark:text-white dark:">
              {syncLoading ? (<><RefreshCcw className="h-3 w-3 animate-spin" />{t('pppoe.fetchingFromMikrotik')}</>) : (<><Search className="h-3 w-3" />{t('pppoe.previewSecrets')}</>)}
            </button>
            {syncPreview && (
              <div className="border border-border dark:border-border rounded-lg overflow-hidden bg-muted/30 dark:bg-card/50">
                <div className="px-3 py-2 bg-muted/50 dark:bg-primary/10 border-b border-border dark:border-border flex items-center justify-between">
                  <div className="text-xs">
                    <span className="font-medium text-foreground">{syncPreview.router?.name}</span>
                    <span className="text-muted-foreground ml-2">الإجمالي: {syncPreview.data?.total} | جديد: <span className="text-green-600 dark:text-green-500 font-medium">{syncPreview.data?.new}</span> | موجود مسبقًا: <span className="text-orange-500 dark:text-warn-orange">{syncPreview.data?.existing}</span></span>
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => toggleSyncSelectAll(true)} className="text-[11px] text-primary dark:text-brand-500 hover:underline">{t('pppoe.selectAllNew')}</button>
                    <button onClick={() => toggleSyncSelectAll(false)} className="text-[11px] text-muted-foreground hover:underline">{t('pppoe.deselectAll')}</button>
                  </div>
                </div>
                <div className="max-h-60 overflow-y-auto">
                  <table className="ao-table w-full text-xs">
                    <thead className="bg-muted dark:bg-card sticky top-0">
                      <tr><th className="px-2 py-1.5 w-8"></th><th className="px-2 py-1.5 text-left text-foreground">{t('pppoe.username')}</th><th className="px-2 py-1.5 text-left text-foreground">{t('pppoe.profileMikrotik')}</th><th className="px-2 py-1.5 text-left text-foreground">{t('pppoe.ipAddress')}</th><th className="px-2 py-1.5 text-left text-foreground">{t('pppoe.statusLabel')}</th></tr>
                    </thead>
                    <tbody className="divide-y divide-border dark:divide-violet-500/20">
                      {syncPreview.data?.secrets?.map((secret: SyncPreviewSecretExtended) => (
                        <tr key={secret.username} className={`${secret.isNew ? 'bg-green-50 dark:bg-green-500/5' : 'bg-muted/50 dark:bg-primary/10'} ${secret.disabled ? 'opacity-50' : ''}`}>
                          <td className="px-2 py-1.5 text-center"><input type="checkbox" checked={syncSelectedUsers.has(secret.username)} onChange={() => toggleSyncSelectUser(secret.username)} disabled={!secret.isNew || secret.disabled} className="w-3 h-3 rounded accent-primary dark:accent-brand-500" /></td>
                          <td className="px-2 py-1.5 font-mono text-foreground">{secret.username}</td>
                          <td className="px-2 py-1.5 text-muted-foreground">{secret.profile}</td>
                          <td className="px-2 py-1.5 text-muted-foreground">{secret.remoteAddress || '-'}</td>
                          <td className="px-2 py-1.5">
                            {secret.disabled ? (<span className="px-1.5 py-0.5 bg-muted text-muted-foreground rounded text-[11px]">{t('pppoe.disabledLabel')}</span>) : secret.isNew ? (<span className="px-1.5 py-0.5 bg-green-100 text-green-600 dark:bg-green-500/20 dark:text-green-500 rounded text-[11px]">{t('pppoe.new')}</span>) : (<span className="px-1.5 py-0.5 bg-orange-100 text-orange-600 dark:bg-warn-orange/20 dark:text-warn-orange rounded text-[11px]">{t('pppoe.existing')}</span>)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {syncSelectedUsers.size > 0 && (<div className="px-3 py-2 bg-primary/10 dark:bg-brand-500/10 border-t border-primary/30 dark:border-brand-500/30 text-xs text-primary dark:text-brand-500">✓ {syncSelectedUsers.size} {t('pppoe.usersSelectedToImport')}</div>)}
              </div>
            )}
            {syncResult && (
              <div className={`p-3 rounded-lg border ${syncResult.stats?.failed > 0 ? 'bg-orange-50 dark:bg-warn-orange/10 border-orange-300 dark:border-warn-orange/30' : 'bg-green-50 dark:bg-green-500/10 border-green-300 dark:border-green-500/30'}`}>
                <div className="text-xs space-y-1">
                  <div className="font-medium text-foreground">{syncResult.message}</div>
                  <div className="flex gap-4 text-[11px]">
                    <span className="text-green-600 dark:text-green-500">✓ Imported: {syncResult.stats?.imported}</span>
                    <span className="text-orange-500 dark:text-warn-orange">⊘ Skipped: {syncResult.stats?.skipped}</span>
                    <span className="text-red-500 dark:text-red-500">✗ Failed: {syncResult.stats?.failed}</span>
                  </div>
                  {syncResult.errors && syncResult.errors.length > 0 && (<div className="mt-2 text-[11px] text-red-500 dark:text-red-500">Errors: {syncResult.errors.map((e: { username: string; error: string }) => `${e.username}: ${e.error}`).join(', ')}</div>)}
                </div>
              </div>
            )}
            <div className="p-3 bg-primary/10 dark:bg-brand-500/10 border border-primary/30 dark:border-brand-500/30 rounded-lg text-[11px] text-primary dark:text-brand-300">
              <p className="font-medium mb-1 flex items-center gap-1.5"><Info className="w-3.5 h-3.5 shrink-0" /><span>{t('pppoe.infoTitle')}</span></p>
              <ul className="list-disc list-inside space-y-0.5 text-primary/90 dark:text-brand-200/90">
                <li>{t('pppoe.syncInfo1')}</li>
                <li>{t('pppoe.syncInfo2')}</li>
                <li>{t('pppoe.syncInfo3')}</li>
                <li>{t('pppoe.syncInfo4')}</li>
                <li>{t('pppoe.syncInfo5')}</li>
              </ul>
            </div>
          </ModalBody>
          <ModalFooter>
            <ModalButton variant="secondary" onClick={() => { setIsSyncDialogOpen(false); setSyncPreview(null); setSyncResult(null); }}>{t('common.cancel')}</ModalButton>
            <ModalButton variant="primary" onClick={handleSyncImport} disabled={!syncProfileId || syncSelectedUsers.size === 0 || syncing}>
              {syncing ? (<><RefreshCcw className="h-3 w-3 animate-spin mr-1" />{t('pppoe.importing')}</>) : (<><Download className="h-3 w-3 mr-1" />{t('pppoe.importUsers')} {syncSelectedUsers.size}</>)}
            </ModalButton>
          </ModalFooter>
        </SimpleModal>

        {/* Extend Subscription Modal */}
        <SimpleModal isOpen={isExtendModalOpen && !!selectedUserForExtend} onClose={() => { setIsExtendModalOpen(false); setSelectedUserForExtend(null); setSelectedProfileForExtend(''); }} size="md">
          <ModalHeader>
            <ModalTitle>{t('pppoe.extendSubscription')}</ModalTitle>
            <ModalDescription>{selectedUserForExtend?.name} ({selectedUserForExtend?.username})</ModalDescription>
          </ModalHeader>
          {selectedUserForExtend && (
            <ModalBody className="space-y-4">
              <div className="bg-muted/30 dark:bg-card/50 rounded-lg p-3 space-y-2 text-xs border border-border dark:border-border">
                <div className="flex justify-between"><span className="text-muted-foreground">{t('pppoe.currentPackage')}:</span><span className="font-medium text-foreground">{selectedUserForExtend.profile?.name || '-'}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">{t('pppoe.activeUntil')}:</span><span className={selectedUserForExtend.expiredAt && isExpired(selectedUserForExtend.expiredAt) ? 'text-red-500 dark:text-red-500 font-medium' : 'text-foreground'}>{selectedUserForExtend.expiredAt ? formatWIB(selectedUserForExtend.expiredAt, 'dd/MM/yyyy HH:mm') : '-'}</span></div>
              </div>
              <div>
                <ModalLabel required>{t('pppoe.selectPackage')}</ModalLabel>
                <ModalSelect disabled={!!extending} value={selectedProfileForExtend} onChange={(e) => setSelectedProfileForExtend(e.target.value)}>
                  <option value="" disabled>{t('pppoe.selectPackage')}</option>
                  {profiles.map((p) => (<option key={p.id} value={p.id} className="dark:bg-card">{p.name} - {p.price.toLocaleString('en-US')} ر.ي{p.id === selectedUserForExtend.profile?.id ? ` ${t('pppoe.currentPackageLabel')}` : ''}</option>))}
                </ModalSelect>
                <p className="text-[11px] text-muted-foreground mt-1">{selectedProfileForExtend !== selectedUserForExtend.profile?.id ? `${t('pppoe.packageWillChange')}` : t('pppoe.extendSamePackage')}</p>
              </div>
              <div className="bg-primary/10 dark:bg-brand-500/10 border border-primary/30 dark:border-brand-500/30 rounded-lg p-3 text-xs"><p className="text-primary dark:text-brand-300 flex items-start gap-1.5"><Info className="w-3.5 h-3.5 shrink-0" /><span>{extensionAmount && extensionProfile?.isActive !== false
                  ? `سيُسجَّل سداد نقدي بمبلغ ${extensionAmount.toLocaleString('en-US')} ر.ي بعد الخصم والضريبة. تأكد من استلام المبلغ قبل التجديد.`
                  : 'راجع الباقة والسعر قبل تسجيل السداد.'}</span></p></div>
            </ModalBody>
          )}
          <ModalFooter>
            <ModalButton variant="secondary" onClick={() => { setIsExtendModalOpen(false); setSelectedUserForExtend(null); setSelectedProfileForExtend(''); }}>{t('common.cancel')}</ModalButton>
            <ModalButton variant="primary" onClick={handleConfirmExtend} disabled={!canExtend || !extensionAmount || extensionProfile?.isActive === false || !!extending}>
              {selectedUserForExtend && extending === selectedUserForExtend.id ? (<><Loader2 className="h-3 w-3 animate-spin mr-1" />{t('pppoe.processing')}</>) : (<><Zap className="h-3 w-3 mr-1" />{t('pppoe.extendNow')}</>)}
            </ModalButton>
          </ModalFooter>
        </SimpleModal>

        {/* Broadcast Notification Modal */}
        <SimpleModal isOpen={isBroadcastDialogOpen} onClose={() => setIsBroadcastDialogOpen(false)} size="lg">
          <ModalHeader>
            <ModalTitle className="flex items-center gap-2"><Bell className="h-4 w-4 text-pink-500" />{t('pppoe.broadcastNotification')} {selectedUsers.size} User</ModalTitle>
            <ModalDescription>{t('pppoe.broadcastDesc')}</ModalDescription>
          </ModalHeader>
          <ModalBody className="space-y-4 max-h-[60vh] overflow-y-auto">
            {notificationType === 'outage' && (
              <>
                <div>
                  <ModalLabel required>{t('pppoe.statusLabel')}</ModalLabel>
                  <ModalSelect value={broadcastData.status} onChange={(e) => setBroadcastData({ ...broadcastData, status: e.target.value })}>
                    <option value="in_progress" className="dark:bg-card">{t('pppoe.outageInProgress')}</option>
                    <option value="resolved" className="dark:bg-card">{t('pppoe.outageResolved')}</option>
                  </ModalSelect>
                </div>
                {broadcastData.status === 'in_progress' ? (
                  <>
                    <div><ModalLabel required>{t('pppoe.issueType')}</ModalLabel><ModalInput type="text" value={broadcastData.issueType} onChange={(e) => setBroadcastData({ ...broadcastData, issueType: e.target.value })} placeholder={t('pppoe.issueTypePlaceholder')} /></div>
                    <div><ModalLabel required>{t('pppoe.issueDescription')}</ModalLabel><ModalTextarea value={broadcastData.description} onChange={(e) => setBroadcastData({ ...broadcastData, description: e.target.value })} placeholder={t('pppoe.issueDescPlaceholder')} rows={4} /></div>
                    <div><ModalLabel required>{t('pppoe.estimatedTime')}</ModalLabel><ModalInput type="text" value={broadcastData.estimatedTime} onChange={(e) => setBroadcastData({ ...broadcastData, estimatedTime: e.target.value })} placeholder={t('pppoe.estimatedTimePlaceholder')} /></div>
                    <div><ModalLabel required>{t('pppoe.affectedArea')}</ModalLabel><ModalInput type="text" value={broadcastData.affectedArea} onChange={(e) => setBroadcastData({ ...broadcastData, affectedArea: e.target.value })} placeholder={t('pppoe.affectedAreaPlaceholder')} /></div>
                  </>
                ) : (
                  <>
                    <div className="bg-green-500/10 border border-green-500/30 rounded-lg p-3"><p className="text-xs text-green-500">{t('pppoe.repairCompletedInfo').replace('{count}', String(selectedUsers.size))}</p></div>
                    <div><ModalLabel required>{t('pppoe.information')}</ModalLabel><ModalTextarea value={broadcastData.description} onChange={(e) => setBroadcastData({ ...broadcastData, description: e.target.value })} placeholder={t('pppoe.repairInfoPlaceholder')} rows={4} /></div>
                  </>
                )}
              </>
            )}
            {notificationType === 'invoice' && (
              <>
                <div className="bg-warn-orange/10 border border-warn-orange/30 rounded-lg p-3"><p className="text-xs text-warn-orange">{t('pppoe.invoiceInfo').replace('{count}', String(selectedUsers.size))}</p></div>
                <div><ModalLabel>{t('pppoe.additionalMessage')}</ModalLabel><ModalTextarea value={broadcastData.description} onChange={(e) => setBroadcastData({ ...broadcastData, description: e.target.value })} placeholder={t('pppoe.additionalInvoicePlaceholder')} rows={3} /></div>
              </>
            )}
            {notificationType === 'payment' && (
              <>
                <div className="bg-green-500/10 border border-green-500/30 rounded-lg p-3"><p className="text-xs text-green-500">{t('pppoe.paymentReceiptInfo').replace('{count}', String(selectedUsers.size))}</p></div>
                <div><ModalLabel>{t('pppoe.additionalMessage')}</ModalLabel><ModalTextarea value={broadcastData.description} onChange={(e) => setBroadcastData({ ...broadcastData, description: e.target.value })} placeholder={t('pppoe.additionalThankYouPlaceholder')} rows={3} /></div>
              </>
            )}
            <div>
              <ModalLabel className="flex items-center gap-1"><Bell className="h-3 w-3" />{t('pppoe.sendVia')}</ModalLabel>
              <div className="space-y-2 mt-2">
                <label className={`flex items-center gap-2 p-2 border-2 rounded-lg cursor-pointer transition ${broadcastData.notificationMethod === 'whatsapp' ? 'border-[#25D366] bg-[#25D366]/10 ' : 'border-border hover:border-[#25D366]/50'}`}>
                  <input type="radio" value="whatsapp" checked={broadcastData.notificationMethod === 'whatsapp'} onChange={(e) => setBroadcastData({ ...broadcastData, notificationMethod: e.target.value })} className="w-3.5 h-3.5 accent-[#25D366]" />
                  <span className="text-xs text-foreground">{t('pppoe.whatsappOnly')}</span>
                </label>
                <label className={`flex items-center gap-2 p-2 border-2 rounded-lg cursor-pointer transition ${broadcastData.notificationMethod === 'email' ? 'border-brand-500 bg-brand-500/10 ' : 'border-border hover:border-brand-500/50'}`}>
                  <input type="radio" value="email" checked={broadcastData.notificationMethod === 'email'} onChange={(e) => setBroadcastData({ ...broadcastData, notificationMethod: e.target.value })} className="w-3.5 h-3.5 accent-brand-500" />
                  <span className="text-xs text-foreground">{t('pppoe.emailOnly')}</span>
                </label>
                <label className={`flex items-center gap-2 p-2 border-2 rounded-lg cursor-pointer transition ${broadcastData.notificationMethod === 'both' ? 'border-violet-500 bg-primary/10 ' : 'border-border hover:border-border'}`}>
                  <input type="radio" value="both" checked={broadcastData.notificationMethod === 'both'} onChange={(e) => setBroadcastData({ ...broadcastData, notificationMethod: e.target.value })} className="w-3.5 h-3.5 accent-violet-500" />
                  <span className="text-xs text-foreground">{t('pppoe.whatsappAndEmail')}</span>
                </label>
              </div>
            </div>
          </ModalBody>
          <ModalFooter>
            <ModalButton variant="secondary" onClick={() => setIsBroadcastDialogOpen(false)}>{t('common.cancel')}</ModalButton>
            <ModalButton variant="primary" onClick={handleSendBroadcast} disabled={sendingBroadcast}>
              {sendingBroadcast ? (<><Loader2 className="h-3 w-3 animate-spin mr-1" />{t('pppoe.sending')}</>) : (<><Send className="h-3 w-3 mr-1" />{notificationType === 'outage' && t('pppoe.sendNotificationBtn')}{notificationType === 'invoice' && t('pppoe.sendInvoiceBtn')}{notificationType === 'payment' && t('pppoe.sendPaymentReceipt')}</>)}
            </ModalButton>
          </ModalFooter>
        </SimpleModal>

        {/* Print Dialog */}
        <SimpleModal isOpen={printDialogUser !== null} onClose={() => setPrintDialogUser(null)} size="sm">
          <ModalHeader>
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-full bg-primary/15 border border-primary/30">
                <Printer className="w-4 h-4 text-primary" />
              </div>
              <div>
                <ModalTitle>اختر النوع Printer</ModalTitle>
                <ModalDescription className="font-mono">{printDialogUser?.name}</ModalDescription>
              </div>
            </div>
          </ModalHeader>
          <ModalBody className="space-y-2 pb-2">
            <button
              onClick={() => printDialogUser && handlePrintFromUser(printDialogUser, 'standard')}
              className="flex items-center gap-3 w-full px-4 py-3 rounded-xl ao-gradient-primary text-white hover:brightness-110 transition-colors"
            >
              <FileText className="w-5 h-5 flex-shrink-0" />
              <div className="text-left">
                <div className="text-sm font-bold">إعدادات الطابعة</div>
                <div className="text-[11px] opacity-80">A4 / Letter &mdash; فاتورة كاملة</div>
              </div>
            </button>
            <button
              onClick={() => printDialogUser && handlePrintFromUser(printDialogUser, 'thermal')}
              className="flex items-center gap-3 w-full px-4 py-3 rounded-xl bg-card text-foreground border border-border hover:bg-muted transition-colors"
            >
              <Printer className="w-5 h-5 flex-shrink-0" />
              <div className="text-left">
                <div className="text-sm font-bold">Thermal Printer</div>
                <div className="text-[11px] opacity-80">58mm / 80mm &mdash; إيصال حراري</div>
              </div>
            </button>
          </ModalBody>
          <ModalFooter>
            <ModalButton variant="secondary" onClick={() => setPrintDialogUser(null)}>{t('common.cancel')}</ModalButton>
          </ModalFooter>
        </SimpleModal>
      </div>
    </div >
  );
}

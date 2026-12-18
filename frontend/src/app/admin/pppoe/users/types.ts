// Modularized types for Admin PPPoE Users page

export interface PppoeUser {
  id: string; username: string; name: string; phone: string; email: string | null;
  address: string | null; latitude: number | null; longitude: number | null;
  status: string; ipAddress: string | null; expiredAt: string | null;
  customerId: string | null;
  pppoeCustomerId?: string | null;
  pppoeCustomer?: { id: string; customerId: string; name: string; phone: string; email: string | null } | null;
  syncedToRadius: boolean; createdAt: string; updatedAt: string;
  subscriptionType?: 'PREPAID' | 'POSTPAID';
  billingDay?: number | null;
  macAddress?: string | null;
  comment?: string | null;
  idCardNumber?: string | null;
  idCardPhoto?: string | null;
  installationPhotos?: string[] | null;
  followRoad?: boolean;
  isOnline?: boolean;
  profile: { id: string; name: string; groupName: string };
  router?: { id: string; name: string; nasname: string; ipAddress: string } | null;
  routerId?: string | null;
  areaId?: string | null;
  area?: { id: string; name: string } | null;
  discount?: number | null;
  discountNote?: string | null;
  connectionType?: 'PPPOE' | 'STATIC_IP' | 'HOTSPOT' | null;
  registeredByTechnician?: { id: string; name: string } | null;
  installerId?: string | null;
  installer?: { id: string; name: string; isActive: boolean } | null;
  balance?: number;
}

export interface Profile { id: string; name: string; groupName: string; price: number; }
export interface Router { id: string; name: string; nasname: string; ipAddress: string; }
export interface Area { id: string; name: string; }

// Inline types for API responses not fully covered by @/types/api
export interface FileUploadResponse { url: string; success?: boolean; error?: string; }
export interface InvoiceCountsResponse { success: boolean; counts?: Record<string, number>; }
export interface InvoicePrintData {
  company: {
    name: string;
    address?: string;
    phone?: string;
    email?: string;
    logo?: string;
    poweredBy?: string;
    bankAccounts?: Array<{ bankName: string; accountNumber: string; accountName: string }>;
  };
  invoice: { number: string; status: string; date: string; dueDate: string; paidAt?: string };
  customer: { name: string; customerId?: string; phone?: string; username?: string; area?: string };
  items: Array<{ description: string; quantity: number; price: number; total: number }>;
  additionalFees?: Array<{ name: string; amount: number }>;
  tax?: { hasTax: boolean; taxRate: number; baseAmount: number; taxAmount: number };
  amountFormatted: string;
  paymentLink?: string;
  paidVia?: string;
}
export interface InvoicePrintApiResponse { success: boolean; data: InvoicePrintData; }
export interface ExportPdfResponse {
  pdfData?: {
    title: string;
    subtitle?: string;
    generatedAt: string;
    headers: string[];
    rows: string[][];
    summary?: Array<{ label: string; value: string }>;
  };
}
export interface MarkPaidResult { success: boolean; message?: string; invoicesCount?: number; totalAmount?: number; }
export interface ExtendResult { success: boolean; message?: string; profileChanged?: boolean; extended?: string; amount?: number; }
export interface SyncPreviewSecretExtended {
  username: string;
  password: string;
  isNew: boolean;
  disabled: boolean;
  profile?: string;
  remoteAddress?: string;
}
export interface SyncPreviewResult {
  success: boolean;
  error?: string;
  router?: { id: string; name: string; ipAddress: string };
  data: { total: number; new: number; existing: number; secrets: SyncPreviewSecretExtended[] };
}
export interface SyncImportResult {
  success: boolean;
  message: string;
  error?: string;
  stats: { total: number; imported: number; skipped: number; failed: number };
  errors?: Array<{ username: string; error: string }>;
}
export interface ImportResult {
  success: number;
  updated: number;
  failed: number;
  errors: Array<{ line: number; username?: string; error: string }>;
}
export interface SyncAuditDiff {
  username: string;
  routerId: string;
  routerName: string;
  type: 'missing_in_mikrotik' | 'missing_in_db' | 'password_mismatch' | 'profile_mismatch' | 'status_mismatch';
  deletable?: boolean;
  db: { password?: string; profile?: string; status?: string };
  mikrotik: { password?: string; profile?: string; disabled?: string };
  message: string;
}
export interface SyncAuditResult {
  success: boolean;
  router: { id: string; name: string; ipAddress: string; authMode: string };
  stats: { dbCount: number; mtCount: number; matched: number; missingInMikrotik: number; missingInDb: number; passwordMismatch: number; profileMismatch: number; statusMismatch: number };
  differences: SyncAuditDiff[];
  error?: string;
}
export interface SyncAuditFixResult {
  success: boolean;
  message: string;
  results: Array<{ username: string; action: string; success: boolean; message: string }>;
  stats: { success: number; failed: number; total: number };
}
export interface BulkUploadResponse {
  success: boolean;
  results: ImportResult;
  message?: string;
}

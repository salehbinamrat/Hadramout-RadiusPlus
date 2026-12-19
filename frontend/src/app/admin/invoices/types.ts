// Modularized types for Admin Invoices page

export interface Invoice {
  id: string;
  invoiceNumber: string;
  userId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  customerEmail: string | null;
  customerUsername: string | null;
  amount: number;
  status: string;
  dueDate: string;
  invoiceType?: string;
  updatedAt?: string;
  activationStatus?: string | null;
  collectionKind?: string | null;
  collectionLabel?: string;
  paymentMethod?: string | null;
  settlementConfirmedAt?: string | null;
  paidAt: string | null;
  transferPending?: boolean;
  paymentToken: string | null;
  paymentLink: string | null;
  createdAt: string;
  user: {
    customerId: string | null;  // معرف المشترك
    name: string;
    phone: string;
    email: string | null;
    username: string;
    profile: {
      name: string;
    } | null;
    area: {  // Area
      id: string;
      name: string;
    } | null;
    installer?: { id: string; name: string } | null;
  } | null;
}

export interface _Stats {
  total: number;
  unpaid: number;
  paid: number;
  pending: number;
  overdue: number;
  totalUnpaidAmount: number;
  totalPaidAmount: number;
}

export interface InvoicePdfData {
  company: {
    name: string;
    address: string | null;
    phone: string | null;
    email: string | null;
    logo: string | null;
    poweredBy: string | null;
    bankAccounts: { bankName: string; accountNumber: string; accountName: string }[];
  };
  invoice: {
    number: string;
    date: string;
    dueDate: string;
    status: string;
    paidAt: string | null;
  };
  customer: {
    name: string;
    phone: string | null;
    username: string | null;
    customerId: string | null;
    area: string | null;
  };
  items: { description: string; quantity: number; price: number; total: number }[];
  additionalFees?: { name: string; amount: number }[];
  tax?: {
    hasTax: boolean;
    baseAmount: number;
    taxRate: number;
    taxAmount: number;
  } | null;
  amountFormatted: string;
  paymentLink: string | null;
  paidVia: string | null;
}

export interface BroadcastResponse {
  success: boolean;
  successCount?: number;
  failCount?: number;
  error?: string;
}

export interface PdfExportResponse {
  pdfData?: {
    title: string;
    generatedAt: string;
    headers: string[];
    rows: string[][];
    summary?: { label: string; value: string }[];
  };
}

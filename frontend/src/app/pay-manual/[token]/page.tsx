'use client';

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { FileText, CreditCard, Upload, Building2, ArrowLeft, CheckCircle, AlertCircle, XCircle } from 'lucide-react';
import { showSuccess, showError, showWarning } from '@/lib/sweetalert';
import { formatWIB, todayWIBStr } from '@/lib/timezone';

interface BankAccount {
  bankName: string;
  accountNumber: string;
  accountName: string;
}

interface Invoice {
  id: string;
  invoiceNumber: string;
  amount: number;
  status: string;
  dueDate: string;
  paidAt: string | null;
  customerName: string;
  customerUsername: string;
}

export default function PayManualPage({ params }: { params: Promise<{ token: string }> }) {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [userId, setUserId] = useState<string>('');
  const [_token, setToken] = useState<string>('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [proofImageUrl, setProofImageUrl] = useState<string>('');
  
  const [formData, setFormData] = useState({
    bankName: '',
    accountName: '',
    transferDate: '',
    notes: '',
  });

  const fetchInvoice = useCallback(async (tokenValue: string) => {
    try {
      const url = `/api/pay/${tokenValue}`;
      const response = await fetch(url);
      const data = await response.json();
      
      if (data.success) {
        setInvoice(data.invoice);
        setUserId(data.invoice.userId || '');
      } else {
        showError(data.error || 'الرابط غير صالح', 'لم يتم العثور على الفاتورة');
        router.push('/');
      }
    } catch (_error) {
      showError('تعذر تحميل invoice', 'Error');
    } finally {
      setLoading(false);
    }
  }, [router]);

  const fetchBankAccounts = useCallback(async () => {
    try {
      const response = await fetch('/api/company/info');
      const data = await response.json();
      const company = data.data || data;

      if (company.bankAccounts) {
        setBankAccounts(company.bankAccounts);
      }
    } catch (_error) {
      // Silent fail - bank accounts are optional
    }
  }, []);

  useEffect(() => {
    const loadAndFetch = async () => {
      try {
        const resolvedParams = await params;
        const tokenValue = resolvedParams.token;
        setToken(tokenValue);
        
        await Promise.all([
          fetchInvoice(tokenValue),
          fetchBankAccounts()
        ]);
      } catch (_error) {
        setLoading(false);
      }
    };
    
    loadAndFetch();
  }, [params, fetchInvoice, fetchBankAccounts]);

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
    if (!allowedTypes.includes(file.type)) {
      showError('يُسمح فقط بملفات JPG وPNG وWebP', 'صيغة ملف غير صالحة');
      return;
    }

    // Validate file size (max 5MB)
    if (file.size > 5 * 1024 * 1024) {
      showError('الحد الأقصى لحجم الملف 5 ميجابايت', 'حجم الملف كبير جدًا');
      return;
    }

    setUploadingImage(true);

    try {
      const formData = new FormData();
      formData.append('file', file);

      const response = await fetch('/api/upload/payment-proof', {
        method: 'POST',
        body: formData,
      });

      const data = await response.json();

      if (data.success) {
        setProofImageUrl(data.url);
        showSuccess('تم رفع إيصال التحويل بنجاح', 'تم الرفع');
      } else {
        throw new Error(data.error || 'Upload failed');
      }
    } catch (error: unknown) {
      showError((error instanceof Error ? error.message : String(error)) || 'فشل رفع إيصال التحويل', 'فشل الرفع');
    } finally {
      setUploadingImage(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!formData.bankName || !formData.accountName || !formData.transferDate) {
      showWarning('يرجى إكمال جميع الحقول المطلوبة', 'النموذج غير مكتمل');
      return;
    }

    if (!proofImageUrl) {
      showWarning('يرجى رفع صورة إيصال التحويل أولًا', 'إثبات التحويل مطلوب');
      return;
    }
    
    setSubmitting(true);
    
    try {
      const response = await fetch('/api/manual-payments', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          invoiceId: invoice?.id,
          userId,
          amount: invoice?.amount,
          receiptImage: proofImageUrl,
          bankName: formData.bankName,
          accountName: formData.accountName,
          paymentDate: formData.transferDate,
          notes: formData.notes,
        }),
      });
      
      const data = await response.json();
      
      if (data.success) {
        showSuccess('تم استلام تأكيد الدفع الخاص بك، وسيتم التحقق منه خلال 24 ساعة.', 'تم إرسال الدفع');
        router.push('/');
      } else {
        throw new Error(data.error || 'Failed to submit payment');
      }
    } catch (error: unknown) {
      console.error('Submit payment error:', error);
      showError((error instanceof Error ? error.message : String(error)) || 'حدث خطأ أثناء إرسال الدفع', 'فشل الإرسال');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-dvh bg-blue-50 flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-8 w-8 sm:h-12 sm:w-12 border-b-2 border-blue-600 mx-auto"></div>
          <p className="mt-4 text-muted-foreground">جاري تحميل الفاتورة...</p>
        </div>
      </div>
    );
  }

  if (!invoice || !userId) {
    return null;
  }

  const isDueSoon = new Date(invoice.dueDate) <= new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);

  return (
    <div className="min-h-dvh bg-blue-50 py-8 px-4">
      <div className="max-w-2xl mx-auto">
        {/* Header */}
        <button
          onClick={() => router.back()}
          className="mb-4 flex items-center gap-2 text-muted-foreground hover:text-gray-900 dark:hover:text-white"
        >
          <ArrowLeft className="w-4 h-4" />
          رجوع
        </button>

        {/* Invoice Info Card */}
        <div className="bg-card rounded-lg shadow-lg p-6 mb-6">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-12 h-12 bg-teal-100 dark:bg-teal-900 rounded-full flex items-center justify-center">
              <FileText className="w-6 h-6 text-teal-600 dark:text-teal-400" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-foreground">الدفع اليدوي</h1>
              <p className="text-sm text-gray-500">تحويل بنكي Bank</p>
            </div>
          </div>

          <div className="border-t border-border pt-4 space-y-3">
            <div className="flex justify-between">
              <span className="text-muted-foreground">رقم الفاتورة:</span>
              <span className="font-mono font-semibold">{invoice.invoiceNumber}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">الاسم:</span>
              <span className="font-semibold">{invoice.customerName}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Username:</span>
              <span className="font-mono">{invoice.customerUsername}</span>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-muted-foreground">تاريخ الاستحقاق:</span>
              <span className={`font-semibold ${isDueSoon ? 'text-red-600' : 'text-foreground'}`}>
                {formatWIB(invoice.dueDate, 'dd MMM yyyy')}
              </span>
            </div>
            <div className="flex justify-between items-center pt-2 border-t border-border">
              <span className="text-lg font-semibold text-foreground">Total:</span>
              <span className="text-2xl font-bold text-teal-600 dark:text-teal-400">
                {invoice.amount.toLocaleString('en-US')} ر.ي
              </span>
            </div>
          </div>
        </div>

        {/* Bank Accounts */}
        {bankAccounts.length > 0 && (
          <div className="bg-card rounded-lg shadow-lg p-6 mb-6">
            <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
              <Building2 className="w-5 h-5 text-teal-600" />
              حساب المستفيد
            </h2>
            <div className="space-y-3">
              {bankAccounts.map((account, index) => (
                <div key={index} className="bg-gray-50 dark:bg-gray-700 rounded-lg p-4 border-l-4 border-teal-600">
                  <div className="flex justify-between items-start">
                    <div>
                      <p className="text-sm text-muted-foreground">حساب رقم {index + 1}</p>
                      <p className="font-bold text-lg text-foreground">{account.bankName}</p>
                      <p className="font-mono text-xl font-semibold text-teal-600 dark:text-teal-400 my-1">
                        {account.accountNumber}
                      </p>
                      <p className="text-sm text-muted-foreground">a/n {account.accountName}</p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Payment Form */}
        <div className="bg-card rounded-lg shadow-lg p-6">
          <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
            <CreditCard className="w-5 h-5 text-teal-600" />
            تأكيد الدفع
          </h2>
          
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-sm font-medium mb-2">
                بنك المستفيد <span className="text-red-600">*</span>
              </label>
              <select
                value={formData.bankName}
                onChange={(e) => setFormData({ ...formData, bankName: e.target.value })}
                className="w-full px-4 py-2 border border-border rounded-lg bg-card focus:ring-2 focus:ring-teal-500"
                required
              >
                <option value="">اختر Bank</option>
                {bankAccounts.map((account, index) => (
                  <option key={index} value={account.bankName}>
                    {account.bankName} - {account.accountNumber}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium mb-2">
                اسم المرسل <span className="text-red-600">*</span>
              </label>
              <input
                type="text"
                value={formData.accountName}
                onChange={(e) => setFormData({ ...formData, accountName: e.target.value })}
                className="w-full px-4 py-2 border border-border rounded-lg bg-card focus:ring-2 focus:ring-teal-500"
                placeholder="الاسم كما يظهر في حساب المُحوِّل"
                required
              />
              <p className="mt-1 text-xs text-gray-500">أدخل اسم صاحب الحساب المستخدم في التحويل</p>
            </div>

            <div>
              <label className="block text-sm font-medium mb-2">
                تاريخ التحويل <span className="text-red-600">*</span>
              </label>
              <input
                type="date"
                value={formData.transferDate}
                onChange={(e) => setFormData({ ...formData, transferDate: e.target.value })}
                className="w-full px-4 py-2 border border-border rounded-lg bg-card focus:ring-2 focus:ring-teal-500"
                max={todayWIBStr()}
                required
              />
            </div>

            <div>
              <label className="block text-sm font-medium mb-2">
                إيصال التحويل <span className="text-red-600">*</span>
              </label>
              <div className="space-y-3">
                <div className="relative">
                  <input
                    type="file"
                    id="proof-upload"
                    accept="image/jpeg,image/jpg,image/png,image/webp"
                    onChange={handleImageUpload}
                    className="hidden"
                    disabled={uploadingImage}
                  />
                  <label
                    htmlFor="proof-upload"
                    className={`flex items-center justify-center gap-2 w-full px-4 py-3 border-2 border-dashed rounded-lg cursor-pointer transition-colors
                      ${uploadingImage ? 'opacity-50 cursor-not-allowed' : 'hover:border-teal-500 hover:bg-teal-50 dark:hover:bg-teal-900/20'}
                      ${proofImageUrl ? 'border-green-500 bg-green-50 dark:bg-green-900/20' : 'border-border'}
                    `}
                  >
                    {uploadingImage ? (
                      <>
                        <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-teal-600" />
                        <span className="text-sm">Uploading...</span>
                      </>
                    ) : proofImageUrl ? (
                      <>
                        <CheckCircle className="w-5 h-5 text-green-600" />
                        <span className="text-sm text-green-700 dark:text-green-400">تم رفع الإيصال بنجاح</span>
                      </>
                    ) : (
                      <>
                        <Upload className="w-5 h-5 text-gray-400" />
                        <span className="text-sm text-muted-foreground">
                          اضغط لرفع صورة إيصال التحويل
                        </span>
                      </>
                    )}
                  </label>
                </div>
                
                {proofImageUrl && (
                  <div className="relative rounded-lg overflow-hidden border border-border">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={proofImageUrl}
                      alt="إثبات التحويل"
                      className="w-full h-auto max-h-64 object-contain bg-muted"
                      loading="lazy"
                    />
                    <button
                      type="button"
                      onClick={() => setProofImageUrl('')}
                      className="absolute top-2 right-2 p-1.5 bg-red-500 text-white rounded-full hover:bg-red-600 transition-colors"
                     aria-label="إغلاق">
                      <XCircle className="w-4 h-4" />
                    </button>
                  </div>
                )}
                
                <p className="text-xs text-gray-500">
                  الصيغ المدعومة: JPG، PNG، WebP. الحد الأقصى 5 ميجابايت. تأكد من وضوح إيصال التحويل.
                </p>
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium mb-2">
                ملاحظات اختيارية
              </label>
              <textarea
                value={formData.notes}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                className="w-full px-4 py-2 border border-border rounded-lg bg-card focus:ring-2 focus:ring-teal-500"
                rows={3}
                placeholder="ملاحظات إضافية (إن وجدت)"
              />
            </div>

            <div className="bg-teal-50 dark:bg-teal-900/20 border border-teal-200 dark:border-teal-800 rounded-lg p-4">
              <div className="flex gap-3">
                <AlertCircle className="w-5 h-5 text-teal-600 flex-shrink-0 mt-0.5" />
                <div className="text-sm text-teal-800 dark:text-teal-200">
                  <p className="font-semibold mb-1">تنبيه</p>
                  <ul className="list-disc list-inside space-y-1">
                    <li>تأكد من مطابقة مبلغ التحويل لإجمالي الفاتورة</li>
                    <li>سيتم التحقق من التأكيد خلال 24 ساعة</li>
                    <li>سيتم تفعيل الخدمة فور اعتماد الدفعة من الإدارة</li>
                  </ul>
                </div>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 btn-primary rounded-lg font-semibold flex items-center justify-center gap-2"
            >
              {submitting ? (
                <>
                  <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white"></div>
                  جارٍ الإرسال…
                </>
              ) : (
                <>
                  <CheckCircle className="w-5 h-5" />
                  تأكيد الدفع
                </>
              )}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

import ExcelJS from 'exceljs';
import type { verifyPrintPart } from './voucher-print-stock';

export async function voucherWorkbook(rows: Awaited<ReturnType<typeof verifyPrintPart>>) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('الكروت', { views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }] });
  sheet.columns = ['رقم الكرت', 'كلمة المرور', 'النوع', 'الدفعة', 'الباقة', 'الحالة', 'السعر'].map(
    (header, i) => ({ header, width: [26, 26, 18, 36, 28, 16, 14][i] }),
  );
  sheet.getRow(1).font = { bold: true };
  sheet.getColumn(1).numFmt = sheet.getColumn(2).numFmt = '@';
  // Literal strings preserve leading zeros and are never formula objects.
  for (const v of rows) sheet.addRow([v.code, v.password || '', v.voucherType,
    v.batchCode || '', v.profile.name, v.status, v.snapshotSellingPrice]);
  return workbook.xlsx.writeBuffer();
}

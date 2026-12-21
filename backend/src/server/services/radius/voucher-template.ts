import ExcelJS from 'exceljs';

export async function voucherTemplate() {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('كروت الإنترنت', {
    views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }],
  });
  sheet.columns = ['رقم الكرت', 'كلمة المرور'].map(header => ({ header, width: 36, style: { numFmt: '@' } }));
  const header = sheet.getRow(1);
  header.height = 32;
  header.eachCell(cell => {
    cell.font = { name: 'Arial', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF880624' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
  });
  sheet.getCell('A1').note = 'الصق أرقام باقة واحدة كنص للحفاظ على الأصفار في البداية. الحد 2000 كرت.';
  sheet.getCell('B1').note = 'اختياري. اتركه فارغًا إذا كان الدخول برقم الكرت فقط أو كانت كلمة المرور هي الرقم نفسه.';
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

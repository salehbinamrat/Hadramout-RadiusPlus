/** تستخدم ملفات CSV وExcel القاموس ذاته عند الإنشاء والقراءة. */
export const subscriberColumns = [
  { key: 'customerid', header: 'رقم المشترك (فارغ للتوليد التلقائي)', width: 37 },
  { key: 'name', header: 'الاسم الكامل *', width: 28 },
  { key: 'phone', header: 'رقم الهاتف *', width: 22 },
  { key: 'email', header: 'البريد الإلكتروني', width: 28 },
  { key: 'address', header: 'العنوان', width: 36 },
  { key: 'idcardnumber', header: 'رقم الهوية', width: 22 },
];

export const accountColumns = [
  subscriberColumns[0],
  { key: 'username', header: 'اسم المستخدم *', width: 22 },
  { key: 'password', header: 'كلمة المرور', width: 20 },
  ...subscriberColumns.slice(1, 5),
  { key: 'area', header: 'المنطقة', width: 24 },
  { key: 'ipaddress', header: 'عنوان IP', width: 20 },
  { key: 'subscriptiontype', header: 'نوع الاشتراك (POSTPAID/PREPAID)', width: 34 },
  { key: 'expiredat', header: 'تاريخ الانتهاء (YYYY-MM-DD)', width: 30 },
  { key: 'billingday', header: 'يوم الفوترة (1-31)', width: 25 },
  { key: 'latitude', header: 'خط العرض', width: 16 },
  { key: 'longitude', header: 'خط الطول', width: 16 },
  { key: 'profilename', header: 'الباقة (اختيارية)', width: 28 },
  { key: 'routername', header: 'الراوتر (فارغ لجميع الشبكات)', width: 34 },
  { key: 'autoisolation', header: 'العزل التلقائي (true/false)', width: 32 },
  { key: 'firstinvoice', header: 'الفاتورة الأولى (none/prorate/full)', width: 38 },
  { key: 'macaddress', header: 'عنوان MAC', width: 22 },
  { key: 'comment', header: 'ملاحظات', width: 28 },
  { key: 'createdat', header: 'تاريخ التسجيل (YYYY-MM-DD)', width: 30 },
];

export function importHeaders(columns: typeof subscriberColumns) {
  return Object.fromEntries(columns.flatMap(({key, header}) =>
    [header, header.replace(/\s*(?:\*|\(.*\))$/, '')].map(label => [label.toLowerCase(), key])));
}

export function csvTemplate(columns: typeof subscriberColumns): string {
  return '\uFEFF' + columns.map(c => c.header).join(',') + '\r\n';
}

export function csvCell(value: unknown): string {
  return '"' + String(value ?? '').replace(/"/g, '""') + '"';
}

/** يحافظ على الخانات الفارغة والفواصل والأسطر داخل الحقل المقتبس. */
export function parseCsv(text: string): string[][] {
  const records: string[][] = [];
  let row: string[] = [], field = '', quoted = false, closed = false;
  const invalid = () => new Error('صيغة الاقتباس أو عدد الأعمدة في ملف CSV غير صحيح');
  const endField = () => { row.push(field.trim()); field = ''; closed = false; };
  const endRow = () => {
    endField();
    if (row.some(Boolean)) {
      if (records.length && row.length > records[0].length) throw invalid();
      records.push(row);
    }
    row = [];
  };
  for (let i = text.startsWith('\uFEFF') ? 1 : 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (c === ',') endField();
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i+1] === '\n') i++;
      endRow();
    } else if (closed) {
      if (!/\s/.test(c)) throw invalid();
    } else if (c === '"') {
      if (field.trim()) throw invalid();
      quoted = true;
    } else field += c;
  }
  if (quoted) throw invalid();
  endRow();
  return records;
}

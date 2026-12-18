// عناوين موحّدة لملف التصدير وقالب الاستيراد مع قبول عناوين الإصدارات السابقة.
const fields = [
  ['اسم الباقة', 'name', 'namapaket', 'nama'],
  ['مجموعة RADIUS', 'groupname', 'groupradius', 'group'],
  ['التحميل (Mbps)', 'download', 'downloadmbps', 'downloadspeed', 'التحميل'],
  ['الرفع (Mbps)', 'upload', 'uploadmbps', 'uploadspeed', 'الرفع'],
  ['سعر البيع', 'price', 'hargajual', 'harga'],
  ['سعر التكلفة', 'hpp', 'hargamodal'],
  ['الضريبة', 'ppn', 'ppnactive'],
  ['مدة الصلاحية', 'validity', 'validityvalue', 'masaaktif'],
  ['الوحدة', 'unit', 'satuan', 'validityunit'],
  ['الوصف', 'description', 'deskripsi'],
];
export const profileHeaders = fields.map(f => f[0]);
const simplify = (s: string) => s.trim().toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const aliases = new Map(fields.flatMap(f => f.map(h => [simplify(h), f[1]] as const)));
export function profileHeader(value: string): string {
  const key = simplify(value);
  return aliases.get(key) ?? key;
}

import { spawn } from 'node:child_process';
import path from 'node:path';
import Papa from 'papaparse';
import { ImportFormatError, voucherCredentials } from './voucher-import.ts';

export const maxFileSize = 4 * 1024 * 1024;
export type ImportCard = ReturnType<typeof voucherCredentials> & { line: number };
type Row = { line: number; cells: string[]; labelled?: boolean };
const limitError = 'قسّم الملف إلى دفعات من 2000 كرت كحد أقصى.';

function readDocument(kind: 'xlsx' | 'pdf', data: Buffer): Promise<Row[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [
      '--max-old-space-size=160', path.join(process.cwd(), 'scripts/voucher-files/read.mjs'), kind,
    ], { env: { NODE_ENV: 'production' }, timeout: 15000, killSignal: 'SIGKILL', stdio: ['pipe', 'pipe', 'ignore'] });
    const failed = () => reject(new ImportFormatError('تعذّرت معالجة الملف ضمن حدود الذاكرة أو الوقت. قسّمه أو الصق الأرقام.'));
    child.once('error', failed);
    child.stdin.once('error', failed);
    const chunks: Buffer[] = [];
    let size = 0;
    child.stdout.on('data', chunk => {
      size += chunk.length;
      if (size > 5 * 1024 ** 2) child.kill('SIGKILL');
      else chunks.push(chunk);
    });
    child.once('close', code => {
      if (code !== 0) return failed();
      try {
        const result = JSON.parse(Buffer.concat(chunks).toString());
        if (result.error) return reject(new ImportFormatError(result.error));
        if (!Array.isArray(result.rows)) return failed();
        resolve(result.rows);
      } catch { failed(); }
    });
    child.stdin.end(data);
  });
}

function readText(data: Buffer): Row[] {
  if (data.length > 1024 ** 2) throw new ImportFormatError(limitError);
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(data); }
  catch { throw new ImportFormatError('احفظ الملف بترميز UTF-8 أو الصق البيانات من Excel.'); }
  const first = text.replace(/^[\r\n]+/, '').split(/[\r\n]/, 1)[0];
  const delimiter = first.includes('\t') ? '\t' : first.includes(';') && !first.includes(',') ? ';' : ',';
  const rows: Row[] = [];
  Papa.parse<string[]>(text, { delimiter, step({ data: cells, errors }, parser) {
    if (errors.length || cells.length > 64) throw new ImportFormatError('راجع الفواصل وعلامات الاقتباس في الملف.');
    rows.push({ line: rows.length + 1, cells });
    if (rows.length > 5000) { parser.abort(); throw new ImportFormatError(limitError); }
  } });
  return rows;
}

const key = (s: string) => s.toLowerCase().replace(/[\s_.:#\-ـ\u200e\u200f]/g, '').replace(/[إأآ]/g, 'ا');
const columns = {
  code: ['code','username','user','name','login','vouchercode','cardnumber','voucher','كود','كودالكرت','الكود','الكرت','رمزالكرت','رقمالكرت','رقمالبطاقة','اسمالمستخدم','المستخدم','اليوزر','رقمالمستخدم'],
  password: ['password','pass','pwd','pin','كلمةالمرور','كلمةالسر','الرقمالسري','الباسورد'],
  mode: ['vouchertype','loginmode','نمطالدخول','نوعالكرت'],
};
function positions(header: string[]) {
  function index(options: string[]) {
    const matches = header.map((h,i) => options.includes(key(h)) ? i : -1).filter(i => i !== -1);
    if (matches.length > 1) throw new ImportFormatError('تكررت أعمدة الدخول. اترك عمودًا واحدًا لكل حقل.');
    return matches[0] ?? -1;
  }
  return { code: index(columns.code), password: index(columns.password), mode: index(columns.mode) };
}

export async function readVoucherFile(filename: string, data: Buffer, fallback: string) {
  if (!data.length || data.length > maxFileSize) throw new ImportFormatError('اختر ملفًا بحجم لا يتجاوز 4 ميغابايت.');
  const kind = path.extname(filename).slice(1).toLowerCase();
  let input: Row[];
  if (kind === 'xlsx' || kind === 'pdf') {
    if (!data.toString('ascii', 0, 5).startsWith(kind === 'pdf' ? '%PDF-' : 'PK\u0003\u0004'))
      throw new ImportFormatError('محتوى الملف لا يطابق امتداده.');
    input = await readDocument(kind, data);
  } else if (['txt','csv','tsv'].includes(kind)) input = readText(data);
  else throw new ImportFormatError('اختر Excel بصيغة XLSX أو PDF نصيًا أو CSV أو الصق البيانات.');
  const rows = input.filter(r => r.cells.some(v => v.trim()));
  if (!rows.length) throw new ImportFormatError('لم نعثر على كروت.');
  const first = rows[0].cells;
  const labelled = Boolean(rows[0].labelled);
  if (rows.some(row => Boolean(row.labelled) !== labelled))
    throw new ImportFormatError('تختلف بنية سطور PDF. انسخ عمودي الكروت وكلمات المرور إلى النموذج.');
  const indices = positions(labelled ? [] : first);
  const hasHeader = indices.code !== -1;
  if (!hasHeader && (first.length > 2 || ((!/\d/.test(first[0])) && (indices.password !== -1 || indices.mode !== -1))))
    throw new ImportFormatError('ضع عنوان «رقم الكرت» فوق عمود الأرقام و«كلمة المرور» فوق كلمات المرور.');
  if (!hasHeader) Object.assign(indices, { code: 0, password: 1, mode: -1 });
  const ignored = hasHeader ? first.length - Object.values(indices).filter(i => i >= 0).length : 0;
  const cards = new Map<string, ImportCard>();
  const repeated: number[] = [];
  for (const { line, cells } of rows.slice(hasHeader ? 1 : 0)) {
    if (kind === 'pdf' && hasHeader && JSON.stringify(cells) === JSON.stringify(first)) continue;
    if (cards.size + repeated.length >= 2000) throw new ImportFormatError(limitError);
    try {
      if (cells.length > (hasHeader ? first.length : 2) ||
          (kind === 'pdf' && hasHeader && cells.length !== first.length))
        throw new ImportFormatError('عدد الأعمدة مختلف. راجع ترتيب الحقول أو الصق الأرقام فقط.');
      const card = voucherCredentials(cells[indices.code] ?? '', cells[indices.password], cells[indices.mode], fallback);
      if (!/^[a-z0-9._@+-]+$/i.test(card.code) || /^\d+(?:\.\d+)?e[+-]?\d+$/i.test(card.code))
        throw new ImportFormatError('رقم الكرت غير واضح. استخدم أرقامًا أو حروفًا إنجليزية ونسّق الخلية كنص.');
      if (kind === 'pdf' && !hasHeader && !labelled && (!/\d/.test(card.code) || cells.length !== 1))
        throw new ImportFormatError('استخدم جدول PDF بعناوين واضحة أو الصق الأرقام يدويًا.');
      const id = card.code.toLowerCase();
      const prior = cards.get(id);
      if (prior) {
        if (prior.password !== card.password || prior.voucherType !== card.voucherType || prior.code !== card.code)
          throw new ImportFormatError('نفس الكرت في الصف ' + prior.line + ' ببيانات دخول مختلفة.');
        repeated.push(line);
      } else cards.set(id, { ...card, line });
    } catch (e) {
      if (e instanceof ImportFormatError) throw new ImportFormatError('الصف ' + line + ' — ' + e.message);
      throw e;
    }
  }
  if (!cards.size) throw new ImportFormatError('أضف أرقام الكروت تحت العناوين.');
  return { cards: [...cards.values()], repeated, ignored };
}

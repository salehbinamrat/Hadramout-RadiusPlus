// Run as a short-lived child. Never emit parser diagnostics or source data to logs.
import { stdin, stdout } from 'node:process';
import { buffer } from 'node:stream/consumers';

console.log = console.info = console.warn = console.error = () => {};
class Invalid extends Error {}
const fail = msg => { throw new Invalid(msg); };
const rows = [];
let size = 0;
function add(line, cells, labelled = false) {
  if (cells.every(v => !v.trim())) return;
  size += cells.reduce((n, v) => n + v.length, 0);
  if (rows.length >= 2100 || cells.length > 64 || size > 1_000_000) fail('حجم الجدول كبير. قسّمه إلى ملفات أصغر.');
  rows.push({ line, cells, labelled });
}

async function excel(data) {
  const { unzipSync } = await import('fflate');
  let total = 0, entries = 0;
  const names = new Set();
  unzipSync(data, { filter(entry) {
    total += entry.originalSize;
    if (++entries > 300 || total > 24 * 1024 ** 2 || names.has(entry.name) ||
        /(?:vbaProject|externalLinks|embeddings|\.bin$)/i.test(entry.name)) {
      fail('استخدم مصنف Excel صغيرًا دون وحدات ماكرو أو مرفقات أو روابط خارجية.');
    }
    names.add(entry.name);
    return false;
  } });
  if (!names.has('xl/workbook.xml')) fail('ملف Excel غير صالح.');
  const { default: ExcelJS } = await import('exceljs/dist/exceljs.min.js');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(data, { ignoreNodes: ['drawing', 'picture', 'hyperlinks', 'dataValidations'] });
  const sheets = workbook.worksheets.filter(sheet => sheet.actualRowCount);
  if (sheets.length !== 1 || sheets[0].state !== 'visible') fail('اجعل البيانات في ورقة واحدة ظاهرة في Excel.');
  const sheet = sheets[0];
  if (sheet.actualColumnCount > 64 || sheet.columnCount > 64) fail('الحد الأقصى 64 عمودًا.');
  sheet.eachRow((row, line) => {
    if (row.hidden) fail('أظهر الصفوف المخفية أولًا أو احذفها من الملف.');
    const cells = [];
    for (let i = 1; i <= sheet.columnCount; i++) {
      const cell = row.getCell(i);
      const v = cell.value;
      if (v != null && (sheet.getColumn(i).hidden || cell.isMerged)) fail('أزل الدمج وأظهر أعمدة البيانات أولًا.');
      if (v == null) cells.push('');
      else if (typeof v === 'string') cells.push(v);
      else if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v < 1e15 &&
               (!cell.numFmt || /^(?:General|@|0{1,64})$/i.test(cell.numFmt))) {
        cells.push(String(v).padStart(/^0+$/.test(cell.numFmt) ? cell.numFmt.length : 0, '0'));
      } else if (v instanceof Date || typeof v === 'boolean' || typeof v === 'number') {
        // Non-credential metadata may contain dates, usage figures, etc. Never infer credentials from them.
        cells.push('\u0000');
      } else if (v.richText) cells.push(cell.text);
      else fail('الصف ' + line + ' يحتوي صيغة أو قيمة غير مدعومة. الصق القيم كنص.');
    }
    add(line, cells);
  });
}

async function pdf(data) {
  const { getDocumentProxy } = await import('unpdf');
  const doc = await getDocumentProxy(new Uint8Array(data), {
    isEvalSupported: false, disableFontFace: true, useSystemFonts: false, stopAtErrors: true, verbosity: 0,
  });
  const layout = 'تعذّر فصل أرقام PDF بدقة. استخدم جدولًا نصيًا بعناوين أو رقمًا واحدًا في كل سطر، أو الصق الأرقام.';
  let line = 0;
  try {
    if (doc.numPages > 80) fail('قسّم PDF إلى ملفات من 80 صفحة أو أقل.');
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const { items } = await page.getTextContent();
      const words = items.filter(i => i.str?.trim());
      if (!words.length) fail('الصفحة ' + n + ' لا تحتوي نصًا قابلًا للقراءة. حوّل الصور إلى نص وراجعه أولًا.');
      if (page.rotate || words.length > 20000) fail(layout);
      words.sort((a, b) => b.transform[5] - a.transform[5]);
      const lines = [];
      for (const item of words) {
        if (Math.abs(item.transform[1]) > 0.01 || Math.abs(item.transform[2]) > 0.01) fail(layout);
        const y = item.transform[5];
        if (!lines.length || Math.abs(lines.at(-1).y - y) > 2) lines.push({ y, words: [] });
        lines.at(-1).words.push(item);
      }
      // Pair only adjacent, explicitly labelled lines within one page.
      // Never mistake a second bare number (or the next card) for a password.
      let pending = [];
      const flush = () => {
        for (const code of pending) add(++line, [code, ''], true);
        pending = [];
      };
      for (const row of lines) {
        const spans = [];
        for (const w of row.words.sort((a,b) => a.transform[4] - b.transform[4])) {
          const last = spans.at(-1);
          const gap = w.transform[4] - (last?.end ?? 0);
          if (last && gap < -1) fail(layout);
          if (last && gap < 1) {
            last.text += w.str;
            last.end = w.transform[4] + w.width;
          } else spans.push({ text: w.str, end: w.transform[4] + w.width });
        }
        const cells = spans.map(s => s.text.trim());
        const text = cells.join(' ');
        const labels = text.split(/\s+(?=(?:user(?:name)?|code|اسم المستخدم|رقم الكرت)\s*[:：])/i)
          .map(part => part.match(/^(?:user(?:name)?|code|اسم المستخدم|رقم الكرت)\s*[:：]\s*(\S+)(?:\s+(?:pass(?:word)?|كلمة المرور)\s*[:：]\s*(\S+))?$/i));
        if (labels.every(Boolean)) {
          flush();
          if (labels.every(m => m[2])) {
            for (const match of labels) add(++line, [match[1], match[2]], true);
          } else if (labels.every(m => !m[2])) pending = labels.map(m => m[1]);
          else fail(layout);
          continue;
        }
        const passwords = text.split(/\s+(?=(?:pass(?:word)?|كلمة المرور)\s*[:：])/i)
          .map(part => part.match(/^(?:pass(?:word)?|كلمة المرور)\s*[:：]\s*(\S+)$/i));
        if (passwords.every(Boolean)) {
          if (passwords.length !== pending.length) fail(layout);
          pending.forEach((code, i) => add(++line, [code, passwords[i][1]], true));
          pending = [];
          continue;
        }
        flush();
        add(++line, cells.flatMap(c => c.split(/\s{2,}|\t/)));
      }
      flush();
      page.cleanup();
    }
  } finally { await doc.loadingTask.destroy(); }
}

try {
  const data = await buffer(stdin);
  if (process.argv[2] === 'pdf') await pdf(data);
  else await excel(data);
  stdout.write(JSON.stringify({ rows }));
} catch (e) {
  stdout.write(JSON.stringify({ error: e instanceof Invalid ? e.message :
    'تعذّرت قراءة الملف. تحقق من صيغته وأزل التشفير أو الصق الأرقام.' }));
}

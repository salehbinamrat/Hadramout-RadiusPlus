export type ReportField = { label: string; value: string | number };
export type ReportRow = Record<string, unknown>;
export type ReportTable = {
  title: string;
  summary: ReportField[];
  headers: string[];
  rows: (string | number)[][];
};

async function readCairo(signal: AbortSignal) {
  const response = await fetch('/fonts/Cairo-Regular.ttf', { signal });
  if (!response.ok) throw new Error('تعذّر تحميل الخط العربي للتقرير.');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length < 4 || new DataView(bytes.buffer).getUint32(0) !== 0x00010000) throw new Error('ملف الخط العربي غير صالح.');
  let encoded = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    encoded += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(encoded);
}

/** Use the same Arabic layout for both report families. Keep Latin IDs in logical order. */
export async function saveReportPdf(table: ReportTable, filename: string, signal: AbortSignal) {
  const [{ default: jsPDF }, { default: autoTable }, font] = await Promise.all([
    import('jspdf'), import('jspdf-autotable'), readCairo(signal),
  ]);
  signal.throwIfAborted();
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
  doc.addFileToVFS('Cairo-Regular.ttf', font);
  doc.addFont('Cairo-Regular.ttf', 'Cairo', 'normal');
  doc.setFont('Cairo', 'normal');
  // Cairo maps isolated letters to their base Unicode points. jsPDF requests the
  // presentation forms instead, which otherwise drops letters such as ا and ر.
  const glyphs: Record<number, number> | undefined = doc.getFont().metadata?.cmap?.unicode?.codeMap;
  if (!glyphs) throw new Error('تعذّر قراءة حروف الخط العربي.');
  for (let code = 0xfe80; code <= 0xfef4; code++) {
    const base = String.fromCharCode(code).normalize('NFKC');
    if (!glyphs[code] && base.length === 1) glyphs[code] = glyphs[base.charCodeAt(0)];
  }
  const description = table.summary.map(({ label, value }) => label + ' ' + value).join('   |   ');
  doc.setProperties({ title: table.title, subject: description });
  doc.setFontSize(15).setTextColor(128, 0, 32).text(table.title, 285, 15, { align: 'right' });
  doc.setFontSize(9).setTextColor(33, 46, 61);
  // Isolate the value of each filter from surrounding RTL text so ISO dates,
  // card codes and operator identifiers retain their original reading order.
  let y = 24;
  for (let i = 0; i < table.summary.length; i += 3) {
    let height = 1;
    table.summary.slice(i, i + 3).forEach(({ label, value }, col) => {
      const x = 285 - 92 * col;
      const keyLines: string[] = doc.splitTextToSize(label, 32);
      const valueLines: string[] = doc.splitTextToSize(String(value), 52);
      height = Math.max(height, keyLines.length, valueLines.length);
      doc.setTextColor(108, 64, 75).text(keyLines, x, y, { align: 'right' });
      doc.setTextColor(33, 46, 61).text(valueLines, x - 36, y, { align: 'right' });
    });
    y += 4 * height + 2;
  }
  // autoTable measures every cell before drawing. Bound each pass and yield
  // between passes so a filter edit can still cancel a large report.
  const blockSize = 500;
  for (let start = 0; start < table.rows.length; start += blockSize) {
    if (start) {
      await new Promise(resolve => setTimeout(resolve, 0));
      signal.throwIfAborted();
      doc.addPage();
    }
    autoTable(doc, {
      head: [[...table.headers].reverse()],
      body: table.rows.slice(start, start + blockSize).map(row => [...row].reverse()),
      startY: start ? 14 : y + 1,
      margin: { left: 12, right: 12 },
      styles: { font: 'Cairo', fontStyle: 'normal', halign: 'right', fontSize: 8, cellPadding: 1.6 },
      headStyles: { fontStyle: 'normal', fillColor: [128, 0, 32], textColor: [255, 255, 255] },
      alternateRowStyles: { fillColor: [248, 245, 246] },
      rowPageBreak: 'avoid',
      didDrawPage: () => {
        const page = doc.getCurrentPageInfo().pageNumber;
        doc.setFont('Cairo', 'normal').setFontSize(8).text(String(page), 148, 205, { align: 'center' });
        doc.text(table.title, 285, 205, { align: 'right' });
      },
    });
  }
  signal.throwIfAborted();
  doc.save(filename + '.pdf');
}

export async function saveReportExcel(
  rows: ReportRow[], summary: ReportField[], filename: string, signal: AbortSignal,
) {
  const XLSX = await import('xlsx');
  signal.throwIfAborted();
  const wb = XLSX.utils.book_new();
  const sheet = XLSX.utils.json_to_sheet(rows);
  sheet['!cols'] = Object.keys(rows[0]).map(key => ({
    wch: Math.min(64, rows.reduce((w, row) => Math.max(w, String(row[key] ?? '').length), Math.max(12, key.length)) + 3),
  }));
  sheet['!autofilter'] = { ref: sheet['!ref']! };
  XLSX.utils.book_append_sheet(wb, sheet, 'البيانات');
  const details = XLSX.utils.aoa_to_sheet(summary.map(({ label, value }) => [label, value]));
  details['!cols'] = [{ wch: 30 }, { wch: 48 }];
  XLSX.utils.book_append_sheet(wb, details, 'نطاق التقرير');
  wb.Workbook = { Views: [{ RTL: true }] };
  signal.throwIfAborted();
  XLSX.writeFile(wb, filename + '.xlsx');
}

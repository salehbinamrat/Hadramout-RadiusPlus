import { useState } from 'react'
import { csv } from './data'
export function Reports({ title, columns, rows }: { title: string; columns: string[]; rows: unknown[][] }) {
  const [busy, set] = useState(false),
    [error, fail] = useState('')
  async function download(kind: string) {
    set(true)
    fail('')
    try {
      if (kind === 'csv') return csv([columns, ...rows])
      const controller = new AbortController()
      const { saveReportPdf, saveReportExcel } = await import('@/lib/report-export')
      const values = rows.map((row) => row.map((v) => (typeof v === 'number' ? v : String(v ?? '—'))))
      const summary = [{ label: 'عدد السجلات المعروضة', value: rows.length }]
      if (kind === 'pdf')
        await saveReportPdf(
          { title, headers: columns, rows: values, summary },
          'hadramout-antennas',
          controller.signal,
        )
      else
        await saveReportExcel(
          values.map((row) => Object.fromEntries(columns.map((k, i) => [k, row[i]]))),
          summary,
          'hadramout-antennas',
          controller.signal,
        )
    } catch {
      fail('تعذّر تصدير التقرير. تحقق من تحميل الخط والمكتبات.')
    } finally {
      set(false)
    }
  }
  if (!rows.length) return null
  return (
    <>
      {['csv', 'pdf', 'xlsx'].map((k) => (
        <button key={k} disabled={busy} onClick={() => download(k)}>
          تصدير {k.toUpperCase()}
        </button>
      ))}
      {error && <span role="alert">{error}</span>}
    </>
  )
}

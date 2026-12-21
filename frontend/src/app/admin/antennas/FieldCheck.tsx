import { useMemo, useRef, useState } from 'react'
import { labels, time, type Device, type Metric } from './data'
import { compareWithHistory, fieldMetrics, fieldRun, fieldTemplate } from './field'

function saveFile(data: unknown, name: string) {
  const a = document.createElement('a')
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  a.href = URL.createObjectURL(blob)
  a.download = 'hadramout-' + name + '.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

export function FieldCheck({
  device,
  history,
  metric,
}: {
  device: Device
  history: Metric[]
  metric: string
}) {
  const upload = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [report, setReport] = useState<ReturnType<typeof compareWithHistory>>()
  const prepared = useMemo(() => {
    try {
      return { run: fieldRun(device, history, metric) }
    } catch (error) {
      return { reason: (error as Error).message }
    }
  }, [device, history, metric])
  if (!fieldMetrics.includes(metric)) return null
  const run = prepared.run
  const signal = metric === 'signal' || metric === 'remoteSignal'
  const available = run && run.points.length >= 30
  async function verify(file: File) {
    if (!run || busy) return
    setReport(undefined)
    setBusy(true)
    setMessage('')
    try {
      if (!file.size || file.size > 128 * 1024) throw Error('اختر ملف JSON لا يتجاوز 128 KiB')
      const result = compareWithHistory(JSON.parse(await file.text()), run)
      setReport(result)
    } catch (error) {
      setMessage(error instanceof SyntaxError ? 'تعذّر قراءة ملف JSON' : (error as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <details className="ant-check">
      <summary>مقارنة ميدانية مع airOS · {labels[metric]}</summary>
      {!run ? (
        <p>{prepared.reason}</p>
      ) : (
        <div className="ant-box">
          <div className="ant-row">
            <strong>{device.name}</strong>
            <bdi dir="ltr">
              {run.header.model} · {run.header.firmware} · {run.header.build} · {run.header.role} ·{' '}
              {run.header.link}
            </bdi>
          </div>
          <div>
            <bdi>{Math.min(30, run.points.length)} / 30</bdi> قياسًا صالحًا من الفترة المعروضة
            <progress
              aria-label="القراءات الصالحة للمقارنة"
              max={30}
              value={Math.min(30, run.points.length)}
            />
            {!available && (
              <p>وسّع الفترة حتى 12 ساعة أو انتظر اكتمال القراءات من الجهاز والإصدار نفسيهما.</p>
            )}
          </div>
          <p>
            سجّل قراءات airOS بالتزامن مع النظام. نزّل آخر 30 قراءة صالحة وأدخل قيم airOS في{' '}
            <bdi>reference</bdi> مع توقيتها بالمللي ثانية منذ بداية توقيت Unix. تتم المقارنة داخل المتصفح.
          </p>
          <p>
            {signal
              ? 'أدخل الإشارة بالديسيبل ملي واط وفي الاتجاه المحدد. الحد المقبول لفرق الإشارة 2 dB وفرق الوقت ثانية واحدة.'
              : 'طابق بداية الفترة ونهايتها ومدتها والواجهة والاتجاه. أدخل النقل الفعلي بوحدة Mbps واجعل stable يساوي true فقط عند ثبات الحمل. حدّ الفرق 10%.'}
          </p>
          <div className="ant-row">
            <button
              type="button"
              className="ant-primary"
              disabled={!available || busy}
              onClick={() => saveFile(fieldTemplate(run), 'field-' + metric)}
            >
              تنزيل نموذج القياسات
            </button>
            <button type="button" disabled={!available || busy} onClick={() => upload.current?.click()}>
              {busy ? 'جارٍ التحقق…' : 'اختيار ملف المقارنة المكتمل'}
            </button>
            <input
              ref={upload}
              hidden
              aria-label="ملف المقارنة المكتمل"
              type="file"
              accept=".json,application/json"
              disabled={!available || busy}
              onChange={(e) => {
                const file = e.currentTarget.files?.[0]
                e.currentTarget.value = ''
                if (file) void verify(file)
              }}
            />
          </div>
          {message && <p role="alert">{message}</p>}
          {report && (
            <div role="status">
              <strong>
                {report.thresholdMet ? 'اجتاز حد المطابقة' : 'لم يجتز حد المطابقة'} · {report.matches} من 30
              </strong>
              <p>
                أكبر فرق{' '}
                <bdi>
                  {report.worstDifference.toFixed(2)} {report.unit}
                </bdi>{' '}
                من {time(report.firstAt)} إلى {time(report.lastAt)}
              </p>
              {report.outliers.length > 0 && (
                <details>
                  <summary>قراءات تجاوزت الحد · {report.outliers.length}</summary>
                  <ul>
                    {report.outliers.map((row) => (
                      <li key={row.index}>
                        العينة {row.index} · {time(row.actual.at)} · النظام <bdi>{row.actual.value}</bdi>{' '}
                        والمصدر <bdi>{row.reference.value}</bdi> · الفرق{' '}
                        <bdi>
                          {row.difference.toFixed(2)} {report.unit}
                        </bdi>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              <button type="button" onClick={() => saveFile(report, 'comparison-' + metric)}>
                حفظ نتيجة المقارنة
              </button>
            </div>
          )}
          <small>يلزم تطابق 29 زوجًا على الأقل لكل مؤشر. النتيجة لا تعتمد الجهاز ولا تفعّل التحكم به.</small>
        </div>
      )}
    </details>
  )
}

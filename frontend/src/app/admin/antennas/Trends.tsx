import { FieldCheck } from './FieldCheck'
import { Reports } from './Reports'
import { useState, useRef, useEffect } from 'react'
import { fmt, time, labels, type Metric, type Device, type Panel, type Send } from './data'
import { Cards } from './Fleet'
export type Period = { minutes: number; from?: string; to?: string }
const choices = [
  ['5', '5 دقائق'],
  ['15', '15 دقيقة'],
  ['60', 'ساعة'],
  ['360', '6 ساعات'],
  ['1440', '24 ساعة'],
  ['10080', '7 أيام'],
  ['43200', '30 يومًا'],
  ['0', 'مخصص'],
]
export function Trends({
  p,
  period,
  setPeriod,
  compare,
  setCompare,
  other,
}: {
  p: Panel
  period: Period
  setPeriod: (v: Period) => void
  compare: string
  setCompare: (id: string) => void
  other?: Metric[]
}) {
  const [key, choose] = useState('signal')
  const [custom, show] = useState(!period.minutes)
  const [dateError, setDateError] = useState('')
  const [cursor, move] = useState(1)
  const [zoom, scale] = useState(1)
  const history = p.history ?? []
  const fields = p.hourly
    ? ['signal', 'txMbps', 'rxMbps', 'coverage']
    : [
        'signal',
        'remoteSignal',
        'noise',
        'snr',
        'chainDiff',
        'txMbps',
        'rxMbps',
        'lanTxMbps',
        'lanRxMbps',
        'latency',
        'loss',
        'airtime',
        'retries',
        'cpu',
        'memory',
        'temperature',
      ]
  const metric = fields.includes(key) ? key : 'signal'
  const pick = (row: Metric) => (typeof row[metric] === 'number' ? (row[metric] as number) : null)
  const from = history[0]?.at,
    end = history.at(-1)?.at
  const start = end != null ? end - (end - from) / zoom : 0
  const series = [history, other ?? []].map((arr) => arr.filter((r) => r.at >= start && r.at <= end!))
  const vals = series
    .flat()
    .map(pick)
    .filter((n): n is number => n !== null)
  const min = Math.min(...vals),
    max = Math.max(...vals)
  const x = (at: number) => (500 * (at - start)) / Math.max(1, end! - start)
  const y = (n: number) => (min === max ? 80 : 150 - (140 * (n - min)) / (max - min))
  const position = start + cursor * (end! - start)
  const nearest = (rows: Metric[]) =>
    rows.reduce<Metric | undefined>(
      (a, v) => (!a || Math.abs(v.at - position) < Math.abs(a.at - position) ? v : a),
      undefined,
    )
  const combined = history.filter((r) => r.txMbps != null && r.rxMbps != null)
  const bytes = combined.reduce((s, v) => s + Number(v.txBytes) + Number(v.rxBytes), 0)
  const seconds = combined.reduce((s, v) => s + Number(v.seconds), 0)
  const peaks = combined
    .map((v) => ({ value: Number(v.peak ?? v.txMbps! + v.rxMbps!), at: Number(v.peakAt ?? v.at) }))
    .sort((a, b) => b.value - a.value)
  const sampleCount = history.reduce((s, v) => s + Number(v.samples ?? 1), 0)
  const valid = history.reduce((s, v) => s + Number(v.valid ?? (v.ssh ? 1 : 0)), 0)
  return (
    <section className="ant-box">
      <div className="ant-row">
        <h3>القياسات التاريخية</h3>
        <select
          aria-label="الفترة"
          value={custom ? 0 : period.minutes}
          onChange={(e) => {
            const minutes = Number(e.target.value)
            setDateError('')
            show(!minutes)
            if (minutes) setPeriod({ minutes })
          }}
        >
          {choices.map(([m, label]) => (
            <option key={m} value={m}>
              {label}
            </option>
          ))}
        </select>
        <select aria-label="المؤشر" value={metric} onChange={(e) => choose(e.target.value)}>
          {fields.map((k) => (
            <option key={k} value={k}>
              {labels[k] ?? 'نسبة نجاح القراءة %'}
            </option>
          ))}
        </select>
        <select aria-label="مقارنة" value={compare} onChange={(e) => setCompare(e.target.value)}>
          <option value="">بلا مقارنة</option>
          <option value="previous">الفترة السابقة</option>
          {p.overview
            .filter((n) => n.mac && n.id !== p.device?.id)
            .map((n) => (
              <option key={n.id} value={n.id}>
                {n.name}
              </option>
            ))}
        </select>
        <Reports
          columns={[
            'الوقت UTC',
            ...fields,
            'txBytes',
            'rxBytes',
            'counterStart UTC',
            'counterAt UTC',
            'interface',
            'collectedAt UTC',
          ]}
          rows={history.map((r) => [
            new Date(r.at).toISOString(),
            ...fields.map((k) => r[k]),
            r.txBytes,
            r.rxBytes,
            ...[r.counterStart, r.counterAt].map((v) =>
              typeof v === 'number' ? new Date(v).toISOString() : '',
            ),
            r.counterInterface,
            typeof r.collectedAt === 'number' ? new Date(r.collectedAt).toISOString() : '',
          ])}
          title={'القياسات · ' + p.device!.name}
        />
        <button onClick={() => window.print()}>طباعة / PDF</button>
      </div>
      {!p.hourly && p.device && p.grants.includes('diagnostics') && (
        <FieldCheck
          key={JSON.stringify([p.device.id, p.device.latest.fieldSeries, metric, period])}
          device={p.device}
          history={history}
          metric={metric}
        />
      )}
      {dateError && <p role="alert">{dateError}</p>}
      {p.hourWindow && (
        <p role="status">
          {p.hourWindow.to > p.hourWindow.from
            ? 'تغطي المجاميع الساعات الكاملة فقط من ' +
              time(p.hourWindow.from) +
              ' حتى ما قبل ' +
              time(p.hourWindow.to)
            : 'لا تشمل الفترة ساعة كاملة. لا تتوفر قراءات خام دقيقة لهذا التاريخ.'}
        </p>
      )}
      {custom && (
        <form
          className="ant-row"
          onSubmit={(e) => {
            e.preventDefault()
            const f = new FormData(e.currentTarget)
            const start = Date.parse(String(f.get('from'))),
              end = Date.parse(String(f.get('to')))
            if (!(end > start && end - start <= 120 * 86400000)) {
              setDateError('اختر نهاية بعد البداية وفترة لا تتجاوز 120 يومًا')
              return
            }
            setDateError('')
            setPeriod({ minutes: 0, from: new Date(start).toISOString(), to: new Date(end).toISOString() })
          }}
        >
          <label>
            من
            <input type="datetime-local" name="from" required />
          </label>
          <label>
            إلى
            <input type="datetime-local" name="to" required />
          </label>
          <button>عرض</button>
        </form>
      )}
      <p>
        {p.hourly ? 'تجميع بالساعات بحسب UTC' : 'عينات مباشرة'} · توقيت عدن ·{' '}
        {history.length === 2400 ? 'آخر 2400 عينة' : history.length + ' قراءة'} · الفجوات بلا تقدير
      </p>
      {vals.length ? (
        <>
          <div dir="ltr" className="ant-chart">
            <small>{fmt(max)}</small>
            <svg
              viewBox="0 0 500 160"
              preserveAspectRatio="none"
              role="img"
              aria-label="منحنى القياسات"
              onPointerMove={(e) => {
                const r = e.currentTarget.getBoundingClientRect()
                move(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)))
              }}
            >
              {[10, 80, 150].map((i) => (
                <path key={i} d={'M0 ' + i + ' H500'} stroke="currentColor" opacity=".12" />
              ))}
              {[
                ...p.alerts,
                ...p.log.filter((e) => ['SCHEDULE', 'EDIT', 'CANCEL', 'BACKUP_OK'].includes(e.code)),
              ]
                .filter(
                  (e) => e.node.id === p.device!.id && Date.parse(e.at) >= start && Date.parse(e.at) <= end!,
                )
                .map((e) => (
                  <path
                    key={e.id}
                    d={'M' + x(Date.parse(e.at)) + ' 0 v160'}
                    stroke={e.kind === 'ALERT' ? '#d75151' : e.kind === 'RECOVERY' ? '#2ca774' : '#8296af'}
                    opacity=".65"
                    strokeWidth="2"
                  >
                    <title>
                      {e.code} · {time(e.at)}
                    </title>
                  </path>
                ))}
              {series.map((rows, index) => {
                const gap = p.hourly ? 3600001 : Number(rows[0]?.interval ?? p.device!.config.poll) * 3000
                const path = rows
                  .map((r, i) => {
                    const n = pick(r)
                    return n == null
                      ? ''
                      : (i && pick(rows[i - 1]) != null && r.at - rows[i - 1].at <= gap ? 'L' : 'M') +
                          x(r.at) +
                          ' ' +
                          y(n) +
                          'l.25 0'
                  })
                  .join(' ')
                return (
                  <g key={index} stroke={index ? '#e1932f' : '#129788'}>
                    <path d={path} strokeWidth="2" fill="none" vectorEffect="non-scaling-stroke" />
                  </g>
                )
              })}
              <path d={'M' + 500 * cursor + ' 0 v160'} stroke="currentColor" strokeDasharray="3,3" />
            </svg>
            <small>{fmt(min)}</small>
          </div>
          <div className="ant-row">
            {series.map((rows, i) => {
              const r = nearest(rows)
              return (
                r && (
                  <b key={i} style={{ color: i ? '#cb801a' : '#129788' }}>
                    {i ? 'المقارنة' : 'الجهاز'} · {time(Number(r.originalAt ?? r.at))} ·{' '}
                    <bdi>{fmt(pick(r))}</bdi>
                  </b>
                )
              )
            })}
            <label>
              تكبير آخر القراءات
              <input type="range" min={1} max={10} value={zoom} onChange={(e) => scale(+e.target.value)} />
            </label>
          </div>
        </>
      ) : (
        <p>لا تتوفر قيم لهذا المؤشر ضمن الفترة.</p>
      )}
      <Cards
        values={{
          'نجاح قراءات SSH %': sampleCount ? (100 * valid) / sampleCount : null,
          'إجمالي GB': combined.length ? bytes / 1e9 : null,
          'المتوسط Mbps': seconds ? (bytes * 8) / seconds / 1e6 : null,
          'أعلى Mbps': peaks[0]?.value,
          'وقت الذروة': time(peaks[0]?.at),
          'أدنى Mbps': combined.length
            ? Math.min(...combined.map((v) => Number(v.minimum ?? v.txMbps! + v.rxMbps!)))
            : null,
        }}
      />
    </section>
  )
}
export function Alignment({
  device: d,
  p,
  send,
  busy,
}: {
  device: Device
  p: Panel
  send: Send
  busy: boolean
}) {
  const [sound, toggle] = useState(false)
  const audio = useRef<AudioContext | null>(null),
    box = useRef<HTMLDivElement>(null)
  const m = d.latest,
    signal = d.stale ? null : m.signal
  const series = (p.history ?? []).filter((v) => v.signal != null && v.at <= m.at).map((v) => v.signal!)
  useEffect(() => {
    if (sound && audio.current && signal != null) {
      const ctx = audio.current,
        o = ctx.createOscillator(),
        g = ctx.createGain()
      o.frequency.value = Math.max(200, 1400 + signal * 12)
      g.gain.value = 0.04
      o.connect(g)
      g.connect(ctx.destination)
      o.start()
      o.stop(ctx.currentTime + 0.1)
    }
  }, [m.at, signal, sound])
  useEffect(
    () => () => {
      void audio.current?.close()
    },
    [],
  )
  return (
    <section ref={box} className="ant-box ant-align">
      <h3>وضع المحاذاة المباشرة</h3>
      <p>
        {d.name} · {time(m.at)}
      </p>
      <strong dir="ltr">{fmt(signal)} dBm</strong>
      {signal != null && (
        <meter
          low={d.config.limits.weak}
          high={d.config.limits.recover}
          optimum={-30}
          min={-120}
          max={-20}
          value={signal}
        />
      )}
      <Cards
        values={{
          'Chain 0': d.stale ? null : m.chain0,
          'Chain 1': d.stale ? null : m.chain1,
          'الفرق dB': d.stale ? null : m.chainDiff,
          السابق: series.at(-2),
          'الأفضل خلال ساعة': series.length ? Math.max(...series) : null,
        }}
      />
      <div className="ant-row">
        {p.fast && p.grants.includes('monitor') && d.mac && d.state !== 'BLOCKED' ? (
          <button
            className="ant-primary"
            disabled={busy || !!d.request}
            onClick={() => send('align', { id: d.id, revision: d.revision })}
          >
            قراءة كل ثانيتين لمدة 90 ثانية
          </button>
        ) : (
          <p>القراءة السريعة غير مفعلة. دورة الخلفية {d.config.poll} ثانية.</p>
        )}
        {typeof AudioContext !== 'undefined' && (
          <button
            onClick={() => {
              audio.current ??= new AudioContext()
              void audio.current.resume()
              toggle(!sound)
            }}
          >
            {sound ? 'كتم الصوت' : 'تشغيل الصوت'}
          </button>
        )}
        <button
          onClick={() =>
            document.fullscreenElement ? document.exitFullscreen() : box.current?.requestFullscreen?.()
          }
        >
          ملء الشاشة
        </button>
      </div>
    </section>
  )
}

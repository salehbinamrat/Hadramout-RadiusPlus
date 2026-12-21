import { Reports } from './Reports'
import { useState, type ReactNode } from 'react'
import { fmt, time, totals, reasons, states, type Point, type Panel, type Send } from './data'

export function Cards({ values }: { values: Record<string, unknown> }) {
  return (
    <div className="ant-grid">
      {Object.entries(values).map(([name, v]) => (
        <div key={name}>
          <small>{name}</small>
          <bdi>{fmt(v)}</bdi>
        </div>
      ))}
    </div>
  )
}
export function Table({ columns, rows }: { columns: string[]; rows: ReactNode[][] }) {
  return rows.length ? (
    <div className="ant-scroll">
      <table>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((v, j) => (
                <td key={j}>{v ?? '—'}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : (
    <p>لا توجد سجلات ضمن الاختيار الحالي.</p>
  )
}
type Open = (id: string, tab?: string) => void
const average = (numbers: (number | null | undefined)[]) => {
  const a = numbers.filter((n): n is number => n != null)
  return a.length ? a.reduce((s, n) => s + n, 0) / a.length : null
}
function group(points: Point[], sector: boolean) {
  const result = new Map<string, Point[]>()
  for (const p of points) {
    const key = JSON.stringify([p.network, p.area, p.site, p.tower, sector ? p.sector : null])
    if (!result.has(key)) result.set(key, [])
    result.get(key)!.push(p)
  }
  return [...result.values()]
    .map((g) => {
      const first = g[0],
        counts = g.map((r) => r.count).filter((n): n is number => n != null)
      return {
        label: [first.site, first.tower, sector && first.sector].filter(Boolean).join(' / '),
        nodes: g,
        stations: counts.length ? counts.reduce((a, b) => a + b, 0) : null,
      }
    })
    .sort((a, b) => (b.stations ?? -1) - (a.stations ?? -1))
}
export function Fleet({ p, tab, open }: { p: Panel; tab: string; open: Open }) {
  const [filter, set] = useState('')
  const [order, sort] = useState('name')
  const [state, select] = useState('')
  const all = p.overview.filter((n) => !!n.mac)
  const points = all.filter(
    (n) =>
      (!state || n.state === state) &&
      [n.name, n.mac, n.site, n.tower, n.sector, n.group]
        .join(' ')
        .toLowerCase()
        .includes(filter.toLowerCase()),
  )
  const key = (n: Point) =>
    order === 'signal'
      ? n.signal
      : order === 'score'
        ? n.score
        : n.tx != null && n.rx != null
          ? -(n.tx + n.rx)
          : null
  points.sort((a, b) =>
    order === 'name' ? a.name.localeCompare(b.name, 'ar') : (key(a) ?? Infinity) - (key(b) ?? Infinity),
  )
  const towers = group(points, false),
    sectors = group(points, true),
    t = totals(all)
  const stations = all.filter((n) => n.count != null)
  const maxTraffic = (n: Point) => (n.tx != null && n.rx != null ? n.tx + n.rx : null)
  const top = all
    .filter((n) => maxTraffic(n) != null)
    .sort((a, b) => maxTraffic(b)! - maxTraffic(a)!)
    .slice(0, 5)
  const link = (n: Point) => (
    <button key={n.id} onClick={() => open(n.id)}>
      {n.name}
    </button>
  )
  const geo = points.filter((n) => n.latitude != null && n.longitude != null)
  const position = (v: number, numbers: number[]) =>
    5 + (90 * (v - Math.min(...numbers))) / (Math.max(...numbers) - Math.min(...numbers) || 1)
  const columns = [
    'الجهاز',
    'الموقع',
    'البرج',
    'القطاع',
    'الطرف المقابل',
    'الحالة',
    'الصحة',
    'dBm',
    'TX Mbps',
    'RX Mbps',
    'المحطات',
  ]
  const row = (n: Point) => [
    n.name,
    n.site,
    n.tower,
    n.sector,
    n.peer,
    states[n.state],
    n.score,
    n.signal,
    n.tx,
    n.rx,
    n.count,
  ]
  return (
    <>
      {p.limited && (
        <p role="alert">اقتصر الملخص على أول 1000 سجل. استخدم قائمة الأنتينات للبحث في البقية.</p>
      )}
      {tab === 'home' && (
        <>
          <Cards
            values={{
              'الأنتينات المكتشفة': all.length,
              'متصل بقراءة حديثة': all.filter((n) => !n.stale && n.state === 'ONLINE').length,
              'تعذّر الوصول': all.filter((n) => n.state === 'UNREACHABLE').length,
              'أعطال مفتوحة': p.active,
              'بانتظار الاستلام': p.unread,
              'فشل النسخ': p.failedBackups,
              الأبراج: group(all, false).filter((g) => g.nodes[0].tower).length,
              القطاعات: group(all, true).filter((g) => g.nodes[0].sector).length,
              'إشارة ضعيفة': all.filter((n) => n.weak).length,
              'ضوضاء مرتفعة': all.filter((n) => n.noisy).length,
              'الصحة دون 80': all.filter((n) => n.score != null && n.score < 80).length,
              'متوسط الإشارة dBm': average(all.map((n) => n.signal)),
              'استجابة ms': average(all.map((n) => n.latency)),
              المحطات: stations.length ? stations.reduce((a, b) => a + b.count!, 0) : null,
              'النقل الفعلي Mbps': t.mbps,
              'قراءات قديمة': all.filter((n) => n.stale).length,
            }}
          />
          <p>
            يحتسب الإجمالي طرفًا معتمدًا واحدًا لكل مسار نقل. المسارات المحتسبة {t.used} · المسارات المكررة
            المستبعدة {t.conflicts} · طلبات لم تثبت هويتها {p.overview.length - all.length}
          </p>
          <div className="ant-split">
            <section className="ant-box">
              <h3>
                أعلى نقل فعلي <bdi>Mbps</bdi>
              </h3>
              {!top.length && <p>يلزم قياسان صالحان متتاليان.</p>}
              {top.map((n) => (
                <div key={n.id} className="ant-bar">
                  {link(n)}
                  <meter min={0} max={maxTraffic(top[0]) || 1} value={maxTraffic(n)!} />
                  <bdi>{fmt(maxTraffic(n))}</bdi>
                </div>
              ))}
            </section>
            <section className="ant-box">
              <h3>القطاعات الأكثر اتصالًا</h3>
              <Table
                columns={['الموقع والقطاع', 'المحطات', 'الأجهزة']}
                rows={sectors
                  .filter((g) => g.stations != null && g.nodes[0].sector)
                  .slice(0, 5)
                  .map((g) => [g.label, g.stations, g.nodes.length])}
              />
            </section>
          </div>
        </>
      )}
      <section className="ant-box">
        <div className="ant-row">
          <input placeholder="بحث في المواقع والأجهزة" value={filter} onChange={(e) => set(e.target.value)} />
          <select aria-label="تصفية الحالة" value={state} onChange={(e) => select(e.target.value)}>
            <option value="">كل الحالات</option>
            {Object.entries(states).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <select aria-label="ترتيب" value={order} onChange={(e) => sort(e.target.value)}>
            <option value="name">الاسم</option>
            <option value="signal">الأضعف إشارة</option>
            <option value="traffic">الأعلى نقلًا</option>
            <option value="score">الأقل صحة</option>
          </select>
          <Reports columns={columns} rows={points.map(row)} title="حالة الأنتينات" />
        </div>
        {tab === 'map' &&
          (geo.length ? (
            <>
              <p>توزيع نسبي للإحداثيات المسجلة · الشمال لأعلى</p>
              <div className="ant-map" dir="ltr">
                {geo.map((n) => (
                  <button
                    key={n.id}
                    title={n.name + ' · ' + n.latitude + ', ' + n.longitude}
                    style={{
                      left:
                        position(
                          n.longitude!,
                          geo.map((p) => p.longitude!),
                        ) + '%',
                      bottom:
                        position(
                          n.latitude!,
                          geo.map((p) => p.latitude!),
                        ) + '%',
                    }}
                    onClick={() => open(n.id)}
                  >
                    {n.name}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <p>أضف الإحداثيات لعرض التوزيع الجغرافي.</p>
          ))}
        {['map', 'sites', 'sectors'].includes(tab) ? (
          <Table
            columns={['الموقع', 'المحطات', 'متوسط dBm', 'الأجهزة المرتبطة']}
            rows={(tab === 'sites' ? towers : sectors).map((g) => [
              g.label,
              fmt(g.stations),
              fmt(average(g.nodes.map((n) => n.signal))),
              g.nodes.map(link),
            ])}
          />
        ) : (
          <Table
            columns={columns}
            rows={points.map((n) => [
              link(n),
              ...row(n)
                .slice(1)
                .map((v) => <bdi>{fmt(v)}</bdi>),
            ])}
          />
        )}
      </section>
    </>
  )
}
export function Incidents({
  p,
  audit,
  open,
  send,
  busy,
}: {
  p: Panel
  audit: boolean
  open: Open
  send: Send
  busy: boolean
}) {
  const events = audit ? p.log : p.alerts
  const header = [
    'التاريخ',
    'الأنتينا',
    'الحدث',
    'النوع',
    audit ? 'المنفذ' : 'مدة العطل بالدقائق',
    'المستلم',
    'التكليف',
  ]
  const list = events.map((e) => [
    time(e.at),
    e.node.name,
    reasons[e.code] ?? e.code,
    (
      { ALERT: 'عطل', RECOVERY: 'تعافٍ', AUDIT: 'عملية', CHANGE: 'تغيير', SYSLOG: 'سجل الجهاز' } as Record<
        string,
        string
      >
    )[e.kind],
    audit
      ? e.actor
      : e.kind === 'ALERT'
        ? Math.floor(((e.resolved ? +new Date(e.resolved) : Date.now()) - +new Date(e.at)) / 60000)
        : null,
    e.ackBy,
    e.assigned,
  ])
  return (
    <section className="ant-box">
      <div className="ant-row">
        <h3>{audit ? 'آخر 100 عملية' : 'سجل الأعطال والتعافي'}</h3>
        <Reports columns={header} rows={list} title={audit ? 'سجل العمليات' : 'الأعطال والتعافي'} />
      </div>
      <Table
        columns={[...header, 'الإجراء']}
        rows={events.map((e, i) => [
          ...list[i],
          !e.resolved && e.kind === 'ALERT' && p.grants.includes('manage_alerts') ? (
            <form
              onSubmit={(event) => {
                event.preventDefault()
                const assign = new FormData(event.currentTarget).get('assign') || undefined
                void send('ack', { id: e.node.id, event: e.id, assign })
              }}
            >
              <input aria-label="معرّف الفني" placeholder="معرّف الفني اختياري" name="assign" />
              <button disabled={busy}>تأكيد الاستلام</button>
            </form>
          ) : !audit ? (
            <button onClick={() => open(e.node.id)}>التفاصيل</button>
          ) : null,
        ])}
      />
    </section>
  )
}

export function NetworkReport({
  report,
  days,
  change,
  open,
}: {
  report: Panel['report']
  days: string
  change: (v: string) => void
  open: Open
}) {
  const data = report?.series ?? []
  const samples = data.reduce((s, r) => s + r.attempts, 0),
    valid = data.reduce((s, r) => s + r.valid, 0)
  const max = Math.max(1, ...data.map((r) => (r.rx ?? 0) + (r.tx ?? 0)))
  const header = [
    'الساعة UTC',
    'الوارد بالبايت',
    'الصادر بالبايت',
    'قراءات ناجحة',
    'محاولات SSH',
    'مسارات متعارضة',
  ]
  const rows = data.map((r) => [new Date(r.at).toISOString(), r.rx, r.tx, r.valid, r.attempts, r.ambiguous])
  const outages = report?.outages ?? []
  return (
    <section className="ant-box">
      <div className="ant-row">
        <h3>استقرار المراقبة والنقل عبر المسارات المعتمدة</h3>
        <select value={days} aria-label="أيام التقرير" onChange={(e) => change(e.target.value)}>
          <option value="1">24 ساعة</option>
          <option value="7">7 أيام</option>
          <option value="30">30 يومًا</option>
        </select>
        <Reports title="تقرير الشبكة الساعي" columns={header} rows={rows} />
      </div>
      {report ? (
        <>
          <p>
            {time(report.start)} ← {time(report.end)} · تضم الفترة الساعة الجارية. نجاح قراءة SSH يقيس عمل
            الإدارة. عند اختلاف طرف الحساب نستبعد الساعة.
          </p>
          <Cards
            values={{
              'نجاح القراءة %': samples ? (100 * valid) / samples : null,
              'الساعات المقاسة': data.length,
              'ساعات تعارض المسارات': data.filter((r) => r.ambiguous).length,
              'أجهزة تعذر الوصول إليها': outages.length,
            }}
          />
          <p>حجم البيانات في الساعة · الوارد بالأخضر والصادر بالذهبي. مرّر فوق العمود لقراءة القيمة.</p>
          <div className="ant-timeline" dir="ltr">
            {Array.from({ length: Number(days) * 24 }, (_, i) => {
              const at = new Date(report.start).getTime() + 3600000 * i
              const r = data.find((v) => v.at === at)
              return (
                <div key={at} title={time(at) + ' · RX ' + fmt(r?.rx) + ' · TX ' + fmt(r?.tx) + ' bytes'}>
                  {r?.rx != null && r.tx != null && (
                    <>
                      <i style={{ height: (100 * r.rx) / max + '%' }} />
                      <i style={{ height: (100 * r.tx) / max + '%' }} />
                    </>
                  )}
                </div>
              )
            })}
          </div>
          <details>
            <summary>جدول القراءات الساعية</summary>
            <Table columns={header} rows={rows} />
          </details>
          <div className="ant-row">
            <h3>أكثر الأجهزة تعذرًا في الوصول</h3>
            <Reports
              title="حوادث الوصول"
              columns={['الأنتينا', 'عدد الحوادث', 'المدة بالثواني']}
              rows={outages.map((d) => [d.name, d.count, d.seconds])}
            />
          </div>
          {report.partial && <p role="alert">اقتصر التحليل على أحدث 5000 حادثة.</p>}
          <Table
            columns={['الأنتينا', 'حوادث متداخلة مع الفترة', 'مجموع دقائق التعذر']}
            rows={outages.map((d) => [
              <button onClick={() => open(d.id)}>{d.name}</button>,
              d.count,
              fmt(d.seconds / 60),
            ])}
          />
        </>
      ) : (
        <p>جارٍ حساب التقرير…</p>
      )}
    </section>
  )
}

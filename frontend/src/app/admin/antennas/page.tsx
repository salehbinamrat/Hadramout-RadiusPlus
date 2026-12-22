'use client'
import { useEffect, useState } from 'react'
import { apiAdmin } from '@/lib/api'
import { Management, Subscriptions } from './Management'
import { Editor } from './Editor'
import { Fleet, Table, Incidents, NetworkReport } from './Fleet'
import { Details } from './Details'
import { Trends, type Period } from './Trends'
import { time, states, reasons, type Metric, type Panel, type Send } from './data'
import './panel.css'

const path = '/api/antennas'
const sections = {
  home: 'لوحة المراقبة',
  all: 'جميع الأنتينات',
  new: 'إضافة أنتينا',
  sites: 'الأبراج والمواقع',
  sectors: 'القطاعات',
  links: 'الروابط اللاسلكية',
  map: 'خريطة الشبكة',
  alerts: 'الأعطال والتنبيهات',
  reports: 'التقارير والإحصائيات',
  audit: 'سجل العمليات',
  management: 'شبكة الإدارة',
}
const detail = {
  device: 'نظرة عامة',
  radio: 'مراقبة الإشارات',
  traffic: 'مراقبة النقل',
  history: 'الرسوم البيانية',
  clients: 'المحطات المتصلة',
  alignment: 'الفحص والمحاذاة',
  maintenance: 'الصيانة والجدولة',
  backup: 'النسخ الاحتياطية',
  firmware: 'التحديثات',
  edit: 'إعدادات المراقبة',
}
const permissions: Record<string, string[]> = {
  new: ['create', 'manage_credentials', 'monitor'],
  audit: ['audit'],
  clients: ['view_stations'],
  alignment: ['diagnostics'],
  maintenance: ['schedule'],
  backup: ['backup'],
  edit: ['update'],
}
export default function Antennas() {
  if (!['', 'lab', 'true', 'yes', 'on', '1'].includes((process.env.NEXT_PUBLIC_ANTENNAS_ENABLED ?? '').trim().toLowerCase())) return null
  return <Console />
}
function Console() {
  const [panel, set] = useState<Panel>()
  const [id, select] = useState(''),
    [tab, navigate] = useState('home')
  const [busy, saving] = useState(false),
    [nonce, refresh] = useState(0)
  const [message, notify] = useState(''),
    [error, fail] = useState('')
  const [q, search] = useState(''),
    [page, go] = useState(1),
    [events, move] = useState(1)
  const [days, setDays] = useState('1')
  const [period, setPeriod] = useState<Period>({ minutes: 60 })
  const [compare, against] = useState(''),
    [other, compared] = useState<Metric[]>()
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('tab') === 'alerts') navigate('alerts')
  }, [])
  const editing = tab === 'edit' || tab === 'new' || tab === 'management'
  useEffect(() => {
    let cancelled = false,
      timer: ReturnType<typeof setTimeout>
    const ctl = new AbortController()
    async function update() {
      try {
        const query = new URLSearchParams({ q, page: String(page), events: String(events) })
        if (tab === 'alerts') query.set('notifications', '1')
        if (tab === 'reports') query.set('days', days)
        if (id) {
          query.set('id', id)
          if (tab === 'history') {
            const end = new Date()
            query.set('to', period.to ?? end.toISOString())
            query.set('from', period.from ?? new Date(+end - period.minutes * 60000).toISOString())
          }
        }
        const load = () => apiAdmin<Panel>(path + '?' + query, { signal: ctl.signal, cache: 'no-store' })
        const result = await load()
        if (cancelled) return
        set((prev) => ({ ...result, overview: id ? (prev?.overview ?? []) : result.overview }))
        if (id && tab === 'history' && compare) {
          let shift = 0
          if (compare === 'previous') {
            const from = Date.parse(query.get('from')!),
              to = Date.parse(query.get('to')!)
            shift = to - from
            query.set('from', new Date(from - shift).toISOString())
            query.set('to', new Date(from).toISOString())
          } else query.set('id', compare)
          const second = await load()
          if (cancelled) return
          compared(second.history?.map((m) => ({ ...m, originalAt: m.at, at: m.at + shift })))
        }
        fail('')
      } catch (e) {
        if (cancelled) return
        fail(e instanceof Error ? e.message : 'تعذر تحميل البيانات')
        if (tab === 'history' && Number((e as { status?: number })?.status) === 400) {
          setPeriod({ minutes: 60 })
          against('')
          compared(undefined)
        }
        if (!editing || [401, 403].includes(Number((e as { status?: number })?.status))) set(undefined)
      } finally {
        if (!cancelled && !editing)
          timer = setTimeout(
            update,
            tab === 'alignment' ? 2000 : id ? 5000 : tab === 'reports' ? 120000 : 15000,
          )
      }
    }
    void update()
    return () => {
      cancelled = true
      ctl.abort()
      clearTimeout(timer)
    }
  }, [id, nonce, tab, q, page, events, period, compare, editing, days])
  function open(key: string, view = key ? 'device' : 'home') {
    if (!key) setPeriod({ minutes: 60 })
    select(key)
    navigate(view)
    notify('')
    fail('')
    against('')
    compared(undefined)
  }
  const send: Send = async (action, data) => {
    if (busy) return
    saving(true)
    try {
      const result = await apiAdmin<{
        id: string
        verified?: boolean
        changed?: string[]
        archive?: unknown
      }>(path, {
        method: 'POST',
        body: JSON.stringify({ action, data }),
      })
      if (action === 'discover' || action === 'edit') open(result.id)
      if (action === 'archive') open('', 'all')
      if (result.archive) {
        const link = document.createElement('a')
        link.href = URL.createObjectURL(
          new Blob([JSON.stringify(result.archive)], { type: 'application/json' }),
        )
        link.download = 'hadramout-antenna-' + result.id + '.encrypted.json'
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 1000)
      }
      notify(
        result.changed
          ? 'الحقول المتغيرة · ' + (result.changed.join('، ') || 'لا فرق')
          : result.verified
            ? (action === 'compatible' ? 'تطابقت النسخة مع هوية الجهاز وإصداره ورقم البناء' : 'تطابقت سلامة النسخة وهوية الجهاز')
            : ['discover', 'probe', 'align', 'backup'].includes(action)
              ? 'حُفظ الطلب في طابور المراقبة. راقب نتيجة القراءة.'
              : 'حُفظت العملية',
      )
      fail('')
      refresh((n) => n + 1)
    } catch (e) {
      fail(e instanceof Error ? e.message : 'تعذر حفظ العملية')
    } finally {
      saving(false)
    }
  }
  const p = panel,
    d = p?.device?.id === id ? p.device : undefined
  const can = (k: string) => (k !== 'management' || !!p?.management) && (permissions[k] ?? []).every((g) => p?.grants.includes(g))
  function nav(items: Record<string, string>, key = '') {
    return (
      <nav aria-label={key ? 'أقسام الأنتينا المحددة' : 'أقسام إدارة الأنتينات'}>
        {Object.entries(items)
          .filter(([k]) => can(k) && (k !== 'clients' || d?.latest.mode === 'AP'))
          .map(([k, v]) => (
            <button key={k} aria-pressed={tab === k} disabled={busy} onClick={() => open(key, k)}>
              {v}
            </button>
          ))}
      </nav>
    )
  }
  const healthy = p?.heartbeat && Date.now() - Date.parse(p.heartbeat) < 45000
  return (
    <main className="antennas" dir="rtl">
      <header>
        <div>
          <small>حضرموت راديوس بلس · الشبكات اللاسلكية</small>
          <h1>إدارة الأنتينات</h1>
        </div>
        <div>
          <b>{healthy ? '● عامل الجمع متصل' : '○ لا توجد نبضة حديثة للعامل'}</b>
          <small>{time(p?.heartbeat)}</small>
        </div>
      </header>
      {p?.backlog && p.backlog.count > 0 && (
        <div role={p.backlog.seconds >= 60 ? 'alert' : 'status'}>
          في انتظار القياس {p.backlog.count} جهاز. أقدم موعد متأخر {p.backlog.seconds} ثانية.
          {p.backlog.seconds >= 60 && ' راجع حمل الخادم وفترات المراقبة قبل إضافة أجهزة أخرى.'}
        </div>
      )}
      {p && nav(sections)}
      {p?.management && !p.management.external && !p.management.policies.length && ['home','new'].includes(tab) && (
        <div role="status">
          قبل إضافة أول أنتينا، حدّد العناوين المسموحة في شبكة الإدارة.{' '}
          <button disabled={busy} onClick={() => open('', 'management')}>إعداد الشبكة</button>
        </div>
      )}
      {error && (
        <div role="alert">
          {error} <button onClick={() => refresh((n) => n + 1)}>إعادة التحميل</button>
          {id && <button onClick={() => open('')}>العودة</button>}
        </div>
      )}
      {message && <div role="status">{message}</div>}
      {!p && !error && <p>جارٍ تحميل القراءات…</p>}
      {p && can(tab) && (
        <>
          {id ? (
            d ? (
              <>
                <div className="ant-row">
                  <h2>{d.name}</h2>
                  <b>{states[d.state]}</b>
                  <bdi>{d.address}</bdi>
                  <span>{time(d.latest.at)}</span>
                  {d.stale && <b>لا توجد قراءة حديثة</b>}
                  {d.request && <b>طلب قيد الانتظار</b>}
                </div>
                {d.latest.issue && <div role="alert">{reasons[d.latest.issue] ?? d.latest.issue}</div>}
                {nav(detail, id)}
                {tab === 'edit' ? (
                  <Editor key={d.id} panel={p} device={d} send={send} busy={busy} />
                ) : tab === 'history' ? (
                  <Trends
                    p={p}
                    period={period}
                    setPeriod={setPeriod}
                    compare={compare}
                    setCompare={(k) => {
                      against(k)
                      compared(undefined)
                    }}
                    other={other}
                  />
                ) : (
                  <Details key={id} tab={tab} open={open} p={p} send={send} busy={busy} />
                )}
              </>
            ) : (
              <p>جارٍ تحميل الأنتينا…</p>
            )
          ) : tab === 'management' ? (
            <Management p={p} send={send} busy={busy} />
          ) : tab === 'new' ? (
            <Editor panel={p} send={send} busy={busy} />
          ) : tab === 'alerts' || tab === 'audit' ? (
            <>
              {tab === 'alerts' && <Subscriptions p={p} send={send} busy={busy} />}
              <Incidents p={p} audit={tab === 'audit'} open={open} send={send} busy={busy} />
              {tab === 'alerts' && (
                <div className="ant-row">
                  <button disabled={events === 1} onClick={() => move(events - 1)}>
                    السابق
                  </button>
                  {events}
                  <button disabled={p.alerts.length < 50} onClick={() => move(events + 1)}>
                    التالي
                  </button>
                </div>
              )}
            </>
          ) : tab === 'all' ? (
            <section className="ant-box">
              <form
                className="ant-row"
                onSubmit={(e) => {
                  e.preventDefault()
                  go(1)
                  search(String(new FormData(e.currentTarget).get('q')).trim())
                }}
              >
                <input name="q" placeholder="الاسم أو العنوان أو MAC" defaultValue={q} maxLength={100} />
                <button>بحث</button>
                <button type="button" disabled={page === 1} onClick={() => go(page - 1)}>
                  السابق
                </button>
                {page}
                <button type="button" disabled={p.total <= page * 100} onClick={() => go(page + 1)}>
                  التالي
                </button>
              </form>
              <Table
                columns={['الاسم', 'العنوان', 'الموديل', 'الحالة', 'آخر نجاح', 'الموقع', 'الإصدار']}
                rows={p.nodes.map((n) => [
                  <button onClick={() => open(n.id)}>{n.name}</button>,
                  n.address,
                  n.identity?.model,
                  states[n.state],
                  time(n.lastSeen),
                  n.config.site,
                  n.identity?.firmware,
                ])}
              />
            </section>
          ) : (
            <>
              {tab === 'reports' && (
                <NetworkReport
                  report={p.report}
                  days={days}
                  change={(value) => {
                    setDays(value)
                    set({ ...p, report: undefined })
                  }}
                  open={open}
                />
              )}
              <Fleet key={tab} p={p} tab={tab} open={open} />
            </>
          )}
        </>
      )}
    </main>
  )
}

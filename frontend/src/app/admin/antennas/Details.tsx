import { Native } from './Native'
import { Reports } from './Reports'
import { useState } from 'react'
import { fmt, time, reasons, states, labels, type Panel, type Send } from './data'
import { Cards, Table } from './Fleet'
import { Alignment } from './Trends'
const tips: Record<string, string> = {
  WEAK: 'قارن الطرفين وافحص خط النظر والمحاذاة.',
  SNR: 'راجع الضوضاء والإشارة معًا وافحص العوائق.',
  CHAINS: 'افحص استقطاب الأنتينا وتوجيهها.',
  BUSY: 'راجع توزيع المحطات وإشغال القناة.',
  NOISE: 'قارن الضوضاء في ساعات مختلفة.',
  ETHERNET: 'تحقق من الكابل وتفاوض المنفذ.',
  LINK: 'تحقق من طرفي الكابل ومنفذ السويتش.',
  CAPACITY: 'راجع إشغال القناة وإعادة الإرسال.',
  HEAT: 'تحقق من التهوية والحرارة المحيطة.',
  LOSS: 'قارن فقد الحزم بمسار الإدارة قبل تشخيص الرابط.',
  RESTARTS: 'راجع سجلات إعادة التشغيل ومصدر الطاقة.',
}
export function Details({
  p,
  tab,
  send,
  busy,
  open,
}: {
  p: Panel
  tab: string
  send: Send
  busy: boolean
  open: (id: string, tab?: string) => void
}) {
  const d = p.device!,
    m = d.latest,
    c = d.config
  const pair = { id: d.id, revision: d.revision }
  const [q, set] = useState(''),
    [sort, order] = useState('signal')
  const can = (name: string) => p.grants.includes(name)
  const available = can('monitor') && d.state !== 'BLOCKED'
  if (tab === 'alignment') return <Alignment p={p} device={d} send={send} busy={busy} />
  if (tab === 'backup') {
    const list = p.snapshots ?? []
    return (
      <section className="ant-box">
        <h3>نسخ مشفّرة · آخر {c.retain}</h3>
        {available && d.mac && (
          <button disabled={busy || !!d.request} onClick={() => send('backup', pair)}>
            نسخ إعدادات الجهاز الآن
          </button>
        )}
        <p>
          يمكن التحقق من سلامة أرشيف الجهاز وتنزيله مشفّرًا بعد تغيّر الإصدار. لا يعني ذلك أهليته للاستعادة.
          تتم الاستعادة من ملف airOS الأصلي. احتفظ به منفصلًا عن هذا الأرشيف.
        </p>
        {can('restore') && <button onClick={() => open(d.id, 'firmware')}>إدارة الاستعادة عبر airOS</button>}
        {list.length > 1 && (
          <form
            className="ant-row"
            onSubmit={(e) => {
              e.preventDefault()
              void send('compare', { id: d.id, ...Object.fromEntries(new FormData(e.currentTarget)) })
            }}
          >
            {['left', 'right'].map((k, i) => (
              <select key={k} name={k} defaultValue={list[i].id}>
                {list.map((v) => (
                  <option key={v.id} value={v.id}>
                    {time(v.at)}
                  </option>
                ))}
              </select>
            ))}
            <button disabled={busy}>مقارنة أسماء الحقول</button>
          </form>
        )}
        <Table
          columns={[
            'الوقت',
            'المنفذ',
            'إصدار النسخة',
            'SHA-256',
            'التحقق',
            ...(can('restore') ? ['الجهاز والإصدار'] : []),
            ...(can('manage_credentials') ? ['التنزيل'] : []),
          ]}
          rows={list.map((s) => [
            time(s.at),
            s.actor,
            [s.identity?.firmware, s.identity?.build].filter(Boolean).join(' · ') || '—',
            <code>{s.digest}</code>,
            <button disabled={busy} onClick={() => send('verify', { id: d.id, snapshot: s.id })}>
              فحص السلامة
            </button>,
            ...(can('restore') ? [
              <button disabled={busy} onClick={() => send('compatible', { id: d.id, snapshot: s.id })}>مطابقة النسخة</button>,
            ] : []),
            ...(can('manage_credentials')
              ? [
                  <button disabled={busy} onClick={() => send('download', { id: d.id, snapshot: s.id })}>
                    تنزيل مشفّر
                  </button>,
                ]
              : []),
          ])}
        />
      </section>
    )
  }
  if (tab === 'maintenance')
    return (
      <section className="ant-box">
        <h3>نافذة صيانة</h3>
        <p>تُعلّق الإشعارات ويستمر الجمع خلال النافذة. لن تتغير إعدادات الجهاز.</p>
        {d.maintenanceFrom && (
          <p>
            {time(d.maintenanceFrom)} ← {time(d.maintenanceTo)}{' '}
            <button disabled={busy} onClick={() => send('cancel', pair)}>
              إلغاء النافذة
            </button>
          </p>
        )}
        <form
          className="ant-row"
          onSubmit={(e) => {
            e.preventDefault()
            const f = new FormData(e.currentTarget)
            void send('schedule', {
              ...pair,
              from: new Date(String(f.get('from'))).toISOString(),
              to: new Date(String(f.get('to'))).toISOString(),
            })
          }}
        >
          <label>
            البداية بالتوقيت المحلي
            <input type="datetime-local" name="from" required />
          </label>
          <label>
            النهاية خلال أسبوع
            <input type="datetime-local" name="to" required />
          </label>
          <button disabled={busy}>حفظ الموعد</button>
        </form>
      </section>
    )
  if (tab === 'clients') {
    const keys = [
      'model',
      'ip',
      'signal',
      'remoteSignal',
      'noise',
      'chain0',
      'chain1',
      'snr',
      'quality',
      'txMbps',
      'rxMbps',
      'txRate',
      'rxRate',
      'capacity',
      'uptime',
      'distance',
      'airtime',
      'retries',
    ]
    const list = (m.stations ?? [])
      .filter((s) => (s.mac + ' ' + s.name + ' ' + s.ip).toLowerCase().includes(q.toLowerCase()))
      .sort((a, b) =>
        sort === 'name'
          ? a.name.localeCompare(b.name)
          : sort === 'traffic'
            ? Number(b.txMbps ?? -1) +
              Number(b.rxMbps ?? -1) -
              Number(a.txMbps ?? -1) -
              Number(a.rxMbps ?? -1)
            : sort === 'airtime'
              ? Number(b.airtime ?? -1) - Number(a.airtime ?? -1)
              : Number(a.signal ?? 0) - Number(b.signal ?? 0),
      )
    const rows = list.map((s) => [s.name, s.mac, ...keys.map((k) => s[k])])
    const header = ['المحطة', 'MAC', ...keys.map((k) => labels[k] ?? k)]
    return (
      <section className="ant-box">
        <h3>المحطات المتصلة · {time(m.at)}</h3>
        {!m.stations ? (
          <p>لم تُقرأ قائمة محطات صالحة من نقطة الوصول.</p>
        ) : (
          <>
            <div className="ant-row">
              <input value={q} placeholder="اسم أو MAC أو IP" onChange={(e) => set(e.target.value)} />
              <select value={sort} onChange={(e) => order(e.target.value)}>
                <option value="signal">الأضعف</option>
                <option value="traffic">الأعلى نقلًا</option>
                <option value="airtime">إشغال وقت البث</option>
                <option value="name">الاسم</option>
              </select>
              <Reports columns={header} rows={rows} title={'المحطات المتصلة · ' + d.name} />
            </div>
            <Table
              columns={header}
              rows={list.map((s, i) => {
                const found = p.overview.find(
                  (n) => n.mac === s.mac && n.network === d.routerId && n.area === d.areaId && n.id !== d.id,
                )
                return [
                  found ? <button onClick={() => open(found.id)}>{found.name}</button> : s.name,
                  ...rows[i].slice(1).map((v) => fmt(v)),
                ]
              })}
            />
          </>
        )}
      </section>
    )
  }
  if (tab === 'firmware')
    return (
      <section className="ant-box">
        <h3>التوافق والتحديثات</h3>
        <Cards
          values={{
            الموديل: d.identity?.model,
            العائلة: d.identity?.family,
            الإصدار: d.identity?.firmware,
            البناء: d.identity?.build,
          }}
        />
        <Native key={[d.id, d.revision, d.mac, d.identity?.build, p.snapshots?.[0]?.id].join(':')} p={p} send={send} busy={busy} />
      </section>
    )
  const fields =
    tab === 'radio'
      ? [
          'signal',
          'remoteSignal',
          'chain0',
          'chain1',
          'chainDiff',
          'noise',
          'snr',
          'cinr',
          'ccq',
          'mcs',
          'txPower',
          'frequency',
          'channelWidth',
          'distance',
          'airtime',
          'quality',
          'capacity',
          'txLatency',
          'wirelessUptime',
          'retries',
          'errors',
          'snmpSignal',
          'snmpNoise',
        ]
      : tab === 'traffic'
        ? [
            'txMbps',
            'rxMbps',
            'txRate',
            'rxRate',
            'downloadCapacity',
            'uploadCapacity',
            'txBytes',
            'rxBytes',
            'lanTxMbps',
            'lanRxMbps',
            'loss',
            'retries',
          ]
        : [
            'mode',
            'ssid',
            'uptime',
            'wirelessUptime',
            'cpu',
            'memory',
            'temperature',
            'ethernetUp',
            'ethernetMbps',
            'count',
            'ssh',
            'snmp',
            'https',
            'reach',
            'latency',
            'loss',
          ]
  return (
    <>
      {tab === 'device' && (
        <section className="ant-box">
          <Cards
            values={{
              الحالة: states[d.state],
              الطراز: d.identity?.model,
              الإصدار: d.identity?.firmware,
              IP: d.address,
              MAC: d.mac,
              الموقع: c.site,
              البرج: c.tower,
              القطاع: c.sector,
              'الطرف المقابل': c.peer,
              'آخر قراءة ناجحة': time(d.lastSeen),
              'آخر نسخة': time(d.lastBackup),
              'الصحة من 100': d.health.score,
            }}
          />
          <p>{c.notes}</p>
          {!d.stale &&
            p.diagnostics?.map((item) => (
              <article key={item.finding}>
                <h3>{item.finding}</h3>
                <bdi>{item.evidence}</bdi> · الثقة {item.confidence} · {time(item.at)}
                <p>{item.action}</p>
              </article>
            ))}
          {d.health.reasons.map((k) => (
            <p key={k}>
              <b>{reasons[k] ?? k}</b> · {tips[k] ?? 'قارن القياس بحد التنبيه في إعدادات المراقبة.'}
            </p>
          ))}
          <div className="ant-row">
            {available && (
              <button
                className="ant-primary"
                disabled={busy || !!d.request}
                onClick={() => send('probe', pair)}
              >
                اختبار الاتصال واكتشاف الإمكانيات
              </button>
            )}
            {['configure', 'firmware', 'restore', 'reboot'].some(can) && (
              <button onClick={() => open(d.id, 'firmware')}>إدارة الجهاز عبر airOS</button>
            )}
            {can('delete') && (
              <button
                disabled={busy}
                onClick={() => {
                  if (window.confirm('أرشفة سجل الأنتينا ومسح اعتماد المراقبة دون تغيير الجهاز؟'))
                    void send('archive', pair)
                }}
              >
                أرشفة السجل
              </button>
            )}
          </div>
        </section>
      )}
      <section className="ant-box">
        <p>علامة «—» تعني أن القياس غير متاح. تظهر آخر قراءة مع وقتها.</p>
        <Cards values={Object.fromEntries(fields.map((k) => [labels[k], m[k]]))} />
        {tab === 'device' && (
          <>
            <h3>نتيجة الاكتشاف</h3>
            <p>
              {d.mac ? 'تطابقت هوية الجهاز عند آخر قراءة ناجحة.' : 'بانتظار إثبات الهوية.'}{' '}
              {m.capabilities?.traffic ? 'رُصد عدّاد لاسلكي.' : 'لا يتوفر عدّاد لاسلكي مثبت.'}{' '}
              {m.capabilities?.stations ? 'نجحت قراءة المحطات.' : 'لم تثبت قراءة المحطات.'}{' '}
              {d.lastBackup ? 'سُجّلت نسخة للإعدادات.' : 'لم تُحفظ نسخة بعد.'}
            </p>
          </>
        )}
      </section>
    </>
  )
}

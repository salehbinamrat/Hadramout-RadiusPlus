import { useState } from 'react'
import type { Panel, Send } from './data'

const ports = { ssh: 22, https: 443, snmp: 161 }
const entries = (value: FormDataEntryValue | null) =>
  String(value ?? '')
    .split(/[,،\s]+/)
    .filter(Boolean)

export function Management({ p, send, busy }: { p: Panel; send: Send; busy: boolean }) {
  const [chosen, choose] = useState('')
  const routerId = p.networks.find((n) => n.id === chosen)?.id ?? p.networks[0]?.id
  const list = p.management
  if (!list) return null
  if (list.external)
    return (
      <section className="ant-box">
        يدير الخادم عناوين الإدارة ومنافذها عبر <bdi>ANTENNA_MANAGEMENT_NETWORKS</bdi>. تسري قواعده على كل
        عملية اتصال.
      </section>
    )
  if (!p.networks.length)
    return (
      <section className="ant-box">أضف شبكة نشطة أولًا من قسم الشبكات لتحديد مسار إدارة الأنتينات.</section>
    )
  const saved = list.policies.find((entry) => entry.routerId === routerId)
  const policy = saved?.policy
  const revision = saved?.revision ?? null
  return (
    <section className="ant-box">
      <h2>شبكة إدارة الأنتينات</h2>
      <p>
        حدّد عناوين الأنتينات التي يستطيع الخادم الاتصال بها في كل شبكة. لا يغيّر الحفظ إعدادات الراوتر أو
        الأجهزة.
      </p>
      <div className="ant-fields">
        <label>
          الشبكة
          <select value={routerId} disabled={busy} onChange={(e) => choose(e.target.value)}>
            {p.networks.map((n) => (
              <option key={n.id} value={n.id}>
                {n.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {saved && !policy && <div role="alert">تعذّر قراءة القاعدة المحفوظة. صحّحها قبل الاتصال.</div>}
      <form
        key={routerId + ':' + revision}
        onSubmit={(e) => {
          e.preventDefault()
          const data = new FormData(e.currentTarget)
          const values = (service: string) => entries(data.get(service)).map(Number)
          if (saved && !window.confirm('تطبيق القاعدة الجديدة على الأنتينات المسجّلة في هذه الشبكة؟')) return
          void send('management', {
            routerId,
            revision,
            policy: {
              cidrs: entries(data.get('cidrs')),
              ssh: values('ssh'),
              https: values('https'),
              snmp: values('snmp'),
              isolatedV2: data.has('isolatedV2'),
            },
          })
        }}
      >
        <div className="ant-fields">
          <label>
            عناوين الإدارة المسموحة
            <textarea
              name="cidrs"
              dir="ltr"
              rows={3}
              required
              maxLength={140}
              placeholder="192.168.50.12/32"
              defaultValue={policy?.cidrs.join('\n')}
            />
          </label>
          <p>
            أدخل حتى ستة نطاقات خاصة، كل نطاق في سطر. استخدم <bdi>/32</bdi> لجهاز واحد أو شبكة محددة من{' '}
            <bdi>/24</bdi> إلى <bdi>/31</bdi>. استبعد عناوين الخادم والراوترات.
          </p>
        </div>
        <div className="ant-fields">
          {Object.entries(ports).map(([name, port]) => (
            <label key={name}>
              منافذ {name.toUpperCase()}
              <input
                name={name}
                dir="ltr"
                required={name === 'ssh'}
                pattern="[0-9]{1,5}([,، ]+[0-9]{1,5})?"
                defaultValue={policy ? policy[name as keyof typeof ports].join(', ') : port}
              />
            </label>
          ))}
        </div>
        <p>
          يكفي SSH وحده للمراقبة. حدّد منفذًا أو منفذين لكل خدمة وافصل بينهما بفاصلة. اترك الحقل الاختياري
          فارغًا لمنع استخدام الخدمة في هذه الشبكة.
        </p>
        <div className="ant-fields">
          <label>
            <input type="checkbox" name="isolatedV2" defaultChecked={policy?.isolatedV2} />
            السماح بـ SNMP v2c داخل شبكة إدارة معزولة فقط
          </label>
        </div>
        <div className="ant-row">
          <button disabled={busy} className="ant-primary">
            حفظ شبكة الإدارة
          </button>
          {saved && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (
                  window.confirm(
                    'إزالة السماح بالاتصالات التالية في هذه الشبكة؟ ستبقى الأجهزة وسجلاتها محفوظة.',
                  )
                )
                  void send('management', { routerId, revision, policy: null })
              }}
            >
              إزالة السماح
            </button>
          )}
        </div>
      </form>
    </section>
  )
}

export function Subscriptions({ p, send, busy }: { p: Panel; send: Send; busy: boolean }) {
  const [chosen, choose] = useState('')
  const routerId = p.networks.find((n) => n.id === chosen)?.id ?? p.networks[0]?.id
  const panel = p.subscriptions
  if (!routerId || !panel) return null
  const subscribed = panel.networks.includes(routerId)
  return (
    <section className="ant-box">
      <h3>إشعارات الأنتينات لحسابي</h3>
      {panel.external ? (
        <p>يدير الخادم قائمة المستلمين.</p>
      ) : (
        <>
          <p>
            فعّل الإشعارات الفورية من القائمة الجانبية على هذا الجهاز، ثم اختر الشبكات التي تود تلقّي
            تنبيهاتها.
          </p>
          <div className="ant-row">
            <select aria-label="شبكة التنبيهات" value={routerId} onChange={(e) => choose(e.target.value)}>
              {p.networks.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name}
                </option>
              ))}
            </select>
            <button disabled={busy} onClick={() => send('subscribe', { routerId, subscribed: !subscribed })}>
              {subscribed ? 'إلغاء اشتراكي لهذه الشبكة' : 'الاشتراك بتنبيهات الشبكة'}
            </button>
          </div>
        </>
      )}
    </section>
  )
}

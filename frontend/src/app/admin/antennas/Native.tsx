import { useEffect, useState } from 'react'
import { apiAdmin } from '@/lib/api'
import { time, type Panel, type Send } from './data'

const operations = {
  configure: 'تعديل إعدادات الجهاز',
  reboot: 'إعادة التشغيل',
  restore: 'استعادة نسخة airOS الأصلية',
  firmware: 'تحديث البرنامج الثابت',
}

export function Native({ p, send, busy }: { p: Panel; send: Send; busy: boolean }) {
  const d = p.device!
  const copy = p.snapshots?.[0]
  const [waiting, wait] = useState(false)
  const [link, setLink] = useState('')
  const [error, setError] = useState('')
  const allowed = Object.entries(operations).filter(([key]) => p.grants.includes(key))
  const pair = { id: d.id, revision: d.revision }
  useEffect(() => {
    if (!link) return
    const timer = setTimeout(() => setLink(''), 60000)
    return () => clearTimeout(timer)
  }, [link])
  if (!allowed.length) return null
  if (!p.grants.includes('backup') || !p.grants.includes('monitor'))
    return <p>تحتاج إدارة الجهاز إلى صلاحيتي المراقبة والنسخ الاحتياطي.</p>
  const ready =
    d.config.https &&
    d.state === 'ONLINE' &&
    d.latest.ssh &&
    !d.stale &&
    d.mac &&
    d.identity?.build &&
    d.latest.verifiedWebPort === d.config.httpsPort &&
    copy &&
    Date.now() - Date.parse(copy.at) <= 900000
  return (
    <>
      <h3>إدارة الجهاز عبر airOS</h3>
      <p>
        تُنفّذ التغييرات من واجهة الجهاز بحسابك على الأنتينا. يتطلب فتحها اتصالًا بشبكة الإدارة وشهادة HTTPS
        موثوقة لعنوان الجهاز.
      </p>
      <p>
        آخر اتصال ناجح {time(d.lastSeen)} · آخر نسخة {time(copy?.at)}
      </p>
      <div className="ant-row">
        <button
          disabled={waiting || busy || !!d.request || d.state === 'BLOCKED'}
          onClick={() => send('probe', pair)}
        >
          إعادة فحص الاتصال والإصدار
        </button>
        {d.mac && d.state !== 'BLOCKED' && (
          <button disabled={waiting || busy || !!d.request} onClick={() => send('backup', pair)}>
            إنشاء نسخة قبل الصيانة
          </button>
        )}
      </div>
      {!d.config.https ? (
        <p>اختر HTTPS من إعدادات المراقبة وحدّد المنفذ المعتمد، ثم أعد الفحص. تبقى مراقبة SSH مستقلة.</p>
      ) : !ready ? (
        <p>
          يلزم تحقق حديث من هوية الجهاز وبنائه وشهادة HTTPS ونسخة خلال 15 دقيقة. راجع نتيجة الفحص والنسخ قبل
          المتابعة.
        </p>
      ) : (
        <form
          onChange={() => {
            setLink('')
            setError('')
          }}
          onSubmit={async (e) => {
            e.preventDefault()
            const op = new FormData(e.currentTarget).get('operation')
            setError('')
            setLink('')
            wait(true)
            try {
              const result = await apiAdmin<{ id: string; url: string }>('/api/antennas', {
                method: 'POST',
                body: JSON.stringify({
                  action: 'native',
                  data: { ...pair, operation: op, snapshot: copy!.id, mac: d.mac, recoveryConfirmed: true },
                }),
              })
              const expected = new URL('https://' + d.address + ':' + d.config.httpsPort).href
              if (result.id !== d.id || result.url !== expected) throw Error('عنوان الجهاز غير مطابق')
              setLink(expected)
            } catch (e) {
              setError(e instanceof Error ? e.message : 'تعذّر التحقق من الجهاز')
            } finally {
              wait(false)
            }
          }}
        >
          <div className="ant-fields">
            <label>
              العملية المطلوبة
              <select disabled={waiting} name="operation">
                {allowed.map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p>
            احتفظ بنسخة أصلية من airOS للاستعادة. ملف حضرموت المشفّر مخصّص للأرشفة والمقارنة ولا يصلح للرفع
            إلى الجهاز.
          </p>
          <div className="ant-fields">
            <label>
              <input type="checkbox" required disabled={waiting} name="recovery" />
              تحققت من توافق العملية مع هذا الموديل والإصدار، ولدي نسخة أصلية قابلة للاستعادة ومسار استرداد
              مجرّب.
            </label>
          </div>
          <button className="ant-primary" disabled={waiting || busy || !!d.request}>
            فحص النسخة وتجهيز رابط الجهاز
          </button>
          {error && <div role="alert">{error}</div>}
          {link && (
            <div role="status">
              <a href={link} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
                فتح واجهة airOS على <bdi>{d.address}</bdi> ↗
              </a>
              <p>
                سُجّل فحص ما قبل الصيانة فقط. تأكد من هوية الجهاز داخل airOS ثم نفّذ العملية. بعد العودة أعد
                فحص الاتصال والإصدار هنا.
              </p>
            </div>
          )}
        </form>
      )}
    </>
  )
}

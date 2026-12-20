'use client'
import { useState, type FormEvent } from 'react'
import { type Panel, type Device, type Send } from './data'
const limits: Record<string, [string, number]> = {
  down: ['إخفاقات الوصول للتأكيد', 3],
  up: ['نجاحات العودة', 2],
  weak: ['ضعف الإشارة dBm', -75],
  recover: ['تعافي الإشارة dBm', -70],
  drop: ['هبوط dB', 8],
  noise: ['الضوضاء dBm', -85],
  chain: ['تفاوت السلاسل dB', 5],
  snr: ['حد SNR', 15],
  airtime: ['وقت البث %', 85],
  loss: ['فقد الحزم %', 5],
  latency: ['الاستجابة ms', 100],
  restarts: ['إقلاعات في الساعة', 3],
  capacity: ['حد التنزيل Mbps، صفر لتعطيله', 0],
  cpu: ['المعالج %', 90],
  memory: ['الذاكرة %', 90],
  heat: ['الحرارة °C', 80],
  minEthernet: ['سرعة المنفذ Mbps', 100],
}
export function Editor({
  panel,
  device: d,
  send,
  busy,
}: {
  panel: Panel
  device?: Device
  send: Send
  busy: boolean
}) {
  const c = d?.config,
    can = (s: string) => panel.grants.includes(s)
  const managesAlerts = can('manage_alerts')
  const [key, setKey] = useState(false),
    [rotate, setRotate] = useState(!d),
    [snmp, setSnmp] = useState(c?.snmp ?? 'off')
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const v = (k: string) => String(f.get(k) ?? '').trim(),
      num = (k: string) => Number(v(k))
    const config = {
      site: v('site'),
      tower: v('tower'),
      sector: v('sector'),
      peer: v('peer'),
      notes: v('notes'),
      link: v('link'),
      group: v('group'),
      latitude: v('latitude') ? num('latitude') : null,
      longitude: v('longitude') ? num('longitude') : null,
      countTraffic: can('configure') ? f.has('countTraffic') : c?.countTraffic,
      trafficGroup: v('trafficGroup'),
      port: num('port'),
      https: can('manage_credentials') ? f.has('https') : c?.https,
      httpsPort: num('httpsPort'),
      ping: d && !managesAlerts ? c?.ping : f.has('ping'),
      alerts: managesAlerts ? f.has('alerts') : (c?.alerts ?? true),
      snmp,
      ifIndex: num('ifIndex'),
      snmpPort: num('snmpPort'),
      poll: num('poll'),
      reach: num('reach'),
      backup: v('backup') || c?.backup,
      retain: num('retain'),
      limits: Object.fromEntries(Object.keys(limits).map((k) => [k, num(k)])),
    }
    const credentials = rotate
      ? {
          username: v('username'),
          ...(key
            ? { privateKey: String(f.get('privateKey')), passphrase: f.get('passphrase') || undefined }
            : { password: f.get('password') }),
          ...(snmp === 'v3'
            ? { snmpUser: v('snmpUser'), auth: f.get('auth'), privacy: f.get('privacy') }
            : snmp === 'v2c'
              ? { community: f.get('community') }
              : {}),
        }
      : undefined
    const replaceArchived = !d && f.has('replaceArchived')
    if (
      replaceArchived &&
      !window.confirm('تأكيد إنشاء سجل جديد ببصمة موثوقة مستقلة مع إبقاء التاريخ والنسخ في السجل المؤرشف؟')
    )
      return
    await send(d ? 'edit' : 'discover', {
      name: v('name'),
      config,
      credentials,
      ...(rotate ? { fingerprint: v('fingerprint') } : {}),
      ...(d
        ? { id: d.id, revision: d.revision }
        : { routerId: v('routerId'), areaId: v('areaId'), host: v('host'), replaceArchived }),
    })
  }
  return (
    <form className="ant-box" onSubmit={submit} autoComplete="off">
      <h2>{d ? 'تعديل بيانات المراقبة' : 'إضافة أنتينا من Ubiquiti'}</h2>
      <p>
        ستُقرأ الهوية والموديل والإصدار ووضع التشغيل من الجهاز. استخدم حساب قراءة مخصصًا وبصمة موثوقة مسبقًا.
      </p>
      <div className="ant-fields">
        <label>
          اسم الأنتينا
          <input required name="name" defaultValue={d?.name} maxLength={100} />
        </label>
        {!d && (
          <>
            <label>
              الشبكة المصرح بها
              <select name="routerId" required defaultValue="">
                <option value="">اختر الشبكة</option>
                {panel.networks.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              المنطقة
              <select name="areaId" required defaultValue="">
                <option value="">اختر المنطقة</option>
                {panel.locations.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              عنوان الإدارة IPv4 أو DNS
              <input dir="ltr" required name="host" />
            </label>
            {can('delete') && (
              <label>
                <input type="checkbox" name="replaceArchived" /> إعادة استخدام عنوان أو بصمة سجل مؤرشف ضمن نفس
                الشبكة والمنطقة
              </label>
            )}
          </>
        )}
        <label>
          الموقع
          <input name="site" readOnly={!!d && !managesAlerts} required defaultValue={c?.site} />
        </label>
        <label>
          البرج
          <input name="tower" readOnly={!!d && !managesAlerts} defaultValue={c?.tower} />
        </label>
        <label>
          القطاع
          <input name="sector" readOnly={!!d && !managesAlerts} defaultValue={c?.sector} />
        </label>
        <label>
          المجموعة
          <input name="group" defaultValue={c?.group} />
        </label>
        <label>
          نوع الرابط
          <select name="link" defaultValue={c?.link ?? 'unknown'}>
            <option value="unknown">غير محدد</option>
            <option>PtP</option>
            <option>PtMP</option>
          </select>
        </label>
        <label>
          الطرف المقابل
          <input name="peer" defaultValue={c?.peer} />
        </label>
        <label>
          خط العرض
          <input
            dir="ltr"
            name="latitude"
            type="number"
            step="any"
            min="-90"
            max="90"
            defaultValue={c?.latitude ?? ''}
          />
        </label>
        <label>
          خط الطول
          <input
            dir="ltr"
            name="longitude"
            type="number"
            step="any"
            min="-180"
            max="180"
            defaultValue={c?.longitude ?? ''}
          />
        </label>
        <label>
          ملاحظات
          <input name="notes" maxLength={500} defaultValue={c?.notes} />
        </label>
      </div>
      <h3>اتصال SSH</h3>
      {d && can('manage_credentials') && can('monitor') && (
        <label>
          <input type="checkbox" checked={rotate} onChange={(e) => setRotate(e.target.checked)} /> تجديد
          الاعتماد وإعادة اختبار الهوية
        </label>
      )}
      <div className="ant-fields">
        <label>
          منفذ SSH
          <input
            type="number"
            min={1}
            max={65535}
            required
            name="port"
            readOnly={!can('manage_credentials')}
            defaultValue={c?.port ?? 22}
          />
        </label>
        {rotate && (
          <>
            <label>
              بصمة SSH من مصدر موثوق
              <input
                dir="ltr"
                required
                name="fingerprint"
                placeholder="SHA256:…"
                defaultValue={d?.fingerprint}
              />
            </label>
            <label>
              اسم المستخدم
              <input dir="ltr" required name="username" />
            </label>
            <label>
              طريقة المصادقة
              <select onChange={(e) => setKey(e.target.value === 'key')}>
                <option value="password">كلمة المرور</option>
                <option value="key">مفتاح SSH خاص</option>
              </select>
            </label>
            {key ? (
              <>
                <label>
                  المفتاح الخاص
                  <textarea required dir="ltr" name="privateKey" rows={3} />
                </label>
                <label>
                  عبارة المرور
                  <input type="password" autoComplete="new-password" name="passphrase" />
                </label>
              </>
            ) : (
              <label>
                كلمة مرور الجهاز
                <input required autoComplete="new-password" type="password" name="password" />
              </label>
            )}
          </>
        )}
      </div>
      <details open={snmp !== 'off' || c?.https}>
        <summary>قنوات اختيارية وإعدادات النقل</summary>
        <p>
          يبقى SSH كافيًا. تتطلب HTTPS شهادة موثوقة للعنوان. يتطلب SNMP رقم فهرس الراديو الصحيح وإعادة إدخال
          الاعتماد عند تغييره.
        </p>
        <div className="ant-fields">
          <label>
            SNMP
            <select disabled={!rotate} value={snmp} onChange={(e) => setSnmp(e.target.value)}>
              <option value="off">متوقف</option>
              <option value="v3">v3 · authPriv</option>
              <option value="v2c">v2c · شبكة معزولة</option>
            </select>
          </label>
          <label>
            منفذ SNMP
            <input
              name="snmpPort"
              type="number"
              required
              readOnly={!rotate}
              defaultValue={c?.snmpPort ?? 161}
            />
          </label>
          <label>
            فهرس واجهة الراديو
            <input
              name="ifIndex"
              type="number"
              min={1}
              max={255}
              required
              readOnly={!rotate}
              defaultValue={c?.ifIndex ?? 1}
            />
          </label>
          {rotate && snmp === 'v3' && (
            <>
              <label>
                مستخدم SNMP
                <input name="snmpUser" required />
              </label>
              <label>
                عبارة SHA-256
                <input type="password" name="auth" required minLength={8} />
              </label>
              <label>
                عبارة AES
                <input type="password" name="privacy" required minLength={8} />
              </label>
            </>
          )}
          {rotate && snmp === 'v2c' && (
            <label>
              مجتمع القراءة
              <input type="password" name="community" minLength={8} required />
            </label>
          )}
          <label>
            <input
              type="checkbox"
              name="https"
              disabled={!can('manage_credentials')}
              defaultChecked={c?.https}
            />{' '}
            قراءة HTTPS
          </label>
          <label>
            منفذ HTTPS
            <input
              name="httpsPort"
              required
              type="number"
              readOnly={!can('manage_credentials')}
              defaultValue={c?.httpsPort ?? 443}
            />
          </label>
          <label>
            معرّف مسار النقل
            <input name="trafficGroup" readOnly={!can('configure')} defaultValue={c?.trafficGroup} />
          </label>
          <label>
            <input
              type="checkbox"
              name="countTraffic"
              disabled={!can('configure')}
              defaultChecked={c?.countTraffic}
            />{' '}
            اعتماد هذا الطرف وحده للإجمالي
          </label>
        </div>
      </details>
      <h3>سياسة المراقبة</h3>
      {!managesAlerts && <p>يتطلب تغيير الإشعارات وحدودها ومسار توجيهها صلاحية إدارة الحوادث.</p>}
      <div className="ant-fields">
        <label>
          دورة القراءة بالثواني
          <input
            type="number"
            required
            name="poll"
            readOnly={!managesAlerts}
            min={30}
            max={3600}
            defaultValue={c?.poll ?? 60}
          />
        </label>
        <label>
          دورة الوصول بالثواني
          <input
            type="number"
            required
            name="reach"
            readOnly={!managesAlerts}
            min={10}
            max={300}
            defaultValue={c?.reach ?? 10}
          />
        </label>
        <label>
          <input type="checkbox" name="ping" disabled={!!d && !managesAlerts} defaultChecked={c?.ping} /> فحص
          ICMP
        </label>
        <label>
          <input type="checkbox" name="alerts" disabled={!managesAlerts} defaultChecked={c?.alerts ?? true} />{' '}
          الإشعارات
        </label>
        <label>
          نسخ الإعدادات
          <select disabled={!can('backup') || !can('schedule')} name="backup" defaultValue={c?.backup}>
            <option value="off">متوقف</option>
            <option value="daily">يومي</option>
            <option value="weekly">أسبوعي</option>
            <option value="monthly">شهري</option>
          </select>
        </label>
        <label>
          عدد النسخ المحفوظة
          <input
            type="number"
            required
            name="retain"
            min={1}
            max={50}
            readOnly={!can('backup') || !can('schedule')}
            defaultValue={c?.retain ?? 7}
          />
        </label>
      </div>
      <details>
        <summary>حدود التنبيه والتعافي</summary>
        <div className="ant-fields">
          {Object.entries(limits).map(([k, [label, def]]) => (
            <label key={k}>
              {label}
              <input
                type="number"
                required
                name={k}
                readOnly={!managesAlerts}
                defaultValue={c?.limits[k] ?? def}
              />
            </label>
          ))}
        </div>
      </details>
      <button className="ant-primary" disabled={busy}>
        {busy ? 'جارٍ الحفظ…' : d ? 'حفظ إعدادات المراقبة' : 'اختبار الاتصال واكتشاف الإمكانيات'}
      </button>
    </form>
  )
}

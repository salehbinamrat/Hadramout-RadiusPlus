import {useRef,useState,type ComponentType} from 'react';
import {defaults,type Template} from '../../lib/cloud-gateway';
import {normalizeAddress,pairTemplates,readPair,savePair,type PairInput} from '../../lib/lightsail-pair';

type Props={
  initialHost:string;
  download:(file:string,text:string)=>void;
  Report:ComponentType<{devices:Template[];side?:string}>;
};

export function LightsailPair({initialHost,download,Report}:Props){
  const [input,setInput]=useState<PairInput>({host:initialHost,port:defaults.port,subnet:defaults.subnet,aws:'',dell:''});
  const [reviewed,setReviewed]=useState(false);
  const [notice,setNotice]=useState('');
  const [problem,setProblem]=useState('');
  const [revision,setRevision]=useState(0);
  const seq=useRef(0);
  function change(patch:Partial<PairInput>){
    seq.current++;
    setInput(prev=>({...prev,...patch}));
    setRevision(v=>v+1);
    setReviewed(false);
    setNotice('');
    setProblem('');
  }
  async function load(file?:File){
    if(!file)return;
    change({});
    const token=seq.current;
    try{
      if(!file.size||file.size>2048)throw new Error();
      const plan=readPair(await file.text());
      if(token!==seq.current)return;
      change({...plan,aws:'',dell:''});
      setNotice('استُوردت الخطة. طابق العنوان الثابت في Lightsail ثم راجع الشبكتين من جديد.');
    }catch{
      if(token===seq.current)setProblem('لم تُستورد الخطة. اختر ملف خطة Lightsail صالحًا بحجم أقصاه ٢ كيلوبايت.');
    }
  }
  let draft='',devices:Template[]=[],warning='';
  try{
    draft=savePair(input);
    devices=pairTemplates(input);
  }catch(err){warning=err instanceof Error?err.message:'تعذّر إعداد الخطة.';}
  function field(key:keyof PairInput,label:string,hint:string){
    const networks=key==='aws'||key==='dell';
    return <label>{label}
      <input dir="ltr" autoComplete="off" spellCheck={false} placeholder={hint} value={input[key]}
        inputMode={key==='port'?'numeric':undefined} maxLength={networks?2048:32}
        onChange={e=>change({[key]:normalizeAddress(e.target.value)})}/>
    </label>;
  }
  const ready=devices.length===2;
  return <section aria-label="ربط AWS وDell" className="hr-pair">
    <p>تبقى المصادقة والمحاسبة على Dell حتى عند انقطاع البوابة إذا كان الراوتر يستخدم المسار المحلي. لا يغيّر هذا المخطّط إعدادات AWS أو MikroTik.</p>
    <div className="hr-path" dir="ltr">
      <b>Lightsail<small>{devices[0]?.ip??'—'}</small></b>
      <span aria-hidden="true">⇄</span><b>WireGuard<small>{draft?'UDP '+input.port:'—'}</small></b>
      <span aria-hidden="true">⇄</span><b>Dell<small>{devices[1]?.ip??'—'}</small></b>
    </div>
    <div className="hr-step">
      <h3><span>١</span> إعداد البوابة</h3>
      <div className="hr-actions">
        <label className="hr-button hr-import">استيراد خطة الربط
          <input type="file" accept=".json,application/json" onChange={e=>{void load(e.target.files?.[0]);e.target.value='';}}/>
        </label>
        <button type="button" disabled={!draft||!!problem} onClick={()=>download('lightsail-dell.json',draft)}>حفظ الخطة على جهازي</button>
      </div>
      {notice&&<p role="status" className="hr-info">{notice}</p>}
      {problem&&<p role="alert" className="hr-warning">{problem}</p>}
      <div className="hr-grid">
        {field('host','عنوان IPv4 الثابت في Lightsail','Static IP')}
        {field('port','منفذ WireGuard المقترح (UDP)','51820')}
        {field('subnet','شبكة النفق المقترحة /24','10.242.31.0/24')}
      </div>
      <p>يحفظ الملف العنوان والمنفذ وشبكة النفق فقط. احتفظ به محليًا. تُمسح المدخلات عند مغادرة هذا الخيار. لا تُدخل مفاتيحك هنا.</p>
    </div>
    <div className="hr-step">
      <h3><span>٢</span> فحص تداخل المسارات</h3>
      <p>راجع المسارات على كل طرف. أدخل عناوين الشبكات بصيغة CIDR، وافصل بينها بفاصلة. لا تُدخل المسار الافتراضي.</p>
      <code dir="ltr">ip -4 route show</code>
      <div className="hr-grid">
        {field('aws','شبكات AWS الحالية','172.20.0.0/16')}
        {field('dell','شبكات Dell المحلية وVPN','192.168.15.0/24')}
      </div>
      {warning&&<p role="status" className="hr-warning">{warning}</p>}
      {ready&&!problem&&<p role="status" className="hr-good">لا تتداخل شبكة النفق مع المسارات المُدخلة. الاتصال الفعلي لم يُختبر.</p>}
    </div>
    {ready&&!problem&&<>
      <div className="hr-step">
        <h3><span>٣</span> قوالب الطرفين</h3>
        <p className="hr-info">بعد المراجعة، قيّد منفذ <bdi>UDP {input.port}</bdi> في Lightsail وجدار Ubuntu بمصدر Dell المسموح متى أمكن. راجع IPv6 بشكل منفصل. أبقِ SSH متاحًا للإدارة الموثوقة ومنافذ راديوس خارج الإنترنت العام.</p>
        <p>ضع المفتاح الخاص على جهازه فقط. تبادل المفتاحين العامين وتحقق منهما. لا تستبدل مفتاح AWS الموجود. القالبان للمراجعة قبل التشغيل.</p>
        <label className="hr-confirm">
          <input type="checkbox" checked={reviewed} onChange={e=>setReviewed(e.target.checked)}/>
          طابقت عنوان AWS والمنفذ والمسارات في الطرفين، وراجعت مسار العودة.
        </label>
        <div className="hr-grid">
          {devices.map(d=><div key={d.id} className="hr-device">
            <b>{d.name}</b>
            <bdi dir="ltr">{d.ip}/32</bdi>
            <details><summary>معاينة القالب</summary><pre dir="ltr">{d.text}</pre></details>
            <button type="button" className="hr-primary" disabled={!reviewed}
              onClick={()=>download(d.id==='hub'?'hrwg-lightsail.conf.txt':'hrwg-dell.conf.txt',d.text)}>
              تحميل قالب {d.id==='hub'?'AWS':'Dell'}
            </button>
          </div>)}
        </div>
      </div>
      <div className="hr-step">
        <h3><span>٤</span> التحقق من النفق</h3>
        <p>بعد الربط، شغّل أداة الفحص محليًا على الطرفين واختر تقرير كل جهاز خلال خمس دقائق. لا تثبت المصافحة وحدها وصول خدمة راديوس.</p>
        <code dir="ltr">sudo python3 -I radiusplus-gateway.py check hrwg &gt; report.json</code>
        <div className="hr-grid">
          {devices.map(device=><Report key={revision+device.id} devices={[device]} side={device.name}/>)}
        </div>
        <a className="hr-link" href="https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/main/docs/RADIUSPLUS-CLOUD-GATEWAY-AR.md" target="_blank" rel="noreferrer">دليل الفحص والتراجع على GitHub ↗</a>
      </div>
    </>}
  </section>;
}

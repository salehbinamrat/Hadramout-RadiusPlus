'use client';
import { useApiQuery } from '@/lib/api/hooks';
import { ServerUpdatePanel } from '@/components/admin/ServerUpdatePanel';

type SystemInfo={version:string;baseVersion:string;commit:string;commitFull:string;commitDate:string;commitMessage:string;gitBranch:string;totalCommits:number;nodeVersion:string;platform:string;uptime:number};
export default function SystemPage(){
  const {data:info,isLoading,isError,refetch}=useApiQuery<SystemInfo>('/api/admin/system/info',{staleTime:30000});
  const items=info?[['الإصدار',info.version],['التعديل الحالي',info.commit],['الفرع',info.gitBranch],['عدد التعديلات',String(info.totalCommits)],['Node.js',info.nodeVersion],['النظام',info.platform],['مدة التشغيل',Math.floor(info.uptime/3600)+' ساعة'],['تاريخ التعديل',info.commitDate],['آخر تغيير',info.commitMessage]]:[];
  return <main dir="rtl" className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6"><div className="flex items-center justify-between gap-2"><div><h1 className="text-xl font-bold">معلومات النظام والتحديثات</h1><p className="text-sm text-muted-foreground">حضرموت راديوس</p></div><button type="button" className="rounded-xl border border-border px-3 py-2 text-sm" onClick={()=>refetch()}>تحديث المعلومات</button></div>
    {isLoading&&<p>جارٍ تحميل معلومات النظام…</p>}{isError&&<p role="alert" className="text-destructive">تعذر تحميل معلومات النظام.</p>}
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{items.map(([label,value])=><div key={label} className="ao-card p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="break-words font-semibold"><bdi>{value}</bdi></p></div>)}</div>
    <ServerUpdatePanel/>
    <div className="ao-card p-4 text-sm space-y-2"><h2 className="font-bold">الترقية الأولى من الطرفية</h2><p>لا تستخدم أمر SSH القديم أو التحديث دون نسخة احتياطية. اتبع دليل الترقية الآمنة في المستودع بعد اعتماد مختبر Debian.</p><a href="https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/main/docs/SAFE-SERVER-UPDATE.md" target="_blank" rel="noopener noreferrer" className="text-primary underline">دليل الترقية والاستعادة</a></div>
  </main>;
}

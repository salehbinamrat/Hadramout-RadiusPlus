'use client';
import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { apiAdmin } from '@/lib/api';
import { ServerUpdatePanel } from '@/components/admin/ServerUpdatePanel';

export function UpdateAvailableDialog({enabled}:{enabled:boolean}) {
  const [open,setOpen]=useState(false);
  useEffect(()=>{
    if(!enabled)return;
    let stopped=false;
    const check=async()=>{
      try{
        const res=await apiAdmin<{hasUpdate:boolean;updateRunning:boolean;remoteCommitFull?:string}>('/api/admin/system/info',{cache:'no-store'});
        if(stopped)return;
        const key=res.remoteCommitFull||'running';
        if(res.updateRunning||(res.hasUpdate&&sessionStorage.getItem('hadramout-update-dismissed')!==key)){
          setOpen(true);sessionStorage.setItem('hadramout-update-dismissed',key);
        }
      }catch{/* System page remains available for retry. */}
    };
    void check();const timer=setInterval(check,30*60*1000);
    return()=>{stopped=true;clearInterval(timer);};
  },[enabled]);
  if(!enabled)return null;
  return <Dialog open={open} onOpenChange={setOpen}><DialogContent dir="rtl" className="sm:max-w-xl max-h-[90dvh] overflow-auto"><DialogHeader><DialogTitle>تحديث النظام</DialogTitle><DialogDescription>الإصدار المعتمد وحالة التحديث على الخادم</DialogDescription></DialogHeader><ServerUpdatePanel/></DialogContent></Dialog>;
}

// Private replay records are retained across restarts. Only sanitized status leaves private storage.
import {fchmodSync,readFileSync,writeFileSync,renameSync,openSync,closeSync,fsyncSync,existsSync} from 'node:fs';
import {publicUpdateStatus} from './server-update-policy.ts';
const root='/var/lib/hadramout-update';
const [mode,op,actor,commit,digest]=process.argv.slice(2);
if(process.getuid()!==0||!/^[a-f0-9]{32}$/.test(op)) process.exit(2);
const record=root+'/private/op-'+op+'.json';
const read=p=>JSON.parse(readFileSync(p,'utf8'));
const write=(path,obj,privateFile=false,first=false)=>{
 const pathTmp=first?path:path+'.tmp-'+process.pid;
 const fd=openSync(pathTmp,'wx',privateFile?0o600:0o644);
 try {fchmodSync(fd,privateFile?0o600:0o644);writeFileSync(fd,JSON.stringify(obj)+'\n');fsyncSync(fd);}finally{closeSync(fd);}
 if(!first)renameSync(pathTmp,path);
};
if(mode==='accept'){
 if(!/^[0-9a-f]{64}$/.test(actor)||!/^[0-9a-f]{40}$/.test(commit)||!/^[0-9a-f]{64}$/.test(digest))process.exit(2);
 if(existsSync(root+'/status.json')){
   const state=publicUpdateStatus(read(root+'/status.json'));
   if(state.phase==='running'||('recoveryRequired' in state && state.recoveryRequired))process.exit(1);
 }
 write(record,{op,actor,commit,digest,acceptedAt:Date.now()},true,true);
} else if(mode==='finish'){
 const state=read(root+'/status.json');
 const result=publicUpdateStatus(state);
 if(state.operationId!==op||result.phase==='running')process.exit(1);
 const entry=read(record);
 if(entry.commit!==state.targetCommit)process.exit(1);
 write(record,{...entry,result},true);
 const history=root+'/history.json';
 const rows=existsSync(history)?read(history):[];
 // Persist only the status allow-list, never actor data or service output.
 const safeRow=raw=>{
   const {error,stepLabel,recovered,recoveryRequired,...fields}=publicUpdateStatus(raw);
   return {...fields,...(recovered?{errorCode:'recovered'}:{})};
 };
 write(history,[safeRow(state),...rows.filter(r=>r.operationId!==op).slice(0,19).map(safeRow)]);
} else process.exit(2);

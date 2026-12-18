// Lab-only Node preload for actual root bootstrap and worker inside disposable VM.
// No production module imports this file, no live release is created.
const fs=require('node:fs'),os=require('node:os'),crypto=require('node:crypto');
if(os.hostname()!=='hadramout-reboot-lab'||process.getuid()!==0||!fs.existsSync('/opt/hadramout-reboot-fixture/isolated-guest'))throw new Error('isolated root guest only');
const bytes=fs.readFileSync('/var/lib/hadramout-update/private/lab-approval.json');
const root='https://github.com/salehbinamrat/Hadramout-Radius2/releases/download/server-approved/hadramout-server-update.json';
const api='https://api.github.com/repos/salehbinamrat/Hadramout-Radius2/releases/tags/server-approved';
const digest='sha256:'+crypto.createHash('sha256').update(bytes).digest('hex');
const original=globalThis.fetch.bind(globalThis);
globalThis.fetch=async(input,init)=>{
 const url=typeof input==='string'?input:input instanceof URL?input.href:input.url;
 if(url!==api&&url!==root)return original(input,init);
 const body=url===api?JSON.stringify({tag_name:'server-approved',target_commitish:'main',draft:false,prerelease:false,published_at:'2026-12-07T00:00:00Z',assets:[{name:'hadramout-server-update.json',browser_download_url:root,size:bytes.length,digest}]}):bytes;
 const response=new Response(body,{status:200,headers:{'content-type':'application/json'}});
 Object.defineProperty(response,'url',{value:url});
 return response;
};

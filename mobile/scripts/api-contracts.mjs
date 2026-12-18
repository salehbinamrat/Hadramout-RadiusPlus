// Static check only. Runtime response shape, path builders, and verbs also need device tests.
import {readFileSync,readdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve,relative,dirname} from 'node:path';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
function files(dir,ext) {
  return readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(resolve(dir,e.name),ext):e.name.endsWith(ext)?[resolve(dir,e.name)]:[]);
}
const patterns = [];
for(const pkg of ['backend','frontend']) {
  const api=resolve(root,pkg,'src/app/api');
  for(const file of files(api,'route.ts')) {
    const key=relative(api,dirname(file)).split(/[\\/]/).map(p=>p.startsWith('[...')?'.+':p.startsWith('[')?'[^/]+':p).join('/');
    patterns.push(new RegExp('^/api/'+key+'$'));
  }
}
export function inventory() {
  return ['admin','agent','collector','customer','technician'].map(app=>{
    const routes = new Set();
    const sources=files(resolve(root,'mobile',app+'_app/lib'),'.dart');
    for(const file of sources) {
      const code=readFileSync(file,'utf8').split('\n').filter(s=>!s.trim().startsWith('//')).join('\n')
        .replace(/\$\{[^}\n]*\}/g,':value').replace(/\$query\b/g,'').replace(/\$\w+/g,':value');
      const expanded=code.replaceAll("CrudRoutes.deleteById('/api/backup/delete')","CrudRoutes.deleteById('/api/backup/delete/:value')")
        .replaceAll('/api/admin/topup-requests/:value/:value',"/api/admin/topup-requests/:value/approve' '/api/admin/topup-requests/:value/reject");
      for(const hit of expanded.matchAll(/['"](\/api\/[^'"?\s]+)/g)) routes.add(hit[1]);
    }
    const missing=[...routes].filter(r=>!patterns.some(p=>p.test(r))).sort();
    return {app,files:sources.length,paths:routes.size,missing};
  });
}
if(process.argv[1]===fileURLToPath(import.meta.url)) console.log(JSON.stringify(inventory(),null,2));

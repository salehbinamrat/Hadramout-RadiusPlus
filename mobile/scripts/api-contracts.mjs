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
    const source = readFileSync(file, 'utf8');
    const handlers = [...source.matchAll(/export\s+(?:(?:async\s+)?function\s+|const\s+)(GET|POST|PUT|PATCH|DELETE)\b/g)].map(match => match[1]);
    for (const group of source.matchAll(/export\s*\{([^}]+)\}/g)) {
      for (const member of group[1].split(',')) {
        const name = member.trim().split(/\s+as\s+/).at(-1);
        if (/^(GET|POST|PUT|PATCH|DELETE)$/.test(name)) handlers.push(name);
      }
    }
    patterns.push({path: new RegExp('^/api/'+key+'$'), handlers});
  }
}
export function inventory() {
  return ['admin','agent','collector','customer','technician'].map(app=>{
    const routes = new Set();
    const calls = new Set();
    const sources=files(resolve(root,'mobile',app+'_app/lib'),'.dart');
    for(const file of sources) {
      const code=readFileSync(file,'utf8').split('\n').filter(s=>!s.trim().startsWith('//')).join('\n')
        .replace(/\$\{[^}\n]*\}/g,':value').replace(/\$query\b/g,'').replace(/\$\w+/g,':value');
      const expanded=code.replaceAll("CrudRoutes.deleteById('/api/backup/delete')","CrudRoutes.deleteById('/api/backup/delete/:value')")
        .replaceAll('/api/admin/topup-requests/:value/:value',"/api/admin/topup-requests/:value/approve' '/api/admin/topup-requests/:value/reject");
      // Literal API calls only. CRUD helpers and computed URLs require separate tests.
      for (const hit of code.matchAll(/\.(get|post|put|delete|patch)(?:Long)?\(\s*['"](\/api\/[^'"?\s]+)/g)) {
        const method = hit[1].toUpperCase();
        const path = hit[2];
        if (path === '/api/admin/topup-requests/:value/:value') {
          for (const action of ['approve', 'reject']) calls.add(method+' /api/admin/topup-requests/:value/'+action);
        } else {
          calls.add(method+' '+path);
        }
      }
      for(const hit of expanded.matchAll(/['"](\/api\/[^'"?\s]+)/g)) routes.add(hit[1]);
    }
    const missing=[...routes].filter(r=>!patterns.some(p=>p.path.test(r))).sort();
    const unsupported = [...calls].filter(call => {
      const [method, path] = call.split(' ');
      return !patterns.some(p => p.path.test(path) && p.handlers.includes(method));
    }).sort();
    return {app,files:sources.length,paths:routes.size,missing,literalMethods:calls.size,unsupported};
  });
}
if(process.argv[1]===fileURLToPath(import.meta.url)) console.log(JSON.stringify(inventory(),null,2));

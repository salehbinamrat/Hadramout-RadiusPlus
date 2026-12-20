// Static contract check. Run with Node 24 after installing the frontend deps.
// Dynamic wrappers are reported for separate review in PHASE-04-INDIRECT-AR.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('../../', import.meta.url));
const verbs = new Set(['GET','POST','PUT','DELETE','PATCH','HEAD','OPTIONS']);
const calls = new Set(['fetch','apiAdmin','apiCustomer','apiTechnician','apiAgent','apiFetchAuth','apiCall',
  'useApiQuery','useAdminQuery','useCustomerQuery','useAgentQuery','useApiMutation','apiFetch',
  'apiCollector','apiRequest','fetchWithAuth','fetchJson']);
const files = dir => readdirSync(join(root, dir), {recursive:true})
  .filter(p=>/\.tsx?$/.test(p)).map(p=>join(dir,p));
const read = p => ts.createSourceFile(p,readFileSync(join(root,p),'utf8'),ts.ScriptTarget.Latest,true);
const pathOf = p => p.split(sep).join('/');

function handlers(file) {
  const found = new Set();
  const add = name => { if (verbs.has(name)) found.add(name); };
  for (const node of read(file).statements) {
    if (ts.isExportDeclaration(node)) node.exportClause?.elements?.forEach(e=>add(e.name.text));
    if (!node.modifiers?.some(m=>m.kind===ts.SyntaxKind.ExportKeyword)) continue;
    if (ts.isFunctionDeclaration(node)) add(node.name?.text);
    if (ts.isVariableStatement(node)) node.declarationList.declarations.forEach(d=>add(d.name.getText()));
  }
  return found;
}

function routePattern(path) {
  const parts = path.split('/').map(segment=>{
    if (segment.startsWith('[...')) return '.+';
    if (segment.startsWith('[')) return '[^/]+';
    return segment.replace(/[.*+?^$()|[\]\\{}]/g,'\\$&');
  });
  return new RegExp('^'+parts.join('/')+'$');
}

function literal(node) {
  if (!node) return '';
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isTemplateExpression(node)) return node.head.text+node.templateSpans.map(span=>{
    const expr = span.expression;
    const query = /^(query|qs|queryString|queryStr|paramsStr|queryParams|suffix|searchParams|querySuffix|urlParams)$/.test(expr.getText())
      || (ts.isConditionalExpression(expr) && literal(expr.whenTrue).startsWith('?') && literal(expr.whenFalse)==='');
    return (query ? '' : ':arg')+span.literal.text;
  }).join('');
  if (ts.isBinaryExpression(node) && node.operatorToken.kind===ts.SyntaxKind.PlusToken)
    return literal(node.left)+(literal(node.right)||':arg');
  return '';
}

function requestMethods(node, fn) {
  const options=node.arguments[1];
  if (!options || /^use.*Query$/.test(fn)) return ['GET'];
  if (!ts.isObjectLiteralExpression(options)) return [];
  const prop=options.properties.find(p=>p.name?.getText()==='method');
  if (!prop) return options.properties.some(ts.isSpreadAssignment) ? [] : ['GET'];
  let value=prop.initializer;
  if (ts.isShorthandPropertyAssignment(prop)) {
    for (let scope=node.parent;scope;scope=scope.parent) {
      if (!ts.isBlock(scope)) continue;
      const decl=scope.statements.filter(ts.isVariableStatement)
        .flatMap(v=>v.declarationList.declarations).find(v=>v.name.getText()==='method' && v.pos<node.pos);
      if (decl) { value=decl.initializer; break; }
    }
  }
  if (!value) return [];
  return (ts.isConditionalExpression(value) ? [value.whenTrue,value.whenFalse] : [value]).map(literal);
}

const apiPath = node => literal(node).replace(/^:arg\//,'/').split(/[?#]/)[0].replace(/\/$/,'');

// These helpers add the host, not an API path. Check literal arguments to
// them without losing the distinction between direct and indirect sites.
function wrappedTargets(node, fn) {
  const wrapper = node.arguments[0];
  if (!wrapper || !ts.isCallExpression(wrapper) ||
      !['buildUrl','resolveApiUrl'].includes(wrapper.expression.getText())) return [];
  const value = wrapper.arguments[0];
  if (!value) return [];
  if (!ts.isConditionalExpression(value)) {
    const path = apiPath(value);
    return path.startsWith('/api/') ? [{path, methods:requestMethods(node, fn)}] : [];
  }
  // A template update uses PUT on /[id], creation uses POST on the collection.
  // Only pair branches when the path and method use the same condition.
  const options = node.arguments[1];
  const method = options && ts.isObjectLiteralExpression(options)
    && options.properties.find(p=>p.name?.getText()==='method')?.initializer;
  if (!method || !ts.isConditionalExpression(method) ||
      method.condition.getText() !== value.condition.getText()) return [];
  const branches = ['whenTrue','whenFalse'].map(key=>({
    path:apiPath(value[key]), methods:[literal(method[key])],
  }));
  return branches.every(target=>target.path.startsWith('/api/')) ? branches : [];
}

function indirectKind(file, node, path, requests) {
  if (requests.length) return 'wrapped';
  if (path.startsWith('/fonts/')) return 'asset';
  const owner = ts.findAncestor(node, ts.isFunctionDeclaration)?.name?.text;
  return pathOf(file).startsWith('frontend/src/lib/api/') && calls.has(owner) ? 'shared' : 'review';
}

test('direct and wrapped web API paths and HTTP verbs have exported Next.js handlers', t=>{
  const routes=new Map();
  for (const service of ['backend','frontend']) {
    const base=join(service,'src','app');
    for (const file of files(join(base,'api')).filter(f=>f.endsWith(sep+'route.ts'))) {
      const path='/'+pathOf(relative(base,file)).slice(0,-'/route.ts'.length);
      routes.set(path, { pattern:routePattern(path), methods:handlers(file) });
    }
  }
  const dynamic=[...routes.entries()].filter(([p])=>p.includes('[')).sort(([a],[b])=>b.indexOf('[')-a.indexOf('['));
  const errors=[];
  let direct=0, indirect=0;
  const breakdown={wrapped:0, shared:0, asset:0, review:0};
  for (const file of files('frontend/src')) {
    const source=read(file);
    function visit(node) {
      if (ts.isCallExpression(node)) {
        const fn=node.expression.getText().split('.').at(-1);
        if (calls.has(fn)) {
          const path=apiPath(node.arguments[0]);
          let requests;
          if (!path.startsWith('/api/')) {
            indirect++;
            requests=wrappedTargets(node,fn);
            const kind=indirectKind(file,node,path,requests);
            breakdown[kind]++;
            if (process.env.WEB_API_INVENTORY === '1') {
              const line=source.getLineAndCharacterOfPosition(node.getStart()).line+1;
              t.diagnostic(JSON.stringify({file:pathOf(file),line,fn,kind,requests}));
            }
          } else {
            direct++;
            requests=[{path,methods:requestMethods(node,fn)}];
          }
          for (const {path,methods} of requests) {
            const targets=path==='/api/freeradius/:arg' ? ['start','stop','restart'].map(k=>'/api/freeradius/'+k) : [path];
            for (const url of targets) {
              const route=routes.get(url) || dynamic.find(([,r])=>r.pattern.test(url))?.[1];
              if (!route || !methods.length || methods.some(m=>!route.methods.has(m))) {
                const line=source.getLineAndCharacterOfPosition(node.getStart()).line+1;
                errors.push(pathOf(file)+':'+line+' '+(methods.join('/')||'?')+' '+url);
              }
            }
          }
        }
      }
      ts.forEachChild(node,visit);
    }
    visit(source);
  }
  t.diagnostic(JSON.stringify({routes:routes.size,direct,indirect,breakdown}));
  assert.ok(routes.size && direct);
  assert.deepEqual(errors,[]);
});

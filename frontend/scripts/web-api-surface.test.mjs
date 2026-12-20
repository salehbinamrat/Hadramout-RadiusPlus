// Static contract check. Run with Node 24 after installing the frontend deps.
// Set WEB_API_INVENTORY=1 to report argument sources and methods for indirect calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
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

// Bind only files containing indirect calls. No module resolution, project-wide
// type check or execution of client code. Symbols keep identically named URLs
// in different blocks separate and let us follow local forwarding functions.
function localTargets(source) {
  const opts = { noResolve:true, noLib:true, types:[], jsx:ts.JsxEmit.Preserve };
  const host = ts.createCompilerHost(opts);
  host.getSourceFile = file => file === source.fileName ? source : undefined;
  const checker = ts.createProgram([source.fileName], opts, host).getTypeChecker();
  const symbol = node => checker.getSymbolAtLocation(node);
  const init = node => symbol(node)?.valueDeclaration?.initializer;
  const property = (obj,key) => obj?.properties?.find(p=>p.name?.getText()===key);
  const invocations = [];
  const writes = new Set();
  function collect(node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) invocations.push(node);
    if (ts.isBinaryExpression(node) && ts.isIdentifier(node.left) &&
        node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
        node.operatorToken.kind <= ts.SyntaxKind.LastAssignment &&
        node.operatorToken.kind !== ts.SyntaxKind.PlusEqualsToken) writes.add(symbol(node.left));
    ts.forEachChild(node,collect);
  }
  collect(source);

  function unwrap(node, seen=new Set()) {
    if (!node || seen.has(node)) return;
    seen.add(node);
    if (ts.isIdentifier(node)) {
      const decl = symbol(node)?.valueDeclaration;
      if (decl && ts.isVariableDeclaration(decl) && !writes.has(symbol(node))) {
        // Finance exports only append filters after an existing query string.
        if (!(decl.parent.flags & ts.NodeFlags.Const) && !literal(decl.initializer).includes('?')) return;
        return unwrap(decl.initializer,seen);
      }
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      if (['buildUrl','buildServerUrl','resolveApiUrl'].includes(node.expression.text))
        return unwrap(node.arguments[0],seen);
      const builder = init(node.expression);
      if (builder && ts.isArrowFunction(builder) && ts.isBlock(builder.body)) {
        const returns = [];
        function collectReturns(child) {
          if (ts.isReturnStatement(child)) returns.push(child);
          else if (!ts.isFunctionLike(child)) ts.forEachChild(child,collectReturns);
        }
        collectReturns(builder.body);
        if (returns.length===1) return unwrap(returns[0].expression,seen);
      }
    }
    return node;
  }

  function paths(input, ancestors=[]) {
    const node = unwrap(input);
    if (!node || ancestors.includes(node)) return [null];
    const descend = child => paths(child,[...ancestors,node]);
    if (ts.isConditionalExpression(node)) return [...descend(node.whenTrue), ...descend(node.whenFalse)];
    if (ts.isBinaryExpression(node)) {
      if (node.operatorToken.kind===ts.SyntaxKind.BarBarToken) {
        // Only discard an explicit empty choice, never an unknown URL.
        return [...descend(node.left).filter(path=>path!==''), ...descend(node.right)];
      }
      if (node.operatorToken.kind===ts.SyntaxKind.PlusToken) {
        let expression=node;
        while (ts.isBinaryExpression(expression) && expression.operatorToken.kind===ts.SyntaxKind.PlusToken) {
          if (literal(expression.right).startsWith('?')) return descend(expression.left);
          expression=expression.left;
        }
      }
    }
    if (ts.isTemplateExpression(node) && !node.head.text) {
      const base=unwrap(node.templateSpans[0].expression);
      if (base && (ts.isStringLiteralLike(base) || ts.isTemplateExpression(base)))
        return [literal(node).replace(/^:arg/,literal(base)).split(/[?#]/)[0]];
    }
    // The notification hook spreads a per-role URL table into a memoized config.
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
      const memo=init(node.expression);
      if (memo && ts.isCallExpression(memo) && memo.expression.getText()==='useMemo') {
        const obj=memo.arguments[0]?.body?.expression;
        const spread=obj?.properties?.find(ts.isSpreadAssignment)?.expression;
        if (spread && ts.isElementAccessExpression(spread) && !property(obj,node.name.text)) {
          const table=init(spread.expression);
          if (table && ts.isObjectLiteralExpression(table))
            return table.properties.flatMap(role=>descend(property(role.initializer,node.name.text)?.initializer));
        }
      }
    }
    if (ts.isStringLiteralLike(node) && !node.text) return [''];
    return [apiPath(node) || null];
  }

  return (node,fn) => {
    const address=node.arguments[0];
    if (!address) return [];
    const prop=property(node.arguments[1],'method');
    const method=prop && ts.isShorthandPropertyAssignment(prop)
      ? checker.getShorthandAssignmentValueSymbol(prop)?.valueDeclaration?.initializer
      : prop?.initializer;
    const typed=expr=>{
      if (!expr) return requestMethods(node,fn);
      const type=checker.getTypeAtLocation(expr);
      return (type.isUnion()?type.types:[type]).map(t=>t.isStringLiteral()?t.value:'');
    };
    const result=[];
    const add=(arg,methods)=>paths(arg).forEach(path=>result.push({path,methods}));
    const parameter=ts.isIdentifier(address) && symbol(address)?.valueDeclaration;
    if (parameter && ts.isParameter(parameter)) {
      // Local ask(url), post(url, body, method='POST') and call(url, body).
      const owner=parameter.parent;
      const name=ts.isFunctionDeclaration(owner) ? owner.name : owner.parent.name;
      if (!name || owner.parameters[0]!==parameter) return [];
      const index=owner.parameters.findIndex(p=>p.name.getText()==='method');
      for (const call of invocations.filter(c=>symbol(c.expression)===symbol(name)))
        add(call.arguments[0],typed(index>=0 ? call.arguments[index]??method : method));
    } else {
      const value=unwrap(address);
      if (value && ts.isConditionalExpression(value) && method && ts.isConditionalExpression(method) &&
          method.condition.getText()===value.condition.getText()) {
        for (const key of ['whenTrue','whenFalse']) add(value[key],typed(method[key]));
      } else add(address,typed(method));
    }
    return result.every(r=>r.path?.startsWith('/api/')) ? result : [];
  };
}

function indirectKind(file, node, path, requests) {
  if (requests.length) return 'wrapped';
  if (path.startsWith('/fonts/')) return 'asset';
  const owner = ts.findAncestor(node, ts.isFunctionDeclaration)?.name?.text;
  return pathOf(file).startsWith('frontend/src/lib/api/') && calls.has(owner) ? 'shared' : 'review';
}

test('direct, wrapped and locally resolved web API calls have exported Next.js handlers', t=>{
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
  let direct=0, indirect=0, resolvedPairs=0;
  const resolvedFiles=new Set(), distinctResolved=new Set();
  const breakdown={wrapped:0, resolved:0, shared:0, asset:0, review:0};
  for (const file of files('frontend/src')) {
    const source=read(file);
    let resolve;
    function visit(node) {
      if (ts.isCallExpression(node)) {
        const fn=node.expression.getText().split('.').at(-1);
        if (calls.has(fn)) {
          const path=apiPath(node.arguments[0]);
          let requests;
          if (!path.startsWith('/api/')) {
            indirect++;
            requests=wrappedTargets(node,fn);
            let kind=indirectKind(file,node,path,requests);
            if (kind==='review') {
              resolve ??= localTargets(source);
              requests=resolve(node,fn);
              if (requests.length) {
                kind='resolved';
                resolvedFiles.add(file);
                for (const {path,methods} of requests) for (const method of methods) {
                  resolvedPairs++;
                  distinctResolved.add(method+' '+path);
                }
              } else errors.push(pathOf(file)+' unresolved '+fn+' '+node.arguments[0]?.getText());
            }
            if (kind==='asset' && !existsSync(join(root,'frontend/public',path)))
              errors.push('missing asset '+path);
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
  t.diagnostic(JSON.stringify({routes:routes.size,direct,indirect,breakdown,
    resolvedPairs, resolvedFiles:resolvedFiles.size, distinctResolved:distinctResolved.size}));
  assert.ok(routes.size && direct);
  assert.deepEqual(errors,[]);
});

test('local resolution pairs matching conditions, respects scope and retains every caller', ()=>{
  const source=ts.createSourceFile('sample.ts', `
    const url='/api/wrong-scope';
    function save(editing:boolean) {
      const url=editing ? '/api/items/1' : '/api/items';
      const method=editing ? 'PATCH' : 'POST';
      apiAdmin(url,{method});
    }
    const post=(url:string, method='POST')=>apiAdmin(url,{method});
    post('/api/first');
    post('/api/second','PUT');
    function unknown(path:string) { apiAdmin(path || '/api/default'); }
    const circular=editing ? circular : '/api/default';
    apiAdmin(circular);
  `,ts.ScriptTarget.Latest,true);
  const resolve=localTargets(source), targets=[];
  function visit(node) {
    if (ts.isCallExpression(node) && node.expression.getText()==='apiAdmin') targets.push(resolve(node,'apiAdmin'));
    ts.forEachChild(node,visit);
  }
  visit(source);
  assert.deepEqual(targets,[
    [{path:'/api/items/1',methods:['PATCH']},{path:'/api/items',methods:['POST']}],
    [{path:'/api/first',methods:['POST']},{path:'/api/second',methods:['PUT']}],
    [],
    [],
  ]);
});

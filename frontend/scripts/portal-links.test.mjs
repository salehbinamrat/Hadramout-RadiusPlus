import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { compileFunction } from 'node:vm';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

const app = new URL('../src/app/', import.meta.url);
const source = path => readFileSync(new URL(path, app), 'utf8');

test('all links shared by the collector sidebar and drawer have a page in this build', () => {
  const layout = source('collector/CollectorPortalLayout.tsx');
  const targets = [...layout.matchAll(/href:\s*['"]\/collector\/([^'"]+)['"]/g)].map(m => m[1]);
  for (const required of ['dashboard', 'billing', 'customers', 'isolir', 'settlements', 'my-collections', 'proofs']) {
    assert.ok(targets.includes(required), required);
  }
  for (const target of targets) {
    assert.ok(existsSync(new URL('collector/(portal)/' + target + '/page.tsx', app)), target);
  }
});

// Render the real pages without mounting network effects. A cached status is supplied
// even to a denied user so hiding the link alone cannot pass the direct-access test.
function render(path, grants, { loading = false, running = true, fixtures = {}, global = true } = {}) {
  const load = createRequire(import.meta.url);
  const reads = [];
  const blank = () => null;
  const deps = {
    '@/hooks/usePermissions': { usePermissions: () => ({ loading, isSuperAdmin: global, permissions: grants, hasPermission: key => grants.includes(key) }) },
    '@/hooks/useTranslation': { useTranslation: () => ({ t: key => key }) },
    '@/components/cyberpunk/CyberToast': { useToast: () => ({}) },
    '@/components/ao': { PageHeader: blank, StatCard: blank, ActionButton: blank },
    '@/components/MapPicker': { default: blank },
    './router-form': { routerForm: () => ({}) },
    './router-status': { useRouterStatus: () => ({}) },
    '@/lib/api/hooks': {
      useQueryClient: blank, useApiMutation: blank, buildQueryKey: key => [key],
      useApiQuery(url, options) {
        if (options?.enabled !== false) reads.push(url);
        const status = { running, staleSessions: 1, version: 'cached-version' };
        return { data: { success: true, status }, isLoading: false };
      },
    },
    ...fixtures,
  };
  const { outputText } = ts.transpileModule(source(path + '/page.tsx'), {
    fileName: 'page.tsx',
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  compileFunction(outputText, ['require', 'exports'])(name =>
    deps[name] ?? (name.startsWith('@/') ? {} : load(name)), exports);
  return { html: renderToStaticMarkup(createElement(exports.default)), reads };
}

test('router troubleshooting links match the destination permissions and resolve to pages', () => {
  for (const grants of [[], ['settings.view'], ['vpn.view'], ['settings.view', 'vpn.view']]) {
    const { html } = render('admin/network/routers', ['routers.view', ...grants]);
    const links = new Set([...html.matchAll(/href="(\/admin\/[^"]+)"/g)].map(m => m[1]));
    assert.equal(links.has('/admin/freeradius/status'), grants.includes('settings.view'));
    assert.equal(links.has('/admin/freeradius/logs'), grants.includes('settings.view'));
    assert.equal(links.has('/admin/network/vpn-client'), grants.includes('vpn.view'));
    for (const link of links) assert.ok(existsSync(new URL('.' + link + '/page.tsx', app)), link);
  }
});

test('direct FreeRADIUS status access blocks reads and cached data until settings.view is confirmed', () => {
  for (const [grants, loading] of [[[], false], [['settings.edit'], false], [['settings.view'], true]]) {
    const { reads, html } = render('admin/freeradius/status', grants, { loading });
    assert.deepEqual(reads, []);
    assert.doesNotMatch(html, /cached-version|common\.refresh|radius\.startService|radius\.restartService|radius\.stopService/);
  }
});

test('viewers can refresh but only editors can operate the service or clean stale sessions', () => {
  for (const running of [false, true]) {
    for (const edit of [false, true]) {
      const { html, reads } = render('admin/freeradius/status', edit ? ['settings.view', 'settings.edit'] : ['settings.view'], { running });
      assert.deepEqual(reads, ['/api/freeradius/status']);
      assert.match(html, /cached-version/);
      assert.match(html, /common\.refresh/);
      assert.equal(html.includes('radius.startService'), edit && !running);
      assert.equal(html.includes('radius.stopService'), edit && running);
      assert.equal(html.includes('radius.restartService'), edit && running);
      assert.equal(html.includes('تنظيف الجلسات العالقة'), edit);
      assert.equal(html.includes('تعليمات التشخيص اليدوي'), edit);
    }
  }
});

test('an old FreeRADIUS confirmation cannot act after editor access changes or the page unmounts', async () => {
  const load = createRequire(import.meta.url);
  const runtime = load('react/jsx-runtime');
  const grants = ['settings.view', 'settings.edit'];
  for (const stale of [true, false]) {
    const calls = [];
    const decision = Promise.withResolvers();
    let stop, cleanup;
    // Capture the actual handler and simulate React's layout cleanup while the dialog is open.
    const fixtures = {
      react: { ...load('react'), useLayoutEffect(effect, deps) {
        if (deps?.includes(grants)) cleanup = effect();
      } },
      'react/jsx-runtime': { ...runtime, jsxs(type, props, key) {
        if (type === 'button' && props.children.includes('radius.stopService')) stop = props.onClick;
        return runtime.jsxs(type, props, key);
      } },
      '@/components/cyberpunk/CyberToast': { useToast: () => ({ confirm: () => decision.promise, addToast() {} }) },
      '@/lib/api': { apiAdmin: async url => { calls.push(url); return { success: false }; } },
    };
    render('admin/freeradius/status', grants, { fixtures });
    const pending = stop();
    if (stale) cleanup?.();
    decision.resolve(true);
    await pending;
    assert.deepEqual(calls, stale ? [] : ['/api/freeradius/stop']);
  }
});

test('non-global operators cannot use fleet links or a cached FreeRADIUS status even with settings and VPN grants', () => {
  const grants = ['settings.view', 'settings.edit', 'vpn.view', 'routers.view'];
  const router = render('admin/network/routers', grants, { global: false });
  assert.doesNotMatch(router.html, /href="\/admin\/(freeradius|network\/vpn-)/);
  const denied = render('admin/freeradius/status', grants, { global: false });
  assert.deepEqual(denied.reads, []);
  assert.doesNotMatch(denied.html, /cached-version|radius.stopService/);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractPortalToken, isSecureRequest, buildPortalSetCookieHeader } from '../src/server/auth/portal-cookie.ts';
import { verifiedIsolationOwner } from '../src/lib/isolation-session.ts';
const now = new Date('2026-12-13T00:00:00Z');
const valid = {userId:'customer-A', verified:true, expiresAt:new Date(now.getTime()+60000)};
test('guest cannot trigger account lookup; verified cookie identifies only its own account', async()=>{
  const lookup=async()=>{throw Error('guest must not query');};
  assert.equal(await verifiedIsolationOwner(extractPortalToken('customer',new Headers({'x-forwarded-for':'192.168.200.2'})),lookup,now),null);
  const headers=new Headers({cookie:'hadramout_customer_session=tokenA',authorization:'Bearer tokenB'});
  assert.equal(await verifiedIsolationOwner(extractPortalToken('customer',headers),async(token)=>{assert.equal(token,'tokenA');return valid;},now),'customer-A');
});
test('expired, unverified, missing or challenge-only session is denied',async()=>{
  const h=new Headers({authorization:'Bearer token'});
  for(const row of [null,{...valid,verified:false},{...valid,expiresAt:now},{...valid,expiresAt:null},{...valid,userId:'otp:agent:1'},{...valid,userId:''}])
    assert.equal(await verifiedIsolationOwner(extractPortalToken('customer',h),async()=>row,now),null);
  await assert.rejects(verifiedIsolationOwner(extractPortalToken('customer',h),async()=>{throw Error('db unavailable');},now));
});
test('isolation route binds account to authenticated owner and never uses supplied IP or username',()=>{
 const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
 const route=read('../src/app/api/pppoe/users/check-isolation/route.ts');
 assert.match(route,/verifiedIsolationOwner\(extractPortalToken\('customer', request.headers/);assert.match(route,/where: \{ id: owner \}/);
 assert.doesNotMatch(route,/searchParams|framedipaddress/);assert.match(route,/private, no-store/);
 assert.match(route,/if \(!owner\).*401/);assert.match(route,/userId: user.id/);
 const ui=read('../../frontend/src/app/isolated/page.tsx');assert.match(ui,/customer\/login\?from=isolated/);assert.match(ui,/setUserInfo\(null\)/);
 const login=read('../../frontend/src/app/customer/login/page.tsx');assert.match(login,/get\('from'\) === 'isolated' \? '\/isolated'/);
});
test('payment QR remains local, HTML placeholders are escaped, admin preview is sandboxed',()=>{
 const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
 const svc=read('../src/server/services/notifications/isolation-template.service.ts');
 const page=read('../../frontend/src/app/admin/settings/isolation/templates/page.tsx');
 assert.match(svc,/await QRCode.toDataURL\(paymentLink/);assert.match(svc,/return escape \? escapeHtml\(v\) : v/);
 assert.doesNotMatch(svc+page,/api\.qrserver\.com/);assert.match(page,/sandbox=""/);
});

// Production cookies must remain Secure behind TLS termination even when the
// internal request is HTTP. Untrusted proxy headers cannot change that policy.
test('portal login cookie security is fail-closed in production', () => {
  const http = {url: 'http://localhost:3001/login', headers: new Headers({'x-forwarded-proto':'http'})};
  const spoofed = {url: http.url, headers: new Headers({'x-forwarded-proto':'https'})};
  const https = {url: 'https://radius.example.org/login'};
  const previous = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    assert.equal(isSecureRequest(http), true);
    for (const role of ['collector', 'technician']) {
      const cookie = buildPortalSetCookieHeader(role, 'fixture-token', {isProduction: isSecureRequest(http)});
      assert.match(cookie, /; Secure(?:;|$)/);
      assert.match(cookie, /; HttpOnly(?:;|$)/);
      assert.match(cookie, /; SameSite=Lax(?:;|$)/);
    }
    process.env.NODE_ENV = 'development';
    assert.equal(isSecureRequest(spoofed), false);
    assert.equal(isSecureRequest(http), false);
    assert.equal(isSecureRequest(https), true);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
});

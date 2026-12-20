// From root: node frontend/scripts/map-pages-browser.mjs
// Render the map, filter, popup and details. Replace the tile and cluster
// adapters in memory so neither locations nor requests leave this lab.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import path from 'node:path';

const root = path.resolve(process.argv[2] || '.', 'frontend');
const mocks = {
  'next/dynamic': "import React from 'react';export default fn => React.lazy(fn)",
  'next/navigation': 'export const useSearchParams=()=>new URLSearchParams({routerId:window.site});',
  '@/hooks/useTranslation': 'export const useTranslation=()=>({t:key=>key});',
  '@/app/admin/admin-context': 'export const useAdminPermissions=()=>window.permissions;',
  '@/lib/tracking-default-map': 'export const SUWAYRI_CENTER=[0,-1], SUWAYRI_ZOOM=10;',
  'react-leaflet': `
    export const MapContainer=({children})=>children, Marker=MapContainer, Popup=MapContainer;
    export const TileLayer=()=>null, ZoomControl=TileLayer, Polyline=TileLayer, useMap=()=>({});
  `,
  'react-leaflet-cluster': `
    function content(node) {
      if (Array.isArray(node)) return node.map(content).join('|');
      if (node?.props) return content(node.props.children);
      return typeof node==='string'?node:'';
    }
    export default function Cluster({children}) {
      window.keys=children.map(c=>c.key);
      window.packages=children.filter(c=>c.key.startsWith('CUSTOMER:'))
        .every(c=>content(c).split('|').includes('باقة '+c.key.split(':')[1]));
      return children.at(-1) ?? null;
    }
  `,
  '@/lib/api': `
    export class ApiError extends Error { constructor(status){super();this.status=status;} }
    export async function apiAdmin(url) {
      const {pathname,searchParams:p}=new URL(url,'http://localhost');
      const page=Number(p.get('page')), limit=Number(p.get('limit'));
      const customer=pathname==='/api/customers/with-location';
      const site=p.get('routerId')||'global';
      const key=site+'-'+(customer?'users':'nodes')+page;
      const seen=window.calls.includes(key);
      window.calls.push(key);
      if(pathname==='/api/network/connections') return {scopeToken:'global',connections:[]};
      if(!customer && pathname!=='/api/network/nodes') throw Error();
      if(page===2 && !seen && window.mode==='fail') throw new ApiError(503);
      if(page===2 && customer && window.mode==='denied') throw new ApiError(403);
      if(site==='slow') await new Promise(r=>setTimeout(r,400)); // deliberately ignore abort
      const total=site==='global'?2001:1;
      const data=Array.from({length:Math.min(limit,total-(page-1)*limit)},(_,i)=>{
        const id=String(window.mode==='duplicate'&&page===2?0:i+(page-1)*limit);
        return {id,name:site+' / '+id, type:customer?'CUSTOMER':'ROUTER',status:'active',
          latitude:0,longitude:-1-i/10000, username:id,package_name:'باقة '+id};
      });
      return {success:true,scopeToken:window.mode==='changed' && page===2?'other':site,
        pagination:{page,limit,total,totalPages:Math.ceil(total/limit),hasMore:page*limit<total},
        data,capabilities:{connections:site==='global'}};
    }
  `,
};
const bundle = await build({
  stdin:{ contents:`
    import {createRoot} from 'react-dom/client';
    import MapPage from './src/app/admin/network/unified-map/page';
    const root=createRoot(document.getElementById('map'));
    window.run=(mode,site='',permissions=['network.view','customers.view'])=>{
      Object.assign(window,{mode,site,permissions,keys:[],calls:[]});
      root.render(<MapPage/>);
    };
    window.run('fail');
  `, resolveDir:root, loader:'tsx' },
  loader:{'.png':'dataurl','.css':'empty'}, jsx:'automatic', bundle:true, write:false, platform:'browser',
  tsconfig:path.join(root,'tsconfig.json'), define:{'process.env.NODE_ENV':'"production"'},
  plugins:[{name:'offline-map',setup(b){
    b.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'mock'}:null);
    b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],resolveDir:root,loader:'js'}));
  }}],
});

const browser = await chromium.launch({ headless:true, executablePath:process.env.CHROMIUM_PATH||undefined });
try {
  for (const width of [393,1440]) {
    const page=await browser.newPage({viewport:{width,height:900}});
    page.setDefaultTimeout(7000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{errors.push('outbound request');return route.abort()});
    await page.setContent('<!DOCTYPE html><html lang="ar" dir="rtl"><div id="map"></div></html>');
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    await page.getByText('عرض جزئي · 4000 من 4002 نقطة').waitFor();
    await page.waitForFunction(()=>window.keys.length===4000);
    await page.getByRole('button',{name:'استئناف التحميل'}).click();
    await page.getByText('اكتمل تحميل 4002 من 4002 نقطة').waitFor();
    await page.waitForFunction(()=>window.keys.length===4002);
    assert.equal(await page.evaluate(()=>{
      const keys=new Set(window.keys);
      return keys.size===4002 && window.packages && Array.from({length:2001},(_,i)=>i)
        .every(i=>keys.has('CUSTOMER:'+i)&&keys.has('ROUTER:'+i));
    }),true);
    assert.deepEqual(await page.evaluate(()=>window.calls.slice().sort()),
      ['global-nodes1','global-users1','global-nodes2','global-users2','global-nodes2','global-users2','global-nodes0'].sort());
    await page.getByRole('button',{name:'عرض التفاصيل'}).click();
    await page.getByRole('complementary').getByText('باقة 2000').waitFor();
    await page.evaluate(()=>window.run('ok','X',[]));
    await page.getByText(/الخريطة تتطلب صلاحية/).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.calls),[]);
    for (const mode of ['duplicate','changed','denied']) {
      await page.evaluate(m=>window.run(m),mode);
      await page.getByRole('alert').waitFor();
      assert.equal(await page.locator('.popup-card').count(),0);
      assert.equal(await page.locator('aside').count(),0);
      await page.evaluate(()=>window.run('ok','X',[]));
      await page.getByText(/الخريطة تتطلب صلاحية/).waitFor();
    }
    await page.evaluate(()=>window.run('ok','slow',['network.view']));
    await page.waitForFunction(()=>window.calls.includes('slow-nodes1'));
    await page.evaluate(()=>window.run('ok','next',['network.view']));
    await page.getByText('next / 0',{exact:true}).waitFor();
    await page.waitForTimeout(500);
    assert.equal(await page.getByText('slow / 0',{exact:true}).count(),0);
    assert.deepEqual(await page.evaluate(()=>window.calls),['next-nodes1']);
    assert.deepEqual(errors,[]);
    console.log('PASS',width,'4000/4002, resume page 2 only, exact typed keys and package names, details, changed scope, duplicate, forbidden, stale site response');
    await page.close();
  }
} finally {
  await browser.close();
}

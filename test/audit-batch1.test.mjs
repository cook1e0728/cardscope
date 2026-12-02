import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

// 全站體檢第 1 批（docs/SITE_AUDIT_SPEC_20261124.md）的回歸檢查。
const read=name=>readFile(new URL(`../${name}`,import.meta.url),'utf8');

test('HCI-04／U6：首頁導覽不再自動跳出（桌機、手機都一樣），只由「看導覽」鈕開始；點暗幕可關',async()=>{
  const src=await read('look-showcase.js');
  assert.doesNotMatch(src,/maybeAutoStart\(\)/,'不再自動開導覽');
  assert.match(src,/shade\.onclick=\(\)=>closeTour\(true\)/,'點暗幕等同略過');
});

test('UI-03：首頁寬螢幕深紫頁首上，帳號鈕焦點框改成米白',async()=>{
  const css=await read('look-v2.css');
  assert.match(css,/@media \(min-width:761px\)\{body\[data-view="landing"\] \.top \.account-btn:focus-visible\{outline-color:#F6F1E6\}\}/);
});

test('SEC-01：Worker 對未知 /api 路徑回 404、方法不對回 405（含 HEAD），不再轉給 Render；/api/admin/* 照舊代理',async()=>{
  const {createWorkerHandler}=await import('../worker/index.mjs');
  const {API_CSP}=await import('../providers/http-security.mjs');
  const seen=[];
  const handler=createWorkerHandler({fetchFn:async req=>{seen.push(new URL(req.url||req).pathname);throw new Error('origin down')}});
  const env={ORIGIN_URL:'https://origin.example.test',ASSETS:{async fetch(){return new Response('<!doctype html><title>x</title>',{status:200})}}};
  const call=(path,method='GET')=>handler.fetch(new Request('https://cardseektcg.com'+path,{method}),env);

  const unknown=await call('/api/does-not-exist');
  assert.equal(unknown.status,404);
  assert.equal(unknown.headers.get('content-security-policy'),API_CSP);
  assert.equal(unknown.headers.get('cache-control'),'no-store');
  assert.deepEqual(await unknown.json(),{error:'找不到這個 API'});

  const headGet=await call('/api/hot-cards','HEAD');
  assert.equal(headGet.status,405);
  assert.equal(headGet.headers.get('allow'),'GET');
  assert.equal(await headGet.text(),'','HEAD 不帶內容');

  const getPost=await call('/api/sync/push');
  assert.equal(getPost.status,405);
  assert.equal(getPost.headers.get('allow'),'POST');

  const postGet=await call('/api/cards/pokemon-x','POST');
  assert.equal(postGet.status,405);
  assert.equal(postGet.headers.get('allow'),'GET');

  assert.equal((await call('/api/catalog/health','HEAD')).status,200,'健康檢查的 HEAD 照舊');
  assert.deepEqual(seen,[],'以上都不碰 Render');

  const admin=await call('/api/admin/catalog/health');
  assert.equal(admin.status,502,'管理端點仍代理給 Render（源站停用時降級成 502）');
  assert.deepEqual(seen,['/api/admin/catalog/health']);
});

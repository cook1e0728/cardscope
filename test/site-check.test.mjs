import test from 'node:test';
import assert from 'node:assert/strict';
import {classify,exitCode,summarize} from '../scripts/site-check.mjs';

const x=(check,detail)=>({check,detail}),at={page:'首頁',width:390,engine:'webkit',theme:'light',shot:'a.png'};
const run=o=>({startedAt:'t',base:'b',seconds:1,checked:1,apiPeak:1,problems:[],flaky:[],undecided:[],toolErrors:[],thirdParty:[],blockedWrites:[],...o});

test('兩次都失敗才算問題，只失敗一次的是偶發',()=>{
  const r=classify([x('左右溢出','整頁多 40px'),x('破圖','a.png')],[x('左右溢出','整頁多 41px'),x('程式錯誤','x')]);
  assert.deepEqual(r.problems.map(p=>p.check),['左右溢出','左右溢出']);
  assert.deepEqual(r.flaky.map(p=>p.check).sort(),['破圖','程式錯誤'].sort());
  assert.deepEqual(classify([x('破圖','a')],[]).problems,[]);
});
test('結束代碼：沒問題 0、有問題 1、沒跑完 2，偶發與沒有標準圖不算問題',()=>{
  assert.equal(exitCode(run({flaky:[x('破圖','a')],undecided:['首頁']})),0);
  assert.equal(exitCode(run({problems:[x('破圖','a')],toolErrors:['x']})),1);
  assert.equal(exitCode(run({toolErrors:['x']})),2);
});
test('摘要先講結論；沒跑完不可寫成沒問題，沒有標準圖要寫無法判定',()=>{
  assert.match(summarize(run({})).split('\n')[0],/沒有發現問題/);
  assert.match(summarize(run({toolErrors:['時間到']})).split('\n')[0],/無法判定/);
  assert.match(summarize(run({undecided:['首頁']})),/無法判定 1 個畫面/);
  const text=summarize(run({problems:[{...x('破圖','a'),...at},{...x('破圖','a'),...at,width:768}]}));
  assert.match(text.split('\n')[0],/有問題：1 項/);assert.match(text,/首頁｜390｜webkit[\s\S]*a\.png[\s\S]*另有 1 處相同：首頁｜768｜webkit/);
});

// 在 Node 裡跑 index.html 真正的前端程式（沒有畫面，只有假的節點）。
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

export const html=await readFile(new URL('../../index.html',import.meta.url),'utf8');
export const source=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match=>match[1]).join('\n').split('async function init()')[0];
export function harness(fetch=async()=>({ok:true,json:async()=>({data:[],meta:{hasMore:false}})})){
  const nodes=new Map();
  const node=id=>{if(!nodes.has(id))nodes.set(id,{value:'all',style:{},classList:{add(){},remove(){}},scrollIntoView(){}});return nodes.get(id)};
  const context=vm.createContext({document:{getElementById:node},window:{},fetch,console,URLSearchParams});
  vm.runInContext(source,context);
  return {run:code=>vm.runInContext(code,context),node,context};
}

// 用真正的 search() 操作一次搜尋：開始搜、按「重試」、按「載入更多」。ask(params) 回 /api/search 的內容。
export function openSearch(ask){
  const h=harness(async url=>{const body=await ask(Object.fromEntries(new URL(String(url),'http://localhost').searchParams));return{ok:true,json:async()=>body}});
  let wall={};h.node('cards').querySelector=()=>wall;
  h.run("game='all';cardFilters.rarity='all';cardFilters.price='all';cards=rows=>{currentCardRows=rows}");
  const shown=id=>h.node(id).style.display==='block'&&/結果可能不完整/.test(h.node(id).innerHTML)?h.node(id).retry:null;
  const retry=()=>shown('moreNotice')||shown('notice')||(/結果可能不完整/.test(h.node('cards').innerHTML)?wall.onclick:null);
  return{
    start(q,sort=''){wall={};h.node('cards').innerHTML='';h.context.asked=q;h.run(`cardFilters.sort='${sort||'relevance'}';cardFilters.sortChosen=${Boolean(sort)}`);return h.run('search(asked)')},
    rows:()=>[...h.run('currentCardRows')],
    ids:()=>[...h.run('currentCardRows.map(row=>row.id)')],
    sort:()=>h.run("activeSearch.sort||''"),
    // 有提示就一定要能重試。
    noticed:()=>Boolean(retry()),
    retry(){const go=retry();h.node('cards').innerHTML='';return go()},
    canLoadMore:()=>h.node('loadMore').style.display==='block'&&!h.node('loadMore').disabled,
    loadMore(){return h.run('search(null,true)')}
  };
}

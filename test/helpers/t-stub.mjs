// 測試用的 t()：跟 index.html／各檔案的退回版本一樣（繁中原文、代入 {name}），給只截取部分原始碼執行的 vm 測試用。
export const T_STUB_SOURCE = String.raw`function t(key,vars){return vars?String(key).replace(/\{(\w+)\}/g,(m,n)=>Object.prototype.hasOwnProperty.call(vars,n)?String(vars[n]):m):key}`
  // 各檔案的 localPrice 退回版：沒有 i18n.js 時照舊顯示新台幣
  + "\nfunction localPrice(v,tight){return 'NT$'+(tight?'':' ')+Math.round(Number(v)).toLocaleString('en-US')}";
export const tStub = new Function(`${T_STUB_SOURCE};return t`)();
export const localPriceStub = new Function(`${T_STUB_SOURCE};return localPrice`)();

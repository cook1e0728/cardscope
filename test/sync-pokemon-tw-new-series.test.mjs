import test from 'node:test';
import assert from 'node:assert/strict';
import { parseExpansionList, seriesNameFromLabel, missingSeries } from '../scripts/sync-pokemon-tw-new-series.mjs';

const html = `<li class="expansion"><a class="expansionLink" href="/tw/card-search/list/?expansionCodes=M7"><h3 class="expansionTitle">
  擴充包「波導探求者」 </h3><label class="releaseDateLabel">發售日</label><time class="relaseDate" datetime="12-04-2026"></time></a></li>
<li class="expansion"><a class="expansionLink" href="/tw/card-search/list/?expansionCodes=M6a"><h3 class="expansionTitle">強化擴充包「30th CELEBRATION」</h3><time datetime="09-16-2026"></time></a></li>
<li class="expansion"><a class="expansionLink" href="/tw/card-search/list/?expansionCodes=M-P"><h3 class="expansionTitle">特典卡</h3></a></li>`;

test('台灣官方商品清單：代號、名稱、發售日', () => {
  assert.deepEqual(parseExpansionList(html), [
    { code: 'M7', label: '擴充包「波導探求者」', releaseDate: '2026-12-04' },
    { code: 'M6a', label: '強化擴充包「30th CELEBRATION」', releaseDate: '2026-09-16' },
    { code: 'M-P', label: '特典卡', releaseDate: null }
  ]);
  assert.equal(seriesNameFromLabel('擴充包「波導探求者」'), '波導探求者');
});

test('缺的系列：大小寫不分、特典卡不算', () => {
  assert.deepEqual(missingSeries(parseExpansionList(html), ['m6a']).map(r => r.code), ['M7']);
  assert.deepEqual(missingSeries(parseExpansionList(html), ['M6A', 'm7']), []);
});

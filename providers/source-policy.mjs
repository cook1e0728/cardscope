import registry from '../data/source-registry.json' with { type: 'json' };

const byRuntimeProvider = new Map(registry.sources.filter(source => source.runtimeProvider).map(source => [source.runtimeProvider, source]));
const byId = new Map(registry.sources.map(source => [source.id, source]));
const DISPLAYABLE_IMAGE_RIGHTS = new Set(['licensed', 'partner-provided', 'user-provided']);

export function sourcePolicyForProvider(provider) { return byRuntimeProvider.get(provider) || null; }
export function sourceById(sourceId) { return byId.get(sourceId) || null; }
export function catalogCollectionAllowed(provider) { return sourcePolicyForProvider(provider)?.collectionEnabled === true; }
// A source that refused reuse: stored rows from it are not shown either.
export function sourceDisplayDenied(provider) {
  const entry = sourcePolicyForProvider(provider) || byId.get(provider);
  return entry?.metadataCollection === 'denied';
}
export function filterAllowedCatalogProviders(providers = []) { return providers.filter(catalogCollectionAllowed); }
export function imageCollectionAllowed(provider) { return sourcePolicyForProvider(provider)?.imagePolicy === 'rehost-permitted'; }
export function imageDisplayPolicies() { return { ...registry.imageDisplayPolicies }; }
export function imageRiskAcceptedSources() { return Object.entries(imageDisplayPolicies()).filter(([, policy]) => policy === 'risk-accepted').map(([source]) => source); }
export function imageRightsAllowDisplay(status, expiresAt = null, source = null) {
  const normalized = String(status || 'not-provided');
  if (normalized === 'not-displayable') return false;
  const policy = registry.imageDisplayPolicies?.[source];
  if (!['rights-approved', 'risk-accepted'].includes(policy)) return false;
  if (!DISPLAYABLE_IMAGE_RIGHTS.has(normalized) && !(policy === 'risk-accepted' && normalized === 'not-provided')) return false;
  return !expiresAt || new Date(expiresAt).getTime() > Date.now();
}

export function imageHostsForSource(sourceId) {
  const list = registry.imageHosts?.[sourceId];
  return Array.isArray(list) ? list.map(item => ({ ...item })) : [];
}

export function allImageHosts() {
  const out = {};
  for (const [sourceId, list] of Object.entries(registry.imageHosts || {})) {
    out[sourceId] = Array.isArray(list) ? list.map(item => ({ ...item })) : [];
  }
  return out;
}

export function curatedImageSourceAllowed(sourceId) {
  if (!sourceId || sourceDisplayDenied(sourceId)) return false;
  const policy = registry.imageDisplayPolicies?.[sourceId];
  if (policy !== 'risk-accepted') return false;
  const source = sourceById(sourceId);
  if (source?.access === 'link-only') return false;
  return imageHostsForSource(sourceId).length > 0;
}

function parseSafeHttpsImageUrl(rawUrl) {
  const raw = String(rawUrl || '').trim();
  if (!raw || raw.length > 1024 || /[\u0000-\u001f\u007f\\]/.test(raw)) return null;
  let url;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return null;
  if (/%2e|%2f|%5c|%00/i.test(url.pathname)) return null;
  let decoded;
  try { decoded = decodeURIComponent(url.pathname); } catch { return null; }
  if (decoded.includes('..') || /[\u0000-\u001f\u007f\\]/.test(decoded)) return null;
  return { hostname: url.hostname.toLowerCase(), pathname: decoded };
}

export function imageUrlMatchesSourceHost(sourceId, rawUrl) {
  const parsed = parseSafeHttpsImageUrl(rawUrl);
  if (!parsed) return false;
  const entries = imageHostsForSource(sourceId);
  return entries.some(entry => parsed.hostname === String(entry.host || '').toLowerCase() && parsed.pathname.startsWith(String(entry.pathPrefix || '/')));
}

export function findSourcesForImageUrl(rawUrl) {
  const parsed = parseSafeHttpsImageUrl(rawUrl);
  if (!parsed) return [];
  return Object.entries(registry.imageHosts || {})
    .filter(([, entries]) => Array.isArray(entries) && entries.some(entry => parsed.hostname === String(entry.host || '').toLowerCase() && parsed.pathname.startsWith(String(entry.pathPrefix || '/'))))
    .map(([sourceId]) => sourceId);
}

export function publicSourcePolicies() { return registry.sources.map(({ notes, ...source }) => ({ ...source, imageDisplayPolicy: registry.imageDisplayPolicies?.[source.id] || 'blocked', status: source.collectionEnabled ? 'enabled' : 'blocked' })); }
export function sourcePolicySummary() {
  const runtime = registry.sources.filter(source => source.runtimeProvider);
  return { version: registry.version, imageDisplayPolicyMode: 'per-source', reviewedAt: registry.reviewedAt, enabled: runtime.filter(source => source.collectionEnabled).length, blocked: runtime.filter(source => !source.collectionEnabled).length, total: runtime.length, unverifiedImageDisplayEnabled: registry.unverifiedImageDisplayEnabled === true, riskAcceptedAt: registry.riskAcceptedAt || null };
}

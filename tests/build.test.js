import test from 'node:test';
import assert from 'node:assert/strict';
import catalog from '../worker/catalog.json' with { type: 'json' };
import { validateBuild, handleBuild, handleStatus, resolveReleaseTag } from '../worker/build.js';
const workflow = catalog.workflows.find(w => w.id === 'build-x86-64-25.12.x.yml');
const body = () => ({ workflow: workflow.id, inputs: {}, selection: [] });
const context = (payload = body(), changes = {}) => ({ request: new Request('https://builder.example/api/build', { method: 'POST', headers: { Origin: 'https://builder.example', 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }), env: { GITHUB_TOKEN: 'private-token', ...changes } });
test('all workflows preserve defaults and allow empty selection', () => {
  assert.equal(catalog.workflows.length, 32);
  assert.equal(catalog.workflows.filter(w => w.distro === 'openwrt').length, 17);
  for (const w of catalog.workflows) { const result = validateBuild({ workflow: w.id, inputs: {}, selection: [] }); assert.equal(result.inputs.package_selection, '[]'); }
});
test('rejects unknown inputs, identifiers, shell injection and missing PPPoE', () => {
  for (const patch of [{ workflow: 'bad' }, { selection: ['bad'] }, { inputs: { other: 'bad' } }, { inputs: { custom_router_ip: '$(touch BAD)' } }, { inputs: { enable_pppoe: 'yes' } }, { inputs: { pppoe_password: 'a"; echo bad' } }, { inputs: { custom_router_ip: '999.1.1.1' } }]) assert.throws(() => validateBuild({ ...body(), ...patch }));
});
test('rejects conflicts and skipping imagebuilder with selected plugins', () => {
  const items = catalog.packages['25.12'];
  assert.throws(() => validateBuild({ ...body(), selection: items.filter(p => p.packages.includes('luci-app-run') || p.packages.includes('luci-app-quickfile')).map(p => p.id) }));
  const w = catalog.workflows.find(w => w.id === 'build-N1.yml');
  assert.throws(() => validateBuild({ workflow: w.id, inputs: { skip_imagebuilder: 'true' }, selection: [catalog.packages['24.10'][0].id] }));
});
test('origin and configuration reject before GitHub', async () => {
  const saved = globalThis.fetch; globalThis.fetch = () => { throw new Error('must not call GitHub'); };
  try {
    const ctx = context(); ctx.request = new Request('https://builder.example/api/build', { method: 'POST', body: '{}' }); assert.equal((await handleBuild(ctx)).status, 403);
    assert.equal((await handleBuild(context(body(), { GITHUB_TOKEN: '' }))).status, 503);
  } finally { globalThis.fetch = saved; }
});
test('dispatch requires no password and uses fixed repository and default branch without leaking secrets', async () => {
  const saved = globalThis.fetch; const calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url, init }); return calls.length === 1 ? Response.json({ default_branch: 'main' }) : new Response(null, { status: 204 }); };
  try {
    const response = await handleBuild(context()); assert.equal(response.status, 202);
    assert.equal(calls.length, 2); assert.match(calls[1].url, /huaheshikai\/ImmortalWrt-ImageBuilder/);
    const payload = JSON.parse(calls[1].init.body); assert.equal(payload.ref, 'main'); assert.equal(payload.inputs.package_selection, '[]');
    const result = await response.text(); assert.ok(!result.includes('private-token'));
  } finally { globalThis.fetch = saved; }
});
test('GitHub rejection and connection failure give actionable messages', async () => {
  const saved = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(null, { status: 403 }); assert.equal((await handleBuild(context())).status, 502);
    globalThis.fetch = async () => { throw new Error('private-token'); }; const response = await handleBuild(context()); assert.equal(response.status, 502); assert.ok(!(await response.text()).includes('private-token'));
  } finally { globalThis.fetch = saved; }
});
test('status endpoint returns direct release download links after build succeeds', async () => {
  const ow = catalog.workflows.find(w => w.id === 'build-openwrt-wireless-router-25.12.x.yml');
  assert.equal(resolveReleaseTag(ow, { profile: 'glinet_gl-mt6000' }), 'OpenWrt-glinet_gl-mt6000');
  const saved = globalThis.fetch;
  globalThis.fetch = async url => {
    if (url.includes('/actions/runs/12345')) {
      return Response.json({ id: 12345, run_number: 88, status: 'completed', conclusion: 'success', html_url: 'https://github.com/huaheshikai/ImmortalWrt-ImageBuilder/actions/runs/12345', created_at: '2026-12-20T12:00:00Z', updated_at: '2026-12-20T12:05:00Z' });
    }
    if (url.includes('/releases/tags/OpenWrt-x86-64')) {
      return Response.json({ html_url: 'https://github.com/huaheshikai/ImmortalWrt-ImageBuilder/releases/tag/OpenWrt-x86-64', assets: [{ name: 'openwrt-25.12.6-x86-64-generic-squashfs-combined-efi.img.gz', size: 104857600, updated_at: '2026-12-20T12:04:50Z', browser_download_url: 'https://github.com/huaheshikai/ImmortalWrt-ImageBuilder/releases/download/OpenWrt-x86-64/openwrt-25.12.6-x86-64-generic-squashfs-combined-efi.img.gz' }] });
    }
    throw new Error(`unexpected url: ${url}`);
  };
  try {
    const req = new Request('https://builder.example/api/status?workflow=build-openwrt-x86-64-25.12.x.yml&runId=12345&tag=OpenWrt-x86-64', { headers: { 'Sec-Fetch-Site': 'same-origin' } });
    const res = await handleStatus({ request: req, env: { GITHUB_TOKEN: 'private-token' } });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.status, 'completed');
    assert.equal(data.conclusion, 'success');
    assert.equal(data.assets.length, 1);
    assert.equal(data.assets[0].downloadUrl, 'https://gh.321122.xyz/https://github.com/huaheshikai/ImmortalWrt-ImageBuilder/releases/download/OpenWrt-x86-64/openwrt-25.12.6-x86-64-generic-squashfs-combined-efi.img.gz');
  } finally { globalThis.fetch = saved; }
});

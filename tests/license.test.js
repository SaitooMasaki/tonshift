'use strict';

// ライセンス処理（licensing/ と utils/storage.js の getIsPro）の単体テスト
// chrome.storage.local と fetch をモックし、通常スクリプトを vm で読み込む。
//   node --test tests/license.test.js

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const SCRIPTS = [
  'licensing/license-client.classic.js',
  'licensing/license-config.js',
  'licensing/license.js',
  'utils/storage.js'
];

/** モック付きの実行環境を作る。apiHandler(action, params) が { status, body } か 'network' を返す */
function createEnv(initialData, apiHandler) {
  const data = { ...initialData };
  const calls = [];
  const storageLocal = {
    async get(keys) {
      const ks = Array.isArray(keys) ? keys : typeof keys === 'string' ? [keys] : Object.keys(keys || {});
      const out = {};
      for (const k of ks) if (k in data) out[k] = structuredClone(data[k]);
      return out;
    },
    async set(items) {
      Object.assign(data, structuredClone(items));
    },
    async remove(keys) {
      for (const k of Array.isArray(keys) ? keys : [keys]) delete data[k];
    }
  };
  // ToneShiftStorage はコールバック形式でも呼ぶ
  const wrappedLocal = {
    get(keys, cb) {
      const p = storageLocal.get(keys);
      if (cb) p.then(cb);
      return p;
    },
    set(items, cb) {
      const p = storageLocal.set(items);
      if (cb) p.then(cb);
      return p;
    },
    remove: storageLocal.remove
  };

  async function fetchImpl(url, opts) {
    const action = url.split('/').pop();
    const params = JSON.parse(opts.body);
    calls.push({ url, action, params });
    const result = await apiHandler(action, params);
    if (result === 'network') throw new Error('network down');
    return { status: result.status || 200, json: async () => result.body };
  }

  const context = vm.createContext({
    chrome: { storage: { local: wrappedLocal, onChanged: { addListener() {}, removeListener() {} } } },
    fetch: fetchImpl,
    crypto: globalThis.crypto,
    AbortController,
    setTimeout,
    clearTimeout,
    console
  });
  context.globalThis = context;
  for (const file of SCRIPTS) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), context, { filename: file });
  }
  // const で宣言されたグローバルは context のプロパティにならないため、式で取り出す
  const ToneShiftStorage = vm.runInContext('ToneShiftStorage', context);
  return { context, data, calls, license: context.ToneShiftLicense, storage: ToneShiftStorage };
}

function okBody(product = 'toneshift', extra = {}) {
  return {
    activated: true,
    valid: true,
    license_key: { status: 'active', key: 'K' },
    instance: { id: 'inst-1' },
    meta: { product, plan: 'pro', type: 'subscription' },
    ...extra
  };
}

test('config は toneshift / sandbox か production の接続先を持つ', () => {
  const { context } = createEnv({}, () => 'network');
  const cfg = context.TONESHIFT_LICENSE_CONFIG;
  assert.equal(cfg.product, 'toneshift');
  assert.match(cfg.apiBase, /^https:\/\/license-api(-sandbox)?\.m-masaki-sm\.workers\.dev$/);
  assert.ok(cfg.portalUrl.startsWith('https://billing.stripe.com/'));
});

test('キーなし → Free、通信しない', async () => {
  const env = createEnv({}, () => assert.fail('通信してはいけない'));
  const status = await env.license.revalidateIfNeeded(true);
  assert.equal(status.isPro, false);
  assert.equal(await env.storage.getIsPro(), false);
  assert.equal(env.calls.length, 0);
});

test('旧 LS キーを自動移行し、旧ストレージを消す', async () => {
  const env = createEnv({ licenseKey: 'LS-OLD-KEY', isPro: true, proEmail: 'a@example.com' }, (action) => {
    assert.equal(action, 'activate');
    return { body: okBody() };
  });
  // 移行前でも、旧キーが Pro なら Pro とみなす
  assert.equal(await env.storage.getIsPro(), true);
  const status = await env.license.revalidateIfNeeded(false);
  assert.equal(status.isPro, true);
  assert.equal(env.calls[0].params.license_key, 'LS-OLD-KEY');
  assert.match(env.calls[0].params.instance_name, /^toneshift-/);
  assert.equal(env.data.licenseKey, undefined);
  assert.equal(env.data.isPro, undefined);
  assert.equal(env.data.proEmail, undefined);
  assert.equal(env.data.license_v2.instance_id, 'inst-1');
  assert.equal(await env.storage.getIsPro(), true);
});

test('旧キーの移行に失敗しても移行期間中は Pro を維持し、旧キーは残す', async () => {
  const env = createEnv({ licenseKey: 'LS-OLD-KEY', isPro: true }, () => 'network');
  const status = await env.license.revalidateIfNeeded(false);
  assert.equal(status.isPro, true);
  assert.equal(status.reason, 'legacy_migration_pending');
  assert.equal(env.data.licenseKey, 'LS-OLD-KEY');
  assert.equal(await env.storage.getIsPro(), true);
});

test('旧キーが Free（isPro:false）なら移行失敗時も Free', async () => {
  const env = createEnv({ licenseKey: 'LS-OLD-KEY', isPro: false }, () => ({ status: 404, body: { activated: false, error: 'license_key_not_found' } }));
  const status = await env.license.revalidateIfNeeded(false);
  assert.equal(status.isPro, false);
  assert.equal(await env.storage.getIsPro(), false);
});

test('別商品のキーは拒否し、消費した instance を解除する', async () => {
  const env = createEnv({}, (action) => {
    if (action === 'activate') return { body: okBody('accesslens') };
    if (action === 'deactivate') return { body: { deactivated: true } };
    return assert.fail(`想定外: ${action}`);
  });
  const result = await env.license.activate('ALENS-XXXX');
  assert.equal(result.activated, false);
  assert.match(result.error, /different product/);
  assert.deepEqual(env.calls.map((c) => c.action), ['activate', 'deactivate']);
  assert.equal(await env.storage.getIsPro(), false);
});

test('activate → Pro、valid:false（解約）で即 Free', async () => {
  let valid = true;
  const env = createEnv({}, (action) => {
    if (action === 'activate') return { body: okBody() };
    if (action === 'validate') {
      return valid
        ? { body: okBody() }
        : { body: { valid: false, error: 'license_inactive', license_key: { status: 'inactive' }, meta: { product: 'toneshift' } } };
    }
    return assert.fail(`想定外: ${action}`);
  });
  assert.equal((await env.license.activate('TSHIFT-AAAA')).activated, true);
  assert.equal(await env.storage.getIsPro(), true);
  valid = false;
  const status = await env.license.revalidateIfNeeded(true);
  assert.equal(status.isPro, false);
  const info = await env.license.getLicenseInfo();
  assert.equal(info.reason, 'invalid');
  assert.equal(info.keyStatus, 'inactive');
  assert.equal(await env.storage.getIsPro(), false);
});

test('通信失敗は 7 日以内なら Pro 維持、超えたら Free', async () => {
  const DAY = 24 * 60 * 60 * 1000;
  const env = createEnv({}, () => ({ body: okBody() }));
  await env.license.activate('TSHIFT-AAAA');
  const state = env.data.license_v2;
  const computeStatus = env.context.LicenseClient.computeStatus;
  assert.equal(computeStatus(state, state.last_success_at + 6 * DAY).isPro, true);
  assert.equal(computeStatus(state, state.last_success_at + 8 * DAY).isPro, false);
});

test('deactivate で状態を消して Free に戻る', async () => {
  const env = createEnv({}, (action) => {
    if (action === 'activate') return { body: okBody() };
    if (action === 'deactivate') return { body: { deactivated: true } };
    return assert.fail(`想定外: ${action}`);
  });
  await env.license.activate('TSHIFT-AAAA');
  const result = await env.license.deactivate();
  assert.equal(result.deactivated, true);
  assert.equal(env.data.license_v2, undefined);
  assert.equal(await env.storage.getIsPro(), false);
});

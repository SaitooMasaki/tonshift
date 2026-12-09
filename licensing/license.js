// ToneShift のライセンス処理（共通モジュール license-client.classic.js の薄いラッパー）
//
// 判定ロジックはすべて license-client.classic.js にあり、状態は license_v2 だけで管理する。
// Lemon Squeezy 時代のキー（local.licenseKey / local.isPro）は legacy として自動移行する。
// 読み込み順: license-client.classic.js → license-config.js → このファイル

(function () {
  if (typeof LicenseClient === 'undefined' || typeof TONESHIFT_LICENSE_CONFIG === 'undefined') {
    throw new Error('ToneShiftLicense: license-client.classic.js と license-config.js を先に読み込んでください');
  }

  // LS 時代に使っていたストレージのキー
  const LEGACY_KEYS = ['licenseKey', 'isPro', 'proEmail'];

  const legacy = {
    async read() {
      const data = await chrome.storage.local.get(['licenseKey', 'isPro']);
      const key = typeof data.licenseKey === 'string' ? data.licenseKey.trim() : '';
      if (!key) return null;
      return { key, wasPro: data.isPro === true, plan: 'pro' };
    },
    async clear() {
      await chrome.storage.local.remove(LEGACY_KEYS);
    }
  };

  const client = LicenseClient.createLicenseClient({ ...TONESHIFT_LICENSE_CONFIG, legacy });

  /** 画面表示用の状態（通信しない） */
  async function getLicenseInfo() {
    const state = await client.getState();
    const status = LicenseClient.computeStatus(state);
    return {
      licenseKey: (state && state.key) || '',
      isPro: status.isPro,
      plan: status.plan,
      reason: status.reason,
      keyStatus: (state && state.status) || null,
      lastCheckedAt: (state && state.checked_at) || 0,
      error: (state && state.error) || null
    };
  }

  globalThis.ToneShiftLicense = Object.freeze({
    getLicenseInfo,
    getStatus: () => client.getStatus(),
    activate: (key) => client.activate(key),
    validate: () => client.validate(),
    deactivate: () => client.deactivate(),
    revalidateIfNeeded: (force = false) => client.revalidateIfNeeded({ force }),
    getCheckoutUrl: (plan) => client.getCheckoutUrl(plan),
    getPortalUrl: () => client.getPortalUrl(),
    onChange: (callback) => client.onChange(callback)
  });
})();

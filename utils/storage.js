// chrome.storage wrapper
const ToneShiftStorage = (() => {
  function get(keys) {
    return new Promise((resolve) => {
      chrome.storage.local.get(keys, resolve);
    });
  }

  function set(items) {
    return new Promise((resolve) => {
      chrome.storage.local.set(items, resolve);
    });
  }

  async function getApiKey() {
    const result = await get(['apiKey']);
    return result.apiKey || '';
  }

  async function saveApiKey(key) {
    await set({ apiKey: key });
  }

  // Pro 判定（通信しない）。license_v2 を共通モジュールの computeStatus で判定する。
  // まだ移行処理が走っていない旧 LS キー（licenseKey + isPro）は、移行期間中だけ Pro とみなす。
  async function getIsPro() {
    if (typeof LicenseClient === 'undefined') {
      throw new Error('ToneShiftStorage.getIsPro: license-client.classic.js が読み込まれていません');
    }
    const key = LicenseClient.STATE_STORAGE_KEY;
    const result = await get([key, 'licenseKey', 'isPro']);
    if (result[key]) return LicenseClient.computeStatus(result[key]).isPro;
    const hasLegacyPro = Boolean(result.licenseKey) && result.isPro === true;
    return hasLegacyPro && Date.now() <= LicenseClient.LEGACY_MIGRATION_UNTIL;
  }

  async function getDefaultTone() {
    const result = await get(['defaultTone']);
    return result.defaultTone || 'Professional';
  }

  async function getExtensionEnabled() {
    const result = await get(['extensionEnabled']);
    return result.extensionEnabled !== false;
  }

  async function getSiteEnabled(hostname) {
    const result = await get(['siteEnabled']);
    const siteEnabled = result.siteEnabled || {};
    return siteEnabled[hostname] !== false;
  }

  async function getCustomTones() {
    const result = await get(['customTones']);
    return result.customTones || [];
  }

  // 使用回数の管理（日付付き）
  async function getUsageToday() {
    const result = await get(['usageData']);
    const today = new Date().toISOString().slice(0, 10);
    const usage = result.usageData || {};
    if (usage.date !== today) {
      return 0;
    }
    return usage.count || 0;
  }

  async function incrementUsage() {
    const result = await get(['usageData']);
    const today = new Date().toISOString().slice(0, 10);
    const usage = result.usageData || {};
    const newCount = usage.date === today ? (usage.count || 0) + 1 : 1;
    await set({ usageData: { date: today, count: newCount } });
    return newCount;
  }

  async function resetUsage() {
    await set({ usageData: { date: new Date().toISOString().slice(0, 10), count: 0 } });
  }

  return {
    get,
    set,
    getApiKey,
    saveApiKey,
    getIsPro,
    getDefaultTone,
    getExtensionEnabled,
    getSiteEnabled,
    getCustomTones,
    getUsageToday,
    incrementUsage,
    resetUsage
  };
})();

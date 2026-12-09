const FREE_DAILY_LIMIT = 10;

async function init() {
  const [apiKey, isPro, usageCount, extensionEnabled, siteEnabled] = await Promise.all([
    ToneShiftStorage.getApiKey(),
    ToneShiftStorage.getIsPro(),
    ToneShiftStorage.getUsageToday(),
    ToneShiftStorage.getExtensionEnabled(),
    ToneShiftStorage.get(['siteEnabled'])
  ]);

  const sites = siteEnabled.siteEnabled || {
    'mail.google.com': true,
    'www.linkedin.com': true,
    'twitter.com': true,
    'x.com': true
  };

  // APIキー状態
  const apiKeyBadge = document.getElementById('api-key-badge');
  if (apiKey) {
    apiKeyBadge.textContent = 'Set ✓';
    apiKeyBadge.className = 'badge badge-ok';
  } else {
    apiKeyBadge.textContent = 'Not set';
    apiKeyBadge.className = 'badge badge-error';
  }

  // Proバッジ
  const planBadge = document.getElementById('plan-badge');
  if (isPro) {
    planBadge.textContent = '✨ Pro';
    planBadge.className = 'badge badge-pro';
    document.getElementById('usage-section').style.display = 'none';
    document.getElementById('upgrade-section').style.display = 'none';
  } else {
    planBadge.textContent = 'Free';
    planBadge.className = 'badge badge-free';
    document.getElementById('upgrade-section').style.display = 'block';
    updateUsageBar(usageCount);
  }

  // 拡張機能トグル
  const extToggle = document.getElementById('extension-toggle');
  extToggle.checked = extensionEnabled;
  extToggle.addEventListener('change', async () => {
    await ToneShiftStorage.set({ extensionEnabled: extToggle.checked });
  });

  // サイトごとのトグル
  document.querySelectorAll('.site-toggle').forEach((toggle) => {
    const site = toggle.dataset.site;
    toggle.checked = sites[site] !== false;
    toggle.addEventListener('change', async () => {
      const current = (await ToneShiftStorage.get(['siteEnabled'])).siteEnabled || {};
      current[site] = toggle.checked;
      // x.comとtwitter.comは連動
      if (site === 'twitter.com') current['x.com'] = toggle.checked;
      if (site === 'x.com') current['twitter.com'] = toggle.checked;
      await ToneShiftStorage.set({ siteEnabled: current });
    });
  });

  // Upgradeボタン（決済リンクは background が license-config.js から開く）
  const upgradeBtn = document.getElementById('upgrade-btn');
  if (upgradeBtn) {
    upgradeBtn.addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: 'OPEN_PAYMENT' }, (res) => {
        if (chrome.runtime.lastError || !res || !res.success) {
          ToneShiftLogger.error('決済ページを開けませんでした', chrome.runtime.lastError?.message || res?.error);
        }
      });
    });
  }

  // Settingsボタン
  document.getElementById('settings-btn').addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
  });

  // Pro状態を最新化（24 時間たっていれば検証）。結果が変わったら表示し直す
  chrome.runtime.sendMessage({ type: 'SYNC_PRO' }, (res) => {
    if (chrome.runtime.lastError) {
      ToneShiftLogger.warn('Pro 状態の更新に失敗しました', chrome.runtime.lastError.message);
      return;
    }
    if (res && res.success && res.isPro !== isPro) location.reload();
  });
}

function updateUsageBar(count) {
  const countEl = document.getElementById('usage-count');
  const fillEl = document.getElementById('usage-fill');
  if (!countEl || !fillEl) return;

  countEl.textContent = `${count} / ${FREE_DAILY_LIMIT}`;
  const pct = Math.min(100, (count / FREE_DAILY_LIMIT) * 100);
  fillEl.style.width = `${pct}%`;

  if (pct >= 100) {
    fillEl.style.background = '#e53e3e';
  } else if (pct >= 70) {
    fillEl.style.background = 'linear-gradient(90deg, #6C47FF, #f6ad55)';
  }
}

document.addEventListener('DOMContentLoaded', () => {
  init().catch((err) => ToneShiftLogger.error('ポップアップの初期化に失敗しました', err));
});

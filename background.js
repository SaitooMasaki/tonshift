// ToneShift Service Worker
// 課金: Stripe + license-api（共通モジュール licensing/license-client.classic.js）

importScripts(
  'utils/logger.js',
  'licensing/license-client.classic.js',
  'licensing/license-config.js',
  'licensing/license.js'
);

const REVALIDATE_ALARM = 'toneshift_revalidate_license';

// ライセンスを検証する（24 時間たっていなければ通信しない）。旧 LS キーの移行もここで行う
async function revalidateLicense(force = false) {
  try {
    const status = await ToneShiftLicense.revalidateIfNeeded(force);
    ToneShiftLogger.info('license status:', status.reason);
    return status;
  } catch (err) {
    ToneShiftLogger.warn('license revalidation failed —', err);
    return null;
  }
}

function ensureRevalidateAlarm() {
  chrome.alarms.get(REVALIDATE_ALARM, (alarm) => {
    if (!alarm) chrome.alarms.create(REVALIDATE_ALARM, { periodInMinutes: 60 * 24 });
  });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === REVALIDATE_ALARM) revalidateLicense(true);
});

// インストール時・起動時に初期化
chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get(['siteEnabled', 'defaultTone', 'extensionEnabled'], (result) => {
    const defaults = {};
    if (!result.siteEnabled) {
      defaults.siteEnabled = {
        'mail.google.com': true,
        'www.linkedin.com': true,
        'twitter.com': true,
        'x.com': true
      };
    }
    if (!result.defaultTone) defaults.defaultTone = 'Professional';
    if (result.extensionEnabled === undefined) defaults.extensionEnabled = true;
    if (Object.keys(defaults).length > 0) {
      chrome.storage.local.set(defaults);
    }
  });
  ensureRevalidateAlarm();
  revalidateLicense();
});

chrome.runtime.onStartup.addListener(() => {
  ensureRevalidateAlarm();
  revalidateLicense();
});

// content scriptの注入
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'complete') return;
  if (!tab.url) return;

  const supportedHosts = [
    'mail.google.com',
    'www.linkedin.com',
    'twitter.com',
    'x.com'
  ];

  let hostname = '';
  try {
    const url = new URL(tab.url);
    if (!supportedHosts.includes(url.hostname)) return;
    hostname = url.hostname;
  } catch {
    return;
  }

  chrome.storage.local.get(['extensionEnabled', 'siteEnabled'], (result) => {
    if (!result.extensionEnabled) return;
    const siteEnabled = result.siteEnabled || {};
    if (siteEnabled[hostname] === false) return;

    chrome.scripting.executeScript({
      target: { tabId },
      files: [
        'utils/storage.js',
        'utils/sites.js',
        'licensing/license-client.classic.js',
        'api/claude.js',
        'content/context.js',
        'content/ui.js',
        'content/content.js'
      ]
    }).catch(() => {
      // すでに注入済みの場合は無視
    });
  });
});

// メッセージハンドラ
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'OPEN_PAYMENT') {
    // Stripe の決済リンクを開く
    const url = ToneShiftLicense.getCheckoutUrl('pro');
    if (!url) {
      ToneShiftLogger.error('checkout URL が設定されていません');
      sendResponse({ success: false, error: 'checkout_url_missing' });
      return;
    }
    chrome.tabs.create({ url });
    sendResponse({ success: true });
  }
  if (message.type === 'OPEN_OPTIONS') {
    chrome.runtime.openOptionsPage();
    sendResponse({ success: true });
  }
  if (message.type === 'SYNC_PRO') {
    // 画面を開いたときに呼ばれる。24 時間たっていれば検証する（非同期で応答）
    revalidateLicense(false).then((status) => {
      sendResponse({ success: Boolean(status), isPro: Boolean(status && status.isPro) });
    });
    return true;
  }
});

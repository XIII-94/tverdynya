// =========================================================================
// АДАПТЕР ПЛАТФОРМЫ VK PLAY / VK BRIDGE И ЗАЩИТА IFRAME
// =========================================================================
let vkBridgeReady = false;

export function safeStorageGet(key) {
  try {
    return window.localStorage ? window.localStorage.getItem(key) : null;
  } catch (e) {
    return null;
  }
}

export function safeStorageSet(key, val) {
  try {
    if (window.localStorage) window.localStorage.setItem(key, val);
  } catch (e) {}
}

export function isPlatformConnected() {
  return Boolean(vkBridgeReady || window.ysdk || window.vkBridge || window.PLATFORM_LEADERBOARD_SUBMIT);
}

export function initPlatformBridge() {
  try {
    if (window.vkBridge && typeof window.vkBridge.send === 'function') {
      window.vkBridge.send('VKWebAppInit')
        .then(() => { vkBridgeReady = true; })
        .catch(() => {});
    }
  } catch (e) {}
}

export function submitPlatformScore(wavesCleared, totalKills, playerName) {
  try {
    if (typeof window.PLATFORM_LEADERBOARD_SUBMIT === 'function') {
      window.PLATFORM_LEADERBOARD_SUBMIT({ waves: wavesCleared, kills: totalKills, name: playerName });
    }
    if (window.ysdk && typeof window.ysdk.getLeaderboards === 'function') {
      window.ysdk.getLeaderboards().then(lb => {
        if (lb && typeof lb.setLeaderboardScore === 'function') {
          lb.setLeaderboardScore('waves_cleared', wavesCleared, JSON.stringify({ kills: totalKills }));
        }
      }).catch(() => {});
    }
    if (window.vkBridge && typeof window.vkBridge.send === 'function') {
      window.vkBridge.send('VKWebAppShowLeaderBoardBox', { user_result: wavesCleared }).catch(() => {});
    }
  } catch (e) {}
}

export function setupIframeGuards(onAutoPause) {
  document.addEventListener('pointerlockerror', () => {
    const el = document.getElementById('pointer-lock-prompt');
    if (el) {
      el.style.display = 'block';
      const firstDiv = el.querySelector('div');
      if (firstDiv) {
        firstDiv.textContent = 'Кликните по центру экрана (если браузер блокирует захват мыши в iframe — разрешите Pointer Lock)';
      }
    }
  });

  window.addEventListener('blur', () => {
    if (typeof onAutoPause === 'function') onAutoPause();
  });
}

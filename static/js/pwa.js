/* FoodGuardian AI - Progressive Web App (PWA) Registration */
(function (global) {
  'use strict';

  let deferredInstallPrompt = null;

  if ('serviceWorker' in navigator) {
    global.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
        // Non-fatal in restricted or non-HTTPS environments
      });
    });
  }

  global.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    const btn = document.getElementById('pwa-install-btn');
    if (btn) btn.hidden = false;
  });

  async function triggerPWAInstall() {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    try {
      await deferredInstallPrompt.userChoice;
    } catch (_) {}
    deferredInstallPrompt = null;
    const btn = document.getElementById('pwa-install-btn');
    if (btn) btn.hidden = true;
  }

  global.triggerPWAInstall = triggerPWAInstall;
})(window);

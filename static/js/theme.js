/* FoodGuardian AI - Light/Dark Theme Controller */
(function (global) {
  'use strict';

  const THEME_STORAGE_KEY = 'fgai_theme';

  function getPreferredTheme() {
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === 'dark' || saved === 'light') return saved;
    } catch (_) {}
    if (global.matchMedia && global.matchMedia('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }
    return 'light';
  }

  function applyTheme(theme, persist = false) {
    const normalized = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', normalized);

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', normalized === 'dark' ? '#121813' : '#2D3A2B');
    }

    if (persist) {
      try {
        localStorage.setItem(THEME_STORAGE_KEY, normalized);
      } catch (_) {}
    }

    updateThemeButton(normalized);
  }

  function updateThemeButton(theme) {
    const btn = document.getElementById('theme-switcher');
    const icon = document.getElementById('theme-switcher-icon');
    if (!btn || !icon) return;

    const isDark = theme === 'dark';
    icon.textContent = isDark ? '☀' : '☾';
    const label = global.i18n
      ? global.i18n.t(isDark ? 'common.switch_to_light' : 'common.switch_to_dark')
      : (isDark ? '切换浅色模式' : '切换深色模式');
    btn.title = label;
    btn.setAttribute('aria-label', label);
    btn.setAttribute('aria-pressed', String(isDark));
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme') || 'light';
    const next = current === 'dark' ? 'light' : 'dark';
    applyTheme(next, true);
    if (typeof global.showToast === 'function') {
      const msg = global.i18n
        ? global.i18n.t(next === 'dark' ? 'common.theme_dark_enabled' : 'common.theme_light_enabled')
        : (next === 'dark' ? '已切换深色森林主题' : '已切换浅色暖白主题');
      global.showToast(msg);
    }
    if (typeof global.refreshHomeVisualizations === 'function') {
      global.refreshHomeVisualizations();
    }
  }

  // Apply immediately on script evaluation to avoid flash
  applyTheme(getPreferredTheme(), false);

  document.addEventListener('DOMContentLoaded', () => {
    updateThemeButton(document.documentElement.getAttribute('data-theme') || 'light');
  });

  global.toggleTheme = toggleTheme;
  global.FGTheme = { applyTheme, toggleTheme, getPreferredTheme, updateThemeButton };
})(window);

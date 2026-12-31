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
      metaTheme.setAttribute('content', normalized === 'dark' ? '#101712' : '#2A7B56');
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
    icon.innerHTML = isDark
      ? '<svg class="fg-ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2.5 12h2M19.5 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>'
      : '<svg class="fg-ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20.2 14.4A8.4 8.4 0 1 1 9.6 3.8a6.6 6.6 0 0 0 10.6 10.6Z"/></svg>';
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

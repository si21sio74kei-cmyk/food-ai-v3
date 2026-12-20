// ==================== 认证模块 ====================
// 从 app.js 拆分而出（适度模块化），依赖全局状态与工具函数（showToast 等）。
function translateAuthError(msg) {
    if (window.i18n && msg) {
        for (const [cn, key] of Object.entries(AUTH_ERROR_MAP)) {
            if (msg.includes(cn)) return window.i18n.t(key);
        }
    }
    return msg || '操作失败，请稍后重试';
}

function rememberAuthUsername(username) {
    try {
        if (username) localStorage.setItem(AUTH_LAST_USERNAME_KEY, username);
    } catch (e) {
        console.warn('无法记住账号:', e);
    }
}

async function saveShoppingPriceFeedback() {
    const actualPrice = parseFloat(document.getElementById('shopping-actual-price').value);
    const province = document.getElementById('shopping-province').value;
    const city = document.getElementById('shopping-city').value.trim();
    const region = [province, city].filter(Boolean).join(' ');
    if (!Number.isFinite(actualPrice) || actualPrice <= 0) {
        showToast(window.i18n ? window.i18n.t('shopping.actual_price_invalid') : '请输入有效的实际总价');
        return;
    }
    try {
        const result = await safeApiCall('/api/shopping/price-feedback', {
            body: {
                actual_total: actualPrice,
                region,
                dishes: document.getElementById('shopping-dishes').value.trim(),
                people_num: parseInt(document.getElementById('shopping-people').value) || 1
            }
        });
        if (result.success) {
            document.getElementById('shopping-actual-price').value = '';
            showToast(window.i18n ? window.i18n.t('shopping.actual_price_saved') : '实际价格已保存，将用于下次校准');
            await loadData();
        }
    } catch (error) {
        showToast(window.i18n ? window.i18n.t('common.save_failed') : '保存失败');
    }
}

function getRememberedAuthUsername() {
    try {
        return localStorage.getItem(AUTH_LAST_USERNAME_KEY) || '';
    } catch (e) {
        return '';
    }
}

function updateAuthUI() {
    const icon = document.getElementById('auth-icon');
    const btn = document.getElementById('auth-btn');
    if (!icon || !btn) return;
    if (currentUser) {
        icon.textContent = '😊';
        btn.title = currentUser.username;
    } else {
        icon.textContent = isGuestMode ? '👤' : '👤';
        btn.title = window.i18n
            ? window.i18n.t(isGuestMode ? 'auth.guest_mode_enabled' : 'auth.login_title')
            : (isGuestMode ? '游客模式 · 数据不会保存' : '账号登录');
    }
}

function handleAuthButtonClick() {
    openAuthModal();
}

function openAuthModal() {
    document.getElementById('auth-modal').style.display = 'flex';
    document.body.style.overflow = 'hidden';
    document.getElementById('auth-error').textContent = '';
    const loggedView = document.getElementById('auth-logged-view');
    const formView = document.getElementById('auth-form-view');
    document.getElementById('auth-recovery-view').style.display = 'none';
    document.getElementById('auth-delete-view').style.display = 'none';

    // 🔐 强制登录模式（账号系统已启用且未登录）：隐藏关闭按钮 + 切换提示文案
    const forced = authEnabled && !currentUser;
    const closeBtn = document.getElementById('auth-close-btn');
    if (closeBtn) closeBtn.style.display = forced ? 'none' : 'block';
    const hint = document.getElementById('auth-guest-hint');
    if (hint) {
        hint.textContent = window.i18n
            ? window.i18n.t(forced ? 'auth.required_hint' : 'auth.guest_hint')
            : (forced ? '🔐 请登录或注册后开始使用' : '💡 游客模式下数据仅保存在本机，登录后云端同步');
    }

    if (currentUser) {
        loggedView.style.display = 'block';
        formView.style.display = 'none';
        document.getElementById('auth-logged-username').textContent = currentUser.username || '';
    } else {
        loggedView.style.display = 'none';
        formView.style.display = 'block';
        switchAuthTab(authMode);
        const usernameInput = document.getElementById('auth-username');
        if (usernameInput && !usernameInput.value.trim()) {
            usernameInput.value = getRememberedAuthUsername();
        }
        // 🔒 每次打开弹窗都重置密码框：清空残留输入并恢复为掩码显示
        const passwordInput = document.getElementById('auth-password');
        if (passwordInput) {
            passwordInput.value = '';
            passwordInput.type = 'password';
            const toggleBtn = passwordInput.parentElement ? passwordInput.parentElement.querySelector('button') : null;
            if (toggleBtn) {
                toggleBtn.textContent = window.i18n
                    ? window.i18n.t('auth.show_password')
                    : '显示';
            }
        }
        requestAnimationFrame(() => {
            if (usernameInput) usernameInput.focus();
        });
    }
}

function tryCloseAuthModal() {
    // 🔐 强制登录模式：未登录不可关闭（点击遮罩/❌ 均无效，必须登录或注册）
    if (authEnabled && !currentUser) return;
    closeAuthModal();
}

// 🧑‍💻 游客模式：无需登录直接使用全部功能，数据仅存内存、刷新即清零
function enterGuestMode() {
    isGuestMode = true;
    closeAuthModal();
    const msg = window.i18n ? window.i18n.t('auth.guest_mode_enabled') : '已进入游客模式，数据不会保存（刷新即清空）';
    showToast(msg);
}

function closeAuthModal() {
    document.getElementById('auth-modal').style.display = 'none';
    document.body.style.overflow = '';
}

function switchAuthTab(mode) {
    authMode = mode;
    const loginTab = document.getElementById('auth-tab-login');
    const registerTab = document.getElementById('auth-tab-register');
    const submitBtn = document.getElementById('auth-submit-btn');
    const passwordInput = document.getElementById('auth-password');
    const forgotButton = document.getElementById('auth-forgot-btn');
    // 使用 CSS 变量而非硬编码色值，保证深色模式一致
    const activeBg = 'var(--card-bg)';
    const activeShadow = 'var(--shadow-sm)';
    const activeColor = 'var(--text-primary)';
    const idleBg = 'transparent';
    const idleColor = 'var(--text-secondary)';
    if (mode === 'login') {
        loginTab.style.background = activeBg;
        loginTab.style.boxShadow = activeShadow;
        loginTab.style.color = activeColor;
        registerTab.style.background = idleBg;
        registerTab.style.boxShadow = 'none';
        registerTab.style.color = idleColor;
        submitBtn.textContent = window.i18n ? window.i18n.t('auth.login_button') : '🔑 登录';
        if (passwordInput) passwordInput.autocomplete = 'current-password';
        if (forgotButton) forgotButton.style.display = 'block';
    } else {
        registerTab.style.background = activeBg;
        registerTab.style.boxShadow = activeShadow;
        registerTab.style.color = activeColor;
        loginTab.style.background = idleBg;
        loginTab.style.boxShadow = 'none';
        loginTab.style.color = idleColor;
        submitBtn.textContent = window.i18n ? window.i18n.t('auth.register_button') : '✨ 创建账号';
        if (passwordInput) passwordInput.autocomplete = 'new-password';
        if (forgotButton) forgotButton.style.display = 'none';
    }
    document.getElementById('auth-error').textContent = '';
}

async function submitAuth() {
    const username = document.getElementById('auth-username').value.trim();
    const password = document.getElementById('auth-password').value;
    const errorEl = document.getElementById('auth-error');
    const submitBtn = document.getElementById('auth-submit-btn');

    if (!username || !password) {
        errorEl.textContent = window.i18n ? window.i18n.t('auth.error_empty') : '请输入用户名和密码';
        return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = window.i18n ? window.i18n.t('auth.processing') : '⏳ 处理中...';

    try {
        const response = await fetch(`/api/auth/${authMode}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password })
        });
        const result = await response.json();

        if (result.success) {
            currentUser = result.user;
            rememberAuthUsername(currentUser && currentUser.username ? currentUser.username : username);
            updateAuthUI();
            const msg = authMode === 'login'
                ? (window.i18n ? window.i18n.t('auth.login_success') : '✅ 登录成功，已加载您的云端数据')
                : (window.i18n ? window.i18n.t('auth.register_success') : '🎉 注册成功，数据已开始云端同步！');
            // 🔧 时序修复：先等该账号云端数据完全加载并刷新 UI，再关闭弹窗（避免弹窗关闭后闪现旧账号数据）
            await loadData();
            tryCloseAuthModal();
            // 弹窗关闭后再在页面顶部提示，避免成功消息被登录遮罩挡住。
            showToast(msg);
            if (result.recovery_code) showRecoveryCode(result.recovery_code);
        } else {
            errorEl.textContent = translateAuthError(result.error);
        }
    } catch (err) {
        console.error('❌ 认证请求失败:', err);
        errorEl.textContent = window.i18n ? window.i18n.t('auth.error_network') : '网络错误，请稍后重试';
    } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = authMode === 'login'
            ? (window.i18n ? window.i18n.t('auth.login_button') : '登录')
            : (window.i18n ? window.i18n.t('auth.register_button') : '创建账号');
    }
}

async function handleLogout() {
    try {
        // 退出前先同步当前概览；每餐记录本身在保存时已立即入库。
        await saveData();
        await fetch('/api/auth/logout', { method: 'POST' });
    } catch (e) {
        console.warn('退出登录请求失败:', e);
    }
    currentUser = null;
    isGuestMode = true;   // 退出后回到游客模式（数据不持久化），而非强制重新登录
    updateAuthUI();
    showToast(window.i18n ? window.i18n.t('auth.logout_success') : '已退出登录');
    // 🔧 时序修复：先等数据切换完成再处理弹窗（游客模式下 loadData 不会重开登录门）
    await loadData();
    closeAuthModal();
}

function togglePasswordVisibility(inputId, button) {
    const input = document.getElementById(inputId);
    if (!input) return;
    const shouldShow = input.type === 'password';
    input.type = shouldShow ? 'text' : 'password';
    button.textContent = window.i18n
        ? window.i18n.t(shouldShow ? 'auth.hide_password' : 'auth.show_password')
        : (shouldShow ? '隐藏' : '显示');
}

// 🗑️ 注销账号：进入确认视图
function openDeleteAccountView() {
    document.getElementById('auth-logged-view').style.display = 'none';
    document.getElementById('auth-delete-view').style.display = 'block';
    document.getElementById('auth-delete-error').textContent = '';
    const pwInput = document.getElementById('auth-delete-password');
    if (pwInput) pwInput.value = '';
}

function closeDeleteAccountView() {
    document.getElementById('auth-delete-view').style.display = 'none';
    document.getElementById('auth-logged-view').style.display = 'block';
}

async function submitDeleteAccount() {
    const password = document.getElementById('auth-delete-password').value;
    const errorEl = document.getElementById('auth-delete-error');
    const confirmBtn = document.getElementById('auth-delete-confirm-btn');
    if (!password) {
        errorEl.textContent = window.i18n ? window.i18n.t('auth.delete_password_required') : '请输入密码以确认注销';
        return;
    }
    confirmBtn.disabled = true;
    confirmBtn.textContent = window.i18n ? window.i18n.t('auth.processing') : '⏳ 处理中...';
    try {
        const response = await fetch('/api/auth/delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password })
        });
        const result = await response.json();
        if (result.success) {
            currentUser = null;
            isGuestMode = true;
            updateAuthUI();
            closeAuthModal();
            showToast(window.i18n ? window.i18n.t('auth.delete_success') : '账号已注销，数据已永久删除');
            await loadData();
        } else {
            errorEl.textContent = translateAuthError(result.error);
            confirmBtn.disabled = false;
            confirmBtn.textContent = window.i18n ? window.i18n.t('auth.delete_confirm_button') : '确认注销';
        }
    } catch (err) {
        console.error('❌ 注销请求失败:', err);
        errorEl.textContent = window.i18n ? window.i18n.t('auth.error_network') : '网络错误，请稍后重试';
        confirmBtn.disabled = false;
        confirmBtn.textContent = window.i18n ? window.i18n.t('auth.delete_confirm_button') : '确认注销';
    }
}

function openRecoveryView() {
    document.getElementById('auth-form-view').style.display = 'none';
    document.getElementById('auth-recovery-view').style.display = 'block';
    document.getElementById('recovery-username').value =
        document.getElementById('auth-username').value.trim() || getRememberedAuthUsername();
    document.getElementById('recovery-error').textContent = '';
}

function closeRecoveryView() {
    document.getElementById('auth-recovery-view').style.display = 'none';
    document.getElementById('auth-form-view').style.display = 'block';
    switchAuthTab('login');
}

async function submitPasswordRecovery() {
    const username = document.getElementById('recovery-username').value.trim();
    const recoveryCode = document.getElementById('recovery-code').value.trim();
    const newPassword = document.getElementById('recovery-new-password').value;
    const errorEl = document.getElementById('recovery-error');
    if (!username || !recoveryCode || newPassword.length < 6) {
        errorEl.textContent = window.i18n ? window.i18n.t('auth.recovery_fields_required') : '请填写完整，新密码至少 6 位';
        return;
    }
    try {
        const response = await fetch('/api/auth/recover', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                username,
                recovery_code: recoveryCode,
                new_password: newPassword
            })
        });
        const result = await response.json();
        if (!result.success) {
            errorEl.textContent = translateAuthError(result.error);
            return;
        }
        rememberAuthUsername(username);
        closeRecoveryView();
        showToast(window.i18n ? window.i18n.t('auth.password_reset_success') : '密码重设成功，请使用新密码登录');
        showRecoveryCode(result.recovery_code);
    } catch (error) {
        errorEl.textContent = window.i18n ? window.i18n.t('auth.error_network') : '网络错误，请稍后重试';
    }
}

function showRecoveryCode(code) {
    const modal = document.getElementById('recovery-code-modal');
    document.getElementById('recovery-code-value').textContent = code || '';
    modal.style.display = 'flex';
}

async function copyRecoveryCode() {
    const code = document.getElementById('recovery-code-value').textContent;
    try {
        await navigator.clipboard.writeText(code);
        showToast(window.i18n ? window.i18n.t('auth.recovery_code_copied') : '恢复码已复制');
    } catch (error) {
        showToast(code);
    }
}

function closeRecoveryCodeModal() {
    document.getElementById('recovery-code-modal').style.display = 'none';
}

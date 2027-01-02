// ==================== 认证模块（与三态一体化舞台 AuthStage 深度桥接） ====================
// 依赖全局状态（currentUser / authMode / authEnabled / isGuestMode）与 AuthStage / showToast。

const EYE_OFF_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';
const EYE_ON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';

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

// 已登录账号视图与未登录表单共用同一头部标题实例，仅切换文案键，保证切换语言后仍正确
function applyStageHeadline(mode) {
    const title = document.getElementById('fg-login-title');
    const sub = document.getElementById('fg-login-subtitle');
    if (!title || !sub) return;
    const isAccount = mode === 'account';
    const titleKey = isAccount ? 'auth.account_center_title' : 'auth.stage_welcome_title';
    const subKey = isAccount ? 'auth.account_center_subtitle' : 'auth.stage_welcome_subtitle';
    title.dataset.i18n = titleKey;
    sub.dataset.i18n = subKey;
    title.textContent = window.i18n
        ? window.i18n.t(titleKey)
        : (isAccount ? '账户中心' : '欢迎回来');
    sub.textContent = window.i18n
        ? window.i18n.t(subKey)
        : (isAccount ? '您的数据已云端同步，换设备登录也能看到' : '从上次绿色餐桌继续你的健康之旅。');
}

function updateAuthUI() {
    const icon = document.getElementById('auth-icon');
    const btn = document.getElementById('auth-btn');
    if (!icon || !btn) return;
    const isLogged = Boolean(currentUser);
    btn.classList.toggle('is-authenticated', isLogged);
    const initialEl = document.getElementById('auth-initial');
    if (initialEl) {
        const letter = isLogged ? String(currentUser.username || '?').trim().charAt(0).toUpperCase() : '';
        initialEl.textContent = letter;
        initialEl.hidden = !isLogged;
    }
    if (isLogged) {
        btn.title = currentUser.username;
        btn.setAttribute('aria-label', currentUser.username);
    } else {
        btn.title = window.i18n
            ? window.i18n.t(isGuestMode ? 'auth.guest_mode_enabled' : 'auth.login_title')
            : (isGuestMode ? '游客模式 · 数据不会保存' : '账号登录');
        btn.setAttribute('aria-label', btn.title);
    }
    applyStageHeadline(isLogged ? 'account' : 'welcome');
    if (typeof window.syncEditorialStatusBar === 'function') {
        window.syncEditorialStatusBar();
    }
}

function syncAuthStageChrome() {
    const forced = authEnabled && !currentUser && !isGuestMode;
    const closeBtn = document.getElementById('auth-close-btn');
    if (closeBtn) {
        closeBtn.style.display = forced ? 'none' : 'inline-flex';
    }
}

function resetPasswordInputElement(inputId) {
    const input = document.getElementById(inputId);
    if (!input) return;
    input.value = '';
    input.type = 'password';
    const toggleBtn = input.parentElement ? input.parentElement.querySelector('.fg-eye-btn') : null;
    if (toggleBtn) {
        toggleBtn.innerHTML = EYE_OFF_SVG;
        const label = window.i18n ? window.i18n.t('auth.show_password') : '显示密码';
        toggleBtn.setAttribute('aria-label', label);
        toggleBtn.title = label;
    }
}

function handleAuthButtonClick() {
    openAuthModal();
}

function openAuthModal(options = {}) {
    const modal = document.getElementById('auth-modal');
    if (!modal) return;

    modal.classList.remove('is-fading-out');
    modal.classList.add('is-open');
    modal.style.display = 'flex';
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';

    const errEl = document.getElementById('auth-error');
    if (errEl) errEl.textContent = '';

    const loggedView = document.getElementById('auth-logged-view');
    const formView = document.getElementById('auth-form-view');
    const recoveryView = document.getElementById('auth-recovery-view');
    const deleteView = document.getElementById('auth-delete-view');
    if (recoveryView) recoveryView.style.display = 'none';
    if (deleteView) deleteView.style.display = 'none';

    syncAuthStageChrome();

    const stageEl = document.getElementById('fg-auth-stage');
    if (currentUser) {
        if (stageEl) stageEl.classList.add('is-account-view');
        applyStageHeadline('account');
        if (window.AuthStage) window.AuthStage.morphTo('login', { instant: true });
        if (loggedView) loggedView.style.display = 'flex';
        if (formView) formView.style.display = 'none';
        const nameEl = document.getElementById('auth-logged-username');
        if (nameEl) nameEl.textContent = currentUser.username || '';
        const avatarEl = document.getElementById('auth-logged-avatar');
        if (avatarEl && currentUser.username) {
            avatarEl.textContent = currentUser.username.charAt(0).toUpperCase();
        }
    } else {
        if (stageEl) stageEl.classList.remove('is-account-view');
        applyStageHeadline('welcome');
        if (loggedView) loggedView.style.display = 'none';
        if (formView) formView.style.display = 'flex';

        const targetState = options.mode === 'signup' || options.mode === 'register' ? 'signup' : 'login';
        if (window.AuthStage && !options.preserveSplash) {
            window.AuthStage.morphTo(targetState, { instant: true });
        }

        const usernameInput = document.getElementById('auth-username');
        if (usernameInput && !usernameInput.value.trim()) {
            usernameInput.value = getRememberedAuthUsername();
        }
        resetPasswordInputElement('auth-password');
        resetPasswordInputElement('auth-confirm-password');

        if (!options.preserveSplash) {
            requestAnimationFrame(() => {
                if (usernameInput) usernameInput.focus();
            });
        }
    }
}

function tryCloseAuthModal() {
    // 🔐 强制登录模式：未登录且未选游客时，点击背景/关闭键不可关闭
    if (authEnabled && !currentUser && !isGuestMode) return;
    closeAuthModal();
}

// 🧑‍💻 游客模式：无需登录直接使用全部功能，数据仅存内存、刷新即清零
function enterGuestMode() {
    isGuestMode = true;
    closeAuthModal();
    updateAuthUI();
    const msg = window.i18n ? window.i18n.t('auth.guest_mode_enabled') : '已进入游客模式，数据不会保存（刷新即清空）';
    showToast(msg);
}

function closeAuthModal() {
    const modal = document.getElementById('auth-modal');
    if (!modal) return;
    modal.classList.remove('is-open', 'is-fading-out');
    modal.style.display = 'none';
    const stageEl = document.getElementById('fg-auth-stage');
    if (stageEl) stageEl.classList.remove('is-account-view');
    document.documentElement.style.overflow = '';
    document.body.style.overflow = '';
}

function switchAuthTab(mode) {
    const isSignup = mode === 'register' || mode === 'signup';
    authMode = isSignup ? 'register' : 'login';
    if (window.AuthStage) {
        window.AuthStage.morphTo(isSignup ? 'signup' : 'login');
    }
    const errEl = document.getElementById('auth-error');
    if (errEl) errEl.textContent = '';
}

async function submitAuth() {
    const username = document.getElementById('auth-username').value.trim();
    const password = document.getElementById('auth-password').value;
    const confirmInput = document.getElementById('auth-confirm-password');
    const confirmPassword = confirmInput ? confirmInput.value : '';
    const errorEl = document.getElementById('auth-error');
    const submitBtn = document.getElementById('auth-submit-btn');
    const submitLabel = document.getElementById('auth-submit-label');

    if (!username || !password) {
        errorEl.textContent = window.i18n ? window.i18n.t('auth.error_empty') : '请输入用户名和密码';
        return;
    }

    // 注册态：纯前端确认密码一致性校验（零后端改动）
    if (authMode === 'register' && confirmPassword !== password) {
        errorEl.textContent = window.i18n
            ? window.i18n.t('auth.error_password_mismatch')
            : '两次输入的密码不一致';
        if (confirmInput) confirmInput.focus();
        return;
    }

    submitBtn.disabled = true;
    const processingText = window.i18n ? window.i18n.t('auth.processing') : '处理中...';
    if (submitLabel) submitLabel.textContent = processingText;
    else submitBtn.textContent = processingText;

    try {
        const response = await fetch(`/api/auth/${authMode}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password })
        });
        const result = await response.json();

        if (result.success) {
            currentUser = result.user;
            isGuestMode = false;
            rememberAuthUsername(currentUser && currentUser.username ? currentUser.username : username);
            updateAuthUI();
            const msg = authMode === 'login'
                ? (window.i18n ? window.i18n.t('auth.login_success') : '✅ 登录成功，已加载您的云端数据')
                : (window.i18n ? window.i18n.t('auth.register_success') : '🎉 注册成功，数据已开始云端同步！');
            // 🔧 时序保障：先等该账号云端数据完全加载并刷新 UI，再关闭遮罩，最后顶部弹 Toast
            await loadData();
            tryCloseAuthModal();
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
        const idleText = authMode === 'login'
            ? (window.i18n ? window.i18n.t('auth.stage_log_in') : '登录')
            : (window.i18n ? window.i18n.t('auth.stage_create_account') : '创建账号');
        if (submitLabel) submitLabel.textContent = idleText;
        else submitBtn.textContent = idleText;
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
    await loadData();
    closeAuthModal();
}

function togglePasswordVisibility(inputId, button) {
    const input = document.getElementById(inputId);
    if (!input) return;
    const shouldShow = input.type === 'password';
    input.type = shouldShow ? 'text' : 'password';
    const label = window.i18n
        ? window.i18n.t(shouldShow ? 'auth.hide_password' : 'auth.show_password')
        : (shouldShow ? '隐藏密码' : '显示密码');
    if (button) {
        button.innerHTML = shouldShow ? EYE_ON_SVG : EYE_OFF_SVG;
        button.setAttribute('aria-label', label);
        button.setAttribute('aria-pressed', String(shouldShow));
        button.title = label;
    }
}

// 🗑️ 注销账号：进入确认视图
function openDeleteAccountView() {
    document.getElementById('auth-logged-view').style.display = 'none';
    document.getElementById('auth-delete-view').style.display = 'flex';
    document.getElementById('auth-delete-error').textContent = '';
    resetPasswordInputElement('auth-delete-password');
}

function closeDeleteAccountView() {
    document.getElementById('auth-delete-view').style.display = 'none';
    document.getElementById('auth-logged-view').style.display = 'flex';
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
    confirmBtn.textContent = window.i18n ? window.i18n.t('auth.processing') : '处理中...';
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
    document.getElementById('auth-recovery-view').style.display = 'flex';
    const recUser = document.getElementById('recovery-username');
    if (recUser) {
        recUser.value = document.getElementById('auth-username').value.trim() || getRememberedAuthUsername();
    }
    document.getElementById('recovery-error').textContent = '';
    resetPasswordInputElement('recovery-new-password');
}

function closeRecoveryView() {
    document.getElementById('auth-recovery-view').style.display = 'none';
    document.getElementById('auth-form-view').style.display = 'flex';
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

window.syncAuthStageChrome = syncAuthStageChrome;

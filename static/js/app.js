// ==================== 全局状态 ====================
let appData = {
    nickname: '',
    population_group: 'adults',
    waste_reduced: 0,
    water_saved: 0,
    co2_reduced: 0,
    daily_intake_records: [],
    fridge_inventory: [],
    generation_count: 0,
    generation_date: '',
    shopping_preferences: { province: '', city: '', price_samples: [] }
};

// ==================== 拆分模块共享状态（原 app.js 各模块顶部变量，上移至此） ====================
let latestExpiringIngredients = [];
let voiceRecognizedText = '';
let mediaRecorder = null;
let audioChunks = [];
let recordingTimer = null;
let recordingStartTime = 0;
const MAX_RECORDING_DURATION = 30000; // 30秒
let currentUser = null;      // 当前登录用户 {id, username} | null（游客）
let authMode = 'login';      // 'login' | 'register'
let authEnabled = false;     // 服务器是否启用账号系统（配置了数据库即启用）
let isGuestMode = false;     // 是否处于游客模式（未登录但已选择继续使用，数据不持久化）
const AUTH_LAST_USERNAME_KEY = 'fgai_last_username';
const AUTH_ERROR_MAP = {
'服务器未配置数据库': 'auth.error_db_not_configured',
'数据库连接失败': 'auth.error_db_down',
'该用户名已被注册': 'auth.error_user_exists',
'没有该账号': 'auth.error_account_not_found',
'密码错误': 'auth.error_password_wrong',
'登录失败次数过多': 'auth.error_too_many_attempts',
'账号或恢复码不正确': 'auth.error_recovery_invalid',
'用户名或密码错误': 'auth.error_wrong_credentials',
'密码长度至少': 'auth.error_short_password',
'用户名需为': 'auth.error_invalid_username'
};

/**
 * 🔑 关键修复：更新人群标签（因为包含HTML标签，不能用data-i18n）
 * 同时更新就餐人数和饭量系数标签
 */
function updatePopulationLabels() {
    const lang = window.i18n ? window.i18n.getCurrentLanguage() : 'zh-CN';
    
    // 1. 更新人群标签
    const labels = {
        'zh-CN': {
            adults: '成年人<br><small>18-60岁</small>',
            teens: '青少年<br><small>13-17岁</small>',
            children: '儿童<br><small>6-12岁</small>',
            elderly: '老年人<br><small>60岁以上</small>',
            all: '以上皆是<br><small>所有人群</small>'
        },
        'en-US': {
            adults: 'Adults<br><small>18-60 years</small>',
            teens: 'Teens<br><small>13-17 years</small>',
            children: 'Children<br><small>6-12 years</small>',
            elderly: 'Elderly<br><small>60+ years</small>',
            all: 'All Groups<br><small>All Demographic Groups</small>'
        }
    };
    
    const currentLabels = labels[lang] || labels['zh-CN'];
    
    // 更新每个标签
    document.querySelector('label[for="pop-adults"]').innerHTML = currentLabels.adults;
    document.querySelector('label[for="pop-teens"]').innerHTML = currentLabels.teens;
    document.querySelector('label[for="pop-children"]').innerHTML = currentLabels.children;
    document.querySelector('label[for="pop-elderly"]').innerHTML = currentLabels.elderly;
    document.querySelector('label[for="pop-all"]').innerHTML = currentLabels.all;
    
    // 2. 🔑 关键修复：同时更新就餐人数和饭量系数标签
    const peopleValue = document.getElementById('people-slider').value;
    const appetiteValue = document.getElementById('appetite-slider').value;
    
    // 更新就餐人数标签
    const peopleSlider = document.getElementById('people-slider');
    const peopleLabel = peopleSlider.closest('.input-group').querySelector('.input-label');
    if (lang === 'en-US') {
        peopleLabel.innerHTML = `The number of diners: <span id="people-count">${peopleValue}</span>`;
    } else {
        peopleLabel.innerHTML = `就餐人数: <span id="people-count">${peopleValue}</span> 人`;
    }
    
    // 更新饭量系数标签
    const appetiteSlider = document.getElementById('appetite-slider');
    const appetiteLabel = appetiteSlider.closest('.input-group').querySelector('.input-label');
    if (lang === 'en-US') {
        appetiteLabel.innerHTML = `Personal portion factor: <span id="appetite-value">${appetiteValue}</span>`;
    } else {
        appetiteLabel.innerHTML = `个人饭量系数: <span id="appetite-value">${appetiteValue}</span>`;
    }
    
    console.log(`🏷️ 人群标签及滑块标签已更新为: ${lang}`);
}

// ==================== 初始化 ====================
document.addEventListener('DOMContentLoaded', async function() {
    // 🌐 先初始化国际化模块
    if (window.i18n) {
        await window.i18n.init();
        console.log('✅ i18n initialized');
        
        // 监听语言切换事件
        window.addEventListener('languageChanged', (e) => {
            console.log(`🌐 Language changed to: ${e.detail.language}`);
            // 重新加载数据以应用新语言（loadData 内部已负责 updateUI + 摄入表格刷新，避免重复刷新闪烁）
            loadData();
            // 🔑 关键修复：更新人群标签（因为包含HTML标签）
            updatePopulationLabels();
            updateShoppingProvinceLabels();
            if (window.AuthStage) {
                window.AuthStage.updateModeText(window.AuthStage.getState());
            }
            if (typeof syncEditorialStatusBar === 'function') {
                syncEditorialStatusBar();
            }
            if (typeof renderRecipeFridgeTray === 'function') {
                renderRecipeFridgeTray();
            }
            if (typeof syncAllSliderFills === 'function') syncAllSliderFills();
            // 同步三态舞台内眼睛按钮的无障碍文案，且不清空用户正在输入的密码
            ['auth-password', 'auth-confirm-password', 'recovery-new-password', 'auth-delete-password'].forEach((id) => {
                const inp = document.getElementById(id);
                const btn = inp && inp.parentElement ? inp.parentElement.querySelector('.fg-eye-btn') : null;
                if (inp && btn && window.i18n) {
                    const showing = inp.type === 'text';
                    const lbl = window.i18n.t(showing ? 'auth.hide_password' : 'auth.show_password');
                    btn.setAttribute('aria-label', lbl);
                    btn.title = lbl;
                }
            });
            //  关键修复：无论是否有语音识别文本，都重置语音状态
            resetVoiceInteractionUI();
        });
    }
    
    await loadData();
    setupEventListeners();
    initializeShoppingRegion();
    initializeMealType();
    initImageRecognitionDropzone();
    
    // 🔑 关键修复：初始化人群标签
    updatePopulationLabels();
    
    // 初始化计数器显示
    setTimeout(() => {
        const initialCount = appData.generation_count || 0;
        updateGenerationCounterDisplay(initialCount);
        console.log(`📊 初始化计数器: ${initialCount}/3`);
    }, 100);

    // 🔧 数据就绪后通知三态启动舞台决定「平滑进入登录态」或「直接淡出进入主站」
    const needAuthGate = Boolean(authEnabled && !currentUser && !isGuestMode);
    if (window.AuthStage) {
        window.AuthStage.notifyBootReady(needAuthGate);
    }
    const oldLoading = document.getElementById('app-loading');
    if (oldLoading) {
        oldLoading.style.opacity = '0';
        setTimeout(() => oldLoading.remove(), 420);
    }
});

// ==================== 通用错误处理 ====================

// 🔑 新增：安全的API调用辅助函数
async function safeApiCall(url, options = {}) {
    try {
        const response = await fetch(url, {
            method: options.method || 'POST',
            headers: { 'Content-Type': 'application/json', ...options.headers },
            body: options.body ? JSON.stringify(options.body) : undefined
        });
        
        // 检查HTTP状态码
        if (!response.ok) {
            const errorText = await response.text();
            console.error(`❌ API请求失败 [${response.status}]:`, errorText.substring(0, 200));
            throw new Error(`服务器错误 (${response.status}): ${response.statusText}`);
        }
        
        // 尝试解析JSON
        const contentType = response.headers.get('content-type');
        if (contentType && contentType.includes('application/json')) {
            return await response.json();
        } else {
            const text = await response.text();
            console.error('❌ 非JSON响应:', text.substring(0, 200));
            throw new Error('服务器返回了非JSON格式的响应');
        }
    } catch (error) {
        console.error(`❌ API调用异常 [${url}]:`, error);
        throw error;
    }
}

function handleApiError(errorMsg) {
    // 错误消息国际化映射
    const errorMap = {
        '服务器错误': 'error_server',
        'AI 回复失败': 'error_ai_reply',
        'AI 生成失败': 'error_ai_generate',
        'AI 查询失败': 'error_ai_query',
        '索引无效': 'error_invalid_index',
        '请输入食材名称': 'error_input_required',
        '请提供食材列表': 'error_input_list_required',
        '请上传图片': 'error_upload_required',
        '识别失败': 'error_recognition_failed',
        '未找到音频文件': 'error_audio_not_found',
        '音频文件过大': 'error_audio_too_large',
        '网络连接失败': 'error_network',
        '未知错误': 'error_unknown'
    };
    
    // 尝试匹配错误消息
    for (const [cnPattern, i18nKey] of Object.entries(errorMap)) {
        if (errorMsg.includes(cnPattern)) {
            const msg = window.i18n ? window.i18n.t(`common.${i18nKey}`) : errorMsg;
            return `❌ ${msg}`;
        }
    }
    
    // 如果无法匹配，直接返回原始错误
    return `❌ ${errorMsg}`;
}

function syncAllSliderFills() {
    document.querySelectorAll('input.slider[type="range"]').forEach((slider) => {
        const min = parseFloat(slider.min) || 0;
        const max = parseFloat(slider.max) || 100;
        const val = parseFloat(slider.value);
        const pct = max > min && Number.isFinite(val) ? ((val - min) / (max - min)) * 100 : 0;
        slider.style.setProperty('--slider-pct', `${Math.max(0, Math.min(100, pct)).toFixed(1)}%`);
    });
}

function setupEventListeners() {
    document.querySelectorAll('input.slider[type="range"]').forEach((slider) => {
        slider.addEventListener('input', syncAllSliderFills);
        slider.addEventListener('change', syncAllSliderFills);
    });
    syncAllSliderFills();
    // 人群选择监听
    document.querySelectorAll('input[name="population"]').forEach(radio => {
        radio.addEventListener('change', function() {
            appData.population_group = this.value;
            saveData();
            if (typeof syncEditorialStatusBar === 'function') syncEditorialStatusBar();
            if (typeof refreshHomeVisualizations === 'function') refreshHomeVisualizations();
            showToast(`已切换至: ${this.nextElementSibling.textContent.trim().split('\n')[0]}`);
        });
    });
    
    // 🌐 初始化语言切换按钮显示
    updateLanguageSwitcher();
    if (window.FGTheme) window.FGTheme.updateThemeButton(document.documentElement.getAttribute('data-theme') || 'light');
    if (typeof refreshHomeVisualizations === 'function') refreshHomeVisualizations();
    if (typeof renderRecipeFridgeTray === 'function') renderRecipeFridgeTray();
    if (typeof initChatPlaceholderRotator === 'function') initChatPlaceholderRotator();

    // 👤 账号弹窗：回车提交
    ['auth-username', 'auth-password', 'auth-confirm-password'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('keydown', e => {
            if (e.key === 'Enter') submitAuth();
        });
    });

    const budgetToggle = document.getElementById('shopping-budget');
    const province = document.getElementById('shopping-province');
    const city = document.getElementById('shopping-city');
    if (budgetToggle) budgetToggle.addEventListener('change', updateShoppingBudgetFields);
    if (province) province.addEventListener('change', rememberShoppingRegion);
    if (city) city.addEventListener('change', rememberShoppingRegion);

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden' && currentUser) saveData();
    });
}

// 🌐 语言切换功能
async function toggleLanguage() {
    if (!window.i18n) {
        console.warn('i18n not initialized');
        return;
    }
    
    const currentLang = window.i18n.getCurrentLanguage();
    const newLang = currentLang === 'zh-CN' ? 'en-US' : 'zh-CN';
    
    await window.i18n.switchLanguage(newLang);
    updateLanguageSwitcher();
    if (window.FGTheme) window.FGTheme.updateThemeButton(document.documentElement.getAttribute('data-theme') || 'light');
    if (typeof refreshHomeVisualizations === 'function') refreshHomeVisualizations();
    if (typeof renderRecipeFridgeTray === 'function') renderRecipeFridgeTray();
    if (typeof initChatPlaceholderRotator === 'function') initChatPlaceholderRotator();
    showToast(`🌐 Language switched to ${window.i18n.getLanguageDisplayName(newLang)}`);
}

// 🌐 更新语言切换按钮显示
function updateLanguageSwitcher() {
    if (!window.i18n) return;
    
    const currentLang = window.i18n.getCurrentLanguage();
    const flagElement = document.getElementById('current-lang-flag');
    if (flagElement) {
        flagElement.textContent = window.i18n.getLanguageFlag(currentLang);
    }
}

// ==================== 数据持久化 ====================
async function loadData() {
    try {
        const response = await fetch('/api/data');
        const result = await response.json();
        if (result.success) {
            appData = result.data;

            // 👤 同步当前登录状态与账号功能开关（/api/data 返回 user / auth_enabled 字段）
            if ('auth_enabled' in result) {
                authEnabled = !!result.auth_enabled;
            }
            if ('user' in result) {
                currentUser = result.user;
                updateAuthUI();
            }

            // 🔐 启动登录门：账号系统已启用且未登录 → 交给三态舞台或弹出登录态
            // 但若用户已选择「游客模式」继续使用，则不再重复弹出
            if (authEnabled && !currentUser && !isGuestMode) {
                const authModalEl = document.getElementById('auth-modal');
                const isModalAlreadyOpen = Boolean(
                    authModalEl && authModalEl.classList.contains('is-open') && authModalEl.style.display !== 'none'
                );
                const isBootSplash = window.AuthStage && window.AuthStage.getState() === 'splash';
                if (!isBootSplash && !isModalAlreadyOpen) {
                    openAuthModal();
                } else if (typeof syncAuthStageChrome === 'function') {
                    syncAuthStageChrome();
                    const usernameInput = document.getElementById('auth-username');
                    if (usernameInput && !usernameInput.value.trim()) {
                        usernameInput.value = getRememberedAuthUsername();
                    }
                }
                if (result.session_expired) {
                    const errorEl = document.getElementById('auth-error');
                    if (errorEl) {
                        errorEl.textContent = window.i18n
                            ? window.i18n.t('auth.session_expired')
                            : '登录状态已过期，请重新登录';
                    }
                }
            }

            updateUI();
            
            // 🆕 关键修复：每次加载数据后，自动刷新摄入表格
            await loadTodayIntakeTable();
            
            return appData;  // 关键修复：返回数据
        }
    } catch (error) {
        console.error('加载数据失败:', error);
    }
    return appData;  // 出错时也返回当前数据
}

async function saveData() {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 8000) : null;
    try {
        await fetch('/api/data', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(appData),
            signal: controller ? controller.signal : undefined
        });
    } catch (error) {
        console.error('保存数据失败:', error);
    } finally {
        if (timer) clearTimeout(timer);
    }
}

function updateUI() {
    // 更新昵称
    document.getElementById('nickname-input').value = appData.nickname || '';
    updateWelcomeMessage();
    
    // 更新人群选择
    const popRadio = document.querySelector(`input[name="population"][value="${appData.population_group}"]`);
    if (popRadio) popRadio.checked = true;
    
    // 更新统计数据（丝滑滚动计数动效，同时同步编辑风 Bento 英雄区大数字）
    const wasteVal = appData.waste_reduced || 0;
    const waterVal = appData.water_saved || 0;
    const co2Val = appData.co2_reduced || 0;
    if (window.FGMotion && typeof window.FGMotion.animateCounter === 'function') {
        window.FGMotion.animateCounter('stat-waste', wasteVal, 'g');
        window.FGMotion.animateCounter('stat-water', waterVal, 'L');
        window.FGMotion.animateCounter('stat-co2', co2Val, 'g');
        window.FGMotion.animateCounter('hero-stat-waste', wasteVal, 'g');
        window.FGMotion.animateCounter('hero-stat-water', waterVal, 'L');
        window.FGMotion.animateCounter('hero-stat-co2', co2Val, 'g');
    } else {
        document.getElementById('stat-waste').textContent = `${wasteVal} g`;
        document.getElementById('stat-water').textContent = `${waterVal} L`;
        document.getElementById('stat-co2').textContent = `${co2Val} g`;
        const hw = document.getElementById('hero-stat-waste');
        const hwa = document.getElementById('hero-stat-water');
        const hc = document.getElementById('hero-stat-co2');
        if (hw) hw.textContent = `${wasteVal} g`;
        if (hwa) hwa.textContent = `${waterVal} L`;
        if (hc) hc.textContent = `${co2Val} g`;
    }
    syncEditorialStatusBar();
    if (typeof renderRecipeFridgeTray === 'function') renderRecipeFridgeTray();
    if (typeof syncAllSliderFills === 'function') syncAllSliderFills();
    
    // 🔧 简化方案：按钮始终固定显示，无需额外恢复逻辑
            
    // 🔑 关键修复：更新计数器显示
    const currentCount = appData.generation_count || 0;
    updateGenerationCounterDisplay(currentCount);

    const shoppingPreferences = appData.shopping_preferences || {};
    const provinceSelect = document.getElementById('shopping-province');
    const cityInput = document.getElementById('shopping-city');
    if (provinceSelect && shoppingPreferences.province) {
        provinceSelect.value = shoppingPreferences.province;
    }
    if (cityInput && shoppingPreferences.city) {
        cityInput.value = shoppingPreferences.city;
    }
    if (typeof refreshHomeVisualizations === 'function') {
        refreshHomeVisualizations();
    }
}

function syncEditorialStatusBar() {
    const t = (key, fallback) => (window.i18n ? window.i18n.t(key) : fallback);
    const idChip = document.getElementById('fg-chip-identity');
    const idVal = document.getElementById('fg-chip-identity-val');
    const popVal = document.getElementById('fg-chip-population-val');
    const fridgeVal = document.getElementById('fg-chip-fridge-val');
    const syncLabel = document.getElementById('fg-chip-sync-label');

    const isLogged = Boolean(typeof currentUser !== 'undefined' && currentUser && currentUser.username);
    if (idChip) idChip.classList.toggle('is-online', isLogged);
    if (idVal) {
        if (isLogged) {
            idVal.removeAttribute('data-i18n');
            idVal.textContent = currentUser.username;
        } else {
            idVal.setAttribute('data-i18n', 'home.status_guest');
            idVal.textContent = t('home.status_guest', '游客模式');
        }
    }
    if (syncLabel) {
        const key = isLogged ? 'home.status_synced' : 'home.status_sync_cta';
        syncLabel.setAttribute('data-i18n', key);
        syncLabel.textContent = t(key, isLogged ? '云端已自动同步' : '登录同步云端数据');
    }
    if (popVal) {
        const group = (typeof appData !== 'undefined' && appData && appData.population_group) || 'adults';
        const isEnLang = window.i18n && window.i18n.getCurrentLanguage && window.i18n.getCurrentLanguage() === 'en-US';
        const map = isEnLang
            ? { adults: 'Adults', teens: 'Teens', children: 'Children', elderly: 'Elderly', all: 'All Groups' }
            : { adults: '成年人', teens: '青少年', children: '儿童', elderly: '老年人', all: '以上皆是' };
        popVal.textContent = map[group] || map.adults;
    }
    if (fridgeVal) {
        const count = (typeof appData !== 'undefined' && appData && Array.isArray(appData.fridge_inventory))
            ? appData.fridge_inventory.length
            : 0;
        const unit = t('home.status_items_unit', '项');
        fridgeVal.textContent = `${count} ${unit}`;
    }
}

window.syncEditorialStatusBar = syncEditorialStatusBar;

// ==================== 页面切换 ====================
function switchPage(pageName) {
    // 隐藏所有页面
    document.querySelectorAll('.page').forEach(page => {
        page.classList.remove('active');
    });
    
    // 显示目标页面
    document.getElementById(`page-${pageName}`).classList.add('active');
    
    // 更新TabBar状态
    document.querySelectorAll('.tab-item').forEach((item, index) => {
        item.classList.remove('active');
        item.removeAttribute('aria-current');
    });
    
    const tabIndex = ['home', 'recipes', 'nutrition', 'chat', 'voice', 'fridge', 'shopping'].indexOf(pageName);
    if (tabIndex !== -1) {
        document.querySelectorAll('.tab-item')[tabIndex].classList.add('active');
        document.querySelectorAll('.tab-item')[tabIndex].setAttribute('aria-current', 'page');
    }

    // Apple 极简流光：切换 7 页氛围色温 + 液态导航滑动胶囊 + 方向感知几何切页
    if (window.FGMotion && typeof window.FGMotion.animatePageTransition === 'function') {
        window.FGMotion.animatePageTransition(pageName);
    }

    // 滚动到顶部
    window.scrollTo({ top: 0, behavior: 'smooth' });
    
    // 特殊页面处理：切换到冰箱页面时自动加载库存；切换到食谱页时同步刷新冰箱联动托盘
    if (pageName === 'fridge') {
        loadFridgeItems();
    } else if (pageName === 'recipes') {
        if (typeof window.renderRecipeFridgeTray === 'function') {
            window.renderRecipeFridgeTray();
        }
    }
    
}

// ==================== 首页功能 ====================
function updateWelcomeMessage() {
    const welcomeEl = document.getElementById('welcome-message');
    if (appData.nickname) {
        const msgTemplate = window.i18n ? window.i18n.t('common.welcome_back_message') : '欢迎回来,{name}!今天也一起为地球省下一点点资源吧。';
        welcomeEl.textContent = msgTemplate.replace('{name}', appData.nickname);
    } else {
        welcomeEl.textContent = '';
    }
}

async function saveNickname() {
    const nickname = document.getElementById('nickname-input').value.trim();
    if (!nickname) {
        // 🌐 使用国际化文本
        const msg = window.i18n ? window.i18n.t('common.nickname_required') : '请输入一个昵称';
        showToast(msg);
        return;
    }
    
    appData.nickname = nickname;
    await saveData();
    updateWelcomeMessage();
    // 🌐 使用国际化文本
    const msg = window.i18n ? window.i18n.t('common.nickname_saved') : '✅ 昵称已保存';
    showToast(msg);
}

function resetStats() {
    // 🌐 使用国际化文本
    const confirmText = window.i18n ? window.i18n.t('common.confirm_reset') : '确定要清零本机的所有环保统计吗?此操作不可恢复。';
    if (confirm(confirmText)) {
        appData.waste_reduced = 0;
        appData.water_saved = 0;
        appData.co2_reduced = 0;
        saveData();
        updateUI();
        // 🌐 使用国际化文本
        const msg = window.i18n ? window.i18n.t('common.stats_reset_success') : '✅ 统计已重置';
        showToast(msg);
    }
}

// ==================== 智能食谱功能 ====================
/**
 * 🔑 关键修复：更新就餐人数显示（支持多语言）
 */
function updatePeopleCount(value) {
    const lang = window.i18n ? window.i18n.getCurrentLanguage() : 'zh-CN';
    const slider = document.getElementById('people-slider');
    const label = slider.closest('.input-group').querySelector('.input-label');
    
    if (lang === 'en-US') {
        label.innerHTML = `The number of diners: <span id="people-count">${value}</span>`;
    } else {
        label.innerHTML = `就餐人数: <span id="people-count">${value}</span> 人`;
    }
}

/**
 * 🔑 关键修复：更新饭量系数显示（支持多语言）
 */
function updateAppetiteValue(value) {
    const lang = window.i18n ? window.i18n.getCurrentLanguage() : 'zh-CN';
    const slider = document.getElementById('appetite-slider');
    const label = slider.closest('.input-group').querySelector('.input-label');
    
    if (lang === 'en-US') {
        label.innerHTML = `Personal portion factor: <span id="appetite-value">${value}</span>`;
    } else {
        label.innerHTML = `个人饭量系数: <span id="appetite-value">${value}</span>`;
    }
}

// ==================== 食谱生成计数器功能 ====================

/**
 * 将 Markdown 文本转换为 HTML
 */
function formatMarkdown(text) {
    if (!text) return '';

    // AI/用户文本先转义原始 HTML，再解析受支持的 Markdown，避免注入页面标签或事件属性。
    let html = String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
    
    // 转换标题 (##, ###, ####)
    html = html.replace(/^#### (.+)$/gm, '<h4>$1</h4>');
    html = html.replace(/^### (.+)$/gm, '<h3>$1</h3>');
    html = html.replace(/^## (.+)$/gm, '<h2>$1</h2>');
    
    //  关键修复：统一所有标题颜色为黑色/深灰色
    html = html.replace(/<h2>/g, '<h2 style="color: var(--text-primary)">');
    html = html.replace(/<h3>/g, '<h3 style="color: var(--text-primary)">');
    html = html.replace(/<h4>/g, '<h4 style="color: var(--text-primary)">');
    
    // 转换粗体 (**text** 或 __text__)
    html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/__(.+?)__/g, '<strong>$1</strong>');

    // 仅允许已转义文本中的 HTTPS Markdown 链接。
    html = html.replace(
        /\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g,
        '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>'
    );
    
    // 转换斜体 (*text* 或 _text_)
    html = html.replace(/\*(.+?)\*/g, '<em>$1</em>');
    html = html.replace(/_(.+?)_/g, '<em>$1</em>');
    
    // 转换无序列表 (- item 或 * item)
    html = html.replace(/^[\-\*] (.+)$/gm, '<li>$1</li>');
    
    // 将连续的 <li> 包裹在 <ul> 中
    html = html.replace(/((?:<li>.+<\/li>\n?)+)/g, '<ul>$1</ul>');
    
    // 转换有序列表 (1. item)
    html = html.replace(/^\d+\. (.+)$/gm, '<li>$1</li>');
    
    // 转换换行符为 <br>
    html = html.replace(/\n/g, '<br>');
    
    // 清理多余的 <br> 标签
    html = html.replace(/(<br>){3,}/g, '<br><br>');
    
    return html;
}

/**
 * 更新计数器UI显示
 */
function updateGenerationCounterDisplay(count) {
    const counterDisplay = document.getElementById('generation-counter-display');
    const progressBar = document.getElementById('generation-progress-bar');
    
    if (counterDisplay) {
        counterDisplay.textContent = count;
    }
    
    if (progressBar) {
        // 计算进度百分比（0-3次）
        const percentage = Math.min((count / 3) * 100, 100);
        progressBar.style.width = percentage + '%';
        
        // 根据进度改变颜色
        if (count === 0) {
            progressBar.style.background = 'linear-gradient(90deg, #BDBDBD, #9E9E9E)';
        } else if (count < 3) {
            progressBar.style.background = 'linear-gradient(90deg, var(--success), #66BB6A)';
        } else {
            progressBar.style.background = 'linear-gradient(90deg, #FF9800, #FFC107)';
        }
    }
    
    console.log(`📊 当前生成次数: ${count}/3`);
}

/**
 * 一键还原：重置生成计数器 + 清空今日摄入记录
 */
async function resetGenerationCounter() {
    try {
        // 确认对话框
        const confirmTitle = window.i18n ? window.i18n.t('recipe.reset_counter_button') : '🔄 一键还原';
        const confirmMessage = window.i18n 
            ? `确定要重置食谱生成进度吗？\n\n这将：\n1. 清除当前的生成进度（从第0次重新开始）\n2. 清空今日所有饮食摄入记录\n\n此操作不可恢复！`
            : '确定要重置食谱生成进度吗？\n\n这将：\n1. 清除当前的生成进度（从第0次重新开始）\n2. 清空今日所有饮食摄入记录\n\n此操作不可恢复！';
        
        if (!confirm(confirmMessage)) {
            return;
        }
        
        console.log('\n🔄 [一键还原] 开始重置...');
        
        // 🔑 关键修复：直接使用全局 appData，不要创建局部变量
        await loadData();  // 这会更新全局 appData
        
        // 1. 重置计数器为0
        appData.generation_count = 0;
        appData.generation_date = getChinaDate();
        console.log('   ✅ 计数器已重置为0');
        
        // 2. 🆕 关键修复：清空今日的摄入记录
        const today = getChinaDate();
        const allRecords = appData.daily_intake_records || [];
        const recordsToRemove = allRecords.filter(r => r.date === today);
        
        if (recordsToRemove.length > 0) {
            // 移除今日的所有记录
            appData.daily_intake_records = allRecords.filter(r => r.date !== today);
            console.log(`   ✅ 已清空今日摄入记录: ${recordsToRemove.length}条`);
            console.log('   📊 今日记录详情:', recordsToRemove);
        } else {
            console.log('   ℹ️ 今日无摄入记录，无需清空');
        }
        
        // 保存数据
        await saveData();
        
        // 更新UI显示
        updateGenerationCounterDisplay(0);
        
        // 🆕 刷新摄入概览表格（如果存在）
        if (typeof loadTodayIntakeTable === 'function') {
            await loadTodayIntakeTable();
            console.log('   ✅ 已刷新摄入概览表格');
        }
        
        showToast(window.i18n ? window.i18n.t('common.full_reset_success') : '✅ 已完全重置！现在从第0次开始重新计算');
        console.log('🔄 [一键还原] 完成\n');
        
    } catch (error) {
        console.error('❌ 重置失败:', error);
        showToast(window.i18n ? window.i18n.t('common.reset_failed') : '❌ 重置失败，请重试');
    }
}

// ==================== 食欲灵感 × 冰箱实时联动 × 好奇提问辅助 ====================
function getUsableFridgeItems() {
    const inventory = (typeof appData !== 'undefined' && appData && Array.isArray(appData.fridge_inventory))
        ? appData.fridge_inventory
        : [];
    const priority = { urgent: 0, soon: 1, fresh: 2, unknown: 3 };
    return inventory
        .filter((it) => it && it.name && it.expiry_status !== 'expired')
        .slice()
        .sort((a, b) => {
            const pa = priority[a.expiry_status] ?? 3;
            const pb = priority[b.expiry_status] ?? 3;
            if (pa !== pb) return pa - pb;
            return (a.days_left ?? 9999) - (b.days_left ?? 9999);
        });
}

function pulseRecipeIngredientsInput() {
    const input = document.getElementById('custom-ingredients');
    if (!input) return;
    input.classList.remove('fg-input-pulse');
    void input.offsetWidth;
    input.classList.add('fg-input-pulse');
    setTimeout(() => input.classList.remove('fg-input-pulse'), 900);
}

function appendRecipeIngredient(keyOrName) {
    const input = document.getElementById('custom-ingredients');
    if (!input) return;
    let raw = keyOrName;
    if (typeof keyOrName === 'string' && keyOrName.includes('.')) {
        raw = window.i18n ? window.i18n.t(keyOrName) : keyOrName;
    }
    const cleanName = String(raw || '').replace(/^\+\s*/, '').trim();
    if (!cleanName) return;

    const existing = input.value
        .split(/[,，、;；\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);
    const exists = existing.some((s) => s.toLowerCase() === cleanName.toLowerCase());
    if (!exists) {
        existing.push(cleanName);
        input.value = existing.join(', ');
    }
    pulseRecipeIngredientsInput();
    updateImpactRealtime();
}

function tryCravingPreset(ingredientsKey, mealType) {
    const ingredients = window.i18n ? window.i18n.t(ingredientsKey) : '';
    const input = document.getElementById('custom-ingredients');
    if (input && ingredients) {
        input.value = ingredients;
    }
    if (mealType) {
        const radio = document.getElementById(`meal-${mealType}`);
        if (radio) radio.checked = true;
    }
    switchPage('recipes');
    pulseRecipeIngredientsInput();
    updateImpactRealtime();
    const msg = window.i18n ? window.i18n.t('home.craving_loaded_toast') : '已填入开胃灵感食材，点击生成环保菜单即可';
    showToast(msg);
}

function jumpAndAskQuestion(questionKey) {
    switchPage('chat');
    setTimeout(() => {
        askQuickQuestion(questionKey);
    }, 180);
}

function askFridgeSuggestionInChat() {
    const usable = getUsableFridgeItems().slice(0, 6).map((it) => it.name);
    const isEn = window.i18n && window.i18n.getCurrentLanguage && window.i18n.getCurrentLanguage() === 'en-US';
    let promptText;
    if (usable.length > 0) {
        promptText = isEn
            ? `My fridge currently has: ${usable.join(', ')}. What delicious, low-waste dinner can I cook tonight?`
            : `我冰箱里现在有：${usable.join('、')}，今晚做什么菜既开胃又不浪费？`;
    } else {
        promptText = isEn
            ? 'My fridge is almost empty right now. What simple, appetizing dinner with minimal ingredients do you recommend?'
            : '冰箱目前库存不多，有什么食材简单又超级下饭的快手晚餐推荐？';
    }
    switchPage('chat');
    setTimeout(() => {
        const input = document.getElementById('chat-input');
        if (input) {
            input.value = promptText;
            sendChat();
        }
    }, 180);
}

function renderRecipeFridgeTray() {
    const box = document.getElementById('recipe-fridge-link-box');
    const tray = document.getElementById('recipe-fridge-preview');
    const badge = document.getElementById('recipe-fridge-link-badge');
    const checkbox = document.getElementById('use-fridge');
    if (!box || !tray) return;

    const t = (k, fallback) => (window.i18n ? window.i18n.t(k) : fallback);
    const inventory = (typeof appData !== 'undefined' && appData && Array.isArray(appData.fridge_inventory))
        ? appData.fridge_inventory
        : [];
    const usable = getUsableFridgeItems();
    const expired = inventory.filter((it) => it && it.name && it.expiry_status === 'expired');
    const isChecked = Boolean(checkbox && checkbox.checked);

    box.classList.toggle('is-linked', isChecked && usable.length > 0);

    if (badge) {
        if (usable.length === 0) {
            badge.textContent = t('recipe.fridge_badge_empty', '冰箱暂无可用食材');
        } else if (isChecked) {
            badge.textContent = t('recipe.fridge_badge_linked', '已联动 · {count} 项优先带入').replace('{count}', String(Math.min(usable.length, 6)));
        } else {
            badge.textContent = t('recipe.fridge_badge_available', '冰箱有 {count} 项可用').replace('{count}', String(usable.length));
        }
    }

    if (inventory.length === 0) {
        const emptyMsg = t('recipe.fridge_tray_empty', '冰箱还是空的，添加后勾选即可直接免输入生成食谱');
        const gotoLabel = t('recipe.fridge_goto_add', '去冰箱添加 ↗');
        tray.innerHTML = `
            <div class="fg-fridge-preview-empty">
                <span>${escapeHtml(emptyMsg)}</span>
                <button type="button" class="fg-fridge-goto-btn" onclick="switchPage('fridge')">${escapeHtml(gotoLabel)}</button>
            </div>
        `;
        return;
    }

    const chips = usable.slice(0, 6).map((item) => {
        const isUrgent = item.expiry_status === 'urgent' || item.expiry_status === 'soon';
        let meta = item.quantity ? `${item.quantity}${item.unit || 'g'}` : '';
        if (isUrgent && typeof item.days_left === 'number') {
            meta = item.days_left === 0
                ? t('fridge.expires_today', '今日到期')
                : `${item.days_left}${t('fridge.days_left_suffix', '天后到期')}`;
        }
        const safeNameAttr = escapeHtml(item.name).replace(/'/g, '&#39;');
        return `
            <button type="button" class="fg-fridge-preview-chip${isUrgent ? ' is-urgent' : ''}" onclick="appendRecipeIngredient('${safeNameAttr}')" title="${escapeHtml(t('recipe.fridge_chip_tip', '点击可直接加入主料框'))}">
                <span class="fg-fridge-dot" aria-hidden="true"></span>
                <span>${escapeHtml(item.name)}</span>
                ${meta ? `<span class="fg-fridge-preview-meta">${escapeHtml(meta)}</span>` : ''}
            </button>
        `;
    });

    if (expired.length > 0) {
        const skippedLabel = t('recipe.fridge_expired_skipped', '已过期 · 自动跳过');
        expired.slice(0, 2).forEach((item) => {
            chips.push(`
                <span class="fg-fridge-preview-chip is-expired" aria-disabled="true">
                    <span class="fg-fridge-dot" aria-hidden="true"></span>
                    <span>${escapeHtml(item.name)}</span>
                    <span class="fg-fridge-preview-meta">${escapeHtml(skippedLabel)}</span>
                </span>
            `);
        });
    }

    tray.innerHTML = chips.join('');
}

function onUseFridgeToggle() {
    renderRecipeFridgeTray();
    updateImpactRealtime();
}

window.renderRecipeFridgeTray = renderRecipeFridgeTray;
window.onUseFridgeToggle = onUseFridgeToggle;
window.appendRecipeIngredient = appendRecipeIngredient;
window.tryCravingPreset = tryCravingPreset;
window.jumpAndAskQuestion = jumpAndAskQuestion;
window.askFridgeSuggestionInChat = askFridgeSuggestionInChat;

// 🔑 防抖定时器
let impactDebounceTimer = null;

// 实时计算环保数据（带防抖，支持同步计入冰箱食材）
function updateImpactRealtime() {
    // 清除之前的定时器
    if (impactDebounceTimer) {
        clearTimeout(impactDebounceTimer);
    }
    
    // 延迟300ms执行，避免频繁调用
    impactDebounceTimer = setTimeout(async () => {
        const customIngredients = document.getElementById('custom-ingredients').value.trim();
        const useFridgeEl = document.getElementById('use-fridge');
        const useFridge = Boolean(useFridgeEl && useFridgeEl.checked);
        const usableFridgeCount = getUsableFridgeItems().length;
        if (!customIngredients && !(useFridge && usableFridgeCount > 0)) return; // 没有食材不计算
        
        const peopleNum = parseInt(document.getElementById('people-slider').value);
        const appetite = parseFloat(document.getElementById('appetite-slider').value);
        const mealType = document.querySelector('input[name="meal-type"]:checked').value;  // 🔑 新增：获取用餐类型
        
        // 如果结果区域已经显示，则实时更新
        const resultDiv = document.getElementById('recipe-result');
        if (resultDiv.style.display === 'none') return;
        
        try {
            // 🔑 关键修复：调用专门的环保计算API，并同步传递 use_fridge
            const response = await fetch('/api/calculate_impact', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    custom_ingredients: customIngredients,
                    people_num: peopleNum,
                    appetite: appetite,
                    meal_type: mealType,
                    use_fridge: useFridge
                })
            });
            
            const result = await response.json();
            if (result.success && result.impact) {
                // 只更新环保数据，不影响已生成的食谱内容（使用滚动数字动效）
                if (window.FGMotion && typeof window.FGMotion.animateCounter === 'function') {
                    window.FGMotion.animateCounter('impact-waste', result.impact.food_waste, 'g');
                    window.FGMotion.animateCounter('impact-water', result.impact.water, 'L');
                    window.FGMotion.animateCounter('impact-co2', result.impact.carbon, 'g');
                } else {
                    document.getElementById('impact-waste').textContent = `${result.impact.food_waste} g`;
                    document.getElementById('impact-water').textContent = `${result.impact.water} L`;
                    document.getElementById('impact-co2').textContent = `${result.impact.carbon} g`;
                }
            }
        } catch (error) {
            console.error('实时计算环保数据失败:', error);
        }
    }, 300);
}

/**
 * 🔑 SSE流式读取辅助函数
 */
async function* readSSEStream(response) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            // 保留最后一个不完整的行
            buffer = lines.pop() || '';

            for (const line of lines) {
                const trimmed = line.trim();
                if (trimmed.startsWith('data: ')) {
                    const dataStr = trimmed.slice(6);
                    if (dataStr === '[DONE]') return;
                    try {
                        yield JSON.parse(dataStr);
                    } catch (e) {
                        // 跳过解析失败的行
                    }
                }
            }
        }
        buffer += decoder.decode();
        if (buffer.trim()) {
            for (const line of buffer.split('\n')) {
                const trimmed = line.trim();
                if (trimmed.startsWith('data: ')) {
                    const dataStr = trimmed.slice(6);
                    if (dataStr === '[DONE]') return;
                    try {
                        yield JSON.parse(dataStr);
                    } catch (e) {
                        // 跳过解析失败的行
                    }
                }
            }
        }
    } finally {
        try { await reader.cancel(); } catch (_) {}
        try { reader.releaseLock(); } catch (_) {}
    }
}

// 🔑 防止并发生成请求
let isGenerating = false;

async function generateRecipe() {
    if (isGenerating) {
        console.log('⚠️ 食谱生成进行中，忽略重复请求');
        return;
    }

    const customIngredients = document.getElementById('custom-ingredients').value.trim();
    const useFridge = document.getElementById('use-fridge').checked;
    const usableFridgeItems = getUsableFridgeItems();
    if (!customIngredients && !(useFridge && usableFridgeItems.length > 0)) {
        const msg = useFridge
            ? (window.i18n ? window.i18n.t('recipe.fridge_empty_required') : '冰箱暂无可用食材，请先输入食材或在「冰箱」中添加')
            : (window.i18n ? window.i18n.t('common.ingredient_required') : '请至少输入一种食材');
        showToast(msg);
        return;
    }

    const today = getChinaDate();
    if (appData.generation_date !== today) {
        appData.generation_date = today;
        appData.generation_count = 0;
        await saveData();
        updateGenerationCounterDisplay(0);
    }
    if ((appData.generation_count || 0) >= 3) {
        showToast(window.i18n ? window.i18n.t('common.daily_meals_complete') : '今日三餐已完成，请明天继续或先重置进度');
        return;
    }

    const peopleNum = parseInt(document.getElementById('people-slider').value);
    const mealType = document.querySelector('input[name="meal-type"]:checked').value;
    const appetite = parseFloat(document.getElementById('appetite-slider').value);
    const fridgeUsedBanner = document.getElementById('recipe-fridge-used-banner');
    if (fridgeUsedBanner) {
        if (useFridge && usableFridgeItems.length > 0) {
            const previewNames = usableFridgeItems.slice(0, 6).map((it) => it.name).join('、');
            const prefix = window.i18n ? window.i18n.t('recipe.fridge_used_prefix') : '已联动冰箱库存：';
            fridgeUsedBanner.textContent = `${prefix}${previewNames}`;
            fridgeUsedBanner.hidden = false;
        } else {
            fridgeUsedBanner.hidden = true;
            fridgeUsedBanner.textContent = '';
        }
    }

    isGenerating = true;
    const btn = document.getElementById('generate-btn');
    btn.disabled = true;
    const btnText = window.i18n ? window.i18n.t('recipe.generating') : '生成中...';
    btn.innerHTML = '<span class="loading"></span> ' + btnText;

    // 提前显示结果区域，以便流式填充，并立即触发本地 FAO 环保量化计算
    document.getElementById('recipe-result').style.display = 'block';
    updateImpactRealtime();
    const contentDiv = document.getElementById('recipe-content');
    const generatingMsg = window.i18n ? window.i18n.t('common.ai_generating') : 'AI is generating...';
    contentDiv.innerHTML = '<span class="loading"></span> ' + generatingMsg;

    let fullContent = '';
    let recipeImpact = null;  // 🔑 暂存环保数据，延迟到按钮恢复后处理
    let usedFridgeFromStream = [];

    try {
        const currentLanguage = window.i18n ? window.i18n.getCurrentLanguage() : 'zh-CN';

        const signal = window.FGStream ? window.FGStream.startStream('recipe') : undefined;
        const response = await fetch('/api/generate_recipe_stream', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal,
            body: JSON.stringify({
                custom_ingredients: customIngredients,
                people_num: peopleNum,
                meal_type: mealType,
                appetite: appetite,
                use_fridge: useFridge,
                language: currentLanguage
            })
        });

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        }

        for await (const data of readSSEStream(response)) {
            if (data.error) {
                contentDiv.innerHTML = `<span style="color: var(--danger);">${escapeHtml(data.error)}</span>`;
                throw new Error(data.error);
            }
            if (data.done) {
                // 流式输出完成 - 先渲染内容
                fullContent = data.full_content || data.content || fullContent;
                if (fullContent && contentDiv.querySelector('.loading')) {
                    contentDiv.innerHTML = '';
                }
                if (fullContent) {
                    contentDiv.innerHTML = formatMarkdown(fullContent);
                }

                // 暂存环保影响数据，等按钮恢复后再处理
                if (data.impact) {
                    recipeImpact = data.impact;
                    document.getElementById('impact-waste').textContent = `${data.impact.food_waste} g`;
                    document.getElementById('impact-water').textContent = `${data.impact.water} L`;
                    document.getElementById('impact-co2').textContent = `${data.impact.carbon} g`;
                }
                if (Array.isArray(data.fridge_used)) {
                    usedFridgeFromStream = data.fridge_used;
                }
                if (fridgeUsedBanner) {
                    if (usedFridgeFromStream.length > 0) {
                        const prefix = window.i18n ? window.i18n.t('recipe.fridge_used_prefix') : '已联动冰箱库存：';
                        fridgeUsedBanner.textContent = `${prefix}${usedFridgeFromStream.join('、')}`;
                        fridgeUsedBanner.hidden = false;
                    } else {
                        fridgeUsedBanner.hidden = true;
                        fridgeUsedBanner.textContent = '';
                    }
                }
            } else if (data.content) {
                // 流式追加内容
                if (contentDiv.querySelector('.loading')) {
                    contentDiv.innerHTML = '';
                }
                fullContent += data.content;
                contentDiv.innerHTML = formatMarkdown(fullContent);
                // 自动滚动到底部
                contentDiv.scrollTop = contentDiv.scrollHeight;
            }
        }
    } catch (error) {
        if (window.FGStream && window.FGStream.isAbortError(error)) {
            if (window.FGStream) window.FGStream.setRawOutput('recipe', fullContent);
            recipeImpact = null;
        } else {
            const errorMsg = error.message || '未知错误';
            console.error('❌ 生成食谱失败:', error);
            const msgTemplate = window.i18n ? window.i18n.t('common.network_error_details') : '❌ 网络错误: {error}\n\n请检查:\n1. 服务器是否运行\n2. 网络连接是否正常\n3. API密钥是否有效';
            showToast(msgTemplate.replace('{error}', errorMsg));
            // 🔑 出错时把 fullContent 和 recipeImpact 清空，跳过后续处理
            fullContent = '';
            recipeImpact = null;
        }
    } finally {
        if (window.FGStream) window.FGStream.finishStream('recipe', fullContent);
        // 🔑 关键修复：按钮和guard同时恢复，不等后续处理
        isGenerating = false;
        btn.disabled = false;
        const btnText = window.i18n ? window.i18n.t('recipe.generate_recipe_button') : '✨ 生成环保菜单';
        btn.innerHTML = btnText;
    }

    // 🔑 关键修复：按钮恢复后再执行耗时的后处理（计数、自动录入、评估等）
    if (fullContent && recipeImpact) {
        try {
            appData.waste_reduced = (appData.waste_reduced || 0) + recipeImpact.food_waste;
            appData.water_saved = (appData.water_saved || 0) + recipeImpact.water;
            appData.co2_reduced = (appData.co2_reduced || 0) + recipeImpact.carbon;

            await saveData();
            updateUI();

            showToast(window.i18n ? window.i18n.t('common.recipe_generated') : '✅ 食谱生成成功');
            document.getElementById('recipe-result').scrollIntoView({ behavior: 'smooth' });

            const currentMealCount = (appData.generation_count || 0) + 1;
            const effectiveIngredients = [
                customIngredients,
                ...(useFridge
                    ? (usedFridgeFromStream.length > 0
                        ? usedFridgeFromStream
                        : usableFridgeItems.slice(0, 6).map((it) => it.name))
                    : [])
            ].filter(Boolean).join(', ');
            let intakeSaved = false;

            if (currentMealCount <= 2) {
                const msgTemplate = window.i18n ? window.i18n.t('common.meal_generated_auto_intake') : '📝 第{num}餐食谱生成，正在自动录入摄入数据...';
                showToast(msgTemplate.replace('{num}', currentMealCount));
                intakeSaved = await autoIntakeOnly(effectiveIngredients, peopleNum, currentMealCount, appetite);
            } else {
                showToast(window.i18n ? window.i18n.t('common.auto_intake_progress') : '🎉 第3餐食谱生成，正在自动录入并执行营养评估...');
                intakeSaved = await autoIntakeAndAssess(effectiveIngredients, peopleNum, appetite);
            }

            if (intakeSaved) {
                await loadData();
                appData.generation_date = today;
                appData.generation_count = currentMealCount;
                await saveData();
                updateGenerationCounterDisplay(currentMealCount);
                updateUI();

                if (currentMealCount === 3) {
                    showToast(window.i18n ? window.i18n.t('common.generating_recommendation') : '🍽️ 正在为您生成明日饮食推荐...');
                    try {
                        await generateDailyRecommendation({ peopleNum, appetite });
                    } catch (recError) {
                        console.error('⚠️ 自动生成饮食推荐失败（不影响食谱生成）:', recError);
                    }
                    await loadData();
                    updateUI();
                }
            }
        } catch (postError) {
            console.error('⚠️ 后处理失败（不影响按钮恢复）:', postError);
        }
    }
}

// ==================== 营养分析功能 ====================
async function analyzeNutrition() {
    const foodInput = document.getElementById('nutrition-input').value.trim();
    const people = parseInt(document.getElementById('nutrition-people').value) || 3;

    if (!foodInput) {
        showToast(window.i18n ? window.i18n.t('common.input_food_required') : '❌ 请输入食材或食谱名称');
        return;
    }

    const btn = document.getElementById('analyze-nutrition-btn');
    btn.disabled = true;
    const btnText = window.i18n ? window.i18n.t('common.analyzing') : 'AI 分析中...';
    btn.innerHTML = '<span class="loading"></span> ' + btnText;

    // 提前显示结果区域
    document.getElementById('nutrition-result').style.display = 'block';
    const contentDiv = document.getElementById('nutrition-analysis-content');
    const analyzingMsg = window.i18n ? window.i18n.t('common.ai_analyzing') : 'AI is analyzing...';
    contentDiv.innerHTML = '<span class="loading"></span> ' + analyzingMsg;

    try {
        const currentLanguage = window.i18n ? window.i18n.getCurrentLanguage() : 'zh-CN';

        const signal = window.FGStream ? window.FGStream.startStream('nutrition') : undefined;
        const response = await fetch('/api/analyze_nutrition_stream', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal,
            body: JSON.stringify({
                food_input: foodInput,
                people: people,
                language: currentLanguage
            })
        });

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }

        let fullContent = '';

        for await (const data of readSSEStream(response)) {
            if (data.error) {
                contentDiv.innerHTML = `<span style="color: var(--danger);">${escapeHtml(data.error)}</span>`;
                throw new Error(data.error);
            }
            if (data.done) {
                fullContent = data.full_content || data.content || fullContent;
                contentDiv.innerHTML = formatMarkdown(fullContent);
                document.getElementById('nutrition-result').scrollIntoView({ behavior: 'smooth' });
                showToast(window.i18n ? window.i18n.t('common.analysis_success') : '✅ 营养分析完成');
            } else if (data.content) {
                if (contentDiv.querySelector('.loading')) {
                    contentDiv.innerHTML = '';
                }
                fullContent += data.content;
                contentDiv.innerHTML = formatMarkdown(fullContent);
                contentDiv.scrollTop = contentDiv.scrollHeight;
            }
        }
    } catch (error) {
        if (!(window.FGStream && window.FGStream.isAbortError(error))) {
            showToast(window.i18n ? window.i18n.t('common.analysis_failed') : '❌ 分析失败，请重试');
            console.error(error);
        }
    } finally {
        if (window.FGStream) window.FGStream.finishStream('nutrition', document.getElementById('nutrition-analysis-content')?.innerText || '');
        btn.disabled = false;
        const btnText = window.i18n ? window.i18n.t('nutrition.analyze_button') : '🔍 AI 营养分析';
        btn.innerHTML = btnText;
    }
}

async function saveIntake() {
    const vegetables = parseInt(document.getElementById('intake-vegetables').value) || 0;
    const fruits = parseInt(document.getElementById('intake-fruits').value) || 0;
    const meat = parseInt(document.getElementById('intake-meat').value) || 0;
    const eggs = parseInt(document.getElementById('intake-eggs').value) || 0;

    try {
        const result = await safeApiCall('/api/save_intake', {
            body: { vegetables, fruits, meat, eggs, meal_type: 'snack', source: 'manual' }
        });
        
        if (result.success) {
            const msg = window.i18n ? window.i18n.t('common.intake_saved') : '✅ 摄入数据已保存';
            showToast(msg);
            
            // 显示预警信息
            if (result.warnings && result.warnings.length > 0) {
                result.warnings.forEach(warning => {
                    setTimeout(() => showToast(warning), 500);
                });
            }
            
            // 自动进行营养评估
            await performNutritionAssessment(result.total_intake);
        }
    } catch (error) {
        const msg = window.i18n ? window.i18n.t('common.save_failed') : '❌ 保存失败';
        showToast(msg);
        console.error(error);
    }
}

async function performNutritionAssessment(intake) {
    try {
        const response = await fetch('/api/nutrition_assess', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                user_intake: intake,
                population_group: appData.population_group,
                language: getCurrentLanguage()  //  传递语言参数
            })
        });

        const result = await response.json();
        
        if (result.success) {
            // 显示评估结果（使用新的独立卡片容器）
            const assessmentResultDiv = document.getElementById('home-assessment-result-container');
            const assessmentContentDiv = document.getElementById('home-assessment-content');
            
            if (assessmentResultDiv && assessmentContentDiv) {
                // 🔧 关键增强：渲染前清空旧内容，避免DOM残留
                assessmentContentDiv.innerHTML = '';
                
                assessmentResultDiv.style.display = 'block';
                
                // 使用 formatMarkdown 格式化报告内容
                assessmentContentDiv.innerHTML = formatMarkdown(result.report);
                
                //  关键修复：添加成功提示
                const successMsg = window.i18n ? window.i18n.t('common.assessment_completed') : '✅ 营养评估已完成';
                showToast(successMsg);
                
                // 滚动到评估结果区域
                assessmentResultDiv.scrollIntoView({ behavior: 'smooth', block: 'start' });
                
                console.log('✅ 营养评估报告已显示');
            } else {
                console.error(' 找不到评估结果展示区域');
                const errorMsg = window.i18n ? window.i18n.t('common.assessment_area_not_found') : '❌ 找不到评估结果展示区域';
                showToast(errorMsg);
            }
        } else {
            console.error('❌ 营养评估失败:', result.error);
            const errorMsg = window.i18n ? window.i18n.t('common.assessment_failed') : '❌ 营养评估失败';
            showToast(errorMsg + ': ' + result.error);
        }
    } catch (error) {
        console.error('营养评估失败:', error);
        const errorMsg = window.i18n ? window.i18n.t('common.assessment_error') : '❌ 营养评估异常';
        showToast(errorMsg + ': ' + error.message);
    }
}

function getPerMealIntakePortions(appetiteFactor = 1.0) {
    const group = (appData && appData.population_group) || 'adults';
    const portionsByGroup = {
        adults: { vegetables: 200, fruits: 110, meat: 45, eggs: 20 },
        teens: { vegetables: 180, fruits: 110, meat: 45, eggs: 30 },
        children: { vegetables: 150, fruits: 90, meat: 30, eggs: 20 },
        elderly: { vegetables: 150, fruits: 90, meat: 30, eggs: 20 }
    };
    const base = portionsByGroup[group] || portionsByGroup.adults;
    const factor = Math.min(2.0, Math.max(0.7, Number(appetiteFactor) || 1.0));
    return Object.fromEntries(
        Object.entries(base).map(([key, grams]) => [key, Math.round(grams * factor)])
    );
}

// 第1-2次生成：只自动录入摄入数据，不评估
// ==================== 自动录入摄入数据（简化版 - 完全照搬Python逻辑）====================
async function autoIntakeOnly(ingredients, peopleNum, count, appetiteFactor = 1.0) {
    try {
        console.log(`\n========== 开始自动录入摄入数据 ==========`);
        
        // 🆕 关键修复：支持多种分隔符
        const ingredientList = ingredients
            .split(/[,，、]/)  // 支持英文逗号、中文逗号、中文顿号
            .map(i => i.trim())
            .filter(i => i);
                
        if (ingredientList.length === 0) {
            console.log('⚠️ 用户未输入食材，跳过录入');
            return false;
        }
        
        console.log(`📝 识别到食材：${ingredientList}`);
        
        // 🎯 核心逻辑：支持中英文关键词匹配
        let vegetables = 0;
        let fruits = 0;
        let meat = 0;
        let eggs = 0;
        
        // 按“每人每餐”估算，营养评估标准是每人每天，不能乘用餐人数。
        const perMealPortions = getPerMealIntakePortions(appetiteFactor);
        const baseVeg = perMealPortions.vegetables;
        const baseFruit = perMealPortions.fruits;
        const baseMeat = perMealPortions.meat;
        const baseEgg = perMealPortions.eggs;
        
        // 遍历每个食材，用关键词匹配分类
        for (const food of ingredientList) {
            const foodLower = food.toLowerCase();
            
            // 蔬菜类（中英文关键词）- 使用更精确的匹配
            if (food.includes('菜') || food.includes('萝卜') || food.includes('瓜') || 
                food.includes('笋') || food.includes('菇') || food.includes('豆') || 
                food.includes('葱') || food.includes('蒜') || food.includes('姜') || 
                food.includes('辣椒') || food.includes('香菜') || 
                food.includes('西兰花') || food.includes('花椰菜') ||
                food.includes('番茄') || food.includes('西红柿') || food.includes('土豆') || 
                food.includes('马铃薯') || food.includes('白菜') || food.includes('菠菜') || 
                food.includes('生菜') || food.includes('油麦') || food.includes('芹菜') || 
                food.includes('韭菜') || food.includes('洋葱') || food.includes('茄子') || 
                food.includes('青椒') || food.includes('黄瓜') || food.includes('南瓜') || 
                food.includes('冬瓜') || food.includes('丝瓜') || food.includes('苦瓜') || 
                food.includes('西葫芦') || food.includes('莲藕') || food.includes('山药') || 
                food.includes('红薯') || food.includes('紫薯') || food.includes('玉米') || 
                food.includes('木耳') || food.includes('银耳') || food.includes('金针') || 
                food.includes('香菇') || food.includes('平菇') || food.includes('杏鲍') ||
                // 英文关键词 - 使用精确匹配
                /^\s*(vegetable|tomato|potato|cabbage|spinach|lettuce|celery|onion|pepper|cucumber|mushroom|bean|broccoli|carrot)\s*$/.test(foodLower) ||
                foodLower.includes('vegetable') || foodLower.includes('tomato') || 
                foodLower.includes('potato') || foodLower.includes('cabbage') || 
                foodLower.includes('spinach') || foodLower.includes('lettuce') || 
                foodLower.includes('celery') || foodLower.includes('onion') || 
                foodLower.includes('pepper') || foodLower.includes('cucumber') || 
                foodLower.includes('mushroom') || foodLower.includes('bean') || 
                foodLower.includes('broccoli') || foodLower.includes('carrot')) {
                vegetables += baseVeg;
                console.log(`  🥬 ${food} → 蔬菜 +${baseVeg}g (累计：${vegetables}g)`);
            }
            // 水果类（中英文关键词）
            else if (food.includes('苹果') || food.includes('香蕉') || food.includes('梨') || 
                     food.includes('桃') || food.includes('葡萄') || food.includes('橙') || 
                     food.includes('柚') || food.includes('柠檬') || food.includes('橘子') || 
                     food.includes('桔子') || food.includes('西瓜') || food.includes('哈密') || 
                     food.includes('草莓') || food.includes('蓝莓') || food.includes('樱桃') || 
                     food.includes('芒果') || food.includes('菠萝') || food.includes('榴莲') || 
                     food.includes('猕猴桃') || food.includes('火龙果') || food.includes('百香') ||
                     // 英文关键词
                     /^\s*(apple|banana|pear|grape|orange|lemon|watermelon|strawberry|blueberry|cherry|mango|pineapple|fruit)\s*$/.test(foodLower) ||
                     foodLower.includes('apple') || foodLower.includes('banana') || 
                     foodLower.includes('pear') || foodLower.includes('grape') || 
                     foodLower.includes('orange') || foodLower.includes('lemon') || 
                     foodLower.includes('watermelon') || foodLower.includes('strawberry') || 
                     foodLower.includes('blueberry') || foodLower.includes('cherry') || 
                     foodLower.includes('mango') || foodLower.includes('pineapple') || 
                     foodLower.includes('fruit')) {
                fruits += baseFruit;
                console.log(`  🍎 ${food} → 水果 +${baseFruit}g (累计：${fruits}g)`);
            }
            // 蛋类（优先判断，避免被误判为肉类）
            else if (food.includes('蛋') || /^\s*egg\s*$/.test(foodLower) || foodLower.includes('egg')) {
                eggs += baseEgg;
                console.log(`  🥚 ${food} → 蛋类 +${baseEgg}g (累计：${eggs}g)`);
            }
            // 肉类（中英文关键词）
            else if (food.includes('猪') || food.includes('牛') || food.includes('羊') || 
                     food.includes('鸡') || food.includes('鸭') || food.includes('鹅') || 
                     food.includes('鱼') || food.includes('虾') || food.includes('蟹') || 
                     food.includes('贝') || food.includes('肉') || food.includes('排') || 
                     food.includes('排骨') || food.includes('牛排') || food.includes('羊肉') || 
                     food.includes('猪肉') || food.includes('牛肉') || food.includes('鸡肉') || 
                     food.includes('鸭肉') || food.includes('鱼肉') || food.includes('海鲜') || 
                     food.includes('鱿鱼') || food.includes('章鱼') || food.includes('墨鱼') || 
                     food.includes('蛤蜊') || food.includes('扇贝') || food.includes('牡蛎') ||
                     // 英文关键词
                     /^\s*(beef|pork|chicken|duck|fish|shrimp|crab|seafood|meat|steak|lamb|mutton)\s*$/.test(foodLower) ||
                     foodLower.includes('beef') || foodLower.includes('pork') || 
                     foodLower.includes('chicken') || foodLower.includes('duck') || 
                     foodLower.includes('fish') || foodLower.includes('shrimp') || 
                     foodLower.includes('crab') || foodLower.includes('seafood') || 
                     foodLower.includes('meat') || foodLower.includes('steak') || 
                     foodLower.includes('lamb') || foodLower.includes('mutton')) {
                meat += baseMeat;
                console.log(`  🥩 ${food} → 肉类 +${baseMeat}g (累计：${meat}g)`);
            }
            else {
                console.log(`  ❓ ${food} → 未识别，跳过`);
            }
        }
        
        console.log(`\n📊 最终统计结果:`);
        console.log(`   蔬菜：${vegetables}g | 水果：${fruits}g | 肉类：${meat}g | 蛋类：${eggs}g`);
        
        // 如果没有检测到任何食材，保留空值
        if (vegetables === 0 && fruits === 0 && meat === 0 && eggs === 0) {
            console.log('  ⚠️ 未识别到具体食材，将保留空值');
            const msg = window.i18n ? window.i18n.t('common.recognition_no_result') : '⚠️ 未能识别食材，请手动输入';
            showToast(msg);
            return false;
        }
        
        // 💾 构建摄入记录
        const saveResult = await safeApiCall('/api/save_intake', {
            body: {
                vegetables,
                fruits,
                meat,
                eggs,
                meal_type: ['breakfast', 'lunch', 'dinner'][count - 1] || 'snack',
                source: 'recipe'
            }
        });
                
        if (saveResult.success) {
            console.log(`  ✅ 数据已保存到 fgai_local_data.json`);
            const msgTemplate = window.i18n ? window.i18n.t('common.meal_intake_recorded') : '✅ 第{num}餐已录入：蔬菜{veg}g, 水果{fru}g, 肉类{meat}g, 蛋类{egg}g';
            showToast(msgTemplate.replace('{num}', count).replace('{veg}', vegetables).replace('{fru}', fruits).replace('{meat}', meat).replace('{egg}', eggs));
                    
            // 刷新摄入概览表格
            await loadTodayIntakeTable();
            
            console.log(`✅ [自动录入完成] 第${count}餐数据已保存`);
            return true;
        } else {
            console.error('  ❌ 保存失败:', saveResult.error);
            const errorMsg = window.i18n ? window.i18n.t('common.save_failed') : '❌ 保存失败';
            showToast(errorMsg + ': ' + saveResult.error);
            return false;
        }
    } catch (error) {
        console.error('[自动录入异常]:', error);
        const errorMsg = window.i18n ? window.i18n.t('common.auto_intake_failed') : '❌ 自动录入失败';
        showToast(errorMsg + ': ' + error.message);
        return false;
    }
}
        
// 降级方案：使用旧的关键词匹配方法
async function fallbackEstimateAndSave(ingredientList, peopleNum, count, appetiteFactor = 1.0) {
    let vegetables = 0;
    let fruits = 0;
    let meat = 0;
    let eggs = 0;
    const perMealPortions = getPerMealIntakePortions(appetiteFactor);
            
    ingredientList.forEach(ingredient => {
        if (/[菜萝卜瓜笋菇豆葱姜蒜辣椒]/.test(ingredient)) {
            vegetables += perMealPortions.vegetables;
        } else if (/苹果|香蕉|梨|桃|葡萄|橙|柚/.test(ingredient)) {
            fruits += perMealPortions.fruits;
        } else if (ingredient.includes('蛋')) {
            eggs += perMealPortions.eggs;
        } else if (/[猪牛羊鸡鸭鱼虾肉]/.test(ingredient)) {
            meat += perMealPortions.meat;
        }
    });
    // peopleNum 只用于食谱份量和环保统计；营养摄入记录保持每人每日口径。
            
    const saveResult = await safeApiCall('/api/save_intake', {
        body: {
            vegetables, fruits, meat, eggs,
            meal_type: ['breakfast', 'lunch', 'dinner'][count - 1] || 'snack',
            source: 'recipe'
        }
    });
            
    if (saveResult.success) {
        const msgTemplate = window.i18n ? window.i18n.t('common.meal_auto_intake_rule') : '✅ 第{num}次：饮食记录已自动录入（基于规则估算）';
        showToast(msgTemplate.replace('{num}', count));
        await loadTodayIntakeTable();
    }
}

// 自动录入饮食记录并进行评估（参考原始Python文件逻辑）
async function autoIntakeAndAssess(ingredients, peopleNum, appetiteFactor = 1.0) {
    const msg = window.i18n ? window.i18n.t('common.auto_intake_progress_msg') : '🔄 正在自动录入饮食记录...';
    showToast(msg);
    
    try {
        // 🎯 关键修复：使用与autoIntakeOnly相同的关键词匹配逻辑
        console.log(`\n========== 开始第3餐自动录入并评估 ==========`);
        
        // 支持多种分隔符
        const ingredientList = ingredients
            .split(/[,，、]/)  // 支持英文逗号、中文逗号、中文顿号
            .map(i => i.trim())
            .filter(i => i);
                
        if (ingredientList.length === 0) {
            console.log('⚠️ 用户未输入食材，跳过录入');
            return false;
        }
        
        console.log(`📝 识别到食材：${ingredientList}`);
        
        // 🎯 核心逻辑：支持中英文关键词匹配
        let vegetables = 0;
        let fruits = 0;
        let meat = 0;
        let eggs = 0;
        
        // 按“每人每餐”估算，保持与前两餐自动录入口径一致。
        const perMealPortions = getPerMealIntakePortions(appetiteFactor);
        const baseVeg = perMealPortions.vegetables;
        const baseFruit = perMealPortions.fruits;
        const baseMeat = perMealPortions.meat;
        const baseEgg = perMealPortions.eggs;
        
        // 遍历每个食材，用关键词匹配分类
        for (const food of ingredientList) {
            const foodLower = food.toLowerCase();
            
            // 蔬菜类（中英文关键词）- 使用更精确的匹配
            if (food.includes('菜') || food.includes('萝卜') || food.includes('瓜') || 
                food.includes('笋') || food.includes('菇') || food.includes('豆') || 
                food.includes('葱') || food.includes('蒜') || food.includes('姜') || 
                food.includes('辣椒') || food.includes('香菜') || 
                food.includes('西兰花') || food.includes('花椰菜') ||
                food.includes('番茄') || food.includes('西红柿') || food.includes('土豆') || 
                food.includes('马铃薯') || food.includes('白菜') || food.includes('菠菜') || 
                food.includes('生菜') || food.includes('油麦') || food.includes('芹菜') || 
                food.includes('韭菜') || food.includes('洋葱') || food.includes('茄子') || 
                food.includes('青椒') || food.includes('黄瓜') || food.includes('南瓜') || 
                food.includes('冬瓜') || food.includes('丝瓜') || food.includes('苦瓜') || 
                food.includes('西葫芦') || food.includes('莲藕') || food.includes('山药') || 
                food.includes('红薯') || food.includes('紫薯') || food.includes('玉米') || 
                food.includes('木耳') || food.includes('银耳') || food.includes('金针') || 
                food.includes('香菇') || food.includes('平菇') || food.includes('杏鲍') ||
                // 英文关键词 - 使用精确匹配
                /^\s*(vegetable|tomato|potato|cabbage|spinach|lettuce|celery|onion|pepper|cucumber|mushroom|bean|broccoli|carrot)\s*$/.test(foodLower) ||
                foodLower.includes('vegetable') || foodLower.includes('tomato') || 
                foodLower.includes('potato') || foodLower.includes('cabbage') || 
                foodLower.includes('spinach') || foodLower.includes('lettuce') || 
                foodLower.includes('celery') || foodLower.includes('onion') || 
                foodLower.includes('pepper') || foodLower.includes('cucumber') || 
                foodLower.includes('mushroom') || foodLower.includes('bean') || 
                foodLower.includes('broccoli') || foodLower.includes('carrot')) {
                vegetables += baseVeg;
                console.log(`  🥬 ${food} → 蔬菜 +${baseVeg}g (累计：${vegetables}g)`);
            }
            // 水果类（中英文关键词）
            else if (food.includes('苹果') || food.includes('香蕉') || food.includes('梨') || 
                     food.includes('桃') || food.includes('葡萄') || food.includes('橙') || 
                     food.includes('柚') || food.includes('柠檬') || food.includes('橘子') || 
                     food.includes('桔子') || food.includes('西瓜') || food.includes('哈密') || 
                     food.includes('草莓') || food.includes('蓝莓') || food.includes('樱桃') || 
                     food.includes('芒果') || food.includes('菠萝') || food.includes('榴莲') || 
                     food.includes('猕猴桃') || food.includes('火龙果') || food.includes('百香') ||
                     // 英文关键词
                     /^\s*(apple|banana|pear|grape|orange|lemon|watermelon|strawberry|blueberry|cherry|mango|pineapple|fruit)\s*$/.test(foodLower) ||
                     foodLower.includes('apple') || foodLower.includes('banana') || 
                     foodLower.includes('pear') || foodLower.includes('grape') || 
                     foodLower.includes('orange') || foodLower.includes('lemon') || 
                     foodLower.includes('watermelon') || foodLower.includes('strawberry') || 
                     foodLower.includes('blueberry') || foodLower.includes('cherry') || 
                     foodLower.includes('mango') || foodLower.includes('pineapple') || 
                     foodLower.includes('fruit')) {
                fruits += baseFruit;
                console.log(`  🍎 ${food} → 水果 +${baseFruit}g (累计：${fruits}g)`);
            }
            // 蛋类（优先判断）
            else if (food.includes('蛋') || /^\s*egg\s*$/.test(foodLower) || foodLower.includes('egg')) {
                eggs += baseEgg;
                console.log(`  🥚 ${food} → 蛋类 +${baseEgg}g (累计：${eggs}g)`);
            }
            // 肉类（中英文关键词）
            else if (food.includes('猪') || food.includes('牛') || food.includes('羊') || 
                     food.includes('鸡') || food.includes('鸭') || food.includes('鹅') || 
                     food.includes('鱼') || food.includes('虾') || food.includes('蟹') || 
                     food.includes('贝') || food.includes('肉') || food.includes('排') || 
                     food.includes('排骨') || food.includes('牛排') || food.includes('羊肉') || 
                     food.includes('猪肉') || food.includes('牛肉') || food.includes('鸡肉') || 
                     food.includes('鸭肉') || food.includes('鱼肉') || food.includes('海鲜') || 
                     food.includes('鱿鱼') || food.includes('章鱼') || food.includes('墨鱼') || 
                     food.includes('蛤蜊') || food.includes('扇贝') || food.includes('牡蛎') ||
                     // 英文关键词
                     /^\s*(beef|pork|chicken|duck|fish|shrimp|crab|seafood|meat|steak|lamb|mutton)\s*$/.test(foodLower) ||
                     foodLower.includes('beef') || foodLower.includes('pork') || 
                     foodLower.includes('chicken') || foodLower.includes('duck') || 
                     foodLower.includes('fish') || foodLower.includes('shrimp') || 
                     foodLower.includes('crab') || foodLower.includes('seafood') || 
                     foodLower.includes('meat') || foodLower.includes('steak') || 
                     foodLower.includes('lamb') || foodLower.includes('mutton')) {
                meat += baseMeat;
                console.log(`  🥩 ${food} → 肉类 +${baseMeat}g (累计：${meat}g)`);
            }
            else {
                console.log(`  ❓ ${food} → 未识别，跳过`);
            }
        }
        
        console.log(`\n📊 最终统计结果:`);
        console.log(`   蔬菜：${vegetables}g | 水果：${fruits}g | 肉类：${meat}g | 蛋类：${eggs}g`);
        
        // 如果没有检测到任何食材，保留空值
        if (vegetables === 0 && fruits === 0 && meat === 0 && eggs === 0) {
            console.log('  ⚠️ 未识别到具体食材，将保留空值');
            const msg = window.i18n ? window.i18n.t('common.recognition_no_result') : '⚠️ 未能识别食材，请手动输入';
            showToast(msg);
            return false;
        }
        
        // 💾 构建摄入记录
        const saveResult = await safeApiCall('/api/save_intake', {
            body: {
                vegetables,
                fruits,
                meat,
                eggs,
                meal_type: 'dinner',
                source: 'recipe'
            }
        });
                
        if (saveResult.success) {
            console.log(`  ✅ 数据已保存到 fgai_local_data.json`);
            const msgTemplate = window.i18n ? window.i18n.t('common.meal_intake_recorded') : '✅ 第{num}餐已录入：蔬菜{veg}g, 水果{fru}g, 肉类{meat}g, 蛋类{egg}g';
            showToast(msgTemplate.replace('{num}', 3).replace('{veg}', vegetables).replace('{fru}', fruits).replace('{meat}', meat).replace('{egg}', eggs));
                    
            // 刷新摄入概览表格
            await loadTodayIntakeTable();
            
            console.log(`✅ [自动录入完成] 第3餐数据已保存`);
            
            // 🆕 关键：立即执行营养评估
            console.log('\n📊 [自动评估] 开始获取最新数据进行评估...');
            
            // 🔑 关键修复：重新加载数据，直接使用全局 appData
            await loadData();  // 这会更新全局 appData
            const today = getChinaDate();
            const todayRecords = (appData.daily_intake_records || []).filter(r => r.date === today);
            
            // 汇总今日所有记录
            const totalIntake = {
                vegetables: todayRecords.reduce((sum, r) => sum + (r.vegetables || 0), 0),
                fruits: todayRecords.reduce((sum, r) => sum + (r.fruits || 0), 0),
                meat: todayRecords.reduce((sum, r) => sum + (r.meat || 0), 0),
                eggs: todayRecords.reduce((sum, r) => sum + (r.eggs || 0), 0)
            };
            
            console.log('📊 今日总摄入:', totalIntake);
            console.log('   记录数:', todayRecords.length, '条');
            
            // 执行营养评估
            await performNutritionAssessment(totalIntake);
            
            console.log('✅ [自动评估完成]');
            return true;
        } else {
            console.error('  ❌ 保存失败:', saveResult.error);
            const errorMsg = window.i18n ? window.i18n.t('common.save_failed') : '❌ 保存失败';
            showToast(errorMsg + ': ' + saveResult.error);
            return false;
        }
    } catch (error) {
        console.error('[自动录入异常]:', error);
        const errorMsg = window.i18n ? window.i18n.t('common.auto_intake_failed') : '❌ 自动录入失败';
        showToast(errorMsg + ': ' + error.message);
        return false;
    }
}

// 更新今日饮食摄入记录输入框（显示今日总和）
function updateIntakeInputFields(totalIntake) {
    const vegetablesInput = document.getElementById('intake-vegetables-home');
    const fruitsInput = document.getElementById('intake-fruits-home');
    const meatInput = document.getElementById('intake-meat-home');
    const eggsInput = document.getElementById('intake-eggs-home');
    
    console.log('🔧 updateIntakeInputFields 被调用，总和数据:', totalIntake);
    
    if (vegetablesInput) {
        vegetablesInput.value = totalIntake.vegetables || 0;
        console.log(`   🥬 蔬菜输入框更新为: ${vegetablesInput.value}`);
    }
    if (fruitsInput) {
        fruitsInput.value = totalIntake.fruits || 0;
        console.log(`   🍎 水果输入框更新为: ${fruitsInput.value}`);
    }
    if (meatInput) {
        meatInput.value = totalIntake.meat || 0;
        console.log(`   🥩 肉类输入框更新为: ${meatInput.value}`);
    }
    if (eggsInput) {
        eggsInput.value = totalIntake.eggs || 0;
        console.log(`   🥚 蛋类输入框更新为: ${eggsInput.value}`);
    }
    
    console.log('✅ 已更新摄入输入框为今日总和');
}

// ==================== AI聊天功能 ====================

// 🧠 3 天对话记忆：登录用户首次发消息前，回显近 3 天历史（仅一次）
let chatMemoryLoaded = false;

async function loadChatMemory() {
    if (chatMemoryLoaded) return;
    chatMemoryLoaded = true;
    try {
        const response = await fetch('/api/chat_history');
        const result = await response.json();
        const badge = document.getElementById('chat-memory-badge');
        if (!result.success || !result.logged_in || !Array.isArray(result.messages) || !result.messages.length) {
            return;
        }
        const container = document.getElementById('chat-messages');
        if (!container || container.childElementCount) return;
        const divider = document.createElement('div');
        divider.style.cssText = 'text-align: center; font-size: 12px; color: var(--text-muted); margin: 2px 0 10px;';
        divider.textContent = window.i18n ? window.i18n.t('chat.memory_divider') : '— 以下为近 3 天的对话记忆 —';
        container.appendChild(divider);
        result.messages.forEach(m => {
            addChatMessage(m.content, m.role === 'user' ? 'user' : 'ai');
        });
        container.scrollTop = container.scrollHeight;
        if (badge) badge.hidden = false;
    } catch (_) {
        // 历史加载失败不影响正常对话
    }
}

function askQuickQuestion(questionKey) {
    // 快捷提问（原版有，Web版缺失）
    const input = document.getElementById('chat-input');

    // 检查是否是翻译键
    let questionText = questionKey;
    if (questionKey.startsWith('chat.')) {
        // 是翻译键，获取对应语言的文本
        questionText = window.i18n ? window.i18n.t(questionKey) : questionKey;
    }

    input.value = questionText;
    sendChat();
}

// 轻缓轮播 AI 提问好奇心占位词（聚焦/输入/隐藏/减少动效时自动暂停）
let chatPlaceholderTimer = null;
let chatPlaceholderIndex = 0;

function initChatPlaceholderRotator() {
    if (chatPlaceholderTimer) return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const keys = [
        'chat.placeholder_rotate_1',
        'chat.placeholder_rotate_2',
        'chat.placeholder_rotate_3',
        'chat.placeholder_rotate_4'
    ];
    chatPlaceholderTimer = setInterval(() => {
        if (document.hidden) return;
        const input = document.getElementById('chat-input');
        if (!input || document.activeElement === input || input.value.trim()) return;
        const page = document.getElementById('page-chat');
        if (!page || !page.classList.contains('active')) return;
        chatPlaceholderIndex = (chatPlaceholderIndex + 1) % keys.length;
        const nextText = window.i18n ? window.i18n.t(keys[chatPlaceholderIndex]) : '';
        if (nextText && nextText !== keys[chatPlaceholderIndex]) {
            input.placeholder = nextText;
        }
    }, 4500);
}

async function sendChat() {
    const input = document.getElementById('chat-input');
    const message = input.value.trim();

    if (!message) return;

    // 🧠 先回显历史记忆（如未加载），再发送当前消息
    await loadChatMemory();

    // 禁用发送按钮，防止重复点击
    const btn = document.getElementById('chat-send-btn');
    const originalText = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="loading"></span>';

    // 添加用户消息
    addChatMessage(message, 'user');
    input.value = '';

    // 添加AI消息占位
    const msgId = 'msg-' + Date.now();
    const aiThinkingText = window.i18n ? window.i18n.t('chat.ai_thinking_short') : '...';
    const aiMsgId = addChatMessage(aiThinkingText, 'ai');

    try {
        const currentLanguage = window.i18n ? window.i18n.getCurrentLanguage() : 'zh-CN';

        const signal = window.FGStream ? window.FGStream.startStream('chat') : undefined;
        const response = await fetch('/api/chat_stream', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal,
            body: JSON.stringify({
                message,
                language: currentLanguage
            })
        });

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }

        let fullContent = '';
        const aiMsgEl = document.getElementById(aiMsgId);

        for await (const data of readSSEStream(response)) {
            if (data.error) {
                if (aiMsgEl) aiMsgEl.innerHTML = formatMarkdown('❌ ' + data.error);
                throw new Error(data.error);
            }
            if (data.done) {
                fullContent = data.full_content || data.content || fullContent;
                // 更新历史记录中的文本
                if (aiMsgEl) {
                    aiMsgEl.innerHTML = formatMarkdown(fullContent);
                }
            } else if (data.content && aiMsgEl) {
                fullContent += data.content;
                aiMsgEl.innerHTML = formatMarkdown(fullContent);
                // 滚动到底部
                const container = document.getElementById('chat-messages');
                container.scrollTop = container.scrollHeight;
            }
        }

    } catch (error) {
        if (!(window.FGStream && window.FGStream.isAbortError(error))) {
            const aiMsgEl = document.getElementById(aiMsgId);
            if (aiMsgEl && (!aiMsgEl.textContent || aiMsgEl.textContent === aiThinkingText)) {
                const errMsg = window.i18n ? window.i18n.t('common.network_error_retry') : '❌ Network error, please retry';
                aiMsgEl.textContent = errMsg;
            }
        }
    } finally {
        if (window.FGStream) window.FGStream.finishStream('chat');
        // 🔑 关键修复：流式输出完成后恢复按钮
        btn.disabled = false;
        btn.innerHTML = originalText;
    }
}

function addChatMessage(text, sender) {
    const container = document.getElementById('chat-messages');
    const msgDiv = document.createElement('div');
    const msgId = 'msg-' + Date.now();
    msgDiv.id = msgId;
    
    msgDiv.style.cssText = `
        margin: 12px 0;
        padding: 12px 16px;
        border-radius: 16px;
        max-width: 80%;
        word-wrap: break-word;
        overflow-wrap: break-word;
        word-break: break-word;
        animation: fadeInUp 0.3s ease-out;
    `;
    
    if (sender === 'user') {
        msgDiv.style.cssText += `
            background: var(--primary-strong);
            color: var(--text-on-brand);
            margin-left: auto;
            border-bottom-right-radius: 6px;
        `;
    } else {
        msgDiv.style.cssText += `
            background: var(--card-bg-muted);
            color: var(--text-primary);
            margin-right: auto;
            border-bottom-left-radius: 6px;
            line-height: 1.6;
        `;
    }
            
    // AI 消息使用 innerHTML 以支持 Markdown 格式化
    if (sender === 'ai') {
        msgDiv.innerHTML = formatMarkdown(text);
    } else {
        msgDiv.textContent = text;
    }
    container.appendChild(msgDiv);
    container.scrollTop = container.scrollHeight;

    return msgId;
}

// ==================== 智能冰箱功能 ====================

// ==================== 采购清单功能 ====================
const SHOPPING_REGION_KEY = 'fgai_shopping_region';

function initializeShoppingRegion() {
    updateShoppingProvinceLabels();
    const accountPreference = appData.shopping_preferences || {};
    if (accountPreference.province) document.getElementById('shopping-province').value = accountPreference.province;
    if (accountPreference.city) document.getElementById('shopping-city').value = accountPreference.city;
    try {
        const saved = JSON.parse(localStorage.getItem(SHOPPING_REGION_KEY) || '{}');
        if (!accountPreference.province && saved.province) document.getElementById('shopping-province').value = saved.province;
        if (!accountPreference.city && saved.city) document.getElementById('shopping-city').value = saved.city;
    } catch (error) {
        console.warn('无法读取采购地区偏好:', error);
    }
    updateShoppingBudgetFields();
    initProvinceSelect();
}

/* —— 自定义省份下拉：以隐藏原生 select 为值源，渲染可滚动、向下展开的浮层面板 —— */
function initProvinceSelect() {
    const select = document.getElementById('shopping-province');
    const wrap = document.getElementById('shopping-province-wrap');
    const trigger = document.getElementById('shopping-province-trigger');
    const menu = document.getElementById('shopping-province-menu');
    if (!select || !wrap || !trigger || !menu) return;

    // 渲染选项（根据 select.options 动态生成，兼容 i18n 英文切换）
    function renderOptions() {
        menu.innerHTML = '';
        Array.from(select.options).forEach(option => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'fg-select-option';
            btn.setAttribute('role', 'option');
            btn.dataset.value = option.value || '';
            btn.textContent = option.textContent;
            btn.addEventListener('click', () => {
                select.value = option.value || '';
                select.dispatchEvent(new Event('change', { bubbles: true }));
                syncTrigger();
                closeMenu();
            });
            menu.appendChild(btn);
        });
    }

    // 同步触发器显示文本与选中态
    function syncTrigger() {
        const valueEl = trigger.querySelector('.fg-select-value');
        const selected = select.value || '';
        let displayText = '';
        Array.from(select.options).forEach(o => {
            if ((o.value || '') === selected) displayText = o.textContent;
        });
        if (!displayText && !selected) {
            const ph = select.options[0] ? select.options[0].textContent : '';
            valueEl.textContent = ph || '请选择省、自治区或直辖市';
            valueEl.classList.add('is-placeholder');
        } else {
            valueEl.textContent = displayText || selected;
            valueEl.classList.remove('is-placeholder');
        }
        // 选中态高亮
        menu.querySelectorAll('.fg-select-option').forEach(btn => {
            btn.classList.toggle('is-selected', (btn.dataset.value || '') === selected);
            btn.setAttribute('aria-selected', String((btn.dataset.value || '') === selected));
        });
    }

    function openMenu() {
        wrap.classList.add('open');
        trigger.setAttribute('aria-expanded', 'true');
        syncTrigger();
        // 滚动到选中项
        const sel = menu.querySelector('.fg-select-option.is-selected');
        if (sel) sel.scrollIntoView({ block: 'nearest' });
    }

    function closeMenu() {
        wrap.classList.remove('open');
        trigger.setAttribute('aria-expanded', 'false');
    }

    trigger.addEventListener('click', (e) => {
        e.stopPropagation();
        if (select.disabled) return;
        wrap.classList.contains('open') ? closeMenu() : openMenu();
    });

    // 键盘支持：Enter/Space 展开，Escape 关闭
    trigger.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
            e.preventDefault();
            if (select.disabled) return;
            openMenu();
        } else if (e.key === 'Escape') {
            closeMenu();
        }
    });

    // 点击面板外部关闭
    document.addEventListener('click', (e) => {
        if (!wrap.contains(e.target)) closeMenu();
    });

    // 当外部逻辑改了 select.value / option 文本（英文切换、restore 等），同步 UI
    const observer = new MutationObserver(() => { renderOptions(); syncTrigger(); });
    observer.observe(select, { attributes: true, childList: true, subtree: true, characterData: true });
    // select 自身的 change 事件（表单/预算逻辑触发时）也同步
    select.addEventListener('change', () => { syncTrigger(); });

    renderOptions();
    syncTrigger();
}

function updateShoppingProvinceLabels() {
    const select = document.getElementById('shopping-province');
    if (!select) return;
    const isEnglish = window.i18n && window.i18n.getCurrentLanguage() === 'en-US';
    Array.from(select.options).forEach(option => {
        if (!option.value) return;
        option.textContent = isEnglish && option.dataset.en ? option.dataset.en : option.value;
    });
    // 同步刷新自定义下拉面板：改变 select 内容会触发 MutationObserver 重渲染
}

function updateShoppingBudgetFields() {
    const enabled = document.getElementById('shopping-budget').checked;
    const panel = document.getElementById('shopping-location-panel');
    const province = document.getElementById('shopping-province');
    const city = document.getElementById('shopping-city');
    panel.hidden = !enabled;
    province.disabled = !enabled;
    city.disabled = !enabled;
    province.required = enabled;
}

async function rememberShoppingRegion() {
    const preference = {
        province: document.getElementById('shopping-province').value,
        city: document.getElementById('shopping-city').value.trim()
    };
    try {
        localStorage.setItem(SHOPPING_REGION_KEY, JSON.stringify(preference));
    } catch (error) {
        console.warn('无法保存采购地区偏好:', error);
    }
    appData.shopping_preferences = {
        ...(appData.shopping_preferences || {}),
        ...preference
    };
    if (currentUser) {
        try {
            await safeApiCall('/api/shopping/preferences', { body: preference });
        } catch (error) {
            console.warn('账号采购地区同步失败:', error);
        }
    }
}

async function generateShoppingList() {
    const dishes = document.getElementById('shopping-dishes').value.trim();
    if (!dishes) {
        const msg = window.i18n ? window.i18n.t('common.input_dishes_required') : '请输入想吃的菜品';
        showToast(msg);
        return;
    }

    const peopleNum = parseInt(document.getElementById('shopping-people').value) || 3;
    const includeBudget = document.getElementById('shopping-budget').checked;
    const province = document.getElementById('shopping-province').value;
    const city = document.getElementById('shopping-city').value.trim();
    if (includeBudget && !province) {
        const msg = window.i18n ? window.i18n.t('shopping.region_required') : '请选择预算估算地区';
        showToast(msg);
        document.getElementById('shopping-province').focus();
        return;
    }
    const shoppingRegion = [province, city].filter(Boolean).join(' ');
    if (includeBudget) await rememberShoppingRegion();

    const btn = document.getElementById('shopping-btn');
    btn.disabled = true;
    const btnText = window.i18n ? window.i18n.t('shopping.generating') : '生成中...';
    btn.innerHTML = '<span class="loading"></span> ' + btnText;

    // 提前显示结果容器
    const resultContainer = document.getElementById('shopping-result-container');
    resultContainer.style.display = 'block';
    const priceFeedback = document.getElementById('shopping-price-feedback');
    if (priceFeedback) priceFeedback.style.display = includeBudget ? 'block' : 'none';
    const resultDiv = document.getElementById('shopping-result');
    const shoppingMsg = window.i18n ? window.i18n.t('common.ai_generating_shopping') : 'AI is generating shopping list...';
    resultDiv.innerHTML = '<div class="result-box"><span class="loading"></span> ' + shoppingMsg + '</div>';

    try {
        const currentLanguage = window.i18n ? window.i18n.getCurrentLanguage() : 'zh-CN';

        const signal = window.FGStream ? window.FGStream.startStream('shopping') : undefined;
        const response = await fetch('/api/generate_shopping_list_stream', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal,
            body: JSON.stringify({
                dishes,
                people_num: peopleNum,
                include_budget: includeBudget,
                shopping_region: shoppingRegion,
                shopping_province: province,
                shopping_city: city,
                language: currentLanguage
            })
        });

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }

        let fullContent = '';

        for await (const data of readSSEStream(response)) {
            if (data.error) {
                resultDiv.innerHTML = `<div class="result-box" style="color: var(--danger);">${escapeHtml(data.error)}</div>`;
                throw new Error(data.error);
            }
            if (data.done) {
                fullContent = data.full_content || data.content || fullContent;
                resultDiv.innerHTML = `
                    <div class="result-box" style="padding: 20px; background: color-mix(in srgb, var(--card-bg) 92%, transparent); border-radius: 12px; border: 1px solid var(--border); line-height: 1.8;">
                        ${formatMarkdown(fullContent)}
                    </div>
                `;
                const msg = window.i18n ? window.i18n.t('common.shopping_list_generated') : '✅ 购物清单生成成功';
                showToast(msg);
                setTimeout(() => {
                    resultContainer.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }, 100);
            } else if (data.content) {
                fullContent += data.content;
                // 流式更新内容
                resultDiv.innerHTML = `
                    <div class="result-box" style="padding: 20px; background: color-mix(in srgb, var(--card-bg) 92%, transparent); border-radius: 12px; border: 1px solid var(--border); line-height: 1.8;">
                        ${formatMarkdown(fullContent)}
                    </div>
                `;
                resultDiv.scrollTop = resultDiv.scrollHeight;
            }
        }
    } catch (error) {
        if (!(window.FGStream && window.FGStream.isAbortError(error))) {
            const msg = window.i18n ? window.i18n.t('common.network_error_retry') : '❌ 网络错误,请重试';
            showToast(msg);
            console.error(error);
        }
    } finally {
        if (window.FGStream) window.FGStream.finishStream('shopping', document.getElementById('shopping-result')?.innerText || '');
        btn.disabled = false;
        const btnText = window.i18n ? window.i18n.t('shopping.generate_button') : '📝 生成购物清单';
        btn.innerHTML = btnText;
    }
}

// ==================== 明日饮食推荐 ====================

/**
 * 🌐 获取当前语言设置
 */
function getCurrentLanguage() {
    return window.i18n ? window.i18n.getCurrentLanguage() : 'zh-CN';
}

async function generateDailyRecommendation(options = {}) {
    const btn = document.getElementById('daily-rec-btn');
    if (!btn) {
        console.error('❌ 找不到 daily-rec-btn 按钮元素');
        return;
    }

    btn.disabled = true;
    const originalText = btn.innerHTML;
    const btnText = window.i18n ? window.i18n.t('common.generating_recommendation') : '🍽️ 正在为您生成明日饮食推荐...';
    btn.innerHTML = '<span class="loading"></span> ' + btnText;

    // 提前显示结果容器
    const resultContainer = document.getElementById('daily-rec-result-container');
    resultContainer.style.display = 'block';
    const contentDiv = document.getElementById('daily-recommendation-content');
    const recMsg = window.i18n ? window.i18n.t('common.ai_generating_rec') : 'AI is generating recommendation...';
    contentDiv.innerHTML = '<span class="loading"></span> ' + recMsg;

    try {
        const currentLang = getCurrentLanguage();
        const peopleInput = document.getElementById('daily-rec-people');
        const appetiteInput = document.getElementById('daily-rec-appetite');
        const requestedPeople = options.peopleNum ?? peopleInput?.value ?? 1;
        const requestedAppetite = options.appetite ?? appetiteInput?.value ?? 1.0;
        const peopleNum = Math.min(20, Math.max(1, Math.round(Number(requestedPeople) || 1)));
        const appetite = Math.min(2.0, Math.max(0.7, Number(requestedAppetite) || 1.0));

        if (peopleInput) peopleInput.value = peopleNum;
        if (appetiteInput) appetiteInput.value = appetite.toFixed(1);

        const signal = window.FGStream ? window.FGStream.startStream('daily_rec') : undefined;
        const response = await fetch('/api/generate_daily_recommendation_stream', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal,
            body: JSON.stringify({
                language: currentLang,
                people_num: peopleNum,
                appetite
            })
        });

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }

        let fullContent = '';

        for await (const data of readSSEStream(response)) {
            if (data.error) {
                contentDiv.innerHTML = `<span style="color: var(--danger);">${escapeHtml(data.error)}</span>`;
                throw new Error(data.error);
            }
            if (data.done) {
                fullContent = data.full_content || data.content || fullContent;
                const isAiErrorText = /^(?:❌\s*)?(?:AI 生成失败|AI generation failed)/i.test(String(fullContent || '').trim());
                if (isAiErrorText) {
                    contentDiv.innerHTML = `<span style="color: var(--danger);">${escapeHtml(fullContent)}</span>`;
                    const errMsg = window.i18n ? window.i18n.t('common.ai_service_error') : 'AI 服务暂时不可用，请稍后重试';
                    showToast(errMsg);
                } else {
                    contentDiv.innerHTML = formatMarkdown(fullContent);
                    const msg = window.i18n ? window.i18n.t('common.daily_rec_generated') : '✅ 明日推荐生成成功';
                    showToast(msg);
                }
                setTimeout(() => {
                    resultContainer.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }, 100);
            } else if (data.content) {
                if (contentDiv.querySelector('.loading')) {
                    contentDiv.innerHTML = '';
                }
                fullContent += data.content;
                contentDiv.innerHTML = formatMarkdown(fullContent);
                contentDiv.scrollTop = contentDiv.scrollHeight;
            }
        }
    } catch (error) {
        if (!(window.FGStream && window.FGStream.isAbortError(error))) {
            const msg = window.i18n ? window.i18n.t('common.network_error_retry') : '❌ 网络错误,请重试';
            showToast(msg);
            console.error(error);
        }
    } finally {
        if (window.FGStream) window.FGStream.finishStream('daily_rec', document.getElementById('daily-recommendation-content')?.innerText || '');
        btn.disabled = false;
        btn.innerHTML = originalText;
    }
}

// ==================== 食材重量查询 ====================
async function queryFoodWeight() {
    const foodName = document.getElementById('food-query-input').value.trim();
    if (!foodName) {
        const msg = window.i18n ? window.i18n.t('common.query_input_required') : '请输入食材名称';
        showToast(msg);
        return;
    }

    try {
        const response = await fetch('/api/food_weight/query', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                food_name: foodName,
                language: getCurrentLanguage()
            })
        });

        const result = await response.json();
        
        if (result.success) {
            document.getElementById('food-query-result').style.display = 'block';
            // 使用 formatMarkdown 格式化 AI 返回的内容
            document.getElementById('food-query-content').innerHTML = formatMarkdown(result.result);
            const msg = window.i18n ? window.i18n.t('common.query_success') : '✅ 查询成功';
            showToast(msg);
        } else {
            showToast(handleApiError(result.error));
        }
    } catch (error) {
        const msg = window.i18n ? window.i18n.t('common.network_error_retry') : '❌ 网络错误,请重试';
        showToast(msg);
        console.error(error);
    }
}

// ==================== 首页保存摄入 ====================
function initializeMealType() {
    const select = document.getElementById('intake-meal-type-home');
    if (!select) return;
    const hour = new Date().getHours();
    select.value = hour < 10 ? 'breakfast' : hour < 15 ? 'lunch' : hour < 21 ? 'dinner' : 'snack';
}

function getMealLabel(mealType) {
    const key = ['breakfast', 'lunch', 'dinner', 'snack'].includes(mealType) ? mealType : 'snack';
    const fallback = { breakfast: '早餐', lunch: '午餐', dinner: '晚餐', snack: '加餐' };
    return window.i18n ? window.i18n.t(`home.meal_${key}`) : fallback[key];
}

async function saveIntakeHome() {
    const vegetables = parseInt(document.getElementById('intake-vegetables-home').value) || 0;
    const fruits = parseInt(document.getElementById('intake-fruits-home').value) || 0;
    const meat = parseInt(document.getElementById('intake-meat-home').value) || 0;
    const eggs = parseInt(document.getElementById('intake-eggs-home').value) || 0;
    const mealType = document.getElementById('intake-meal-type-home').value;

    console.log('💾 saveIntakeHome - 用户输入的值:', { vegetables, fruits, meat, eggs });

    try {
        const result = await safeApiCall('/api/save_intake', {
            body: { vegetables, fruits, meat, eggs, meal_type: mealType, source: 'manual' }
        });

        if (result.success) {
            console.log('✅ 保存成功，后端返回的总和:', result.total_intake);
            const template = window.i18n ? window.i18n.t('common.meal_saved') : '{meal}已保存';
            const msg = template.replace('{meal}', getMealLabel(mealType));
            showToast(msg);
                            
            //  关键修复：不再清空输入框，而是重新加载数据显示今日总和
            // 这样二次评估时四个数据（蔬菜、水果、肉类、蛋类）都会固定显示
            await loadTodayIntakeTable();
                            
            // 显示预警信息
            if (result.warnings && result.warnings.length > 0) {
                result.warnings.forEach(warning => {
                    setTimeout(() => showToast(warning), 500);
                });
            }
                            
            // 🔐 真实数据保存：反馈今日累计记录条数（不限条数，全部保留到账号数据库）
            const today = getChinaDate();
            const currentData = await loadData();
            const todayRecords = (currentData.daily_intake_records || []).filter(r => r.date === today);
            if (todayRecords.length > 0) {
                const countTemplate = window.i18n
                    ? window.i18n.t('common.intake_records_saved')
                    : 'Today has {count} saved intake record(s)';
                const countMsg = countTemplate.replace('{count}', todayRecords.length);
                setTimeout(() => showToast(countMsg), 1000);
            }
        }
    } catch (error) {
        const msg = window.i18n ? window.i18n.t('common.save_failed') : '❌ 保存失败';
        showToast(msg);
        console.error(error);
    }
}

//  关键修复：获取中国时区日期（UTC+8）
function getChinaDate() {
    const now = new Date();
    const chinaOffset = 8 * 60; // UTC+8
    const utcOffset = now.getTimezoneOffset();
    const chinaTime = new Date(now.getTime() + (chinaOffset + utcOffset) * 60000);
    return chinaTime.toISOString().split('T')[0];
}

// ==================== 显示营养报告 ====================
// 从首页立即评估（不跳转页面）
async function performNutritionAssessmentFromHome() {
    // 🔧 关键修复：先从输入框读取用户当前输入的值
    const vegetables = parseInt(document.getElementById('intake-vegetables-home').value) || 0;
    const fruits = parseInt(document.getElementById('intake-fruits-home').value) || 0;
    const meat = parseInt(document.getElementById('intake-meat-home').value) || 0;
    const eggs = parseInt(document.getElementById('intake-eggs-home').value) || 0;
        
    console.log('📊 步骤1 - 输入框当前值:', { vegetables, fruits, meat, eggs });
        
    // 🔧 关键修复：直接使用输入框的值进行评估，不再调用save_intake
    // 因为数据已经在点击"保存记录"时保存过了，这里只是评估
    const intake = { vegetables, fruits, meat, eggs };
    console.log('🚀 步骤2 - 直接使用输入框数据进行评估:', intake);
    await performNutritionAssessment(intake);
}

async function showNutritionReport() {
    const vegetables = parseInt(document.getElementById('intake-vegetables-home').value) || 0;
    const fruits = parseInt(document.getElementById('intake-fruits-home').value) || 0;
    const meat = parseInt(document.getElementById('intake-meat-home').value) || 0;
    const eggs = parseInt(document.getElementById('intake-eggs-home').value) || 0;

    const intake = { vegetables, fruits, meat, eggs };
    await performNutritionAssessment(intake);
    
    // 切换到营养分析页面
    switchPage('nutrition');
}

// ==================== 加载今日摄入表格 ====================
async function loadTodayIntakeTable() {
    try {
        const response = await fetch('/api/data');
        const result = await response.json();
                
        if (result.success) {
            const today = getChinaDate();
            const records = result.data.daily_intake_records || [];
            const todayRecords = records.filter(r => r.date === today);
                    
            // 🆕 关键修复：计算今日总摄入量，并更新输入框
            const totalIntake = {
                vegetables: todayRecords.reduce((sum, r) => sum + (r.vegetables || 0), 0),
                fruits: todayRecords.reduce((sum, r) => sum + (r.fruits || 0), 0),
                meat: todayRecords.reduce((sum, r) => sum + (r.meat || 0), 0),
                eggs: todayRecords.reduce((sum, r) => sum + (r.eggs || 0), 0)
            };
            
            // 更新输入框显示今日总和
            updateIntakeInputFields(totalIntake);
                                
            //  关键修复：显示所有今日记录，而不是只限制3条
            const displayRecords = todayRecords;
                                
            const tableDiv = document.getElementById('today-intake-table');
                    
            if (displayRecords.length === 0) {
                // 🌐 使用国际化文本
                const noRecordsText = window.i18n ? window.i18n.t('home.no_records_today') : '📭 今日暂无摄入记录\n请先保存摄入数据';
                tableDiv.innerHTML = `<div style="text-align: center; color: var(--text-secondary); padding: 20px;">${noRecordsText}</div>`;
                return;
            }
                    
            // 🌐 获取表头的国际化文本
            const noText = window.i18n ? window.i18n.t('home.seq_header') : '序号';
            const timeText = window.i18n ? window.i18n.t('home.time_header') : '时间';
            const mealText = window.i18n ? window.i18n.t('home.meal_header') : '餐次';
            const vegText = window.i18n ? window.i18n.t('home.vegetables_header') : '蔬菜(g)';
            const fruText = window.i18n ? window.i18n.t('home.fruits_header') : '水果(g)';
            const meatText = window.i18n ? window.i18n.t('home.meat_header') : '肉类(g)';
            const eggText = window.i18n ? window.i18n.t('home.eggs_header') : '蛋类(g)';
            const actionText = window.i18n ? window.i18n.t('home.actions_header') : '操作';
            
            let html = '<div class="intake-table-scroll">';
            html += '<table class="intake-table">';
            html += '<thead><tr>';
            html += `<th>${noText}</th>`;
            html += `<th>${timeText}</th>`;
            html += `<th>${mealText}</th>`;
            html += `<th>${vegText}</th>`;
            html += `<th>${fruText}</th>`;
            html += `<th>${meatText}</th>`;
            html += `<th>${eggText}</th>`;
            html += `<th class="intake-action-cell">${actionText}</th>`;
            html += '</tr></thead><tbody>';
                    
            displayRecords.forEach((record, index) => {
                // 🆕 优先用记录 id 定位，避免「内容相同的两条记录永远命中第一条」和并发删改错位；
                // 旧数据没有 id 时回退到今日列表索引（后端仍兼容纯数字）。
                const legacyIndex = todayRecords.indexOf(record);
                const recordKey = record.id ? String(record.id) : String(legacyIndex);
                const originalIndex = recordKey;
                        
                html += '<tr>';
                html += `<td>${index + 1}</td>`;
                html += `<td>${record.time}</td>`;
                html += `<td>`;
                html += `<select id="edit-meal-${originalIndex}">`;
                ['breakfast', 'lunch', 'dinner', 'snack'].forEach(type => {
                    html += `<option value="${type}" ${record.meal_type === type ? 'selected' : ''}>${getMealLabel(type)}</option>`;
                });
                html += `</select></td>`;
                
                // 🆕 关键改进：使用可编辑的输入框，让用户可以手动修改
                html += `<td>`;
                html += `<input type="number" id="edit-veg-${originalIndex}" value="${record.vegetables}" min="0" step="10" />`;
                html += `</td>`;
                
                html += `<td>`;
                html += `<input type="number" id="edit-fru-${originalIndex}" value="${record.fruits}" min="0" step="10" />`;
                html += `</td>`;
                
                html += `<td>`;
                html += `<input type="number" id="edit-meat-${originalIndex}" value="${record.meat}" min="0" step="10" />`;
                html += `</td>`;
                
                html += `<td>`;
                html += `<input type="number" id="edit-egg-${originalIndex}" value="${record.eggs}" min="0" step="10" />`;
                html += `</td>`;
                
                // 🌐 获取按钮的国际化文本
                const saveText = window.i18n ? window.i18n.t('common.save') : '💾 保存';
                const deleteText = window.i18n ? window.i18n.t('common.delete') : '🗑️ 删除';
                
                html += `<td class="intake-action-cell">`;
                html += `<div class="intake-action-stack">`;
                html += `<button class="intake-action-btn save" onclick="saveEditedRecord('${recordKey}')">${saveText}</button>`;
                html += `<button class="intake-action-btn delete" onclick="deleteIntakeRecord('${recordKey}')">${deleteText}</button>`;
                html += `</div>`;
                html += `</td>`;
                html += '</tr>';
            });
                    
            html += '</tbody></table></div>';
                    
            tableDiv.innerHTML = html;
        }
        if (typeof refreshHomeVisualizations === 'function') {
            refreshHomeVisualizations();
        }
    } catch (error) {
        console.error('加载摄入表格失败:', error);
    }
}

// ==================== 删除摄入记录 ====================
async function deleteIntakeRecord(identifier) {
    // 🌐 使用国际化文本
    const confirmText = window.i18n ? window.i18n.t('home.confirm_delete') : '确定要删除这条记录吗？';
    if (!confirm(confirmText)) return;
    
    try {
        const response = await fetch(`/api/intake/delete/${encodeURIComponent(identifier)}`, {
            method: 'DELETE'
        });

        const result = await response.json();
        
        if (result.success) {
            const msg = window.i18n ? window.i18n.t('common.deleted_success') : '✅ 已删除';
            showToast(msg);
            // 🆕 关键修复：只刷新表格，不要跳转到评估页面
            await loadTodayIntakeTable();
        } else {
            showToast(handleApiError(result.error));
        }
    } catch (error) {
        const msg = window.i18n ? window.i18n.t('common.delete_failed') : '❌ 删除失败';
        showToast(msg);
        console.error(error);
    }
}

// 🆕 新增：保存编辑后的摄入记录
async function saveEditedRecord(identifier) {
    try {
        // 获取用户修改的值
        const vegetables = parseInt(document.getElementById(`edit-veg-${identifier}`).value) || 0;
        const fruits = parseInt(document.getElementById(`edit-fru-${identifier}`).value) || 0;
        const meat = parseInt(document.getElementById(`edit-meat-${identifier}`).value) || 0;
        const eggs = parseInt(document.getElementById(`edit-egg-${identifier}`).value) || 0;
        const mealType = document.getElementById(`edit-meal-${identifier}`).value;
        
        console.log(`💾 保存编辑记录 ${identifier}:`, { vegetables, fruits, meat, eggs });
        
        // 调用后端API更新记录
        const response = await fetch(`/api/intake/update/${encodeURIComponent(identifier)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ vegetables, fruits, meat, eggs, meal_type: mealType })
        });
        
        const result = await response.json();
        
        if (result.success) {
            const msg = window.i18n ? window.i18n.t('common.save_modified') : '✅ 修改已保存';
            showToast(msg);
            
            // 重新加载表格
            await loadTodayIntakeTable();
            
            // 🔑 关键修复：重新评估营养状况，直接使用全局 appData
            const today = getChinaDate();
            await loadData();  // 这会更新全局 appData
            const todayRecords = (appData.daily_intake_records || []).filter(r => r.date === today);
            
            if (todayRecords.length > 0) {
                const totalIntake = {
                    vegetables: todayRecords.reduce((sum, r) => sum + (r.vegetables || 0), 0),
                    fruits: todayRecords.reduce((sum, r) => sum + (r.fruits || 0), 0),
                    meat: todayRecords.reduce((sum, r) => sum + (r.meat || 0), 0),
                    eggs: todayRecords.reduce((sum, r) => sum + (r.eggs || 0), 0)
                };
                await performNutritionAssessment(totalIntake);
            }
        } else {
            const errorMsg = window.i18n ? window.i18n.t('common.save_failed') : '❌ 保存失败';
            showToast(errorMsg + ': ' + handleApiError(result.error || 'common.error_unknown'));
        }
    } catch (error) {
        console.error('保存编辑失败:', error);
        const msg = window.i18n ? window.i18n.t('common.save_failed') : '❌ 保存失败';
        showToast(msg);
    }
}

// ==================== 查看7天历史 ====================
async function view7DaysHistory() {
    try {
        const response = await fetch('/api/intake/history/7days');
        const result = await response.json();
        
        if (result.success) {
            const modal = document.getElementById('history-modal');
            const content = document.getElementById('history-content');
            
            if (result.history.length === 0) {
                // 🌐 使用国际化文本
                const noHistoryText = window.i18n ? '📭 ' + window.i18n.t('fridge.empty_inventory_text') : '📭 暂无历史记录';
                content.innerHTML = `<div style="text-align: center; color: var(--text-secondary); padding: 40px;">${noHistoryText}</div>`;
            } else {
                let html = '';
                result.history.forEach(day => {
                    html += `<div class="history-day-card">`;
                    // 🌐 国际化：显示记录数标签
                    const recordCountLabel = window.i18n ? window.i18n.t('home.record_count_label') : '条记录';
                    html += `<div class="history-day-title">📅 ${day.date} (${day.record_count}${recordCountLabel})</div>`;
                    html += `<div class="history-intake-grid">`;
                    html += `<div class="history-intake-item"><span class="history-food-label">🥬 蔬菜</span><span class="history-food-value">${day.vegetables}g</span></div>`;
                    html += `<div class="history-intake-item"><span class="history-food-label">🍎 水果</span><span class="history-food-value">${day.fruits}g</span></div>`;
                    html += `<div class="history-intake-item"><span class="history-food-label">🥩 肉类</span><span class="history-food-value">${day.meat}g</span></div>`;
                    html += `<div class="history-intake-item"><span class="history-food-label">🥚 蛋类</span><span class="history-food-value">${day.eggs}g</span></div>`;
                    html += `</div></div>`;
                });
                content.innerHTML = html;
            }
            
            modal.style.display = 'flex';
        }
    } catch (error) {
        const msg = window.i18n ? window.i18n.t('common.load_failed') : '❌ 加载失败';
        showToast(msg);
        console.error(error);
    }
}

function closeHistoryModal() {
    document.getElementById('history-modal').style.display = 'none';
}

// ==================== 拍照识菜功能 ====================
let selectedImageFile = null;
let recognizedIngredients = '';

function openImageRecognition() {
    const modal = document.getElementById('image-recognition-modal');
    if (!modal) return;
    modal.style.display = 'flex';
    resetImageRecognitionUI();
}

function closeImageRecognitionModal() {
    const modal = document.getElementById('image-recognition-modal');
    if (!modal) return;
    modal.style.display = 'none';
    const overlay = document.getElementById('camera-overlay');
    if (overlay) overlay.remove();
}

function setRecognizeBtnLabel(text) {
    const label = document.getElementById('recognize-btn-label');
    if (label) label.textContent = text;
}

function setCameraShotLabel(text) {
    const label = document.getElementById('camera-shot-label');
    if (label) label.textContent = text;
}

function renderImageDropzoneEmpty() {
    const area = document.getElementById('image-preview-area');
    if (!area) return;
    area.classList.remove('is-dragover');
    const title = window.i18n ? window.i18n.t('camera.upload_hint') : '点击上传或拖拽图片到此处';
    const hint = window.i18n ? window.i18n.t('camera.format_hint') : '支持 JPG、PNG、WebP 格式';
    area.innerHTML = `
        <div class="fg-camera-empty">
            <span class="fg-camera-empty-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8.5A2 2 0 0 1 6 6.5h2.2l1.2-2h5.2l1.2 2H18a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-9Z"/><circle cx="12" cy="12.8" r="3.3"/></svg></span>
            <div class="fg-camera-empty-title"></div>
            <div class="fg-camera-empty-hint"></div>
        </div>
    `;
    const titleEl = area.querySelector('.fg-camera-empty-title');
    const hintEl = area.querySelector('.fg-camera-empty-hint');
    if (titleEl) titleEl.textContent = title;
    if (hintEl) hintEl.textContent = hint;
}

function triggerImageUpload() {
    if (document.getElementById('camera-overlay')) return;
    const input = document.getElementById('image-upload-input');
    if (input) input.click();
}

function initImageRecognitionDropzone() {
    const area = document.getElementById('image-preview-area');
    if (!area) return;
    area.addEventListener('dragover', (e) => {
        if (document.getElementById('camera-overlay')) return;
        e.preventDefault();
        area.classList.add('is-dragover');
    });
    area.addEventListener('dragleave', () => area.classList.remove('is-dragover'));
    area.addEventListener('drop', (e) => {
        if (document.getElementById('camera-overlay')) return;
        e.preventDefault();
        area.classList.remove('is-dragover');
        const files = e.dataTransfer ? e.dataTransfer.files : null;
        if (files && files.length) handleImageFile(files[0]);
    });
    area.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            triggerImageUpload();
        }
    });
    window.addEventListener('languageChanged', () => {
        const empty = area.querySelector('.fg-camera-empty');
        if (!empty) return;
        const titleEl = area.querySelector('.fg-camera-empty-title');
        const hintEl = area.querySelector('.fg-camera-empty-hint');
        if (titleEl && window.i18n) titleEl.textContent = window.i18n.t('camera.upload_hint');
        if (hintEl && window.i18n) hintEl.textContent = window.i18n.t('camera.format_hint');
    });
}

function resetImageRecognitionUI() {
    selectedImageFile = null;
    recognizedIngredients = '';
    renderImageDropzoneEmpty();
    const resultEl = document.getElementById('recognition-result');
    if (resultEl) resultEl.style.display = 'none';
    const btn = document.getElementById('recognize-btn');
    if (btn) {
        btn.disabled = false;
        btn.classList.remove('is-busy');
    }
    setRecognizeBtnLabel(window.i18n ? window.i18n.t('camera.start_recognition') : '开始识别');
    setCameraShotLabel(window.i18n ? window.i18n.t('camera.take_photo') : '拍照');
}

// 🆕 确认并录入识别到的食材
async function confirmRecognizedIngredients() {
    const ingredientsInput = document.getElementById('recognized-ingredients-input');
    if (!ingredientsInput) {
        const msg = window.i18n ? window.i18n.t('common.input_box_not_found') : '未找到食材输入框';
        showToast(msg);
        return;
    }

    const ingredientsText = ingredientsInput.value.trim();
    if (!ingredientsText) {
        const msg = window.i18n ? window.i18n.t('common.query_input_required') : '请输入食材名称';
        showToast(msg);
        return;
    }

    console.log('\n✅ [用户确认] 开始录入摄入数据');
    console.log('   食材列表:', ingredientsText);

    // 获取当前人数（默认3人）
    const peopleNum = parseInt(document.getElementById('people-num')?.value) || 3;

    try {
        // 调用自动录入函数
        await autoIntakeOnly(ingredientsText, peopleNum, 1, 1.0);
        console.log('   ✅ 自动录入完成');
        const msg = window.i18n ? window.i18n.t('common.operation_success') : '识别并录入成功！';
        showToast(msg);

        // 关闭模态框
        setTimeout(() => {
            closeImageRecognitionModal();
        }, 1500);
    } catch (error) {
        console.error('   ❌ 自动录入失败:', error);
        const errorMsg = window.i18n ? window.i18n.t('common.intake_save_failed') : '录入失败';
        showToast(errorMsg + ': ' + error.message);
    }
}

function handleImageFile(file) {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
        const msg = window.i18n ? window.i18n.t('common.please_select_image') : '请选择图片文件';
        showToast(msg);
        return;
    }

    selectedImageFile = file;
    const reader = new FileReader();
    reader.onload = function(e) {
        const previewArea = document.getElementById('image-preview-area');
        if (!previewArea) return;
        previewArea.innerHTML = `<img class="fg-camera-preview-img" alt="" src="${e.target.result}">`;
    };
    reader.readAsDataURL(file);

    const msg = window.i18n ? window.i18n.t('common.image_loaded') : '图片已加载';
    showToast(msg);
}

function handleImageUpload(event) {
    const input = event.target;
    const file = input.files && input.files[0];
    if (!file) return;
    handleImageFile(file);
    input.value = '';
}

function takePhotoWithCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        const msg = window.i18n ? window.i18n.t('common.camera_access_denied') : '您的浏览器不支持摄像头功能';
        showToast(msg);
        return;
    }

    navigator.mediaDevices.getUserMedia({ video: true })
        .then(stream => {
            const video = document.createElement('video');
            video.autoplay = true;
            video.playsInline = true;
            video.srcObject = stream;
            video.className = 'fg-camera-preview-media';

            const previewArea = document.getElementById('image-preview-area');
            previewArea.innerHTML = '';
            previewArea.appendChild(video);

            // 取景态：禁用其它两个操作，仅保留快门
            const uploadBtn = document.querySelector('#image-recognition-modal .btn[onclick*="image-upload-input"]');
            const recognizeBtn = document.getElementById('recognize-btn');
            const cameraBtn = document.querySelector('#image-recognition-modal .btn[onclick*="takePhotoWithCamera"]');

            if (uploadBtn) uploadBtn.disabled = true;
            if (recognizeBtn) recognizeBtn.disabled = true;
            if (cameraBtn) {
                cameraBtn.disabled = true;
                setCameraShotLabel(window.i18n ? window.i18n.t('camera.taking_photo') : '拍照中...');
            }

            const overlay = document.createElement('div');
            overlay.id = 'camera-overlay';
            overlay.className = 'fg-camera-capture-layer';

            const captureBtn = document.createElement('button');
            captureBtn.type = 'button';
            captureBtn.className = 'fg-camera-shutter';
            captureBtn.setAttribute('aria-label', window.i18n ? window.i18n.t('camera.capture_button') : '拍照');
            captureBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8.5A2 2 0 0 1 6 6.5h2.2l1.2-2h5.2l1.2 2H18a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-9Z"/><circle cx="12" cy="12.8" r="3.3"/></svg>';

            overlay.appendChild(captureBtn);
            previewArea.style.position = 'relative';
            previewArea.appendChild(overlay);

            const cleanupStream = () => {
                stream.getTracks().forEach(track => track.stop());
                const overlayEl = document.getElementById('camera-overlay');
                if (overlayEl) overlayEl.remove();
                if (uploadBtn) uploadBtn.disabled = false;
                if (recognizeBtn) recognizeBtn.disabled = false;
                if (cameraBtn) cameraBtn.disabled = false;
                setCameraShotLabel(window.i18n ? window.i18n.t('camera.take_photo') : '拍照');
            };

            captureBtn.onclick = function() {
                const canvas = document.createElement('canvas');
                canvas.width = video.videoWidth;
                canvas.height = video.videoHeight;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(video, 0, 0);
                canvas.toBlob(blob => {
                    selectedImageFile = new File([blob], 'photo.jpg', { type: 'image/jpeg' });
                    cleanupStream();
                    const imgUrl = URL.createObjectURL(blob);
                    previewArea.innerHTML = `<img class="fg-camera-preview-img" alt="" src="${imgUrl}">`;
                    const msg = window.i18n ? window.i18n.t('common.photo_taken') : '照片已拍摄';
                    showToast(msg);
                }, 'image/jpeg', 0.85);
            };
        })
        .catch(err => {
            console.error('摄像头访问失败:', err);
            const msg = window.i18n ? window.i18n.t('common.camera_access_denied') : '无法访问摄像头，请检查权限设置';
            showToast(msg);
        });
}

async function recognizeImage() {
    if (!selectedImageFile) {
        const msg = window.i18n ? window.i18n.t('common.select_image_first') : '❌ 请先选择图片或拍照';
        showToast(msg);
        return;
    }

    const btn = document.getElementById('recognize-btn');
    btn.disabled = true;
    btn.classList.add('is-busy');
    const recognizingText = window.i18n ? window.i18n.t('common.ai_recognizing') : 'AI 识别中...';
    setRecognizeBtnLabel(recognizingText);

    // 将图片转换为 base64
    const reader = new FileReader();
    reader.onload = async function(e) {
        try {
            const base64Data = e.target.result.split(',')[1];

            const response = await fetch('/api/image_recognize', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    image_base64: base64Data,
                    language: getCurrentLanguage()  // 🌐 传递当前语言设置
                })
            });

            const result = await response.json();

            if (result.success) {
                recognizedIngredients = result.ingredients;

                console.log('\n📸 [拍照识别] AI返回结果:');
                console.log('   原始文本:', recognizedIngredients);
                console.log('   长度:', recognizedIngredients.length, '字符');

                document.getElementById('recognition-result').style.display = 'block';

                // 🆕 填充可编辑的食材输入框
                const ingredientsInput = document.getElementById('recognized-ingredients-input');
                if (ingredientsInput) {
                    ingredientsInput.value = recognizedIngredients;
                }

                const recognitionMsg = window.i18n ? window.i18n.t('common.ai_recognition_complete') : '✅ AI识别完成！请检查上方食材列表，如有不准确可以手动修改，然后点击”确认并录入摄入数据”按钮。';
                document.getElementById('recognition-content').textContent = recognitionMsg;

                // 自动填入智能食谱页面
                const customIngredientsInput = document.getElementById('custom-ingredients');
                if (customIngredientsInput) {
                    customIngredientsInput.value = recognizedIngredients;
                }

                const confirmMsg = window.i18n ? window.i18n.t('common.recognition_completed_confirm') : '✅ 识别成功，请确认或修改食材';
                showToast(confirmMsg);
            } else {
                console.error('❌ AI识别失败:', result.error);
                showToast(handleApiError(result.error));
            }
        } catch (error) {
            const msg = window.i18n ? window.i18n.t('common.recognition_failed_retry') : '❌ 识别失败，请重试';
            showToast(msg);
            console.error(error);
        } finally {
            // 🔑 修复：按钮在 fetch 完成后再恢复
            btn.disabled = false;
            btn.classList.remove('is-busy');
            const btnText = window.i18n ? window.i18n.t('camera.start_recognition') : '开始识别';
            setRecognizeBtnLabel(btnText);
        }
    };
    reader.readAsDataURL(selectedImageFile);
}

// ==================== 语音交互功能 ====================

// ==================== 账号系统 ====================

// ==================== Toast提示 ====================
function showToast(message) {
    const toast = document.getElementById('toast');
    // 🌐 如果message是i18n key,则翻译;否则直接使用
    let displayMessage = message;
    if (window.i18n && !message.startsWith('🌐') && !message.includes('已切换')) {
        // 检查是否是常见的提示key
        const commonMessages = {
            '保存成功': window.i18n.t('common.save_success'),
            '删除成功': window.i18n.t('common.delete_success'),
            '操作成功': window.i18n.t('common.operation_success')
        };
        displayMessage = commonMessages[message] || message;
    }
    toast.textContent = displayMessage;
    toast.classList.add('show');
    
    setTimeout(() => {
        toast.classList.remove('show');
    }, 3000);
}

// 🔧 时序修复：摄入表格统一由初始化流程中的 loadData() 负责（内部已刷新），此处不再重复加载，避免双重刷新竞态闪烁
window.addEventListener('load', () => {
    if (document.getElementById('page-fridge').classList.contains('active')) {
        loadFridgeItems();
    }
});
// ==================== 首页可视化看板同步 ====================
async function refreshHomeVisualizations() {
    if (!window.FGCharts) return;

    // 1. Eco equivalents
    window.FGCharts.renderEcoEquivalents(
        appData.waste_reduced || 0,
        appData.water_saved || 0,
        appData.co2_reduced || 0
    );

    // 2. Fridge alert banner sync from appData
    if (Array.isArray(appData.fridge_inventory)) {
        renderFridgeAlertBanners(appData.fridge_inventory);
    }

    // 3. Today's WHO progress rings
    const today = getChinaDate();
    const todayRecords = (appData.daily_intake_records || []).filter((r) => r.date === today);
    const totals = todayRecords.reduce((acc, r) => ({
        vegetables: acc.vegetables + (Number(r.vegetables) || 0),
        fruits: acc.fruits + (Number(r.fruits) || 0),
        meat: acc.meat + (Number(r.meat) || 0),
        eggs: acc.eggs + (Number(r.eggs) || 0)
    }), { vegetables: 0, fruits: 0, meat: 0, eggs: 0 });
    window.FGCharts.renderNutritionRings(totals, appData.population_group || 'adults');

    // 4. 7-day trend chart
    try {
        const resp = await fetch('/api/intake/history/7days');
        const json = await resp.json();
        if (json && json.success) {
            window.FGCharts.render7DayTrendChart(json.history || []);
        }
    } catch (_) {
        // Non-fatal
    }
}
window.refreshHomeVisualizations = refreshHomeVisualizations;

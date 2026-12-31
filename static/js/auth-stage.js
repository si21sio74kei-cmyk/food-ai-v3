/* ==========================================================================
   FoodGuardian AI · 三态一体化动效状态机 (splash → login ↔ signup)
   纯原生 Web Animations API + FLIP 共享元素飞移 + 正反向柔边遮罩
   ========================================================================== */
(function (global) {
    'use strict';

    // ==================== 顶部集中可调动效常量（轻盈丝滑派 ~1.65s） ====================
    const AUTH_STAGE_CONFIG = {
        ease: 'cubic-bezier(0.22, 1, 0.36, 1)',
        easeFast: 'cubic-bezier(0.32, 0, 0.2, 1)',
        easeBloom: 'cubic-bezier(0.18, 0.98, 0.32, 1)',
        // 阶段 1：splash 启动页（约 0ms → 1640ms，去除冗长干等）
        splashSolidMs: 160,          // 纯鲜翠绿轻盈呼吸起势
        splashLogoMergeMs: 540,      // 守护弧 + 餐碗弧旋合 → 双叶嫩芽舒展 → 暖金微光点亮
        splashWordmarkMs: 420,       // Logo 左移 + 品牌字柔边揭示
        splashRestMs: 520,           // 居中舒展定格
        // 阶段 2：splash → login 转场（约 620ms）
        logoFlyMs: 420,              // Logo 共享元素斜飞缩小至左上角
        cardEnterDelayMs: 90,        // 白色卡片延迟起步
        cardEnterMs: 440,            // 白色卡片自然阻尼上滑
        loginTitleDelayMs: 210,      // Welcome Back 左→右柔边揭示起点
        loginTitleMs: 380,
        loginSubtitleDelayMs: 320,
        // 阶段 3：login ↔ signup 原地变形（约 440ms，轻快丝滑）
        morphMs: 440,
        titleOutMs: 105,             // 旧标题快擦留白（0% → 24%）
        btnHollowOutMs: 130,         // 按钮旧文案淡出（0% → 30%）
        btnHollowSwapMs: 205,        // 空白中段替换文案（~47%）
        btnHollowInDelayMs: 255,     // 新文案开始淡入（58% → 100%）
        btnHollowInMs: 185,
        titleInDelayMs: 215,         // 新标题开始揭示（49% → 100%）
        titleInMs: 225,
        signupLineStaggerMs: 42,     // 三行注册大标题行间错峰
        // 共享元素缩放比例
        logoDockedScale: 0.66,
    };

    const state = {
        current: 'splash', // 'splash' | 'login' | 'signup'
        runId: 0,
        timers: [],
        activeAnims: [],
        bootFinished: false,
        bootShouldOpenGate: false,
        isManualReplay: false,
    };

    function prefersReducedMotion() {
        return Boolean(
            global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches
        );
    }

    function getEl(id) {
        return document.getElementById(id);
    }

    function getStage() {
        return getEl('fg-auth-stage');
    }

    function getOverlay() {
        return getEl('auth-modal');
    }

    function clearPending() {
        state.timers.forEach((t) => clearTimeout(t));
        state.timers = [];
        state.activeAnims.forEach((a) => {
            try { a.cancel(); } catch (_) {}
        });
        state.activeAnims = [];
    }

    function schedule(fn, delayMs, runId) {
        const id = setTimeout(() => {
            if (state.runId !== runId) return;
            fn();
        }, delayMs);
        state.timers.push(id);
        return id;
    }

    function trackAnim(anim) {
        if (anim) state.activeAnims.push(anim);
        return anim;
    }

    function animateMaskReveal(el, direction, durationMs, delayMs = 0) {
        if (!el) return null;
        el.classList.remove('fg-soft-mask-ltr', 'fg-soft-mask-rtl');
        if (prefersReducedMotion()) {
            el.style.opacity = '1';
            el.style.webkitMaskPosition = '';
            el.style.maskPosition = '';
            return null;
        }
        const isLtr = direction !== 'rtl';
        el.classList.add(isLtr ? 'fg-soft-mask-ltr' : 'fg-soft-mask-rtl');
        el.style.opacity = '1';
        const fromPos = isLtr ? '100% 0' : '0% 0';
        const toPos = isLtr ? '0% 0' : '100% 0';
        const fromX = isLtr ? -8 : 8;
        const anim = trackAnim(
            el.animate(
                [
                    { maskPosition: fromPos, webkitMaskPosition: fromPos, opacity: 0.15, transform: `translate3d(${fromX}px, 0, 0)` },
                    { maskPosition: toPos, webkitMaskPosition: toPos, opacity: 1, transform: 'translate3d(0, 0, 0)' },
                ],
                {
                    duration: durationMs,
                    delay: delayMs,
                    easing: AUTH_STAGE_CONFIG.ease,
                    fill: 'both',
                }
            )
        );
        anim.onfinish = () => {
            el.classList.remove('fg-soft-mask-ltr', 'fg-soft-mask-rtl');
            el.style.opacity = '1';
            el.style.transform = 'none';
        };
        return anim;
    }

    function animateMaskErase(el, direction, durationMs, delayMs = 0) {
        if (!el) return null;
        el.classList.remove('fg-soft-mask-ltr', 'fg-soft-mask-rtl');
        if (prefersReducedMotion()) {
            el.style.opacity = '0';
            return null;
        }
        const isRtlErase = direction === 'rtl';
        el.classList.add(isRtlErase ? 'fg-soft-mask-ltr' : 'fg-soft-mask-rtl');
        const fromPos = isRtlErase ? '0% 0' : '100% 0';
        const toPos = isRtlErase ? '100% 0' : '0% 0';
        const toX = isRtlErase ? -10 : 10;
        const anim = trackAnim(
            el.animate(
                [
                    { maskPosition: fromPos, webkitMaskPosition: fromPos, opacity: 1, transform: 'translate3d(0, 0, 0)' },
                    { maskPosition: toPos, webkitMaskPosition: toPos, opacity: 0, transform: `translate3d(${toX}px, 0, 0)` },
                ],
                {
                    duration: durationMs,
                    delay: delayMs,
                    easing: AUTH_STAGE_CONFIG.easeFast,
                    fill: 'both',
                }
            )
        );
        anim.onfinish = () => {
            el.classList.remove('fg-soft-mask-ltr', 'fg-soft-mask-rtl');
            el.style.opacity = '0';
        };
        return anim;
    }

    function setHeadlineVisibility(mode) {
        const loginGroup = getEl('fg-headline-login');
        const signupGroup = getEl('fg-headline-signup');
        const loginTitle = getEl('fg-login-title');
        const loginSub = getEl('fg-login-subtitle');
        const signupLines = [
            getEl('fg-signup-line-1'),
            getEl('fg-signup-line-2'),
            getEl('fg-signup-line-3'),
        ];

        if (mode === 'login') {
            if (loginGroup) loginGroup.style.opacity = '1';
            if (signupGroup) signupGroup.style.opacity = '0';
            if (loginTitle) loginTitle.style.opacity = '1';
            if (loginSub) loginSub.style.opacity = '1';
            signupLines.forEach((l) => { if (l) l.style.opacity = '0'; });
        } else if (mode === 'signup') {
            if (loginGroup) loginGroup.style.opacity = '0';
            if (signupGroup) signupGroup.style.opacity = '1';
            if (loginTitle) loginTitle.style.opacity = '0';
            if (loginSub) loginSub.style.opacity = '0';
            signupLines.forEach((l) => { if (l) l.style.opacity = '1'; });
        } else {
            if (loginGroup) loginGroup.style.opacity = '0';
            if (signupGroup) signupGroup.style.opacity = '0';
        }
    }

    function updateModeText(mode) {
        const t = (key, fallback) => (global.i18n ? global.i18n.t(key) : fallback);
        const submitLabel = getEl('auth-submit-label');
        const switchText = getEl('fg-switch-prompt-text');
        const switchLink = getEl('fg-switch-prompt-link');
        const passwordInput = getEl('auth-password');

        const isSignup = mode === 'signup';
        if (submitLabel) {
            submitLabel.textContent = isSignup
                ? t('auth.stage_create_account', '创建账号')
                : t('auth.stage_log_in', '登录');
        }
        if (switchText) {
            switchText.textContent = isSignup
                ? t('auth.stage_have_account', '已有账号？')
                : t('auth.stage_new_here', '新朋友？');
        }
        if (switchLink) {
            switchLink.textContent = isSignup
                ? t('auth.stage_log_in', '立即登录')
                : t('auth.stage_sign_up', '立即注册');
        }
        if (passwordInput) {
            passwordInput.autocomplete = isSignup ? 'new-password' : 'current-password';
        }
    }

    function hollowCrossSwapText(targetMode, runId) {
        const submitLabel = getEl('auth-submit-label');
        const footerSwitch = getEl('fg-footer-switch');

        if (prefersReducedMotion()) {
            updateModeText(targetMode);
            return;
        }

        [submitLabel, footerSwitch].forEach((el) => {
            if (!el) return;
            trackAnim(
                el.animate(
                    [{ opacity: 1, transform: 'translateY(0)' }, { opacity: 0, transform: 'translateY(-2px)' }],
                    { duration: AUTH_STAGE_CONFIG.btnHollowOutMs, easing: 'ease-out', fill: 'forwards' }
                )
            );
        });

        schedule(() => {
            updateModeText(targetMode);
        }, AUTH_STAGE_CONFIG.btnHollowSwapMs, runId);

        schedule(() => {
            [submitLabel, footerSwitch].forEach((el) => {
                if (!el) return;
                const anim = trackAnim(
                    el.animate(
                        [{ opacity: 0, transform: 'translateY(3px)' }, { opacity: 1, transform: 'translateY(0)' }],
                        { duration: AUTH_STAGE_CONFIG.btnHollowInMs, easing: AUTH_STAGE_CONFIG.ease, fill: 'forwards' }
                    )
                );
                anim.onfinish = () => {
                    el.style.opacity = '1';
                    el.style.transform = 'none';
                };
            });
        }, AUTH_STAGE_CONFIG.btnHollowInDelayMs, runId);
    }

    function lockScroll(locked) {
        const val = locked ? 'hidden' : '';
        document.documentElement.style.overflow = val;
        document.body.style.overflow = val;
    }

    function syncAccessibility(mode) {
        const backBtn = getEl('fg-back-btn');
        const loginGroup = getEl('fg-headline-login');
        const signupGroup = getEl('fg-headline-signup');
        const isSignup = mode === 'signup';
        const isLogin = mode === 'login';
        if (backBtn) {
            backBtn.setAttribute('aria-hidden', String(!isSignup));
            backBtn.tabIndex = isSignup ? 0 : -1;
        }
        if (loginGroup) loginGroup.setAttribute('aria-hidden', String(!isLogin));
        if (signupGroup) signupGroup.setAttribute('aria-hidden', String(!isSignup));
    }

    function ensureLogoPartsVisible() {
        ['fg-logo-piece-a', 'fg-logo-piece-b', 'fg-logo-sprout', 'fg-logo-spark'].forEach((id) => {
            const el = getEl(id);
            if (el) {
                el.style.opacity = '1';
                el.style.transform = '';
            }
        });
        const brandMark = getEl('fg-brand-mark');
        if (brandMark) brandMark.style.transform = '';
        const wordmark = getEl('fg-brand-wordmark');
        if (wordmark) {
            wordmark.classList.remove('fg-soft-mask-ltr', 'fg-soft-mask-rtl');
            wordmark.style.maxWidth = '240px';
            wordmark.style.overflow = 'visible';
            wordmark.style.opacity = '1';
            wordmark.style.transform = '';
        }
        const lockup = getEl('fg-brand-lockup');
        if (lockup) {
            lockup.style.opacity = '';
            lockup.style.transform = '';
            lockup.style.gap = '10px';
        }
    }

    function clearCardAnimationResidue() {
        const card = getEl('fg-stage-card');
        if (!card) return;
        card.style.transform = '';
        card.querySelectorAll('.fg-stagger-item').forEach((item) => {
            item.style.opacity = '';
            item.style.transform = '';
        });
    }

    // ==================== 阶段 1：Splash 启动页编排 ====================
    function playSplash(options = {}) {
        const stage = getStage();
        const overlay = getOverlay();
        if (!stage || !overlay) return;

        clearPending();
        clearCardAnimationResidue();
        const runId = ++state.runId;
        state.current = 'splash';
        state.isManualReplay = Boolean(options.manualReplay);

        overlay.classList.remove('is-fading-out');
        overlay.classList.add('is-open');
        overlay.style.display = 'flex';
        lockScroll(true);

        // 重播时先瞬时收起白卡片，杜绝卡片下沿探头残留
        stage.classList.add('is-snap-reset');
        stage.classList.remove('is-entering-login');
        stage.dataset.state = 'splash';
        void stage.offsetHeight;
        stage.classList.remove('is-snap-reset');

        setHeadlineVisibility('splash');
        syncAccessibility('splash');

        const pieceA = getEl('fg-logo-piece-a');
        const pieceB = getEl('fg-logo-piece-b');
        const sprout = getEl('fg-logo-sprout');
        const spark = getEl('fg-logo-spark');
        const brandMark = getEl('fg-brand-mark');
        const wordmark = getEl('fg-brand-wordmark');
        const lockup = getEl('fg-brand-lockup');

        if (prefersReducedMotion()) {
            ensureLogoPartsVisible();
            schedule(() => finishSplashPhase(runId), 260, runId);
            return;
        }

        // 0ms → 160ms：纯鲜翠绿轻盈呼吸起势（不设 lockup 内联 opacity，交给 CSS 状态控制）
        [pieceA, pieceB, sprout, spark].forEach((el) => {
            if (el) { el.style.opacity = '0'; el.style.transform = ''; }
        });
        if (wordmark) { wordmark.style.opacity = '0'; wordmark.style.maxWidth = '0px'; wordmark.style.overflow = 'hidden'; }
        if (lockup) { lockup.style.opacity = ''; lockup.style.transform = ''; lockup.style.gap = '0px'; }

        function runPartAnim(el, keyframes, timing) {
            if (!el) return;
            const anim = trackAnim(el.animate(keyframes, { ...timing, fill: 'both' }));
            anim.onfinish = () => {
                el.style.opacity = '1';
                el.style.transform = '';
                try { anim.cancel(); } catch (_) {}
            };
        }

        // 160ms → 700ms：餐碗守护双弧旋合 → 中心双叶嫩芽舒展绽放 → 右上暖金星芒点亮
        schedule(() => {
            runPartAnim(
                pieceA,
                [
                    { opacity: 0, transform: 'translate(-8px, -7px) rotate(-28deg) scale(0.82)' },
                    { opacity: 1, transform: 'translate(0, 0) rotate(0deg) scale(1.02)', offset: 0.8 },
                    { opacity: 1, transform: 'translate(0, 0) rotate(0deg) scale(1)' },
                ],
                { duration: 420, easing: AUTH_STAGE_CONFIG.ease }
            );
            runPartAnim(
                pieceB,
                [
                    { opacity: 0, transform: 'translate(7px, 9px) rotate(26deg) scale(0.84)' },
                    { opacity: 1, transform: 'translate(0, 0) rotate(0deg) scale(1.02)', offset: 0.8 },
                    { opacity: 1, transform: 'translate(0, 0) rotate(0deg) scale(1)' },
                ],
                { duration: 440, delay: 40, easing: AUTH_STAGE_CONFIG.ease }
            );
            runPartAnim(
                sprout,
                [
                    { opacity: 0, transform: 'translateY(8px) scale(0.58)' },
                    { opacity: 1, transform: 'translateY(-1px) scale(1.04)', offset: 0.78 },
                    { opacity: 1, transform: 'translateY(0) scale(1)' },
                ],
                { duration: 420, delay: 110, easing: AUTH_STAGE_CONFIG.easeBloom }
            );
            runPartAnim(
                spark,
                [
                    { opacity: 0, transform: 'scale(0) rotate(-38deg)' },
                    { opacity: 1, transform: 'scale(1.18) rotate(8deg)', offset: 0.72 },
                    { opacity: 1, transform: 'scale(1) rotate(0deg)' },
                ],
                { duration: 340, delay: 230, easing: AUTH_STAGE_CONFIG.ease }
            );
        }, AUTH_STAGE_CONFIG.splashSolidMs, runId);

        // 700ms → 1120ms：Logo 左移 + FoodGuardian 柔边横向裁切揭示
        const wordStart = AUTH_STAGE_CONFIG.splashSolidMs + AUTH_STAGE_CONFIG.splashLogoMergeMs;
        schedule(() => {
            if (lockup) {
                lockup.style.gap = '11px';
            }
            if (brandMark) {
                const anim = trackAnim(
                    brandMark.animate(
                        [{ transform: 'translateX(12px) scale(1.04)' }, { transform: 'translateX(0) scale(1)' }],
                        { duration: AUTH_STAGE_CONFIG.splashWordmarkMs, easing: AUTH_STAGE_CONFIG.ease, fill: 'both' }
                    )
                );
                anim.onfinish = () => {
                    brandMark.style.transform = '';
                    try { anim.cancel(); } catch (_) {}
                };
            }
            if (wordmark) {
                wordmark.style.maxWidth = '240px';
                wordmark.style.overflow = 'visible';
                animateMaskReveal(wordmark, 'ltr', AUTH_STAGE_CONFIG.splashWordmarkMs, 0);
            }
        }, wordStart, runId);

        // ~1640ms：短暂停留后进入阶段 2（或已登录直接丝滑淡出进入主应用）
        const totalSplashMs = wordStart + AUTH_STAGE_CONFIG.splashWordmarkMs + AUTH_STAGE_CONFIG.splashRestMs;
        schedule(() => {
            finishSplashPhase(runId);
        }, totalSplashMs, runId);
    }

    function finishSplashPhase(runId) {
        if (state.runId !== runId) return;
        // 如果不是手动重播，且启动数据判定不需要登录门（已登录或未启用账号系统），则平滑淡出进入主应用
        if (!state.isManualReplay && state.bootFinished && !state.bootShouldOpenGate) {
            dismissToMainApp();
            return;
        }
        // 进入阶段 2：splash → login
        transitionSplashToLogin();
    }

    // ==================== 阶段 2：splash → login 转场 ====================
    function transitionSplashToLogin() {
        const stage = getStage();
        if (!stage) return;

        clearPending();
        clearCardAnimationResidue();
        const runId = ++state.runId;
        const lockup = getEl('fg-brand-lockup');
        const card = getEl('fg-stage-card');
        const loginGroup = getEl('fg-headline-login');
        const loginTitle = getEl('fg-login-title');
        const loginSub = getEl('fg-login-subtitle');

        // 🔑 关键修复：取消旧 splash 动画后立即确保 4 个矢量部件全部保持可见
        ensureLogoPartsVisible();

        // FLIP 测量起点（居中位置）
        const firstRect = lockup ? lockup.getBoundingClientRect() : null;

        // 切换到 login 态（同时驱动流体波纹斜向淡入）
        state.current = 'login';
        global.authMode = 'login';
        updateModeText('login');
        syncAccessibility('login');
        stage.classList.add('is-entering-login');
        stage.dataset.state = 'login';

        if (typeof global.syncAuthStageChrome === 'function') {
            global.syncAuthStageChrome();
        }

        if (prefersReducedMotion()) {
            setHeadlineVisibility('login');
            stage.classList.remove('is-entering-login');
            return;
        }

        // 1) Logo 共享元素 FLIP 飞移到左上角槽位（完成后清除 WAAPI 残影，交回 CSS 控态）
        if (lockup && firstRect) {
            const lastRect = lockup.getBoundingClientRect();
            const dx = firstRect.left - lastRect.left;
            const dy = firstRect.top - lastRect.top;
            const anim = trackAnim(
                lockup.animate(
                    [
                        { transform: `translate3d(${dx}px, ${dy}px, 0) scale(1)` },
                        { transform: `translate3d(0, 0, 0) scale(${AUTH_STAGE_CONFIG.logoDockedScale})` },
                    ],
                    { duration: AUTH_STAGE_CONFIG.logoFlyMs, easing: AUTH_STAGE_CONFIG.ease, fill: 'both' }
                )
            );
            anim.onfinish = () => {
                lockup.style.transform = '';
                try { anim.cancel(); } catch (_) {}
            };
        }

        // 2) 白色卡片延迟 90ms 上滑 + 表单轻微错峰渐显（完成后立即清理 WAAPI 填充，防止重播探头与点击拦截）
        if (card) {
            const cardAnim = trackAnim(
                card.animate(
                    [
                        { transform: 'translate3d(0, 102%, 0)' },
                        { transform: 'translate3d(0, 0, 0)' },
                    ],
                    {
                        duration: AUTH_STAGE_CONFIG.cardEnterMs,
                        delay: AUTH_STAGE_CONFIG.cardEnterDelayMs,
                        easing: AUTH_STAGE_CONFIG.ease,
                        fill: 'both',
                    }
                )
            );
            cardAnim.onfinish = () => {
                card.style.transform = '';
                try { cardAnim.cancel(); } catch (_) {}
            };

            const staggers = card.querySelectorAll('.fg-stagger-item');
            staggers.forEach((item, idx) => {
                const sAnim = trackAnim(
                    item.animate(
                        [
                            { opacity: 0, transform: 'translate3d(0, 14px, 0)' },
                            { opacity: 1, transform: 'translate3d(0, 0, 0)' },
                        ],
                        {
                            duration: 340,
                            delay: AUTH_STAGE_CONFIG.cardEnterDelayMs + 90 + idx * 35,
                            easing: AUTH_STAGE_CONFIG.ease,
                            fill: 'both',
                        }
                    )
                );
                sAnim.onfinish = () => {
                    item.style.opacity = '';
                    item.style.transform = '';
                    try { sAnim.cancel(); } catch (_) {}
                };
            });
        }

        // 3) 标题左→右柔边遮罩揭示 + 副标题淡入
        if (loginGroup) loginGroup.style.opacity = '1';
        if (loginTitle) loginTitle.style.opacity = '0';
        if (loginSub) loginSub.style.opacity = '0';

        schedule(() => {
            animateMaskReveal(loginTitle, 'ltr', AUTH_STAGE_CONFIG.loginTitleMs, 0);
        }, AUTH_STAGE_CONFIG.loginTitleDelayMs, runId);

        schedule(() => {
            if (loginSub) {
                const anim = trackAnim(
                    loginSub.animate(
                        [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'translateY(0)' }],
                        { duration: 280, easing: AUTH_STAGE_CONFIG.ease, fill: 'forwards' }
                    )
                );
                anim.onfinish = () => {
                    loginSub.style.opacity = '1';
                    loginSub.style.transform = 'none';
                    try { anim.cancel(); } catch (_) {}
                };
            }
        }, AUTH_STAGE_CONFIG.loginSubtitleDelayMs, runId);

        schedule(() => {
            stage.classList.remove('is-entering-login');
            setHeadlineVisibility('login');
        }, AUTH_STAGE_CONFIG.loginSubtitleDelayMs + 320, runId);
    }

    // ==================== 阶段 3：login ↔ signup 原地变形 ====================
    function morphTo(targetMode, options = {}) {
        const normalized = targetMode === 'register' || targetMode === 'signup' ? 'signup' : 'login';
        const stage = getStage();
        if (!stage) return;

        // 若从 splash 直接切目标态或要求瞬间切换（无动画）
        if (options.instant || state.current === 'splash') {
            clearPending();
            clearCardAnimationResidue();
            ensureLogoPartsVisible();
            state.runId++;
            state.current = normalized;
            global.authMode = normalized === 'signup' ? 'register' : 'login';
            stage.classList.remove('is-entering-login');
            stage.dataset.state = normalized;
            updateModeText(normalized);
            setHeadlineVisibility(normalized);
            syncAccessibility(normalized);
            return;
        }

        if (state.current === normalized) {
            updateModeText(normalized);
            syncAccessibility(normalized);
            return;
        }

        clearPending();
        clearCardAnimationResidue();
        ensureLogoPartsVisible();
        const runId = ++state.runId;
        const goingToSignup = normalized === 'signup';
        state.current = normalized;
        global.authMode = goingToSignup ? 'register' : 'login';
        syncAccessibility(normalized);

        const loginGroup = getEl('fg-headline-login');
        const signupGroup = getEl('fg-headline-signup');
        const loginTitle = getEl('fg-login-title');
        const loginSub = getEl('fg-login-subtitle');
        const signupLines = [
            getEl('fg-signup-line-1'),
            getEl('fg-signup-line-2'),
            getEl('fg-signup-line-3'),
        ];

        // 清理报错信息（不影响原输入框里已填好的用户名与密码！）
        const errEl = getEl('auth-error');
        if (errEl) errEl.textContent = '';

        // 1) 同步驱动 CSS 状态（波纹色温/视差 + 白卡 61%↔71% + 确认密码/忘记密码高度插值 + 按钮色值）
        stage.classList.remove('is-entering-login');
        stage.dataset.state = normalized;

        // 2) 按钮 & 底部文案中空交叉切换（杜绝文字叠影）
        hollowCrossSwapText(normalized, runId);

        if (prefersReducedMotion()) {
            setHeadlineVisibility(normalized);
            return;
        }

        if (goingToSignup) {
            // ── login → signup ──
            // 0%→25%：旧标题与副标题快速向右向左擦除清空，留出呼吸留白
            animateMaskErase(loginTitle, 'rtl', AUTH_STAGE_CONFIG.titleOutMs, 0);
            if (loginSub) {
                trackAnim(
                    loginSub.animate([{ opacity: 1 }, { opacity: 0 }], {
                        duration: 95,
                        easing: 'ease-out',
                        fill: 'forwards',
                    })
                );
            }
            schedule(() => {
                if (loginGroup) loginGroup.style.opacity = '0';
                if (signupGroup) signupGroup.style.opacity = '1';
                signupLines.forEach((l) => { if (l) l.style.opacity = '0'; });
            }, AUTH_STAGE_CONFIG.titleOutMs + 10, runId);

            // 50%→100%：三行大标题从左向右柔边遮罩 + 行间错峰揭示
            schedule(() => {
                signupLines.forEach((line, idx) => {
                    animateMaskReveal(
                        line,
                        'ltr',
                        AUTH_STAGE_CONFIG.titleInMs,
                        idx * AUTH_STAGE_CONFIG.signupLineStaggerMs
                    );
                });
            }, AUTH_STAGE_CONFIG.titleInDelayMs, runId);
        } else {
            // ── signup → login（反向空间方向感！）──
            // 0%→25%：三行注册大标题从右向左快速擦除（底部行先收）
            [...signupLines].reverse().forEach((line, idx) => {
                animateMaskErase(line, 'rtl', AUTH_STAGE_CONFIG.titleOutMs, idx * 18);
            });
            schedule(() => {
                if (signupGroup) signupGroup.style.opacity = '0';
                if (loginGroup) loginGroup.style.opacity = '1';
                if (loginTitle) loginTitle.style.opacity = '0';
                if (loginSub) loginSub.style.opacity = '0';
            }, AUTH_STAGE_CONFIG.titleOutMs + 40, runId);

            // 50%→100%：Welcome Back 采用「右→左」柔边遮罩揭示（先显现右侧再向左扫开）
            schedule(() => {
                animateMaskReveal(loginTitle, 'rtl', AUTH_STAGE_CONFIG.titleInMs + 40, 0);
                if (loginSub) {
                    const anim = trackAnim(
                        loginSub.animate(
                            [{ opacity: 0, transform: 'translateX(6px)' }, { opacity: 1, transform: 'translateX(0)' }],
                            { duration: 220, delay: 90, easing: AUTH_STAGE_CONFIG.ease, fill: 'forwards' }
                        )
                    );
                    anim.onfinish = () => {
                        loginSub.style.opacity = '1';
                        loginSub.style.transform = 'none';
                    };
                }
            }, AUTH_STAGE_CONFIG.titleInDelayMs, runId);
        }
    }

    function dismissToMainApp() {
        const overlay = getOverlay();
        if (!overlay) return;
        clearPending();
        state.runId++;
        overlay.classList.add('is-fading-out');
        setTimeout(() => {
            overlay.classList.remove('is-open', 'is-fading-out');
            overlay.style.display = 'none';
            lockScroll(false);
        }, 420);
    }

    function notifyBootReady(shouldOpenAuthGate) {
        state.bootFinished = true;
        state.bootShouldOpenGate = Boolean(shouldOpenAuthGate);
        const overlay = getOverlay();
        if (!overlay) return;
        // 若慢网场景下 splash 已先落入 login，而后端最终确认用户已登录，则自动丝滑淡出进入主应用
        if (!shouldOpenAuthGate && !state.isManualReplay && state.current !== 'splash') {
            dismissToMainApp();
            return;
        }
        // 如果当前不在 splash（比如已被兜底关闭），且需要打开登录门，则直接展示登录态
        if (shouldOpenAuthGate && overlay.style.display === 'none') {
            overlay.classList.remove('is-fading-out');
            overlay.classList.add('is-open');
            overlay.style.display = 'flex';
            document.body.style.overflow = 'hidden';
            morphTo('login', { instant: true });
        }
    }

    function replaySplash() {
        // 彩蛋：随时原地重播完整 splash → login 动效
        const formView = getEl('auth-form-view');
        const loggedView = getEl('auth-logged-view');
        const recView = getEl('auth-recovery-view');
        const delView = getEl('auth-delete-view');
        if (formView) formView.style.display = 'flex';
        if (loggedView) loggedView.style.display = 'none';
        if (recView) recView.style.display = 'none';
        if (delView) delView.style.display = 'none';
        playSplash({ manualReplay: true });
    }

    function toggleMode() {
        morphTo(state.current === 'signup' ? 'login' : 'signup');
    }

    function bindDoubleClickReplay() {
        const header = getEl('fg-stage-header');
        const bg = getEl('fg-stage-bg');
        const handler = (e) => {
            if (e.target && e.target.closest('button, input, a')) return;
            replaySplash();
        };
        if (header) header.addEventListener('dblclick', handler);
        if (bg) bg.addEventListener('dblclick', handler);

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                const overlay = getOverlay();
                if (overlay && overlay.classList.contains('is-open') && typeof global.tryCloseAuthModal === 'function') {
                    global.tryCloseAuthModal();
                }
            }
        });
    }

    document.addEventListener('DOMContentLoaded', () => {
        bindDoubleClickReplay();
        // 首次打开即启动阶段 1 splash 动画（替代旧 #app-loading 条）
        playSplash({ manualReplay: false });
    });

    global.AUTH_STAGE_CONFIG = AUTH_STAGE_CONFIG;
    global.AuthStage = {
        getState: () => state.current,
        playSplash,
        transitionSplashToLogin,
        morphTo,
        toggleMode,
        replaySplash,
        dismissToMainApp,
        notifyBootReady,
        updateModeText,
    };
})(window);

/* ==========================================================================
   FoodGuardian AI · Apple Precision Optical Motion Engine & 4 Easter Eggs
   1) Damped, zero-bounce optical page transitions (300-360ms)
   2) Razor-thin chromatic light sweep along the top optical edge
   3) Liquid damped TabBar indicator (desktop sidebar + mobile bar)
   4) Rolling tabular eco numbers + 4 hidden Easter eggs
   ========================================================================== */
(function (global) {
    'use strict';

    const PAGE_ORDER = ['home', 'recipes', 'nutrition', 'chat', 'voice', 'fridge', 'shopping'];
    const MOTION_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
    // 切页流光专用缓动：轻微加速再柔和收束，让光带真正“横穿”屏幕而不是瞬间闪现
    const SWEEP_EASE = 'cubic-bezier(0.35, 0.04, 0.22, 1)';

    const TRIVIA_FACTS = {
        'zh-CN': [
            '每少浪费 1 碗米饭（约 150g），相当于节约了约 75 升农业灌溉用水。',
            '把西红柿蒂朝下放阴凉通风处，比放进冰箱冷藏更能保持风味且延缓变软。',
            '绿叶蔬菜装袋前用厨房纸吸干表面水珠，冰箱保鲜期可轻松延长 3–4 天。',
            '西兰花的菜茎部分维生素 C 与膳食纤维含量不输花球，切薄片清炒一样脆嫩。',
            '香蕉与苹果分开存放，可避免苹果释放的乙烯气体让香蕉提前发黑。',
            '土豆与一个苹果同放纸袋中，苹果释放的少量乙烯反而能抑制土豆发芽。',
            '全球约 1/3 的食物在到达餐桌前后被浪费，家庭端精准控量是最直接的减碳方式。',
            '鸡蛋大头朝上竖放进冷藏中层（而非冰箱门架），能减少晃动并让气室托住蛋黄更保鲜。',
            '略微发蔫的胡萝卜或芹菜泡入冰水 15 分钟，细胞重新吸水即可恢复爽脆口感。',
            '冷冻肉类提前一晚移至冷藏室缓慢解冻，能减少肌汁流失，营养与嫩度更好。',
            'WHO 建议成年人每日蔬果合计不少于 400g，深色蔬菜占蔬菜总量一半以上更佳。',
            '按超市动线列采购清单并提前盘点冰箱库存，可使家庭冲动浪费降低约 25%。',
        ],
        'en-US': [
            'Saving just one bowl of rice (~150g) prevents roughly 75 liters of agricultural water waste.',
            'Storing ripe tomatoes stem-side down at cool room temperature preserves flavor better than the fridge.',
            'Wrapping washed leafy greens with a dry paper towel extends crispness by 3–4 days.',
            'Broccoli stems rival the florets in vitamin C and fiber—peel and slice thin for stir-fries.',
            'Keep bananas away from apples so ethylene gas does not ripen bananas prematurely.',
            'Storing a single apple with potatoes in a paper bag actually helps slow down potato sprouting.',
            'Roughly one-third of food produced worldwide is lost or wasted; portion planning cuts carbon directly.',
            'Keep eggs on an inner fridge shelf rather than the door to avoid temperature swings.',
            'Wilted carrots or celery revive their crunch after a 15-minute bath in ice-cold water.',
            'Thawing frozen meat overnight in the fridge minimizes moisture loss and keeps texture tender.',
            'WHO recommends at least 400g of fruits and vegetables daily for adults.',
            'Checking fridge inventory before shopping reduces household food waste by around 25%.',
        ],
    };

    let currentPageName = 'home';
    let transitionRunId = 0;
    let activePageAnims = [];
    let activeAnimatedNodes = [];
    let triviaIndex = 0;
    let logoTapCount = 0;
    let logoTapTimer = null;
    let logoHoldTimer = null;
    const rollingValues = new Map();

    function prefersReducedMotion() {
        return Boolean(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }

    function isEn() {
        return Boolean(global.i18n && global.i18n.getCurrentLanguage() === 'en-US');
    }

    function cleanupActiveTransitions() {
        activePageAnims.forEach((anim) => {
            try { anim.cancel(); } catch (_) {}
        });
        activePageAnims = [];
        activeAnimatedNodes.forEach((node) => {
            if (!node || !node.style) return;
            node.style.opacity = '';
            node.style.transform = '';
            node.style.clipPath = '';
            node.style.webkitClipPath = '';
            node.style.filter = '';
        });
        activeAnimatedNodes = [];
    }

    function runTrackedAnim(el, keyframes, options, runId) {
        if (!el || typeof el.animate !== 'function') return null;
        activeAnimatedNodes.push(el);
        const anim = el.animate(keyframes, { ...options, fill: 'both' });
        activePageAnims.push(anim);
        anim.onfinish = () => {
            if (transitionRunId === runId) {
                el.style.opacity = '';
                el.style.transform = '';
                el.style.clipPath = '';
                el.style.webkitClipPath = '';
                el.style.filter = '';
                try { anim.cancel(); } catch (_) {}
            }
        };
        return anim;
    }

    // ==================== 1. 液态阻尼导航指示器 ====================
    function ensureTabIndicator() {
        const nav = document.querySelector('.tab-bar');
        if (!nav) return null;
        let indicator = nav.querySelector('.fg-tab-indicator');
        if (!indicator) {
            indicator = document.createElement('div');
            indicator.className = 'fg-tab-indicator';
            indicator.setAttribute('aria-hidden', 'true');
            nav.insertBefore(indicator, nav.firstChild);
            nav.classList.add('has-fluid-indicator');
        }
        return indicator;
    }

    function syncTabIndicator(instant = false) {
        const nav = document.querySelector('.tab-bar');
        if (!nav) return;
        const indicator = ensureTabIndicator();
        const activeBtn = nav.querySelector('.tab-item.active');
        if (!indicator || !activeBtn) return;

        const x = activeBtn.offsetLeft;
        const y = activeBtn.offsetTop;
        const w = activeBtn.offsetWidth;
        const h = activeBtn.offsetHeight;
        if (!w || !h) return;

        if (instant || prefersReducedMotion()) {
            const prevTransition = indicator.style.transition;
            indicator.style.transition = 'none';
            indicator.style.width = `${w}px`;
            indicator.style.height = `${h}px`;
            indicator.style.transform = `translate3d(${x}px, ${y}px, 0)`;
            indicator.style.opacity = '1';
            void indicator.offsetHeight;
            indicator.style.transition = prevTransition;
        } else {
            indicator.style.width = `${w}px`;
            indicator.style.height = `${h}px`;
            indicator.style.transform = `translate3d(${x}px, ${y}px, 0)`;
            indicator.style.opacity = '1';
        }
    }

    // ==================== 2. 极简光学顶栏微光扫掠（替代杂乱飞线与波浪色块） ====================
    function playFluidColorCurtain(direction, runId) {
        const forward = direction >= 0;
        const shimmer = document.querySelector('#fg-page-curtain .fg-curtain-shimmer');
        if (!shimmer || typeof shimmer.animate !== 'function') return;
        const from = forward ? '-115%' : '260%';
        const mid = forward ? '52%' : '56%';
        const to = forward ? '260%' : '-115%';
        runTrackedAnim(
            shimmer,
            [
                { opacity: 0, transform: `translate3d(${from}, 0, 0)` },
                { opacity: 0.88, transform: `translate3d(${mid}, 0, 0)`, offset: 0.44 },
                { opacity: 0, transform: `translate3d(${to}, 0, 0)` },
            ],
            { duration: 420, easing: SWEEP_EASE },
            runId
        );
    }

    // 语音页专属：克制的 1px 同心光学声环
    function launchVoiceWaveRings(pageEl) {
        if (prefersReducedMotion()) return;
        const anchor = pageEl.querySelector('.voice-btn, .voice-record-btn, .card') || pageEl;
        const rect = anchor.getBoundingClientRect();
        const cx = rect.width > 0 ? rect.left + rect.width * 0.5 : window.innerWidth * 0.5;
        const cy = rect.height > 0 ? Math.min(rect.top + rect.height * 0.38, window.innerHeight * 0.45) : window.innerHeight * 0.34;

        [0, 95].forEach((delay, idx) => {
            const ring = document.createElement('div');
            ring.className = 'fg-voice-wave-ring';
            ring.style.left = `${cx}px`;
            ring.style.top = `${cy}px`;
            document.body.appendChild(ring);
            const anim = ring.animate(
                [
                    { opacity: 0.5 - idx * 0.14, transform: 'scale(0.65)' },
                    { opacity: 0, transform: `scale(${2.1 + idx * 0.35})` },
                ],
                { duration: 480, delay, easing: MOTION_EASE, fill: 'both' }
            );
            anim.onfinish = () => {
                if (ring.parentNode) ring.parentNode.removeChild(ring);
            };
        });
    }

    // ==================== 3. 7 页克制精密光学转场（300-360ms，零卡通弹跳） ====================
    function getVisibleMotionTargets(pageEl, maxCount = 6) {
        const candidates = pageEl.querySelectorAll(
            ':scope > .fg-status-bar, :scope > .welcome-banner, :scope > .tags-container, :scope > .guided-panel, :scope > .card, :scope > .chat-container, :scope > .voice-container, :scope > div > .card'
        );
        const visible = [];
        for (const el of candidates) {
            if (visible.length >= maxCount) break;
            if (getComputedStyle(el).display === 'none') continue;
            visible.push(el);
        }
        return visible;
    }

    function animatePageTransition(nextPageName) {
        const prevPageName = currentPageName;
        const pageEl = document.getElementById(`page-${nextPageName}`);
        if (prevPageName === nextPageName && pageEl && pageEl.classList.contains('active')) {
            requestAnimationFrame(() => syncTabIndicator(false));
            return;
        }
        const prevIdx = PAGE_ORDER.indexOf(prevPageName);
        const nextIdx = PAGE_ORDER.indexOf(nextPageName);
        const direction = (prevIdx === -1 || nextIdx === -1 || nextIdx >= prevIdx) ? 1 : -1;
        currentPageName = nextPageName;

        document.body.setAttribute('data-page', nextPageName);
        requestAnimationFrame(() => syncTabIndicator(false));

        cleanupActiveTransitions();
        const runId = ++transitionRunId;

        if (prefersReducedMotion() || !pageEl) return;

        // 顶栏下方 2px 光学折射扫光
        playFluidColorCurtain(direction, runId);

        const items = getVisibleMotionTargets(pageEl, 5);

        switch (nextPageName) {
            case 'home':
                runTrackedAnim(
                    pageEl,
                    [
                        { opacity: 0, transform: 'translate3d(0, 10px, 0) scale(0.985)' },
                        { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
                    ],
                    { duration: 320, easing: MOTION_EASE },
                    runId
                );
                items.forEach((el, idx) => {
                    runTrackedAnim(
                        el,
                        [
                            { opacity: 0, transform: 'translate3d(0, 12px, 0)' },
                            { opacity: 1, transform: 'translate3d(0, 0, 0)' },
                        ],
                        { duration: 300, delay: idx * 32, easing: MOTION_EASE },
                        runId
                    );
                });
                break;

            case 'recipes':
                runTrackedAnim(
                    pageEl,
                    [
                        { opacity: 0, transform: `translate3d(${direction * 14}px, 6px, 0)` },
                        { opacity: 1, transform: 'translate3d(0, 0, 0)' },
                    ],
                    { duration: 330, easing: MOTION_EASE },
                    runId
                );
                items.forEach((el, idx) => {
                    runTrackedAnim(
                        el,
                        [
                            { opacity: 0, transform: `translate3d(${direction * 12}px, 8px, 0)` },
                            { opacity: 1, transform: 'translate3d(0, 0, 0)' },
                        ],
                        { duration: 310, delay: idx * 34, easing: MOTION_EASE },
                        runId
                    );
                });
                break;

            case 'nutrition':
                runTrackedAnim(
                    pageEl,
                    [
                        { opacity: 0, transform: `translate3d(${direction * 14}px, 0, 0) scale(0.988)` },
                        { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
                    ],
                    { duration: 320, easing: MOTION_EASE },
                    runId
                );
                items.forEach((el, idx) => {
                    runTrackedAnim(
                        el,
                        [
                            { opacity: 0, transform: 'translate3d(0, 10px, 0)' },
                            { opacity: 1, transform: 'translate3d(0, 0, 0)' },
                        ],
                        { duration: 300, delay: idx * 28, easing: MOTION_EASE },
                        runId
                    );
                });
                break;

            case 'chat':
                runTrackedAnim(
                    pageEl,
                    [
                        { opacity: 0, transform: 'translate3d(0, 14px, 0)' },
                        { opacity: 1, transform: 'translate3d(0, 0, 0)' },
                    ],
                    { duration: 310, easing: MOTION_EASE },
                    runId
                );
                items.forEach((el, idx) => {
                    runTrackedAnim(
                        el,
                        [
                            { opacity: 0, transform: 'translate3d(0, 12px, 0)' },
                            { opacity: 1, transform: 'translate3d(0, 0, 0)' },
                        ],
                        { duration: 300, delay: idx * 36, easing: MOTION_EASE },
                        runId
                    );
                });
                break;

            case 'voice':
                runTrackedAnim(
                    pageEl,
                    [
                        { opacity: 0, transform: 'scale(0.978) translate3d(0, 8px, 0)' },
                        { opacity: 1, transform: 'scale(1) translate3d(0, 0, 0)' },
                    ],
                    { duration: 330, easing: MOTION_EASE },
                    runId
                );
                requestAnimationFrame(() => launchVoiceWaveRings(pageEl));
                break;

            case 'fridge':
                runTrackedAnim(
                    pageEl,
                    [
                        { opacity: 0, transform: `translate3d(${direction * 18}px, 0, 0)` },
                        { opacity: 1, transform: 'translate3d(0, 0, 0)' },
                    ],
                    { duration: 320, easing: MOTION_EASE },
                    runId
                );
                items.forEach((el, idx) => {
                    runTrackedAnim(
                        el,
                        [
                            { opacity: 0, transform: `translate3d(${direction * 14}px, 0, 0)` },
                            { opacity: 1, transform: 'translate3d(0, 0, 0)' },
                        ],
                        { duration: 300, delay: idx * 30, easing: MOTION_EASE },
                        runId
                    );
                });
                break;

            case 'shopping':
                runTrackedAnim(
                    pageEl,
                    [
                        { opacity: 0, transform: 'translate3d(0, 12px, 0)' },
                        { opacity: 1, transform: 'translate3d(0, 0, 0)' },
                    ],
                    { duration: 320, easing: MOTION_EASE },
                    runId
                );
                items.forEach((el, idx) => {
                    runTrackedAnim(
                        el,
                        [
                            { opacity: 0, transform: 'translate3d(0, 16px, 0) scale(0.98)' },
                            { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
                        ],
                        { duration: 330, delay: idx * 38, easing: MOTION_EASE },
                        runId
                    );
                });
                break;

            default:
                runTrackedAnim(
                    pageEl,
                    [
                        { opacity: 0, transform: `translate3d(${direction * 12}px, 6px, 0)` },
                        { opacity: 1, transform: 'translate3d(0, 0, 0)' },
                    ],
                    { duration: 300, easing: MOTION_EASE },
                    runId
                );
        }
    }

    // ==================== 4. 环保数字平滑滚动计数 ====================
    function animateCounter(elId, targetValue, unit) {
        const el = document.getElementById(elId);
        if (!el) return;
        const target = Number(targetValue) || 0;
        const prev = rollingValues.has(elId) ? rollingValues.get(elId) : target;
        rollingValues.set(elId, target);

        const formatVal = (v) => {
            const rounded = Math.abs(target % 1) > 0.001 ? Number(v.toFixed(1)) : Math.round(v);
            return `${rounded} ${unit}`;
        };

        if (prefersReducedMotion() || Math.abs(target - prev) < 0.01) {
            el.textContent = formatVal(target);
            return;
        }

        const startTs = performance.now();
        const duration = 500;
        function tick(now) {
            const p = Math.min(1, (now - startTs) / duration);
            const eased = 1 - Math.pow(1 - p, 3);
            el.textContent = formatVal(prev + (target - prev) * eased);
            if (p < 1) {
                requestAnimationFrame(tick);
            } else {
                el.textContent = formatVal(target);
            }
        }
        requestAnimationFrame(tick);
    }

    // ==================== 5. 彩蛋①：Logo 5 连击几何嫩叶 & 暖金星芒粒子雨 ====================
    function launchGeometricParticles(originX, originY) {
        if (prefersReducedMotion()) return;
        const canvas = document.createElement('canvas');
        canvas.className = 'fg-easter-canvas';
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const W = window.innerWidth;
        const H = window.innerHeight;
        canvas.width = W * dpr;
        canvas.height = H * dpr;
        canvas.style.width = `${W}px`;
        canvas.style.height = `${H}px`;
        document.body.appendChild(canvas);

        const ctx = canvas.getContext('2d');
        ctx.scale(dpr, dpr);

        const palette = ['#2A7B56', '#48BE89', '#8EE6BE', '#D9933B', '#F0C98D'];
        const particles = Array.from({ length: 30 }, (_, i) => {
            const angle = (Math.PI * 2 * i) / 30 + (Math.random() - 0.5) * 0.4;
            const speed = 2.4 + Math.random() * 4.8;
            return {
                x: originX,
                y: originY,
                vx: Math.cos(angle) * speed,
                vy: Math.sin(angle) * speed - 2.2,
                size: 4.5 + Math.random() * 6,
                rot: Math.random() * Math.PI * 2,
                vrot: (Math.random() - 0.5) * 0.14,
                color: palette[i % palette.length],
                shape: i % 3 === 0 ? 'spark' : 'leaf',
                life: 0,
                maxLife: 70 + Math.random() * 32,
            };
        });

        function drawFrame() {
            ctx.clearRect(0, 0, W, H);
            let alive = false;
            for (const p of particles) {
                p.life += 1;
                if (p.life >= p.maxLife) continue;
                alive = true;
                p.vy += 0.14;
                p.vx *= 0.985;
                p.x += p.vx;
                p.y += p.vy;
                p.rot += p.vrot;
                const alpha = Math.max(0, 1 - p.life / p.maxLife);

                ctx.save();
                ctx.translate(p.x, p.y);
                ctx.rotate(p.rot);
                ctx.globalAlpha = alpha;
                ctx.fillStyle = p.color;

                if (p.shape === 'spark') {
                    const r = p.size * 0.72;
                    ctx.beginPath();
                    ctx.moveTo(0, -r);
                    ctx.quadraticCurveTo(0, 0, r, 0);
                    ctx.quadraticCurveTo(0, 0, 0, r);
                    ctx.quadraticCurveTo(0, 0, -r, 0);
                    ctx.quadraticCurveTo(0, 0, 0, -r);
                    ctx.fill();
                } else {
                    const r = p.size;
                    ctx.beginPath();
                    ctx.moveTo(-r * 0.6, 0);
                    ctx.quadraticCurveTo(0, -r * 0.75, r * 0.7, 0);
                    ctx.quadraticCurveTo(0, r * 0.75, -r * 0.6, 0);
                    ctx.fill();
                }
                ctx.restore();
            }

            if (alive) {
                requestAnimationFrame(drawFrame);
            } else if (canvas.parentNode) {
                canvas.parentNode.removeChild(canvas);
            }
        }
        requestAnimationFrame(drawFrame);
    }

    // ==================== 6. 彩蛋④：隐藏食物冷知识玻璃轻卡 ====================
    function renderTriviaFact() {
        const list = TRIVIA_FACTS[isEn() ? 'en-US' : 'zh-CN'] || TRIVIA_FACTS['zh-CN'];
        const safeIdx = ((triviaIndex % list.length) + list.length) % list.length;
        const bodyEl = document.getElementById('fg-trivia-body');
        const idxEl = document.getElementById('fg-trivia-index');
        if (bodyEl) bodyEl.textContent = list[safeIdx];
        if (idxEl) idxEl.textContent = `${safeIdx + 1} / ${list.length}`;
    }

    function openTriviaCard(advance = false) {
        const pop = document.getElementById('fg-trivia-popover');
        if (!pop) return;
        if (advance) triviaIndex += 1;
        renderTriviaFact();
        pop.classList.add('is-visible');
        pop.setAttribute('aria-hidden', 'false');
    }

    function closeTriviaCard() {
        const pop = document.getElementById('fg-trivia-popover');
        if (!pop) return;
        pop.classList.remove('is-visible');
        pop.setAttribute('aria-hidden', 'true');
    }

    function nextTriviaFact() {
        triviaIndex += 1;
        renderTriviaFact();
    }

    // ==================== 7. 彩蛋绑定 ====================
    function bindEasterEggs() {
        const logo = document.querySelector('.top-bar .logo');
        if (logo) {
            logo.addEventListener('click', () => {
                logoTapCount += 1;
                clearTimeout(logoTapTimer);
                logoTapTimer = setTimeout(() => { logoTapCount = 0; }, 2200);
                if (logoTapCount >= 5) {
                    logoTapCount = 0;
                    const rect = logo.getBoundingClientRect();
                    launchGeometricParticles(rect.left + rect.width * 0.5, rect.top + rect.height * 0.5);
                    if (typeof global.showToast === 'function') {
                        const msg = global.i18n
                            ? global.i18n.t('easter.guardian_unlocked')
                            : '解锁隐藏彩蛋：地球零浪费守护者';
                        global.showToast(msg);
                    }
                }
            });

            const startHold = () => {
                clearTimeout(logoHoldTimer);
                logoHoldTimer = setTimeout(() => {
                    if (global.AuthStage && typeof global.AuthStage.replaySplash === 'function') {
                        global.AuthStage.replaySplash();
                    }
                }, 850);
            };
            const cancelHold = () => clearTimeout(logoHoldTimer);
            logo.addEventListener('pointerdown', startHold);
            logo.addEventListener('pointerup', cancelHold);
            logo.addEventListener('pointerleave', cancelHold);
            logo.addEventListener('pointercancel', cancelHold);
        }

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                closeTriviaCard();
                return;
            }
            if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'R' || e.key === 'r')) {
                const tag = (document.activeElement && document.activeElement.tagName || '').toLowerCase();
                if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
                if (global.AuthStage && typeof global.AuthStage.replaySplash === 'function') {
                    e.preventDefault();
                    global.AuthStage.replaySplash();
                }
            }
        });

        const ecoCard = document.getElementById('home-eco-card');
        if (ecoCard) {
            ecoCard.addEventListener('dblclick', (e) => {
                if (e.target && e.target.closest('button')) return;
                openTriviaCard(true);
            });
        }

        document.addEventListener('click', (e) => {
            const pop = document.getElementById('fg-trivia-popover');
            if (!pop || !pop.classList.contains('is-visible')) return;
            if (e.target.closest('#fg-trivia-popover, #fg-trivia-spark-btn')) return;
            closeTriviaCard();
        });
    }

    document.addEventListener('DOMContentLoaded', () => {
        document.body.setAttribute('data-page', 'home');
        setTimeout(() => syncTabIndicator(true), 60);
        window.addEventListener('resize', () => syncTabIndicator(true));
        window.addEventListener('languageChanged', () => {
            renderTriviaFact();
            setTimeout(() => syncTabIndicator(true), 40);
        });
        bindEasterEggs();
    });

    global.FGMotion = {
        animatePageTransition,
        syncTabIndicator,
        animateCounter,
        launchGeometricParticles,
        openTriviaCard,
        closeTriviaCard,
        nextTriviaFact,
    };
    global.openFoodTrivia = () => openTriviaCard(true);
    global.closeFoodTrivia = closeTriviaCard;
    global.nextFoodTrivia = nextTriviaFact;
})(window);

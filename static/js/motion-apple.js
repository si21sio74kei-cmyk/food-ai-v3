/* ==========================================================================
   FoodGuardian AI · Apple Geometric Motion Engine & 4 Hidden Easter Eggs
   1) 7-page fluid color aura + direction-aware geometric page transition
   2) Liquid spring sliding TabBar indicator (desktop sidebar + mobile bar)
   3) Rolling tabular eco numbers
   4) 4 Easter Eggs: Logo 5-tap geometric leaf/spark shower, WHO 100% golden
      halo, Logo long-press / Shift+R splash summon, Eco card food trivia
   ========================================================================== */
(function (global) {
    'use strict';

    const PAGE_ORDER = ['home', 'recipes', 'nutrition', 'chat', 'voice', 'fridge', 'shopping'];
    const MOTION_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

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

    // ==================== 1. 液态滑动导航胶囊 ====================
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

    // ==================== 2. 7 页氛围色温 + 方向感知几何切页 ====================
    function animatePageTransition(nextPageName) {
        const prevIdx = PAGE_ORDER.indexOf(currentPageName);
        const nextIdx = PAGE_ORDER.indexOf(nextPageName);
        const direction = (prevIdx === -1 || nextIdx === -1 || nextIdx >= prevIdx) ? 1 : -1;
        currentPageName = nextPageName;

        document.body.setAttribute('data-page', nextPageName);
        requestAnimationFrame(() => syncTabIndicator(false));

        if (prefersReducedMotion()) return;

        const pageEl = document.getElementById(`page-${nextPageName}`);
        if (!pageEl) return;

        const isDesktop = window.innerWidth >= 1180;
        const offsetX = isDesktop ? 0 : direction * 16;
        const offsetY = isDesktop ? direction * 10 : 6;

        const pageAnim = pageEl.animate(
            [
                { opacity: 0.01, transform: `translate3d(${offsetX}px, ${offsetY}px, 0)` },
                { opacity: 1, transform: 'translate3d(0, 0, 0)' },
            ],
            { duration: 280, easing: MOTION_EASE }
        );
        pageAnim.onfinish = () => {
            pageEl.style.transform = '';
            pageEl.style.opacity = '';
        };

        // 顶部前 4 张卡片优雅错峰上浮
        const cards = pageEl.querySelectorAll('.card, .welcome-banner, .guided-panel');
        const limit = Math.min(cards.length, 4);
        for (let i = 0; i < limit; i++) {
            const card = cards[i];
            if (getComputedStyle(card).display === 'none') continue;
            const cAnim = card.animate(
                [
                    { opacity: 0.15, transform: 'translate3d(0, 10px, 0)' },
                    { opacity: 1, transform: 'translate3d(0, 0, 0)' },
                ],
                { duration: 280, delay: i * 32, easing: MOTION_EASE }
            );
            cAnim.onfinish = () => {
                card.style.transform = '';
                card.style.opacity = '';
            };
        }
    }

    // ==================== 3. 环保数字平滑滚动计数 ====================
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
        const duration = 520;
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

    // ==================== 4. 彩蛋①：Logo 5 连击几何嫩叶 & 暖金星芒粒子雨 ====================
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

        const palette = ['#2A7B56', '#48BE89', '#8EE6BE', '#F29A3D', '#FAD394'];
        const particles = Array.from({ length: 34 }, (_, i) => {
            const angle = (Math.PI * 2 * i) / 34 + (Math.random() - 0.5) * 0.45;
            const speed = 2.6 + Math.random() * 5.2;
            return {
                x: originX,
                y: originY,
                vx: Math.cos(angle) * speed,
                vy: Math.sin(angle) * speed - 2.4,
                size: 5 + Math.random() * 7,
                rot: Math.random() * Math.PI * 2,
                vrot: (Math.random() - 0.5) * 0.16,
                color: palette[i % palette.length],
                shape: i % 3 === 0 ? 'spark' : 'leaf',
                life: 0,
                maxLife: 75 + Math.random() * 35,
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

    // ==================== 5. 彩蛋④：隐藏食物冷知识几何轻卡 ====================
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

    // ==================== 6. 彩蛋① & ③ 绑定（Logo 5 连击 + 长按 1s / Shift+R） ====================
    function bindEasterEggs() {
        const logo = document.querySelector('.top-bar .logo');
        if (logo) {
            logo.addEventListener('click', (e) => {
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
                            : '🌿 解锁隐藏彩蛋：地球零浪费守护者！';
                        global.showToast(msg);
                    }
                }
            });

            // 彩蛋③：长按顶栏 Logo 850ms 召唤三态启动动效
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

        // 彩蛋③：Shift+R 快捷召唤启动动效（输入框聚焦时不触发）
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

        // 彩蛋④：双击环保成就卡触发冷知识轻卡
        const ecoCard = document.getElementById('home-eco-card');
        if (ecoCard) {
            ecoCard.addEventListener('dblclick', (e) => {
                if (e.target && e.target.closest('button')) return;
                openTriviaCard(true);
            });
        }

        // 点击外部关闭冷知识轻卡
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

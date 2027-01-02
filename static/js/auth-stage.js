/* ==========================================================================
   FoodGuardian AI · 1:1 影片级三态一体化动效引擎 (splash → login ↔ signup)
   1) 60fps HTML5 Canvas 实时贝塞尔丝绸流体波纹引擎（对标原影片 Flutter CustomPainter）
   2) 附着式左低右高液态斜 S 弧白卡冠实时插值（入场涌浪 + 注册态平滑拉平，零接缝）
   3) 大弧度双半月旋合 Logo + 60fps 连续柔边羽化品牌字揭示 + FLIP 飞移停靠
   4) 520ms 同主进度双向对称变形：正反向柔边擦除/揭示 + 按钮/底栏中空纯色交叉切换
   ========================================================================== */
(function (global) {
    'use strict';

    // ==================== 顶部集中可调动效常量（影片 1:1 逐帧标定） ====================
    const AUTH_STAGE_CONFIG = {
        ease: 'cubic-bezier(0.22, 1, 0.36, 1)',
        easeFast: 'cubic-bezier(0.32, 0, 0.2, 1)',
        // 阶段 1：splash 启动页（约 1860ms，紧凑丝滑不拖沓）
        splashSolidMs: 460,          // 0 → 460ms：高饱和纯鲜翠绿亮相
        splashLogoMergeMs: 520,      // 460 → 980ms：两片斜对角 S 半月大弧度旋合成圆 + 嫩芽舒展
        splashWordmarkGapMs: 50,     // 980 → 1030ms：圆标微定格
        splashWordmarkMs: 360,       // 1030 → 1390ms：圆标左移 + 60fps 连续柔边羽化滑出 FoodGuardian
        splashRestMs: 500,           // 1390 → 1890ms：居中停留后自动触发阶段 2
        // 阶段 2：splash → login 转场（约 720ms，对标影片 00:02.92 → 00:03.64）
        logoFlyMs: 430,              // 0 → 430ms：居中锁组 FLIP 等比缩小 0.68x 斜飞左上角
        waveEnterMs: 740,            // 0 → 740ms：深森绿斜切幕 + 双贝塞尔丝绸扇带斜向涌入
        cardEnterDelayMs: 95,        // 95 → 615ms：液态斜 S 弧白卡从底端涌起 + 弧冠柔鼓落位
        cardEnterMs: 520,
        loginTitleDelayMs: 330,      // 卡片升至中段：标题左→右柔边羽化揭示
        loginTitleMs: 310,
        loginSubtitleDelayMs: 430,   // 副标题紧随其后左→右柔边羽化揭示
        loginSubtitleMs: 290,
        // 阶段 3：login ↔ signup 原地变形（520ms 统一主进度）
        morphMs: 520,
        titleOutMs: 125,             // 0% → 24%：旧标题按空间方向柔边擦除清空，留出呼吸留白
        btnHollowOutMs: 135,         // 0% → 26%：旧按钮/底部文案淡出至纯色中空
        btnHollowSwapMs: 225,        // ~43%：纯色空白中段切换文案，绝对零叠影
        btnHollowInDelayMs: 275,     // 53% → 94%：新按钮/底部文案淡入
        btnHollowInMs: 205,
        titleInDelayMs: 265,         // 51% → 100%：新标题按前进/返回方向柔边揭示
        titleInMs: 225,
        signupLineStaggerMs: 36,     // 注册三行大标题轻微行间错峰
        logoDockedScale: 0.68,
    };

    // ==================== 精确数学工具（色彩插值 + 三次贝塞尔缓动） ====================
    function clamp01(v) {
        return v < 0 ? 0 : v > 1 ? 1 : v;
    }

    function lerp(a, b, t) {
        return a + (b - a) * t;
    }

    // 近似 cubic-bezier(0.22, 1, 0.36, 1) 的高阶柔顺减速曲线（起速果断、收尾极丝滑）
    function easeOutQuinticBlend(t) {
        const x = clamp01(t);
        const inv = 1 - x;
        return 1 - (0.35 * inv * inv * inv + 0.65 * inv * inv * inv * inv * inv);
    }

    function easeInFast(t) {
        const x = clamp01(t);
        return x * x * (2.2 - 1.2 * x);
    }

    function hexToRgb(hex) {
        const n = parseInt(hex.slice(1), 16);
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }

    function lerpRgba(rgbA, rgbB, t, alpha = 1) {
        const r = Math.round(lerp(rgbA[0], rgbB[0], t));
        const g = Math.round(lerp(rgbA[1], rgbB[1], t));
        const b = Math.round(lerp(rgbA[2], rgbB[2], t));
        return alpha >= 0.999 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
    }

    // ==================== 60fps 方案 A：同色系冷调珠宝丝绸波纹引擎（翡翠绿 → 孔雀海青 → 冰薄荷天青 → 浅雾天蓝） ====================
    // 对标原影片视觉光学原理：
    // 1) 全程冷调邻近色相（156°→198° 仅 ~42° 丝滑跨度），零高反差撞色、零发黑死底、零硬白卡纸描边；
    // 2) 4 条双三次贝塞尔闭合丝绸带，采用「纵向柔光釉面 + 同色柔光散射（shadowBlur 14px）」，弧线清晰舒展却如半透丝绸彼此融汇；
    // 3) Login：深邃通透的宝石翡翠青左底托住「欢迎回来」（L≈24%，白字高对比且轻盈），右侧扇形舒展孔雀青→冰薄荷→浅雾天蓝丝绸弧带；
    //    Signup：整体显著提亮为清透春翠天青底，4 条丝绸带顺时针旋至顶边右侧（x≥0.34）优雅展开，左侧 `< 返回` 与三行标题完全纯净无压字。
    const PALETTE = {
        splash: hexToRgb('#119E72'),
        // Login 通透宝石翡翠青基调（不发黑、轻盈深邃）
        loginBgTop: hexToRgb('#093B33'),
        loginBgMid: hexToRgb('#0E5B4E'),
        loginBgBot: hexToRgb('#126C5B'),
        // Signup 明显提亮：清澈春翠海青
        signupBgTop: hexToRgb('#22B588'),
        signupBgMid: hexToRgb('#1CA37C'),
        signupBgBot: hexToRgb('#178D6D'),

        // 每条丝绸带由上边界与下边界两条三次贝塞尔曲线围合：[x0, y0, cp1x, cp1y, cp2x, cp2y, x1, y1]
        ribbons: [
            // Ribbon 0：宝石翡翠 → 孔雀海青阔幅过渡丝绸
            {
                loginC0: hexToRgb('#0F7E66'), loginC1: hexToRgb('#1AA889'), loginC2: hexToRgb('#38CFAF'),
                signupC0: hexToRgb('#3CD6AC'), signupC1: hexToRgb('#6CEAD0'), signupC2: hexToRgb('#A9F7EA'),
                loginAlphas:  [0.78, 0.90, 0.94],
                signupAlphas: [0.46, 0.82, 0.92],
                loginUpper:  [-0.06, 0.145,  0.26, 0.205,  0.62, 0.055,  1.06, 0.010],
                loginLower:  [-0.06, 0.215,  0.30, 0.285,  0.66, 0.185,  1.06, 0.175],
                signupUpper: [ 0.42, -0.04,  0.57, 0.068,  0.78, 0.128,  1.06, 0.155],
                signupLower: [ 0.31, -0.04,  0.48, 0.112,  0.71, 0.212,  1.06, 0.288],
                glowLogin:  [48, 206, 174],
                glowSignup: [130, 244, 224],
                phase: 0.0, amp: 0.0055,
            },
            // Ribbon 1：亮海青 → 冰薄荷主高光丝绸（对应影片亮天青主光带）
            {
                loginC0: hexToRgb('#22B094'), loginC1: hexToRgb('#56DEC5'), loginC2: hexToRgb('#A2F5EA'),
                signupC0: hexToRgb('#7BEEDF'), signupC1: hexToRgb('#BCF9F1'), signupC2: hexToRgb('#E6FFFC'),
                loginAlphas:  [0.62, 0.88, 0.95],
                signupAlphas: [0.60, 0.88, 0.94],
                loginUpper:  [-0.06, 0.182,  0.29, 0.248,  0.65, 0.142,  1.06, 0.115],
                loginLower:  [-0.06, 0.228,  0.33, 0.306,  0.68, 0.255,  1.06, 0.262],
                signupUpper: [ 0.54, -0.04,  0.66, 0.052,  0.83, 0.098,  1.06, 0.110],
                signupLower: [ 0.38, -0.04,  0.54, 0.092,  0.75, 0.182,  1.06, 0.246],
                glowLogin:  [118, 238, 222],
                glowSignup: [198, 252, 246],
                phase: 1.2, amp: 0.007,
            },
            // Ribbon 2：透光冰青 → 冰川浅天蓝虹彩丝绸（对应影片薰衣草紫罗兰邻近色漂移）
            {
                loginC0: hexToRgb('#48CFC3'), loginC1: hexToRgb('#7CE6E8'), loginC2: hexToRgb('#B8F2FF'),
                signupC0: hexToRgb('#9BE9F8'), signupC1: hexToRgb('#C8F3FF'), signupC2: hexToRgb('#E8FAFF'),
                loginAlphas:  [0.16, 0.80, 0.92],
                signupAlphas: [0.54, 0.86, 0.94],
                loginUpper:  [-0.04, 0.212,  0.32, 0.285,  0.68, 0.218,  1.06, 0.208],
                loginLower:  [-0.04, 0.238,  0.36, 0.338,  0.72, 0.322,  1.06, 0.338],
                signupUpper: [ 0.67, -0.04,  0.77, 0.032,  0.90, 0.058,  1.06, 0.064],
                signupLower: [ 0.49, -0.04,  0.63, 0.070,  0.81, 0.142,  1.06, 0.198],
                glowLogin:  [148, 236, 252],
                glowSignup: [204, 244, 255],
                phase: 2.35, amp: 0.008,
            },
            // Ribbon 3：浅雾珍珠冰蓝柔光带（左侧完全透明融出，右侧轻吻白卡峰顶，对应影片右下浅粉紫光晕）
            {
                loginC0: hexToRgb('#78D4EE'), loginC1: hexToRgb('#A9E8FA'), loginC2: hexToRgb('#DCF7FF'),
                signupC0: hexToRgb('#B4E5FF'), signupC1: hexToRgb('#D8F2FF'), signupC2: hexToRgb('#F2FAFF'),
                loginAlphas:  [0.00, 0.68, 0.92],
                signupAlphas: [0.46, 0.82, 0.92],
                loginUpper:  [ 0.10, 0.264,  0.40, 0.316,  0.72, 0.282,  1.06, 0.278],
                loginLower:  [ 0.16, 0.276,  0.45, 0.364,  0.76, 0.386,  1.06, 0.414],
                signupUpper: [ 0.84, -0.04,  0.91, 0.005,  0.97, 0.014,  1.06, 0.010],
                signupLower: [ 0.62, -0.04,  0.74, 0.045,  0.88, 0.098,  1.06, 0.142],
                glowLogin:  [192, 242, 255],
                glowSignup: [224, 246, 255],
                phase: 3.5, amp: 0.0065,
            },
        ],
    };

    const waveEngine = {
        rafId: 0,
        running: false,
        enterP: 0,          // 0 = 纯色 splash, 1 = 波纹完全展开
        morphP: 0,          // 0 = login, 1 = signup
        cardBillowP: 0,     // splash → login 白卡涌起瞬间的液态弧冠鼓起量
        enterTween: null,   // { from, to, startTs, duration }
        morphTween: null,   // { from, to, startTs, duration }
        billowTween: null,  // { startTs, duration }
        maskTweens: [],     // 跨浏览器 rAF 驱动的柔边遮罩动画列表
        lastW: 0,
        lastH: 0,
        lastDpr: 1,
    };

    function isModalVisible() {
        const overlay = document.getElementById('auth-modal');
        return Boolean(overlay && overlay.style.display !== 'none' && overlay.classList.contains('is-open'));
    }

    function ensureWaveLoop() {
        if (waveEngine.running) return;
        waveEngine.running = true;
        waveEngine.rafId = requestAnimationFrame(tickWaveEngine);
    }

    function stopWaveLoop() {
        if (waveEngine.rafId) {
            cancelAnimationFrame(waveEngine.rafId);
            waveEngine.rafId = 0;
        }
        waveEngine.running = false;
    }

    function renderSingleFrameNow() {
        drawWaveAndCrest(performance.now());
    }

    function startMaskTween(el, maskClass, fromPct, toPct, fromX, toX, fromAlpha, toAlpha, durationMs, delayMs, easeFn, onDone) {
        if (!el) return;
        el.classList.remove('fg-soft-mask-ltr', 'fg-soft-mask-rtl');
        if (prefersReducedMotion()) {
            el.style.webkitMaskPosition = '';
            el.style.maskPosition = '';
            el.style.transform = '';
            el.style.opacity = String(toAlpha);
            if (onDone) onDone();
            return;
        }
        waveEngine.maskTweens = waveEngine.maskTweens.filter((tw) => tw.el !== el);
        el.classList.add(maskClass);
        const initPos = `${fromPct}% 0%`;
        el.style.webkitMaskPosition = initPos;
        el.style.maskPosition = initPos;
        el.style.opacity = String(fromAlpha);
        el.style.transform = fromX ? `translate3d(${fromX}px, 0, 0)` : 'translate3d(0, 0, 0)';

        waveEngine.maskTweens.push({
            el,
            maskClass,
            fromPct,
            toPct,
            fromX,
            toX,
            fromAlpha,
            toAlpha,
            startTs: performance.now() + delayMs,
            duration: Math.max(16, durationMs),
            easeFn: easeFn || easeOutQuinticBlend,
            onDone,
        });
        ensureWaveLoop();
    }

    function clearMaskTweens() {
        waveEngine.maskTweens.forEach((tw) => {
            if (!tw.el) return;
            tw.el.classList.remove('fg-soft-mask-ltr', 'fg-soft-mask-rtl');
            tw.el.style.webkitMaskPosition = '';
            tw.el.style.maskPosition = '';
            tw.el.style.transform = '';
        });
        waveEngine.maskTweens = [];
    }

    function updateMaskTweens(now) {
        if (!waveEngine.maskTweens.length) return;
        const remaining = [];
        for (const tw of waveEngine.maskTweens) {
            if (now < tw.startTs) {
                remaining.push(tw);
                continue;
            }
            const raw = clamp01((now - tw.startTs) / tw.duration);
            const p = tw.easeFn(raw);
            const pos = `${lerp(tw.fromPct, tw.toPct, p).toFixed(2)}% 0%`;
            const x = lerp(tw.fromX, tw.toX, p);
            const a = lerp(tw.fromAlpha, tw.toAlpha, p);
            tw.el.style.webkitMaskPosition = pos;
            tw.el.style.maskPosition = pos;
            tw.el.style.transform = Math.abs(x) > 0.05 ? `translate3d(${x.toFixed(2)}px, 0, 0)` : 'translate3d(0, 0, 0)';
            tw.el.style.opacity = a.toFixed(3);

            if (raw < 1) {
                remaining.push(tw);
            } else {
                tw.el.classList.remove('fg-soft-mask-ltr', 'fg-soft-mask-rtl');
                tw.el.style.webkitMaskPosition = '';
                tw.el.style.maskPosition = '';
                tw.el.style.transform = '';
                tw.el.style.opacity = String(tw.toAlpha);
                if (tw.onDone) tw.onDone();
            }
        }
        waveEngine.maskTweens = remaining;
    }

    function tickWaveEngine(now) {
        if (!isModalVisible()) {
            stopWaveLoop();
            return;
        }

        // 1) 更新 enterP (splash → login)
        if (waveEngine.enterTween) {
            const tw = waveEngine.enterTween;
            const raw = clamp01((now - tw.startTs) / tw.duration);
            waveEngine.enterP = lerp(tw.from, tw.to, easeOutQuinticBlend(raw));
            if (raw >= 1) waveEngine.enterTween = null;
        }

        // 2) 更新 morphP (login ↔ signup)
        if (waveEngine.morphTween) {
            const tw = waveEngine.morphTween;
            const raw = clamp01((now - tw.startTs) / tw.duration);
            waveEngine.morphP = lerp(tw.from, tw.to, easeOutQuinticBlend(raw));
            if (raw >= 1) waveEngine.morphTween = null;
        }

        // 3) 更新白卡涌起液态鼓包量
        if (waveEngine.billowTween) {
            const tw = waveEngine.billowTween;
            const raw = clamp01((now - tw.startTs) / tw.duration);
            waveEngine.cardBillowP = Math.sin(raw * Math.PI);
            if (raw >= 1) {
                waveEngine.cardBillowP = 0;
                waveEngine.billowTween = null;
            }
        }

        // 4) 更新柔边文字遮罩
        updateMaskTweens(now);

        // 5) 绘制流体丝绸波纹与同步白卡斜 S 弧冠
        drawWaveAndCrest(now);

        // 若处于 prefers-reduced-motion 且当前没有进行中的过渡，则绘制单帧后休眠
        const hasActiveTweens = Boolean(
            waveEngine.enterTween || waveEngine.morphTween || waveEngine.billowTween || waveEngine.maskTweens.length
        );
        if (prefersReducedMotion() && !hasActiveTweens) {
            stopWaveLoop();
            return;
        }
        // 在纯色静止 splash 阶段也无需每帧空转，等到转场触发再唤醒
        if (waveEngine.enterP <= 0.0001 && !hasActiveTweens) {
            stopWaveLoop();
            return;
        }

        waveEngine.rafId = requestAnimationFrame(tickWaveEngine);
    }

    function drawWaveAndCrest(now) {
        const canvas = document.getElementById('fg-wave-canvas');
        const stage = document.getElementById('fg-auth-stage');
        if (!canvas || !stage) return;

        const rect = stage.getBoundingClientRect();
        const W = Math.max(1, Math.round(rect.width || 430));
        const H = Math.max(1, Math.round(rect.height || 844));
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        if (W !== waveEngine.lastW || H !== waveEngine.lastH || dpr !== waveEngine.lastDpr) {
            canvas.width = Math.round(W * dpr);
            canvas.height = Math.round(H * dpr);
            waveEngine.lastW = W;
            waveEngine.lastH = H;
            waveEngine.lastDpr = dpr;
        }

        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.save();
        ctx.scale(dpr, dpr);

        const enterP = waveEngine.enterP;
        const morphP = waveEngine.morphP;
        const reduced = prefersReducedMotion();
        const tSec = reduced ? 0 : now * 0.001;

        // ① 铺高饱和纯鲜翠绿启动底色
        ctx.fillStyle = lerpRgba(PALETTE.splash, PALETTE.splash, 0);
        ctx.fillRect(0, 0, W, H);

        if (enterP > 0.001) {
            // ② 阶段 2 斜切深底扫屏 + 登录/注册背景色温连续渐变
            const shearP = clamp01(enterP / 0.56);
            const bgGrad = ctx.createLinearGradient(0, 0, W * 0.58, H * 0.50);
            bgGrad.addColorStop(0, lerpRgba(PALETTE.loginBgTop, PALETTE.signupBgTop, morphP));
            bgGrad.addColorStop(0.55, lerpRgba(PALETTE.loginBgMid, PALETTE.signupBgMid, morphP));
            bgGrad.addColorStop(1, lerpRgba(PALETTE.loginBgBot, PALETTE.signupBgBot, morphP));

            ctx.save();
            if (shearP < 0.999) {
                const slide = (1 - easeOutQuinticBlend(shearP)) * H * 0.96;
                ctx.beginPath();
                ctx.moveTo(-W * 0.15, slide - H * 0.18);
                ctx.bezierCurveTo(W * 0.35, slide - H * 0.06, W * 0.72, slide + H * 0.08, W * 1.15, slide + H * 0.16);
                ctx.lineTo(W * 1.15, H * 1.1);
                ctx.lineTo(-W * 0.15, H * 1.1);
                ctx.closePath();
                ctx.clip();
            }
            ctx.fillStyle = bgGrad;
            ctx.fillRect(0, 0, W, H);

            // 左下标题区极轻盈的深宝石青柔光衬托（不发黑、无锐利三角切边，保持标题 7:1+ 对比度）
            const pocketGrad = ctx.createRadialGradient(
                W * 0.18, H * lerp(0.35, 0.22, morphP), W * 0.04,
                W * 0.24, H * lerp(0.35, 0.22, morphP), W * 0.64
            );
            pocketGrad.addColorStop(0, lerpRgba([8, 58, 49], [18, 128, 98], morphP, 0.42 * enterP));
            pocketGrad.addColorStop(1, 'rgba(8,58,49,0)');
            ctx.fillStyle = pocketGrad;
            ctx.fillRect(0, 0, W, H * 0.56);

            // ③ 绘制 4 条同色系半透明丝绸扇带（同色柔和光晕融边 + 纵向柔光釉面，彻底消除卡纸感与模糊糊感）
            const slosh = Math.sin(morphP * Math.PI);

            PALETTE.ribbons.forEach((rb, idx) => {
                const staggerStart = 0.05 + idx * 0.048;
                const bandEnter = easeOutQuinticBlend(clamp01((enterP - staggerStart) / (1 - staggerStart)));
                if (bandEnter <= 0.002) return;

                const surgeY = (1 - bandEnter) * H * (0.34 + idx * 0.032);
                const surgeX = (1 - bandEnter) * W * 0.12;

                const breathA = reduced ? 0 : Math.sin(tSec * 0.82 + rb.phase) * rb.amp * H;
                const breathB = reduced ? 0 : Math.cos(tSec * 0.70 + rb.phase * 1.25) * rb.amp * H;
                const sloshA = slosh * (idx % 2 === 0 ? -1 : 1) * H * 0.016;
                const sloshB = slosh * (idx % 2 === 0 ? 1 : -1) * H * 0.019;

                const lu = rb.loginUpper;
                const su = rb.signupUpper;
                const ll = rb.loginLower;
                const sl = rb.signupLower;

                const ux0  = lerp(lu[0], su[0], morphP) * W + surgeX * 0.35;
                const uy0  = lerp(lu[1], su[1], morphP) * H + surgeY + breathA * 0.5;
                const uc1x = lerp(lu[2], su[2], morphP) * W + surgeX * 0.65;
                const uc1y = lerp(lu[3], su[3], morphP) * H + surgeY + breathA + sloshA;
                const uc2x = lerp(lu[4], su[4], morphP) * W + surgeX * 0.35;
                const uc2y = lerp(lu[5], su[5], morphP) * H + surgeY + breathB + sloshB;
                const ux1  = lerp(lu[6], su[6], morphP) * W;
                const uy1  = lerp(lu[7], su[7], morphP) * H + surgeY + breathB * 0.6;

                const lx0  = lerp(ll[0], sl[0], morphP) * W + surgeX * 0.35;
                const ly0  = lerp(ll[1], sl[1], morphP) * H + surgeY + breathA * 0.55;
                const lc1x = lerp(ll[2], sl[2], morphP) * W + surgeX * 0.65;
                const lc1y = lerp(ll[3], sl[3], morphP) * H + surgeY + breathA * 0.9 - sloshA * 0.7;
                const lc2x = lerp(ll[4], sl[4], morphP) * W + surgeX * 0.35;
                const lc2y = lerp(ll[5], sl[5], morphP) * H + surgeY + breathB * 0.9 - sloshB * 0.7;
                const lx1  = lerp(ll[6], sl[6], morphP) * W;
                const ly1  = lerp(ll[7], sl[7], morphP) * H + surgeY + breathB * 0.65;

                const a0 = lerp(rb.loginAlphas[0], rb.signupAlphas[0], morphP) * bandEnter;
                const a1 = lerp(rb.loginAlphas[1], rb.signupAlphas[1], morphP) * bandEnter;
                const a2 = lerp(rb.loginAlphas[2], rb.signupAlphas[2], morphP) * bandEnter;

                const grad = ctx.createLinearGradient(
                    Math.min(ux0, lx0),
                    Math.min(uy0, uy1),
                    W * 0.98,
                    Math.max(ly0, ly1)
                );
                grad.addColorStop(0, lerpRgba(rb.loginC0, rb.signupC0, morphP, a0));
                grad.addColorStop(0.50, lerpRgba(rb.loginC1, rb.signupC1, morphP, a1));
                grad.addColorStop(1, lerpRgba(rb.loginC2, rb.signupC2, morphP, a2));

                ctx.save();
                // 同色系柔和散射光晕：让相邻丝绸边缘自然光学融汇，同时保持弧线走势清澈流畅
                ctx.shadowColor = lerpRgba(rb.glowLogin, rb.glowSignup, morphP, 0.38 * bandEnter);
                ctx.shadowBlur = 14;
                ctx.shadowOffsetX = 0;
                ctx.shadowOffsetY = 2;

                ctx.beginPath();
                ctx.moveTo(ux0, uy0);
                ctx.bezierCurveTo(uc1x, uc1y, uc2x, uc2y, ux1, uy1);
                ctx.lineTo(lx1, ly1);
                ctx.bezierCurveTo(lc2x, lc2y, lc1x, lc1y, lx0, ly0);
                ctx.closePath();
                ctx.fillStyle = grad;
                ctx.fill();

                // 丝绸纵深柔光釉面（上缘轻盈微亮、下缘完全透明，无 1px 硬白描边）
                ctx.shadowColor = 'transparent';
                ctx.shadowBlur = 0;
                const sheenGrad = ctx.createLinearGradient(
                    W * 0.5, Math.min(uy0, uy1),
                    W * 0.5, Math.max(ly0, ly1)
                );
                sheenGrad.addColorStop(0, `rgba(255,255,255,${(0.18 * bandEnter).toFixed(3)})`);
                sheenGrad.addColorStop(0.45, `rgba(255,255,255,${(0.04 * bandEnter).toFixed(3)})`);
                sheenGrad.addColorStop(1, 'rgba(255,255,255,0)');
                ctx.fillStyle = sheenGrad;
                ctx.fill();
                ctx.restore();
            });

            // ④ 右侧靠近白卡峰顶的浅雾冰青呼吸光晕（模拟视频右下通透柔光）
            const glowCx = W * lerp(0.88, 0.84, morphP);
            const glowCy = H * lerp(0.36, 0.16, morphP);
            const glowGrad = ctx.createRadialGradient(glowCx, glowCy, W * 0.02, glowCx, glowCy, W * 0.54);
            glowGrad.addColorStop(0, `rgba(202, 246, 255, ${(0.34 * enterP).toFixed(3)})`);
            glowGrad.addColorStop(0.54, `rgba(110, 236, 214, ${(0.14 * enterP).toFixed(3)})`);
            glowGrad.addColorStop(1, 'rgba(202, 246, 255, 0)');
            ctx.fillStyle = glowGrad;
            ctx.fillRect(0, 0, W, H * 0.58);

            ctx.restore();
        }

        ctx.restore();

        // ⑤ 同帧更新附着在白卡顶部的左低右高液态枕形 S 弧冠（viewBox 0 0 430 60）
        const crestPath = document.getElementById('fg-card-crest-path');
        if (crestPath) {
            const billow = waveEngine.cardBillowP * 16;
            const morphRipple = Math.sin(morphP * Math.PI) * 4.5;
            const idleWave = reduced ? 0 : Math.sin(tSec * 1.02) * 1.2;

            // login：左低 y=51 → 中段微凹 → 右侧圆润枕峰 → 右缘收至 y=8
            // signup：随白卡上升平滑拉平为浅斜 S 弧：左 y=44 → 右 y=25
            const leftY = lerp(51, 44, morphP) - billow * 0.22;
            const c1x = lerp(146, 152, morphP);
            const c1y = lerp(51, 42, morphP) - billow * 0.90 - morphRipple + idleWave;
            const c2x = lerp(306, 296, morphP);
            const c2y = lerp(2.5, 18.5, morphP) - billow * 0.50 + morphRipple - idleWave;
            const rightY = lerp(8.5, 26.5, morphP) - billow * 0.18;

            crestPath.setAttribute(
                'd',
                `M 0 ${leftY.toFixed(2)} C ${c1x.toFixed(1)} ${c1y.toFixed(2)}, ${c2x.toFixed(1)} ${c2y.toFixed(2)}, 430 ${rightY.toFixed(2)} L 430 60 L 0 60 Z`
            );
        }
    }

    // ==================== 状态机核心控制 ====================
    const state = {
        current: 'splash',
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
        clearMaskTweens();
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

    // 正反向柔边羽化揭示（direction='ltr'：左先显向右扫开；direction='rtl'：右先显向左扫开）
    function animateMaskReveal(el, direction, durationMs, delayMs = 0) {
        if (!el) return;
        const isLtr = direction !== 'rtl';
        // ltr 使用左实右透遮罩 P: 100% -> 0%；rtl 使用左透右实遮罩 P: 0% -> 100%
        startMaskTween(
            el,
            isLtr ? 'fg-soft-mask-ltr' : 'fg-soft-mask-rtl',
            isLtr ? 100 : 0,
            isLtr ? 0 : 100,
            isLtr ? -8 : 8,
            0,
            0.25,
            1,
            durationMs,
            delayMs,
            easeOutQuinticBlend
        );
    }

    // 正反向柔边羽化擦除（direction='ltr'：左先隐向右擦空 [00:06.250]；direction='rtl'：右先隐向左擦空 [00:09.333]）
    function animateMaskErase(el, direction, durationMs, delayMs = 0) {
        if (!el) return;
        const isLtrErase = direction !== 'rtl';
        // ltr 擦除：使用左透右实遮罩 P: 100%（全显）-> 0%（左先隐去、右侧最后消失）
        // rtl 擦除：使用左实右透遮罩 P: 0%（全显）-> 100%（右先隐去、左侧最后消失）
        startMaskTween(
            el,
            isLtrErase ? 'fg-soft-mask-rtl' : 'fg-soft-mask-ltr',
            isLtrErase ? 100 : 0,
            isLtrErase ? 0 : 100,
            0,
            isLtrErase ? 8 : -8,
            1,
            0,
            durationMs,
            delayMs,
            easeInFast
        );
    }

    // 品牌字 60fps 连续柔边羽化滑出（彻底告别 steps(4) 跳格！）
    function animateWordmarkSmoothFeather(el, durationMs) {
        if (!el) return;
        el.style.maxWidth = '240px';
        el.style.overflow = 'visible';
        startMaskTween(
            el,
            'fg-soft-mask-ltr',
            100,
            0,
            -10,
            0,
            0.2,
            1,
            durationMs,
            0,
            easeOutQuinticBlend
        );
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
            if (submitLabel) submitLabel.style.opacity = '1';
            if (footerSwitch) footerSwitch.style.opacity = '1';
            return;
        }

        [submitLabel, footerSwitch].forEach((el) => {
            if (!el) return;
            const anim = trackAnim(
                el.animate(
                    [{ opacity: 1, transform: 'translateY(0)' }, { opacity: 0, transform: 'translateY(-2px)' }],
                    { duration: AUTH_STAGE_CONFIG.btnHollowOutMs, easing: AUTH_STAGE_CONFIG.easeFast, fill: 'forwards' }
                )
            );
            anim.onfinish = () => {
                el.style.opacity = '0';
                try { anim.cancel(); } catch (_) {}
            };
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
                    el.style.transform = '';
                    try { anim.cancel(); } catch (_) {}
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
            wordmark.style.webkitMaskPosition = '';
            wordmark.style.maskPosition = '';
            wordmark.style.maxWidth = '240px';
            wordmark.style.overflow = 'visible';
            wordmark.style.opacity = '1';
            wordmark.style.transform = '';
        }
        const lockup = getEl('fg-brand-lockup');
        if (lockup) {
            lockup.style.opacity = '';
            lockup.style.transform = '';
            lockup.style.gap = '11px';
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
        const submitLabel = getEl('auth-submit-label');
        const footerSwitch = getEl('fg-footer-switch');
        if (submitLabel) { submitLabel.style.opacity = '1'; submitLabel.style.transform = ''; }
        if (footerSwitch) { footerSwitch.style.opacity = '1'; footerSwitch.style.transform = ''; }
    }

    // ==================== 阶段 1：Splash 启动页编排（影片 00:01.000 → 00:02.917） ====================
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

        // 重置 Canvas 波纹至纯色启动态
        waveEngine.enterTween = null;
        waveEngine.morphTween = null;
        waveEngine.billowTween = null;
        waveEngine.enterP = 0;
        waveEngine.morphP = 0;
        waveEngine.cardBillowP = 0;
        renderSingleFrameNow();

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
            schedule(() => finishSplashPhase(runId), 240, runId);
            return;
        }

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

        // 影片 00:01.417 → 00:01.917：两片斜对角 S 半月从远端沿 ~125° 弧线旋绕收拢拼合成圆标
        schedule(() => {
            runPartAnim(
                pieceA,
                [
                    { opacity: 0, transform: 'translate(26px, -22px) rotate(118deg) scale(0.46)' },
                    { opacity: 0.92, transform: 'translate(8px, -10px) rotate(38deg) scale(0.92)', offset: 0.52 },
                    { opacity: 1, transform: 'translate(0, 0) rotate(-3deg) scale(1.03)', offset: 0.84 },
                    { opacity: 1, transform: 'translate(0, 0) rotate(0deg) scale(1)' },
                ],
                { duration: AUTH_STAGE_CONFIG.splashLogoMergeMs, easing: AUTH_STAGE_CONFIG.ease }
            );
            runPartAnim(
                pieceB,
                [
                    { opacity: 0, transform: 'translate(-26px, 22px) rotate(-118deg) scale(0.46)' },
                    { opacity: 0.92, transform: 'translate(-8px, 10px) rotate(-38deg) scale(0.92)', offset: 0.52 },
                    { opacity: 1, transform: 'translate(0, 0) rotate(3deg) scale(1.03)', offset: 0.84 },
                    { opacity: 1, transform: 'translate(0, 0) rotate(0deg) scale(1)' },
                ],
                { duration: AUTH_STAGE_CONFIG.splashLogoMergeMs, easing: AUTH_STAGE_CONFIG.ease }
            );
            runPartAnim(
                sprout,
                [
                    { opacity: 0, transform: 'scale(0.48) rotate(-14deg)' },
                    { opacity: 1, transform: 'scale(1.04) rotate(0deg)', offset: 0.78 },
                    { opacity: 1, transform: 'scale(1) rotate(0deg)' },
                ],
                { duration: 320, delay: 250, easing: AUTH_STAGE_CONFIG.ease }
            );
            runPartAnim(
                spark,
                [
                    { opacity: 0, transform: 'scale(0) rotate(-28deg)' },
                    { opacity: 1, transform: 'scale(1.16) rotate(5deg)', offset: 0.72 },
                    { opacity: 1, transform: 'scale(1) rotate(0deg)' },
                ],
                { duration: 260, delay: 330, easing: AUTH_STAGE_CONFIG.ease }
            );
        }, AUTH_STAGE_CONFIG.splashSolidMs, runId);

        // 影片 00:02.000 → 00:02.333：圆标平滑左移 + 右侧 60fps 连续柔边羽化滑出品牌字，整体保持水平居中
        const wordStart = AUTH_STAGE_CONFIG.splashSolidMs
            + AUTH_STAGE_CONFIG.splashLogoMergeMs
            + AUTH_STAGE_CONFIG.splashWordmarkGapMs;
        schedule(() => {
            if (lockup) {
                lockup.style.gap = '11px';
            }
            if (brandMark) {
                const anim = trackAnim(
                    brandMark.animate(
                        [{ transform: 'translateX(14px) scale(1.02)' }, { transform: 'translateX(0) scale(1)' }],
                        { duration: AUTH_STAGE_CONFIG.splashWordmarkMs, easing: AUTH_STAGE_CONFIG.ease, fill: 'both' }
                    )
                );
                anim.onfinish = () => {
                    brandMark.style.transform = '';
                    try { anim.cancel(); } catch (_) {}
                };
            }
            animateWordmarkSmoothFeather(wordmark, AUTH_STAGE_CONFIG.splashWordmarkMs);
        }, wordStart, runId);

        const totalSplashMs = wordStart + AUTH_STAGE_CONFIG.splashWordmarkMs + AUTH_STAGE_CONFIG.splashRestMs;
        schedule(() => {
            finishSplashPhase(runId);
        }, totalSplashMs, runId);
    }

    function finishSplashPhase(runId) {
        if (state.runId !== runId) return;
        if (!state.isManualReplay && state.bootFinished && !state.bootShouldOpenGate) {
            dismissToMainApp();
            return;
        }
        transitionSplashToLogin();
    }

    // ==================== 阶段 2：splash → login 转场（影片 00:02.917 → 00:03.880） ====================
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

        ensureLogoPartsVisible();
        const firstRect = lockup ? lockup.getBoundingClientRect() : null;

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
            waveEngine.enterP = 1;
            waveEngine.morphP = 0;
            waveEngine.cardBillowP = 0;
            renderSingleFrameNow();
            setHeadlineVisibility('login');
            stage.classList.remove('is-entering-login');
            return;
        }

        const now = performance.now();
        waveEngine.morphP = 0;
        waveEngine.morphTween = null;
        waveEngine.enterTween = {
            from: waveEngine.enterP,
            to: 1,
            startTs: now,
            duration: AUTH_STAGE_CONFIG.waveEnterMs,
        };
        waveEngine.billowTween = {
            startTs: now + AUTH_STAGE_CONFIG.cardEnterDelayMs,
            duration: AUTH_STAGE_CONFIG.cardEnterMs,
        };
        ensureWaveLoop();

        // 1) 共享元素 FLIP 飞移至左上角槽位
        if (lockup && firstRect && firstRect.width > 0) {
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

        // 2) 液态斜 S 弧白卡从底端涌起 + 内部控件轻微纵向错峰渐显
        if (card) {
            const cardAnim = trackAnim(
                card.animate(
                    [
                        { transform: 'translate3d(0, 112%, 0)' },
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
                            duration: 280,
                            delay: AUTH_STAGE_CONFIG.cardEnterDelayMs + 60 + idx * 24,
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

        // 3) 标题与副标题依次使用「左→右柔边羽化遮罩」丝滑显现（对标影片 00:03.417 → 00:03.833）
        if (loginGroup) loginGroup.style.opacity = '1';
        if (loginTitle) loginTitle.style.opacity = '0';
        if (loginSub) loginSub.style.opacity = '0';

        animateMaskReveal(loginTitle, 'ltr', AUTH_STAGE_CONFIG.loginTitleMs, AUTH_STAGE_CONFIG.loginTitleDelayMs);
        animateMaskReveal(loginSub, 'ltr', AUTH_STAGE_CONFIG.loginSubtitleMs, AUTH_STAGE_CONFIG.loginSubtitleDelayMs);

        schedule(() => {
            stage.classList.remove('is-entering-login');
            setHeadlineVisibility('login');
        }, Math.max(AUTH_STAGE_CONFIG.waveEnterMs, AUTH_STAGE_CONFIG.cardEnterDelayMs + AUTH_STAGE_CONFIG.cardEnterMs) + 40, runId);
    }

    // ==================== 阶段 3：login ↔ signup 原地连续变形（影片 520ms 双向对称） ====================
    function morphTo(targetMode, options = {}) {
        const normalized = targetMode === 'register' || targetMode === 'signup' ? 'signup' : 'login';
        const stage = getStage();
        if (!stage) return;

        const goingToSignup = normalized === 'signup';
        const targetMorphP = goingToSignup ? 1 : 0;

        if (options.instant || state.current === 'splash') {
            clearPending();
            clearCardAnimationResidue();
            ensureLogoPartsVisible();
            state.runId++;
            state.current = normalized;
            global.authMode = goingToSignup ? 'register' : 'login';
            stage.classList.remove('is-entering-login');
            stage.dataset.state = normalized;
            waveEngine.enterTween = null;
            waveEngine.morphTween = null;
            waveEngine.billowTween = null;
            waveEngine.enterP = 1;
            waveEngine.morphP = targetMorphP;
            waveEngine.cardBillowP = 0;
            updateModeText(normalized);
            setHeadlineVisibility(normalized);
            syncAccessibility(normalized);
            if (isModalVisible()) {
                renderSingleFrameNow();
                ensureWaveLoop();
            }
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

        const errEl = getEl('auth-error');
        if (errEl) errEl.textContent = '';

        // 1) 同步驱动 CSS 状态（白卡高度延展/收缩 + Grid 折叠槽 + 按钮底色渐变 + 左上角导航切换）
        stage.classList.remove('is-entering-login');
        stage.dataset.state = normalized;

        // 2) 同步驱动 60fps Canvas 丝绸色带色温/倾角/波谷连续变形 + 白卡液态斜 S 弧冠拉平/加深
        if (prefersReducedMotion()) {
            waveEngine.enterP = 1;
            waveEngine.morphP = targetMorphP;
            waveEngine.morphTween = null;
            updateModeText(normalized);
            setHeadlineVisibility(normalized);
            renderSingleFrameNow();
            return;
        }

        waveEngine.enterP = 1;
        waveEngine.enterTween = null;
        waveEngine.morphTween = {
            from: waveEngine.morphP,
            to: targetMorphP,
            startTs: performance.now(),
            duration: AUTH_STAGE_CONFIG.morphMs,
        };
        ensureWaveLoop();

        // 3) 按钮 & 底部切换提示中空纯色交叉切换（00:06.417 & 00:09.417 绝对空白无叠影）
        hollowCrossSwapText(normalized, runId);

        if (goingToSignup) {
            // ── login → signup（对标影片 00:06.167 → 00:06.750）──
            // 0% → 24%：欢迎标题与副标题按「左→右」柔边擦除清空（左侧先消失，留出呼吸留白）
            animateMaskErase(loginTitle, 'ltr', AUTH_STAGE_CONFIG.titleOutMs, 0);
            animateMaskErase(loginSub, 'ltr', Math.round(AUTH_STAGE_CONFIG.titleOutMs * 0.88), 0);

            schedule(() => {
                if (loginGroup) loginGroup.style.opacity = '0';
                if (signupGroup) signupGroup.style.opacity = '1';
                signupLines.forEach((l) => { if (l) l.style.opacity = '0'; });
            }, AUTH_STAGE_CONFIG.titleOutMs + 15, runId);

            // 51% → 100%：三行大标题按「左→右」柔边羽化遮罩逐行错峰丝滑显现
            signupLines.forEach((line, idx) => {
                animateMaskReveal(
                    line,
                    'ltr',
                    AUTH_STAGE_CONFIG.titleInMs,
                    AUTH_STAGE_CONFIG.titleInDelayMs + idx * AUTH_STAGE_CONFIG.signupLineStaggerMs
                );
            });
        } else {
            // ── signup → login（对标影片 00:09.250 → 00:09.917 完美反向空间方向感）──
            // 0% → 25%：三行注册标题按「右→左」柔边擦除（右侧与末行先隐去）
            [...signupLines].reverse().forEach((line, idx) => {
                animateMaskErase(line, 'rtl', AUTH_STAGE_CONFIG.titleOutMs, idx * 16);
            });

            schedule(() => {
                if (signupGroup) signupGroup.style.opacity = '0';
                if (loginGroup) loginGroup.style.opacity = '1';
                if (loginTitle) loginTitle.style.opacity = '0';
                if (loginSub) loginSub.style.opacity = '0';
            }, AUTH_STAGE_CONFIG.titleOutMs + 36, runId);

            // 51% → 100%：欢迎标题与副标题按「右→左」柔边羽化遮罩揭示（先显现右侧字符再向左扫开！）
            animateMaskReveal(loginTitle, 'rtl', AUTH_STAGE_CONFIG.titleInMs + 25, AUTH_STAGE_CONFIG.titleInDelayMs);
            animateMaskReveal(loginSub, 'rtl', AUTH_STAGE_CONFIG.titleInMs, AUTH_STAGE_CONFIG.titleInDelayMs + 75);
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
            stopWaveLoop();
        }, 400);
    }

    function notifyBootReady(shouldOpenAuthGate) {
        state.bootFinished = true;
        state.bootShouldOpenGate = Boolean(shouldOpenAuthGate);
        const overlay = getOverlay();
        if (!overlay) return;
        if (!shouldOpenAuthGate && !state.isManualReplay && state.current !== 'splash') {
            dismissToMainApp();
            return;
        }
        if (shouldOpenAuthGate && overlay.style.display === 'none') {
            overlay.classList.remove('is-fading-out');
            overlay.classList.add('is-open');
            overlay.style.display = 'flex';
            document.body.style.overflow = 'hidden';
            morphTo('login', { instant: true });
        }
    }

    function replaySplash() {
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

    function bindStageEvents() {
        const header = getEl('fg-stage-header');
        const bg = getEl('fg-stage-bg');
        const handler = (e) => {
            if (e.target && e.target.closest('button, input, a')) return;
            replaySplash();
        };
        if (header) header.addEventListener('dblclick', handler);
        if (bg) bg.addEventListener('dblclick', handler);

        window.addEventListener('resize', () => {
            if (isModalVisible()) {
                renderSingleFrameNow();
            }
        });

        document.addEventListener('visibilitychange', () => {
            if (document.hidden) {
                stopWaveLoop();
            } else if (isModalVisible() && waveEngine.enterP > 0.001) {
                ensureWaveLoop();
            }
        });

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                const overlay = getOverlay();
                if (overlay && overlay.classList.contains('is-open') && typeof global.tryCloseAuthModal === 'function') {
                    global.tryCloseAuthModal();
                }
            }
        });

        // 当通过顶栏账号按钮重新打开 #auth-modal 时，自动唤醒流体丝绸循环
        const overlay = getOverlay();
        if (overlay && typeof MutationObserver === 'function') {
            new MutationObserver(() => {
                if (isModalVisible() && waveEngine.enterP > 0.001) {
                    renderSingleFrameNow();
                    if (!prefersReducedMotion()) ensureWaveLoop();
                } else if (!isModalVisible()) {
                    stopWaveLoop();
                }
            }).observe(overlay, { attributes: true, attributeFilter: ['class', 'style'] });
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        bindStageEvents();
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

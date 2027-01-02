/* FoodGuardian AI - Zero-Dependency Interactive SVG Data Visualizations */
(function (global) {
  'use strict';

  // 与 data/un_nutrition_standards.json（WHO 健康饮食原则 + FAO 中国居民膳食指南 2022）严格一致
  const WHO_TARGETS = {
    adults: { vegetables: [400, 800], fruits: [200, 400], meat: [50, 150], eggs: [30, 70] },
    teens: { vegetables: [400, 600], fruits: [200, 350], meat: [80, 150], eggs: [50, 100] },
    children: { vegetables: [300, 500], fruits: [150, 300], meat: [30, 100], eggs: [25, 75] },
    elderly: { vegetables: [300, 500], fruits: [150, 300], meat: [30, 100], eggs: [25, 75] },
    all: { vegetables: [400, 800], fruits: [200, 400], meat: [50, 150], eggs: [30, 70] },
  };

  const SERIES_META = [
    { key: 'vegetables', color: '#3E7B52', darkColor: '#66B57D', zh: '蔬菜', en: 'Vegetables' },
    { key: 'fruits', color: '#C98A3D', darkColor: '#E5AE65', zh: '水果', en: 'Fruits' },
    { key: 'meat', color: '#B65B4B', darkColor: '#DF7F6E', zh: '肉类', en: 'Meat' },
    { key: 'eggs', color: '#4E7A9E', darkColor: '#7CB0D9', zh: '蛋类', en: 'Eggs' },
  ];

  let activeSeries = new Set(['vegetables', 'fruits', 'meat', 'eggs']);
  let lastHistoryCache = [];

  function isDark() {
    return document.documentElement.getAttribute('data-theme') === 'dark';
  }

  function isEn() {
    return Boolean(global.i18n && global.i18n.getCurrentLanguage() === 'en-US');
  }

  function esc(val) {
    return typeof global.escapeHtml === 'function' ? global.escapeHtml(val) : String(val);
  }

  function renderNutritionRings(todayTotals, populationGroup) {
    const container = document.getElementById('nutrition-rings-grid');
    if (!container) return;

    const group = WHO_TARGETS[populationGroup] ? populationGroup : 'adults';
    const standards = WHO_TARGETS[group];
    const en = isEn();
    const dark = isDark();

    const radius = 34;
    const circumference = 2 * Math.PI * radius;

    container.innerHTML = SERIES_META.map((item) => {
      const value = Math.max(0, Number(todayTotals?.[item.key]) || 0);
      const [minTarget, maxTarget] = standards[item.key];
      const ratio = minTarget > 0 ? value / minTarget : 0;
      const clampedPct = Math.min(100, Math.round(ratio * 100));
      const dashOffset = circumference * (1 - Math.min(1, ratio));

      let statusClass = 'status-low';
      let statusLabel = en ? 'Low' : '待补充';
      if (value >= minTarget && value <= maxTarget) {
        statusClass = 'status-good';
        statusLabel = en ? 'On Track' : '达标';
      } else if (value > maxTarget) {
        statusClass = 'status-high';
        statusLabel = en ? 'High' : '偏高';
      }

      const strokeColor = dark ? item.darkColor : item.color;
      const label = en ? item.en : item.zh;
      const achievedClass = statusClass === 'status-good' ? ' is-goal-achieved' : '';

      return `
        <div class="fg-ring-card${achievedClass}" role="group" aria-label="${esc(label)} ${Math.round(value)}g / ${minTarget}-${maxTarget}g">
          <div class="fg-ring-visual">
            <svg viewBox="0 0 84 84" class="fg-ring-svg" aria-hidden="true">
              <circle class="fg-ring-track" cx="42" cy="42" r="${radius}"></circle>
              <circle class="fg-ring-progress" cx="42" cy="42" r="${radius}"
                stroke="${strokeColor}"
                stroke-dasharray="${circumference.toFixed(1)}"
                stroke-dashoffset="${dashOffset.toFixed(1)}"></circle>
            </svg>
            <div class="fg-ring-center">
              <span class="fg-ring-pct">${clampedPct}%</span>
            </div>
          </div>
          <div class="fg-ring-meta">
            <div class="fg-ring-name">${esc(label)}</div>
            <div class="fg-ring-val">${Math.round(value)}g <span class="fg-ring-target">/ ${minTarget}-${maxTarget}g</span></div>
            <span class="fg-ring-status ${statusClass}">${esc(statusLabel)}</span>
          </div>
        </div>
      `;
    }).join('');
  }

  function renderEcoEquivalents(wasteG, waterL, co2G) {
    const el = document.getElementById('eco-equivalents-strip');
    if (!el) return;
    const en = isEn();
    const bottles = Math.max(0, Math.round((Number(waterL) || 0) / 0.5));
    const meals = Math.max(0, ((Number(wasteG) || 0) / 400).toFixed(1));
    const driveKm = Math.max(0, ((Number(co2G) || 0) / 190).toFixed(1));

    el.innerHTML = `
      <div class="fg-eq-pill">
        <span class="fg-eq-val">${esc(meals)}</span>
        <span class="fg-eq-label">${en ? 'Saved Meals' : '份节约餐食'}</span>
      </div>
      <div class="fg-eq-pill">
        <span class="fg-eq-val">${esc(bottles)}</span>
        <span class="fg-eq-label">${en ? '500ml Water Bottles' : '瓶 500ml 饮用水'}</span>
      </div>
      <div class="fg-eq-pill">
        <span class="fg-eq-val">${esc(driveKm)} km</span>
        <span class="fg-eq-label">${en ? 'Car Emissions Offset' : '公里驾车碳排'}</span>
      </div>
    `;
  }

  function toggleChartSeries(key) {
    if (activeSeries.has(key)) {
      if (activeSeries.size > 1) activeSeries.delete(key);
    } else {
      activeSeries.add(key);
    }
    render7DayTrendChart(lastHistoryCache);
  }

  function render7DayTrendChart(history) {
    lastHistoryCache = Array.isArray(history) ? history : [];
    const container = document.getElementById('nutrition-7day-chart');
    const legendEl = document.getElementById('nutrition-7day-legend');
    if (!container) return;

    const en = isEn();
    const dark = isDark();

    if (legendEl) {
      legendEl.innerHTML = SERIES_META.map((s) => {
        const isOn = activeSeries.has(s.key);
        const color = dark ? s.darkColor : s.color;
        return `
          <button type="button"
            class="fg-legend-pill ${isOn ? 'active' : ''}"
            onclick="window.FGCharts.toggleChartSeries('${s.key}')"
            aria-pressed="${isOn}">
            <span class="fg-legend-dot" style="background:${color};"></span>
            ${esc(en ? s.en : s.zh)}
          </button>
        `;
      }).join('');
    }

    if (!lastHistoryCache.length) {
      const emptyMsg = global.i18n
        ? global.i18n.t('charts.empty_7days')
        : '近 7 天暂无摄入记录，记录第一餐后将自动生成趋势曲线';
      container.innerHTML = `<div class="fg-chart-empty">${esc(emptyMsg)}</div>`;
      return;
    }

    // 构建连续 7 个自然日（中国时区 UTC+8，由远及近）—— 无记录日补 0g，确保时间轴真实等距
    function chinaDateOffset(daysAgo) {
      const now = new Date();
      const chinaMs = now.getTime() + (8 * 60 + now.getTimezoneOffset()) * 60000 - daysAgo * 86400000;
      return new Date(chinaMs).toISOString().split('T')[0];
    }
    const byDate = new Map();
    lastHistoryCache.forEach((row) => {
      if (row && row.date) byDate.set(String(row.date), row);
    });
    const ordered = [];
    for (let d = 6; d >= 0; d--) {
      const dateStr = chinaDateOffset(d);
      const found = byDate.get(dateStr);
      ordered.push({
        date: dateStr,
        vegetables: found ? (Number(found.vegetables) || 0) : 0,
        fruits: found ? (Number(found.fruits) || 0) : 0,
        meat: found ? (Number(found.meat) || 0) : 0,
        eggs: found ? (Number(found.eggs) || 0) : 0,
      });
    }
    const width = 640;
    const height = 220;
    const padL = 44;
    const padR = 20;
    const padT = 18;
    const padB = 34;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;

    const visibleSeries = SERIES_META.filter((s) => activeSeries.has(s.key));
    let maxVal = 100;
    ordered.forEach((day) => {
      visibleSeries.forEach((s) => {
        const v = Number(day[s.key]) || 0;
        if (v > maxVal) maxVal = v;
      });
    });
    // Round up neatly to nearest 100
    maxVal = Math.ceil(maxVal / 100) * 100;

    const xAt = (i) => ordered.length === 1
      ? padL + plotW / 2
      : padL + (plotW * i) / (ordered.length - 1);
    const yAt = (val) => padT + plotH - (Math.max(0, val) / maxVal) * plotH;

    // Horizontal grid lines (4 ticks)
    let gridSvg = '';
    for (let t = 0; t <= 4; t++) {
      const val = Math.round((maxVal * t) / 4);
      const y = yAt(val);
      gridSvg += `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}" class="fg-grid-line" />
        <text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="fg-axis-label">${val}g</text>
      `;
    }

    // X-axis date labels
    let xLabelsSvg = '';
    ordered.forEach((day, i) => {
      const label = String(day.date || '').slice(5); // MM-DD
      xLabelsSvg += `<text x="${xAt(i).toFixed(1)}" y="${height - 10}" text-anchor="middle" class="fg-axis-label">${esc(label)}</text>`;
    });

    // Lines & points
    let linesSvg = '';
    let pointsSvg = '';
    visibleSeries.forEach((s) => {
      const color = dark ? s.darkColor : s.color;
      const coords = ordered.map((day, i) => ({
        x: xAt(i),
        y: yAt(Number(day[s.key]) || 0),
        val: Math.round(Number(day[s.key]) || 0),
        date: day.date,
      }));

      if (coords.length > 1) {
        const pathD = coords.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
        const areaD = `${pathD} L ${coords[coords.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;
        linesSvg += `<path d="${areaD}" fill="${color}" fill-opacity="0.08"></path>`;
        linesSvg += `<path d="${pathD}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"></path>`;
      }

      coords.forEach((p) => {
        const tip = `${p.date} · ${en ? s.en : s.zh}: ${p.val}g`;
        pointsSvg += `
          <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4.5"
            fill="${color}" stroke="var(--card-bg)" stroke-width="2" class="fg-chart-point"
            data-tip="${esc(tip)}">
            <title>${esc(tip)}</title>
          </circle>
        `;
      });
    });

    container.innerHTML = `
      <div class="fg-chart-wrap">
        <svg viewBox="0 0 ${width} ${height}" class="fg-trend-svg" role="img"
          aria-label="${en ? '7-day nutrition intake trend' : '近 7 天营养摄入趋势图'}">
          ${gridSvg}
          ${xLabelsSvg}
          ${linesSvg}
          ${pointsSvg}
        </svg>
        <div class="fg-chart-tooltip" id="fg-chart-tooltip" hidden></div>
      </div>
    `;

    // Wire interactive hover tooltip
    const tooltip = container.querySelector('#fg-chart-tooltip');
    container.querySelectorAll('.fg-chart-point').forEach((pt) => {
      pt.addEventListener('mouseenter', () => {
        if (!tooltip) return;
        tooltip.textContent = pt.getAttribute('data-tip') || '';
        tooltip.hidden = false;
      });
      pt.addEventListener('mouseleave', () => {
        if (tooltip) tooltip.hidden = true;
      });
    });
  }

  global.FGCharts = {
    renderNutritionRings,
    render7DayTrendChart,
    renderEcoEquivalents,
    toggleChartSeries,
  };
})(window);

/* FoodGuardian AI - Stream AbortController Manager, Copy, & Editorial Recipe Card Export */
(function (global) {
  'use strict';

  const activeControllers = new Map();
  const rawOutputs = new Map();

  function startStream(channel) {
    abortStream(channel, true);
    const controller = new AbortController();
    activeControllers.set(channel, controller);
    toggleStopButton(channel, true);
    return controller.signal;
  }

  function finishStream(channel, rawText) {
    activeControllers.delete(channel);
    if (typeof rawText === 'string' && rawText.trim()) {
      rawOutputs.set(channel, rawText);
    }
    toggleStopButton(channel, false);
  }

  function abortStream(channel, silent = false) {
    const controller = activeControllers.get(channel);
    if (controller) {
      controller.abort();
      activeControllers.delete(channel);
      toggleStopButton(channel, false);
      if (!silent && typeof global.showToast === 'function') {
        const msg = global.i18n
          ? global.i18n.t('common.generation_stopped')
          : '已停止生成';
        global.showToast(msg);
      }
      return true;
    }
    toggleStopButton(channel, false);
    return false;
  }

  function toggleStopButton(channel, visible) {
    const stopBtn = document.querySelector(`[data-stop-stream="${channel}"]`);
    if (stopBtn) {
      stopBtn.hidden = !visible;
      stopBtn.disabled = !visible;
    }
  }

  function isAbortError(err) {
    return Boolean(err && (err.name === 'AbortError' || err.code === 20));
  }

  async function copyStreamOutput(channel, fallbackElementId) {
    let text = rawOutputs.get(channel) || '';
    if (!text && fallbackElementId) {
      const el = document.getElementById(fallbackElementId);
      if (el) text = el.innerText || el.textContent || '';
    }
    text = text.trim();
    if (!text) {
      if (typeof global.showToast === 'function') {
        global.showToast(global.i18n ? global.i18n.t('common.nothing_to_copy') : '暂无可复制内容');
      }
      return false;
    }

    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      if (typeof global.showToast === 'function') {
        global.showToast(global.i18n ? global.i18n.t('common.copied_success') : '已复制到剪贴板');
      }
      return true;
    } catch (_) {
      if (typeof global.showToast === 'function') {
        global.showToast(global.i18n ? global.i18n.t('common.copy_failed') : '复制失败，请手动选中复制');
      }
      return false;
    }
  }

  function wrapCanvasText(ctx, text, maxWidth) {
    const lines = [];
    const paragraphs = String(text || '').replace(/\r/g, '').split('\n');
    for (const para of paragraphs) {
      const clean = para.replace(/^[#>*\-\s]+/, '').replace(/\*\*/g, '').trim();
      if (!clean) {
        if (lines.length && lines[lines.length - 1] !== '') lines.push('');
        continue;
      }
      let current = '';
      for (const ch of clean) {
        const test = current + ch;
        if (ctx.measureText(test).width > maxWidth && current) {
          lines.push(current);
          current = ch;
        } else {
          current = test;
        }
      }
      if (current) lines.push(current);
    }
    return lines;
  }

  function exportRecipeCard() {
    const contentEl = document.getElementById('recipe-content');
    const raw = (rawOutputs.get('recipe') || (contentEl ? contentEl.innerText : '') || '').trim();
    if (!raw) {
      if (typeof global.showToast === 'function') {
        global.showToast(global.i18n ? global.i18n.t('common.nothing_to_export') : '请先生成食谱再导出卡片');
      }
      return;
    }

    const waste = (document.getElementById('impact-waste')?.textContent || '0 g').trim();
    const water = (document.getElementById('impact-water')?.textContent || '0 L').trim();
    const co2 = (document.getElementById('impact-co2')?.textContent || '0 g').trim();
    const isEn = global.i18n && global.i18n.getCurrentLanguage() === 'en-US';

    const width = 900;
    const pad = 56;
    const contentWidth = width - pad * 2;
    const measureCanvas = document.createElement('canvas');
    const mctx = measureCanvas.getContext('2d');
    mctx.font = '24px "LXGW WenKai", "Noto Sans SC", "PingFang SC", sans-serif';
    const wrapped = wrapCanvasText(mctx, raw, contentWidth - 48).slice(0, 36);
    const bodyHeight = Math.max(260, wrapped.length * 36 + 48);
    const height = 270 + bodyHeight + 130;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');

    // Warm paper background
    ctx.fillStyle = '#F7F9F6';
    ctx.fillRect(0, 0, width, height);

    // Top editorial forest header
    ctx.fillStyle = '#3E6B4F';
    ctx.fillRect(0, 0, width, 168);

    // Subtle warm ochre rule
    ctx.fillStyle = '#E0A26A';
    ctx.fillRect(0, 168, width, 5);

    ctx.fillStyle = '#F7F9F6';
    ctx.font = 'bold 38px "LXGW WenKai", "Noto Serif SC", "STSong", serif';
    ctx.fillText('FoodGuardian AI', pad, 76);

    ctx.fillStyle = '#EBDCC2';
    ctx.font = '21px "LXGW WenKai Screen", "Noto Sans SC", "PingFang SC", sans-serif';
    ctx.fillText(
      isEn ? 'Zero-Waste Smart Recipe Card' : '零浪费智能环保食谱卡片',
      pad,
      118
    );

    const dateStr = new Date().toLocaleDateString(isEn ? 'en-US' : 'zh-CN');
    ctx.fillStyle = '#E0A26A';
    ctx.font = '18px monospace';
    ctx.fillText(dateStr, width - pad - ctx.measureText(dateStr).width, 76);

    // Eco metrics strip
    const stripY = 198;
    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = 'rgba(62, 107, 79, 0.16)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(pad, stripY, contentWidth, 64, 12);
    ctx.fill();
    ctx.stroke();

    const ecoMetrics = isEn
      ? [`Waste Saved: ${waste}`, `Water Saved: ${water}`, `CO2 Reduced: ${co2}`]
      : [`减少浪费 ${waste}`, `节约用水 ${water}`, `减少碳排 ${co2}`];
    ctx.fillStyle = '#3E6B4F';
    ctx.font = '600 20px "LXGW WenKai Screen", "Noto Sans SC", "PingFang SC", sans-serif';
    const colW = contentWidth / 3;
    ecoMetrics.forEach((label, idx) => {
      const tw = ctx.measureText(label).width;
      ctx.fillText(label, pad + colW * idx + (colW - tw) / 2, stripY + 40);
    });

    // Main recipe body card
    const cardY = 284;
    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = 'rgba(62, 107, 79, 0.14)';
    ctx.beginPath();
    ctx.roundRect(pad, cardY, contentWidth, bodyHeight, 14);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#1F241F';
    ctx.font = '23px "Noto Sans SC", "LXGW WenKai Screen", "PingFang SC", sans-serif';
    let cursorY = cardY + 46;
    wrapped.forEach((line) => {
      if (line === '') {
        cursorY += 16;
      } else {
        ctx.fillText(line, pad + 26, cursorY);
        cursorY += 36;
      }
    });

    // Footer
    ctx.fillStyle = '#7A766F';
    ctx.font = '18px "LXGW WenKai Screen", "Noto Sans SC", "PingFang SC", sans-serif';
    const footer = isEn
      ? 'Generated by FoodGuardian AI · Eat Well, Waste Nothing'
      : '由 FoodGuardian AI 生成 · 让每一口都不被浪费';
    ctx.fillText(footer, pad, height - 42);

    const link = document.createElement('a');
    link.download = `FoodGuardian-Recipe-${Date.now()}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();

    if (typeof global.showToast === 'function') {
      global.showToast(global.i18n ? global.i18n.t('common.card_exported') : '食谱卡片已导出为 PNG 图片');
    }
  }

  global.FGStream = {
    startStream,
    finishStream,
    abortStream,
    isAbortError,
    copyStreamOutput,
    exportRecipeCard,
    setRawOutput: (channel, text) => rawOutputs.set(channel, text),
  };
  global.abortAIStream = (channel) => abortStream(channel, false);
  global.copyAIResult = (channel, elId) => copyStreamOutput(channel, elId);
  global.exportRecipeCardImage = exportRecipeCard;
})(window);

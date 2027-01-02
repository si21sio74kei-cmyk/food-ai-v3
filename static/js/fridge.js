// ==================== 冰箱模块 ====================
// 从 app.js 拆分而出（适度模块化），依赖全局状态与工具函数（showToast 等）。
function getFridgeExpiryBadge(item) {
    const t = (k, fallback) => (window.i18n ? window.i18n.t(k) : fallback);
    const status = item.expiry_status || 'unknown';
    const days = item.days_left;

    if (status === 'expired') {
        const label = typeof days === 'number'
            ? `${t('fridge.expiry_expired', '已过期')} (${Math.abs(days)}${t('fridge.expired_days_suffix', '天前过期')})`
            : t('fridge.expiry_expired', '已过期');
        return `<span class="expiry-badge expiry-badge--expired">${escapeHtml(label)}</span>`;
    }
    if (status === 'urgent') {
        const label = days === 0
            ? t('fridge.expires_today', '今日到期')
            : `${t('fridge.expiry_urgent', '即将过期')} (${days}${t('fridge.days_left_suffix', '天后到期')})`;
        return `<span class="expiry-badge expiry-badge--urgent">${escapeHtml(label)}</span>`;
    }
    if (status === 'soon') {
        const label = `${t('fridge.expiry_soon', '临期注意')} (${days}${t('fridge.days_left_suffix', '天后到期')})`;
        return `<span class="expiry-badge expiry-badge--soon">${escapeHtml(label)}</span>`;
    }
    if (status === 'fresh') {
        const label = `${t('fridge.expiry_fresh', '新鲜充足')} (${days}${t('fridge.days_left_suffix', '天后到期')})`;
        return `<span class="expiry-badge expiry-badge--fresh">${escapeHtml(label)}</span>`;
    }
    return `<span class="expiry-badge expiry-badge--unknown">${escapeHtml(t('fridge.expiry_unknown', '未设日期'))}</span>`;
}

function renderFridgeAlertBanners(inventory) {
    if (typeof appData !== 'undefined' && appData && Array.isArray(inventory)) {
        appData.fridge_inventory = inventory;
    }
    if (typeof window.syncEditorialStatusBar === 'function') {
        window.syncEditorialStatusBar();
    }
    if (typeof window.renderRecipeFridgeTray === 'function') {
        window.renderRecipeFridgeTray();
    }
    const expiring = (inventory || []).filter((it) =>
        ['expired', 'urgent', 'soon'].includes(it.expiry_status) && it.name
    );
    const cookableExpiring = (inventory || []).filter((it) =>
        ['urgent', 'soon'].includes(it.expiry_status) && it.name
    );
    latestExpiringIngredients = cookableExpiring.map((it) => it.name);

    const namesText = expiring.slice(0, 5).map((it) => it.name).join('、');
    const fridgeBanner = document.getElementById('fridge-alert-banner');
    const fridgeText = document.getElementById('fridge-alert-text');
    if (fridgeBanner && fridgeText) {
        if (expiring.length > 0) {
            const prefix = window.i18n ? window.i18n.t('fridge.alert_prefix') : '发现临期/过期食材：';
            fridgeText.textContent = `${prefix}${namesText}`;
            fridgeBanner.hidden = false;
        } else {
            fridgeBanner.hidden = true;
        }
    }

    const homeBanner = document.getElementById('home-fridge-alert');
    const homeText = document.getElementById('home-fridge-alert-text');
    if (homeBanner && homeText) {
        if (expiring.length > 0) {
            const prefix = window.i18n ? window.i18n.t('home.fridge_reminder_prefix') : '冰箱临期提醒：';
            homeText.textContent = `${prefix}${namesText}`;
            homeBanner.hidden = false;
        } else {
            homeBanner.hidden = true;
        }
    }
}

function cookExpiringIngredients() {
    if (!latestExpiringIngredients.length) {
        const msg = window.i18n
            ? window.i18n.t('fridge.only_expired_warning')
            : '冰箱中仅有已过期食材，建议尽快清理，切勿继续烹饪';
        showToast(msg);
        return;
    }
    const input = document.getElementById('custom-ingredients');
    const useFridgeCheckbox = document.getElementById('use-fridge');
    if (input) {
        input.value = latestExpiringIngredients.join(', ');
    }
    if (useFridgeCheckbox) {
        useFridgeCheckbox.checked = true;
    }
    switchPage('recipes');
    if (typeof window.renderRecipeFridgeTray === 'function') {
        window.renderRecipeFridgeTray();
    }
    if (typeof updateImpactRealtime === 'function') {
        updateImpactRealtime();
    }
    const toastMsg = window.i18n ? window.i18n.t('fridge.expiring_loaded_toast') : '已将临期食材填入食谱生成器';
    showToast(toastMsg);
}

async function addFridgeItem() {
    const name = document.getElementById('fridge-name').value.trim();
    const quantity = parseInt(document.getElementById('fridge-quantity').value) || 0;
    const expiryInput = document.getElementById('fridge-expiry');
    const expiry_date = expiryInput ? expiryInput.value.trim() : '';

    if (!name) {
        const msg = window.i18n ? window.i18n.t('common.query_input_required') : '请输入食材名称';
        showToast(msg);
        return;
    }

    try {
        const response = await fetch('/api/fridge/add', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, quantity, expiry_date })
        });

        const result = await response.json();

        if (result.success) {
            const msg = window.i18n ? window.i18n.t('common.ingredient_added') : '✅ 食材已添加';
            showToast(msg);
            document.getElementById('fridge-name').value = '';
            document.getElementById('fridge-quantity').value = '';
            if (expiryInput) expiryInput.value = '';
            loadFridgeItems();
        }
    } catch (error) {
        const msg = window.i18n ? window.i18n.t('common.add_failed') : '❌ 添加失败';
        showToast(msg);
    }
}

async function loadFridgeItems() {
    try {
        const response = await fetch('/api/fridge/list');
        const result = await response.json();

        if (result.success) {
            const inventory = result.inventory || [];
            appData.fridge_inventory = inventory;
            renderFridgeAlertBanners(inventory);

            const listDiv = document.getElementById('fridge-list');
            if (!listDiv) return;
            if (inventory.length === 0) {
                const emptyTitle = window.i18n ? window.i18n.t('fridge.empty_inventory_text') : '暂无食材';
                const emptyHint = window.i18n ? window.i18n.t('fridge.empty_inventory_hint') : '先在上方添加第一样食材，也可以点顶栏相机拍照识别自动入库';
                listDiv.innerHTML = `
                    <div class="fg-fridge-empty">
                        <span class="fg-fridge-empty-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="3.4" width="12" height="17.2" rx="2.6"/><path d="M6 10.2h12"/><path d="M9.2 6.4v1.6"/><path d="M9.2 12.8v2"/></svg></span>
                        <div class="fg-fridge-empty-title">${escapeHtml(emptyTitle)}</div>
                        <div class="fg-fridge-empty-hint">${escapeHtml(emptyHint)}</div>
                    </div>
                `;
            } else {
                const deleteText = window.i18n ? window.i18n.t('common.delete') : '删除';
                const priorityOrder = { expired: 0, urgent: 1, soon: 2, fresh: 3, unknown: 4 };
                const indexed = inventory.map((item, idx) => ({ item, idx }));
                indexed.sort((a, b) => {
                    const pa = priorityOrder[a.item.expiry_status] ?? 4;
                    const pb = priorityOrder[b.item.expiry_status] ?? 4;
                    if (pa !== pb) return pa - pb;
                    return (a.item.days_left ?? 9999) - (b.item.days_left ?? 9999);
                });

                listDiv.innerHTML = indexed.map(({ item, idx }) => `
                    <div class="fridge-item-row">
                        <div>
                            <div style="font-weight: 600;">${escapeHtml(item.name)}</div>
                            <div class="fridge-item-meta">
                                <span>${escapeHtml(item.quantity)}${escapeHtml(item.unit || 'g')}</span>
                                ${item.expiry_date ? `<span>· ${escapeHtml(item.expiry_date)}</span>` : ''}
                                ${getFridgeExpiryBadge(item)}
                            </div>
                        </div>
                        <button type="button" onclick="deleteFridgeItem('${escapeHtml(item.id ? String(item.id) : String(idx))}')" style="background: var(--danger); color: white; border: none; padding: 6px 12px; border-radius: 8px; cursor: pointer;">${escapeHtml(deleteText)}</button>
                    </div>
                `).join('');
            }
        }
    } catch (error) {
        console.error('加载冰箱数据失败:', error);
    }
}

async function deleteFridgeItem(identifier) {
    try {
        const response = await fetch(`/api/fridge/delete/${encodeURIComponent(identifier)}`, {
            method: 'DELETE'
        });

        const result = await response.json();

        if (result.success) {
            const msg = window.i18n ? window.i18n.t('common.deleted_success') : '✅ 已删除';
            showToast(msg);
            loadFridgeItems();
        }
    } catch (error) {
        const msg = window.i18n ? window.i18n.t('common.delete_failed') : '❌ 删除失败';
        showToast(msg);
    }
}

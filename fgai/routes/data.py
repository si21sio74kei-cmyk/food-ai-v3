"""User profile, intake history, fridge inventory, and shopping preference routes."""

from __future__ import annotations

import re
import uuid
from datetime import date, timedelta

from flask import Blueprint, g, jsonify, request

from ..config import log_info, now_china, rt
from ..nutrition import get_nutrition_standard
from ..storage import (
    VALID_MEAL_TYPES,
    annotate_fridge_expiry,
    get_current_user,
    infer_meal_type,
    is_auth_enabled,
    sanitize_persisted_user_data,
    summarize_fridge_expiry,
    validate_intake_values,
)
from ..storage import (
    load_data as _load_data,
)
from ..storage import (
    save_data as _save_data,
)

bp = Blueprint('data', __name__)


def load_data():
    return rt('load_data', _load_data)()


def save_data(data):
    return rt('save_data', _save_data)(data)

@bp.route('/api/data', methods=['GET'])
def get_data():
    """获取用户数据"""
    raw_data = load_data()
    data = sanitize_persisted_user_data(raw_data)

    # 🔑 关键修复：确保旧数据文件也包含新字段
    need_save = data != raw_data
    if 'generation_count' not in data:
        data['generation_count'] = 0
        need_save = True
        log_info('%s', '🔧 [数据迁移] 已为旧数据添加 generation_count 字段')
    if need_save:
        save_data(data)  # 立即清理旧聊天记录/过期摄入记录，避免下次再出现

    # auth_enabled: 服务器是否启用了账号系统（前端据此决定是否强制登录）
    return jsonify({'success': True, 'data': {**data, 'fridge_inventory': annotate_fridge_expiry(data.get('fridge_inventory', []))},
        'fridge_expiry_summary': summarize_fridge_expiry(data.get('fridge_inventory', [])), 'user': get_current_user(),
                    'auth_enabled': is_auth_enabled(),
                    'session_expired': bool(getattr(g, 'auth_session_expired', False))})

@bp.route('/api/data', methods=['POST'])
def update_data():
    """更新用户数据"""
    new_data = request.json
    current_data = load_data()
    current_data.update(new_data)
    current_data = sanitize_persisted_user_data(current_data)
    if not save_data(current_data):
        return jsonify({
            'success': False,
            'error': '账号数据未能写入数据库，请检查数据库连接后重试'
        }), 503
    return jsonify({'success': True, 'data': current_data})


@bp.route('/api/save_intake', methods=['POST'])
def save_intake():
    """保存摄入数据"""
    data = request.get_json(silent=True) or {}

    try:
        validated = validate_intake_values(data)
    except (TypeError, ValueError):
        return jsonify({
            'success': False,
            'error': '摄入量必须是 0 到 100000 克之间的数字'
        }), 400

    meal_type = str(data.get('meal_type') or '').strip().lower()
    current_time = now_china().strftime('%H:%M')
    if meal_type not in VALID_MEAL_TYPES:
        meal_type = infer_meal_type(current_time)
    source = str(data.get('source') or 'manual').strip().lower()[:24]
    intake_record = {
        'id': str(uuid.uuid4()),
        'date': now_china().strftime('%Y-%m-%d'),
        'time': current_time,
        'meal_type': meal_type,
        'source': source,
        **validated
    }

    current_data = load_data()
    if 'daily_intake_records' not in current_data:
        current_data['daily_intake_records'] = []

    current_data['daily_intake_records'].append(intake_record)

    # 🔐 真实数据保存：今日记录不限条数（三餐 + 加餐/零食），全部真实保留到该账号的数据库
    if not save_data(current_data):
        return jsonify({
            'success': False,
            'error': '摄入记录未能写入账号数据库，请检查数据库连接后重试'
        }), 503

    # 检查是否需要预警
    population_group = current_data.get('population_group', 'adults')
    today_records = [r for r in current_data['daily_intake_records'] if r['date'] == intake_record['date']]

    log_info('%s', f"\n📊 [save_intake] 今日记录数: {len(today_records)}")
    for i, r in enumerate(today_records):
        log_info('%s', f"   记录{i+1}: 蔬菜{r.get('vegetables', 0)}g, 水果{r.get('fruits', 0)}g, 肉类{r.get('meat', 0)}g, 蛋类{r.get('eggs', 0)}g")
    # 汇总今日全部真实记录进行营养评估
    total_intake = {
        'vegetables': sum(r.get('vegetables', 0) for r in today_records),
        'fruits': sum(r.get('fruits', 0) for r in today_records),
        'meat': sum(r.get('meat', 0) for r in today_records),
        'eggs': sum(r.get('eggs', 0) for r in today_records)
    }

    log_info('%s', f"📊 [save_intake] 今日总摄入: 蔬菜{total_intake['vegetables']}g, 水果{total_intake['fruits']}g, 肉类{total_intake['meat']}g, 蛋类{total_intake['eggs']}g")
    log_info('%s', f"   📝 记录数: {len(today_records)}条 (全部真实保留)\n")
    # 🆕 关键改进：基于联合国标准的智能预警（针对三餐总和）
    warnings = []
    standard = get_nutrition_standard(population_group)

    if standard:
        daily_recs = standard['daily_recommendations']

        # 检查蔬菜
        veg_rec = daily_recs.get('vegetables', {})
        veg_min = veg_rec.get('min', 400)
        veg_max = veg_rec.get('max', 800)
        if total_intake['vegetables'] < veg_min * 0.5:  # 低于50%推荐最小值
            warnings.append(f"🥬 蔬菜摄入严重不足（当前{total_intake['vegetables']}g，推荐{veg_min}-{veg_max}g/天），建议增加至{veg_min}g以上")
        elif total_intake['vegetables'] < veg_min:  # 低于推荐最小值
            warnings.append(f"🥬 蔬菜摄入略少（当前{total_intake['vegetables']}g，推荐{veg_min}-{veg_max}g/天），建议适当增加")
        elif total_intake['vegetables'] > veg_max:  # 超过推荐最大值
            warnings.append(f"⚠️ 蔬菜摄入超标（当前{total_intake['vegetables']}g，推荐{veg_min}-{veg_max}g/天），建议后续餐次控制")

        # 检查水果
        fruit_rec = daily_recs.get('fruits', {})
        fruit_min = fruit_rec.get('min', 200)
        fruit_max = fruit_rec.get('max', 400)
        if total_intake['fruits'] < fruit_min * 0.5:
            warnings.append(f"🍎 水果摄入严重不足（当前{total_intake['fruits']}g，推荐{fruit_min}-{fruit_max}g/天），建议补充")
        elif total_intake['fruits'] < fruit_min:
            warnings.append(f"🍎 水果摄入略少（当前{total_intake['fruits']}g，推荐{fruit_min}-{fruit_max}g/天），建议适当增加")
        elif total_intake['fruits'] > fruit_max:
            warnings.append(f"⚠️ 水果摄入超标（当前{total_intake['fruits']}g，推荐{fruit_min}-{fruit_max}g/天），建议控制")

        # 检查肉类
        meat_rec = daily_recs.get('meat', {})
        meat_min = meat_rec.get('min', 50)
        meat_max = meat_rec.get('max', 150)
        if total_intake['meat'] < meat_min * 0.5:
            warnings.append(f"🥩 肉类摄入严重不足（当前{total_intake['meat']}g，推荐{meat_min}-{meat_max}g/天），建议增加蛋白质")
        elif total_intake['meat'] < meat_min:
            warnings.append(f"🥩 肉类摄入略少（当前{total_intake['meat']}g，推荐{meat_min}-{meat_max}g/天），建议适当增加")
        elif total_intake['meat'] > meat_max:
            warnings.append(f"⚠️ 肉类摄入超标（当前{total_intake['meat']}g，推荐{meat_min}-{meat_max}g/天），建议减少红肉，增加鱼类")

        # 检查蛋类
        egg_rec = daily_recs.get('eggs', {})
        egg_min = egg_rec.get('min', 30)
        egg_max = egg_rec.get('max', 70)
        if total_intake['eggs'] < egg_min * 0.5:
            warnings.append(f"🥚 蛋类摄入严重不足（当前{total_intake['eggs']}g，推荐{egg_min}-{egg_max}g/天），建议补充")
        elif total_intake['eggs'] < egg_min:
            warnings.append(f"🥚 蛋类摄入略少（当前{total_intake['eggs']}g，推荐{egg_min}-{egg_max}g/天），建议适当增加")
        elif total_intake['eggs'] > egg_max:
            warnings.append(f"⚠️ 蛋类摄入超标（当前{total_intake['eggs']}g，推荐{egg_min}-{egg_max}g/天），建议控制")
    else:
        # 降级方案：使用简化的预警逻辑
        for food_type in ['vegetables', 'fruits', 'meat', 'eggs']:
            amount = total_intake.get(food_type, 0)  # 🔑 修复：使用今日总和而非单条记录
            if amount > 0:
                if food_type == 'meat' and total_intake['meat'] > 300:
                    warnings.append("⚠️ 肉类摄入偏高,建议减少红肉,增加鱼类")
                elif food_type == 'vegetables' and total_intake['vegetables'] < 100:
                    warnings.append("🥬 蔬菜摄入严重不足,建议增加至300g以上")

    return jsonify({
        'success': True,
        'record': intake_record,
        'warnings': warnings,
        'total_intake': total_intake
    })


@bp.route('/api/shopping/preferences', methods=['GET', 'POST'])
def shopping_preferences():
    """读写常用采购地区，不保存 AI 对话内容。"""
    current_data = load_data()
    preferences = current_data.get('shopping_preferences') or {}
    if request.method == 'GET':
        return jsonify({'success': True, 'preferences': preferences})
    body = request.get_json(silent=True) or {}
    preferences['province'] = str(body.get('province') or '')[:30]
    preferences['city'] = str(body.get('city') or '')[:30]
    preferences.setdefault('price_samples', [])
    current_data['shopping_preferences'] = preferences
    save_data(current_data)
    return jsonify({'success': True, 'preferences': preferences})


@bp.route('/api/shopping/price-feedback', methods=['POST'])
def shopping_price_feedback():
    """保存用户输入的实际采购总价，最多保留 20 条样本。"""
    body = request.get_json(silent=True) or {}
    try:
        actual_total = round(float(body.get('actual_total')), 2)
        people_num = max(1, min(int(body.get('people_num', 1)), 20))
        if not 0 < actual_total <= 1000000:
            raise ValueError
    except (TypeError, ValueError):
        return jsonify({'success': False, 'error': '请输入有效的实际总价'}), 400
    region = re.sub(r'[\r\n\t]+', ' ', str(body.get('region') or '')).strip()[:60]
    dishes = re.sub(r'[\r\n\t]+', ' ', str(body.get('dishes') or '')).strip()[:120]
    if not region:
        return jsonify({'success': False, 'error': '请先选择采购地区'}), 400
    current_data = load_data()
    preferences = current_data.get('shopping_preferences') or {}
    samples = preferences.get('price_samples') or []
    samples.append({
        'region': region, 'dishes': dishes, 'people_num': people_num,
        'actual_total': actual_total, 'date': now_china().date().isoformat()
    })
    preferences['price_samples'] = samples[-20:]
    current_data['shopping_preferences'] = preferences
    save_data(current_data)
    return jsonify({'success': True, 'sample_count': len(preferences['price_samples'])})



@bp.route('/api/fridge/add', methods=['POST'])
def add_fridge_item():
    """添加冰箱食材（同名+同单位自动合并数量，避免重复条目堆积）"""
    data = request.get_json(silent=True) or {}
    name = str(data.get('name') or '').strip()[:30]
    if not name:
        return jsonify({'success': False, 'error': '请输入食材名称'}), 400
    try:
        quantity = round(float(data.get('quantity', 0)), 1)
        if not 0 <= quantity <= 100000:
            raise ValueError
    except (TypeError, ValueError):
        return jsonify({'success': False, 'error': '数量必须是 0 到 100000 之间的数字'}), 400
    unit = str(data.get('unit') or 'g').strip()[:10] or 'g'
    expiry_date = str(data.get('expiry_date') or '').strip()[:10]
    if expiry_date:
        try:
            date.fromisoformat(expiry_date)
        except ValueError:
            return jsonify({'success': False, 'error': '保质期日期格式不正确'}), 400

    current_data = load_data()
    if 'fridge_inventory' not in current_data:
        current_data['fridge_inventory'] = []

    inventory = current_data['fridge_inventory']
    # 同名 + 同单位 → 合并数量（新保质期若填写则覆盖，体现用户最新意图）
    merged = False
    existing = next(
        (it for it in inventory
         if isinstance(it, dict) and it.get('name') == name and (it.get('unit') or 'g') == unit),
        None
    )
    if existing is not None:
        try:
            base_quantity = round(float(existing.get('quantity', 0)), 1)
        except (TypeError, ValueError):
            base_quantity = 0
        existing['quantity'] = min(100000, round(base_quantity + quantity, 1))
        if expiry_date:
            existing['expiry_date'] = expiry_date
        merged = True
    else:
        inventory.append({
            'id': str(uuid.uuid4()),
            'name': name,
            'quantity': quantity,
            'unit': unit,
            'expiry_date': expiry_date,
            'added_date': now_china().strftime('%Y-%m-%d')
        })
    save_data(current_data)

    enriched = annotate_fridge_expiry(current_data['fridge_inventory'])
    return jsonify({'success': True, 'merged': merged,
                    'inventory': enriched,
                    'expiry_summary': summarize_fridge_expiry(enriched)})

@bp.route('/api/fridge/list', methods=['GET'])
def list_fridge_items():
    """列出冰箱食材（旧数据无 id 的条目自动补齐并固化，供按 id 删除使用）"""
    current_data = load_data()
    inventory = current_data.get('fridge_inventory', [])
    changed = False
    for item in inventory:
        if isinstance(item, dict) and not item.get('id'):
            item['id'] = str(uuid.uuid4())
            changed = True
    if changed:
        save_data(current_data)
    enriched = annotate_fridge_expiry(inventory)
    return jsonify({'success': True, 'inventory': enriched, 'expiry_summary': summarize_fridge_expiry(enriched)})

@bp.route('/api/fridge/delete/<identifier>', methods=['DELETE'])
def delete_fridge_item(identifier):
    """删除冰箱食材：优先按记录 id 精确定位；纯数字视为旧版列表索引（兼容旧缓存前端）。"""
    current_data = load_data()
    inventory = current_data.get('fridge_inventory', [])

    index = next(
        (i for i, it in enumerate(inventory)
         if isinstance(it, dict) and it.get('id') == identifier),
        None
    )
    if index is None and identifier.isdigit():
        index = int(identifier)

    if index is not None and 0 <= index < len(inventory):
        inventory.pop(index)
        current_data['fridge_inventory'] = inventory
        save_data(current_data)
        enriched = annotate_fridge_expiry(inventory)
        return jsonify({'success': True, 'inventory': enriched, 'expiry_summary': summarize_fridge_expiry(enriched)})
    else:
        return jsonify({'success': False, 'error': '条目不存在或已被删除'}), 404

def _locate_today_record(records, identifier):
    """在今日记录中定位目标记录：优先按 id 精确匹配，纯数字视为旧版「今日列表索引」。

    返回记录在总列表中的下标；找不到返回 None。
    按 id 定位可避免「两条内容完全相同的记录永远命中第一条」以及
    多端并发下索引错位导致的删改错条目问题。
    """
    today = now_china().strftime('%Y-%m-%d')
    today_records = [r for r in records if isinstance(r, dict) and r.get('date') == today]
    pos_in_today = next(
        (i for i, r in enumerate(today_records) if r.get('id') == identifier),
        None
    )
    if pos_in_today is None:
        if not (identifier.isdigit() and 0 <= int(identifier) < len(today_records)):
            return None
        pos_in_today = int(identifier)
    return records.index(today_records[pos_in_today])

@bp.route('/api/intake/edit/<identifier>', methods=['PUT'])
def edit_intake_record(identifier):
    """编辑摄入记录（按记录 id 定位）"""
    data = request.get_json(silent=True) or {}
    current_data = load_data()
    records = current_data.get('daily_intake_records', [])

    original_index = _locate_today_record(records, identifier)
    if original_index is None:
        return jsonify({'success': False, 'error': '记录不存在或已被删除'}), 404

    try:
        records[original_index].update(
            validate_intake_values(data, records[original_index])
        )
    except (TypeError, ValueError) as exc:
        return jsonify({'success': False, 'error': str(exc)}), 400
    meal_type = str(data.get('meal_type') or records[original_index].get('meal_type') or '')
    if meal_type in VALID_MEAL_TYPES:
        records[original_index]['meal_type'] = meal_type

    current_data['daily_intake_records'] = records
    save_data(current_data)

    return jsonify({'success': True, 'records': records})

@bp.route('/api/intake/delete/<identifier>', methods=['DELETE'])
def delete_intake_record(identifier):
    """删除摄入记录（按记录 id 定位）"""
    current_data = load_data()
    records = current_data.get('daily_intake_records', [])

    original_index = _locate_today_record(records, identifier)
    if original_index is None:
        return jsonify({'success': False, 'error': '记录不存在或已被删除'}), 404

    records.pop(original_index)

    current_data['daily_intake_records'] = records
    save_data(current_data)

    return jsonify({'success': True, 'records': records})

@bp.route('/api/intake/update/<identifier>', methods=['PUT'])
def update_intake_record(identifier):
    """🆕 更新摄入记录 - 允许用户手动修改摄入量（按记录 id 定位）"""
    data = request.get_json(silent=True) or {}
    current_data = load_data()
    records = current_data.get('daily_intake_records', [])

    original_index = _locate_today_record(records, identifier)
    if original_index is None:
        return jsonify({'success': False, 'error': '记录不存在或已被删除'}), 404

    try:
        records[original_index].update(validate_intake_values(data))
    except (TypeError, ValueError) as exc:
        return jsonify({'success': False, 'error': str(exc)}), 400
    meal_type = str(data.get('meal_type') or records[original_index].get('meal_type') or '')
    if meal_type in VALID_MEAL_TYPES:
        records[original_index]['meal_type'] = meal_type

    log_info('%s', f"\n✏️ [update_intake] 更新记录 {identifier}:")
    log_info('%s', f"   蔬菜: {records[original_index]['vegetables']}g")
    log_info('%s', f"   水果: {records[original_index]['fruits']}g")
    log_info('%s', f"   肉类: {records[original_index]['meat']}g")
    log_info('%s', f"   蛋类: {records[original_index]['eggs']}g")
    current_data['daily_intake_records'] = records
    save_data(current_data)

    return jsonify({'success': True, 'record': records[original_index]})

@bp.route('/api/intake/history/7days', methods=['GET'])
def get_7days_history():
    """获取滚动近 7 天摄入历史"""
    current_data = load_data()
    records = current_data.get('daily_intake_records', [])

    # 从今天倒序获取 7 天；第 8 天及更早记录已由持久化清理逻辑删除。
    today = now_china().date()
    dates = [
        (today - timedelta(days=i)).isoformat()
        for i in range(7)
    ]

    # 按日期分组统计
    history = []
    for day in dates:
        day_records = [r for r in records if r.get('date') == day]
        if day_records:
            total = {
                'date': day,
                'vegetables': sum(r.get('vegetables', 0) for r in day_records),
                'fruits': sum(r.get('fruits', 0) for r in day_records),
                'meat': sum(r.get('meat', 0) for r in day_records),
                'eggs': sum(r.get('eggs', 0) for r in day_records),
                'record_count': len(day_records)
            }
            history.append(total)

    return jsonify({'success': True, 'history': history})

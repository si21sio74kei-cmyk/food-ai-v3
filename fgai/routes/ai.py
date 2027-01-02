"""AI generation, streaming SSE, nutrition assessment, and shopping list routes."""

from __future__ import annotations

import json
import re

from flask import Blueprint, Response, jsonify, request, stream_with_context

from ..ai_client import call_ai_api, call_ai_api_stream, extract_ai_stream_error
from ..config import now_china, rt
from ..eco import calculate_impact, parse_dining_preferences
from ..nutrition import (
    build_daily_recommendation_prompt,
    generate_daily_recommendation,
    generate_multi_group_nutrition_report,
    generate_nutrition_report,
    generate_personalized_plan,
    get_nutrition_standard,
    nutrition_assessment,
)
from ..prompts import build_recipe_prompt, shopping_price_context
from ..storage import (
    CHAT_MEMORY_MAX_AGE,
    CHAT_MEMORY_STORE_LIMIT,
    annotate_fridge_expiry,
    get_current_user,
    load_data,
    sanitize_chat_history,
    save_data,
)

bp = Blueprint('ai', __name__)

_INGREDIENT_SPLIT_RE = re.compile(r'[,，、;；\n]+')
_FRIDGE_RECIPE_PRIORITY = {'urgent': 0, 'soon': 1, 'fresh': 2, 'unknown': 3}
_FRIDGE_RECIPE_LIMIT = 6


def _parse_ingredient_list(raw) -> list[str]:
    """兼容中英文逗号、顿号、分号与换行拆分食材并保序去重。"""
    seen: set[str] = set()
    items: list[str] = []
    for part in _INGREDIENT_SPLIT_RE.split(str(raw or '')):
        cleaned = part.strip()
        if not cleaned:
            continue
        key = cleaned.lower()
        if key not in seen:
            seen.add(key)
            items.append(cleaned)
    return items


def _resolve_recipe_ingredients(custom_ingredients: str, use_fridge: bool) -> tuple[list[str], list[str], list[str]]:
    """合并用户输入与冰箱可用食材（临期优先、跳过已过期、同名去重）。

    返回: (combined_ingredients, user_ingredients, fridge_used_names)
    """
    user_ingredients = _parse_ingredient_list(custom_ingredients)
    fridge_used: list[str] = []

    if use_fridge:
        raw_inventory = load_data().get('fridge_inventory', [])
        enriched = annotate_fridge_expiry(raw_inventory)
        usable = [
            it for it in enriched
            if isinstance(it, dict) and str(it.get('name') or '').strip() and it.get('expiry_status') != 'expired'
        ]
        usable.sort(
            key=lambda it: (
                _FRIDGE_RECIPE_PRIORITY.get(it.get('expiry_status') or 'unknown', 3),
                it.get('days_left') if isinstance(it.get('days_left'), int) else 9999,
            )
        )
        seen_fridge: set[str] = set()
        for item in usable:
            name = str(item.get('name') or '').strip()
            key = name.lower()
            if key not in seen_fridge:
                seen_fridge.add(key)
                fridge_used.append(name)
            if len(fridge_used) >= _FRIDGE_RECIPE_LIMIT:
                break

    combined: list[str] = []
    seen_all: set[str] = set()
    for name in user_ingredients + fridge_used:
        key = name.lower()
        if key not in seen_all:
            seen_all.add(key)
            combined.append(name)
    return combined, user_ingredients, fridge_used

# 注入 AI 上下文的记忆条数上限：只带最近 12 条，控制 token 成本。
CHAT_MEMORY_CONTEXT_MESSAGES = 12
CHAT_MEMORY_MESSAGE_MAX_CHARS = 600

# 单条用户消息长度上限：防止超长文本放大 AI token 成本与请求耗时。
CHAT_MESSAGE_MAX_LENGTH = 8000
CHAT_MESSAGE_TOO_LONG_ERROR = '消息过长，请控制在 8000 字以内'


def _load_chat_memory():
    """读取当前登录用户的对话记忆（顺带惰性清理过期条目）。游客返回空。"""
    user = get_current_user()
    if not user:
        return False, []
    data = load_data()
    history = sanitize_chat_history(data.get('chat_history') or [])
    if history != (data.get('chat_history') or []):
        # 有过期条目被清理 → 回写，落实"超过 3 天自动清空重置"
        data['chat_history'] = history
        save_data(data, allow_chat_history=True)
    return True, history


def _build_memory_prompt_block(history, language):
    """把近 3 天对话记忆拼成提示词块（最多 12 条、每条截断防 token 爆炸）。"""
    recent = history[-CHAT_MEMORY_CONTEXT_MESSAGES:]
    lines = []
    for entry in recent:
        role = '用户' if entry['role'] == 'user' else ('User' if language == 'en-US' else '助手')
        content = entry['content'][:CHAT_MEMORY_MESSAGE_MAX_CHARS]
        lines.append(f"{role}: {content}")
    if not lines:
        return ''
    if language == 'en-US':
        header = "[Conversation memory from the last 3 days (for reference; do not repeat it verbatim)]"
    else:
        header = "【近 3 天对话记忆（仅供参考上下文，不要主动复述）】"
    return f"\n{header}\n" + "\n".join(lines) + "\n"


def _append_chat_entry(role, content):
    """把单条消息写入当前登录用户的对话记忆（写失败静默忽略，不影响对话）。"""
    if role not in ('user', 'assistant'):
        return
    content = str(content or '').strip()
    if not content:
        return
    try:
        ts = now_china().isoformat()
        data = load_data()
        history = sanitize_chat_history(data.get('chat_history') or [])
        history.append({'role': role, 'content': content[:2000], 'ts': ts})
        data['chat_history'] = history[-CHAT_MEMORY_STORE_LIMIT:]
        save_data(data, allow_chat_history=True)
    except Exception:
        pass

@bp.route('/api/generate_recipe', methods=['POST'])
def generate_recipe():
    """生成智能食谱"""
    data = request.get_json(silent=True) or {}
    custom_ingredients = data.get('custom_ingredients', '')
    meal_type = data.get('meal_type', 'home')
    use_fridge = data.get('use_fridge', False)
    language = data.get('language', 'zh-CN')  # 🌐 获取语言设置

    try:
        people_num, appetite = parse_dining_preferences(data, 3, 1.0)
    except (TypeError, ValueError) as exc:
        return jsonify({'success': False, 'error': str(exc)}), 400

    # 解析食材（兼容中英文逗号/顿号，开启冰箱联动时临期优先且去重、跳过已过期）
    ingredients, user_ingredients, fridge_used = _resolve_recipe_ingredients(custom_ingredients, bool(use_fridge))

    if not ingredients:
        if use_fridge:
            error_msg = (
                '请输入食材或先在「冰箱」中添加未过期食材'
                if language == 'zh-CN'
                else 'Please enter an ingredient or add fresh items to your Fridge first'
            )
        else:
            error_msg = '请至少输入一种食材' if language == 'zh-CN' else 'Please enter at least one ingredient'
        return jsonify({'success': False, 'error': error_msg})

    # 🌐 使用多语言 Prompt 构建函数
    prompt = build_recipe_prompt(
        ingredients,
        people_num,
        meal_type,
        appetite,
        bool(use_fridge),
        language,
        user_ingredients=user_ingredients,
        fridge_ingredients=fridge_used,
    )

    try:
        api_result = rt('call_ai_api', call_ai_api)(prompt, api_type="auto")

        if api_result['success']:
            # 计算环保影响
            impact = calculate_impact(ingredients, people_num, appetite, meal_type)

            return jsonify({
                'success': True,
                'recipe': api_result['content'],
                'impact': impact,
                'fridge_used': fridge_used,
            })
        else:
            return jsonify({
                'success': False,
                'error': f"AI 生成失败:{api_result.get('error', '未知错误')}"
            })
    except Exception as e:
        return jsonify({'success': False, 'error': f'服务器错误:{str(e)}'})

@bp.route('/api/calculate_impact', methods=['POST'])
def calculate_impact_api():
    """仅计算环保影响，不生成食谱（用于实时更新，支持同步计入冰箱食材）"""
    data = request.get_json(silent=True) or {}
    custom_ingredients = data.get('custom_ingredients', '')
    meal_type = data.get('meal_type', 'home')  # 🔑 新增：接收用餐类型
    use_fridge = bool(data.get('use_fridge', False))

    try:
        people_num, appetite = parse_dining_preferences(data, 3, 1.0)
    except (TypeError, ValueError) as exc:
        return jsonify({'success': False, 'error': str(exc)}), 400

    ingredients, _, fridge_used = _resolve_recipe_ingredients(custom_ingredients, use_fridge)

    if not ingredients:
        return jsonify({'success': False, 'error': '请至少输入一种食材'})

    # 使用本地公式快速计算
    impact = calculate_impact(ingredients, people_num, appetite, meal_type)

    return jsonify({
        'success': True,
        'impact': impact,
        'fridge_used': fridge_used,
    })

@bp.route('/api/nutrition_assess', methods=['POST'])
def nutrition_assess():
    """营养评估 - 返回格式化报告"""
    data = request.get_json(silent=True) or {}
    user_intake = data.get('user_intake', {})
    population_group = data.get('population_group', 'adults')
    language = data.get('language', 'zh-CN')  # 🌐 获取语言设置

    try:
        # 检查是否为"以上皆是"模式
        if population_group == 'all':
            # 生成多人群对比报告
            report = generate_multi_group_nutrition_report(user_intake, language)
        else:
            # 生成单人群报告
            report = generate_nutrition_report(user_intake, population_group, language)

        return jsonify({'success': True, 'report': report})
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)})

@bp.route('/api/daily_recommendation', methods=['POST'])
def daily_recommendation():
    """明日饮食推荐（基于今日摄入缺口）"""
    data = request.get_json(silent=True) or {}
    user_intake = data.get('user_intake', {})
    population_group = data.get('population_group', 'adults')
    fridge_items = data.get('fridge_items', [])
    language = data.get('language', 'zh-CN')  # 🌐 获取语言设置

    try:
        people_num, appetite = parse_dining_preferences(data, 1, 1.0)
        recommendation = generate_daily_recommendation(
            user_intake, population_group, fridge_items, language,
            people_num=people_num, appetite=appetite
        )
        return jsonify({'success': True, 'recommendation': recommendation})
    except (TypeError, ValueError) as e:
        return jsonify({'success': False, 'error': str(e)}), 400
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)})

@bp.route('/api/personalized_plan', methods=['POST'])
def personalized_plan():
    """个性化饮食方案"""
    data = request.get_json(silent=True) or {}
    user_intake = data.get('user_intake', {})
    population_group = data.get('population_group', 'adults')
    fridge_items = data.get('fridge_items', [])
    language = data.get('language', 'zh-CN')  # 🌐 获取语言设置

    try:
        plan = generate_personalized_plan(user_intake, population_group, fridge_items, language)
        return jsonify({'success': True, 'plan': plan})
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)})


@bp.route('/api/chat', methods=['POST'])
def chat():
    """AI 对话助手"""
    data = request.get_json(silent=True) or {}
    message = data.get('message', '')
    if not isinstance(message, str) or len(message) > CHAT_MESSAGE_MAX_LENGTH:
        return jsonify({'success': False, 'error': CHAT_MESSAGE_TOO_LONG_ERROR}), 400
    language = data.get('language', 'zh-CN')  # 🌐 获取语言设置

    # 🧠 登录用户 → 注入近 3 天对话记忆；游客保持无记忆
    logged_in, chat_memory = _load_chat_memory()
    if logged_in and message.strip():
        _append_chat_entry('user', message)   # 用户消息即时入库（客户端断开也不丢）
    memory_block = _build_memory_prompt_block(chat_memory, language)

    # 🌐 根据语言构建Prompt
    if language == 'en-US':
        prompt = f"""You are a professional smart recipe assistant.

[Response Requirements]
- Be concise and clear, focus on key points only
- Avoid lengthy explanations and background introductions
- Use bullet points instead of long paragraphs
- Keep responses under 200 words
- Provide practical advice directly
{memory_block}
User question: {message}

Please respond in a friendly and professional tone in English."""
    else:
        prompt = f"""你是一个专业的智能食谱助手。

【回复要求】
- 简洁明了，只回答重点内容
- 避免冗长的解释和背景介绍
- 使用要点列表而非长段落
- 控制在200字以内
- 直接给出实用建议
{memory_block}
用户问题:{message}

请全程使用中文，以友好、专业的语气回答。除必要的单位和专有名词外，不要夹杂英文。"""

    try:
        api_result = rt('call_ai_api', call_ai_api)(prompt, api_type="auto")

        if api_result['success']:
            if logged_in:
                _append_chat_entry('assistant', api_result['content'])
            return jsonify({'success': True, 'reply': api_result['content']})
        else:
            return jsonify({'success': False, 'error': f"AI 回复失败:{api_result.get('error', '未知错误')}"})
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)})



@bp.route('/api/generate_recipe_stream', methods=['POST'])
def generate_recipe_stream():
    """生成智能食谱 - SSE流式输出"""
    data = request.get_json(silent=True) or {}
    custom_ingredients = data.get('custom_ingredients', '')
    meal_type = data.get('meal_type', 'home')
    use_fridge = data.get('use_fridge', False)
    language = data.get('language', 'zh-CN')

    try:
        people_num, appetite = parse_dining_preferences(data, 3, 1.0)
    except (TypeError, ValueError) as exc:
        return jsonify({'success': False, 'error': str(exc)}), 400

    ingredients, user_ingredients, fridge_used = _resolve_recipe_ingredients(custom_ingredients, bool(use_fridge))

    if not ingredients:
        def error_gen():
            if use_fridge:
                msg = (
                    '请输入食材或先在「冰箱」中添加未过期食材'
                    if language == 'zh-CN'
                    else 'Please enter an ingredient or add fresh items to your Fridge first'
                )
            else:
                msg = '请至少输入一种食材' if language == 'zh-CN' else 'Please enter at least one ingredient'
            yield f"data: {json.dumps({'error': msg}, ensure_ascii=False)}\n\n"
        return Response(error_gen(), mimetype='text/event-stream')

    prompt = build_recipe_prompt(
        ingredients,
        people_num,
        meal_type,
        appetite,
        bool(use_fridge),
        language,
        user_ingredients=user_ingredients,
        fridge_ingredients=fridge_used,
    )
    impact = calculate_impact(ingredients, people_num, appetite, meal_type)

    def generate():
        full_content = ""
        for chunk in rt('call_ai_api_stream', call_ai_api_stream)(prompt):
            stream_error = extract_ai_stream_error(chunk)
            if stream_error:
                yield f"data: {json.dumps({'error': stream_error}, ensure_ascii=False)}\n\n"
                return
            full_content += chunk
            yield f"data: {json.dumps({'content': chunk}, ensure_ascii=False)}\n\n"
        yield f"data: {json.dumps({'done': True, 'impact': impact, 'full_content': full_content, 'fridge_used': fridge_used}, ensure_ascii=False)}\n\n"
        yield "data: [DONE]\n\n"

    return Response(
        stream_with_context(generate()),
        mimetype='text/event-stream',
        headers={
            'Cache-Control': 'no-cache',
            'X-Accel-Buffering': 'no',
        }
    )


@bp.route('/api/chat_stream', methods=['POST'])
def chat_stream():
    """AI 对话助手 - SSE流式输出"""
    data = request.get_json(silent=True) or {}
    message = data.get('message', '')
    if not isinstance(message, str) or len(message) > CHAT_MESSAGE_MAX_LENGTH:
        def _too_long():
            yield f"data: {json.dumps({'error': CHAT_MESSAGE_TOO_LONG_ERROR}, ensure_ascii=False)}\n\n"
        return Response(_too_long(), mimetype='text/event-stream')
    language = data.get('language', 'zh-CN')

    # 🧠 登录用户 → 注入近 3 天对话记忆；游客保持无记忆
    logged_in, chat_memory = _load_chat_memory()
    if logged_in and message.strip():
        _append_chat_entry('user', message)   # 用户消息即时入库（客户端断开也不丢）
    memory_block = _build_memory_prompt_block(chat_memory, language)

    if language == 'en-US':
        prompt = f"""You are a professional smart recipe assistant.

[Response Requirements]
- Be concise and clear, focus on key points only
- Avoid lengthy explanations and background introductions
- Use bullet points instead of long paragraphs
- Keep responses under 200 words
- Provide practical advice directly
{memory_block}
User question: {message}

Please respond in a friendly and professional tone in English."""
    else:
        prompt = f"""你是一个专业的智能食谱助手。

【回复要求】
- 简洁明了，只回答重点内容
- 避免冗长的解释和背景介绍
- 使用要点列表而非长段落
- 控制在200字以内
- 直接给出实用建议
{memory_block}
用户问题:{message}

请全程使用中文，以友好、专业的语气回答。除必要的单位和专有名词外，不要夹杂英文。"""

    def generate():
        full_content = ""
        for chunk in rt('call_ai_api_stream', call_ai_api_stream)(prompt):
            stream_error = extract_ai_stream_error(chunk)
            if stream_error:
                yield f"data: {json.dumps({'error': stream_error}, ensure_ascii=False)}\n\n"
                return
            full_content += chunk
            yield f"data: {json.dumps({'content': chunk}, ensure_ascii=False)}\n\n"
        # 🧠 AI 回复写入 3 天记忆（仅登录用户）
        if logged_in:
            _append_chat_entry('assistant', full_content)
        yield f"data: {json.dumps({'done': True, 'full_content': full_content}, ensure_ascii=False)}\n\n"
        yield "data: [DONE]\n\n"

    return Response(
        stream_with_context(generate()),
        mimetype='text/event-stream',
        headers={
            'Cache-Control': 'no-cache',
            'X-Accel-Buffering': 'no',
        }
    )


@bp.route('/api/chat_history', methods=['GET'])
def chat_history():
    """返回当前登录用户近 3 天的对话记忆（供前端回显）；游客返回空列表。"""
    logged_in, history = _load_chat_memory()
    return jsonify({
        'success': True,
        'logged_in': logged_in,
        'memory_days': max(1, int(CHAT_MEMORY_MAX_AGE.total_seconds() // 86400)),
        'messages': [
            {'role': entry['role'], 'content': entry['content'], 'ts': entry['ts']}
            for entry in history
        ]
    })



@bp.route('/api/generate_shopping_list_stream', methods=['POST'])
def generate_shopping_list_stream():
    """生成智能采购清单 - SSE流式输出"""
    data = request.get_json(silent=True) or {}
    dishes = data.get('dishes', '')
    include_budget = data.get('include_budget', True)
    language = data.get('language', 'zh-CN')
    shopping_region = re.sub(r'[\r\n\t]+', ' ', str(data.get('shopping_region', ''))).strip()[:60]
    try:
        people_num, _ = parse_dining_preferences(data, 3, 1.0)
    except (TypeError, ValueError) as exc:
        return jsonify({'success': False, 'error': str(exc)}), 400
    if not shopping_region:
        shopping_region = '中国大陆平均市场'
    current_data = load_data()
    preferences = current_data.get('shopping_preferences') or {}
    province = str(data.get('shopping_province') or '')[:30]
    city = str(data.get('shopping_city') or '')[:30]
    if province or city:
        preferences['province'] = province
        preferences['city'] = city
        current_data['shopping_preferences'] = preferences
        save_data(current_data)
    price_context = shopping_price_context(preferences, shopping_region, language)

    if not dishes:
        def error_gen():
            msg = '请输入想吃的菜品' if language == 'zh-CN' else 'Please enter dish names'
            yield f"data: {json.dumps({'error': msg}, ensure_ascii=False)}\n\n"
        return Response(error_gen(), mimetype='text/event-stream')

    if language == 'en-US':
        budget_instruction = f"""
6. **Budget Estimate for {shopping_region}**
- Estimate using typical recent retail prices at local supermarkets and wet markets in {shopping_region}
- Show the reference unit price, item subtotal, and total in RMB
- Give a reasonable price range and clearly state that actual prices vary by store, season, and brand{price_context}""" if include_budget else ""
        prompt = f"""Please generate a detailed shopping list for the following dishes for [{people_num} servings]:

[Dishes to Cook] {dishes}

Please generate a complete shopping list including:

1️⃣ **Categorized by Supermarket Sections**
- 🥬 Vegetables Section: xxx
- 🥩 Meat Section: xxx
- 🐟 Seafood Section: xxx
- 🍞 Grains & Oils Section: xxx
- 🧂 Condiments Section: xxx
- 🥛 Dairy Section: xxx
- ❄️ Frozen Foods Section: xxx

2️⃣ **Precise Quantities** (considering {people_num} servings)
- Label specific quantities for each ingredient (grams/pieces/ml)
- Provide suggested amounts for seasonings

3️⃣ **Selection Tips**
- How to choose fresh ingredients
- Precautions

4️⃣ **Storage Recommendations**
- Which ingredients need refrigeration
- Shelf life reminders

5️⃣ **Alternatives**
- What are the substitutes if certain ingredients are unavailable{budget_instruction}

Please present in a clear table or list format for easy use while shopping.

Please respond entirely in English."""
    else:
        budget_instruction = f"""
6. **{shopping_region}预算估算**
- 参考{shopping_region}近期普通超市及菜市场的常见零售价格
- 标出每种食材的参考单价、小计和人民币总价
- 给出合理价格区间，并明确提示实际价格会因门店、季节和品牌而变化{price_context}""" if include_budget else ""
        prompt = f"""请为以下【{people_num}人份】的菜品生成详细的采购清单：

【想吃的菜品】{dishes}

请生成完整的购物清单，包含以下内容：

1️⃣ **按超市区域分类**
- 🥬 蔬菜区：xxx
- 🥩 肉类区：xxx
- 🐟 水产区：xxx
- 🍞 粮油副食区：xxx
- 🧂 调味品区：xxx
- 🥛 乳制品区：xxx
- ❄️ 冷冻食品区：xxx

2️⃣ **精确用量**（考虑{people_num}人份）
- 每种食材标注具体用量（克/个/毫升）
- 适量调味料也要给出建议用量

3️⃣ **挑选建议**
- 如何挑选新鲜食材
- 注意事项

4️⃣ **储存建议**
- 哪些食材需要冷藏
- 保质期提醒

5️⃣ **替代方案**
- 如果某些食材买不到，有什么替代品{budget_instruction}

请用清晰的表格或列表格式呈现，方便用户在超市购物时使用。"""

    def generate():
        full_content = ""
        for chunk in rt('call_ai_api_stream', call_ai_api_stream)(prompt):
            stream_error = extract_ai_stream_error(chunk)
            if stream_error:
                yield f"data: {json.dumps({'error': stream_error}, ensure_ascii=False)}\n\n"
                return
            full_content += chunk
            yield f"data: {json.dumps({'content': chunk}, ensure_ascii=False)}\n\n"
        yield f"data: {json.dumps({'done': True, 'full_content': full_content}, ensure_ascii=False)}\n\n"
        yield "data: [DONE]\n\n"

    return Response(
        stream_with_context(generate()),
        mimetype='text/event-stream',
        headers={
            'Cache-Control': 'no-cache',
            'X-Accel-Buffering': 'no',
        }
    )


@bp.route('/api/generate_daily_recommendation_stream', methods=['POST'])
def generate_daily_recommendation_stream():
    """生成明日饮食推荐 - SSE流式输出（基于今日摄入缺口）"""
    current_data = load_data()
    population_group = current_data.get('population_group', 'adults')
    fridge_items = [
        it for it in annotate_fridge_expiry(current_data.get('fridge_inventory', []))
        if isinstance(it, dict) and it.get('expiry_status') != 'expired'
    ]

    body = request.get_json(silent=True) or {}
    language = body.get('language', 'zh-CN')
    try:
        people_num, appetite = parse_dining_preferences(body, 1, 1.0)
    except (TypeError, ValueError) as exc:
        return jsonify({'success': False, 'error': str(exc)}), 400

    today = now_china().strftime('%Y-%m-%d')
    all_records = current_data.get('daily_intake_records', [])
    today_records = [r for r in all_records if r.get('date') == today]

    if today_records:
        # 🔐 真实数据：汇总今日全部摄入记录（不限条数）
        user_intake = {
            'vegetables': sum(r.get('vegetables', 0) for r in today_records),
            'fruits': sum(r.get('fruits', 0) for r in today_records),
            'meat': sum(r.get('meat', 0) for r in today_records),
            'eggs': sum(r.get('eggs', 0) for r in today_records)
        }
    else:
        user_intake = {'vegetables': 0, 'fruits': 0, 'meat': 0, 'eggs': 0}

    try:
        if population_group == 'all':
            groups = ['adults', 'teens', 'children', 'elderly']
            if language == 'en-US':
                group_names = {'adults': 'Adults (18-60)', 'teens': 'Teens (13-17)', 'children': 'Children (6-12)', 'elderly': 'Elderly (60+)'}
            else:
                group_names = {'adults': '成年人 (18-60岁)', 'teens': '青少年 (13-17岁)', 'children': '儿童 (6-12岁)', 'elderly': '老年人 (60岁以上)'}

            # 为每个人群做营养评估，找出各自的缺口
            group_assessments = {}
            for group in groups:
                assessment = nutrition_assessment(user_intake, group, language)
                group_assessments[group] = assessment

            # 构建包含营养标准对比的详细 prompt
            if language == 'en-US':
                intake_summary = f"""Today's total intake:
  - Vegetables: {user_intake.get('vegetables', 0)}g
  - Fruits: {user_intake.get('fruits', 0)}g
  - Meat: {user_intake.get('meat', 0)}g
  - Eggs: {user_intake.get('eggs', 0)}g"""

                group_details = []
                for group in groups:
                    assessment = group_assessments[group]
                    standard = get_nutrition_standard(group)
                    recs = standard.get('daily_recommendations', {}) if standard else {}
                    group_detail = f"""
### {group_names[group]}
- Daily standard: Vegetables {recs.get('vegetables',{}).get('min','?')}-{recs.get('vegetables',{}).get('max','?')}g, Fruits {recs.get('fruits',{}).get('min','?')}-{recs.get('fruits',{}).get('max','?')}g, Meat {recs.get('meat',{}).get('min','?')}-{recs.get('meat',{}).get('max','?')}g, Eggs {recs.get('eggs',{}).get('min','?')}-{recs.get('eggs',{}).get('max','?')}g
- Deficiencies: {', '.join([assessment[k]['chinese_name'] + f" (gap: {assessment[k]['gap']}g)" for k, v in assessment.items() if v['status'] in ('不足', 'Insufficient')]) if any(v['status'] in ('不足', 'Insufficient') for v in assessment.values()) else '✅ All categories meet standards'}"""
                    group_details.append(group_detail)

                prompt = f"""You are a professional nutritionist. Based on TODAY's intake, generate TOMORROW's dietary recommendations for ALL population groups in one household.

{intake_summary}

【Tomorrow's serving target】
- Serve {people_num} people with a personal portion factor of {appetite}
- Today's intake is the account holder's ONE-PERSON intake and must not be multiplied during assessment
- All ingredient amounts and the combined shopping list must show TOTAL quantities for {people_num} diners, scaled by {appetite}

【Nutrition assessment by group (WHO/food-based dietary reference framework)】
The SAME intake data may be sufficient for one group but deficient for another:
{"".join(group_details)}

【⚠️ CORE TASK — Recommend TOMORROW's meals for each group】
1. For EACH group, recommend 1-2 TOMORROW dishes that specifically address THEIR deficiencies
2. Prioritize foods from the deficient categories for each group
3. Consider each group's digestion characteristics (elderly: soft food, children: fun/bite-sized, etc.)
4. If you can recommend dishes that work for multiple groups, note that

【Output Format】
## Today's Overall Assessment (one sentence)
## Tomorrow's Recommendations by Group
### Adults
### Teens
### Children
### Elderly
## Shopping List (combined)

【Requirements】
- Focus on addressing each group's specific nutrition gaps
- Use numbered lists for dishes
- Keep each group's section under 120 words
- Be specific about ingredient amounts

Please respond entirely in English."""
            else:
                intake_summary = f"""今日总摄入:
  - 蔬菜: {user_intake.get('vegetables', 0)}g
  - 水果: {user_intake.get('fruits', 0)}g
  - 肉类: {user_intake.get('meat', 0)}g
  - 蛋类: {user_intake.get('eggs', 0)}g"""

                group_details = []
                for group in groups:
                    assessment = group_assessments[group]
                    standard = get_nutrition_standard(group)
                    recs = standard.get('daily_recommendations', {}) if standard else {}
                    group_detail = f"""
### {group_names[group]}
- 每日标准: 蔬菜{recs.get('vegetables',{}).get('min','?')}-{recs.get('vegetables',{}).get('max','?')}g, 水果{recs.get('fruits',{}).get('min','?')}-{recs.get('fruits',{}).get('max','?')}g, 肉类{recs.get('meat',{}).get('min','?')}-{recs.get('meat',{}).get('max','?')}g, 蛋类{recs.get('eggs',{}).get('min','?')}-{recs.get('eggs',{}).get('max','?')}g
- 摄入缺口: {', '.join([assessment[k]['chinese_name'] + f" (差{assessment[k]['gap']}g)" for k, v in assessment.items() if v['status'] in ('不足', 'Insufficient')]) if any(v['status'] in ('不足', 'Insufficient') for v in assessment.values()) else '✅ 所有类别均达标'}"""
                    group_details.append(group_detail)

                prompt = f"""你是一位专业营养师。请根据**今日**的摄入数据，为一个家庭中的所有人群生成**明日**饮食推荐。

{intake_summary}

【明日份量目标】
- 就餐人数：{people_num} 人；个人饭量系数：{appetite}
- 今日摄入是账号本人 1 人的实际摄入，评估时不得乘以人数
- 明日食材和综合采购清单必须给出 {people_num} 人总量，并按 {appetite} 饭量系数调整

【各人群营养评估（WHO 健康饮食原则 + 食物膳食指南参考框架）】
同样的摄入量，对不同人群意味着不同的缺口：
{"".join(group_details)}

【⚠️ 核心任务 — 推荐明日食谱】
1. 针对每个人群的具体营养缺口，各推荐 1-2 道**明日**补充菜品
2. 优先推荐缺口类别中的食材
3. 考虑各人群的消化特点（老年人：软烂易消化，儿童：趣味小份，青少年：营养丰富）
4. 如果有适合多个人群的菜品，可以标注出来

【输出格式】
## 今日总体评估（一句话）
## 明日各人群推荐
### 成年人
### 青少年
### 儿童
### 老年人
## 综合采购清单

【要求】
- 围绕补充各人群的营养缺口
- 菜品用有序数字列表
- 每个人群控制在 120 字以内
- 标注食材具体用量
- 请全程使用中文回答，除必要的单位和专有名词外不要夹杂英文"""

            def generate():
                full_content = ""
                for chunk in rt('call_ai_api_stream', call_ai_api_stream)(prompt):
                    stream_error = extract_ai_stream_error(chunk)
                    if stream_error:
                        yield f"data: {json.dumps({'error': stream_error}, ensure_ascii=False)}\n\n"
                        return
                    full_content += chunk
                    yield f"data: {json.dumps({'content': chunk}, ensure_ascii=False)}\n\n"
                yield f"data: {json.dumps({'done': True, 'full_content': full_content, 'is_multi_group': True}, ensure_ascii=False)}\n\n"
                yield "data: [DONE]\n\n"

            return Response(
                stream_with_context(generate()),
                mimetype='text/event-stream',
                headers={
                    'Cache-Control': 'no-cache',
                    'X-Accel-Buffering': 'no',
                }
            )

        else:
            prompt = build_daily_recommendation_prompt(
                user_intake, population_group, fridge_items, language,
                people_num=people_num, appetite=appetite
            )

            def generate():
                full_content = ""
                for chunk in rt('call_ai_api_stream', call_ai_api_stream)(prompt):
                    stream_error = extract_ai_stream_error(chunk)
                    if stream_error:
                        yield f"data: {json.dumps({'error': stream_error}, ensure_ascii=False)}\n\n"
                        return
                    full_content += chunk
                    yield f"data: {json.dumps({'content': chunk}, ensure_ascii=False)}\n\n"
                yield f"data: {json.dumps({'done': True, 'full_content': full_content}, ensure_ascii=False)}\n\n"
                yield "data: [DONE]\n\n"

            return Response(
                stream_with_context(generate()),
                mimetype='text/event-stream',
                headers={
                    'Cache-Control': 'no-cache',
                    'X-Accel-Buffering': 'no',
                }
            )

    except Exception as e:
        # 注意：except 块结束后 `e` 会被 Python 自动清空（PEP 3110）。
        # 延迟执行的生成器闭包若直接引用 `e`，届时只能拿到 None，故用默认参数提前绑定。
        error_msg = str(e)

        def error_gen(_msg=error_msg):
            yield f"data: {json.dumps({'error': _msg}, ensure_ascii=False)}\n\n"
        return Response(error_gen(), mimetype='text/event-stream')



@bp.route('/api/generate_shopping_list', methods=['POST'])
def generate_shopping_list():
    """生成智能采购清单"""
    data = request.get_json(silent=True) or {}
    dishes = data.get('dishes', '')
    include_budget = data.get('include_budget', True)
    language = data.get('language', 'zh-CN')  # 🌐 获取语言设置
    shopping_region = re.sub(r'[\r\n\t]+', ' ', str(data.get('shopping_region', ''))).strip()[:60]
    try:
        people_num, _ = parse_dining_preferences(data, 3, 1.0)
    except (TypeError, ValueError) as exc:
        return jsonify({'success': False, 'error': str(exc)}), 400
    if not shopping_region:
        shopping_region = '中国大陆平均市场'
    current_data = load_data()
    preferences = current_data.get('shopping_preferences') or {}
    province = str(data.get('shopping_province') or '')[:30]
    city = str(data.get('shopping_city') or '')[:30]
    if province or city:
        preferences['province'] = province
        preferences['city'] = city
        current_data['shopping_preferences'] = preferences
        save_data(current_data)
    price_context = shopping_price_context(preferences, shopping_region, language)

    if not dishes:
        error_msg = '请输入想吃的菜品' if language == 'zh-CN' else 'Please enter dish names'
        return jsonify({'success': False, 'error': error_msg})

    # 🌐 根据语言构建Prompt
    if language == 'en-US':
        budget_instruction = f"""
6. **Budget Estimate for {shopping_region}**
- Estimate using typical recent retail prices at local supermarkets and wet markets in {shopping_region}
- Show the reference unit price, item subtotal, and total in RMB
- Give a reasonable price range and clearly state that actual prices vary by store, season, and brand{price_context}""" if include_budget else ""

        prompt = f"""Please generate a detailed shopping list for the following dishes for [{people_num} servings]:

[Dishes to Cook] {dishes}

Please generate a complete shopping list including:

1️⃣ **Categorized by Supermarket Sections**
- 🥬 Vegetables Section: xxx
- 🥩 Meat Section: xxx
- 🐟 Seafood Section: xxx
- 🍞 Grains & Oils Section: xxx
- 🧂 Condiments Section: xxx
- 🥛 Dairy Section: xxx
- ❄️ Frozen Foods Section: xxx

2️⃣ **Precise Quantities** (considering {people_num} servings)
- Label specific quantities for each ingredient (grams/pieces/ml)
- Provide suggested amounts for seasonings

3️⃣ **Selection Tips**
- How to choose fresh ingredients
- Precautions

4️⃣ **Storage Recommendations**
- Which ingredients need refrigeration
- Shelf life reminders

5️⃣ **Alternatives**
- What are the substitutes if certain ingredients are unavailable{budget_instruction}

Please present in a clear table or list format for easy use while shopping.

Please respond entirely in English."""
    else:
        budget_instruction = f"""
6. **{shopping_region}预算估算**
- 参考{shopping_region}近期普通超市及菜市场的常见零售价格
- 标出每种食材的参考单价、小计和人民币总价
- 给出合理价格区间，并明确提示实际价格会因门店、季节和品牌而变化{price_context}""" if include_budget else ""

        prompt = f"""请为以下【{people_num}人份】的菜品生成详细的采购清单：

【想吃的菜品】{dishes}

请生成完整的购物清单，包含以下内容：

1️⃣ **按超市区域分类**
- 🥬 蔬菜区：xxx
- 🥩 肉类区：xxx
- 🐟 水产区：xxx
- 🍞 粮油副食区：xxx
- 🧂 调味品区：xxx
- 🥛 乳制品区：xxx
- ❄️ 冷冻食品区：xxx

2️⃣ **精确用量**（考虑{people_num}人份）
- 每种食材标注具体用量（克/个/毫升）
- 适量调味料也要给出建议用量

3️⃣ **挑选建议**
- 如何挑选新鲜食材
- 注意事项

4️⃣ **储存建议**
- 哪些食材需要冷藏
- 保质期提醒

5️⃣ **替代方案**
- 如果某些食材买不到，有什么替代品{budget_instruction}

请用清晰的表格或列表格式呈现，方便用户在超市购物时使用。"""

    try:
        api_result = rt('call_ai_api', call_ai_api)(prompt, api_type="auto")

        if api_result['success']:
            return jsonify({'success': True, 'shopping_list': api_result['content']})
        else:
            return jsonify({'success': False, 'error': f"AI 生成失败:{api_result.get('error', '未知错误')}"})
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)})

@bp.route('/api/generate_daily_recommendation', methods=['POST'])
def generate_daily_recommendation_route():
    """生成明日饮食推荐（基于今日摄入缺口）"""
    current_data = load_data()
    population_group = current_data.get('population_group', 'adults')
    fridge_items = [
        it for it in annotate_fridge_expiry(current_data.get('fridge_inventory', []))
        if isinstance(it, dict) and it.get('expiry_status') != 'expired'
    ]

    # 🌐 从请求中获取语言设置
    body = request.get_json(silent=True) or {}
    language = body.get('language', 'zh-CN')
    try:
        people_num, appetite = parse_dining_preferences(body, 1, 1.0)
    except (TypeError, ValueError) as exc:
        return jsonify({'success': False, 'error': str(exc)}), 400

    # 获取用户今日总摄入数据
    today = now_china().strftime('%Y-%m-%d')
    all_records = current_data.get('daily_intake_records', [])
    today_records = [r for r in all_records if r.get('date') == today]

    if today_records:
        # 🔐 真实数据：汇总今日全部摄入记录（不限条数）
        user_intake = {
            'vegetables': sum(r.get('vegetables', 0) for r in today_records),
            'fruits': sum(r.get('fruits', 0) for r in today_records),
            'meat': sum(r.get('meat', 0) for r in today_records),
            'eggs': sum(r.get('eggs', 0) for r in today_records)
        }
    else:
        user_intake = {'vegetables': 0, 'fruits': 0, 'meat': 0, 'eggs': 0}

    try:
        # 检查是否为"以上皆是"模式
        if population_group == 'all':
            # 为所有人群生成推荐
            groups = ['adults', 'teens', 'children', 'elderly']

            # 🌐 根据语言设置人群名称
            if language == 'en-US':
                group_names = {
                    'adults': 'Adults',
                    'teens': 'Teens',
                    'children': 'Children',
                    'elderly': 'Elderly'
                }
            else:
                group_names = {
                    'adults': '成年人',
                    'teens': '青少年',
                    'children': '儿童',
                    'elderly': '老年人'
                }

            recommendations = {}
            for group in groups:
                rec = generate_daily_recommendation(
                    user_intake, group, fridge_items, language,
                    people_num=people_num, appetite=appetite
                )
                recommendations[group_names[group]] = rec

            return jsonify({
                'success': True,
                'recommendation': recommendations,
                'is_multi_group': True,
                'user_intake': user_intake
            })
        else:
            recommendation = generate_daily_recommendation(
                user_intake, population_group, fridge_items, language,
                people_num=people_num, appetite=appetite
            )
            return jsonify({'success': True, 'recommendation': recommendation, 'is_multi_group': False})
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)})


@bp.route('/api/analyze_nutrition', methods=['POST'])
def analyze_nutrition():
    """AI 营养分析 - 分析食材/食谱的营养成分"""
    data = request.get_json(silent=True) or {}
    food_input = data.get('food_input', '').strip()
    language = data.get('language', 'zh-CN')  # 🌐 获取语言设置
    try:
        people, _ = parse_dining_preferences(
            {'people_num': data.get('people', 3), 'appetite': 1.0}, 3, 1.0
        )
    except (TypeError, ValueError) as exc:
        return jsonify({'success': False, 'error': str(exc)}), 400

    if not food_input:
        error_msg = '请输入食材或食谱名称' if language == 'zh-CN' else 'Please enter food or recipe name'
        return jsonify({'success': False, 'error': error_msg})

    # 🌐 根据语言构建Prompt
    if language == 'en-US':
        prompt = f"""Please provide a professional nutritional analysis for the following ingredients/recipe for [{people} servings]:

[Food/Recipe] {food_input}

[⚠️ IMPORTANT PRINCIPLE: Smart Recognition of Ingredient Combinations]
**Before analyzing, please determine how to interpret the user's input:**

1. **If the user inputs multiple independent dishes** (separated by commas):
   - Example: "Braised Beef with Potato, Tomato Scrambled Eggs, Rice"
   - Approach: Analyze each dish separately, then provide overall nutritional assessment

2. **If the user inputs multiple ingredients without specifying preparation**:
   - Example: "Milk, Apple, Egg"
   - ❌ Wrong approach: Assume these ingredients are made into one dish (like "Milk Apple Scrambled Eggs")
   - ✅ Correct approach:
     * Option A: Assume this is a breakfast combination → Analyze "Warm Milk", "Fresh Apple", "Boiled Egg" separately
     * Option B: Ask the user about the specific preparation method
     * Option C: Provide several reasonable consumption methods with their nutritional analysis

3. **If the user inputs a single dish**:
   - Example: "Braised Beef with Potato"
   - Approach: Directly analyze the nutritional composition of this dish

[Analysis Requirements]
Please analyze in detail (per serving) according to the following structure:

📋 **Step 1: Ingredient Combination Interpretation**
- Explain how you understand the user's input ingredients/dishes
- If multiple ingredients, explain their reasonable consumption methods
- If ambiguous, provide 2-3 possible interpretations

1️⃣ **Basic Nutritional Data** (Precise Calculation)
- Total Calories: XXX kcal
- Protein: XX g
- Fat: XX g
- Carbohydrates: XX g
- Dietary Fiber: XX g

2️⃣ **Micronutrients** (Estimate)
- Vitamin A: XX μg
- Vitamin C: XX mg
- Calcium: XX mg
- Iron: XX mg
- Potassium: XX mg

3️⃣ **Nutritional Balance Assessment**
- Protein Source: High Quality/Average/Insufficient
- Fat Type: Saturated/Unsaturated Ratio
- Carbohydrate Type: Simple/Complex Carbs
- Overall Evaluation: Excellent/Good/Needs Improvement

4️⃣ **Health Recommendations**
- Suitable for: xxx
- Consumption Advice: xxx
- Pairing Suggestions: xxx
- Precautions: xxx

5️⃣ **Special Labels** (if applicable)
- High Protein: ✅ / ❌ (Mark ✅ only if protein content is actually high)
- Low Fat: ✅ / ❌ (Mark ✅ only if fat content is below normal level)
- Low Carb: ✅ / ❌ (Mark ✅ only if carb content is below normal level)
- High Fiber: ✅ / ❌ (Mark ✅ only if fiber content is above normal level)
- Rich in Vitamins: ✅ / ❌ (Mark ✅ only if vitamin content is actually high)

Please present in a clear format with scientifically sound data. **If the ingredient combination is unreasonable, please point it out clearly and provide improvement suggestions!

⚠️ IMPORTANT: Special labels must be objectively marked based on actual nutritional content. Only use ✅ or ❌, do not use [ ] or other symbols!**

Please respond entirely in English."""
    else:
        # 中文 Prompt (原有逻辑)
        prompt = f"""请对以下【{people}人份】的食材/食谱进行专业营养分析：

【食材/食谱】{food_input}

【⚠️ 重要原则：智能识别食材组合方式】
**在分析前，请先判断用户输入的食材应该如何理解：**

1. **如果用户输入的是多道独立的菜品**（用顿号、逗号分隔）：
   - 示例：“土豆炖牛肉、西红柿炒鸡蛋、米饭”
   - 处理方式：分别分析每道菜，然后给出整体营养评估

2. **如果用户输入的是多种食材但未说明做法**：
   - 示例：“牛奶、苹果、鸡蛋”
   - ❌ 错误做法：假设这些食材被做成一道菜（如“牛奶苹果炒鸡蛋”）
   - ✅ 正确做法：
     * 方案A：假设这是早餐组合 → 分别分析“温牛奶”、“新鲜苹果”、“水煮蛋”
     * 方案B：询问用户这些食材的具体做法
     * 方案C：给出几种合理的食用方式及其营养分析

3. **如果用户输入的是单一菜品**：
   - 示例：“土豆炖牛肉”
   - 处理方式：直接分析这道菜的营养成分

【分析要求】
请按以下结构详细分析（每人份）：

📋 **第一步：食材组合解读**
- 说明你如何理解用户输入的食材/菜品
- 如果是多种食材，说明它们的合理食用方式
- 如果有歧义，给出2-3种可能的解读

1️⃣ **基础营养数据**（精确计算）
- 总热量：XXX 大卡
- 蛋白质：XX 克
- 脂肪：XX 克
- 碳水化合物：XX 克
- 膳食纤维：XX 克

2️⃣ **微量营养素**（估算）
- 维生素 A：XX 微克
- 维生素 C：XX 毫克
- 钙：XX 毫克
- 铁：XX 毫克
- 钾：XX 毫克

3️⃣ **营养均衡评估**
- 蛋白质来源：优质/一般/不足
- 脂肪类型：饱和/不饱和比例
- 碳水类型：简单/复杂碳水
- 总体评价：优秀/良好/需改进

4️⃣ **健康建议**
- 适合人群：xxx
- 食用建议：xxx
- 搭配建议：xxx
- 注意事项：xxx

5️⃣ **特殊标签**（如有）
- 高蛋白：✅ / ❌ （根据实际营养成分标注，只有符合才算）
- 低脂肪：✅ / ❌ （脂肪含量低于正常水平标✅，否则标❌）
- 低碳水：✅ / ❌ （碳水含量低于正常水平标✅，否则标❌）
- 高纤维：✅ / ❌ （纤维含量高于正常水平标✅，否则标❌）
- 富含维生素：✅ / ❌ （维生素含量高标✅，否则标❌）

请用清晰格式呈现，数据要科学合理。**如果食材组合不合理，请明确指出并给出改进建议！

⚠️ 重要：特殊标签必须根据实际情况客观标注，只能使用✅或❌，不要使用[ ]或其他符号！**"""

    try:
        api_result = rt('call_ai_api', call_ai_api)(prompt, api_type="auto")

        if api_result['success']:
            return jsonify({
                'success': True,
                'analysis': api_result['content']
            })
        else:
            return jsonify({
                'success': False,
                'error': f"AI 分析失败：{api_result.get('error', '未知错误')}"
            })
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)})


@bp.route('/api/analyze_nutrition_stream', methods=['POST'])
def analyze_nutrition_stream():
    """AI 营养分析 - SSE流式输出"""
    data = request.get_json(silent=True) or {}
    food_input = data.get('food_input', '').strip()
    language = data.get('language', 'zh-CN')
    try:
        people, _ = parse_dining_preferences(
            {'people_num': data.get('people', 3), 'appetite': 1.0}, 3, 1.0
        )
    except (TypeError, ValueError) as exc:
        return jsonify({'success': False, 'error': str(exc)}), 400

    if not food_input:
        def error_gen():
            msg = '请输入食材或食谱名称' if language == 'zh-CN' else 'Please enter food or recipe name'
            yield f"data: {json.dumps({'error': msg}, ensure_ascii=False)}\n\n"
        return Response(error_gen(), mimetype='text/event-stream')

    # 复用analyze_nutrition的prompt构建逻辑
    if language == 'en-US':
        prompt = f"""Please provide a professional nutritional analysis for the following ingredients/recipe for [{people} servings]:

[Food/Recipe] {food_input}

Please analyze in detail (per serving) according to the following structure:

📋 **Step 1: Ingredient Combination Interpretation**
- Explain how you understand the user's input ingredients/dishes

1️⃣ **Basic Nutritional Data** (Precise Calculation)
- Total Calories: XXX kcal
- Protein: XX g
- Fat: XX g
- Carbohydrates: XX g
- Dietary Fiber: XX g

2️⃣ **Micronutrients** (Estimate)
- Vitamin A: XX μg
- Vitamin C: XX mg
- Calcium: XX mg
- Iron: XX mg
- Potassium: XX mg

3️⃣ **Nutritional Balance Assessment**
- Overall Evaluation: Excellent/Good/Needs Improvement

4️⃣ **Health Recommendations**
- Suitable for: xxx
- Consumption Advice: xxx
- Pairing Suggestions: xxx

5️⃣ **Special Labels** (if applicable)
- High Protein / Low Fat / Low Carb / High Fiber / Rich in Vitamins: ✅ / ❌

Please respond entirely in English."""
    else:
        prompt = f"""请对以下【{people}人份】的食材/食谱进行专业营养分析：

【食材/食谱】{food_input}

请按以下结构详细分析（每人份）：

1️⃣ **基础营养数据**（精确计算）
- 总热量：XXX 大卡
- 蛋白质：XX 克
- 脂肪：XX 克
- 碳水化合物：XX 克
- 膳食纤维：XX 克

2️⃣ **微量营养素**（估算）
- 维生素 A：XX 微克
- 维生素 C：XX 毫克
- 钙：XX 毫克
- 铁：XX 毫克

3️⃣ **营养均衡评估**
- 总体评价：优秀/良好/需改进

4️⃣ **健康建议**
- 适合人群：xxx
- 食用建议：xxx
- 搭配建议：xxx

5️⃣ **特殊标签**（如有）
- 高蛋白 / 低脂肪 / 低碳水 / 高纤维 / 富含维生素：✅ / ❌"""

    def generate():
        full_content = ""
        for chunk in rt('call_ai_api_stream', call_ai_api_stream)(prompt):
            stream_error = extract_ai_stream_error(chunk)
            if stream_error:
                yield f"data: {json.dumps({'error': stream_error}, ensure_ascii=False)}\n\n"
                return
            full_content += chunk
            yield f"data: {json.dumps({'content': chunk}, ensure_ascii=False)}\n\n"
        yield f"data: {json.dumps({'done': True, 'full_content': full_content}, ensure_ascii=False)}\n\n"
        yield "data: [DONE]\n\n"

    return Response(
        stream_with_context(generate()),
        mimetype='text/event-stream',
        headers={
            'Cache-Control': 'no-cache',
            'X-Accel-Buffering': 'no',
        }
    )

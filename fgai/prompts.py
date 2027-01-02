"""Prompt builders and localization helpers for recipe and shopping generation."""

from __future__ import annotations

from flask import request

from .storage import load_data


def get_language_from_request():
    """从请求中获取语言设置，默认为中文"""
    try:
        data = request.get_json(silent=True)
        if data and 'language' in data:
            return data['language']
    except (OSError, ValueError, TypeError, KeyError):
        pass
    return 'zh-CN'

def build_recipe_prompt(
    ingredients,
    people_num,
    meal_type,
    appetite,
    use_fridge,
    language='zh-CN',
    user_ingredients=None,
    fridge_ingredients=None,
):
    """根据语言构建食谱生成 Prompt（支持纯用户输入、纯冰箱库存、混合联动三种模式）"""

    # 根据餐型设置风格描述
    meal_style_map = {
        'home': {'zh': '家常菜（温馨实用、简单易做）', 'en': 'Home-style cooking (warm, practical, easy to make)'},
        'healthy': {'zh': '健康餐（低脂低糖、营养均衡）', 'en': 'Healthy meal (low-fat, low-sugar, nutritionally balanced)'},
        'vegetarian': {'zh': '素食（纯植物食材、营养丰富）', 'en': 'Vegetarian (plant-based ingredients, nutritionally rich)'},
        'banquet': {'zh': '宴客菜（精致美观、适合招待客人）', 'en': 'Banquet dish (elegant presentation, suitable for entertaining guests)'}
    }
    meal_style = meal_style_map.get(meal_type, meal_style_map['home'])

    resolved_user = list(user_ingredients) if user_ingredients is not None else list(ingredients or [])
    if use_fridge:
        if fridge_ingredients is not None:
            resolved_fridge = list(fridge_ingredients)
        else:
            fridge_data = load_data().get('fridge_inventory', [])
            resolved_fridge = [item['name'] for item in fridge_data[:6] if isinstance(item, dict) and item.get('name')]
    else:
        resolved_fridge = []

    if language == 'en-US':
        # 英文 Prompt（仅在 use_fridge=True 时才注入冰箱食材）
        user_str = ', '.join(resolved_user) if resolved_user else 'None (use Fridge Stock as main ingredients)'
        fridge_str = ', '.join(resolved_fridge) if resolved_fridge else 'None'
        all_str = ', '.join(ingredients or resolved_user or resolved_fridge)
        fridge_info_line = f"\n- Fridge stock ingredients (prioritize expiring soon): {fridge_str}" if use_fridge and resolved_fridge else ""
        fridge_rule_block = (
            f"""1. **Combine user input and fridge stock transparently**:
   - ⭐ User-input ingredients ({user_str}) are primary; if empty, use 【Fridge Stock】 ({fridge_str}) directly as main ingredients!
   - 🧊 Fridge ingredients ({fridge_str}) should be actively incorporated (prioritizing soon-to-expire items) to prevent food waste.
   - ✅ Every dish's 【Ingredients List】 MUST clearly label 【User Input】 vs 【Fridge Stock】."""
            if use_fridge and resolved_fridge
            else f"""1. **Prioritize user-input ingredients**:
   - ⭐ User-input ingredients ({all_str}) must be the main ingredients of each dish."""
        )

        prompt = f"""Please generate a family-friendly eco-friendly recipe based on the following ingredients:
【Basic Information】
- Main ingredients: {all_str}{fridge_info_line}
- Number of people: {people_num}
- Appetite level: {appetite}
- Meal type: {meal_style['en']}

【️ IMPORTANT PRINCIPLE: Reasonable combination, do not force mismatched ingredients!】
**This is the most important rule, please follow strictly:**
1. **If ingredients are not suitable to be mixed together, absolutely DO NOT force them into one dish!**
   - ❌ Wrong example: User inputs "milk, apple, egg" → Make "Milk Apple Scrambled Eggs" (disgusting!)
   - ✅ Correct example: User inputs "milk, apple, egg" →
     * Breakfast Option 1: Boiled eggs with milk + fresh apple after meal
     * Breakfast Option 2: Steamed egg custard + warm milk + sliced apple
     * Breakfast Option 3: Apple milkshake + boiled egg

2. **Smart judgment of ingredient compatibility:**
   - 🥛 Beverages/Dairy (milk, soy milk, yogurt, etc.): Usually consumed separately or as drinks
   - 🍎 Fruits (apple, banana, orange, etc.): Usually eaten raw, in salads, or juiced, rarely stir-fried with meat
   - 🥚 Eggs: Can be scrambled, steamed, or boiled, but do not mix with fruits
   - 🥩 Meat + 🥬 Vegetables: Classic combination, can be cooked together
   - 🐟 Seafood + 🥬 Vegetables: Common combination
   - 🧀 Soy products + 🥬 Vegetables: Healthy combination

3. **Flexible dish organization:**
   - If ingredients are better consumed separately, design them as multiple independent dishes/drinks
   - For example: "milk, apple, egg" can be designed as:
     * Main dish: Steamed egg custard
     * Drink: Warm milk
     * Fruit: Sliced apple (after meal)

4. **Consider dining scenarios and time:**
   - Breakfast: Can be "main dish + drink + fruit" combination
   - Lunch/Dinner: Can be "main course + side dish + soup" combination
   - Snack: Can be individual fruit or drink

【Smart Dish Generation Rules】
{fridge_rule_block}

2. **Labeling format requirements**:
   In the 【Ingredients List】 of each dish, label ingredient sources clearly:
   - 【User Input】Main ingredient 1: xxx grams
   - 【Fridge Stock】Ingredient: xxx grams (whenever fridge stock is used)

3. **If user inputs few ingredients**:
   - Can reasonably combine with fridge stock or common pantry seasonings
   - Clearly label the source

4. **If user inputs many ingredients**:
   - Prioritize using all selected ingredients
   - Avoid leaving usable fridge stock unused

5. **Smartly decide number of dishes based on ingredient count**:
   - If total ingredient types ≤3, generate 1-2 dishes/drinks
   - If total ingredient types >3, generate multiple dishes (2-4) and distribute ingredients reasonably across dishes
   - **Key: Not all ingredients need to be mixed in one dish! Handle separately based on ingredient characteristics**
   - Ensure ingredients are fully utilized to avoid waste

6. **Keep selected ingredients as the stars of each dish**:
   - ⭐ **First priority**: Selected main/fridge ingredients must be the **main ingredients** of each dish
   - ⭐ **Second priority**: Other auxiliary ingredients (onion, ginger, garlic, seasonings) are only supplements
   - ✅ Correct example: User inputs "potato, beef" → "Braised beef with potato" (both potato and beef are main ingredients)
   - ❌ Wrong example: User inputs "potato, beef" → "Stir-fried potato strips with green pepper" (green pepper is not user-input but becomes main ingredient)

7. **Reasonably combine ingredients, do not force same-type ingredients together**:
   - ❌ Wrong example: Stir-fry "potato, radish, winter melon, pumpkin" all in one dish (all vegetables, unreasonable combination)
   - ✅ Correct example: "Braised beef with potato", "Shredded radish stir-fry", "Pumpkin scrambled eggs"
   - Each dish should balance different categories (e.g., meat + vegetables, eggs + vegetables)

8. **Each dish must include the following complete structure**:
【Dish Name】xxx (matching the chosen meal style)
【Ingredient Category】xxx (e.g., Meat + Vegetables, Eggs + Vegetables, etc.)
【Ingredients List】
- Main ingredient 1: xxx grams (precise calculation, considering number of people and appetite level)
- Main ingredient 2: xxx grams
- Auxiliary: appropriate amount
【Cooking Steps】
Step 1: xxx
Step 2: xxx
Step 3: xxx
Step 4: xxx
Step 5: xxx
【Environmental Value】
- Estimated food waste reduced: xxx grams
- Estimated water saved: xxx liters
- Estimated carbon emissions reduced: xxx grams
- Environmental explanation: xxx

【General Requirements】
1. Identify the category of each ingredient (meat/vegetables/eggs/seafood/soy products, etc.) and provide specific cooking suggestions
2. Precisely calculate the amount (grams) of each ingredient, considering number of people and appetite level
3. Cooking steps should be detailed and clear (at least 5 steps)
4. **Important: Calculate environmental value data for each dish**
   - Food waste reduced (grams): Based on traditional practices would prepare 25% more food
   - Water saved (liters): Each gram of food consumes about 0.5 liters of water (China dietary weighted average)
   - Carbon emissions reduced (grams CO2e): Each gram of food emits about 3 grams CO2e (China dietary mixed average)

【Return Format Example】
If generating multiple dishes, list them sequentially in the following format:

=== Dish 1 ===
【Dish Name】xxx
【Ingredient Category】xxx
【Ingredients List】
- 【User Input】Main ingredient 1: xxx grams
- 【Fridge Stock】Ingredient: xxx grams (if used)
【Cooking Steps】
Step 1: xxx
Step 2: xxx
Step 3: xxx
Step 4: xxx
Step 5: xxx
【Environmental Value】
- Estimated food waste reduced: xxx grams
- Estimated water saved: xxx liters
- Estimated carbon emissions reduced: xxx grams
- Environmental explanation: xxx

=== Dish 2 ===
...

Please respond entirely in English."""
    else:
        # 中文 Prompt
        if use_fridge and resolved_fridge:
            fridge_str = "、".join(resolved_fridge)
            user_str = "、".join(resolved_user) if resolved_user else "（未额外输入，请直接以冰箱现有食材作为主料）"
            all_str = "、".join(ingredients or resolved_user or resolved_fridge)
            primary_rule = (
                f"- ⭐ 用户未额外输入自定义食材，请直接以【冰箱库存】（{fridge_str}）作为每道菜的主料，优先消耗临期食材！"
                if not resolved_user
                else f"- ⭐ 用户输入的食材（{user_str}）与【冰箱库存】（{fridge_str}）合理搭配，优先消耗临期食材"
            )

            prompt = f"""请根据以下食材生成家庭环保食谱：
【基本信息】
- 本次全部可用食材：{all_str}
- 用户输入食材：{user_str}
- 冰箱现有食材（按临期优先排序）：{fridge_str}
- 就餐人数：{people_num}人
- 饭量系数：{appetite}
- 用餐类型：{meal_style['zh']}

【⚠️ 重要原则：合理搭配，不要硬凑！】
**这是最重要的规则，请务必遵守：**
1. **如果食材不适合混合在一起，绝对不要强行组合！**
   - ❌ 错误示例：用户输入“牛奶、苹果、鸡蛋”→ 做成“牛奶苹果炒鸡蛋”（非常恶心！）
   - ✅ 正确示例：用户输入“牛奶、苹果、鸡蛋”→
     * 早餐方案1：牛奶煮鸡蛋 + 餐后吃苹果
     * 早餐方案2：蒸鸡蛋羹 + 温牛奶 + 新鲜苹果切片
     * 早餐方案3：苹果牛奶昔 + 水煮蛋

2. **智能判断食材搭配的合理性：**
   - 🥛 饮品/乳制品类（牛奶、豆浆、酸奶等）：通常单独饮用或作为饮品搭配
   - 🍎 水果类（苹果、香蕉、橙子等）：通常生吃、做沙拉、榨汁，很少与肉类同炒
   - 🥚 蛋类：可以炒菜、蒸蛋、煮蛋，但不要与水果混炒
   - 🥩 肉类 + 🥬 蔬菜：经典搭配，可以一起烹饪
   - 🐟 水产 + 🥬 蔬菜：常见搭配
   - 🧀 豆制品 + 🥬 蔬菜：健康搭配

3. **灵活的菜品组织方式：**
   - 如果食材适合分开食用，就设计成多道独立的菜品/饮品
   - 例如：“牛奶、苹果、鸡蛋”可以设计为：
     * 主菜：蒸鸡蛋羹
     * 饮品：温牛奶
     * 水果：苹果切片（餐后食用）
   - 或者：“番茄、鸡蛋、面包”可以设计为：
     * 主菜：番茄炒蛋
     * 主食：烤面包片

4. **考虑用餐场景和时间：**
   - 早餐：可以是“主食 + 饮品 + 水果”的组合
   - 午餐/晚餐：可以是“主菜 + 配菜 + 汤”的组合
   - 加餐/零食：可以是单独的水果或饮品

【智能菜品生成规则】
1. **充分联动用户输入与冰箱库存**：
   {primary_rule}
   - 🧊 必须切实使用上述冰箱现有食材（{fridge_str}），帮助家庭清库存减浪费
   - ✅ 每个菜品都必须在【用料清单】中清晰标注哪些来自【用户输入】，哪些来自【冰箱库存】

2. **标注格式要求**：
   在每个菜品的【用料清单】中，必须这样标注：
   - 【用户输入】主料 1: xxx 克
   - 【冰箱库存】食材名: xxx 克

3. **如果用户输入的食材较少**：
   - 可以合理搭配冰箱中的常见食材
   - 但必须明确标注来源

4. **如果用户输入的食材较多**：
   - 优先使用用户输入的食材
   - 冰箱食材作为辅助调味或配菜

5. **根据食材数量智能决定菜品数量**：
   - 如果用户输入的食材种类≤3 种，可以只生成 1-2 个菜品/饮品
   - 如果用户输入的食材种类>3 种，必须生成多个菜品（2-4 个），合理分配食材到不同菜品中
   - **关键：不是所有食材都要混在一个菜里！可以根据食材特性分开处理**
   - 确保所有输入的食材都被充分利用，避免浪费

6. **优先使用用户输入的食材作为主料**：
   - ⭐ **第一优先级**：用户输入的食材必须作为每个菜品的**主料**（主要食材）
   - ⭐ **第二优先级**：其他辅料（葱姜蒜、调味料、配菜等）仅作为辅助，不要喧宾夺主
   - ✅ 正确示例：用户输入“土豆、牛肉”→ “土豆炖牛肉”（土豆和牛肉都是主料）
   - ❌ 错误示例：用户输入“土豆、牛肉”→ “青椒土豆丝”（青椒不是用户输入的，却成了主料）
   - 如果确实需要搭配其他食材，应该明确标注哪些是“主料”（用户输入的），哪些是“辅料”（额外搭配的）
   - 搭配的其他食材应该是常见的调味品或辅料（如葱姜蒜、酱油、盐等），而不是新的主菜食材

7. **合理搭配食材，不要硬凑同类型食材**：
   - ❌ 错误示例：把“土豆、萝卜、冬瓜、南瓜”全部炒在一个菜里（都是蔬菜，但搭配不合理）
   - ✅ 正确示例：“土豆炖牛肉”（土豆 + 肉类）、“清炒萝卜丝”（单独蔬菜）、“南瓜炒蛋”（南瓜 + 蛋类）
   - 每个菜品应该包含不同类别的食材（如：肉类 + 蔬菜、蛋类 + 蔬菜），营养均衡
   - 如果同类型食材过多（如 3 种蔬菜），应该分成不同的菜品，不要全部堆在一起

8. **每个菜品都必须包含以下完整结构**：
   【菜名】xxx（根据用餐类型调整风格：家常菜要温馨实用、健康餐要低脂低糖、素食要营养丰富、宴客菜要精致美观）
   【食材类别】xxx（如：肉类 + 蔬菜类、蛋类 + 豆制品等）
   【用料清单】
   - 主料 1: xxx 克（精准计算，考虑人数和饭量系数）
   - 主料 2: xxx 克
   - 辅料：适量
   【制作步骤】
   步骤 1: xxx
   步骤 2: xxx
   步骤 3: xxx
   步骤 4: xxx
   步骤 5: xxx
   【环保价值】
   - 预计减少食物浪费：xxx 克
   - 预计节约水资源：xxx 升
   - 预计减少碳排放：xxx 克
   - 环保说明：xxx

【通用要求】
1. 识别每种食材的类别（肉类/蔬菜/蛋类/水产/豆制品等）并给予专属烹饪建议
2. 精准计算每种食材的用量（克数），考虑人数和饭量系数
3. 制作步骤详细清晰（至少 5 步）
4. **重点：为每个菜品计算环保价值数据**
   - 减少食物浪费（克）：基于传统做法会多准备 25% 的食物
   - 节约水资源（升）：每克食物约消耗 0.5 升水（中国膳食加权平均）
   - 减少碳排放（克 CO2e）：每克食物约排放 3 克 CO2e（中国膳食混合平均）

【返回格式示例】
如果生成多个菜品，请按以下格式依次列出：

=== 菜品 1 ===
【菜名】xxx
【食材类别】xxx
【用料清单】
- 【用户输入】主料 1: xxx 克
- 【冰箱库存】辅料：xxx 克（如果有使用）
【制作步骤】
步骤 1: xxx
步骤 2: xxx
步骤 3: xxx
步骤 4: xxx
步骤 5: xxx
【环保价值】
- 预计减少食物浪费：xxx 克
- 预计节约水资源：xxx 升
- 预计减少碳排放：xxx 克
- 环保说明：xxx

=== 菜品 2 ===
...

请用中文回答。"""
        else:
            # 不使用冰箱食材的情况
            prompt = f"""请根据以下食材生成家庭环保食谱：
【基本信息】
- 主要食材：{', '.join(ingredients)}
- 就餐人数：{people_num}人
- 饭量系数：{appetite}
- 用餐类型：{meal_style['zh']}

【⚠️ 重要原则：合理搭配，不要硬凑！】
**这是最重要的规则，请务必遵守：**
1. **如果食材不适合混合在一起，绝对不要强行组合！**
   - ❌ 错误示例：用户输入“牛奶、苹果、鸡蛋”→ 做成“牛奶苹果炒鸡蛋”（非常恶心！）
   - ✅ 正确示例：用户输入“牛奶、苹果、鸡蛋”→
     * 早餐方案1：牛奶煮鸡蛋 + 餐后吃苹果
     * 早餐方案2：蒸鸡蛋羹 + 温牛奶 + 新鲜苹果切片
     * 早餐方案3：苹果牛奶昔 + 水煮蛋

2. **智能判断食材搭配的合理性：**
   - 🥛 饮品/乳制品类（牛奶、豆浆、酸奶等）：通常单独饮用或作为饮品搭配
   - 🍎 水果类（苹果、香蕉、橙子等）：通常生吃、做沙拉、榨汁，很少与肉类同炒
   - 🥚 蛋类：可以炒菜、蒸蛋、煮蛋，但不要与水果混炒
   - 🥩 肉类 + 🥬 蔬菜：经典搭配，可以一起烹饪
   - 🐟 水产 + 🥬 蔬菜：常见搭配
   - 🧀 豆制品 + 🥬 蔬菜：健康搭配

3. **灵活的菜品组织方式：**
   - 如果食材适合分开食用，就设计成多道独立的菜品/饮品
   - 例如：“牛奶、苹果、鸡蛋”可以设计为：
     * 主菜：蒸鸡蛋羹
     * 饮品：温牛奶
     * 水果：苹果切片（餐后食用）
   - 或者：“番茄、鸡蛋、面包”可以设计为：
     * 主菜：番茄炒蛋
     * 主食：烤面包片

4. **考虑用餐场景和时间：**
   - 早餐：可以是“主食 + 饮品 + 水果”的组合
   - 午餐/晚餐：可以是“主菜 + 配菜 + 汤”的组合
   - 加餐/零食：可以是单独的水果或饮品

【智能菜品生成规则】
1. **优先使用用户输入的食材**：
   - ⭐ 用户输入的食材（{', '.join(ingredients)}）必须作为主料
   - ✅ 每个菜品都必须以用户输入的食材为主料

2. **根据食材数量智能决定菜品数量**：
   - 如果用户输入的食材种类≤3 种，可以只生成 1-2 个菜品/饮品
   - 如果用户输入的食材种类>3 种，必须生成多个菜品（2-4 个），合理分配食材到不同菜品中
   - **关键：不是所有食材都要混在一个菜里！可以根据食材特性分开处理**
   - 确保所有输入的食材都被充分利用，避免浪费

3. **优先使用用户输入的食材作为主料**：
   - ⭐ **第一优先级**：用户输入的食材必须作为每个菜品的**主料**（主要食材）
   - ⭐ **第二优先级**：其他辅料（葱姜蒜、调味料、配菜等）仅作为辅助，不要喧宾夺主
   - ✅ 正确示例：用户输入“土豆、牛肉”→ “土豆炖牛肉”（土豆和牛肉都是主料）
   - ❌ 错误示例：用户输入“土豆、牛肉”→ “青椒土豆丝”（青椒不是用户输入的，却成了主料）

4. **合理搭配食材，不要硬凑同类型食材**：
   - ❌ 错误示例：把“土豆、萝卜、冬瓜、南瓜”全部炒在一个菜里（都是蔬菜，但搭配不合理）
   - ✅ 正确示例：“土豆炖牛肉”（土豆 + 肉类）、“清炒萝卜丝”（单独蔬菜）、“南瓜炒蛋”（南瓜 + 蛋类）
   - 每个菜品应该包含不同类别的食材（如：肉类 + 蔬菜、蛋类 + 蔬菜），营养均衡

5. **每个菜品都必须包含以下完整结构**：
   【菜名】xxx（根据用餐类型调整风格：家常菜要温馨实用、健康餐要低脂低糖、素食要营养丰富、宴客菜要精致美观）
   【食材类别】xxx（如：肉类 + 蔬菜类、蛋类 + 豆制品等）
   【用料清单】
   - 主料 1: xxx 克（精准计算，考虑人数和饭量系数）
   - 主料 2: xxx 克
   - 辅料：适量
   【制作步骤】
   步骤 1: xxx
   步骤 2: xxx
   步骤 3: xxx
   步骤 4: xxx
   步骤 5: xxx
   【环保价值】
   - 预计减少食物浪费：xxx 克
   - 预计节约水资源：xxx 升
   - 预计减少碳排放：xxx 克
   - 环保说明：xxx

【通用要求】
1. 识别每种食材的类别（肉类/蔬菜/蛋类/水产/豆制品等）并给予专属烹饪建议
2. 精准计算每种食材的用量（克数），考虑人数和饭量系数
3. 制作步骤详细清晰（至少 5 步）
4. **重点：为每个菜品计算环保价值数据**
   - 减少食物浪费（克）：基于传统做法会多准备 25% 的食物
   - 节约水资源（升）：每克食物约消耗 0.5 升水（中国膳食加权平均）
   - 减少碳排放（克 CO2e）：每克食物约排放 3 克 CO2e（中国膳食混合平均）

【返回格式示例】
如果生成多个菜品，请按以下格式依次列出：

=== 菜品 1 ===
【菜名】xxx
【食材类别】xxx
【用料清单】
- 主料 1: xxx 克
- 主料 2: xxx 克
【制作步骤】
步骤 1: xxx
步骤 2: xxx
步骤 3: xxx
步骤 4: xxx
步骤 5: xxx
【环保价值】
- 预计减少食物浪费：xxx 克
- 预计节约水资源：xxx 升
- 预计减少碳排放：xxx 克
- 环保说明：xxx

=== 菜品 2 ===
...

请用中文回答。"""

    return prompt



def shopping_price_context(preferences, region, language='zh-CN'):
    """汇总同地区历史实际价格，作为 AI 预算校准信号。"""
    samples = (preferences or {}).get('price_samples') or []
    matched = [s for s in samples if s.get('region') == region][-5:]
    if not matched:
        return ''
    average = round(sum(float(s.get('actual_total', 0)) for s in matched) / len(matched), 2)
    if language == 'en-US':
        return (f"\n- User price feedback for this region: {len(matched)} recent purchase(s), "
                f"average actual total RMB {average}. Use it only as a calibration reference "
                "and still account for dish contents and serving count.")
    return (f"\n- 用户在该地区有 {len(matched)} 条近期实付样本，平均总价约 {average} 元。"
            "仅作为校准参考，仍需按本次菜品和人数调整。")




__all__ = [
    'build_recipe_prompt',
    'get_language_from_request',
    'shopping_price_context',
]

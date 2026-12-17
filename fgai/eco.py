"""Environmental impact quantification, ingredient DB, and portion estimation."""

from __future__ import annotations

import json
import os
from functools import lru_cache

from flask import jsonify

from .ai_client import call_ai_api
from .config import (
    ENV_FACTORS,
    MAX_APPETITE_FACTOR,
    MAX_DINERS,
    MEAL_MULTIPLIERS,
    MIN_APPETITE_FACTOR,
    MIN_DINERS,
    WASTE_RATIO,
    log_info,
    log_warn,
    resolve_data_file,
)


def load_ingredient_database():
    """加载食材数据库"""
    db_path = resolve_data_file('ingredient_database.json')

    if os.path.exists(db_path):
        try:
            with open(db_path, encoding='utf-8') as f:
                return json.load(f)
        except Exception as e:
            log_warn('%s', f"⚠️ 加载食材数据库失败: {e}，使用默认配置")
    # 返回空配置（未知食材将由AI自动识别）
    return {
        'base_portions': {},
        'ingredient_map': {}
    }

# 全局加载一次
INGREDIENT_DB = load_ingredient_database()
BASE_PORTIONS = INGREDIENT_DB.get('base_portions', {})
INGREDIENT_MAP = INGREDIENT_DB.get('ingredient_map', {})

# 以下常量同时从 config 导入并被兼容入口 food_guardian_ai_2.py 从此处 re-export，
# 此处重复定义是有意的单一真源，忽略 F811。
MEAL_MULTIPLIERS = {'home': 1.0, 'healthy': 0.9, 'vegetarian': 0.85, 'banquet': 1.15}  # noqa: F811

ENV_FACTORS = {'water_per_g': 0.5, 'co2_per_g': 3.0}  # noqa: F811
WASTE_RATIO = 0.25  # noqa: F811


def parse_dining_preferences(data, default_people=1, default_appetite=1.0):
    """Validate serving controls shared by recipes and recommendations."""
    data = data or {}
    people_value = data.get('people_num', default_people)
    appetite_value = data.get('appetite', default_appetite)
    if isinstance(people_value, bool) or isinstance(appetite_value, bool):
        raise ValueError('人数或饭量系数格式不正确')

    people_number = float(people_value)
    appetite = float(appetite_value)
    if not people_number.is_integer() or not MIN_DINERS <= people_number <= MAX_DINERS:
        raise ValueError(f'就餐人数必须是 {MIN_DINERS} 到 {MAX_DINERS} 的整数')
    if not MIN_APPETITE_FACTOR <= appetite <= MAX_APPETITE_FACTOR:
        raise ValueError(
            f'个人饭量系数必须在 {MIN_APPETITE_FACTOR} 到 {MAX_APPETITE_FACTOR} 之间'
        )
    return int(people_number), round(appetite, 1)



@lru_cache(maxsize=4)
def _load_food_weight_db_cached(db_path: str) -> dict:
    if os.path.exists(db_path):
        try:
            with open(db_path, encoding='utf-8') as f:
                return json.load(f)
        except (OSError, ValueError) as exc:
            log_warn('加载食材重量库失败: %s', exc)
    return {'foods': {}}


def load_food_weight_database() -> dict:
    """加载并缓存食材重量数据库（优先 data/food_weight_database.json）。"""
    return _load_food_weight_db_cached(resolve_data_file('food_weight_database.json'))


def get_smart_portion(ingredient_name):
    """智能获取食材份量：先查数据库，未知食材调用AI识别并缓存"""
    # 1. 先查本地数据库
    ing_en = INGREDIENT_MAP.get(ingredient_name, ingredient_name.lower())
    if ing_en in BASE_PORTIONS:
        return BASE_PORTIONS[ing_en]

    # 2. 本地没有，调用AI估算
    try:
        prompt = f"""请估算以下食材的标准份量（克/人）：
食材：{ingredient_name}
只需返回数字，不要其他文字。"""

        api_result = call_ai_api(prompt, api_type="auto")
        if api_result['success']:
            import re
            match = re.search(r'(\d+)', api_result['content'])
            if match:
                portion = int(match.group(1))
                # 缓存到内存中（本次运行有效）
                BASE_PORTIONS[ing_en] = portion
                INGREDIENT_MAP[ingredient_name] = ing_en
                log_info('%s', f"✅ AI识别新食材: {ingredient_name} -> {ing_en} ({portion}g)")
                return portion
    except Exception as e:
        log_warn('%s', f"⚠️ AI识别食材失败: {e}，使用默认值")
    # 3. 失败则使用默认值
    return 100

def calculate_impact(ingredients, people_num=3, portion_coefficient=1.0, meal_type='home'):
    """计算环保影响"""
    total_portion = 0
    for ing in ingredients:
        # 🔑 关键改进：使用智能份量获取（数据库 + AI识别）
        base = get_smart_portion(ing)
        multiplier = MEAL_MULTIPLIERS.get(meal_type, 1.0) * portion_coefficient
        total_portion += base * people_num * multiplier

    traditional_portion = total_portion * (1 + WASTE_RATIO)
    waste_reduced = traditional_portion - total_portion
    water_saved = waste_reduced * ENV_FACTORS['water_per_g']
    co2_reduced = waste_reduced * ENV_FACTORS['co2_per_g']

    return {
        'food_waste': round(waste_reduced, 2),
        'water': round(water_saved, 2),
        'carbon': round(co2_reduced, 2)
    }



def _fallback_batch_estimate(ingredients, people_num, weight_db):
    """降级方案：使用数据库+INGREDIENT_MAP进行估算"""
    log_info('%s', "   🔄 使用降级方案估算食材重量")
    results = []
    category_totals = {
        'vegetables': 0,
        'fruits': 0,
        'meat': 0,
        'eggs': 0,
        'grains': 0,
        'dairy': 0
    }

    for ingredient in ingredients:
        ingredient = ingredient.strip()
        if not ingredient:
            continue

        found = False
        # 检查数据库
        for category in ['vegetables', 'fruits', 'meat', 'eggs', 'grains', 'dairy']:
            if ingredient in weight_db.get(category, {}):
                item = weight_db[category][ingredient]
                weight = item['weight_per_unit'] * people_num  # 乘以人数
                category_totals[category] += weight
                results.append({
                    'ingredient': ingredient,
                    'source': 'database',
                    'category': category,
                    'estimated_weight': weight
                })
                log_info('%s', f"      📊 {ingredient} → {category}: {weight}g (数据库)")
                found = True
                break

        # 检查INGREDIENT_MAP
        if not found and ingredient in INGREDIENT_MAP:
            mapped = INGREDIENT_MAP[ingredient]
            if mapped in ['tomato', 'potato', 'tofu', 'bean_sprout']:
                category = 'vegetables'
                weight = 150 * people_num
            elif mapped in ['fish', 'chicken', 'beef']:
                category = 'meat'
                weight = 120 * people_num
            elif mapped == 'egg':
                category = 'eggs'
                weight = 50 * people_num
            else:
                category = 'vegetables'
                weight = 100 * people_num

            category_totals[category] += weight
            results.append({
                'ingredient': ingredient,
                'source': 'map_fallback',
                'category': category,
                'estimated_weight': weight
            })
            log_info('%s', f"      📊 {ingredient} → {category}: {weight}g (映射表)")
            found = True

        # 默认值
        if not found:
            # 根据关键词猜测类别
            if any(kw in ingredient for kw in ['菜', '瓜', '菇', '豆', '萝卜']):
                category = 'vegetables'
                weight = 150 * people_num
            elif any(kw in ingredient for kw in ['苹果', '香蕉', '梨', '桃', '葡萄']):
                category = 'fruits'
                weight = 150 * people_num
            elif any(kw in ingredient for kw in ['猪', '牛', '羊', '鸡', '鸭', '鱼', '肉']):
                category = 'meat'
                weight = 120 * people_num
            elif '蛋' in ingredient:
                category = 'eggs'
                weight = 50 * people_num
            else:
                category = 'vegetables'
                weight = 100 * people_num

            category_totals[category] += weight
            results.append({
                'ingredient': ingredient,
                'source': 'keyword_guess',
                'category': category,
                'estimated_weight': weight
            })
            log_info('%s', f"      📊 {ingredient} → {category}: {weight}g (关键词猜测)")
    log_info('%s', "   ✅ 降级方案完成，分类汇总:")
    log_info('%s', f"      蔬菜: {category_totals['vegetables']}g")
    log_info('%s', f"      水果: {category_totals['fruits']}g")
    log_info('%s', f"      肉类: {category_totals['meat']}g")
    log_info('%s', f"      蛋类: {category_totals['eggs']}g")
    return jsonify({
        'success': True,
        'results': results,
        'total_count': len(results),
        'db_count': sum(1 for r in results if r['source'] == 'database'),
        'ai_count': sum(1 for r in results if r['source'] != 'database'),
        'category_totals': category_totals
    })



__all__ = [
    'BASE_PORTIONS',
    'INGREDIENT_DB',
    'INGREDIENT_MAP',
    '_fallback_batch_estimate',
    'calculate_impact',
    'get_smart_portion',
    'load_food_weight_database',
    'load_ingredient_database',
    'parse_dining_preferences',
]

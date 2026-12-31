"""Multimodal routes: food weight estimation, image recognition (GLM-4V), and ASR voice."""

from __future__ import annotations

import json
import os

import requests
from flask import Blueprint, jsonify, request

from ..ai_client import call_ai_api, get_user_facing_ai_error
from ..config import (
    ZHIPU_API_KEY,
    ZHIPU_API_URL,
    http_post,
    log_info,
    log_warn,
    resolve_data_file,
    rt,
)
from ..eco import INGREDIENT_MAP, _fallback_batch_estimate, parse_dining_preferences

bp = Blueprint('multimodal', __name__)

@bp.route('/api/food_weight/query', methods=['POST'])
def query_food_weight():
    """查询食材重量 - 优先使用本地数据库，未收录的调用AI"""
    data = request.get_json(silent=True) or {}
    food_name = data.get('food_name', '').strip()
    language = data.get('language', 'zh-CN')

    if not food_name:
        error = 'Please enter an ingredient name' if language == 'en-US' else '请输入食材名称'
        return jsonify({'success': False, 'error': error})

    try:
        # 1. 优先从本地数据库查找
        db_path = resolve_data_file('food_weight_database.json')
        if os.path.exists(db_path):
            with open(db_path, encoding='utf-8') as f:
                weight_db = json.load(f)

            # 在所有类别中搜索
            for category in ['vegetables', 'fruits', 'meat', 'eggs', 'grains', 'dairy']:
                if food_name in weight_db.get(category, {}):
                    item = weight_db[category][food_name]
                    if language == 'en-US':
                        result_text = (
                            f"**{food_name}**: approximately {item['weight_per_unit']} g "
                            f"per common serving."
                        )
                    else:
                        result_text = (
                            f"**{food_name}**：常见 1 份约 {item['weight_per_unit']} 克。\n\n"
                            f"{item.get('note', '')}"
                        ).strip()
                    return jsonify({
                        'success': True,
                        'source': 'database',
                        'food_name': food_name,
                        'unit': item['unit'],
                        'weight_per_unit': item['weight_per_unit'],
                        'note': item['note'],
                        'estimated_weight': item['weight_per_unit'],  # 默认按1个单位计算
                        'result': result_text
                    })

        # 2. 数据库中未找到，调用AI估算
        if language == 'en-US':
            prompt = f"""Give a concise approximate weight reference for this food to help estimate intake:

Food: {food_name}

Use a practical format, for example:
- 1 medium apple ≈ 200 g
- 1 standard bowl of cooked rice ≈ 150 g
- 1 egg ≈ 50 g

For uncommon foods, provide a reasonable estimate. Return only the weight reference and respond entirely in English."""
        else:
            prompt = f"""请提供以下常见食物的近似重量参考（帮助用户估算摄入量）：

食材名称：{food_name}

请以简洁的格式返回，例如：
- 1个中等大小的苹果 ≈ 200g
- 1碗米饭（标准碗）≈ 150g
- 1个鸡蛋 ≈ 50g
- 1片面包 ≈ 30g

如果是不常见的食材，请给出合理的估算。只返回重量信息，不要其他解释。请全程使用中文回答。"""

        api_result = rt('call_ai_api', call_ai_api)(prompt, api_type="auto")

        if api_result['success']:
            # 解析AI返回的结果，提取重量数值
            result_text = api_result['content']
            # 尝试提取数字（克数）
            import re
            numbers = re.findall(r'(\d+)\s*g', result_text)
            estimated_weight = int(numbers[0]) if numbers else 100  # 默认100g

            return jsonify({
                'success': True,
                'source': 'ai',
                'food_name': food_name,
                'ai_response': result_text,
                'estimated_weight': estimated_weight,
                'result': result_text
            })
        else:
            detail = api_result.get('error', 'Unknown error' if language == 'en-US' else '未知错误')
            prefix = 'AI query failed: ' if language == 'en-US' else 'AI 查询失败：'
            return jsonify({'success': False, 'error': f"{prefix}{detail}"})

    except Exception as e:
        return jsonify({'success': False, 'error': str(e)})

@bp.route('/api/food_weight/batch_estimate', methods=['POST'])
def batch_estimate_food_weight():
    """批量估算食材重量 - 用于自动录入时调用

    ⚠️ 重要改进：让AI直接返回分类汇总后的总重量，而不是单个食材重量
    这样可以避免前端汇总时的误差，提高数据准确性
    """
    data = request.get_json(silent=True) or {}
    ingredients = data.get('ingredients', [])  # 食材列表
    try:
        people_num, _ = parse_dining_preferences(data, 1, 1.0)
    except (TypeError, ValueError) as exc:
        return jsonify({'success': False, 'error': str(exc)}), 400

    if not ingredients:
        return jsonify({'success': False, 'error': '请提供食材列表'})

    try:
        # 加载本地数据库（用于调试和回退）
        db_path = resolve_data_file('food_weight_database.json')
        weight_db = {}
        if os.path.exists(db_path):
            with open(db_path, encoding='utf-8') as f:
                weight_db = json.load(f)

        log_info('%s', f"\n📊 [batch_estimate] 开始处理 {len(ingredients)} 种食材，{people_num}人份")
        log_info('%s', f"   食材列表: {', '.join(ingredients)}")
        # 构建Prompt，让AI直接返回分类汇总结果
        prompt = f"""你是一个专业的营养师和食材分析师。请分析以下食材清单，并计算每类食物的总重量。

【基本信息】
- 食材清单：{', '.join(ingredients)}
- 就餐人数：{people_num}人

【任务要求】
请将这些食材按以下6个类别进行分类，并计算每类的总重量（单位：克）：

1. vegetables（蔬菜类）：包括所有蔬菜（叶菜、根茎、瓜果类蔬菜）、菌菇、豆制品（豆腐、豆干等）
2. fruits（水果类）：包括所有新鲜水果（苹果、香蕉、橙子等）
3. meat（肉类）：包括猪牛羊肉、禽类（鸡鸭鹅）、水产海鲜（鱼虾蟹贝）、加工肉制品（香肠、腊肉等）
4. eggs（蛋类）：包括鸡蛋、鸭蛋、鹌鹑蛋等
5. grains（主食类）：包括米饭、面条、面包、馒头、粥等
6. dairy（乳制品）：包括牛奶、酸奶、奶酪、黄油等

【⚠️ 重要规则 - 必须严格遵守】
1. **肉类包含范围（非常重要）**：
   - ✅ 猪肉、牛肉、羊肉、鸡肉、鸭肉、鹅肉 → meat
   - ✅ 鱼肉、虾、蟹、贝类、鱿鱼、章鱼等海鲜 → meat
   - ✅ 香肠、腊肉、火腿、培根等加工肉 → meat
   - ❌ 豆制品（豆腐、豆干）不属于meat，属于vegetables

2. **蔬菜类包含范围**：
   - ✅ 叶菜类：白菜、菠菜、生菜、油麦菜等
   - ✅ 根茎类：土豆、胡萝卜、白萝卜、洋葱等
   - ✅ 瓜果类：番茄、黄瓜、茄子、青椒等
   - ✅ 菌菇类：香菇、金针菇、木耳等
   - ✅ 豆制品：豆腐、豆干、腐竹、豆浆等
   - ✅ 香菜、葱、姜、蒜等调味蔬菜

3. **水果类**：
   - ✅ 香蕉、苹果、橙子、葡萄、西瓜等所有新鲜水果
   - ❌ 番茄虽然是果实，但在营养学上归类为蔬菜

4. **重量计算原则**：
   - 参考常见食材的标准份量
   - 考虑{people_num}人份的总量
   - 例如：如果1人份羊肉约100g，那么{people_num}人份就是{people_num * 100}g
   - 例如：如果1人份香蕉约150g，那么{people_num}人份就是{people_num * 150}g

5. **只返回JSON格式**，不要其他解释

【输出格式】
请严格按以下JSON格式返回：
{{
  "vegetables": 数字（总克数）,
  "fruits": 数字（总克数）,
  "meat": 数字（总克数）,
  "eggs": 数字（总克数）,
  "grains": 数字（总克数）,
  "dairy": 数字（总克数）
}}

【示例1 - 含肉类和蔬菜】
输入：羊排 200g, 香菜 50g, 白菜 150g
输出：{{"vegetables": 200, "fruits": 0, "meat": 200, "eggs": 0, "grains": 0, "dairy": 0}}
说明：羊排→meat 200g, 香菜+白菜→vegetables 200g

【示例2 - 含水果】
输入：香蕉 2根, 苹果 1个
输出：{{"vegetables": 0, "fruits": 350, "meat": 0, "eggs": 0, "grains": 0, "dairy": 0}}
说明：香蕉+苹果→fruits 350g（假设1根香蕉150g，1个苹果200g）

【示例3 - 混合食材】
输入：牛肉 150g, 番茄 200g, 土豆 150g, 米饭 2碗
输出：{{"vegetables": 350, "fruits": 0, "meat": 150, "eggs": 0, "grains": 300, "dairy": 0}}
说明：番茄+土豆→vegetables 350g, 牛肉→meat 150g, 米饭→grains 300g

现在请分析以下食材：{', '.join(ingredients)}（{people_num}人份）
只返回JSON，不要其他内容。"""

        api_result = rt('call_ai_api', call_ai_api)(prompt, api_type="auto")

        if api_result['success']:
            import json as json_module
            import re

            log_info('%s', f"   🤖 AI响应: {api_result['content'][:200]}...")
            # 尝试解析JSON
            try:
                # 提取JSON部分
                json_match = re.search(r'\{.*\}', api_result['content'], re.DOTALL)
                if json_match:
                    ai_result = json_module.loads(json_match.group())

                    # 验证返回的数据结构
                    required_keys = ['vegetables', 'fruits', 'meat', 'eggs', 'grains', 'dairy']
                    if all(key in ai_result for key in required_keys):
                        log_info('%s', "   ✅ AI返回的分类汇总数据:")
                        log_info('%s', f"      蔬菜: {ai_result['vegetables']}g")
                        log_info('%s', f"      水果: {ai_result['fruits']}g")
                        log_info('%s', f"      肉类: {ai_result['meat']}g")
                        log_info('%s', f"      蛋类: {ai_result['eggs']}g")
                        log_info('%s', f"      主食: {ai_result['grains']}g")
                        log_info('%s', f"      乳制品: {ai_result['dairy']}g")
                        # 构造详细的食材明细（用于调试）
                        detailed_results = []
                        for ingredient in ingredients:
                            ingredient = ingredient.strip()
                            if not ingredient:
                                continue

                            # 尝试从数据库或INGREDIENT_MAP找到类别
                            category = 'unknown'
                            weight = 0

                            # 检查数据库
                            for cat in ['vegetables', 'fruits', 'meat', 'eggs', 'grains', 'dairy']:
                                if ingredient in weight_db.get(cat, {}):
                                    category = cat
                                    weight = weight_db[cat][ingredient]['weight_per_unit']
                                    break

                            # 检查INGREDIENT_MAP
                            if category == 'unknown' and ingredient in INGREDIENT_MAP:
                                mapped = INGREDIENT_MAP[ingredient]
                                if mapped in ['tomato', 'potato', 'tofu', 'bean_sprout']:
                                    category = 'vegetables'
                                elif mapped in ['fish', 'chicken', 'beef']:
                                    category = 'meat'
                                elif mapped == 'egg':
                                    category = 'eggs'

                            detailed_results.append({
                                'ingredient': ingredient,
                                'source': 'database' if weight > 0 else 'ai_estimated',
                                'category': category,
                                'estimated_weight': weight if weight > 0 else 100
                            })

                        return jsonify({
                            'success': True,
                            'results': detailed_results,  # 保留详细列表用于调试
                            'total_count': len(detailed_results),
                            'db_count': sum(1 for r in detailed_results if r['source'] == 'database'),
                            'ai_count': sum(1 for r in detailed_results if r['source'] == 'ai_estimated'),
                            # 关键：返回分类汇总的总重量
                            'category_totals': {
                                'vegetables': ai_result['vegetables'],
                                'fruits': ai_result['fruits'],
                                'meat': ai_result['meat'],
                                'eggs': ai_result['eggs'],
                                'grains': ai_result['grains'],
                                'dairy': ai_result['dairy']
                            }
                        })
                    else:
                        log_warn('%s', "   ❌ AI返回的JSON缺少必要字段")
                        raise ValueError("JSON格式不完整")
                else:
                    log_warn('%s', "   ❌ 未找到JSON格式")
                    raise ValueError("无法解析JSON")
            except Exception as e:
                log_warn('%s', f"   ❌ JSON解析失败: {e}")
                # 降级到旧方法
                return _fallback_batch_estimate(ingredients, people_num, weight_db)
        else:
            log_warn('%s', f"   ❌ AI调用失败: {api_result.get('error')}")
            return _fallback_batch_estimate(ingredients, people_num, weight_db)

    except Exception as e:
        log_warn('%s', f"   ❌ 批量估算异常: {str(e)}")
        return jsonify({'success': False, 'error': str(e)})



@bp.route('/api/image_recognize', methods=['POST'])
def image_recognize():
    """拍照识菜 - 图像识别食材"""
    data = request.get_json(silent=True) or {}
    image_base64 = data.get('image_base64', '')
    language = data.get('language', 'zh-CN')  # 🌐 获取语言设置

    if not image_base64:
        return jsonify({'success': False, 'error': '请上传图片'})
    # 上传大小独立限制：base64 字符串约 14M 对应原图约 10MB，
    # 防止绕过前端压缩的超大图撑爆内存（语音接口同理有 25MB 上限）。
    if len(image_base64) > 14_000_000:
        return jsonify({'success': False, 'error': '图片过大，请选择 10MB 以内的图片'}), 413

    try:
        import base64
        import io

        from PIL import Image

        # 解码 base64 图片
        image_data = base64.b64decode(image_base64)
        image = Image.open(io.BytesIO(image_data))

        # 压缩图片（减少网络传输）
        max_size = 800
        if max(image.size) > max_size:
            ratio = max_size / max(image.size)
            new_size = (int(image.size[0] * ratio), int(image.size[1] * ratio))
            image = image.resize(new_size, Image.Resampling.LANCZOS)

        # 转换为 JPEG 并重新编码为 base64
        image_bytes = io.BytesIO()
        image.save(image_bytes, format='JPEG', quality=85, optimize=True)
        image_bytes.seek(0)
        compressed_base64 = base64.b64encode(image_bytes.getvalue()).decode('utf-8')

        # 调用智谱 AI GLM-4V-Flash 视觉模型
        headers = {
            "Authorization": f"Bearer {rt('ZHIPU_API_KEY', ZHIPU_API_KEY)}",
            "Content-Type": "application/json"
        }

        # 🌐 根据语言设置 AI 提示词
        if language == 'en-US':
            prompt_text = """Please identify the food ingredients in this image.

【Important Requirements】
1. Only list specific ingredient names (e.g., tomato, egg, bell pepper, beef)
2. Separate with English commas (,)
3. No descriptive language, don't say 'I see', 'the image contains', etc.
4. If it's a dish, list main ingredients, not dish name
5. When uncertain, give the most likely ingredient name
6. List each ingredient separately, don't combine (e.g., 'potato,beef' not 'potato beef stew')
7. If no obvious ingredients in image, return 'Cannot identify'

【Common Ingredient Examples】
- Vegetables: cabbage, spinach, lettuce, tomato, cucumber, eggplant, bell pepper, onion, potato, carrot
- Meat: pork, beef, lamb, chicken, duck, fish, shrimp, crab
- Eggs: chicken egg, duck egg
- Fruits: apple, banana, orange, grape
- Others: tofu, dried tofu, mushroom, wood ear mushroom

Please return the ingredient list directly, for example:
tomato,egg,bell pepper"""
        else:  # zh-CN
            prompt_text = """请识别这张图片中的食材。

【重要要求】
1. 只列出具体的食材名称（如：西红柿、鸡蛋、青椒、牛肉）
2. 用英文逗号分隔（,）
3. 不要描述性语言，不要说'我看到'、'图片中有'等
4. 如果是菜品，列出主要食材而不是菜名
5. 不确定时给出最可能的食材名称
6. 每个食材单独列出，不要组合（例如：'土豆,牛肉'而不是'土豆炖牛肉'）
7. 如果图片中没有明显食材，返回'无法识别'

【常见食材示例】
- 蔬菜类：白菜、菠菜、生菜、番茄、黄瓜、茄子、青椒、洋葱、土豆、胡萝卜
- 肉类：猪肉、牛肉、羊肉、鸡肉、鸭肉、鱼肉、虾、蟹
- 蛋类：鸡蛋、鸭蛋
- 水果类：苹果、香蕉、橙子、葡萄
- 其他：豆腐、豆干、蘑菇、木耳

请直接返回食材列表，例如：
西红柿,鸡蛋,青椒"""

        payload = {
            "model": "glm-4v-flash",
            "messages": [
                {
                    "role": "user",
                    "content": [
                        {
                            "type": "image_url",
                            "image_url": {
                                "url": f"data:image/jpeg;base64,{compressed_base64}"
                            }
                        },
                        {
                            "type": "text",
                            "text": prompt_text
                        }
                    ]
                }
            ],
            "max_tokens": 200,
            "temperature": 0.3
        }

        response = http_post(ZHIPU_API_URL, headers=headers, json=payload, timeout=90)

        if response.status_code == 200:
            result = response.json()
            ingredients_text = result['choices'][0]['message']['content']

            log_info('%s', "\n📸 [image_recognize] AI识别结果:")
            log_info('%s', f"   原始文本: {ingredients_text}")
            log_info('%s', f"   长度: {len(ingredients_text)} 字符\n")
            return jsonify({
                'success': True,
                'ingredients': ingredients_text
            })
        else:
            error_msg = f"API 调用失败：{response.status_code}"
            if response.status_code == 401:
                error_msg += "\n智谱 AI API 密钥无效或已过期"
            elif response.status_code == 429:
                error_msg += "\n请求过于频繁，请稍后再试"

            return jsonify({'success': False, 'error': error_msg})

    except Exception as e:
        if isinstance(e, (requests.exceptions.ConnectionError, requests.exceptions.Timeout)):
            return jsonify({'success': False, 'error': get_user_facing_ai_error(e)})
        return jsonify({'success': False, 'error': '图像识别暂时不可用，请稍后重试'})


@bp.route('/api/voice_recognize', methods=['POST'])
def voice_recognize():
    """语音识别 - 将音频转换为文字（使用智谱GLM-ASR API）"""
    if 'audio' not in request.files:
        return jsonify({'success': False, 'error': '未找到音频文件'})

    audio_file = request.files['audio']

    try:
        # 读取音频文件
        audio_data = audio_file.read()

        # 检查文件大小（限制25MB）
        if len(audio_data) > 25 * 1024 * 1024:
            return jsonify({'success': False, 'error': '音频文件过大，请录制不超过25MB的音频'})

        # 调用智谱语音识别API（使用multipart/form-data方式）
        headers = {
            "Authorization": f"Bearer {rt('ZHIPU_API_KEY', ZHIPU_API_KEY)}"
        }

        # 构建multipart/form-data请求
        files = {
            'file': ('recording.wav', audio_data, 'audio/wav')
        }

        # 🌐 从请求中获取语言设置（默认为auto自动检测）
        language = request.form.get('language', 'auto')

        data = {
            'model': 'glm-asr-2512',
            'stream': 'false'
        }

        # 如果指定了语言，添加到请求中
        if language in ['zh', 'en']:
            data['language'] = language

        response = http_post(
            "https://open.bigmodel.cn/api/paas/v4/audio/transcriptions",
            headers=headers,
            files=files,
            data=data,
            timeout=90
        )

        if response.status_code == 200:
            result = response.json()
            text = result.get('text', '')

            return jsonify({
                'success': True,
                'text': text
            })
        else:
            error_msg = f"API调用失败：{response.status_code}"
            if response.status_code == 401:
                error_msg += "\n智谱AI API密钥无效"
            elif response.status_code == 400:
                error_msg += "\n请求参数错误，请检查音频格式"
            elif response.status_code == 429:
                error_msg += "\n请求过于频繁，请稍后再试"

            # 尝试获取详细错误信息
            try:
                error_detail = response.json()
                if 'error' in error_detail:
                    error_msg += f"\n详细信息：{error_detail['error']}"
            except (OSError, ValueError, TypeError, KeyError):
                pass

            return jsonify({'success': False, 'error': error_msg})

    except Exception as e:
        if isinstance(e, (requests.exceptions.ConnectionError, requests.exceptions.Timeout)):
            return jsonify({'success': False, 'error': get_user_facing_ai_error(e)})
        return jsonify({'success': False, 'error': '语音识别暂时不可用，请稍后重试'})

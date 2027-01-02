"""WHO / Chinese Dietary Guidelines nutrition assessment and recommendation engine."""

from __future__ import annotations

import json

from .ai_client import call_ai_api
from .config import log_info, log_warn, now_china, resolve_data_file, rt


def load_nutrition_standards():
    """加载 WHO 健康饮食原则与食物膳食指南参考框架。"""
    try:
        json_path = resolve_data_file('un_nutrition_standards.json')

        with open(json_path, encoding='utf-8') as f:
            standards = json.load(f)
        standards_dict = {s['population_group']: s for s in standards}
        return standards_dict
    except Exception as e:
        log_warn('%s', f"❌ 加载营养标准失败:{e}")
        return {}

def get_nutrition_standard(population_group):
    """获取指定人群的营养标准"""
    standards = load_nutrition_standards()
    return standards.get(population_group, standards.get('adults', None))


WHO_HEALTHY_DIET_URL = 'https://www.who.int/news-room/fact-sheets/detail/healthy-diet'
FAO_CHINA_GUIDELINES_URL = 'https://www.fao.org/nutrition/education/dietary-guidelines/regions/china/en/'


def nutrition_reference_block(population_group='all', language='zh-CN'):
    """向每份评估附上可追溯的来源、口径和适用范围。"""
    standard = get_nutrition_standard(population_group) if population_group != 'all' else None
    age_range = standard.get('age_range', '') if standard else '多人群对比'
    if language == 'en-US':
        return (
            "\n---\n\n## Reference framework and calculation\n\n"
            f"- **Population / age**: {age_range or population_group}\n"
            "- **Assessment unit**: total recorded intake for one person on the current day; "
            "recipe-generated records use a per-person estimate.\n"
            "- **Calculation**: each category is the sum of all saved meals, compared with the "
            "configured age-group range. WHO independently recommends at least 400 g/day of "
            "fruit and vegetables combined for people over 10.\n"
            f"- **WHO source**: [Healthy diet]({WHO_HEALTHY_DIET_URL})\n"
            f"- **Food-group reference**: [FAO country profile for the Chinese Dietary Guidelines (2022)]({FAO_CHINA_GUIDELINES_URL})\n"
            "- **Scope**: educational dietary reference only. It is not a diagnosis or an "
            "individual medical prescription; medical conditions require professional advice.\n"
        )
    return (
        "\n---\n\n## 参考依据与计算口径\n\n"
        f"- **适用人群 / 年龄**：{age_range or population_group}\n"
        "- **评估口径**：按 1 人当日已保存的全部餐次汇总；食谱自动记录按每人份估算。\n"
        "- **计算方法**：各类别摄入量 = 当日每餐记录之和，再与应用内的年龄组参考区间比较。"
        "WHO 另行建议 10 岁以上人群每日水果和蔬菜合计至少 400 克。\n"
        f"- **WHO 来源**：[健康饮食事实清单]({WHO_HEALTHY_DIET_URL})\n"
        f"- **分类食物参考**：[FAO 收录的《中国居民膳食指南（2022）》国别页]({FAO_CHINA_GUIDELINES_URL})\n"
        "- **适用范围**：仅用于饮食教育和趋势参考，不构成诊断或个体医疗处方；有疾病或特殊需求时应咨询专业人员。\n"
    )

def generate_multi_group_nutrition_report(user_intake, language='zh-CN'):
    """生成多人群营养对比报告（Markdown格式）"""
    log_info('%s', f"\n👥 [generate_multi_group_nutrition_report] 用户摄入: {user_intake}, 语言: {language}")
    groups = ['adults', 'teens', 'children', 'elderly']

    if language == 'en-US':
        group_names = {
            'adults': 'Adults (18-60 years)',
            'teens': 'Teens (13-17 years)',
            'children': 'Children (6-12 years)',
            'elderly': 'Elderly (60+ years)'
        }
        food_names = {'vegetables': 'Vegetables', 'fruits': 'Fruits', 'meat': 'Meat', 'eggs': 'Eggs'}
        status_names = {'达标': 'Meets Standard', '不足': 'Insufficient', '超标': 'Excessive'}
        status_icons = {'达标': '✅', '不足': '⬇️', '超标': '⬆️'}

        report = "# 👥 Multi-Population Nutrition Assessment Report\n\n"
        report += "*Reference assessment using WHO healthy-diet principles and food-based dietary guidelines*\n\n"

        report += "## 【Your Current Intake】\n\n"
        report += f"- **Vegetables**: {user_intake.get('vegetables', 0)}g\n"
        report += f"- **Fruits**: {user_intake.get('fruits', 0)}g\n"
        report += f"- **Meat**: {user_intake.get('meat', 0)}g\n"
        report += f"- **Eggs**: {user_intake.get('eggs', 0)}g\n\n"

        for group in groups:
            standard = get_nutrition_standard(group)
            if not standard:
                continue

            group_name = group_names[group]
            characteristics_en = standard.get('characteristics_en', standard.get('characteristics', ''))

            report += f"---\n\n## 📋 {group_name}\n\n"

            if characteristics_en:
                report += f"**Group Characteristics**: {characteristics_en}\n\n"

            report += "### Nutrition Standards Comparison\n\n"
            report += "| Food Type | Recommended Range | Your Intake | Status |\n"
            report += "|----------|-------------------|-------------|--------|\n"

            recommendations = standard.get('daily_recommendations', {})

            for food_type in ['vegetables', 'fruits', 'meat', 'eggs']:
                rec = recommendations.get(food_type, {})
                food_name = food_names[food_type]
                intake_amount = user_intake.get(food_type, 0)
                min_val = rec.get('min', 0)
                max_val = rec.get('max', 0)

                if intake_amount < min_val:
                    status = '不足'
                    gap = min_val - intake_amount
                    gap_text = f" (needs {gap}g more)"
                elif intake_amount > max_val:
                    status = '超标'
                    gap = intake_amount - max_val
                    gap_text = f" (exceeds by {gap}g)"
                else:
                    status = '达标'
                    gap = 0
                    gap_text = ''

                icon = status_icons[status]
                status_text = f"{icon} {status_names[status]}{gap_text}"

                report += f"| {food_name} | {min_val}-{max_val}g | {intake_amount}g | {status_text} |\n"

            report += "\n"

            report += "### 💡 Targeted Recommendations\n\n"

            has_issue = False
            for food_type in ['vegetables', 'fruits', 'meat', 'eggs']:
                rec = recommendations.get(food_type, {})
                food_name = food_names[food_type]
                intake_amount = user_intake.get(food_type, 0)
                min_val = rec.get('min', 0)
                max_val = rec.get('max', 0)

                if intake_amount < min_val:
                    gap = min_val - intake_amount
                    report += f"- ⬇️ **Insufficient {food_name}**: For {group_name}, recommend increasing by {gap}g to reach above {min_val}g\n"
                    has_issue = True
                elif intake_amount > max_val:
                    gap = intake_amount - max_val
                    report += f"- ️ **Excessive {food_name}**: For {group_name}, recommend reducing by {gap}g to stay within {max_val}g\n"
                    has_issue = True

            if not has_issue:
                report += f"- ✅ **All Standards Met**: Current intake meets the nutritional needs of {group_name}, please keep it up!\n"

            report += "\n"

        report += "---\n\n## 🎯 Overall Recommendations\n\n"
        report += "Since different population groups have varying nutritional needs, we recommend:\n\n"
        report += "1. **Separate Meals**: Prepare food portions suitable for each group's nutritional needs\n"
        report += "2. **Key Focus**: Prioritize meeting the special nutritional needs of children and elderly\n"
        report += "3. **Flexible Adjustment**: Adjust food portions according to actual dining situations\n"
        report += "4. **Diverse Diet**: Ensure food variety and balanced nutrition\n\n"

        report += nutrition_reference_block('all', language)
    else:
        group_names = {
            'adults': '成年人 (18-60 岁)',
            'teens': '青少年 (13-17 岁)',
            'children': '儿童 (6-12 岁)',
            'elderly': '老年人 (60 岁以上)'
        }

        report = "# 👥 多人群营养评估报告\n\n"
        report += "*参考 WHO 健康饮食原则与食物膳食指南的多人群评估*\n\n"

        report += "## 【您当前摄入】\n\n"
        report += f"- **蔬菜**: {user_intake.get('vegetables', 0)}g\n"
        report += f"- **水果**: {user_intake.get('fruits', 0)}g\n"
        report += f"- **肉类**: {user_intake.get('meat', 0)}g\n"
        report += f"- **蛋类**: {user_intake.get('eggs', 0)}g\n\n"

        for group in groups:
            standard = get_nutrition_standard(group)
            if not standard:
                continue

            group_name = group_names[group]
            report += f"---\n\n## 📋 {group_name}\n\n"

            if standard.get('characteristics'):
                report += f"**群体特点**: {standard['characteristics']}\n\n"

            report += "### 营养标准对比\n\n"
            report += "| 食物类型 | 推荐范围 | 您的摄入 | 状态 |\n"
            report += "|---------|---------|---------|------|\n"

            icons = {'达标': '✅', '不足': '⬇️', '超标': '⬆️'}
            recommendations = standard.get('daily_recommendations', {})

            for food_type in ['vegetables', 'fruits', 'meat', 'eggs']:
                rec = recommendations.get(food_type, {})
                chinese_name = {'vegetables': '蔬菜', 'fruits': '水果', 'meat': '肉类', 'eggs': '蛋类'}[food_type]
                intake_amount = user_intake.get(food_type, 0)
                min_val = rec.get('min', 0)
                max_val = rec.get('max', 0)

                if intake_amount < min_val:
                    status = '不足'
                    gap = min_val - intake_amount
                elif intake_amount > max_val:
                    status = '超标'
                    gap = intake_amount - max_val
                else:
                    status = '达标'
                    gap = 0

                icon = icons.get(status, '❓')
                status_text = f"{icon} {status}"
                if gap > 0:
                    if status == '不足':
                        status_text += f" (还差 {gap}g)"
                    else:
                        status_text += f" (超出 {gap}g)"

                report += f"| {chinese_name} | {min_val}-{max_val}g | {intake_amount}g | {status_text} |\n"

            report += "\n"

            report += "### 💡 针对性建议\n\n"

            has_issue = False
            for food_type in ['vegetables', 'fruits', 'meat', 'eggs']:
                rec = recommendations.get(food_type, {})
                chinese_name = {'vegetables': '蔬菜', 'fruits': '水果', 'meat': '肉类', 'eggs': '蛋类'}[food_type]
                intake_amount = user_intake.get(food_type, 0)
                min_val = rec.get('min', 0)
                max_val = rec.get('max', 0)

                if intake_amount < min_val:
                    gap = min_val - intake_amount
                    report += f"- ️ **{chinese_name}不足**: 对于{group_name}，建议增加{gap}g，达到{min_val}g以上\n"
                    has_issue = True
                elif intake_amount > max_val:
                    gap = intake_amount - max_val
                    report += f"- ⬆️ **{chinese_name}超标**: 对于{group_name}，建议减少{gap}g，控制在{max_val}g以内\n"
                    has_issue = True

            if not has_issue:
                report += f"- ✅ **全部达标**: 当前摄入量符合{group_name}的营养需求，请继续保持！\n"

            report += "\n"

        report += "---\n\n## 🎯 综合建议\n\n"
        report += "由于不同人群的营养需求存在差异，建议：\n\n"
        report += "1. **分餐准备**: 为不同人群准备适合其营养需求的食物份量\n"
        report += "2. **重点关注**: 优先满足儿童和老年人的特殊营养需求\n"
        report += "3. **灵活调整**: 根据实际用餐情况，适当增减各类食物的份量\n"
        report += "4. **多样化饮食**: 确保食物种类丰富，营养均衡\n\n"

        report += nutrition_reference_block('all', language)

    return report

def generate_nutrition_report(user_intake, population_group, language='zh-CN'):
    """生成完整的营养评估报告（Markdown格式）"""
    assessment = nutrition_assessment(user_intake, population_group, language)

    if 'error' in assessment:
        return assessment['error']

    # 🌐 根据语言生成不同的报告
    if language == 'en-US':
        return generate_nutrition_report_en(user_intake, population_group, assessment)
    else:
        return generate_nutrition_report_zh(user_intake, population_group, assessment)

def generate_nutrition_report_en(user_intake, population_group, assessment):
    """Generate English nutrition assessment report"""
    group_names = {
        'adults': 'Adults (18-60 years)',
        'teens': 'Teens (13-17 years)',
        'children': 'Children (6-12 years)',
        'elderly': 'Elderly (60+ years)'
    }
    group_name = group_names.get(population_group, population_group)

    food_names = {
        'vegetables': 'Vegetables',
        'fruits': 'Fruits',
        'meat': 'Meat',
        'eggs': 'Eggs'
    }

    status_names = {
        'Meets Standard': 'Meets Standard',
        'Insufficient': 'Insufficient',
        'Excessive': 'Excessive',
        'Not Recorded': 'Not Recorded',
        # 保持中文键以兼容旧代码
        '达标': 'Meets Standard',
        '不足': 'Insufficient',
        '超标': 'Excessive',
        '未录入': 'Not Recorded'
    }

    status_icons = {
        'Meets Standard': '✅',
        'Insufficient': '⬇️',
        'Excessive': '⬆️',
        'Not Recorded': '⏸️',
        # 保持中文键以兼容旧代码
        '达标': '✅',
        '不足': '⬇️',
        '超标': '⬆️',
        '未录入': '⏸️'
    }

    standard = get_nutrition_standard(population_group)

    report = "# 📊 Nutrition Assessment Report\n\n"

    # Basic Information
    report += "## [Basic Information]\n\n"
    report += f"- **Assessment Date**: {now_china().strftime('%Y-%m-%d %H:%M')}\n"
    report += f"- **Population Group**: {group_name}\n"

    total_intake = sum(user_intake.get(food, 0) for food in ['vegetables', 'fruits', 'meat', 'eggs'])
    report += f"- **Total Intake**: {total_intake}g\n\n"

    # Intake Data Comparison
    report += "## [Intake Data Comparison]\n\n"
    report += "| Food Type | Current Intake | Recommended Range | Status |\n"
    report += "|-----------|----------------|-------------------|--------|\n"

    for food_type in ['vegetables', 'fruits', 'meat', 'eggs']:
        data = assessment[food_type]
        intake_amount = data['intake']
        english_name = food_names.get(food_type, food_type)
        status = data['status']
        status_en = status_names.get(status, status)
        icon = status_icons.get(status, '❓')

        if standard and status not in ['未录入', 'Not Recorded']:
            recommendations = standard['daily_recommendations'].get(food_type, {})
            min_rec = recommendations.get('min', 0)
            max_rec = recommendations.get('max', 0)
            range_str = f"{min_rec}-{max_rec}g"
        else:
            range_str = "-"

        report += f"| {english_name} | {intake_amount}g | {range_str} | {icon} {status_en} |\n"

    report += "\n"

    # Detailed Analysis
    report += "## [Detailed Analysis]\n\n"

    for food_type in ['vegetables', 'fruits', 'meat', 'eggs']:
        data = assessment[food_type]
        english_name = food_names.get(food_type, food_type)
        status = data['status']
        icon = status_icons.get(status, '❓')

        report += f"### {icon} {english_name}\n\n"
        report += f"- **Current Intake**: {data['intake']}g\n"

        if data['gap'] > 0:
            if status == 'Insufficient':
                report += f"- **Gap**: {data['gap']}g below minimum recommendation\n"
            elif status == 'Excessive':
                report += f"- **Excess**: {data['gap']}g above maximum recommendation\n"

        # 🔧 直接使用已翻译的 suggestion，无需再次翻译
        report += f"- **Suggestion**: {data['suggestion']}\n\n"

    # Comprehensive Evaluation
    report += "## [Comprehensive Evaluation]\n\n"

    status_count = {'Meets Standard': 0, 'Insufficient': 0, 'Excessive': 0, 'Not Recorded': 0}
    for food_type in ['vegetables', 'fruits', 'meat', 'eggs']:
        status = assessment[food_type]['status']
        status_count[status] = status_count.get(status, 0) + 1

    if status_count['Meets Standard'] == 4:
        report += "🎉 **Excellent!** All food categories meet the recommended standards. Please continue to maintain a balanced diet!\n\n"
    elif status_count['Meets Standard'] >= 2:
        report += "👍 **Good!** Most food categories are reasonable. Pay attention to adjusting insufficient or excessive categories.\n\n"
    elif status_count['Not Recorded'] > 0:
        report += "️ **To be improved** Some food categories have not been recorded yet. It is recommended to supplement them for more accurate assessment.\n\n"
    else:
        report += "💡 **Needs improvement** Most food categories do not meet the standards. It is recommended to refer to the health tips below for adjustments.\n\n"

    # Health Tips
    report += "## [Health Tips]\n\n"

    tips = []
    if assessment['vegetables']['status'] == 'Insufficient':
        tips.append("🥬 Insufficient vegetable intake may lack dietary fiber and vitamins. It is recommended to increase green leafy vegetables.")
    if assessment['fruits']['status'] == 'Insufficient':
        tips.append("🍎 Insufficient fruit intake may lack vitamin C. It is recommended to add fresh fruits appropriately.")
    if assessment['meat']['status'] == 'Excessive':
        tips.append(" Excessive meat intake may increase fat intake. It is recommended to reduce red meat and increase fish and poultry.")
    if assessment['eggs']['status'] == 'Excessive':
        tips.append(" Excessive egg intake requires attention to cholesterol. It is recommended to control daily egg intake.")

    if not tips:
        tips.append("✨ Current diet structure is relatively reasonable. It is recommended to continue maintaining a diverse diet.")
        tips.append("💧 Don't forget to drink enough water every day (recommended 1500-2000ml).")
        tips.append("🏃 Combine with appropriate exercise for better results.")

    for tip in tips:
        report += f"- {tip}\n"

    report += nutrition_reference_block(population_group, 'en-US')

    return report

def generate_nutrition_report_zh(user_intake, population_group, assessment):
    """生成中文营养评估报告"""
    # 人群名称映射
    group_names = {
        'adults': '成年人 (18-60 岁)',
        'teens': '青少年 (13-17 岁)',
        'children': '儿童 (6-12 岁)',
        'elderly': '老年人 (60 岁以上)'
    }
    group_name = group_names.get(population_group, population_group)

    # 加载营养标准
    standard = get_nutrition_standard(population_group)

    # 生成报告
    report = "# 📊 营养评估报告\n\n"

    # 基本信息
    report += "## 【基本信息】\n\n"
    report += f"- **评估日期**: {now_china().strftime('%Y-%m-%d %H:%M')}\n"
    report += f"- **人群分类**: {group_name}\n"

    # 计算总摄入量
    total_intake = sum(user_intake.get(food, 0) for food in ['vegetables', 'fruits', 'meat', 'eggs'])
    report += f"- **总摄入量**: {total_intake}g\n\n"

    # 摄入数据对比
    report += "## 【摄入数据对比】\n\n"
    report += "| 食物类型 | 当前摄入 | 推荐范围 | 状态 |\n"
    report += "|---------|---------|---------|------|\n"

    icons = {'达标': '✅', '不足': '⬇️', '超标': '⬆️', '未录入': '⏸️'}

    for food_type in ['vegetables', 'fruits', 'meat', 'eggs']:
        data = assessment[food_type]
        intake_amount = data['intake']
        chinese_name = data['chinese_name']
        status = data['status']
        icon = icons.get(status, '❓')

        if standard and status != '未录入':
            recommendations = standard['daily_recommendations'].get(food_type, {})
            min_rec = recommendations.get('min', 0)
            max_rec = recommendations.get('max', 0)
            range_str = f"{min_rec}-{max_rec}g"
        else:
            range_str = "-"

        report += f"| {chinese_name} | {intake_amount}g | {range_str} | {icon} {status} |\n"

    report += "\n"

    # 详细分析
    report += "## 【详细分析】\n\n"

    for food_type in ['vegetables', 'fruits', 'meat', 'eggs']:
        data = assessment[food_type]
        chinese_name = data['chinese_name']
        status = data['status']
        suggestion = data['suggestion']

        icon = icons.get(status, '❓')
        report += f"### {icon} {chinese_name}\n\n"
        report += f"- **当前摄入**: {data['intake']}g\n"

        if data['gap'] > 0:
            if status == '不足':
                report += f"- **差距**: 还差 {data['gap']}g 达到最低推荐量\n"
            elif status == '超标':
                report += f"- **超出**: 超过最高推荐量 {data['gap']}g\n"

        report += f"- **建议**: {suggestion}\n\n"

    # 综合评价
    report += "## 【综合评价】\n\n"

    # 统计各种状态的数量
    status_count = {'达标': 0, '不足': 0, '超标': 0, '未录入': 0}
    for food_type in ['vegetables', 'fruits', 'meat', 'eggs']:
        status = assessment[food_type]['status']
        status_count[status] = status_count.get(status, 0) + 1

    if status_count['达标'] == 4:
        report += "🎉 **优秀！** 所有食物类别摄入均符合推荐标准，请继续保持均衡饮食！\n\n"
    elif status_count['达标'] >= 2:
        report += "👍 **良好！** 大部分食物类别摄入合理，注意调整不足或超标的类别。\n\n"
    elif status_count['未录入'] > 0:
        report += "⚠️ **待完善** 部分食物类别尚未录入，建议补充完整以获得更准确的评估。\n\n"
    else:
        report += "💡 **需改进** 多数食物类别摄入不达标，建议参考下方健康提示进行调整。\n\n"

    # 健康提示
    report += "## 【健康提示】\n\n"

    tips = []
    if assessment['vegetables']['status'] == '不足':
        tips.append("🥬 蔬菜摄入不足可能缺乏膳食纤维和维生素，建议增加绿叶蔬菜摄入")
    if assessment['fruits']['status'] == '不足':
        tips.append("🍎 水果摄入不足可能缺乏维生素C，建议适量增加新鲜水果")
    if assessment['meat']['status'] == '超标':
        tips.append("🥩 肉类摄入过多可能增加脂肪摄入，建议减少红肉，增加鱼类和禽类")
    if assessment['eggs']['status'] == '超标':
        tips.append("🥚 蛋类摄入过多需注意胆固醇，建议控制每日蛋类摄入量")

    if not tips:
        tips.append("✨ 当前饮食结构较为合理，建议继续保持多样化饮食")
        tips.append("💧 别忘了每天喝足够的水（建议1500-2000ml）")
        tips.append("🏃 配合适量运动，效果更佳")

    for tip in tips:
        report += f"- {tip}\n"

    report += nutrition_reference_block(population_group, 'zh-CN')

    return report

def translate_suggestion_to_en(suggestion):
    """Translate Chinese suggestion to English"""
    # Simple translation mapping
    translations = {
        '建议增加': 'Recommend increasing',
        '摄入': 'intake',
        '当前': 'current',
        '还差': 'still need',
        '达到最低推荐量': 'to reach minimum recommendation',
        '建议减少': 'Recommend reducing',
        '已超过推荐最大值': 'exceeds maximum recommendation by',
        '摄入充足': 'Intake is sufficient',
        '请继续保持': 'please keep it up',
        '暂未录入': 'Not yet recorded',
        '如已摄入请补充录入': 'if consumed, please supplement the record',
        '摄入较少': 'Intake is relatively low',
        '建议适当增加': 'recommend appropriate increase',  # 🔧 修复：移除中文残留
        '摄入略多': 'Intake is slightly high',
        '建议后续餐次适当控制': 'recommend controlling in subsequent meals',
    }

    result = suggestion
    for cn, en in translations.items():
        result = result.replace(cn, en)

    return result

def nutrition_assessment(user_intake, population_group, language='zh-CN'):
    """全维度营养健康评估引擎（支持多语言）"""
    standard = get_nutrition_standard(population_group)
    if not standard:
        error_msg = f'未找到人群 {population_group} 的营养标准' if language == 'zh-CN' else f'Nutrition standard for {population_group} not found'
        return {'error': error_msg}

    #  多语言食物名称映射
    if language == 'en-US':
        food_names = {
            'vegetables': 'Vegetables',
            'fruits': 'Fruits',
            'meat': 'Meat',
            'eggs': 'Eggs'
        }
    else:  # zh-CN
        food_names = {
            'vegetables': '蔬菜',
            'fruits': '水果',
            'meat': '肉类',
            'eggs': '蛋类'
        }

    food_types = ['vegetables', 'fruits', 'meat', 'eggs']
    recorded_foods = []
    for food_type in food_types:
        v = user_intake.get(food_type, 0)
        try:
            if int(v) > 0:
                recorded_foods.append(food_type)
        except (ValueError, TypeError):
            pass
    is_partial_entry = len(recorded_foods) < 4

    assessment = {}
    for food_type in ['vegetables', 'fruits', 'meat', 'eggs']:
        intake = user_intake.get(food_type, 0)
        recommendations = standard['daily_recommendations'].get(food_type, {})
        min_rec = recommendations.get('min', 0)
        max_rec = recommendations.get('max', 0)
        food_name = food_names[food_type]

        if is_partial_entry and intake == 0:
            status = '未录入' if language == 'zh-CN' else 'Not Recorded'
            gap = 0  # 未录入时差距为0
            if language == 'en-US':
                suggestion = f"Not yet recorded {food_name}, if consumed please supplement the record"
            else:
                suggestion = f"暂未录入{food_name},如已摄入请补充录入"
        elif intake < min_rec:
            status = "不足" if language == 'zh-CN' else "Insufficient"
            gap = min_rec - intake
            if language == 'en-US':
                suggestion = f"Recommend increasing {food_name} intake, current {intake}g, still need {gap}g to reach minimum recommendation"
                if is_partial_entry:
                    suggestion = f"{food_name} intake is relatively low ({intake}g), recommend appropriate increase"
            else:
                suggestion = f"建议增加{food_name}摄入,当前{intake}g,距离推荐最小值还差{gap}g"
                if is_partial_entry:
                    suggestion = f"{food_name}摄入较少({intake}g),建议适当增加"
        elif intake > max_rec:
            status = "超标" if language == 'zh-CN' else "Excessive"
            gap = intake - max_rec
            if language == 'en-US':
                suggestion = f"Recommend reducing {food_name} intake, current {intake}g, exceeds maximum recommendation by {gap}g"
                if is_partial_entry:
                    suggestion = f"{food_name} intake is slightly high ({intake}g), recommend controlling in subsequent meals"
            else:
                suggestion = f"建议减少{food_name}摄入,当前{intake}g,已超过推荐最大值{gap}g"
                if is_partial_entry:
                    suggestion = f"{food_name}摄入略多({intake}g),建议后续餐次适当控制"
        else:
            status = "达标" if language == 'zh-CN' else "Meets Standard"
            gap = 0
            if language == 'en-US':
                suggestion = f"{food_name} intake is sufficient ({intake}g), please keep it up"
            else:
                suggestion = f"{food_name}摄入充足({intake}g),请继续保持"

        assessment[food_type] = {
            'intake': intake,
            'status': status,
            'gap': gap,
            'chinese_name': food_names[food_type],
            'suggestion': suggestion
        }

    return assessment

def generate_personalized_plan(user_intake, population_group, fridge_items=None, language='zh-CN'):
    """分人群差异化饮食方案生成"""
    assessment = nutrition_assessment(user_intake, population_group, language)

    population_info = {
        'adults': '成年人,需要均衡营养以维持身体机能',
        'children': '儿童,处于生长发育期,需要充足的蛋白质和钙质',
        'elderly': '老年人,消化吸收能力下降,需要易消化、高钙的食物'
    }

    population_info_en = {
        'adults': 'Adults, need balanced nutrition to maintain body functions',
        'children': 'Children, in growth and development stage, need sufficient protein and calcium',
        'elderly': 'Elderly, decreased digestive capacity, need easily digestible and high-calcium foods'
    }

    insufficient = [k for k, v in assessment.items() if v['status'] == '不足']
    excessive = [k for k, v in assessment.items() if v['status'] == '超标']

    if language == 'en-US':
        prompt = f"""You are a professional nutritionist. Please generate a personalized diet plan for TOMORROW based on today's intake.

【User Information】
- Population Group: {population_group} ({population_info_en.get(population_group, '')})
- Today's intake (compared with the configured WHO/food-based dietary reference framework): Vegetables {user_intake.get('vegetables', 0)}g, Fruits {user_intake.get('fruits', 0)}g, Meat {user_intake.get('meat', 0)}g, Eggs {user_intake.get('eggs', 0)}g

【Nutrition Assessment Results】
- Insufficient Intake: {', '.join(insufficient) if insufficient else 'None'}
- Excessive Intake: {', '.join(excessive) if excessive else 'None'}

【Task Requirements】
1. Analyze the special nutritional needs of this population group
2. Provide supplementation suggestions for insufficient intake items
3. Provide control suggestions for excessive intake items
4. Generate TOMORROW's diet recommendations (specific dishes + ingredient amounts) to fill today's gaps
5. Consider the digestive characteristics of this group (elderly: soft food, children: fun food, adults: balanced food)

【Output Format】
## Nutrition Assessment Summary
## Improvement Suggestions (at least 3)
## Tomorrow's Recipe Recommendations (2-3 dishes)

【Reply Requirements】
- Concise and clear, focus on key points
- Use structured headings and lists
- Avoid lengthy explanations
- Keep each suggestion under 50 words

Please respond entirely in English."""
    else:
        prompt = f"""你是一位专业营养师,请根据今日摄入情况生成**明日**个性化饮食方案:

【用户信息】
- 人群标签:{population_group}({population_info.get(population_group, '')})
- 今日摄入（对比 WHO 健康饮食原则与食物膳食指南参考框架）:蔬菜{user_intake.get('vegetables', 0)}g、水果{user_intake.get('fruits', 0)}g、肉类{user_intake.get('meat', 0)}g、蛋类{user_intake.get('eggs', 0)}g

【营养评估结果】
- 摄入不足:{', '.join(insufficient) if insufficient else '无'}
- 摄入超标:{', '.join(excessive) if excessive else '无'}

【任务要求】
1. 分析该人群的特殊营养需求
2. 针对摄入不足项给出补充建议
3. 针对摄入超标项给出控制建议
4. 生成**明日**饮食建议(具体菜品 + 食材用量)，以弥补今日缺口
5. 考虑该人群的消化特点(老年人软烂、儿童趣味、成年人均衡)

【输出格式】
## 营养评估总结
## 改善建议(至少 3 条)
## 明日食谱推荐(2-3 道菜)

【回复要求】
- 简洁明了，重点突出
- 使用结构化标题和列表
- 避免冗长解释
- 每条建议控制在50字以内"""

    try:
        api_result = rt('call_ai_api', call_ai_api)(prompt, api_type="auto")
        if api_result['success']:
            return api_result['content']
        else:
            return f"AI 生成失败:{api_result.get('error', '未知错误')}"
    except Exception as e:
        return f"生成方案时出错:{str(e)}"

def build_daily_recommendation_prompt(user_intake, population_group, fridge_items, language='zh-CN',
                                      people_num=1, appetite=1.0):
    """构建明日饮食推荐 Prompt（供流式与非流式接口复用，按 WHO/膳食指南缺口优先补充）"""
    assessment = nutrition_assessment(user_intake, population_group, language)
    standard = get_nutrition_standard(population_group)

    # 收集摄入不足的食材类别
    deficient_foods = []
    for _food_type, data in assessment.items():
        if data['status'] in ('不足', 'Insufficient'):
            deficient_foods.append({
                'name': data['chinese_name'],
                'intake': data['intake'],
                'gap': data['gap']
            })

    # 冰箱食材列表
    if fridge_items:
        ingredients_str = ", ".join([
            f"{item['name']}{item.get('quantity', '')}{item.get('unit', 'g') if item.get('quantity', '') != '' else ''}"
            for item in fridge_items[:5]
        ])
    else:
        ingredients_str = ''

    # 构建营养标准参考
    if standard:
        recs = standard.get('daily_recommendations', {})
        if language == 'en-US':
            food_names = {'vegetables': 'Vegetables', 'fruits': 'Fruits', 'meat': 'Meat', 'eggs': 'Eggs'}
            standard_lines = '\n'.join([
                f"  - {food_names.get(ft, ft)}: {recs.get(ft, {}).get('min', '?')}-{recs.get(ft, {}).get('max', '?')}g/day"
                for ft in ['vegetables', 'fruits', 'meat', 'eggs']
            ])
        else:
            food_names = {'vegetables': '蔬菜', 'fruits': '水果', 'meat': '肉类', 'eggs': '蛋类'}
            standard_lines = '\n'.join([
                f"  - {food_names.get(ft, ft)}: {recs.get(ft, {}).get('min', '?')}-{recs.get(ft, {}).get('max', '?')}g/天"
                for ft in ['vegetables', 'fruits', 'meat', 'eggs']
            ])
    else:
        standard_lines = ''

    if language == 'en-US':
        deficient_desc = '\n'.join([f"  - ⬇️ {d['name']}: current {d['intake']}g, need {d['gap']}g more to reach minimum" for d in deficient_foods]) if deficient_foods else '  - ✅ All food categories meet standards'

        return f"""You are a professional nutritionist. Based on the user's TODAY intake, generate dietary recommendations for TOMORROW to fill nutrition gaps.

【Today's Intake vs UN/WHO Recommended Standards】
Daily reference ranges for {population_group} (WHO healthy-diet principles plus food-based dietary guidelines):
{standard_lines}

Actual TODAY intake:
  - Vegetables: {user_intake.get('vegetables', 0)}g
  - Fruits: {user_intake.get('fruits', 0)}g
  - Meat: {user_intake.get('meat', 0)}g
  - Eggs: {user_intake.get('eggs', 0)}g

【Tomorrow's serving target】
- Serve {people_num} people
- Personal portion factor: {appetite}
- Today's intake above is ONE account holder's per-person intake. Assess it as one person.
- Ingredient quantities for tomorrow must be the TOTAL for all {people_num} diners, scaled by {appetite}.

【Nutrition Gaps — PRIORITIZE supplementing these TOMORROW】
{deficient_desc}

【Available Ingredients (Fridge)】
{ingredients_str if ingredients_str else 'Common household ingredients'}

【User Group】{population_group}

【⚠️ CORE TASK — Recommend TOMORROW's meals】
1. **Primary Goal**: Recommend TOMORROW's recipes that best supplement the DEFICIENT food categories above
2. **Secondary Goal**: Try to use available fridge ingredients when possible
3. If no fridge ingredients match the deficient category, suggest common ingredients from that category
4. Consider the digestion characteristics of {population_group}

【Output Format】
## Today's Nutrition Status Summary (one sentence)
## Tomorrow's Recommended Dishes (2-3, prioritize dishes that supplement deficiencies)
## Required Ingredients (with amounts)
## Brief Steps
## Nutritional Benefits (explain how each dish addresses the deficiency)

【Reply Requirements】
- Concise and focused on addressing nutrition gaps
- Use structured headings and lists
- ⚠️ IMPORTANT: For "Tomorrow's Recommended Dishes", MUST use numbered list format (1. 2. 3.)
- Avoid lengthy explanations
- Keep each dish suggestion under 60 words

Please respond entirely in English."""

    deficient_desc = '\n'.join([f"  - ⬇️ {d['name']}: 当前{d['intake']}g, 还差{d['gap']}g 达到最低推荐量" for d in deficient_foods]) if deficient_foods else '  - ✅ 所有食物类别均达标'

    return f"""你是一位专业营养师。请根据用户**今日**的营养摄入情况，生成**明日**的饮食推荐，以弥补营养缺口。

【今日摄入 vs 饮食参考框架】
{population_group}的每日参考范围（WHO 健康饮食原则 + 食物膳食指南）:
{standard_lines}

今日实际摄入:
  - 蔬菜: {user_intake.get('vegetables', 0)}g
  - 水果: {user_intake.get('fruits', 0)}g
  - 肉类: {user_intake.get('meat', 0)}g
  - 蛋类: {user_intake.get('eggs', 0)}g

【明日份量目标】
- 就餐人数：{people_num} 人
- 个人饭量系数：{appetite}
- 上述今日摄入是账号本人 1 人的实际摄入，营养缺口必须按单人评估。
- 明日食材用量必须给出 {people_num} 人的整餐总量，并按 {appetite} 饭量系数调整。

【营养缺口 — 明日优先补充以下类别】
{deficient_desc}

【冰箱可用食材】
{ingredients_str if ingredients_str else '家常常见食材'}

【用户人群】{population_group}

【⚠️ 核心任务 — 推荐明日食谱】
1. **首要目标**: 推荐最能补充上述"不足"类别的**明日**食谱
2. **次要目标**: 尽量使用冰箱已有的食材
3. 如果冰箱食材无法覆盖不足类别，请推荐该类别中的常见食材
4. 考虑{population_group}的消化特点

【输出格式】
## 今日营养状况总结（一句话）
## 明日推荐菜品（2-3个，优先补充不足类别）
## 所需食材及用量
## 简要步骤
## 营养功效（说明每个菜品如何弥补今日营养缺口）

【回复要求】
- 简洁明了，围绕补充营养缺口
- 使用结构化标题和列表
- ⚠️ 重要：在"明日推荐菜品"部分，必须使用有序数字列表格式（1. 2. 3.）
- 避免冗长解释
- 每条建议控制在60字以内
- 请全程使用中文回答，除必要的单位和专有名词外不要夹杂英文"""


def generate_daily_recommendation(user_intake, population_group, fridge_items, language='zh-CN',
                                  people_num=1, appetite=1.0):
    """基于今日营养摄入缺口 + 现有食材，生成明日饮食推荐（非流式兼容入口）"""
    prompt = build_daily_recommendation_prompt(
        user_intake, population_group, fridge_items, language,
        people_num=people_num, appetite=appetite,
    )

    try:
        api_result = rt('call_ai_api', call_ai_api)(prompt, api_type="auto")
        if api_result['success']:
            return api_result['content']
        else:
            detail = api_result.get('error', 'Unknown error' if language == 'en-US' else '未知错误')
            if language == 'en-US':
                return f"AI generation failed: {detail}"
            return f"AI 生成失败：{detail}"
    except Exception as e:
        if language == 'en-US':
            return f"Error generating recommendation: {str(e)}"
        return f"生成推荐时出错：{str(e)}"



__all__ = [
    'build_daily_recommendation_prompt',
    'generate_daily_recommendation',
    'generate_multi_group_nutrition_report',
    'generate_nutrition_report',
    'generate_nutrition_report_en',
    'generate_nutrition_report_zh',
    'generate_personalized_plan',
    'get_nutrition_standard',
    'load_nutrition_standards',
    'nutrition_assessment',
    'nutrition_reference_block',
    'translate_suggestion_to_en',
]

"""
FoodGuardian AI v3.1 - 智能食谱与家庭环保助手 (Web版)
兼容入口：统一导出 Flask `app` 及 `fgai` 核心模块符号，保证本地启动、Vercel 部署与测试套件 100% 兼容。

运行方式:
    python food_guardian_ai_2.py
访问地址:
    http://localhost:5000
"""

from __future__ import annotations

import os
from datetime import datetime, timedelta

import requests
from werkzeug.security import check_password_hash, generate_password_hash

from fgai import create_app
from fgai.ai_client import (
    _call_zhipu_api,
    _call_zhipu_api_stream,
    _sse_response,
    call_ai_api,
    call_ai_api_stream,
    extract_ai_stream_error,
    get_user_facing_ai_error,
)
from fgai.config import (
    AI_CONNECTION_ERROR_MESSAGE,
    API_MAX_RETRIES,
    API_TIMEOUT,
    AUTH_FAILURE_WINDOW,
    AUTH_INACTIVITY_TIMEOUT,
    AUTH_LOCK_DURATION,
    AUTH_MAX_FAILURES,
    BASE_DIR,
    CHINA_TZ,
    COLORS,
    DEVELOPER_ACCOUNTS,
    ENABLE_DETAILED_LOGS,
    ENV_FACTORS,
    HTTP_SESSION,
    INACTIVE_ACCOUNT_CLEANUP_DAYS,
    LOCAL_ACCOUNT_DB,
    MAX_APPETITE_FACTOR,
    MAX_DINERS,
    MEAL_MULTIPLIERS,
    MIN_APPETITE_FACTOR,
    MIN_DINERS,
    SUPABASE_KEY,
    SUPABASE_URL,
    TEXT_GENERATION_API_KEY,
    WASTE_RATIO,
    ZHIPU_API_KEY,
    ZHIPU_API_KEY_TEXT,
    ZHIPU_API_URL,
    _auth_failures,
    _auth_failures_lock,
    get_china_time,
    resolve_data_file,
)
from fgai.eco import (
    BASE_PORTIONS,
    INGREDIENT_DB,
    INGREDIENT_MAP,
    _fallback_batch_estimate,
    calculate_impact,
    get_smart_portion,
    load_food_weight_database,
    load_ingredient_database,
    parse_dining_preferences,
)
from fgai.nutrition import (
    generate_daily_recommendation,
    generate_multi_group_nutrition_report,
    generate_nutrition_report,
    generate_nutrition_report_en,
    generate_nutrition_report_zh,
    generate_personalized_plan,
    get_nutrition_standard,
    load_nutrition_standards,
    nutrition_assessment,
    nutrition_reference_block,
    translate_suggestion_to_en,
)
from fgai.prompts import build_recipe_prompt, get_language_from_request, shopping_price_context
from fgai.security import (
    ALLOWED_LOCALES,
    apply_security_headers,
    expire_inactive_session,
    sanitize_locale,
)
from fgai.storage import (
    USERNAME_RE,
    VALID_MEAL_TYPES,
    annotate_fridge_expiry,
    auth_attempt_key,
    build_initial_user_data,
    build_supabase_headers,
    cleanup_inactive_accounts,
    clear_auth_failures,
    cloud_load_intake_records,
    cloud_replace_intake_records,
    compact_user_storage,
    db_request,
    default_user_data,
    ensure_user_data_row,
    generate_recovery_code,
    get_auth_lock_remaining,
    get_current_auth_backend,
    get_current_user,
    get_developer_accounts,
    infer_meal_type,
    intake_date_bounds,
    is_auth_enabled,
    is_db_configured,
    is_developer_user,
    is_local_auth_enabled,
    load_data,
    local_create_user,
    local_db_connect,
    local_ensure_user_data_row,
    local_get_user_by_username,
    local_load_intake_records,
    local_load_user_data,
    local_replace_intake_records,
    local_save_user_data,
    local_update_credentials,
    normalize_intake_record,
    record_auth_failure,
    sanitize_persisted_user_data,
    save_data,
    summarize_fridge_expiry,
    touch_user_last_login,
    update_user_credentials,
    validate_intake_values,
)

app = create_app()


if __name__ == '__main__':
    host = os.getenv('HOST', '127.0.0.1')
    port = int(os.getenv('PORT', '5000'))
    debug = os.getenv('FLASK_DEBUG', '0').lower() in ('1', 'true', 'yes')
    print('\n' + '=' * 70)
    print('  FoodGuardian AI v3.1 - 智能食谱与家庭环保助手 (Web版)')
    print('=' * 70)
    print(f'  访问地址: http://{host}:{port}')
    print('  按 Ctrl+C 停止服务器')
    print('=' * 70 + '\n')
    app.run(debug=debug, host=host, port=port)

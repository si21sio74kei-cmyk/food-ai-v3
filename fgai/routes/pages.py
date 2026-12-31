"""Page, localization, PWA manifest/service worker, and healthcheck routes."""

from __future__ import annotations

import os
import time

from flask import Blueprint, jsonify, render_template, request, send_from_directory

from ..config import BASE_DIR, now_china, rt
from ..security import sanitize_locale
from ..storage import (
    cleanup_inactive_accounts,
    db_request,
    is_auth_enabled,
    is_db_configured,
    is_local_auth_enabled,
)

bp = Blueprint('pages', __name__)
_CLEANUP_INTERVAL_SECONDS = 12 * 3600
_last_inactive_cleanup_ts = 0.0


@bp.route('/')
def index():
    """主页面。"""
    return render_template('index.html')


@bp.route('/locales/<lang>.json')
def get_locale_file(lang):
    """提供经白名单校验的语言包文件，防止路径穿越。"""
    safe_lang = sanitize_locale(lang)
    locales_dir = os.path.join(rt('BASE_DIR', BASE_DIR), 'locales')
    if not os.path.isdir(locales_dir):
        locales_dir = os.path.join(BASE_DIR, 'locales')
    return send_from_directory(locales_dir, f'{safe_lang}.json')


@bp.route('/manifest.json')
def pwa_manifest():
    """提供 PWA 应用清单。"""
    static_dir = os.path.join(BASE_DIR, 'static')
    response = send_from_directory(static_dir, 'manifest.json', mimetype='application/manifest+json')
    response.headers['Cache-Control'] = 'public, max-age=3600'
    return response


@bp.route('/sw.js')
def pwa_service_worker():
    """根作用域提供 Service Worker 脚本。"""
    static_dir = os.path.join(BASE_DIR, 'static')
    response = send_from_directory(static_dir, 'sw.js', mimetype='application/javascript')
    response.headers['Cache-Control'] = 'no-cache'
    response.headers['Service-Worker-Allowed'] = '/'
    return response


@bp.route('/api/health', methods=['GET'])
def health_check():
    """系统健康检查接口（便于监控与 Vercel / Supabase 保活探活）。"""
    payload = {
        'status': 'ok',
        'service': 'FoodGuardian AI',
        'version': '3.1',
        'timestamp': now_china().isoformat(),
        'auth_enabled': is_auth_enabled(),
        'storage_backend': 'supabase' if is_db_configured() else ('sqlite' if is_local_auth_enabled() else 'memory'),
    }
    if request.args.get('ping_db') == '1' and is_db_configured():
        global _last_inactive_cleanup_ts
        rows = rt('db_request', db_request)(
            'GET', 'users', params={'select': 'id', 'limit': '1'}
        )
        db_ok = rows is not None
        payload['db_ok'] = db_ok
        if not db_ok:
            payload['status'] = 'degraded'
            return jsonify(payload), 503
        now_ts = time.time()
        if (now_ts - _last_inactive_cleanup_ts) >= _CLEANUP_INTERVAL_SECONDS:
            _last_inactive_cleanup_ts = now_ts
            cleanup = cleanup_inactive_accounts(backend='supabase')
            payload['inactive_accounts_cleaned'] = cleanup.get('deleted_count', 0)
    return jsonify(payload)

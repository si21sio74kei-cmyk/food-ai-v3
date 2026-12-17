"""Page, localization, PWA manifest/service worker, and healthcheck routes."""

from __future__ import annotations

import os

from flask import Blueprint, jsonify, render_template, send_from_directory

from ..config import BASE_DIR, now_china, rt
from ..security import sanitize_locale
from ..storage import is_auth_enabled, is_db_configured, is_local_auth_enabled

bp = Blueprint('pages', __name__)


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
    """系统健康检查接口（便于监控与 Vercel 探活）。"""
    return jsonify({
        'status': 'ok',
        'service': 'FoodGuardian AI',
        'version': '3.1',
        'timestamp': now_china().isoformat(),
        'auth_enabled': is_auth_enabled(),
        'storage_backend': 'supabase' if is_db_configured() else ('sqlite' if is_local_auth_enabled() else 'memory'),
    })

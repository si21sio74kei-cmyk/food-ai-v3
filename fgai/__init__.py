"""FoodGuardian AI v3.1 modular Flask application package."""

from __future__ import annotations

import os
import secrets

from flask import Flask

from .config import (
    AUTH_INACTIVITY_TIMEOUT,
    BASE_DIR,
    TEXT_GENERATION_API_KEY,
    ZHIPU_API_KEY,
    log_warn,
)
from .routes import register_blueprints
from .security import apply_security_headers, check_same_origin_csrf, expire_inactive_session


def create_app() -> Flask:
    """Flask 应用工厂：装配安全中间件、会话配置与全部业务蓝图。"""
    app = Flask(
        __name__,
        static_folder=os.path.join(BASE_DIR, 'static'),
        template_folder=os.path.join(BASE_DIR, 'templates'),
    )

    secret = os.getenv('SESSION_SECRET')
    if not secret:
        if os.getenv('VERCEL'):
            log_warn('未检测到 SESSION_SECRET，生产环境将使用临时随机密钥；请在 Vercel 环境变量中配置持久密钥')
            secret = secrets.token_hex(32)
        else:
            secret = 'fgai-dev-secret-change-me'

    app.secret_key = secret
    app.config['SESSION_COOKIE_HTTPONLY'] = True
    app.config['SESSION_COOKIE_SAMESITE'] = 'Lax'
    app.config['SESSION_COOKIE_SECURE'] = bool(os.getenv('VERCEL'))
    app.config['PERMANENT_SESSION_LIFETIME'] = AUTH_INACTIVITY_TIMEOUT
    app.config['SESSION_REFRESH_EACH_REQUEST'] = True
    app.config['MAX_CONTENT_LENGTH'] = 26 * 1024 * 1024  # 26MB 封顶（防超大上传 DoS）

    if not ZHIPU_API_KEY or not TEXT_GENERATION_API_KEY:
        log_warn('未检测到智谱 API 密钥（ZHIPU_API_KEY / ZHIPU_API_KEY_TEXT），AI 功能将不可用')

    app.before_request(check_same_origin_csrf)
    app.before_request(expire_inactive_session)
    app.after_request(apply_security_headers)

    register_blueprints(app)
    return app


__all__ = ['create_app']

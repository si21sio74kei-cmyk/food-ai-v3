"""Security middleware: HTTP security headers, same-origin CSRF guard, locale whitelist."""

from __future__ import annotations

import threading
import time
from urllib.parse import urlparse

from flask import g, jsonify, request, session

from .config import AUTH_INACTIVITY_TIMEOUT, log_warn, now_china, rt
from .storage import is_developer_user, session_user_exists

ALLOWED_LOCALES = frozenset({'zh-CN', 'en-US'})
STATE_CHANGING_METHODS = frozenset({'POST', 'PUT', 'PATCH', 'DELETE'})

# 幽灵会话校验的进程级 TTL 缓存：同一账号最多每 60 秒查一次库，
# 兼顾"注销后残留会话自动降级"与云端请求成本。
_GHOST_CHECK_INTERVAL_SECONDS = 60
_ghost_check_lock = threading.Lock()
_ghost_check_cache = {}


def _prune_ghost_cache(now_ts: float) -> None:
    """缓存超过 1024 条时按时间淘汰最旧的一半，防止进程长期运行时无限膨胀。"""
    if len(_ghost_check_cache) <= 1024:
        return
    keep = sorted(_ghost_check_cache.items(), key=lambda kv: kv[1])[-512:]
    _ghost_check_cache.clear()
    _ghost_check_cache.update(dict(keep))

# 适配纯原生静态脚本/样式、摄像头/麦克风及 data:/blob: 导出卡片的 CSP
CONTENT_SECURITY_POLICY = (
    "default-src 'self'; "
    "script-src 'self' 'unsafe-inline'; "
    "style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: blob:; "
    "font-src 'self' data:; "
    "connect-src 'self'; "
    "media-src 'self' blob:; "
    "worker-src 'self'; "
    "manifest-src 'self'; "
    "frame-ancestors 'self'; "
    "base-uri 'self'; "
    "form-action 'self'"
)


def sanitize_locale(lang: str) -> str:
    """将语言参数限制在白名单内，杜绝路径穿越。"""
    if isinstance(lang, str) and lang in ALLOWED_LOCALES:
        return lang
    return 'zh-CN'


def check_same_origin_csrf():
    """对携带 Origin 头的跨站状态变更 API 请求进行拦截（防 CSRF）。"""
    if request.method not in STATE_CHANGING_METHODS:
        return None
    if not request.path.startswith('/api/'):
        return None

    origin = request.headers.get('Origin')
    if not origin:
        return None

    parsed_origin = urlparse(origin)
    if not parsed_origin.netloc:
        return None

    request_host = (request.host or '').lower()
    origin_host = parsed_origin.netloc.lower()
    if origin_host != request_host:
        log_warn('[Security] Blocked cross-origin state-changing request: origin=%s host=%s path=%s',
                 origin_host, request_host, request.path)
        return jsonify({'success': False, 'error': '禁止跨站请求 (CSRF protection)'}), 403
    return None


def expire_inactive_session():
    """账号连续 3 天无活动时自动退出，并在本次响应中标记过期原因。"""
    from .storage import compact_user_storage, is_db_configured

    if not session.get('user_id'):
        return

    now = now_china()
    last_activity = session.get('last_activity_at')
    try:
        from datetime import datetime

        from .config import CHINA_TZ
        last_activity_time = datetime.fromisoformat(last_activity) if last_activity else None
        if last_activity_time and last_activity_time.tzinfo is None:
            last_activity_time = last_activity_time.replace(tzinfo=CHINA_TZ)
    except (TypeError, ValueError):
        last_activity_time = None

    is_dev_session = bool(session.get('is_developer') or is_developer_user(session.get('username', '')))
    if not is_dev_session and (not last_activity_time or now - last_activity_time >= AUTH_INACTIVITY_TIMEOUT):
        try:
            compact_fn = rt('compact_user_storage', compact_user_storage)
            is_db_fn = rt('is_db_configured', is_db_configured)
            compact_fn(
                session.get('user_id'),
                session.get('auth_backend') or ('supabase' if is_db_fn() else 'local'),
            )
        except Exception as exc:
            log_warn('[Auth] 会话过期前数据整理失败: %s', exc)
        session.clear()
        g.auth_session_expired = True
        return

    # 🧟 幽灵会话防护：账号已在其他设备注销（或云端数据被清理）时，
    # 残留会话继续读写会触发外键 409 / 数据 503，这里自动降级为游客。
    user_id = session.get('user_id')
    now_ts = time.time()
    with _ghost_check_lock:
        last_checked = _ghost_check_cache.get(user_id)
        needs_check = last_checked is None or (now_ts - last_checked) >= _GHOST_CHECK_INTERVAL_SECONDS
        if needs_check:
            _ghost_check_cache[user_id] = now_ts
            _prune_ghost_cache(now_ts)
    if needs_check:
        try:
            exists_fn = rt('session_user_exists', session_user_exists)
            exists = exists_fn(user_id, session.get('auth_backend'))
        except Exception as exc:
            log_warn('[Auth] 会话账号存在性校验异常: %s', exc)
            exists = None
        if exists is False:
            session.clear()
            g.auth_session_expired = True
            return

    session['last_activity_at'] = now.isoformat()


def apply_security_headers(response):
    """为所有响应注入标准 HTTP 安全头。"""
    response.headers.setdefault('X-Content-Type-Options', 'nosniff')
    response.headers.setdefault('X-Frame-Options', 'SAMEORIGIN')
    response.headers.setdefault('Referrer-Policy', 'strict-origin-when-cross-origin')
    response.headers.setdefault('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()')
    response.headers.setdefault('Content-Security-Policy', CONTENT_SECURITY_POLICY)
    if request.is_secure:
        response.headers.setdefault('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
    return response


__all__ = [
    'ALLOWED_LOCALES',
    'CONTENT_SECURITY_POLICY',
    'apply_security_headers',
    'check_same_origin_csrf',
    'expire_inactive_session',
    'sanitize_locale',
]

"""Core configuration, structured logging, HTTP pooling, and runtime shim."""

from __future__ import annotations

import logging
import os
import sys
import threading
from datetime import datetime, timedelta, timezone

import requests
from dotenv import load_dotenv
from requests.adapters import HTTPAdapter

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(BASE_DIR, 'data')

# 加载本地环境变量文件（本地开发）
load_dotenv(os.path.join(BASE_DIR, '.env'))
load_dotenv(os.path.join(BASE_DIR, '数据库.env'))
load_dotenv(os.path.join(BASE_DIR, 'database.env'))

# Windows 控制台默认 GBK 编码会导致 UTF-8 日志失败，统一设置 UTF-8
try:
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')
except Exception:
    pass

# 结构化日志配置
logger = logging.getLogger('food_guardian')
if not logger.handlers:
    _handler = logging.StreamHandler(sys.stdout)
    _handler.setFormatter(logging.Formatter('[%(asctime)s] %(levelname)s %(name)s: %(message)s', '%H:%M:%S'))
    logger.addHandler(_handler)
logger.setLevel(logging.INFO)
logger.propagate = False

ENABLE_DETAILED_LOGS = True

# 中国时区 (UTC+8)
CHINA_TZ = timezone(timedelta(hours=8))

# 会话与鉴权安全参数
AUTH_INACTIVITY_TIMEOUT = timedelta(days=3)
AUTH_FAILURE_WINDOW = timedelta(minutes=15)
AUTH_LOCK_DURATION = timedelta(minutes=15)
AUTH_MAX_FAILURES = 5
# 开发者永久账号白名单（逗号分隔用户名；绝不在源码中存储任何密码）
DEVELOPER_ACCOUNTS = frozenset(
    name.strip()
    for name in os.getenv('DEVELOPER_ACCOUNTS', 'SHIZHAOQI').split(',')
    if name.strip()
)
# 普通账号超过该天数未登录则自动清理账号及全部关联数据
INACTIVE_ACCOUNT_CLEANUP_DAYS = max(
    1, int(os.getenv('INACTIVE_ACCOUNT_CLEANUP_DAYS', '90') or '90')
)
_auth_failures: dict = {}
_auth_failures_lock = threading.Lock()

# 数据库配置
SUPABASE_URL = (os.getenv('SUPABASE_URL') or '').rstrip('/')
SUPABASE_KEY = os.getenv('SUPABASE_KEY') or ''
LOCAL_ACCOUNT_DB = os.getenv('LOCAL_ACCOUNT_DB') or os.path.join(BASE_DIR, 'fgai_accounts.db')

# 智谱 AI 配置（严禁硬编码密钥）
ZHIPU_API_URL = 'https://open.bigmodel.cn/api/paas/v4/chat/completions'
ZHIPU_API_KEY = os.getenv('ZHIPU_API_KEY')
ZHIPU_API_KEY_TEXT = os.getenv('ZHIPU_API_KEY_TEXT')
TEXT_GENERATION_API_KEY = ZHIPU_API_KEY_TEXT or ZHIPU_API_KEY

API_TIMEOUT = 120
API_MAX_RETRIES = 3
AI_CONNECTION_ERROR_MESSAGE = (
    '无法连接 AI 服务，请检查网络、防火墙或代理是否允许访问 '
    'open.bigmodel.cn:443'
)

# 业务常量
COLORS = {
    'primary': '#2D3A2B',
    'secondary': '#A67C52',
    'tertiary': '#E8D5B7',
    'background': '#FAF9F7',
    'card_bg': '#FFFFFF',
    'text_primary': '#1A1A1A',
    'text_secondary': '#5A5A5A',
    'danger': '#E74C3C',
    'separator': '#E0E0E0',
}

MEAL_MULTIPLIERS = {'home': 1.0, 'healthy': 0.9, 'vegetarian': 0.85, 'banquet': 1.15}
ENV_FACTORS = {'water_per_g': 0.5, 'co2_per_g': 3.0}
WASTE_RATIO = 0.25
MIN_DINERS = 1
MAX_DINERS = 20
MIN_APPETITE_FACTOR = 0.7
MAX_APPETITE_FACTOR = 2.0

# HTTP 连接池（复用 TCP/TLS 连接，降低 AI/Supabase 调用延迟）
_ORIG_REQUESTS_POST = requests.post
_ORIG_REQUESTS_REQUEST = requests.request
HTTP_SESSION = requests.Session()
_adapter = HTTPAdapter(pool_connections=12, pool_maxsize=24)
HTTP_SESSION.mount('https://', _adapter)
HTTP_SESSION.mount('http://', _adapter)


def _facade():
    """返回顶层兼容入口模块（若已加载），保证测试对 food_guardian_ai_2.* 的 monkeypatch 全局生效。"""
    return sys.modules.get('food_guardian_ai_2')


def rt(name: str, default):
    """按兼容入口优先读取运行时可配置项或可被测试 patch 的函数。"""
    mod = _facade()
    if mod is not None and hasattr(mod, name):
        return getattr(mod, name)
    return default


def get_china_time() -> datetime:
    """获取中国标准时间 (UTC+8)。"""
    return datetime.now(CHINA_TZ)


def now_china() -> datetime:
    """运行时获取中国标准时间（支持测试 patch food_guardian_ai_2.get_china_time）。"""
    fn = rt('get_china_time', get_china_time)
    return fn()


def resolve_data_file(filename: str) -> str:
    """优先从 data/ 目录解析数据文件，兼容旧版根目录路径。"""
    base_dir = rt('BASE_DIR', BASE_DIR)
    candidates = [
        os.path.join(base_dir, 'data', filename),
        os.path.join(base_dir, filename),
        os.path.join(DATA_DIR, filename),
        os.path.join(BASE_DIR, filename),
    ]
    for path in candidates:
        if os.path.exists(path):
            return path
    return candidates[0]


def detailed_logs_enabled() -> bool:
    return bool(rt('ENABLE_DETAILED_LOGS', ENABLE_DETAILED_LOGS))


def log_info(msg: str, *args) -> None:
    if detailed_logs_enabled():
        logger.info(msg, *args)


def log_warn(msg: str, *args) -> None:
    logger.warning(msg, *args)


def http_post(url: str, **kwargs):
    """通过连接池发起 POST；如测试对 requests.post 打了桩，则尊重测试桩。"""
    req_mod = rt('requests', requests)
    if req_mod.post is not _ORIG_REQUESTS_POST:
        return req_mod.post(url, **kwargs)
    return HTTP_SESSION.post(url, **kwargs)


def http_request(method: str, url: str, **kwargs):
    """通过连接池发起通用 HTTP 请求；尊重测试对 requests.request 的 patch。"""
    req_mod = rt('requests', requests)
    if req_mod.request is not _ORIG_REQUESTS_REQUEST:
        return req_mod.request(method, url, **kwargs)
    return HTTP_SESSION.request(method, url, **kwargs)


__all__ = [
    'AI_CONNECTION_ERROR_MESSAGE',
    'API_MAX_RETRIES',
    'API_TIMEOUT',
    'AUTH_FAILURE_WINDOW',
    'AUTH_INACTIVITY_TIMEOUT',
    'AUTH_LOCK_DURATION',
    'AUTH_MAX_FAILURES',
    'BASE_DIR',
    'CHINA_TZ',
    'COLORS',
    'DATA_DIR',
    'DEVELOPER_ACCOUNTS',
    'ENABLE_DETAILED_LOGS',
    'ENV_FACTORS',
    'HTTP_SESSION',
    'INACTIVE_ACCOUNT_CLEANUP_DAYS',
    'LOCAL_ACCOUNT_DB',
    'MAX_APPETITE_FACTOR',
    'MAX_DINERS',
    'MEAL_MULTIPLIERS',
    'MIN_APPETITE_FACTOR',
    'MIN_DINERS',
    'SUPABASE_KEY',
    'SUPABASE_URL',
    'TEXT_GENERATION_API_KEY',
    'WASTE_RATIO',
    'ZHIPU_API_KEY',
    'ZHIPU_API_KEY_TEXT',
    'ZHIPU_API_URL',
    '_auth_failures',
    '_auth_failures_lock',
    'detailed_logs_enabled',
    'get_china_time',
    'http_post',
    'http_request',
    'log_info',
    'log_warn',
    'logger',
    'now_china',
    'resolve_data_file',
    'rt',
]

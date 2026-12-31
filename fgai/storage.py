"""Dual-track persistence layer: Supabase PostgREST, local SQLite (WAL), and local JSON."""

from __future__ import annotations

import json
import os
import re
import secrets
import sqlite3
import uuid
from datetime import date, datetime, timedelta

from flask import request, session

from .config import (
    AUTH_FAILURE_WINDOW,
    AUTH_LOCK_DURATION,
    AUTH_MAX_FAILURES,
    CHINA_TZ,
    DEVELOPER_ACCOUNTS,
    INACTIVE_ACCOUNT_CLEANUP_DAYS,
    LOCAL_ACCOUNT_DB,
    SUPABASE_KEY,
    SUPABASE_URL,
    _auth_failures,
    _auth_failures_lock,
    http_request,
    log_warn,
    now_china,
    rt,
)


def get_developer_accounts() -> frozenset[str]:
    """返回开发者永久账号用户名集合（支持运行期环境变量或测试覆盖）。"""
    configured = rt('DEVELOPER_ACCOUNTS', DEVELOPER_ACCOUNTS)
    if isinstance(configured, str):
        return frozenset(name.strip() for name in configured.split(',') if name.strip())
    return frozenset(str(name).strip() for name in (configured or ()) if str(name).strip())


def is_developer_user(user_or_username) -> bool:
    """判断给定用户字典或用户名是否属于永久有效的开发者账号。"""
    if isinstance(user_or_username, dict):
        if user_or_username.get('is_developer'):
            return True
        username = str(user_or_username.get('username') or '').strip()
    else:
        username = str(user_or_username or '').strip()
    return bool(username and username in get_developer_accounts())


def _parse_iso_dt(value):
    """宽容解析 ISO8601 / PostgreSQL 时间戳，统一转换为带时区的 datetime。"""
    if not value:
        return None
    raw = str(value).strip()
    if not raw:
        return None
    raw = raw.replace(' ', 'T')
    if raw.endswith('Z'):
        raw = raw[:-1] + '+00:00'
    elif raw.endswith('+00'):
        raw = raw + ':00'
    try:
        dt = datetime.fromisoformat(raw)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=CHINA_TZ)
        return dt
    except ValueError:
        return None


def is_db_configured() -> bool:
    """是否已配置 Supabase 数据库。"""
    return bool(rt('SUPABASE_URL', SUPABASE_URL) and rt('SUPABASE_KEY', SUPABASE_KEY))


def is_local_auth_enabled() -> bool:
    """本地桌面运行时的账号兜底库；Vercel 等只读环境禁用。"""
    return (not os.getenv('VERCEL')) and os.getenv('ENABLE_LOCAL_ACCOUNTS', '1') != '0'


def is_auth_enabled() -> bool:
    """前端是否应启用账号系统。"""
    return is_db_configured() or is_local_auth_enabled()


def _rt_db_request(*args, **kwargs):
    return rt('db_request', db_request)(*args, **kwargs)


def build_supabase_headers(extra_headers=None):
    supabase_key = rt('SUPABASE_KEY', SUPABASE_KEY)
    """按 Supabase Key 类型构造请求头，兼容新版 secret key 和旧 JWT。"""
    headers = {
        'apikey': supabase_key,
        'Content-Type': 'application/json'
    }
    # sb_secret_/sb_publishable_ 是 API Key，不是 JWT，不能作为 Bearer token。
    if not supabase_key.startswith(('sb_secret_', 'sb_publishable_')):
        headers['Authorization'] = f'Bearer {supabase_key}'
    if extra_headers:
        headers.update(extra_headers)
    return headers


def db_request(method, path, params=None, json_body=None, extra_headers=None):
    """调用 Supabase PostgREST API
    返回: 解析后的 JSON (list/dict)，请求失败时返回 None（调用方据此降级）
    """
    url = f"{rt('SUPABASE_URL', SUPABASE_URL)}/rest/v1/{path}"
    headers = build_supabase_headers(extra_headers)
    try:
        resp = http_request(method, url, headers=headers, params=params,
                                json=json_body, timeout=15)
        if resp.status_code == 204:
            return []
        if resp.status_code not in (200, 201):
            log_warn('%s', f"⚠️ [DB] {method} {path} → [{resp.status_code}] {resp.text[:200]}")
            return None
        return resp.json() if resp.text else []
    except Exception as e:
        log_warn('%s', f"⚠️ [DB] 请求异常: {e}")
        return None


def local_db_connect():
    """连接本地账号数据库，并确保表结构存在。"""
    conn = sqlite3.connect(rt('LOCAL_ACCOUNT_DB', LOCAL_ACCOUNT_DB), timeout=10.0)
    try:
        conn.execute('PRAGMA journal_mode=WAL')
        conn.execute('PRAGMA busy_timeout=5000')
    except sqlite3.Error:
        pass
    conn.row_factory = sqlite3.Row
    conn.execute('PRAGMA foreign_keys = ON')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            username TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
    ''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS user_data (
            user_id TEXT PRIMARY KEY,
            data TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
        )
    ''')
    user_columns = {
        row['name'] for row in conn.execute('PRAGMA table_info(users)').fetchall()
    }
    if 'recovery_hash' not in user_columns:
        conn.execute('ALTER TABLE users ADD COLUMN recovery_hash TEXT')
    if 'is_developer' not in user_columns:
        conn.execute('ALTER TABLE users ADD COLUMN is_developer INTEGER NOT NULL DEFAULT 0')
    if 'last_login_at' not in user_columns:
        conn.execute('ALTER TABLE users ADD COLUMN last_login_at TEXT')
        conn.execute('UPDATE users SET last_login_at = created_at WHERE last_login_at IS NULL')
    conn.execute('''
        CREATE INDEX IF NOT EXISTS idx_users_last_login_at
        ON users(last_login_at)
    ''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS intake_records (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            record_date TEXT NOT NULL,
            record_time TEXT NOT NULL,
            meal_type TEXT NOT NULL DEFAULT 'snack',
            vegetables REAL NOT NULL DEFAULT 0,
            fruits REAL NOT NULL DEFAULT 0,
            meat REAL NOT NULL DEFAULT 0,
            eggs REAL NOT NULL DEFAULT 0,
            source TEXT NOT NULL DEFAULT 'manual',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
        )
    ''')
    conn.execute('''
        CREATE INDEX IF NOT EXISTS idx_intake_records_user_date
        ON intake_records(user_id, record_date)
    ''')
    conn.commit()
    return conn


def local_get_user_by_username(username):
    """从本地 SQLite 账号库读取用户。"""
    if not is_local_auth_enabled():
        return None
    conn = None
    try:
        conn = local_db_connect()
        row = conn.execute(
            '''SELECT id, username, password_hash, recovery_hash, is_developer, last_login_at, created_at
               FROM users WHERE username = ?''',
            (username,)
        ).fetchone()
        if not row:
            return None
        user = dict(row)
        user['is_developer'] = bool(user.get('is_developer')) or is_developer_user(user.get('username', ''))
        return user
    except Exception as e:
        log_warn('%s', f"⚠️ [LocalDB] 查询用户失败: {e}")
        return None
    finally:
        if conn:
            conn.close()


def local_create_user(username, password_hash, recovery_hash=None, is_developer=False):
    """在本地 SQLite 账号库创建用户。"""
    if not is_local_auth_enabled():
        return None
    dev_flag = bool(is_developer) or is_developer_user(username)
    now_iso = now_china().isoformat()
    user = {
        'id': str(uuid.uuid4()),
        'username': username,
        'password_hash': password_hash,
        'recovery_hash': recovery_hash,
        'is_developer': dev_flag,
        'last_login_at': now_iso,
    }
    conn = None
    try:
        conn = local_db_connect()
        conn.execute(
            '''INSERT INTO users
               (id, username, password_hash, recovery_hash, is_developer, last_login_at, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)''',
            (user['id'], user['username'], user['password_hash'],
             user['recovery_hash'], 1 if dev_flag else 0, now_iso, now_iso)
        )
        conn.commit()
        return user
    except sqlite3.IntegrityError:
        return {'error': 'exists'}
    except Exception as e:
        log_warn('%s', f"⚠️ [LocalDB] 创建用户失败: {e}")
        return None
    finally:
        if conn:
            conn.close()


def touch_user_last_login(user_id, backend, username='', is_developer=None):
    """刷新账号最近登录时间，用于 90 天不活跃自动清理判断。"""
    if not user_id:
        return False
    now_iso = now_china().isoformat()
    dev_flag = bool(is_developer) if is_developer is not None else is_developer_user(username)
    if backend == 'local':
        if not is_local_auth_enabled():
            return False
        conn = None
        try:
            conn = local_db_connect()
            if dev_flag:
                conn.execute(
                    'UPDATE users SET last_login_at = ?, is_developer = 1 WHERE id = ?',
                    (now_iso, user_id),
                )
            else:
                conn.execute(
                    'UPDATE users SET last_login_at = ? WHERE id = ?',
                    (now_iso, user_id),
                )
            conn.commit()
            return True
        except Exception as exc:
            log_warn('%s', f'⚠️ [LocalDB] 更新最近登录时间失败: {exc}')
            return False
        finally:
            if conn:
                conn.close()
    if is_db_configured():
        payload = {'last_login_at': now_iso}
        if dev_flag:
            payload['is_developer'] = True
        return _rt_db_request(
            'PATCH', 'users', params={'id': f'eq.{user_id}'}, json_body=payload
        ) is not None
    return False


def cleanup_inactive_accounts(days=None, backend=None):
    """清理超过指定天数（默认 90 天）未登录的普通账号及其全部关联数据。

    开发者账号（is_developer=True 或用户名在 DEVELOPER_ACCOUNTS 白名单内）永久豁免。
    """
    cleanup_days = max(1, int(days if days is not None else rt('INACTIVE_ACCOUNT_CLEANUP_DAYS', INACTIVE_ACCOUNT_CLEANUP_DAYS)))
    cutoff = now_china() - timedelta(days=cleanup_days)
    cutoff_iso = cutoff.isoformat()
    dev_names = get_developer_accounts()
    target_backend = backend or ('supabase' if is_db_configured() else 'local')
    deleted_count = 0
    skipped_developers = 0

    if target_backend == 'local':
        if not is_local_auth_enabled():
            return {'deleted_count': 0, 'skipped_developers': 0, 'cutoff': cutoff_iso, 'backend': 'local'}
        conn = None
        try:
            conn = local_db_connect()
            rows = conn.execute(
                'SELECT id, username, is_developer, last_login_at, created_at FROM users'
            ).fetchall()
            to_delete = []
            for row in rows:
                uname = row['username'] or ''
                if bool(row['is_developer']) or uname in dev_names:
                    skipped_developers += 1
                    continue
                last_dt = _parse_iso_dt(row['last_login_at']) or _parse_iso_dt(row['created_at'])
                if last_dt and last_dt < cutoff:
                    to_delete.append(row['id'])
            for uid in to_delete:
                conn.execute('DELETE FROM intake_records WHERE user_id = ?', (uid,))
                conn.execute('DELETE FROM user_data WHERE user_id = ?', (uid,))
                conn.execute('DELETE FROM users WHERE id = ?', (uid,))
                deleted_count += 1
            conn.commit()
        except Exception as exc:
            if conn:
                conn.rollback()
            log_warn('%s', f'⚠️ [LocalDB] 清理不活跃账号失败: {exc}')
        finally:
            if conn:
                conn.close()
        return {
            'deleted_count': deleted_count,
            'skipped_developers': skipped_developers,
            'cutoff': cutoff_iso,
            'backend': 'local',
        }

    if is_db_configured():
        rows = _rt_db_request(
            'GET',
            'users',
            params={
                'select': 'id,username,is_developer,last_login_at,created_at',
                'is_developer': 'eq.false',
                'last_login_at': f'lt.{cutoff_iso}',
            },
        )
        if rows is None:
            return {'deleted_count': 0, 'skipped_developers': 0, 'cutoff': cutoff_iso, 'backend': 'supabase', 'error': True}
        for row in rows:
            uname = str(row.get('username') or '').strip()
            if row.get('is_developer') or uname in dev_names:
                skipped_developers += 1
                continue
            last_dt = _parse_iso_dt(row.get('last_login_at')) or _parse_iso_dt(row.get('created_at'))
            if last_dt and last_dt >= cutoff:
                continue
            if delete_user(row['id'], 'supabase'):
                deleted_count += 1
    return {
        'deleted_count': deleted_count,
        'skipped_developers': skipped_developers,
        'cutoff': cutoff_iso,
        'backend': 'supabase',
    }


def local_load_user_data(user_id):
    """读取本地账号专属数据。"""
    if not is_local_auth_enabled():
        return None
    conn = None
    try:
        conn = local_db_connect()
        row = conn.execute('SELECT data FROM user_data WHERE user_id = ?', (user_id,)).fetchone()
        if not row:
            return None
        stored = json.loads(row['data'])
        data = default_user_data()
        if isinstance(stored, dict):
            data.update(stored)
        return data
    except Exception as e:
        log_warn('%s', f"⚠️ [LocalDB] 读取用户数据失败: {e}")
        return None
    finally:
        if conn:
            conn.close()


def local_save_user_data(user_id, data):
    """写入本地账号专属数据。"""
    if not is_local_auth_enabled():
        return False
    conn = None
    try:
        profile = dict(data) if isinstance(data, dict) else {}
        # 每餐记录已拆分到 intake_records，用户概览 JSON 不再重复存放。
        profile.pop('daily_intake_records', None)
        conn = local_db_connect()
        conn.execute(
            '''
            INSERT INTO user_data (user_id, data, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(user_id) DO UPDATE SET
                data = excluded.data,
                updated_at = excluded.updated_at
            ''',
            (user_id, json.dumps(profile, ensure_ascii=False), now_china().isoformat())
        )
        conn.commit()
        return True
    except Exception as e:
        log_warn('%s', f"⚠️ [LocalDB] 保存用户数据失败: {e}")
        return False
    finally:
        if conn:
            conn.close()


VALID_MEAL_TYPES = {'breakfast', 'lunch', 'dinner', 'snack'}


def validate_intake_values(data, defaults=None):
    """Return finite, non-negative gram values for all tracked food groups."""
    defaults = defaults or {}
    validated = {}
    for field in ('vegetables', 'fruits', 'meat', 'eggs'):
        value = data.get(field, defaults.get(field, 0))
        if isinstance(value, bool):
            raise ValueError('摄入量必须是 0 到 100000 克之间的数字')
        number = float(value)
        if not 0 <= number <= 100000:
            raise ValueError('摄入量必须是 0 到 100000 克之间的数字')
        amount = round(number, 1)
        validated[field] = int(amount) if amount.is_integer() else amount
    return validated


def intake_date_bounds():
    """返回滚动 7 天的最早日期和今日。"""
    today = now_china().date()
    return today - timedelta(days=6), today


def infer_meal_type(record_time):
    """为升级前的旧记录按时间补全餐次标签。"""
    try:
        hour = int(str(record_time or '12:00').split(':', 1)[0])
    except (TypeError, ValueError):
        hour = 12
    if hour < 10:
        return 'breakfast'
    if hour < 15:
        return 'lunch'
    if hour < 21:
        return 'dinner'
    return 'snack'


def normalize_intake_record(record, user_id='', position=0):
    """清洗并补全单条摄入记录，保证旧数据可自动迁移。"""
    if not isinstance(record, dict):
        return None
    record_date = str(record.get('date') or record.get('record_date') or '')[:10]
    record_time = str(record.get('time') or record.get('record_time') or '00:00')[:5]
    meal_type = str(record.get('meal_type') or infer_meal_type(record_time))
    if meal_type not in VALID_MEAL_TYPES:
        meal_type = infer_meal_type(record_time)
    seed = '|'.join([
        user_id, record_date, record_time, str(position),
        str(record.get('vegetables', 0)), str(record.get('fruits', 0)),
        str(record.get('meat', 0)), str(record.get('eggs', 0))
    ])
    record_id = str(record.get('id') or uuid.uuid5(uuid.NAMESPACE_URL, seed))

    clean = {
        'id': record_id,
        'date': record_date,
        'time': record_time,
        'meal_type': meal_type,
        'source': str(record.get('source') or 'manual')[:24]
    }
    for field in ('vegetables', 'fruits', 'meat', 'eggs'):
        try:
            amount = round(max(0, min(float(record.get(field, 0)), 100000)), 1)
            clean[field] = int(amount) if amount.is_integer() else amount
        except (TypeError, ValueError):
            clean[field] = 0
    return clean


def local_load_intake_records(user_id):
    """从独立摄入表读取当前账号近 7 天记录。"""
    conn = None
    try:
        start, today = intake_date_bounds()
        conn = local_db_connect()
        conn.execute(
            'DELETE FROM intake_records WHERE user_id = ? AND (record_date < ? OR record_date > ?)',
            (user_id, start.isoformat(), today.isoformat())
        )
        rows = conn.execute(
            '''SELECT id, record_date, record_time, meal_type, vegetables,
                      fruits, meat, eggs, source
               FROM intake_records
               WHERE user_id = ?
               ORDER BY record_date, record_time, created_at''',
            (user_id,)
        ).fetchall()
        conn.commit()
        return [{
            'id': row['id'], 'date': row['record_date'], 'time': row['record_time'],
            'meal_type': row['meal_type'], 'vegetables': row['vegetables'],
            'fruits': row['fruits'], 'meat': row['meat'], 'eggs': row['eggs'],
            'source': row['source']
        } for row in rows]
    except Exception as exc:
        log_warn('%s', f'⚠️ [LocalDB] 读取摄入记录失败: {exc}')
        return None
    finally:
        if conn:
            conn.close()


def local_replace_intake_records(user_id, records):
    """将近 7 天记录同步到独立数据表。"""
    conn = None
    try:
        now = now_china().isoformat()
        conn = local_db_connect()
        conn.execute('DELETE FROM intake_records WHERE user_id = ?', (user_id,))
        seen_ids = set()
        for position, raw in enumerate(records or []):
            record = normalize_intake_record(raw, user_id, position)
            if not record:
                continue
            # 防御：同一账号内若出现重复 id（旧数据或外部注入），重新生成，
            # 避免 UNIQUE 冲突让整批记录写入失败。
            if record['id'] in seen_ids:
                record['id'] = str(uuid.uuid4())
            seen_ids.add(record['id'])
            conn.execute(
                '''INSERT INTO intake_records
                   (id, user_id, record_date, record_time, meal_type, vegetables,
                    fruits, meat, eggs, source, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)''',
                (record['id'], user_id, record['date'], record['time'],
                 record['meal_type'], record['vegetables'], record['fruits'],
                 record['meat'], record['eggs'], record['source'], now, now)
            )
        conn.commit()
        return True
    except Exception as exc:
        if conn:
            conn.rollback()
        log_warn('%s', f'⚠️ [LocalDB] 同步摄入记录失败: {exc}')
        return False
    finally:
        if conn:
            conn.close()


def local_update_credentials(user_id, password_hash=None, recovery_hash=None):
    """更新本地账号密码或恢复码哈希。"""
    updates, values = [], []
    if password_hash is not None:
        updates.append('password_hash = ?')
        values.append(password_hash)
    if recovery_hash is not None:
        updates.append('recovery_hash = ?')
        values.append(recovery_hash)
    if not updates:
        return True
    conn = None
    try:
        conn = local_db_connect()
        values.append(user_id)
        conn.execute(f"UPDATE users SET {', '.join(updates)} WHERE id = ?", values)
        conn.commit()
        return True
    except Exception as exc:
        log_warn('%s', f'⚠️ [LocalDB] 更新账号凭证失败: {exc}')
        return False
    finally:
        if conn:
            conn.close()


def local_delete_user(user_id):
    """删除本地账号及其全部数据（users + user_data + intake_records）。

    三张表均带 ON DELETE CASCADE 外键，但这里显式逐表删除以双保险，
    避免旧库外键未生效时留下孤儿数据。
    """
    if not is_local_auth_enabled():
        return False
    conn = None
    try:
        conn = local_db_connect()
        conn.execute('DELETE FROM intake_records WHERE user_id = ?', (user_id,))
        conn.execute('DELETE FROM user_data WHERE user_id = ?', (user_id,))
        conn.execute('DELETE FROM users WHERE id = ?', (user_id,))
        conn.commit()
        return True
    except Exception as exc:
        if conn:
            conn.rollback()
        log_warn('%s', f'⚠️ [LocalDB] 删除账号失败: {exc}')
        return False
    finally:
        if conn:
            conn.close()


def delete_user(user_id, backend):
    """删除账号及其全部数据（本地 SQLite 或云端 Supabase）。

    返回 True 表示删除成功；False 表示失败。开发者管理账号与用户自注销共用此入口。
    """
    if backend == 'local':
        return local_delete_user(user_id)

    # 云端 Supabase：先删关联数据表，再删 users（顺序与注册/写入一致）
    ok = True
    if _rt_db_request('DELETE', 'intake_records',
                      params={'user_id': f'eq.{user_id}'}) is None:
        ok = False
    if _rt_db_request('DELETE', 'user_data',
                      params={'user_id': f'eq.{user_id}'}) is None:
        ok = False
    if _rt_db_request('DELETE', 'users',
                      params={'id': f'eq.{user_id}'}) is None:
        ok = False
    return ok


def local_ensure_user_data_row(user_id, username):
    """确保本地账号有一行数据。"""
    if local_load_user_data(user_id) is not None:
        return True
    return local_save_user_data(user_id, build_initial_user_data(username))


def session_user_exists(user_id, backend=None):
    """校验会话对应的账号行是否仍存在（防"幽灵会话"）。

    返回 True/False；None 表示无法判定（数据库不可达或未启用账号库），
    调用方对 None 应保持会话（fail-open），避免误伤正常登录。
    """
    backend = backend or get_current_auth_backend()
    if backend == 'local':
        if not is_local_auth_enabled():
            return None
        conn = None
        try:
            conn = local_db_connect()
            row = conn.execute('SELECT 1 FROM users WHERE id = ?', (user_id,)).fetchone()
            return bool(row)
        except Exception:
            return None
        finally:
            if conn:
                conn.close()
    if is_db_configured():
        rows = _rt_db_request('GET', 'users', params={'id': f'eq.{user_id}', 'select': 'id'})
        if rows is None:
            return None
        return len(rows) > 0
    return None


def get_current_user():
    """获取当前登录用户（来自签名会话 Cookie）"""
    user_id = session.get('user_id')
    if not user_id:
        return None
    username = session.get('username', '')
    return {
        'id': user_id,
        'username': username,
        'is_developer': bool(session.get('is_developer') or is_developer_user(username)),
    }


def get_current_auth_backend():
    """当前会话使用的账号后端：supabase 或 local。"""
    return session.get('auth_backend') or ('supabase' if is_db_configured() else 'local')


def default_user_data():
    """新账号的默认数据结构"""
    return {
        'nickname': '',
        'waste_reduced': 0,
        'water_saved': 0,
        'co2_reduced': 0,
        'population_group': 'adults',
        'daily_intake_records': [],
        'fridge_inventory': [],
        'generation_count': 0,
        'generation_date': '',
        'shopping_preferences': {
            'province': '',
            'city': '',
            'price_samples': []
        }
    }


def sanitize_persisted_user_data(data, allow_chat_history=False, user_id=None):
    """只持久化应用需要跨设备保留的数据。

    chat_history（AI 对话 3 天记忆）默认剥离：前端无法通过 /api/data 伪造注入；
    仅聊天后端通过 save_data(..., allow_chat_history=True) 写入时保留，
    并在此处统一做 3 天窗口清理与结构规范化。

    user_id：写入摄入记录 id 时纳入 seed，避免不同账号在相同日期/时间/克数下
    生成相同主键（intake_records.id 为全局主键，跨账号碰撞会导致第二个账号整批
    写入失败、数据静默丢失）。未显式传入时尝试从会话上下文获取当前账号。
    """
    if user_id is None:
        try:
            current = get_current_user()
            user_id = current['id'] if current else ''
        except RuntimeError:
            # 无 Flask 请求上下文（如单元测试直接调用），退化为不带账号 seed
            user_id = ''
    clean = default_user_data()
    if isinstance(data, dict):
        for key in clean:
            if key in data:
                clean[key] = data[key]

    # —— AI 对话 3 天记忆（仅内部写入通道放行）——
    # 规则：保留最近 3 天（72 小时）内的 user/assistant 消息，超期自动清空。
    if allow_chat_history:
        clean['chat_history'] = sanitize_chat_history(
            data.get('chat_history') if isinstance(data, dict) else None
        )

    # 摄入记录使用滚动 7 天窗口：今天及之前 6 天保留，第 8 天起自动删除。
    today = now_china().date()
    allowed_dates = {
        (today - timedelta(days=i)).isoformat()
        for i in range(7)
    }
    records = clean.get('daily_intake_records') or []
    if isinstance(records, list):
        normalized_records = []
        for position, record in enumerate(records):
            normalized = normalize_intake_record(record, user_id or '', position=position)
            if normalized and normalized.get('date') in allowed_dates:
                normalized_records.append(normalized)
        clean['daily_intake_records'] = normalized_records
    else:
        clean['daily_intake_records'] = []

    # 三餐进度只属于当天，避免昨天的餐次让今天第一餐误触发评估。
    today_iso = today.isoformat()
    try:
        generation_count = int(clean.get('generation_count', 0))
    except (TypeError, ValueError):
        generation_count = 0
    if clean.get('generation_date') != today_iso:
        generation_count = 0
    clean['generation_count'] = min(3, max(0, generation_count))
    clean['generation_date'] = today_iso

    preferences = clean.get('shopping_preferences')
    if not isinstance(preferences, dict):
        preferences = {}
    samples = preferences.get('price_samples')
    if not isinstance(samples, list):
        samples = []
    clean['shopping_preferences'] = {
        'province': str(preferences.get('province') or '')[:30],
        'city': str(preferences.get('city') or '')[:30],
        'price_samples': [s for s in samples[-20:] if isinstance(s, dict)]
    }

    return clean


# AI 对话记忆窗口：3 天（72 小时），超期自动清空；单账号最多保留 60 条。
CHAT_MEMORY_MAX_AGE = timedelta(days=3)
CHAT_MEMORY_STORE_LIMIT = 60


def sanitize_chat_history(history):
    """规范化并裁剪 AI 对话记忆：只留近 3 天、结构合法的 user/assistant 消息。"""
    if not isinstance(history, list):
        return []
    cutoff = now_china() - CHAT_MEMORY_MAX_AGE
    kept = []
    for entry in history:
        if not isinstance(entry, dict):
            continue
        role = entry.get('role')
        content = entry.get('content')
        if role not in ('user', 'assistant') or not isinstance(content, str):
            continue
        content = content.strip()
        if not content:
            continue
        try:
            ts = datetime.fromisoformat(str(entry.get('ts', '')))
        except (TypeError, ValueError):
            continue  # 缺失/非法时间戳的旧记录视为过期，直接清除
        if ts < cutoff:
            continue
        kept.append({
            'role': role,
            'content': content[:2000],
            'ts': ts.isoformat()
        })
    return kept[-CHAT_MEMORY_STORE_LIMIT:]


def build_initial_user_data(username):
    """为新账号生成干净的初始数据，避免继承游客或其他账号的记录。"""
    initial_data = default_user_data()
    initial_data['nickname'] = username
    return sanitize_persisted_user_data(initial_data)


def ensure_user_data_row(user_id, username):
    """确保登录用户有一行云端数据，避免旧账号登录后没有可加载的数据。"""
    if get_current_auth_backend() == 'local':
        return local_ensure_user_data_row(user_id, username)

    rows = _rt_db_request('GET', 'user_data',
                      params={'user_id': f'eq.{user_id}', 'select': 'user_id'})
    if rows is None:
        return False
    if rows:
        return True

    created = _rt_db_request('POST', 'user_data',
                         json_body=[{'user_id': user_id,
                                     'data': build_initial_user_data(username),
                                     'updated_at': now_china().isoformat()}],
                         extra_headers={'Prefer': 'resolution=merge-duplicates'})
    return created is not None


def cloud_load_intake_records(user_id):
    """读取 Supabase 独立摄入表；表未部署时返回 None 以便兼容旧 JSON。"""
    start, today = intake_date_bounds()
    rows = _rt_db_request('GET', 'intake_records', params={
        'user_id': f'eq.{user_id}',
        'record_date': f'gte.{start.isoformat()}',
        'select': ('id,record_date,record_time,meal_type,vegetables,fruits,'
                   'meat,eggs,source'),
        'order': 'record_date.asc,record_time.asc,created_at.asc'
    })
    if rows is None:
        return None
    records = []
    for position, row in enumerate(rows):
        record = normalize_intake_record(row, user_id, position)
        if record and start.isoformat() <= record['date'] <= today.isoformat():
            records.append(record)
    return records


def cloud_replace_intake_records(user_id, records):
    """把当前用户的滚动 7 天记录写入 Supabase 独立表。"""
    now = now_china().isoformat()
    payload = []
    seen_ids = set()
    for position, raw in enumerate(records or []):
        record = normalize_intake_record(raw, user_id, position)
        if not record:
            continue
        # 防御：同批重复 id 重新生成，避免云端 merge-duplicates 相互覆盖。
        if record['id'] in seen_ids:
            record['id'] = str(uuid.uuid4())
        seen_ids.add(record['id'])
        payload.append({
            'id': record['id'], 'user_id': user_id,
            'record_date': record['date'], 'record_time': record['time'],
            'meal_type': record['meal_type'], 'vegetables': record['vegetables'],
            'fruits': record['fruits'], 'meat': record['meat'],
            'eggs': record['eggs'], 'source': record['source'],
            'created_at': now, 'updated_at': now
        })
    if payload:
        written = _rt_db_request(
            'POST', 'intake_records', json_body=payload,
            extra_headers={'Prefer': 'resolution=merge-duplicates'}
        )
        if written is None:
            return False
        ids = ','.join(row['id'] for row in payload)
        deleted = _rt_db_request('DELETE', 'intake_records', params={
            'user_id': f'eq.{user_id}', 'id': f'not.in.({ids})'
        })
    else:
        deleted = _rt_db_request('DELETE', 'intake_records', params={
            'user_id': f'eq.{user_id}'
        })
    return deleted is not None


def compact_user_storage(user_id, backend):
    """在退出前清理第 8 天及更早的记录，已保存数据不会随会话丢失。"""
    if not user_id:
        return
    start, today = intake_date_bounds()
    if backend == 'local':
        conn = local_db_connect()
        try:
            conn.execute(
                'DELETE FROM intake_records WHERE user_id = ? AND (record_date < ? OR record_date > ?)',
                (user_id, start.isoformat(), today.isoformat())
            )
            conn.commit()
        finally:
            conn.close()
        return
    if backend == 'supabase' and is_db_configured():
        _rt_db_request('DELETE', 'intake_records', params={
            'user_id': f'eq.{user_id}', 'record_date': f'lt.{start.isoformat()}'
        })
        _rt_db_request('DELETE', 'intake_records', params={
            'user_id': f'eq.{user_id}', 'record_date': f'gt.{today.isoformat()}'
        })

# ====================== 数据持久化（已登录 → 云端按账号隔离；游客 → 内存） ======================

# 游客数据按会话隔离的内存存储：guest_id -> {'data': ..., 'last_access': 时间戳}。
# 游客未登录，数据仅存于进程内存（不落盘、不写数据库），会话结束即失效。
# 为避免无界累积（游客 cookie 失效/换设备后旧 guest_id 仍残留），
# 采用惰性过期清理：超过 _GUEST_TTL_SECONDS 未访问的条目在下次读写时回收。
_guest_memory_store: dict = {}
_GUEST_TTL_SECONDS = 12 * 3600  # 12 小时未访问即视为失效


def _guest_session_id() -> str:
    """获取当前游客会话的隔离标识（存于签名 session，跨请求稳定）。"""
    guest_id = session.get('_guest_id')
    if not guest_id:
        guest_id = uuid.uuid4().hex
        session['_guest_id'] = guest_id
    return guest_id


def _prune_guest_memory(now_ts: float) -> None:
    """惰性回收超过 TTL 未访问的游客内存条目，防止长期运行内存无限增长。"""
    expired = [
        gid for gid, entry in _guest_memory_store.items()
        if not isinstance(entry, dict) or (now_ts - entry.get('last_access', now_ts)) > _GUEST_TTL_SECONDS
    ]
    for gid in expired:
        _guest_memory_store.pop(gid, None)


def _guest_load(guest_id: str):
    """读取游客内存数据；返回 None 表示无数据（首次）。"""
    entry = _guest_memory_store.get(guest_id)
    if not isinstance(entry, dict):
        return None
    return entry.get('data')


def _guest_save(guest_id: str, data) -> None:
    """写入游客内存数据并刷新访问时间戳；顺带惰性清理过期条目。"""
    now_ts = now_china().timestamp()
    _prune_guest_memory(now_ts)
    _guest_memory_store[guest_id] = {'data': data, 'last_access': now_ts}


def load_data():
    """加载数据"""
    # ① 已登录 → 从该账号对应后端加载专属数据
    user = get_current_user()
    if user and get_current_auth_backend() == 'local':
        data = local_load_user_data(user['id'])
        if data is not None:
            legacy_records = data.get('daily_intake_records') or []
            table_records = local_load_intake_records(user['id'])
            if table_records is not None:
                if not table_records and legacy_records:
                    local_replace_intake_records(user['id'], legacy_records)
                    table_records = local_load_intake_records(user['id']) or []
                data['daily_intake_records'] = table_records
            clean = sanitize_persisted_user_data(data, allow_chat_history=True)
            if clean != data or legacy_records:
                local_save_user_data(user['id'], clean)
            return clean
        log_warn('%s', '⚠️ [LocalDB] 读取账号数据失败，降级为本地游客数据')
    if user and is_db_configured():
        rows = _rt_db_request('GET', 'user_data',
                          params={'user_id': f"eq.{user['id']}", 'select': 'data'})
        if rows is not None:
            stored = rows[0].get('data') if rows and isinstance(rows[0], dict) else {}
            data = default_user_data()
            if isinstance(stored, dict):
                data.update(stored)
            legacy_records = data.get('daily_intake_records') or []
            table_records = cloud_load_intake_records(user['id'])
            if table_records is not None:
                if not table_records and legacy_records:
                    if cloud_replace_intake_records(user['id'], legacy_records):
                        table_records = cloud_load_intake_records(user['id']) or []
                data['daily_intake_records'] = table_records
            clean = sanitize_persisted_user_data(data, allow_chat_history=True)
            if clean != data or (table_records is not None and legacy_records):
                profile = dict(clean)
                if table_records is not None:
                    profile.pop('daily_intake_records', None)
                _rt_db_request('POST', 'user_data', json_body=[{
                    'user_id': user['id'],
                    'data': profile,
                    'updated_at': now_china().isoformat()
                }], extra_headers={'Prefer': 'resolution=merge-duplicates'})
            return clean
        # 数据库请求失败 → 降级为游客模式，保证应用可用
        log_warn('%s', '⚠️ [DB] 读取账号数据失败，降级为本地数据')
    # ② 游客模式：数据按会话隔离存于进程内存（不落盘、不写数据库）。
    # 同一会话内操作连贯；不持久化 —— 会话 cookie 失效/换设备即清零。
    # 仅登录后（①分支）才写入账号数据库/云端持久化。
    guest_id = _guest_session_id()
    clean = sanitize_persisted_user_data(
        _guest_load(guest_id) or default_user_data()
    )
    _guest_save(guest_id, clean)
    return clean

def save_data(data, allow_chat_history=False):
    """保存数据；返回是否已写入当前账号的持久化存储。

    allow_chat_history：仅聊天后端写 AI 对话 3 天记忆时置 True；
    默认 False 保证前端永远无法通过 /api/data 注入聊天记录。
    """
    # ① 已登录 → 写入该账号对应后端
    user = get_current_user()
    data = sanitize_persisted_user_data(
        data, allow_chat_history=allow_chat_history,
        user_id=user['id'] if user else ''
    )
    if user and get_current_auth_backend() == 'local':
        records_ok = local_replace_intake_records(
            user['id'], data.get('daily_intake_records', [])
        )
        if records_ok and local_save_user_data(user['id'], data):
            return True
        log_warn('%s', '⚠️ [LocalDB] 保存账号数据失败，降级为本地游客保存')
        account_save_failed = True
    elif user and is_db_configured():
        profile = dict(data)
        if cloud_replace_intake_records(user['id'], data.get('daily_intake_records', [])):
            profile.pop('daily_intake_records', None)
        payload = {
            'user_id': user['id'],
            'data': profile,
            'updated_at': now_china().isoformat()
        }
        result = _rt_db_request('POST', 'user_data', json_body=[payload],
                            extra_headers={'Prefer': 'resolution=merge-duplicates'})
        if result is not None:
            return True
        log_warn('%s', '⚠️ [DB] 保存账号数据失败，降级为本地保存')
        account_save_failed = True
    else:
        account_save_failed = False

    # ② 游客模式：数据按会话隔离存于进程内存（不落盘、不写数据库）。
    # 仅登录后（①分支）才写入账号数据库/云端持久化。
    _guest_save(_guest_session_id(), data)
    return not account_save_failed



USERNAME_RE = re.compile(r'^[\w\u4e00-\u9fff]{2,24}$')


def auth_attempt_key(username):
    return f"{request.remote_addr or 'local'}:{username.strip().lower()}"


def get_auth_lock_remaining(username):
    """返回账号当前剩余锁定秒数。"""
    key = auth_attempt_key(username)
    now = now_china()
    with _auth_failures_lock:
        state = _auth_failures.get(key)
        if not state:
            return 0
        locked_until = state.get('locked_until')
        if locked_until and locked_until > now:
            return max(1, int((locked_until - now).total_seconds()))
        if locked_until or now - state.get('first_at', now) > AUTH_FAILURE_WINDOW:
            _auth_failures.pop(key, None)
        return 0


def record_auth_failure(username):
    """记录失败尝试，15 分钟内 5 次失败后锁定 15 分钟。"""
    key = auth_attempt_key(username)
    now = now_china()
    with _auth_failures_lock:
        state = _auth_failures.get(key)
        if not state or now - state.get('first_at', now) > AUTH_FAILURE_WINDOW:
            state = {'count': 0, 'first_at': now, 'locked_until': None}
        state['count'] += 1
        if state['count'] >= AUTH_MAX_FAILURES:
            state['locked_until'] = now + AUTH_LOCK_DURATION
        _auth_failures[key] = state
        return state['count'], state.get('locked_until')


def clear_auth_failures(username):
    with _auth_failures_lock:
        _auth_failures.pop(auth_attempt_key(username), None)


def generate_recovery_code():
    """生成仅向用户展示一次的账号恢复码。"""
    return secrets.token_hex(6).upper()


def update_user_credentials(user, backend, password_hash=None, recovery_hash=None):
    if backend == 'local':
        return local_update_credentials(user['id'], password_hash, recovery_hash)
    update = {}
    if password_hash is not None:
        update['password_hash'] = password_hash
    if recovery_hash is not None:
        update['recovery_hash'] = recovery_hash
    if not update:
        return True
    return _rt_db_request('PATCH', 'users', params={'id': f"eq.{user['id']}"},
                      json_body=update) is not None



def annotate_fridge_expiry(inventory: list, today: date | None = None) -> list:
    """为冰箱食材附加保质期倒计时天数与预警等级（不破坏原字段结构）。"""
    ref_today = today or now_china().date()
    annotated = []
    for raw in inventory or []:
        if not isinstance(raw, dict):
            continue
        item = dict(raw)
        expiry_str = str(item.get('expiry_date') or '').strip()
        days_left = None
        status = 'unknown'
        if expiry_str:
            try:
                exp_date = date.fromisoformat(expiry_str[:10])
                days_left = (exp_date - ref_today).days
                if days_left < 0:
                    status = 'expired'
                elif days_left <= 2:
                    status = 'urgent'
                elif days_left <= 5:
                    status = 'soon'
                else:
                    status = 'fresh'
            except ValueError:
                days_left = None
                status = 'unknown'
        item['days_left'] = days_left
        item['expiry_status'] = status
        annotated.append(item)
    return annotated


def summarize_fridge_expiry(inventory: list) -> dict:
    """汇总冰箱临期提醒统计。"""
    items = annotate_fridge_expiry(inventory)
    expired = [it for it in items if it.get('expiry_status') == 'expired']
    urgent = [it for it in items if it.get('expiry_status') == 'urgent']
    soon = [it for it in items if it.get('expiry_status') == 'soon']
    return {
        'total': len(items),
        'expired_count': len(expired),
        'urgent_count': len(urgent),
        'soon_count': len(soon),
        'expiring_names': [it.get('name', '') for it in (expired + urgent + soon) if it.get('name')],
    }


__all__ = [
    'USERNAME_RE',
    'VALID_MEAL_TYPES',
    'annotate_fridge_expiry',
    'auth_attempt_key',
    'build_initial_user_data',
    'build_supabase_headers',
    'cleanup_inactive_accounts',
    'session_user_exists',
    'clear_auth_failures',
    'cloud_load_intake_records',
    'cloud_replace_intake_records',
    'compact_user_storage',
    'db_request',
    'default_user_data',
    'delete_user',
    'ensure_user_data_row',
    'generate_recovery_code',
    'get_auth_lock_remaining',
    'get_current_auth_backend',
    'get_current_user',
    'get_developer_accounts',
    'infer_meal_type',
    'intake_date_bounds',
    'is_auth_enabled',
    'is_db_configured',
    'is_developer_user',
    'is_local_auth_enabled',
    'load_data',
    'local_create_user',
    'local_db_connect',
    'local_delete_user',
    'local_ensure_user_data_row',
    'local_get_user_by_username',
    'local_load_intake_records',
    'local_load_user_data',
    'local_replace_intake_records',
    'local_save_user_data',
    'local_update_credentials',
    'normalize_intake_record',
    'record_auth_failure',
    'sanitize_persisted_user_data',
    'sanitize_chat_history',
    'save_data',
    'summarize_fridge_expiry',
    'touch_user_last_login',
    'update_user_credentials',
    'validate_intake_values',
]

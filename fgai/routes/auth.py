"""Authentication routes: register, login, recovery code reset, logout, session state."""

from __future__ import annotations

from flask import Blueprint, g, jsonify, request, session
from werkzeug.security import check_password_hash, generate_password_hash

from ..config import AUTH_LOCK_DURATION, log_warn, now_china, rt
from ..storage import (
    USERNAME_RE,
    build_initial_user_data,
    clear_auth_failures,
    compact_user_storage,
    db_request,
    delete_user,
    ensure_user_data_row,
    generate_recovery_code,
    get_auth_lock_remaining,
    get_current_auth_backend,
    get_current_user,
    is_auth_enabled,
    is_db_configured,
    is_developer_user,
    local_create_user,
    local_ensure_user_data_row,
    local_get_user_by_username,
    record_auth_failure,
    touch_user_last_login,
    update_user_credentials,
)

bp = Blueprint('auth', __name__)

@bp.route('/api/auth/register', methods=['POST'])
def auth_register():
    """注册新账号（成功后自动登录）"""
    body = request.get_json(silent=True) or {}
    username = (body.get('username') or '').strip()
    password = body.get('password') or ''

    if not is_auth_enabled():
        return jsonify({'success': False, 'error': '服务器未配置数据库，暂不支持账号功能'})
    if not USERNAME_RE.match(username):
        return jsonify({'success': False, 'error': '用户名需为 2-24 位字母、数字、下划线或中文'})
    if len(password) < 6:
        return jsonify({'success': False, 'error': '密码长度至少 6 位'})

    recovery_code = generate_recovery_code()
    recovery_hash = generate_password_hash(recovery_code)
    dev_flag = is_developer_user(username)
    now_iso = now_china().isoformat()
    user = None
    backend = None

    if is_db_configured():
        # 优先使用 Supabase；本地网络/权限导致失败时自动兜底到 SQLite。
        exists = rt('db_request', db_request)('GET', 'users', params={'username': f'eq.{username}', 'select': 'id'})
        if exists is not None:
            if len(exists) > 0:
                return jsonify({'success': False, 'error': '该用户名已被注册'})
            created = rt('db_request', db_request)('POST', 'users',
                                 json_body=[{'username': username,
                                             'password_hash': generate_password_hash(password),
                                             'recovery_hash': recovery_hash,
                                             'is_developer': dev_flag,
                                             'last_login_at': now_iso}],
                                 extra_headers={'Prefer': 'return=representation'})
            if not created:
                return jsonify({'success': False, 'error': '注册失败，请稍后重试'})
            user = created[0]
            backend = 'supabase'
        else:
            log_warn('%s', '⚠️ [Auth] Supabase 不可用，注册自动切换到本地账号数据库')
    if user is None:
        existing_local = local_get_user_by_username(username)
        if existing_local:
            return jsonify({'success': False, 'error': '该用户名已被注册'})
        created_local = local_create_user(
            username, generate_password_hash(password), recovery_hash, is_developer=dev_flag
        )
        if created_local and created_local.get('error') == 'exists':
            return jsonify({'success': False, 'error': '该用户名已被注册'})
        if not created_local:
            return jsonify({'success': False, 'error': '数据库连接失败，请稍后重试'})
        user = created_local
        backend = 'local'

    session.permanent = True
    session['user_id'] = user['id']
    session['username'] = username
    session['auth_backend'] = backend
    session['is_developer'] = dev_flag
    session['last_activity_at'] = now_iso

    if backend == 'local':
        saved_ok = local_ensure_user_data_row(user['id'], username)
    else:
        # 初始化该账号的独立数据，不继承游客或其他账号记录。
        initial_data = build_initial_user_data(username)
        saved_ok = rt('db_request', db_request)('POST', 'user_data',
                              json_body=[{'user_id': user['id'], 'data': initial_data,
                                          'updated_at': now_china().isoformat()}],
                              extra_headers={'Prefer': 'resolution=merge-duplicates'}) is not None
    if not saved_ok:
        session.clear()
        # 🆕 回滚刚创建的账号行：否则用户重试注册会一直撞「该用户名已被注册」，
        # 而这个账号其实从未可用（无数据行、无法登录），形成死胡同。
        try:
            rollback_ok = delete_user(user['id'], backend)
        except Exception as exc:  # 回滚本身异常不应掩盖原始错误
            rollback_ok = False
            log_warn('%s', f"⚠️ [Auth] 注册回滚失败: {exc}")
        if not rollback_ok:
            log_warn('%s', f"⚠️ [Auth] 注册回滚未成功，账号 {username} 可能残留，请管理员清理")
        return jsonify({'success': False, 'error': '数据库连接失败，请稍后重试'})

    clear_auth_failures(username)
    return jsonify({'success': True,
                    'user': {'id': user['id'], 'username': username, 'is_developer': dev_flag},
                    'recovery_code': recovery_code})

@bp.route('/api/auth/login', methods=['POST'])
def auth_login():
    """登录"""
    body = request.get_json(silent=True) or {}
    username = (body.get('username') or '').strip()
    password = body.get('password') or ''

    if not is_auth_enabled():
        return jsonify({'success': False, 'error': '服务器未配置数据库，暂不支持账号功能'})
    if not username or not password:
        return jsonify({'success': False, 'error': '请输入用户名和密码'})

    lock_remaining = get_auth_lock_remaining(username)
    if lock_remaining:
        return jsonify({
            'success': False,
            'error': '登录失败次数过多，请稍后重试',
            'retry_after': lock_remaining
        }), 429

    user = None
    backend = None
    supabase_failed = False
    if is_db_configured():
        rows = rt('db_request', db_request)('GET', 'users',
                          params={'username': f'eq.{username}',
                                  'select': 'id,username,password_hash,recovery_hash,is_developer,last_login_at'})
        if rows is not None:
            if rows:
                user = rows[0]
                backend = 'supabase'
        else:
            supabase_failed = True
            log_warn('%s', '⚠️ [Auth] Supabase 不可用，登录自动切换到本地账号数据库')
    if user is None:
        user = local_get_user_by_username(username)
        backend = 'local' if user else None

    if not user:
        if supabase_failed:
            # 云端数据库休眠/不可达时不得误报「没有该账号」，也不应计入失败次数触发账号锁定
            return jsonify({
                'success': False,
                'error': '数据库连接失败，云端数据库可能正在休眠或维护中，请稍后重试'
            }), 503
        record_auth_failure(username)
        return jsonify({'success': False, 'error': '没有该账号，请先注册'})

    if not check_password_hash(user['password_hash'], password):
        _, locked_until = record_auth_failure(username)
        if locked_until:
            return jsonify({
                'success': False,
                'error': '登录失败次数过多，账号已锁定 15 分钟',
                'retry_after': int(AUTH_LOCK_DURATION.total_seconds())
            }), 429
        return jsonify({'success': False, 'error': '密码错误，请重新输入'})

    clear_auth_failures(username)
    dev_flag = is_developer_user(user)
    touch_user_last_login(user['id'], backend, username=user['username'], is_developer=dev_flag)
    recovery_code = None
    if not user.get('recovery_hash'):
        recovery_code = generate_recovery_code()
        update_user_credentials(
            user, backend, recovery_hash=generate_password_hash(recovery_code)
        )

    session.permanent = True
    session['user_id'] = user['id']
    session['username'] = user['username']
    session['auth_backend'] = backend
    session['is_developer'] = dev_flag
    session['last_activity_at'] = now_china().isoformat()
    if not ensure_user_data_row(user['id'], user['username']):
        session.clear()
        return jsonify({'success': False, 'error': '数据库连接失败，请稍后重试'})
    result = {'success': True,
              'user': {'id': user['id'], 'username': user['username'], 'is_developer': dev_flag}}
    if recovery_code:
        result['recovery_code'] = recovery_code
    return jsonify(result)


@bp.route('/api/auth/recover', methods=['POST'])
def auth_recover():
    """使用注册时发放的恢复码重设密码。"""
    body = request.get_json(silent=True) or {}
    username = (body.get('username') or '').strip()
    recovery_code = (body.get('recovery_code') or '').strip().upper()
    new_password = body.get('new_password') or ''
    if not username or not recovery_code:
        return jsonify({'success': False, 'error': '请输入用户名和恢复码'}), 400
    if len(new_password) < 6:
        return jsonify({'success': False, 'error': '密码长度至少 6 位'}), 400
    lock_remaining = get_auth_lock_remaining(username)
    if lock_remaining:
        return jsonify({
            'success': False,
            'error': '尝试次数过多，请稍后重试',
            'retry_after': lock_remaining
        }), 429

    user, backend = None, None
    supabase_failed = False
    if is_db_configured():
        rows = rt('db_request', db_request)('GET', 'users', params={
            'username': f'eq.{username}',
            'select': 'id,username,password_hash,recovery_hash'
        })
        if rows is not None:
            if rows:
                user, backend = rows[0], 'supabase'
        else:
            supabase_failed = True
    if user is None:
        user = local_get_user_by_username(username)
        backend = 'local' if user else None
    if not user and supabase_failed:
        return jsonify({
            'success': False,
            'error': '数据库连接失败，云端数据库可能正在休眠或维护中，请稍后重试'
        }), 503
    if not user or not user.get('recovery_hash') or not check_password_hash(
            user['recovery_hash'], recovery_code):
        record_auth_failure(username)
        return jsonify({'success': False, 'error': '账号或恢复码不正确'}), 400

    new_recovery_code = generate_recovery_code()
    if not update_user_credentials(
        user, backend,
        password_hash=generate_password_hash(new_password),
        recovery_hash=generate_password_hash(new_recovery_code)
    ):
        return jsonify({'success': False, 'error': '数据库连接失败，请稍后重试'}), 503
    clear_auth_failures(username)
    return jsonify({'success': True, 'recovery_code': new_recovery_code})

@bp.route('/api/auth/logout', methods=['POST'])
def auth_logout():
    """退出登录"""
    compact_user_storage(session.get('user_id'), get_current_auth_backend())
    session.clear()
    return jsonify({'success': True})


@bp.route('/api/auth/delete', methods=['POST'])
def auth_delete():
    """注销账号：删除当前登录账号及其全部数据（需密码二次确认）。

    用户可自主注销；开发者在本地 SQLite 环境同样走此接口（或直接操作数据库）。
    """
    user = get_current_user()
    if not user:
        return jsonify({'success': False, 'error': '请先登录'}), 401

    body = request.get_json(silent=True) or {}
    password = body.get('password') or ''

    # 二次确认：校验当前账号的密码，防止误触或 CSRF 滥删
    backend = get_current_auth_backend()
    username = session.get('username', '')
    account = None
    if backend == 'local':
        account = local_get_user_by_username(username)
    elif is_db_configured():
        rows = rt('db_request', db_request)('GET', 'users', params={
            'username': f'eq.{username}',
            'select': 'id,username,password_hash'
        })
        if rows:
            account = rows[0]

    # 账号查不到（如云端库暂时不可达）时如实报告，避免误导用户以为密码错误
    if not account:
        return jsonify({'success': False, 'error': '暂时无法验证账号信息，请稍后重试'}), 503
    if not check_password_hash(account.get('password_hash', ''), password):
        return jsonify({'success': False, 'error': '密码错误，无法注销账号'}), 400

    if not delete_user(user['id'], backend):
        return jsonify({'success': False, 'error': '注销失败，数据库连接异常，请稍后重试'}), 503

    clear_auth_failures(session.get('username', ''))
    session.clear()
    return jsonify({'success': True})


@bp.route('/api/auth/me', methods=['GET'])
def auth_me():
    """查询当前登录状态"""
    return jsonify({'success': True, 'user': get_current_user(),
                    'auth_enabled': is_auth_enabled(),
                    'session_expired': bool(getattr(g, 'auth_session_expired', False))})

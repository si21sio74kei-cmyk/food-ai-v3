"""Vercel Serverless Function Entry Point for FoodGuardian AI."""

import os
import sys
from urllib.parse import parse_qs, unquote, urlsplit

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)


class OriginalPathRestore:
    """把 Vercel rewrite 塞进 query 的原始路径还原到 WSGI environ。

    vercel.json 的 catch-all rewrite：
        /:path*  ->  /api/index?__orig_path=/:path*
    使函数收到的固定路径是 /api/index，Flask 所有路由因此 404。
    本中间件在请求进入 Flask 前读取 __orig_path 并覆盖 PATH_INFO，
    让 Flask 依旧按用户真实请求的路径（/, /api/chat, /static/...）路由。
    若 rewrite 已正确传原始路径（无 __orig_path），则不做任何改动。
    """

    def __init__(self, wsgi_app):
        self._wsgi_app = wsgi_app

    def __call__(self, environ, start_response):
        try:
            query = environ.get('QUERY_STRING', '')
            orig = parse_qs(query, keep_blank_values=True).get('__orig_path', [''])[0]
            if orig:
                path = unquote(urlsplit(orig).path)
                if path:
                    environ['PATH_INFO'] = path
        except Exception:
            # 入口逻辑的任何异常都不能拖垮请求，保持原样继续
            pass
        return self._wsgi_app(environ, start_response)


from food_guardian_ai_2 import app  # noqa: E402, F401

# 仅包裹底层 WSGI 调用，app 本身仍是 Flask 实例，Vercel 可正常识别入口。
app.wsgi_app = OriginalPathRestore(app.wsgi_app)

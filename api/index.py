"""Vercel Serverless Function Entry Point for FoodGuardian AI."""

import os
import sys
from urllib.parse import parse_qsl, unquote, urlencode, urlsplit

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)


class OriginalPathRestore:
    """把 Vercel rewrite 塞进 query 的原始路径还原到 WSGI environ，并清理内部 __orig_path 参数。

    vercel.json 的 catch-all rewrite：
        /:path*  ->  /api/index?__orig_path=/:path*
    使函数收到的固定路径是 /api/index，Flask 所有路由因此 404。
    本中间件在请求进入 Flask 前读取 __orig_path 并覆盖 PATH_INFO，
    同时从 QUERY_STRING 中剔除 __orig_path，保留用户原有查询参数。
    """

    def __init__(self, wsgi_app):
        self._wsgi_app = wsgi_app

    def __call__(self, environ, start_response):
        try:
            query = environ.get('QUERY_STRING', '')
            if query and '__orig_path=' in query:
                pairs = parse_qsl(query, keep_blank_values=True)
                orig = ''
                cleaned = []
                for k, v in pairs:
                    if k == '__orig_path' and not orig:
                        orig = v
                    else:
                        cleaned.append((k, v))
                if orig:
                    path = unquote(urlsplit(orig).path)
                    if path:
                        environ['PATH_INFO'] = path
                environ['QUERY_STRING'] = urlencode(cleaned, doseq=True)
        except Exception:
            # 入口逻辑的任何异常都不能拖垮请求，保持原样继续
            pass
        return self._wsgi_app(environ, start_response)


from food_guardian_ai_2 import app  # noqa: E402, F401

# 仅包裹底层 WSGI 调用，app 本身仍是 Flask 实例，Vercel 可正常识别入口。
app.wsgi_app = OriginalPathRestore(app.wsgi_app)

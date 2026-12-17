# -*- coding: utf-8 -*-
"""端到端冒烟测试（Playwright）：验证前端在真实浏览器中可渲染、可交互、无 JS 报错。

与 test_app.py（后端 + 静态检查）互补，本文件聚焦「真浏览器运行时稳定性」。

运行方式（需先安装 playwright 及 chromium）：
    pip install playwright && playwright install chromium
    python tests/test_e2e_smoke.py

说明：
- 本测试会自行启动一个 Flask 服务（子进程），跑完后自动清理。
- 若未安装 playwright，测试会 skip 而非报错，避免拖累 CI 主流程。
"""

from __future__ import annotations

import os
import socket
import subprocess
import sys
import time
import unittest

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BASE_DIR)

TEST_PORT = 5099
TEST_HOST = '127.0.0.1'
BASE_URL = f'http://{TEST_HOST}:{TEST_PORT}'


def _resolve_server_python() -> str:
    """优先用项目虚拟环境的 Python 启动服务（含 flask/dotenv 依赖）。

    全局 Python 可能只有 playwright 而无 flask 依赖；项目 .venv 则相反。
    E2E 脚本本身用「有 playwright 的 Python」运行，服务则用「有 flask 的 Python」启动。
    """
    for candidate in (
        os.path.join(BASE_DIR, '.venv', 'Scripts', 'python.exe'),   # Windows
        os.path.join(BASE_DIR, '.venv', 'bin', 'python'),            # macOS / Linux
    ):
        if os.path.exists(candidate):
            return candidate
    return sys.executable


def _port_in_use(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.5)
        return s.connect_ex((TEST_HOST, port)) == 0


class TestFrontendE2ESmoke(unittest.TestCase):
    """真浏览器冒烟测试：渲染 + 交互 + 无 JS 报错。"""

    @classmethod
    def setUpClass(cls):
        try:
            from playwright.sync_api import sync_playwright  # noqa: F401
        except ImportError:
            raise unittest.SkipTest('playwright 未安装，跳过 E2E 测试')

        # 启动 Flask 服务
        if _port_in_use(TEST_PORT):
            # 端口已被占用，说明可能已有服务在跑，直接复用
            cls._server = None
        else:
            server_python = _resolve_server_python()
            cls._server = subprocess.Popen(
                [server_python, os.path.join(BASE_DIR, 'food_guardian_ai_2.py')],
                cwd=BASE_DIR,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                env={**os.environ, 'PORT': str(TEST_PORT), 'HOST': TEST_HOST},
            )
            # 等待服务就绪
            for _ in range(30):
                if _port_in_use(TEST_PORT):
                    break
                time.sleep(0.5)
            else:
                raise RuntimeError('Flask 服务启动超时')

    @classmethod
    def tearDownClass(cls):
        if cls._server is not None:
            cls._server.terminate()
            try:
                cls._server.wait(timeout=5)
            except subprocess.TimeoutExpired:
                cls._server.kill()

    def setUp(self):
        from playwright.sync_api import sync_playwright
        self._pw = sync_playwright().start()
        self._browser = self._pw.chromium.launch(headless=True)
        self._page = self._browser.new_page()
        self._console_errors = []
        self._page_errors = []
        self._page.on('console', lambda msg: (
            self._console_errors.append(msg.text) if msg.type == 'error' else None
        ))
        self._page.on('pageerror', lambda exc: self._page_errors.append(str(exc)))

    def tearDown(self):
        self._browser.close()
        self._pw.stop()

    def test_home_renders_without_js_errors(self):
        """首页 → 关键元素渲染 + 无 console/page 报错"""
        self._page.goto(BASE_URL, wait_until='networkidle')
        # 关键元素存在（顶栏 logo、底部导航、首页欢迎区）
        self.assertTrue(self._page.locator('.top-bar').count() > 0, '顶栏未渲染')
        self.assertTrue(self._page.locator('.tab-bar').count() > 0, '底部导航未渲染')
        # 无 JS 报错
        self.assertEqual(self._page_errors, [], f'页面 JS 报错: {self._page_errors}')
        # console error 中排除掉可预期的资源加载提示（如 favicon 404）
        real_errors = [e for e in self._console_errors if 'favicon' not in e.lower()]
        self.assertEqual(real_errors, [], f'console 报错: {real_errors}')

    def test_navigation_switches_pages(self):
        """页面切换 → switchPage 可正常渲染各页且无 JS 报错。

        说明：账号系统启用时存在「登录门」，未登录状态底部导航会被登录弹窗拦截。
        为纯粹验证「页面切换渲染逻辑」本身是否崩溃，这里关闭弹窗后直接调用
        switchPage() 触发页面切换，并断言无 JS 报错。
        """
        self._page.goto(BASE_URL, wait_until='networkidle')
        self._dismiss_loading_and_auth_modal()
        # 直接调用 switchPage 切换页面（绕过登录门对导航点击的拦截）
        self._page.evaluate("() => { if (typeof switchPage === 'function') switchPage('recipes'); }")
        self._page.wait_for_timeout(800)
        # 切换后不应产生 JS 报错
        self.assertEqual(self._page_errors, [], f'切换页面后 JS 报错: {self._page_errors}')

    def test_login_gate_shows_on_first_visit(self):
        """登录门 → 未登录首次访问会弹出登录弹窗（产品预期行为）"""
        self._page.goto(BASE_URL, wait_until='networkidle')
        self._page.wait_for_timeout(800)
        modal = self._page.locator('#auth-modal')
        # 弹窗存在且可见（登录门已生效）
        self.assertGreater(modal.count(), 0, '未找到登录弹窗')
        self.assertEqual(self._page_errors, [], f'登录门触发时 JS 报错: {self._page_errors}')

    def _dismiss_loading_and_auth_modal(self):
        """等待加载层消失，并关闭可能出现的首次访问登录弹窗。

        首次打开应用会弹出 #auth-modal（登录弹窗），它会拦截底部导航的点击，
        属于正常的产品行为而非 bug，测试需先处理它。
        """
        # 等待加载层消失（最多 10 秒）
        try:
            self._page.wait_for_selector('#app-loading', state='hidden', timeout=10000)
        except Exception:
            pass
        # 若登录弹窗存在，点击关闭按钮（#auth-close-btn）关闭
        for _ in range(5):
            close_btn = self._page.locator('#auth-close-btn')
            if close_btn.count() > 0:
                try:
                    close_btn.click(timeout=2000)
                    self._page.wait_for_timeout(300)
                except Exception:
                    pass
            # 若弹窗已隐藏则退出
            modal = self._page.locator('#auth-modal')
            if modal.count() == 0 or not modal.is_visible():
                break

    def test_no_uncaught_exception_on_load(self):
        """加载完成 → 无未捕获异常"""
        self._page.goto(BASE_URL, wait_until='load')
        self._page.wait_for_timeout(800)
        self.assertEqual(self._page_errors, [], f'存在未捕获异常: {self._page_errors}')


if __name__ == '__main__':
    unittest.main(verbosity=2)

# Food AI 项目长期备忘

## 架构要点
- 双后端：本地 SQLite（`fgai_accounts.db`，WAL）+ 云端 Supabase（`数据库.env` 配置，`.env` 不含 SUPABASE_*）；`is_db_configured()` 为真时注册/登录优先走 Supabase，网络失败自动兜底本地（会话记录 auth_backend）。
- 幽灵会话防护（2026-12-20 新增）：`fgai/security.py::expire_inactive_session` 每 60s（进程级 TTL 缓存）用 `fgai/storage.py::session_user_exists` 校验会话账号是否仍存在，不存在则清会话降级游客；DB 不可达 fail-open。
- 游客数据仅存进程内存（`_guest_memory_store`），刷新即清空；持久化测试必须走登录态。
- 测试（test_app.py）通过 `rt('db_request', db_request)` 运行时可替换层 patch `food_guardian_ai_2.db_request`（FakeSupabaseDB，支持 username/id 过滤 users）；新增需要查库的逻辑要同步扩展 Fake。
- i18n：locales 为嵌套 JSON，模板/JS 共 336 个点号键，中英必须 100% 对齐（有测试守护）。

## 代码规范 / 坑位
- 模板与 JS 注入的 HTML 里禁止硬编码浅色（white/rgba(255,255,255,x)/固定浅灰），深色模式会翻车；用 `var(--card-bg)`、`color-mix(in srgb, var(--card-bg) N%, transparent)`、`var(--surface-hover)`。`--background`、`--card-border`、`--separator` 均不存在，只有 `--bg`、`--border` 等（见 main.css :root 与 enhancements.css [data-theme=dark]）。
- API 契约：冰箱添加字段是 `quantity`（不是 grams）；采购接口是 `dishes`（不是 ingredients）。
- 注销接口 `/api/auth/delete`：账号查不到→503（区别于密码错 400）。

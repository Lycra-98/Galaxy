Galaxy

vue3+node 全栈大型企业级应用框架

---

## Part2 成果（Koa 1.0 → NestJS）

内核已从 Koa 1.0 整体切到 NestJS 12（Express 适配器），对外契约保持不变。

| 能力 | 实现位置 | 对照的 1.0 实现 |
|---|---|---|
| 启动入口 | `index.js` → `dist/main.js` 的 `bootstrap()` | `elpis-core/index.js` 的 `start()` |
| 配置合并 | `app/config/`（框架 default ← 业务 default ← 环境 ← 启动参数） | `elpis-core/loader/config.js` |
| 基础设施 | `app/extend/`（DatabaseProvider / LoggerProvider） | `app/extend/database.js`、`logger.js` |
| 验签 445 | `app/common/guards/api-sign.guard.ts` | `app/middleware/api-sign-verify.js` |
| 参数校验 442 | 全局 `ValidationPipe` + DTO | `app/middleware/api-params-verify.js` + router-schema |
| proj_key 446 | `app/common/interceptors/proj-key.interceptor.ts` | `app/middleware/project-handler.js` |
| 异常兜底 50000 | `app/common/filters/all-exceptions.filter.ts` | `app/middleware/error-handler.js` |
| 静态资源 | `app/common/middleware/static.middleware.ts`（两个 public 根） | `app/middleware.js` 两行 koa-static |
| 页面渲染 | `app/modules/view/`（Nunjucks 读 `entry.{page}.tpl`） | `app/controller/view.js` |
| 路由兜底 | `app/common/fallback/`（302 → homePage） | `router.get('(.*)')` |
| 业务模块装配 | `app/elpis.module.ts` 扫描 `cwd/dist/modules/**/*.module.js` | 7 个 loader 扫 `cwd/app/**` |

业务仓（如 `elpis-demo`）只需要认识 `AppModule`，不必知道框架内部有哪些子模块。

## 顶层目录

| 目录 | 作用 | 说明 |
|---|---|---|
| `app/` | Nest 内核源码 | `main.ts` / `app.module.ts` / `elpis.module.ts` / `config/` / `extend/` / `modules/` / `common/` / `types/` |
| `app/pages/` | 框架内置页面 | `dashboard`、`page1`、`page2`、`widgets`、`store` |
| `app/vite/` | 前端构建配置 | Part1 起由 webpack 切到 Vite |
| `app/public/` | 框架静态资源根 | 含 `static/logo.png`、`normalize.css` |
| `app/view/` | 页面模板片段 | |
| `config/` | **框架的**配置文件 | `config.default.js` / `config.{local,beta,prod}.js`，与 `app/config/`（TS 代码）不是一回事 |
| `model/` | 模型加载器 | `model/index.js`，扫 `cwd/model/**` |
| `test/` | 回归测试 | `npm test`；需要同级业务仓，否则自动 skip |
| `dist/` | 编译产物 | `dist/main.js` 是 `index.js` 的启动目标 |

⚠️ `config/`（配置数据，JS）与 `app/config/`（配置读取代码，TS）名字相近但职责不同，不要合并。

## 双终端开发

前端资源服务与后端服务是两个进程，需要两个终端：

```bash
# 终端 A —— 前端资源服务（Vite，9002）
npm run build:dev

# 终端 B —— 后端服务（Nest，8080）
npm run dev
```

页面地址：`http://127.0.0.1:8080/view/dashboard`

只改后端时 B 足够（页面会加载上一次 `build:prod` 的产物）；改前端页面/样式时两个都要开。

## 常用脚本

```bash
npm run build        # 编译 Nest 内核到 dist/
npm run dev          # 本地启动（_ENV=local + nodemon）
npm run prod         # 生产环境启动（_ENV=production）
npm run build:dev    # 前端 dev 构建（Vite dev server，9002）
npm run build:prod   # 前端生产构建
npm run test         # 回归测试（需要同级业务仓）
npm run lint         # ESLint（只 lint js/vue，不含 ts）
```

## Part3 方向

`app/ai/` —— 在现有内核之上扩展 AI 能力模块。

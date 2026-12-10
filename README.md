<div align="center">

# Galaxy · Elpis

**Vue 3 + NestJS + Agent Runtime 企业级全栈应用框架**

![NestJS](https://img.shields.io/badge/NestJS-12-E0234E)
![Vue](https://img.shields.io/badge/Vue-3-42B883)
![Vite](https://img.shields.io/badge/Vite-8-646CFF)
![LangGraph](https://img.shields.io/badge/LangGraph-1-1C3C3A)
![Node](https://img.shields.io/badge/Node-%E2%89%A520-339933)

</div>

---

## 1. 项目简介 <!-- Overview -->

Galaxy（npm 包名 `elpis`）是一个「框架仓 + 业务仓」分离的全栈企业级应用框架。
框架本身不含任何业务，业务以同级目录的独立仓库（如 `elpis-demo`）接入 ——
**框架提供能力与契约，业务提供实现与数据。**

### 它能提供什么

| 能力 | 说明 |
|---|---|
| 统一启动 | `serverStart(options)` 一行拉起 Nest，装配全部管道 |
| 四层配置 | 框架默认 → 业务默认 → 环境文件 → 启动参数，深合并 |
| 前端工程化 | Vite 多入口扫描、`.tpl` 生成、HMR、生产构建，业务仓零配置 |
| 页面渲染 | 多页应用（MPA）由服务端渲染 `.tpl`，前端用 vue-router history 模式接管 |
| 统一管道 | 验签 445、参数校验 442、proj_key 446、异常兜底 50000、静态资源 |
| 业务模块自动装配 | 扫描 `cwd/dist/modules/**/*.module.js` 自动进容器 |
| 数据与模型 | 模型声明式继承、knex 实例注入 |
| Agent 运行时 | 技能 / 工具注册、LangGraph 编排、RAG、记忆、护栏、追踪、MCP、评测 |

### 对外契约

这几条是业务仓可以依赖的稳定面：

- 包入口只有两个函数：`serverStart(options)` 与 `frontendBuild(env)`；
- 成功 `{ success: true, data, metadata }`、失败 `{ success: false, message, code }`；
- **HTTP 状态码恒为 200**，成败一律看业务码（`442` / `445` / `446` / `40401` / `50000`）；
- 框架不写死任何业务类名，两侧靠路径约定对接（见第 2 章）。

### 技术栈

| 层 | 选型 |
|---|---|
| 内核 | NestJS 12（Express 5 适配器）+ TypeScript |
| 前端 | Vue 3 + Vite 8 + Element Plus + Pinia + vue-router |
| 模板 | Nunjucks 渲染 `.tpl` |
| 数据 | knex + mysql2 |
| Agent | LangChain + LangGraph |
| 日志 | log4js（local 环境直接打到控制台） |

框架内部按职责分三层，业务只需要理解最外一层：

```
业务仓（app/modules/**）
        ▲ 自动扫描装载
Nest 内核（main.ts / app.module.ts / elpis.module.ts）
  ├─ 配置 ConfigModule   四层深合并，global
  ├─ 管道 Guard / Pipe / Interceptor / Filter
  ├─ 接口 modules/       /api/project/* · /view/:page
  ├─ 扩展 extend/        DatabaseProvider · LoggerProvider
  └─ Agent ai/           技能 / 工具 / RAG / 记忆 / 护栏 / 追踪 / MCP
        ▲ 构建期
前端 vite/ 多入口 → .tpl → 由 ViewModule 渲染
```

---

## 2. 目录结构 <!-- Repository Layout -->

框架仓与业务仓靠路径约定对接。左侧是业务仓（`cwd`），右侧是框架包（`node_modules/elpis` 或软链）：

```
业务仓（cwd）                         框架包（node_modules/elpis 或软链）
├── server.js         ← serverStart     ├── index.js        ← frontendBuild / serverStart
├── config/           ← 配置覆盖         ├── app/main.ts     ← bootstrap
├── app/modules/**    → dist/modules/**  ├── app/elpis.module.ts ← 扫描业务模块
├── app/skills/**     → dist/skills/**   ├── app/ai/**       ← Agent Runtime
├── app/agents/**     → dist/agents/**   ├── app/pages/**    ← 内置页面与组件
├── app/pages/**      ← 前端入口          ├── app/vite/**     ← 前端构建器
├── app/prompts/**    ← 提示词            ├── app/view/       ← entry.tpl 模板
├── model/**          ← 模型声明          ├── model/index.js  ← 模型加载器
└── dist/**           ← 编译产物          └── test/           ← 回归测试
```

框架仓自身的完整结构：

```text
elpis/  (package: elpis)
├── index.js                  # 包入口：frontendBuild / serverStart
├── local-server.js           # 本地启动入口（模拟业务仓 server.js）
├── index.d.ts  nest.d.ts     # 对外类型声明
├── config/                   # 框架配置数据（config.default.js + 环境覆盖）
├── model/index.js            # 模型加载器：扫 cwd/model/**
├── app/
│   ├── main.ts               # bootstrap / createElpisApp：唯一启动 + 全局管道
│   ├── app.module.ts         # 根模块：ConfigModule + ElpisModule
│   ├── elpis.module.ts       # 框架聚合模块：imports 顺序 + 业务模块扫描 + 静态资源
│   ├── config/               # ConfigService / ConfigModule（四层深合并）
│   ├── extend/               # DatabaseProvider / LoggerProvider
│   ├── common/               # base / dto / guards / pipes / filters / interceptors /
│   │                         #   middleware / fallback / log
│   ├── modules/              # 框架接口：project（/api/project/*）、view（/view/:page）
│   ├── ai/                   # Agent Runtime（contracts / store / skill / tool / mcp / agent /
│   │                         #   runtime / rag / memory / guardrail / trace / eval）
│   ├── pages/                # 前端：多页入口 + widgets（schema-table/form/search-bar）+ store
│   ├── vite/                 # 前端构建器（base / dev / prod / elpis-tpl-plugin / blank.js）
│   ├── view/entry.tpl        # 页面模板
│   ├── public/               # 静态资源根（static/、dist/ 产物）
│   └── types/express.d.ts    # Request 增强：projKey / currentUser
├── test/controller/          # mocha + supertest 回归测试
└── sdd/                      # spec · plan · tasks
```

| 目录 | 作用 |
|---|---|
| `app/` | Nest 内核源码（`main.ts` / `app.module.ts` / `elpis.module.ts` 及分层目录） |
| `app/pages/` | 框架内置页面：`dashboard`、`page1`、`page2`、`widgets`、`store` |
| `app/config/` | 配置读取代码（TypeScript），**不是**配置数据 |
| `config/` | 框架的配置**数据**（CommonJS），与 `app/config/` 不是一回事 |
| `app/vite/` | 前端构建配置 |
| `app/public/` | 框架静态资源根（`static/logo.png`、`normalize.css`、`dist/` 产物） |
| `app/view/` | 页面模板片段（`entry.tpl`） |
| `model/` | 模型加载器，扫 `cwd/model/**` |
| `test/` | 回归测试，需要同级业务仓否则自动 skip |
| `dist/` | 编译产物，`dist/main.js` 是 `index.js` 的启动目标 |

> ⚠️ 两个同名目录，职责完全不同，不要合并：
> `config/`（**配置数据**，CommonJS）vs `app/config/`（**配置读取代码**，TypeScript）。

---

## 3. 快速开始 <!-- Getting Started -->

### 3.1 环境要求

| 项 | 版本 / 说明 |
|---|---|
| Node.js | ≥ 20（推荐 22.x） |
| 包管理 | npm |
| 业务仓 | 推荐同级目录 `elpis-demo`（回归测试与联调都靠它） |

### 3.2 安装与编译

```bash
cd <workspace>/elpis
npm install
npm run build          # nest build → dist/
```

> `index.js` 的 `serverStart` 是**懒加载** `./dist/main`，所以必须先构建；
> 而 `frontendBuild` 不依赖 `dist/`，干净检出也能直接跑前端构建。

### 3.3 本地启动（框架仓自测）

框架仓自带的 `local-server.js` 模拟一个最小业务仓（`name: 'Elpis'`, `homePage: '/'`）：

```bash
# 终端 A —— 前端资源服务（Vite dev server，9002）
npm run build:dev

# 终端 B —— 后端服务（Nest，8080）
npm run dev            # = set "_ENV=local" && nodemon ./local-server.js
```

打开 <http://127.0.0.1:8080/view/dashboard>。

> **双终端是硬约束**：前端资源由 Vite（9002）提供，页面由 Nest（8080）渲染。
> 故意**不**用 Vite 的 `middlewareMode` 把两者塞进单进程 —— 那会让 HMR 与
> 服务端生命周期互相拖累。`.tpl` 里写的是 9002 的绝对 URL，所以
> `build:dev` 不跑时页面会白屏（脚本 404）。

脚本一览：

```bash
npm run build          # 编译 Nest 内核到 dist/
npm run build:watch    # 编译并监听（nest build --watch）
npm run dev            # 本地启动（_ENV=local + nodemon）
npm run beta           # beta 环境启动（_ENV=beta）
npm run prod           # 生产环境启动（_ENV=production）
npm run build:dev      # 前端 dev 构建（Vite dev server，9002）
npm run build:prod     # 前端生产构建 → app/public/dist/prod/
npm run test           # 回归测试（需要同级业务仓，否则自动 skip）
npm run lint           # ESLint（只 lint js / vue，不含 ts）
```

### 3.4 生产启动

```bash
npm run build          # 后端
npm run build:prod     # 前端（产物在 app/public/dist/prod/，base = /dist/prod/）
_ENV=production node server.js
```

- 端口：`PORT` 优先，缺省 `8080`；监听地址：`IP` 优先，缺省 `0.0.0.0`。
- `_ENV` 取值：`local` / `beta` / `production`；未设置时 `ConfigService` 视作 `local`，
  但 `isLocal()` 严格等于判断返回 `false`，此时**不加载任何环境配置文件**。
- 先停 `build:dev` 再跑 `build:prod`：两者写同一个 `.tpl` 路径，
  靠文件第 2 行的哨兵注释区分（`<!-- elpis-tpl dev -->` / `<!-- elpis-tpl prod -->`）。

### 3.5 业务仓接入（推荐方式：npm link）

```bash
# 1) 框架仓：注册全局软链
cd <workspace>/elpis
npm run build          # 业务侧 require('elpis/dist/...') 需要 dist/
npm link

# 2) 业务仓：把软链装进自己的 node_modules
cd ../elpis-demo
npm link elpis
```

软链**不携带依赖**：业务仓要自己声明运行时依赖
（`@nestjs/*`、`class-validator`、`class-transformer`、`@langchain/*` 等）。

业务仓的 `server.js` 通常就这么几行：

```js
const { serverStart } = require('elpis');

serverStart({ name: 'Elpis Demo', homePage: '/' });
```

`homePage` 同时用作模板 `<title>` 与兜底路由的 302 目标。

业务仓的 `package.json` 建议脚本（与框架仓对称）：

```json
{
  "scripts": {
    "build:modules": "tsc -p tsconfig.json",
    "build:dev": "node -e \"require('elpis').frontendBuild('local')\"",
    "build:prod": "node -e \"require('elpis').frontendBuild('production')\"",
    "dev": "npm run build:modules && set \"_ENV=local\" && node server.js"
  }
}
```

> **`build:modules` 不是可选项**：框架扫描的是 `cwd/dist/modules/**/*.module.js`
> （编译产物），不是 `.ts` 源码。业务改了 TS 不重新编译，框架就看不到新模块。

---

## 4. 业务仓接入配置示例 <!-- Config -->

配置的**数据**来自业务仓 `config/`，配置的**读取入口**是框架的 `ConfigService`。
它由 `ConfigModule.register(options)` 注册为 `global: true` 模块，
业务模块**不需要在 `imports` 里写 `ConfigModule`**，构造器注入即可。

### 4.1 配置的四层深合并

| 层 | 来源 | 说明 |
|---|---|---|
| ① | 框架 `config/config.default.js` | 只有 `{ name: 'elpis' }` |
| ② | 业务 `cwd/config/config.default.js` | 业务默认值全写这里 |
| ③ | 业务 `cwd/config/config.{local,beta,prod}.js` | 按 `_ENV` 选择一个，**只读业务侧** |
| ④ | `serverStart(options)` 入参 | 优先级最高 |

规则：纯对象递归合并、**数组整体替换**、`undefined` 视为「没写」。

### 4.2 业务默认配置 `config/config.default.js`

```js
// 业务仓 config/config.default.js
const { MockProvider } = require('../dist/llm-providers/mock.provider.js');

module.exports = {
  name: 'elpis-demo',
  brand: { title: '商品中心', version: '1.0.0' },   // 自定义段，业务用 get('brand') 读取
  jwtSecreKey: process.env.JWT_SECRET || 'change-me-in-production',

  db: {
    client: 'mysql2',                                // MySQL 9 起必须用 mysql2
    connection: { host: '127.0.0.1', port: 3306, user: 'root', database: 'elpis_demo' },
    pool: { min: 0, max: 10 },
  },

  ai: {
    llm: {
      default: 'deepseek',
      models: {
        deepseek: {
          provider: 'openai-compatible',             // 内置协议适配
          baseURL: 'https://api.deepseek.com',
          model: 'deepseek-v4-flash',
          apiKey: 'xxxx',                            // 占位，真实密钥只写在 config.local.js
        },
        mock: { use: MockProvider },                 // 业务自写实现走 use:，不写 provider
      },
    },
    runtime: { maxIterations: 5 },
    store: { trace: './data/trace', vector: { driver: 'file', path: './data/vector', dim: 1024 } },
  },
};
```

### 4.3 本地覆盖 `config/config.local.js`

只沿要改的那条路径覆盖，其余字段一个字都不重复写：

```js
// 业务仓 config/config.local.js —— 已进 .gitignore
module.exports = {
  ai: { llm: { models: { deepseek: { apiKey: 'sk-真实密钥' } } } },
};
```

深合并后 `models.deepseek` 仍是 `{ provider, baseURL, model, apiKey: 本地值 }` ——
`provider / baseURL / model` 来自 `config.default.js`。若哪天发现它们不见了，
说明合并退化成了浅合并，回去查 `ConfigService` 的 `deepMerge`。

### 4.4 在业务代码里读取

```ts
// 业务仓 app/modules/auth/auth.service.ts
import { Injectable } from '@nestjs/common';
import { ConfigService } from 'elpis/dist/config/config.service';

@Injectable()
export class AuthService {
  private readonly secret: string;

  constructor(private readonly configService: ConfigService) {
    // 等价 1.0 的 app.config.jwtSecreKey；取不到返回 undefined，不抛错
    const jwtSecreKey = this.configService.get<string>('jwtSecreKey');
    const legacy = this.configService.get<{ secret?: string }>('jwt') ?? {};
    this.secret = jwtSecreKey || legacy.secret || '兜底值（生产不该走到这里）';
  }
}
```

```ts
// 业务仓 app/modules/product/product.service.ts —— 数据库走 DatabaseProvider
import { Injectable } from '@nestjs/common';
import { DatabaseProvider } from 'elpis/dist/extend/database.provider';

@Injectable()
export class ProductService {
  constructor(private readonly databaseProvider: DatabaseProvider) {}

  private db() {
    const instance = this.databaseProvider.getInstance();   // 未配 db 段时为 undefined
    if (!instance) throw new Error('数据库未初始化：请检查 config 的 db 配置');
    return instance;
  }
}
```

### 4.5 要点

- **导入路径是** `elpis/dist/config/config.service`（注意没有 `app/` 段，以 `dist` 产物为准）。
  `nest-public.ts` 只导出 AI 合同类型、`RagModule`、`RetrieverService`，不导出内核服务。
  路径写错会在启动期报 `Cannot find module`，不会静默降级。
- **整个应用只有一份实例**：`ConfigModule.register(options)` 在 `AppModule` 里只注册一次，
  四层合并也只算一次，业务拿到的是同一份 `merged` 快照。
- **在构造器里读一次即可**：配置在启动期固定，不必每请求重新 `get()`。
- **启动参数也是配置**：`serverStart(options)` 带 index signature，业务自定义字段会原样并入
  `merged`，且优先级最高。
- **不要把 `all()` 直接返回给前端**：`merged` 里混了框架与业务配置，会连密钥一起序列化。
  `all()` 只用于服务端排错、健康检查；给模板/浏览器传值走 `getBootstrapOptions()`。

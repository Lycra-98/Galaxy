# app/vite —— elpis 的 Vite 构建器

替代 `app/webpack/`。对外接口没变：业务仓仍然只调 `frontendBuild('local' | 'production')`，
不需要写任何 Vite 配置。

需求/计划/任务的正式文档在 `sdd/part1-vite/`（spec / plan / tasks 三件套）。

## 目录

```
app/vite/
├── dev.js                      frontendBuild('local')       → vite.createServer :9002
├── prod.js                     frontendBuild('production')  → vite.build
├── config/
│   ├── vite.base.js            两棵树扫入口 · 18 条 alias · extensions · dedupe · Vue 插件
│   ├── vite.dev.js             server: 9002 / cors / origin / fs.allow / publicDir:false
│   └── vite.prod.js            base / outDir / 产物命名 / terser
├── plugins/
│   └── elpis-tpl-plugin.js     替代 HtmlWebpackPlugin：dev 与 prod 两个分支产出 .tpl
└── libs/
    └── blank.js                5 个业务扩展位的兜底模块（**ESM**，见下）
```

## 四个容易踩的点

1. **`libs/blank.js` 必须是 ESM**（`export default {}`）
   引用它的是 `import X from '$businessConfig'`。Vite dev 不做 CJS→ESM 互操作，
   CJS 版会让整个入口 module graph 崩掉、整页白屏。

2. **业务页面模板里不能写静态的 `/static/xxx` 资源路径**
   `<img src="/static/logo.png">` 在 webpack 下不处理（`asset/resource` 只匹配相对路径导入），
   但 Vite 的 `@vitejs/plugin-vue` 会把模板里的 `src` 当模块去解析 →
   构建报 `[UNRESOLVED_IMPORT] Could not resolve '/static/logo.png'`。
   改法：用 `:src="logoUrl"` 绑定（或走 `import` 引入图片）。
   框架自己的 `header-container.vue` 用的是 `./asserts/logo.png`，两边都能过。

3. **`dev.js` / `prod.js` / `config/*` 用 CJS 是可以的**
   因为走的是 `createServer(inlineConfig)` / `build(inlineConfig)` 直接传对象，
   不经过 Vite 的配置文件加载器（那个才要求 `vite.config.ts` / ESM）。
   对外契约要求 `frontendBuild` 保持同步返回 `undefined`，所以两者内部都是
   fire-and-forget 的 async IIFE —— 构建失败调用方感知不到，只会在控制台报错。

4. **`build.terserOptions` 在 Vite 8 位于 `build` 下**
   Vite 5 时代是顶层 `terserOptions`。放错层级**不会报错**，会被静默忽略。

## Vite 8（Rolldown + Oxc）带来的两处实现偏离

按 Vite 5（Rollup + esbuild）设计的做法在 Vite 8 上不成立，以下两点按现实调整：

| 原设想 | 实际做法 | 原因 |
|--------|----------|------|
| 用 `esbuild: { drop, pure }` 实现「只删 console.log、保留 console.error」 | `build.minify: 'terser'` + `build.terserOptions.compress.pure_funcs` | Vite 8 的 `esbuild` 选项已 `@deprecated`，构建链换成 Rolldown + Oxc；Oxc 压缩没有 pure_funcs 这类「按调用点名剔除」的能力，而 terser 有。`drop_console` 必须保持 `false`，否则 `console.error` 会被一起删掉 |
| 用 `manualChunks` 精确对应 webpack 的 vendor/common 分组 | **已移除**，交给 Rolldown 默认分包 | 实测在 Rolldown 下写 manualChunks 会把入口自身模块并入共享 chunk，产出 **29 字节的空入口**，并让入口 chunk 的 `viteMetadata.importedCss` 变空 → `.tpl` 丢 CSS 链接 → 生产页面样式全丢。副作用：chunk 名变成按模块名（`curl-*.js`、`_plugin-vue_export-helper-*.js`），可读性变差。若后续要优化缓存粒度，应改用 Rolldown 的 `advancedChunks` |

另：`elpis-tpl-plugin` 的 prod 分支收集 CSS 时**必须沿 `chunk.imports` 递归**，
不能只看入口 chunk 自己的 `importedCss` —— 否则 vendor/共享 chunk 的 CSS 不会进 `.tpl`，
表现就是「页面能开但样式不全」。而且必须**后序**遍历（依赖在前、自己在后），
这样第三方 CSS 排在框架样式之前，与 webpack 时代 `vender.css → entry.*.css` 的层叠顺序一致。

## 已知能力回退（必须留痕）

webpack 版支持业务仓通过 `cwd/app/webpack.config.js` 覆盖构建配置（`webpack.base.js` 里的
`merge.smart`）。**Vite 版没有提供等价钩子。**

后果：业务仓若使用了该文件，升级到 Vite 构建器后**不会报错，但配置会被静默忽略**
—— 属于「静默失败」，排查成本高，所以在此明确记录。

本轮不做的原因：优先保证产物与行为不变，配置覆盖钩子的使用面较小。
若要补，可选方案：改为 `cwd/app/vite.config.js` + `mergeConfig`，或用插件扩展位替代。

## 已验证项（2026-10-26 实做）

| 项 | 结果 |
|----|------|
| 开发服务 | `9002/@vite/client` → 200，含 HMR 客户端 |
| 入口编译 | 入口模块 → 200，返回转换后 JS；alias 已解析；`.vue` 返回 `_sfc_main` |
| 开发模板 | `.tpl` 第 2 行是 `<!-- elpis-tpl dev -->`，含 9002 的 `@vite/client` 与入口 URL；陈旧 `entry.ghost.tpl` 会被清掉 |
| 页面渲染 | 8080 页面 200，`<title>` 已被替换 |
| HMR | Vite 输出 `hmr update`，页面未整页刷新（marker 存活 + navigation 计数=1） |
| 生产产物 | `dist/prod/{js,css,images}` 齐备；每个 `.tpl` 的全部资源引用均可 200 取到 |
| 生产模板 | `.tpl` 第 2 行是 `<!-- elpis-tpl prod -->`，含 `/dist/prod/` 脚本与 CSS `<link>`（带 `crossorigin`） |
| console 处理 | 真实 `console.log` 调用 0 处、`console.error` 保留 14 处（注：产物里仍能 grep 到 1 处 `console.log`，那是 ajv 源码里的字符串字面量，不是调用，压缩器删不掉） |
| 扩展位兜底 | 业务未提供扩展位时回落到 `blank.js`（ESM），页面不白屏 |
| 依赖清理 | `app/webpack/` 与 webpack 依赖已移除；`npm run lint` 通过 |

样式部分做了双重验证（具体计算样式值 + 与 webpack 版像素级比对，13/13 区域一致），
细节见仓库外的本地执行记录。

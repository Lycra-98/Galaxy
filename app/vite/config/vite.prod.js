/**
 * Vite 生产环境配置（对照 app/webpack/config/webpack.prod.js）
 *
 * 稳定面：
 *   #12 产物路径 `<cwd>/app/public/dist/prod/`，publicPath `/dist/prod/`（结尾斜杠不能少）
 *   #15 图片内联阈值对齐 webpack，设 300（Vite 默认 4096，不设会造成行为漂移）
 *
 * 决策 D5：只删 console.log / debug / info，**保留 console.error**
 *
 * ⚠️ 这里与原计划（B.5-⑤ 写的 `esbuild: { drop, pure }`）不同，原因是版本事实：
 *    Vite 8 的构建链已换成 **Rolldown + Oxc**，`esbuild` 选项在类型里标了 `@deprecated`
 *    且实测不生效（纯用 esbuild.pure 时 console.log 一个都没被删）。
 *    Vite 8 的 `build.minify` 支持 'oxc' | 'terser' | 'esbuild'，默认 'oxc'。
 *    Oxc 的压缩选项没有 pure_funcs 这种「按调用点名剔除」的能力，
 *    而 terser 的 `compress.pure_funcs` 正好就是 D5 要的语义，所以改用 terser。
 *    （terser 是 vite 的 peerDependency，已在 package.json 里显式声明）
 *
 * 绝不能用 `drop_console: true`（等价于 drop: ['console']）—— 会连带删掉
 * 框架用来报配置错误的 console.error。
 *
 * 与 webpack 的已知差异（B.1#19）：没有 runtimeChunk 的等价物，承认差异。
 */
const path = require('path');

module.exports = {
    // 结尾斜杠必须保留：webpack 版踩过 publicPath 少斜杠导致异步 chunk 404 的坑
    base: '/dist/prod/',

    build: {
        outDir: path.resolve(process.cwd(), './app/public/dist/prod'),

        // 只清 dist/prod，父目录的 *.tpl 由 elpis-tpl-plugin 按 D7-③ 自己清
        emptyOutDir: true,

        // 稳定面 #15：对齐 webpack 的 url-loader limit: 300
        assetsInlineLimit: 300,

        cssCodeSplit: true,

        // D5：默认的 oxc 做不到「只删 log」，改用 terser 的 pure_funcs
        minify: 'terser',

        // ⚠️ Vite 8 读的是 build.terserOptions（Vite 5 是顶层 terserOptions）。
        //    放错层级不会报错，但会被静默忽略 —— 实测踩过这个坑。
        //    pure_funcs：把这三个调用视为无副作用，返回值也没被使用，等价删除。
        //    drop_console 必须保持 false，否则 console.error 会被一起删掉。
        terserOptions: {
            compress: {
                drop_console: false,
                drop_debugger: true,
                pure_funcs: ['console.log', 'console.debug', 'console.info']
            }
        },

        rollupOptions: {
            output: {
                entryFileNames: 'js/[name]-[hash].js',
                chunkFileNames: 'js/[name]-[hash].js',

                assetFileNames: (assetInfo) => {
                    // rollup 4 用 names 数组，旧版用 name
                    const name = (assetInfo.names && assetInfo.names[0]) || assetInfo.name || '';

                    if (name.endsWith('.css')) { return 'css/[name]-[hash][extname]'; }
                    if (/\.(png|jpe?g|gif|svg|webp|ico)$/i.test(name)) { return 'images/[name]-[hash][extname]'; }
                    if (/\.(woff2?|eot|ttf|otf)$/i.test(name)) { return 'fonts/[name]-[hash][extname]'; }
                    return 'assets/[name]-[hash][extname]';
                },

                /**
                 * ⚠️ 这里**故意不设 manualChunks**（与原计划 B.1#18 不同）。
                 *
                 * 实测：在 Vite 8 / Rolldown 下照 webpack 的 vendor+common 规则写 manualChunks，
                 * 会把各入口自身的模块并入共享 chunk，产出 **29 字节的空入口 chunk**，
                 * 同时入口 chunk 的 viteMetadata.importedCss 变空
                 * → .tpl 里丢 CSS 链接 → 生产页面样式全丢。
                 *
                 * 稳定面的第一优先级是「dashboard 行为不能少」，所以放弃 chunk 命名对齐，
                 * 交给 Rolldown 默认分包（多入口场景下是安全的）。
                 * 记为已知差异；若要优化缓存粒度，应改用 Rolldown 的 advancedChunks。
                 */
            }
        }
    }
};

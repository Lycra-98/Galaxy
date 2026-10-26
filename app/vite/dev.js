/**
 * Vite 开发服务器入口（对照 app/webpack/dev.js）
 *
 * 与 webpack 时代的差异（B.1#20）：不再需要 Express + dev-middleware + hot-middleware，
 * createServer() 自带中间件层与 HMR。
 *
 * 决策 D4：frontendBuild 必须保持**同步返回 undefined**，所以这里仍是
 * fire-and-forget 的 async IIFE —— 构建失败调用方感知不到，这是 1.0 就有的既有缺陷，
 * 不在本次修复范围（只保证失败时有明确 console.error）。
 */
const { createServer } = require('vite');
const { baseConfig } = require('./config/vite.base.js');
const devConfig = require('./config/vite.dev.js');

module.exports = () => {
    (async () => {
        try {
            const server = await createServer({
                // 业务仓根：所有 URL 以它为基准
                root: process.cwd(),
                // 禁止 Vite 去找 vite.config.*（A.4#2：构建器必须关在框架里）
                configFile: false,
                ...baseConfig,
                ...devConfig
            });

            await server.listen();
            server.printUrls();
        } catch (error) {
            console.error('[vite] dev server 启动失败:', error);
        }
    })();
};

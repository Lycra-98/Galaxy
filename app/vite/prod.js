/**
 * Vite 生产构建入口（对照 app/webpack/prod.js）
 *
 * frontendBuild 必须保持**同步返回 undefined**（对外契约），所以这里同样是
 * fire-and-forget 的 async IIFE。调用方感知不到失败，只保证这里打印明确错误。
 *
 * 注意 build 配置的合并方式：不能直接 `{...baseConfig, ...prodConfig}` ——
 * 两边都有 build 键，浅覆盖会把 baseConfig.build.rollupOptions.input（多入口）整个丢掉。
 * 所以 build 内部按 rollupOptions 单独合并。
 */
const { build } = require('vite');
const { baseConfig } = require('./config/vite.base.js');
const prodConfig = require('./config/vite.prod.js');
const elpisTplPlugin = require('./plugins/elpis-tpl-plugin.js');

module.exports = () => {
    (async () => {
        try {
            console.log('[vite] production build 开始...');

            await build({
                root: process.cwd(),
                // 禁止 Vite 去找 vite.config.*：构建器必须关在框架里
                configFile: false,
                ...baseConfig,
                ...prodConfig,
                build: {
                    ...baseConfig.build,
                    ...prodConfig.build,
                    rollupOptions: {
                        ...baseConfig.build.rollupOptions,
                        ...prodConfig.build.rollupOptions
                    }
                },
                plugins: [
                    ...(baseConfig.plugins || []),
                    // .tpl 生成器，跑在 prod 分支（写 /dist/prod/ 绝对路径）
                    elpisTplPlugin({ mode: 'prod' })
                ]
            });

            console.log('[vite] production build 完成');
        } catch (error) {
            console.error('[vite] production build 失败:', error);
        }
    })();
};

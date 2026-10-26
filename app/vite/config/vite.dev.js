/**
 * Vite 开发环境配置（对照 app/webpack/config/webpack.dev.js）
 *
 * 稳定面约束：
 *   #3  端口 9002 不变
 *   #4  双终端模型不变 —— 不许用 middlewareMode 把 Vite 塞进 Koa
 *
 * 稳定性细节：
 *   strictPort: true  9002 被占时直接报错，而不是悄悄换端口（否则 .tpl 里的 URL 会指错）
 *   origin            让 HMR 的 WebSocket 明确连 9002（页面在 8080 打开，是跨源）
 *   cors: true        浏览器从 8080 取 9002 的脚本，必须放开
 *   fs.allow          框架仓与业务仓两个根都要放行：npm 安装方式下框架在 cwd 之外
 *   publicDir: false  静态资源由 Koa 自己发（app/public），Vite 不该再发一遍
 */
const path = require('path');

module.exports = {
    server: {
        host: '127.0.0.1',
        port: 9002,
        strictPort: true,
        cors: true,
        origin: 'http://127.0.0.1:9002',
        fs: {
            allow: [
                // 业务仓根（cwd）
                process.cwd(),
                // 框架根（app/vite/config -> app/vite -> app -> 框架根）
                path.resolve(__dirname, '../../..')
            ]
        }
    },

    publicDir: false
};

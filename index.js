// 引入前端工程化构建方法
// 已从 app/webpack 切到 app/vite。
// 对外契约不变：frontendBuild(env) 的签名与取值（'local' / 'production'）保持原样。
const FEBuildDev = require('./app/vite/dev.js');
const FEBuildProd = require('./app/vite/prod.js');

module.exports = {
    /**
     * 编译构建前端工程
     * @params env 环境变量 local/production
     */
    frontendBuild(env) {
        if (env === 'local') {
            FEBuildDev();
        } else if (env === 'production') {
            FEBuildProd();
        }
    },

    /**
     * 启动 elpis —— 内核已是 Nest（Part2 起淘汰了 Koa）。
     *
     * 业务仓 server.js 只需要：
     *   const { serverStart } = require('elpis');
     *   serverStart({ name: 'xxx', homePage: '/' });
     *
     * 已移除的导出（Part2 起不再提供）：
     *   Controller.Base / Service.Base —— 那是 Koa 时代的基类工厂。
     *   Nest 里基类由框架包直接提供：
     *     const { BaseController } = require('elpis/dist/common/base/base.controller');
     *   业务控制器 `extends BaseController` 即可，不再需要工厂函数。
     *
     * 为什么 require 写在函数体内（懒加载）而不是文件顶部：
     *   本文件还会被 `npm run build:prod` 用到 —— 那是
     *   `node -e "require('./index.js').frontendBuild('production')"`，
     *   只做前端构建、跑之前**不会**先 tsc 编译。若顶部就 require('./dist/main')，
     *   在没有 dist/ 的干净检出里 frontendBuild 会直接崩，等于把前端构建
     *   拖去依赖服务端编译产物。放到 serverStart 内部，就只在真正启动时才需要 dist。
     *
     * 副作用（必须知道）：Koa 版 start() 是同步返回 app 实例，
     *   bootstrap 是 async，所以 serverStart 现在返回 **Promise**。
     *   现有 demo 的 server.js 不接收返回值，因此不受影响。
     */
    serverStart(options = {}) {
        const { bootstrap } = require('./dist/main');
        return bootstrap(options);
    },

    /**
     * 评测断言库（T11）。
     *
     * demo 的跑批脚本：`const { assertions } = require('elpis');`
     * 用 getter 懒加载，理由与 serverStart 相同：
     *   index.js 也会被 frontendBuild 单独 require，而干净检出里没有 dist/，
     *   顶部 require 会把「前端构建」拖去依赖服务端编译产物。
     */
    get assertions() {
        return require('./dist/ai/eval/assertions');
    }
};

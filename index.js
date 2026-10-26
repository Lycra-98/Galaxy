// 引入 eplis-core
const ElpisCore = require('./elpis-core');
// 引入前端工程化构建方法
// 已从 app/webpack 切到 app/vite。
// 对外契约不变：frontendBuild(env) 的签名与取值（'local' / 'production'）保持原样，
// 这里只允许 require 路径变化。
const FEBuildDev = require('./app/vite/dev.js');
const FEBuildProd = require('./app/vite/prod.js');

module.exports = {
    /**
     * 服务端基础
     */
    Controller: {
        Base: require('./app/controller/base.js')
    },
    Service: {
        Base: require('./app/service/base.js')
    },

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
     * 启动 elpis
     * @params options 项目配置，透传到 elpis-core
     */
    serverStart(options = {}) {
        const app = ElpisCore.start(options);
        return app;
    }
}

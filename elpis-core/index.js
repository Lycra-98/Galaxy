const Koa = require('koa');
const path = require('path');
const { sep } = path;
const env = require('./env');

const configLoader = require('./loader/config');
const extendLoader = require('./loader/extend');
const middlewareLoader = require('./loader/middleware');
const controllerLoader = require('./loader/controller');
const serviceLoader = require('./loader/service');
const routerSchemaLoader = require('./loader/router-schema');
const routerLoader = require('./loader/router');

module.exports = {
    /* 
    *启动项目
    *@parmas options 项目配置
        options = {
            name // 项目名称
            homePage // 项目首页
        }
    */
    start(options = {}) {
        // koa 实例
        const app = new Koa();

        // 应用配置
        app.options = options;

        // 基础路径
        app.baseDir = process.cwd();

        // 业务路径
        app.businessPath = path.resolve(app.baseDir, `.${sep}app`);

        // 初始化环境配置
        app.env = env(app);
        console.log(`-- [start] env: ${app.env.get()} --`);

        // 加载 config
        configLoader(app);
        console.log(`-- [start] load config done --`);

        // 加载 extend
        extendLoader(app);
        console.log(`-- [start] load extend done --`);

        // 加载 middleware
        middlewareLoader(app);
        console.log(`-- [start] load middleware done --`);

        // 加载 controller
        controllerLoader(app);
        console.log(`-- [start] load controller done --`);

        // 加载 service
        serviceLoader(app);
        console.log(`-- [start] load service done --`);

        // 加载 routerSchema
        routerSchemaLoader(app);
        console.log(`-- [start] load routerSchema done --`);

        // 注册全局中间件
        try {
            require(`${app.businessPath}${sep}middleware.js`)(app);
            console.log(`-- [start] load global middleware done --`)
        } catch (error) {
            console.log('[exception] there is no global middleware file')
        }

        // 注册路由
        routerLoader(app);
        console.log(`-- [start] load router done --`);

        // 启动服务
        try {
            const port = process.env.PORT || 8080;
            const host = process.env.IP || '0.0.0.0';
            app.listen(port, host);
            console.log(`Server running at http://${host}:${port}/`);
        } catch (error) {
            console.error(error);
        }

        // 必须返回 Koa 实例：index.js 的 serverStart() 要把它交回给业务仓
        return app;
    }
}
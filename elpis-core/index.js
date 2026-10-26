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
        // ① 框架自己的中间件：必须加载（静态资源 / 模板引擎 / bodyParser / 四个校验中间件都在这里）
        //    用 __dirname 定位，不能依赖 cwd —— 独立业务仓里没有这个文件
        const elpisMiddlewarePath = path.resolve(__dirname, `..${sep}app${sep}middleware.js`);
        require(elpisMiddlewarePath)(app);
        console.log(`-- [start] load global elpis middleware done --`);

        // ② 业务仓的中间件：可选，业务可以再追加自己的中间件
        //    守卫：如果业务仓就是框架仓本身（cwd == 框架根），两者是同一个文件，
        //          再挂一遍会出现 bodyParser/nunjucks 重复挂载，所以跳过
        const businessMiddlewarePath = path.resolve(app.businessPath, `middleware.js`);
        if (businessMiddlewarePath === elpisMiddlewarePath) {
            console.log('-- [start] business middleware === elpis middleware, skipped --');
        } else {
            try {
                require(businessMiddlewarePath)(app);
                console.log(`-- [start] load global business middleware done --`);
            } catch (error) {
                console.log('[exception] there is no global business middleware file.');
            }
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
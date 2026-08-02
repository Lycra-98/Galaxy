const path = require('path');
module.exports = (app) => {
    // 配置静态根目录
    const koaStatic = require('koa-static');
    app.use(koaStatic(path.join(process.cwd(), './app/public')));

    const koaNunjucks = require('koa-nunjucks-2');
    // 模版渲染引擎
    app.use(koaNunjucks({
        ext: 'tpl',
        path: path.join(process.cwd(), './app/public'),
        nunjucksConfig: {
            noCache: true,
            trimBlocks: true
        }
    }));
}
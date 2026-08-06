const KoaRouter = require('koa-router');
const glob = require('glob');
const path = require('path');
const { sep } = path;

/**
 * router loader
 * @param {object} app koa示例
 * 
 *  解析所有app/router/下所有js文件，加载到KoaRouter下
 */

module.exports = (app) => {
    // 找到路由文件路径
    const routerPath = path.resolve(app.businessPath, `.${sep}router`);

    // 实例化KoaRouter
    const router = new KoaRouter();

    // 注册所有路由
    const fileList = glob.sync(path.resolve(routerPath, `.${sep}**${sep}**.js`), { windowsPathsNoEscape: true });
    fileList.forEach(file => {

        require(path.resolve(file))(app, router);
    })

    // 路由兜底(健壮性)
    router.get('(.*)', async (ctx, next) => {
        ctx.status = 302; // 临时重定向
        ctx.redirect(`${app?.options?.homePage ?? '/'}`);
    })

    // 路由注册到app上
    app.use(router.routes());
    app.use(router.allowedMethods());
}

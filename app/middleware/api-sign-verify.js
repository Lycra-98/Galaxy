const md5 = require('md5');
/**
 * API签名合法性校验
 * @param {*} app 
 */
module.exports = (app) => {
    return async (ctx, next) => {
        // 只对API请求对签名校验，同时约定接口都需要是api开头
        if (ctx.path.indexOf('/api') < 0) {
            return await next();
        }

        const { path, method } = ctx;
        const { headers } = ctx.request;
        const { s_sign: sSgin, s_t: st } = headers;

        // 必须与前端 app/pages/common/curl.js 里的 signKey 完全一致（当前沿用 part1 的密钥）
        const signKey = 'klx05hb3n1c9ujp8uhxbs2ikkiowp212';
        const signature = md5(`${signKey}_${st}`);
        app.logger.info(`[${method} ${path} signature: ${signature}]`);

        if (!sSgin || !st || signature !== sSgin.toLowerCase() || Date.now() - st > 60000) {
            ctx.status = 200;
            ctx.body = {
                success: false,
                message: 'signature not correct or api timeout',
                code: 445
            }
            return;
        }

        await next();
    }
}
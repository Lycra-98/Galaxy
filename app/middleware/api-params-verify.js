const Ajv = require('ajv');
const ajv = new Ajv();
/**
 * api参数校验
 */
module.exports = (app) => {
    return async (ctx, next) => {
        const $schema = "http://json-schema.org/draft-07/schema#";
        // 只对API请求对签名校验，同时约定接口都需要是api开头
        if (ctx.path.indexOf('/api') < 0) {
            return await next();
        }
        // 获取请求参数
        const { body, query, headers } = ctx.request;
        const { path, method, params } = ctx;

        app.logger.info(`[${method} ${path} body: ${JSON.stringify(body)}]`);
        app.logger.info(`[${method} ${path} query: ${JSON.stringify(query)}]`);
        app.logger.info(`[${method} ${path} params: ${JSON.stringify(params)}]`);
        app.logger.info(`[${method} ${path} headers: ${JSON.stringify(headers)}]`);

        const schema = app.routerSchema[path]?.[method.toLowerCase()];

        if (!schema) { // 卫语
            return await next();
        }

        let vaild = true;

        // ajv校验器
        let validate;

        // 校验headers
        if (vaild && headers && schema.headers) {
            schema.headers.$schema = $schema;
            validate = ajv.compile(schema.headers);
            vaild = validate(headers);
        }

        // 校验body
        if (vaild && body && schema.body) {
            schema.body.$schema = $schema;
            validate = ajv.compile(schema.body);
            vaild = validate(body);
        }

        // 校验query
        if (vaild && query && schema.query) {
            schema.query.$schema = $schema;
            validate = ajv.compile(schema.query);
            vaild = validate(query);
        }

        // 校验params
        if (vaild && params && schema.params) {
            schema.params.$schema = $schema;
            validate = ajv.compile(schema.params);
            vaild = validate(params);
        }
        
        if (!vaild) {
            ctx.status = 200;
            ctx.body = {
                success: false,
                message: `request validate fail: ${ajv.errorsText(validate.errors)}`,
                code: 442
            }
            return;
        }

        await next();
    }
}
module.exports = (app) => class BaseController {
    /**
     * controller基类
     * 统一共享的属性和方法
     */
    constructor() {
        this.app = app;
        this.config = app.config;
    }

    /**
     * API处理成功时统一返回结构
     * @params {object} ctx 上下文
     * @params {object} data 响应数据
     * @params {object} metadata 附加数据
     */
    success(ctx, data = {}, metadata = {}) {
        ctx.status = 200;
        ctx.body = {
            success: true,
            data,
            metadata: {}
        }
    }

    /**
     * API处理失败时统一返回结构
     * @params {object} ctx 上下文
     * @params {object} message 错误信息
     * @params {object} code 错误码
     */
    fail(ctx, message, code) {
        ctx.body = {
            success: false,
            message,
            code
        }
        
    }
}
module.exports = (app) => {
    return class ViewController {
        /**
         * 渲染页面
         * @param {object} ctx 上下文 
         */
        async renderPage(ctx) {
            const { query, params } = ctx.request;
            app.logger.info(`[ViewController] query: ${JSON.stringify(query)}`);
            app.logger.info(`[ViewController] params: ${JSON.stringify(params)}`);

            await ctx.render(`dist/entry.${ctx.params.page}`, {
                // proj_key 必须注入模板：前端 window.projKey 靠它，
                // 缺了会让 /api/proj/* 的请求拿不到 proj_key 头，直接 446
                projKey: ctx.query?.proj_key,
                name: app.options?.name,
                env: app.env.get(),
                options: JSON.stringify(app.options),
            });
        }
    }
}

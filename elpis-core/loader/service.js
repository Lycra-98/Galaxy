const glob = require('glob');
const path = require('path');
const { sep } = path;

/**
 * service loader
 * @param {obejct} app Koa 实例
 * 
 * 加载所有 service，可通过'app.service.${目录}.${文件}'访问
 * 
    例子:
    app/service
        |
        | ———— custom-module
        |         |
        |         | ———— custom-controller.js
     => app.service.customModule.customService
 */
module.exports = (app) => {
    // 读取app/service//**/**.js下所有的文件
    const servicePath = path.resolve(app.businessPath, `.${sep}service`);
    const fileList = glob.sync(path.resolve(servicePath, `.${sep}**${sep}**.js`), { windowsPathsNoEscape: true });

    //  遍历所有文件目录，把内容加载到 app.services下
    const service = {};
    fileList.forEach((file) => {
        // 提取文件名称
        let name = path.resolve(file);
        // 截取路径 app/service/custom-module/custom-service.js => custom-module/custom-service
        name = name.substring(name.lastIndexOf(`service${sep}`) + `service${sep}`.length, name.lastIndexOf('.'));

        // 把'-'统一改为驼峰命名，custom-module/custom-service => customModule.customService
        name = name.replace(/[_-][a-z]/ig, (s) => s.substring(1).toUpperCase());

        // 挂载service到内存app对象中
        let tempService = service;
        const names = name.split(sep);
        for (let i = 0, len = names.length; i < len; i++) {
            if (i === len - 1) { // 文件
                const ServiceModule = require(path.resolve(file))(app);
                tempService[names[i]] = new ServiceModule();
            } else { // 文件夹
                if (!tempService[names[i]]) { // { a: {}} {a: {b: {}}}可以直接a.b.c调用
                    tempService[names[i]] = {};
                }
                tempService = tempService[names[i]];
            }
        }
    });
    app.service = service;
}

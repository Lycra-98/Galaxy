const glob = require('glob');
const path = require('path');
const { sep } = path;

/**
 * controller loader
 * @param {obejct} app Koa 实例
 * 
 * 加载所有 controller，可通过'app.controllers.${目录}.${文件}'访问
 * 
    例子:
    app/controller
        |
        | ———— custom-module
        |         |
        |         | ———— custom-controller.js
     => app.controllers.customModule.customcontroller
 */
module.exports = (app) => {
    // 读取app/controller//**/**.js下所有的文件
    const controllerPath = path.resolve(app.businessPath, `.${sep}controller`);
    const fileList = glob.sync(path.resolve(controllerPath, `.${sep}**${sep}**.js`), { windowsPathsNoEscape: true });

    //  遍历所有文件目录，把内容加载到 app.controllers下
    const controller = {};
    fileList.forEach((file) => {
        // 提取文件名称
        let name = path.resolve(file);
        // 截取路径 app/controller/custom-module/custom-controller.js => custom-module/custom-controller
        name = name.substring(name.lastIndexOf(`controller${sep}`) + `controller${sep}`.length, name.lastIndexOf('.'));

        // 把'-'统一改为驼峰命名，custom-module/custom-controller => customModule.customController
        name = name.replace(/[_-][a-z]/ig, (s) => s.substring(1).toUpperCase());

        // 挂载controller到内存app对象中
        let tempController = controller;
        const names = name.split(sep);
        for (let i = 0, len = names.length; i < len; i++) {
            if (i === len - 1) { // 文件
                const ControllerModule = require(path.resolve(file))(app);
                tempController[names[i]] = new ControllerModule();
            } else { // 文件夹
                if (!tempController[names[i]]) { // { a: {}} {a: {b: {}}}可以直接a.b.c调用
                    tempController[names[i]] = {};
                }
                tempController = tempController[names[i]];
            }
        }
    });
    app.controller = controller;
}

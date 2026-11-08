import type { BuiltinToolFactory } from '../tool.interface';
import serviceInvokeTool from './service-invoke.tool';

/**
 * 内置工具清单。
 *
 * 加一把内置工具的步骤（就两步）：
 *   ① 在 builtin/ 下新建 `*.tool.ts`，**默认导出** BuiltinToolFactory；
 *      声明（name / description / inputSchema / source）与 execute 写在同一个文件里。
 *   ② 在下面数组里加一行。
 *
 * 为什么用数组而不是自动扫描 builtin/ 目录：
 *   内置工具是框架自有代码，数量少、必须可控 —— 显式列出来，
 *   谁引进了什么一目了然。业务侧才有「扫描注册」的需要（skills / agents）。
 */
export const builtinTools: BuiltinToolFactory[] = [serviceInvokeTool];

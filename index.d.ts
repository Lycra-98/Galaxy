/**
 * 包根类型出口。
 *
 * 运行时实现仍在 index.js（CommonJS），这里只补类型：
 * 宿主 `import elpis from 'elpis'` 时能看到 frontendBuild / serverStart。
 */
export declare function frontendBuild(env: string): void;

export declare function serverStart(
  options?: Record<string, unknown>,
): Promise<unknown>;

export * from './dist/nest-public';

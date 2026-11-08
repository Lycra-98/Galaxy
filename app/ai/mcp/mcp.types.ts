/**
 * MCP（Model Context Protocol）相关类型。
 *
 * 配置形状与 ai.llm 同构：都在业务配置的 ai 段下，只读合并后的 ConfigService。
 *
 * 两种传输，二选一：
 *   command  → stdio：框架把外部进程拉起来，用**换行分隔的 JSON-RPC** 通信
 *   url      → HTTP ：连一个**已经在跑**的远程 MCP 服务，POST JSON-RPC
 *
 * 为什么一个 server 只能二选一：
 *   「有 command 又给 url」意味着两套连接方式并存，框架不该猜哪个优先 ——
 *   猜错的表现是"连上了但没有工具"，比直接报错难查得多。
 */

/** MCP 服务声明。 */
export interface McpServerConfig {
  /** 服务名，只用于日志与排查（不参与协议）。 */
  name: string;

  /** 单次请求超时（毫秒），缺省 15s。 */
  timeoutMs?: number;

  // ── stdio：本地拉起 ──
  /** 可执行命令。与 url 二选一。 */
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  /** 子进程工作目录；缺省用业务仓根（process.cwd()）。 */
  cwd?: string;

  // ── HTTP：连已有服务 ──
  /** 远程 MCP 端点。与 command 二选一，给了它**不会** spawn 任何进程。 */
  url?: string;
  /** 远程请求附带的头（鉴权等）。 */
  headers?: Record<string, string>;
}

/** ai.mcp 整段配置。 */
export interface McpConfig {
  /** 总开关；缺省视为关闭。 */
  enabled?: boolean;
  servers: McpServerConfig[];
}

/** tools/list 返回的单项（只取本层要用的字段）。 */
export interface McpToolDescriptor {
  name: string;
  description?: string;
  /** JSON Schema；不同 server 可能给 inputSchema 或 input_schema。 */
  inputSchema?: Record<string, unknown>;
  input_schema?: Record<string, unknown>;
}

/** JSON-RPC 2.0 请求（带 id 即为请求，不带即通知）。 */
export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: number;
  method: string;
  params?: unknown;
}

/** JSON-RPC 2.0 响应。 */
export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id?: number | string | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

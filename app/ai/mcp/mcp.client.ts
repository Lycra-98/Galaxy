import { Logger } from '@nestjs/common';
import { spawn } from 'child_process';
import path from 'path';
import type { ChildProcessWithoutNullStreams } from 'child_process';
import { createRequire } from 'module';
import type {
  JsonRpcRequest,
  JsonRpcResponse,
  McpServerConfig,
  McpToolDescriptor,
} from './mcp.types';

const runtimeRequire = createRequire(__filename);

/** MCP 协议版本。2025-03-26 是本项目对齐的版本。 */
const PROTOCOL_VERSION = '2025-03-26';

const DEFAULT_TIMEOUT_MS = 15_000;

/** 一条待响应的请求。 */
interface Pending {
  resolve(value: unknown): void;
  reject(error: Error): void;
  timer: NodeJS.Timeout;
}

/** tools/call 的返回（只取本层要用的字段）。 */
interface ToolCallResult {
  content?: Array<{ type?: string; text?: string }>;
  isError?: boolean;
}

/**
 * McpClient —— 一个 MCP server 的连接。
 *
 * 两种传输在这里分流，但**协议层只有一套**：
 *   连接（initialize + notifications/initialized）→ listTools → callTool
 *   用的是同一批 JSON-RPC 方法名，不分「stdio 版 API / HTTP 版 API」。
 *
 * stdio 传输：**换行分隔 JSON**（一行一条消息，write 末尾加 \n）。
 *   这是 MCP 的 stdio 规范；不要用 Content-Length 帧（那是 LSP 的写法，
 *   MCP 的 stdio 不认，会一直等不到响应）。
 *
 * HTTP 传输：POST JSON-RPC，Accept 同时要 json 与 event-stream
 *   （Streamable HTTP 下服务端可能直接回 JSON，也可能回 SSE）。
 *   initialize 若回 mcp-session-id，后续请求必须带上。
 *   关闭时**只**丢弃本地连接状态 —— 远端服务不是我们拉起来的，不能去"杀"它。
 */
export class McpClient {
  /**
   * 子进程的 stderr 与异常输出走框架日志通道（而不是裸 console）：
   * 这样生产环境会落进 logs/application.log，排查"server 为什么没工具"时能查。
   */
  private readonly logger = new Logger('McpClient');

  private readonly transport: 'stdio' | 'http';

  /**
   * 是否通过 shell 启动子进程（仅 Windows 需要，见 shouldUseShell）。
   */
  private readonly useShell: boolean;

  private child: ChildProcessWithoutNullStreams | null = null;

  /** stdio 的行缓冲：TCP/管道会给半行，必须自己拼。 */
  private stdoutBuffer = '';

  private nextId = 1;

  private readonly pending = new Map<number, Pending>();

  /** HTTP 传输的会话 id（initialize 响应头下发）。 */
  private sessionId: string | null = null;

  private closed = false;

  constructor(private readonly server: McpServerConfig) {
    this.transport = server.command ? 'stdio' : 'http';
    this.useShell = shouldUseShell(server.command);
  }

  get name(): string {
    return this.server.name;
  }

  /** 'stdio' | 'http'，供日志与列表展示。 */
  get transportKind(): 'stdio' | 'http' {
    return this.transport;
  }

  /** 建连 + 握手。失败抛可读 Error（上层当「这个 server 不可用」处理）。 */
  async connect(): Promise<void> {
    if (this.transport === 'stdio') {
      await this.spawnChild();
    }

    await this.request('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      // 我们不需要 server 反向调用宿主的能力，给空对象即可
      capabilities: {},
      clientInfo: { name: 'elpis', version: packageVersion() },
    });

    // 握手第二步：通知（**无 id**）。漏了它有些 server 会一直判定未就绪
    await this.notify('notifications/initialized', {});
  }

  /** tools/list → 工具声明列表。 */
  async listTools(): Promise<McpToolDescriptor[]> {
    const result = (await this.request('tools/list', {})) as {
      tools?: McpToolDescriptor[];
    };

    return Array.isArray(result?.tools) ? result.tools : [];
  }

  /**
   * tools/call。
   *
   * isError=true 时抛错而不是原样返回：
   *   Executor 会把「抛错」写成 observation 的 error 字段，
   *   模型下一轮就能看到失败原因并换参数重试；原样返回会让它以为调成功了。
   */
  async callTool(name: string, args: unknown): Promise<unknown> {
    const result = (await this.request('tools/call', {
      name,
      arguments: args ?? {},
    })) as ToolCallResult;

    if (result?.isError === true) {
      throw new Error(
        `MCP 工具 "${name}" 返回错误：${textOf(result) || '(无错误内容)'}`,
      );
    }

    return result;
  }

  /**
   * 关闭连接。
   *
   * stdio：杀掉我们拉起来的子进程（不杀就会留下僵尸进程）。
   * HTTP ：只清本地状态，**不发任何"关闭"请求、也不碰远端**。
   */
  async close(): Promise<void> {
    if (this.closed) {
      return;
    }

    this.closed = true;
    this.failAll(new Error(`MCP server "${this.server.name}" 连接已关闭`));

    if (this.child) {
      const child = this.child;
      this.child = null;

      /**
       * Windows + shell 模式下，child 是 cmd.exe 这层壳：
       * 只 kill 它，npx 再拉起的那个 node 会活下来变成孤儿进程。
       * 所以用 taskkill /T 连整棵进程树一起结束。
       * 其它平台（或直接 spawn exe）照旧 SIGTERM。
       */
      if (this.useShell && process.platform === 'win32' && child.pid) {
        try {
          spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
            stdio: 'ignore',
          });
        } catch {
          // taskkill 不可用就退回普通 kill
        }
      }

      // 子进程可能已经退出，kill 会抛 ESRCH，忽略即可
      try {
        child.kill('SIGTERM');
      } catch {
        // 忽略
      }
    }

    this.sessionId = null;
  }

  // ── stdio ─────────────────────────────────────────────────────────────

  private async spawnChild(): Promise<void> {
    const command = this.server.command as string;

    const args = this.server.args ?? [];

    const spawnOptions = {
      cwd: this.server.cwd ?? process.cwd(),
      env: { ...process.env, ...(this.server.env ?? {}) },
      stdio: ['pipe', 'pipe', 'pipe'] as ['pipe', 'pipe', 'pipe'],
    };

    /**
     * 两种启动方式，不能混：
     *   · 经 shell（Windows 的 npx/npm 这类 .cmd shim）：
     *     必须把命令与参数拼成**一整条命令行字符串**再交给 shell。
     *     写成 spawn(cmd, args, { shell: true }) 在 Node 24 会报 DEP0190
     *     （args 不会被转义、只做拼接，属安全隐患），每次启动刷一条警告。
     *   · 不经 shell：正常 spawn(cmd, args)，参数逐个传递，无转义问题。
     */
    const child = this.useShell
      ? spawn(toCommandLine(command, args), { ...spawnOptions, shell: true })
      : spawn(command, args, spawnOptions);

    this.child = child;

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => this.consumeStdout(chunk));

    // stderr 只当日志：MCP 的协议消息只走 stdout
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      const text = String(chunk).trimEnd();
      if (text !== '') {
        // server 往 stderr 打的横幅（"running on stdio" 之类）属于信息，不是告警；
        // 用 log 级，避免正常启动时满屏 WARN 让人误以为出问题
        this.logger.log(`[${this.server.name}] ${text}`);
      }
    });

    child.on('error', (error) => {
      this.failAll(
        new Error(`MCP server "${this.server.name}" 启动失败：${error.message}`),
      );
    });

    child.on('exit', (code, signal) => {
      this.failAll(
        new Error(
          `MCP server "${this.server.name}" 已退出（code=${String(
            code,
          )}，signal=${String(signal)}）`,
        ),
      );
    });

    await new Promise<void>((resolve, reject) => {
      child.once('spawn', () => resolve());
      child.once('error', (error) =>
        reject(
          new Error(
            `MCP server "${this.server.name}" 启动失败：${error.message}`,
          ),
        ),
      );
    });
  }

  /** 按行切分 stdout，逐行当 JSON-RPC 消息处理。 */
  private consumeStdout(chunk: string): void {
    this.stdoutBuffer += chunk;

    let index = this.stdoutBuffer.indexOf('\n');
    while (index >= 0) {
      const line = this.stdoutBuffer.slice(0, index).replace(/\r$/, '');
      this.stdoutBuffer = this.stdoutBuffer.slice(index + 1);

      if (line.trim() !== '') {
        this.handleLine(line);
      }

      index = this.stdoutBuffer.indexOf('\n');
    }
  }

  private handleLine(line: string): void {
    let message: JsonRpcResponse | JsonRpcRequest;

    try {
      message = JSON.parse(line) as JsonRpcResponse | JsonRpcRequest;
    } catch {
      // server 的杂项输出（例如启动横幅）不该让整个连接失败
      this.logger.warn(`[${this.server.name}] 非 JSON 输出：${line.slice(0, 200)}`);
      return;
    }

    // 带 id 的是响应；不带 id 且带 method 的是 server 发来的通知/请求，本层忽略
    if (typeof message.id !== 'number' && typeof message.id !== 'string') {
      return;
    }

    const pending = this.pending.get(Number(message.id));
    if (!pending) {
      return;
    }

    this.pending.delete(Number(message.id));
    clearTimeout(pending.timer);

    const response = message as JsonRpcResponse;

    if (response.error) {
      pending.reject(
        new Error(
          `MCP 错误 ${response.error.code}: ${response.error.message}`,
        ),
      );
      return;
    }

    pending.resolve(response.result);
  }

  // ── HTTP ──────────────────────────────────────────────────────────────

  private async postHttp(payload: JsonRpcRequest): Promise<Response> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      // Streamable HTTP：同时接受普通 JSON 与 SSE
      Accept: 'application/json, text/event-stream',
      ...(this.sessionId ? { 'mcp-session-id': this.sessionId } : {}),
      ...(this.server.headers ?? {}),
    };

    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      this.server.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );

    try {
      const response = await fetch(this.server.url as string, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      // 会话 id 在响应头里，后续请求必须回传
      const sessionId = response.headers.get('mcp-session-id');
      if (sessionId) {
        this.sessionId = sessionId;
      }

      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new Error(
          `MCP HTTP ${response.status}：${detail.slice(0, 200) || '(空响应体)'}`,
        );
      }

      return response;
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new Error(
          `MCP server "${this.server.name}" 请求超时（${
            this.server.timeoutMs ?? DEFAULT_TIMEOUT_MS
          }ms）`,
        );
      }
      throw error instanceof Error ? error : new Error(String(error));
    } finally {
      clearTimeout(timer);
    }
  }

  /** 从响应里取出与 id 匹配的 JSON-RPC 结果（JSON 或 SSE 两种）。 */
  private async readResult(response: Response, id: number): Promise<unknown> {
    const contentType = response.headers.get('content-type') ?? '';

    if (!contentType.includes('text/event-stream')) {
      const body = (await response.json()) as JsonRpcResponse;
      return unwrap(body, this.server.name);
    }

    if (!response.body) {
      throw new Error(`MCP server "${this.server.name}" 的 SSE 响应没有 body`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) {
          break;
        }

        buffer += decoder.decode(value, { stream: true });

        let boundary = buffer.indexOf('\n\n');
        while (boundary >= 0) {
          const event = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          boundary = buffer.indexOf('\n\n');

          const data = event
            .split(/\r?\n/)
            .filter((line) => line.startsWith('data:'))
            .map((line) => line.slice('data:'.length).trim())
            .join('\n');

          if (data === '' || data === '[DONE]') {
            continue;
          }

          let message: JsonRpcResponse;
          try {
            message = JSON.parse(data) as JsonRpcResponse;
          } catch {
            continue;
          }

          // SSE 里可能混着服务端的通知，只认 id 对得上的那条
          if (Number(message.id) === id) {
            return unwrap(message, this.server.name);
          }
        }
      }
    } finally {
      reader.releaseLock();
    }

    throw new Error(`MCP server "${this.server.name}" 的 SSE 流已结束但没有响应`);
  }

  // ── 统一请求层 ────────────────────────────────────────────────────────

  private async request(method: string, params?: unknown): Promise<unknown> {
    if (this.closed) {
      throw new Error(`MCP server "${this.server.name}" 连接已关闭`);
    }

    const id = this.nextId;
    this.nextId += 1;

    const payload: JsonRpcRequest = { jsonrpc: '2.0', id, method, params };

    if (this.transport === 'http') {
      const response = await this.postHttp(payload);
      return this.readResult(response, id);
    }

    return this.sendStdio(id, payload);
  }

  private sendStdio(id: number, payload: JsonRpcRequest): Promise<unknown> {
    if (!this.child) {
      throw new Error(`MCP server "${this.server.name}" 子进程不可用`);
    }

    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(
          new Error(
            `MCP server "${this.server.name}" 请求超时（${
              this.server.timeoutMs ?? DEFAULT_TIMEOUT_MS
            }ms）`,
          ),
        );
      }, this.server.timeoutMs ?? DEFAULT_TIMEOUT_MS);

      this.pending.set(id, { resolve, reject, timer });

      try {
        // 换行分隔：一条消息一行
        this.child?.stdin.write(`${JSON.stringify(payload)}\n`);
      } catch (error) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  /** 通知（无 id，不等待响应）。 */
  private async notify(method: string, params?: unknown): Promise<void> {
    const payload: JsonRpcRequest = { jsonrpc: '2.0', method, params };

    if (this.transport === 'stdio') {
      this.child?.stdin.write(`${JSON.stringify(payload)}\n`);
      return;
    }

    // HTTP 下通知可能回 202/空体，不解析结果，只保证发出去
    const response = await this.postHttp(payload);
    await response.text().catch(() => '');
  }

  /** 让所有在等的请求立刻失败（子进程退出 / 连接关闭时）。 */
  private failAll(error: Error): void {
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
      this.pending.delete(id);
    }
  }
}

/**
 * Windows 上要不要经 shell 启动？
 *
 * 背景（三条都实测过）：
 *   spawn('npx', …)        → ENOENT        —— PATH 里没有叫 npx 的可执行文件
 *   spawn('npx.cmd', …)    → EINVAL        —— Node 20+ 出于安全禁止无 shell 直跑 .cmd/.bat
 *   经 shell 启动           → 正常          —— 由 cmd.exe 解析 shim
 *
 * 判定规则（只在 win32 生效，其它平台一律 false）：
 *   · 以 .cmd / .bat 结尾            → 必须 shell（Node 的硬限制）
 *   · 绝对路径（C:\…\node.exe）      → 直接 spawn
 *   · 其余没有扩展名的（npx/npm/node）→ 交给 shell 解析
 */
function shouldUseShell(command: string | undefined): boolean {
  if (!command || process.platform !== 'win32') {
    return false;
  }

  if (/\.(cmd|bat)$/i.test(command)) {
    return true;
  }

  if (path.isAbsolute(command)) {
    return false;
  }

  return !/\.[A-Za-z0-9]+$/.test(command);
}

/**
 * 把命令与参数拼成一条命令行字符串（仅 shell 模式用）。
 *
 * 为什么要自己拼：经 shell 启动时，Node 只做字符串拼接、不转义参数，
 * 官方已在 Node 24 标记为弃用（DEP0190）。我们自己拼并做最小转义，
 * 至少保证含空格或引号的参数（例如带空格的工作目录路径）不被拆开。
 *
 * Windows 下用双引号包裹；参数里的双引号按 cmd 习惯转义为 \"。
 */
function toCommandLine(command: string, args: string[]): string {
  const quote = (value: string): string =>
    /[\s"]/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value;

  return [command, ...args].map(quote).join(' ');
}

/** 解包 JSON-RPC 响应；带 error 就抛。 */
function unwrap(message: JsonRpcResponse, serverName: string): unknown {
  if (message?.error) {
    throw new Error(
      `MCP server "${serverName}" 返回错误 ${message.error.code}: ${message.error.message}`,
    );
  }

  return message?.result;
}

/** MCP 返回的 content 数组里把文本拼起来（只用于错误信息）。 */
function textOf(result: ToolCallResult): string {
  if (!Array.isArray(result?.content)) {
    return '';
  }

  return result.content
    .filter((item) => item?.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text as string)
    .join('\n');
}

/** 框架版本号，塞进 clientInfo（读不到就退回 'unknown'）。 */
function packageVersion(): string {
  try {
    const pkg = runtimeRequire('../../../package.json') as { version?: string };
    return pkg?.version ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

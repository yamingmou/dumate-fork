/**
 * DuMate 本地 API 客户端
 *
 * 复用产品自己的 HTTP 接口，而不是直接写数据库。
 * 这样落库形态天然正确——因为跑的是官方自己的代码。
 *
 * 跨平台：路径按 OS 约定解析，端口从产品自己的启动日志里读，不依赖 lsof。
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

/** 产品名（Electron app 的 userData 目录名） */
const APP_DIR = 'qianfan-desktop-app';

/**
 * 按平台给出产品的 userData 根目录。
 *
 * Electron 的 app.getPath('userData') 各平台默认值：
 *   macOS   ~/Library/Application Support/<name>
 *   Windows %APPDATA%/<name>            (= C:\Users\<u>\AppData\Roaming\<name>)
 *   Linux   ~/.config/<name>
 */
function supportRoot() {
  const home = os.homedir();
  switch (process.platform) {
    case 'darwin':
      return path.join(home, 'Library', 'Application Support', APP_DIR);
    case 'win32':
      return path.join(
        process.env.APPDATA || path.join(home, 'AppData', 'Roaming'),
        APP_DIR
      );
    default:
      return path.join(
        process.env.XDG_CONFIG_HOME || path.join(home, '.config'),
        APP_DIR
      );
  }
}

const SUPPORT = supportRoot();
export const DATA_ROOT = path.join(SUPPORT, 'qianfan_desk_xdg');
export const LOG_DIR = path.join(SUPPORT, 'log');
const MAIN_LOG_DIR = path.join(LOG_DIR, 'desktop-main');

/** 找到当前账号目录（32 位 hex 命名） */
export function findAccountDirs() {
  if (!fs.existsSync(DATA_ROOT)) return [];
  return fs
    .readdirSync(DATA_ROOT, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^[0-9a-f]{32}$/.test(d.name))
    .map((d) => path.join(DATA_ROOT, d.name));
}

/** 从文本里取最后一个匹配 */
/**
 * 流式扫描日志，对每组正则取「最后一次匹配」。
 *
 * 为什么不用「只读尾部」：日志行出现的位置跟文件大小无关 ——
 * 只在启动时写一次的、或者很久没用之后才写的，都可能被推到大文件前半部分。
 * 按固定字节数读尾部，等于赌它刚好在后面，赌输就报错。
 *
 * 分块读避免把几十 MB 的文件整个吃进内存。
 */
function scanLogForPatterns(file, patterns) {
  const CHUNK = 1 << 20; // 1MB
  const last = {};
  const carryBy = patterns.map(() => '');

  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    let pos = 0;
    const buf = Buffer.alloc(CHUNK);

    const consume = (chunkText, flushTail) => {
      const lines = chunkText.split('\n');
      const tailLine = flushTail ? null : lines.pop() ?? '';
      const scan = flushTail ? lines.concat(chunkText && !chunkText.endsWith('\n') ? [chunkText] : []) : lines;
      for (const line of scan) {
        patterns.forEach(({ key, re }, i) => {
          re.lastIndex = 0;
          let m;
          while ((m = re.exec(line)) !== null) {
            last[key] = m[1];
          }
        });
      }
      return tailLine;
    };

    let carry = '';
    while (pos < size) {
      const n = fs.readSync(fd, buf, 0, Math.min(CHUNK, size - pos), pos);
      if (n <= 0) break;
      pos += n;
      const text = carry + buf.toString('utf8', 0, n);
      carry = consume(text, false);
    }
    if (carry) consume(carry, true);

    return last;
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * 从 electron.log 里读后端端口。
 *
 * 产品启动时会写一行 `[Backend] Started on port <n>`，
 * 这是跨平台的，且比枚举端口更准（不受其他服务干扰）。
 *
 * ⚠️ 这行写在日志**开头**（启动时），随着日志增长会被推到很靠前的位置，
 * 所以不能只读文件尾部 —— 要流式扫一遍。日志可能几十 MB，用分块读避免爆内存。
 */
function scanLogForPort(file) {
  const CHUNK = 1 << 20; // 1MB
  const RE = /\[Backend\] Started on port (\d{4,5})/;
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    let pos = 0;
    let carry = '';
    let last = null;
    const buf = Buffer.alloc(CHUNK);
    while (pos < size) {
      const n = fs.readSync(fd, buf, 0, Math.min(CHUNK, size - pos), pos);
      if (n <= 0) break;
      pos += n;
      const text = carry + buf.toString('utf8', 0, n);
      // 逐行找，保留最后一条（重启会产生多行）
      const lines = text.split('\n');
      carry = lines.pop() ?? ''; // 末尾可能是半行，留给下一块
      for (const line of lines) {
        const m = RE.exec(line);
        if (m) last = Number(m[1]);
      }
    }
    if (carry) {
      const m = RE.exec(carry);
      if (m) last = Number(m[1]);
    }
    return last;
  } finally {
    fs.closeSync(fd);
  }
}

function detectBackendPort() {
  // electron.log 是最新的；轮转后 .1/.2 里可能还有更早的启动记录
  const candidates = ['electron.log', 'electron.log.1', 'electron.log.2'].map((n) =>
    path.join(LOG_DIR, n)
  );
  const found = [];
  for (const f of candidates) {
    if (!fs.existsSync(f)) continue;
    const p = scanLogForPort(f);
    if (p) found.push({ file: f, port: p, mtime: fs.statSync(f).mtimeMs });
  }
  if (!found.length) return null;
  // 取最近修改的那个文件里的最后一条
  found.sort((a, b) => b.mtime - a.mtime);
  return found[0].port;
}

/** 读取运行时信息 */
export async function discoverRuntime(accountDir) {
  const mainLog = path.join(MAIN_LOG_DIR, 'Main.log');
  if (!fs.existsSync(mainLog)) {
    throw new Error(
      `找不到日志：${mainLog}\n` +
        '请先启动 DuMate（百度搭子），并在里面发过一条消息。'
    );
  }

  // 一次扫描取全部字段。用流式而不是读尾部 ——
  // 这些行出现的位置取决于「上次发消息是什么时候」，可能是几十 MB 文件的前半段。
  const found = scanLogForPatterns(mainLog, [
    { key: 'credential', re: /X-Dumate-Inapp-Key:\[([a-f0-9]{64})\]/g },
    { key: 'workspaceId', re: /path=\/w\/(ws_[a-z0-9]+)\//g },
    { key: 'directory', re: /X-Opencode-Directory:\[([^\]]+)\]/g },
    { key: 'accountId', re: /X-Dumate-Account-Id:\[([^\]]+)\]/g },
    { key: 'deviceId', re: /X-Dumate-Device-Id:\[([^\]]+)\]/g },
  ]);

  const credential = found.credential ?? null;
  const workspaceId = found.workspaceId ?? null;
  const directory = found.directory ?? null;
  const accountId = found.accountId ?? null;
  const deviceId = found.deviceId ?? null;

  if (!credential) {
    throw new Error(
      '日志里没找到调用凭据。\n' +
        '原因通常是：DuMate 启动后还没发起过接口请求。\n' +
        '请先在搭子里打开任意会话、发一条消息，再重试。'
    );
  }
  if (!workspaceId) {
    throw new Error('日志里没找到 workspace。同样请先在搭子里发一条消息。');
  }

  const port = detectBackendPort();
  if (!port) {
    throw new Error(
      '读不到后端端口。\n' +
        `请在 ${path.join(LOG_DIR, 'electron.log')} 里确认有 "[Backend] Started on port" 这行。\n` +
        '若没有，重启一次 DuMate 再试。'
    );
  }

  return {
    inappKey: credential,
    workspaceId,
    port,
    directory: directory ? decodeURIComponent(directory) : null,
    accountId,
    deviceId,
    baseUrl: `http://127.0.0.1:${port}`,
  };
}

/** 发起一次带鉴权的本地请求 */
export async function api(rt, method, apiPath, body) {
  const url = `${rt.baseUrl}/w/${rt.workspaceId}/opencode${apiPath}`;
  const headers = {
    'X-Dumate-Inapp-Key': rt.inappKey,
    'Content-Type': 'application/json',
  };
  if (rt.accountId) headers['X-Dumate-Account-Id'] = rt.accountId;
  if (rt.deviceId) headers['X-Dumate-Device-Id'] = rt.deviceId;
  if (rt.directory)
    headers['X-Opencode-Directory'] = encodeURIComponent(rt.directory);

  const res = await fetch(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(
      `${method} ${apiPath} → HTTP ${res.status}\n${text.slice(0, 400)}`
    );
  }
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** 列出会话（根会话，不含已分叉出的子会话） */
export async function listSessions(rt, limit = 100) {
  const d = await api(rt, 'GET', `/session/list?limit=${limit}&isPinned=false`);
  if (Array.isArray(d)) return d;
  return d?.sessionList ?? [];
}

/** 读取单个会话详情 */
export async function getSession(rt, sessionId) {
  return api(rt, 'GET', `/session/${encodeURIComponent(sessionId)}`);
}

/** 读取会话消息（返回 [{info, parts}]） */
export async function listMessages(rt, sessionId, limit = 100) {
  const d = await api(
    rt,
    'GET',
    `/session/${encodeURIComponent(sessionId)}/message?limit=${limit}`
  );
  return Array.isArray(d) ? d : d?.messages ?? d?.items ?? [];
}

/**
 * 调用产品原生的 fork 接口。
 * 这是官方自己的实现，落库形态天然正确。
 */
export async function forkSession(rt, sessionId, cutoffMessageId) {
  return api(rt, 'POST', `/session/${encodeURIComponent(sessionId)}/fork`, {
    cutoffMessageID: cutoffMessageId,
  });
}

/** 健康检查 */
export async function health(rt) {
  const res = await fetch(`${rt.baseUrl}/health`, {
    headers: { 'X-Dumate-Inapp-Key': rt.inappKey },
    signal: AbortSignal.timeout(3000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { ok: true, raw: text.slice(0, 80) };
  }
}

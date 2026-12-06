#!/usr/bin/env node
/**
 * dumate-fork · 单文件版
 *
 * ⚠️ 自动生成，不要手改。
 *    改 bin/ 或 src/ 后重新跑：node scripts/build-dist.mjs
 *
 * 用法（不用 clone 整个仓库）：
 *   curl -fsSL https://raw.githubusercontent.com/yamingmou/dumate-fork/main/dist/dumate-fork.mjs -o dumate-fork.mjs
 *   node dumate-fork.mjs doctor
 */
const __VERSION__ = '0.5.2';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

// ═════ 以下来自 src/client.mjs ═════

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
const DATA_ROOT = path.join(SUPPORT, 'qianfan_desk_xdg');
const LOG_DIR = path.join(SUPPORT, 'log');
const MAIN_LOG_DIR = path.join(LOG_DIR, 'desktop-main');

/** 找到当前账号目录（32 位 hex 命名） */
function findAccountDirs() {
  if (!fs.existsSync(DATA_ROOT)) return [];
  return fs
    .readdirSync(DATA_ROOT, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^[0-9a-f]{32}$/.test(d.name))
    .map((d) => path.join(DATA_ROOT, d.name));
}

/** 从文本里取最后一个匹配 */
/**
 * 从日志尾部倒着读，为每组正则取「最后一次匹配」。
 *
 * 为什么从尾部读：
 *   这些行按请求写入，最后一次出现必然靠近尾部。实测本机 Main.log 36MB，
 *   四个字段全在距尾部 25KB 以内。全扫 36MB 只为取 25KB，日志涨到 500MB
 *   就要等 3.5 秒。
 *
 * 为什么不能只读固定窗口：
 *   早先只读尾部 800KB。日志跨过 800KB 后，若该行落在窗口外（比如隔一晚
 *   没用），就读不到 —— 这是真踩过的线上 bug。
 *
 * 为什么按行边界切：
 *   窗口起点会切断一行。直接丢首行会漏（实测：凭据行跨 256KB 边界时
 *   全部字段丢失）。所以每次把起点回退到上一个换行符，保证「块内每一行
 *   都是完整的」。回退有上限，超长行（单行 > 8MB）才会退化成近似。
 */
function scanLogForPatterns(file, patterns) {
  const INITIAL = 256 * 1024;
  const MAX_WINDOW = 8 * 1024 * 1024;
  const found = {};

  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    let cursor = size;
    let windowSize = Math.min(INITIAL, size);
    let pending = patterns.slice();

    while (cursor > 0 && pending.length) {
      let startPos = Math.max(0, cursor - windowSize);

      // 把起点回退到上一个换行符之后，保证从整行开头读
      if (startPos > 0) {
        const probeLen = Math.min(4096, startPos);
        const probe = Buffer.alloc(probeLen);
        const pn = fs.readSync(fd, probe, 0, probeLen, startPos - probeLen);
        if (pn > 0) {
          const probeText = probe.toString('utf8', 0, pn);
          const lastNl = probeText.lastIndexOf('\n');
          if (lastNl >= 0) {
            startPos = startPos - probeLen + lastNl + 1;
          }
          // 没找到换行说明这行超长，保持原样（极少见）
        }
      }

      const readSize = cursor - startPos;
      if (readSize <= 0) break;

      const buf = Buffer.alloc(readSize);
      const n = fs.readSync(fd, buf, 0, readSize, startPos);
      if (n <= 0) break;

      const text = buf.toString('utf8', 0, n);

      const still = [];
      for (const { key, re } of pending) {
        re.lastIndex = 0;
        let m;
        let lastVal = null;
        while ((m = re.exec(text)) !== null) lastVal = m[1];
        if (lastVal !== null) {
          found[key] = lastVal; // 首次命中即最靠后的一次
        } else {
          still.push({ key, re });
        }
      }

      pending = still;
      cursor = startPos;
      windowSize = Math.min(windowSize * 2, MAX_WINDOW);
    }

    return found;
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
async function discoverRuntime(accountDir) {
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
async function api(rt, method, apiPath, body) {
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
async function listSessions(rt, limit = 100) {
  const d = await api(rt, 'GET', `/session/list?limit=${limit}&isPinned=false`);
  if (Array.isArray(d)) return d;
  return d?.sessionList ?? [];
}

/** 读取单个会话详情 */
async function getSession(rt, sessionId) {
  return api(rt, 'GET', `/session/${encodeURIComponent(sessionId)}`);
}

/** 读取会话消息（返回 [{info, parts}]） */
async function listMessages(rt, sessionId, limit = 100) {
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
async function forkSession(rt, sessionId, cutoffMessageId) {
  return api(rt, 'POST', `/session/${encodeURIComponent(sessionId)}/fork`, {
    cutoffMessageID: cutoffMessageId,
  });
}

/** 健康检查 */
async function health(rt) {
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

// ═════ 以下来自 bin/dumate-fork.mjs ═════

const C = {
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  bold: (s) => `\x1b[1m${s}\x1b[0m`,
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  yellow: (s) => `\x1b[33m${s}\x1b[0m`,
  cyan: (s) => `\x1b[36m${s}\x1b[0m`,
};

function die(msg) {
  console.error(C.red('✗ ') + msg);
  process.exit(1);
}

async function connect() {
  const dirs = findAccountDirs();
  if (!dirs.length) {
    die(
      '没找到 DuMate 账号目录。\n' +
        ` 期望位置：${dataRootHint()}\n` +
        ' 请先安装并登录百度搭子。'
    );
  }
  // 取最新修改的那个账号目录
  const latest = dirs
    .map((d) => ({ d, t: statMtime(d) }))
    .sort((a, b) => b.t - a.t)[0].d;

  try {
    return await discoverRuntime(latest);
  } catch (e) {
    die(e.message);
  }
}

function dataRootHint() {
  const home = os.homedir();
  const app = 'qianfan-desktop-app/qianfan_desk_xdg';
  switch (process.platform) {
    case 'darwin':
      return path.join(home, 'Library', 'Application Support', app);
    case 'win32':
      return path.join(process.env.APPDATA || '', app);
    default:
      return path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), app);
  }
}

function statMtime(p) {
  try {
    return fs.statSync(p).mtimeMs;
  } catch {
    return 0;
  }
}

const ts = (ms) =>
  new Date(ms).toLocaleString('zh-CN', { hour12: false }).replace(/\//g, '-');

const short = (id) => (id?.length > 22 ? id.slice(0, 10) + '…' + id.slice(-6) : id);

/**
 * 环境预检：一次列出所有前置条件，而不是让 agent 试错。
 * 四条全绿才能继续。
 */
async function cmdDoctor() {
  const checks = [];
  const check = async (name, fn) => {
    // 中文字符占两列，padEnd 按码点算会错位，手动补
    const w = [...name].reduce((a, c) => a + (c.charCodeAt(0) > 255 ? 2 : 1), 0);
    process.stdout.write('  ' + name + ' '.repeat(Math.max(1, 16 - w)));
    try {
      const detail = await fn();
      console.log(C.green('✓') + (detail ? ' ' + C.dim(detail) : ''));
      checks.push({ name, ok: true });
      return true;
    } catch (e) {
      console.log(C.red('✗') + ' ' + C.red(e.message.split('\n')[0]));
      checks.push({ name, ok: false, err: e.message });
      return false;
    }
  };

  console.log(C.bold('环境预检'));
  console.log();

  let nodeVer = '';
  await check('Node.js', () => {
    const [maj, min] = process.versions.node.split('.').map(Number);
    nodeVer = process.versions.node;
    if (maj < 18) {
      throw new Error(
        `版本 ${process.versions.node} 太低，需要 ≥ 18（fetch 是 18 才有的）`
      );
    }
    return `v${process.versions.node}`;
  });

  let dataRoot = '';
  await check('搭子数据目录', () => {
    dataRoot = DATA_ROOT;
    if (!fs.existsSync(DATA_ROOT)) {
      throw new Error(`不存在：${DATA_ROOT}（搭子装好了吗？）`);
    }
    return DATA_ROOT.replace(os.homedir(), '~');
  });

  let accounts = [];
  await check('账号', () => {
    accounts = findAccountDirs();
    if (!accounts.length) {
      throw new Error('没找到账号目录（登录过搭子吗？）');
    }
    return `${accounts.length} 个账号`;
  });

  await check('运行日志', () => {
    const mainLog = path.join(LOG_DIR, 'desktop-main', 'Main.log');
    if (!fs.existsSync(mainLog)) {
      throw new Error(`缺 Main.log（启动搭子并发一条消息）`);
    }
    return path.join('log', 'desktop-main', 'Main.log');
  });

  console.log();

  if (checks.some((c) => !c.ok)) {
    console.log(C.red('预检未通过，先解决上面标 ✗ 的项。'));
    console.log();
    console.log(C.bold('常见原因'));
    console.log('  · 搭子没启动 → 打开它');
    console.log('  · 启动后没发过消息 → 随便开个会话发一句（工具要从日志读凭据）');
    console.log('  · Node 太旧 → 装 18 或更高');
    process.exit(1);
  }

  // 预检通过，连服务
  console.log(C.bold('运行时'));
  let rt;
  try {
    rt = await discoverRuntime(accounts[0]);
  } catch (e) {
    die(e.message);
  }
  console.log('  workspace   ', C.cyan(rt.workspaceId));
  console.log('  port        ', rt.port);
  console.log('  credential  ', rt.inappKey.slice(0, 8) + '…' + rt.inappKey.slice(-4));
  console.log();

  process.stdout.write('本地服务 ... ');
  try {
    await health(rt);
    console.log(C.green('ok'));
  } catch (e) {
    console.log(C.red('失败'));
    die('连不上本地服务。搭子还开着吗？');
  }

  process.stdout.write('会话列表 ... ');
  const list = await listSessions(rt);
  console.log(C.green(`${list.length} 个`));
  console.log();

  // 优先显示启动器（用户实际该敲的那个，自带运行时），没有才退回 node + .mjs
  const launcher = path.join(HERE, 'dumate-fork');
  const useLauncher = fs.existsSync(launcher);
  const self = useLauncher ? launcher : process.argv[1];
  const prefix = useLauncher ? '' : 'node ';
  console.log(C.green('一切正常。'));
  console.log();
  console.log(C.bold('下一步'));
  console.log('  ' + C.cyan(`${prefix}${self} list`));
  console.log('  ' + C.cyan(`${prefix}${self} fork <会话id>`));
  console.log();
  console.log(C.dim('（上面两条可以直接复制；装在别处就用实际路径）'));
}

async function cmdList() {
  const rt = await connect();
  const list = await listSessions(rt);
  if (!list.length) {
    console.log(C.yellow('没有任何会话。先在 DuMate 里创建一个。'));
    return;
  }
  console.log(C.bold(`共 ${list.length} 个会话`));
  console.log();
  for (const s of list) {
    const env = s.execEnv === 'cloud' ? C.dim('云端') : C.green('本地');
    console.log(
      `  ${C.cyan(short(s.id))}  ${env}  ${s.title || C.dim('(无标题)')}`
    );
    if (s.time?.updated) console.log(C.dim(`              更新 ${ts(s.time.updated)}`));
  }
  console.log();
  console.log(C.dim('用 dumate-fork messages <sessionId> 看某条的消息'));
}

async function cmdMessages(sessionId, opts) {
  const rt = await connect();
  const sess = await getSession(rt, sessionId);
  const msgs = await listMessages(rt, sessionId, opts.limit || 50);

  console.log(C.bold(sess.title || '(无标题)'));
  console.log(C.dim(`  ${sess.id}`));
  console.log(C.dim(`  execEnv=${sess.execEnv}  type=${sess.type}`));
  console.log();

  if (!msgs.length) {
    console.log(C.yellow('这个会话没有消息。'));
    return;
  }

  for (const raw of msgs) {
    const m = raw.info ?? raw;
    const parts = raw.parts ?? [];
    const role = m.role === 'user' ? C.cyan('你') : C.green('AI');
    let text = parts
      .filter((p) => p.type === 'text')
      .map((p) => p.text || '')
      .join('')
      .trim();
    if (!text && parts.some((p) => p.type === 'tool')) {
      const tools = parts.filter((p) => p.type === 'tool');
      text = C.dim(`[${tools.length} 次工具调用]`);
    }
    if (!text) continue;

    console.log(`${role}  ${C.dim(short(m.id))}  ${C.dim(ts(m.time?.created || 0))}`);
    console.log(
      '   ' +
        text
          .slice(0, 200)
          .split('\n')
          .join('\n   ')
    );
    if (text.length > 200) console.log(C.dim('   …'));
    console.log();
  }

  console.log(C.dim(`要在这里分叉：dumate-fork fork ${sessionId} --msg <上方的消息 id>`));
}

async function cmdFork(sessionId, opts) {
  const rt = await connect();
  const sess = await getSession(rt, sessionId);

  // 会话不存在时接口可能返回空对象/错误体，不能当作有效会话继续
  if (!sess || !sess.id) {
    die(`找不到会话：${sessionId}\n用 list 看可用的会话 id。`);
  }

  // 云端会话走服务端，本地接口不适用 —— 提前拦住，别让用户等到最后才失败
  if (sess.execEnv === 'cloud') {
    die(
      `这个会话是「云端」执行，本工具只支持「本地」会话。\n` +
        `  会话：${sess.title || sess.id}\n` +
        '用 list 看哪些标「本地」；或在搭子里新建一个本地会话再试。'
    );
  }

  let cutoff = opts.msg;
  if (!cutoff) {
    // 默认取「最后一条已结束的消息」。
    //
    // 产品要求 cutoff 必须是一个已经跑完的回合（消息带结束时间），
    // 否则会拒绝并提示「所选消息尚未结束」。
    // 注意：用户消息本身不带结束时间，所以不能拿它当 cutoff —— 这是踩过的坑。
    const msgs = await listMessages(rt, sessionId, 200);
    const ended = msgs.filter((r) => (r.info ?? r).time?.completed);
    if (!ended.length) {
      die(
        '这个会话里还没有已结束的回合，无法分叉。\n' +
          '  · 先在搭子里把这个会话聊出一轮完整回复，再试\n' +
          '  · 或用 messages <id> 看哪条消息已经结束，用 --msg 指定'
      );
    }
    const last = ended[ended.length - 1];
    cutoff = (last.info ?? last).id;
    const lrole = (last.info ?? last).role;
    console.log(C.dim(`未指定 --msg，默认用最后一条已结束消息（${lrole}）：${short(cutoff)}`));
  }

  // 显式指定的 cutoff 也要校验，免得让产品白拒一次
  if (opts.msg) {
    const msgs = await listMessages(rt, sessionId, 200);
    const hit = msgs.find((r) => (r.info ?? r).id === opts.msg);
    if (hit && !(hit.info ?? hit).time?.completed) {
      die(
        '这条消息还没结束，不能作为分叉点。\n' +
          `  ${short(opts.msg)}  role=${(hit.info ?? hit).role}\n` +
          '用 messages <id> 看哪条已经结束（带结束时间的），或省略 --msg 用默认。'
      );
    }
  }

  console.log(C.bold('准备分叉'));
  console.log('  源会话  ', sess.title || sess.id);
  console.log('  cutoff  ', short(cutoff));
  console.log();

  if (opts['dry-run']) {
    console.log(C.yellow('--dry-run：不做任何写入。'));
    return;
  }

  process.stdout.write('调用产品原生 fork ... ');
  let result;
  try {
    result = await forkSession(rt, sessionId, cutoff);
  } catch (e) {
    console.log(C.red('失败'));
    console.log();

    // 把产品返回的原文和错误码原样透出 —— 让用户知道到底缺什么，
    // 而不是只看到一句「被拒绝了」。
    const raw = e.message || '';
    console.log(C.dim(raw));
    console.log();

    // 产品把下游错误包了一层字符串，reason/code 都在里面
    // 产品把下游错误塞进一个字符串字段，里面的引号被转义成了 \" ，
    // 所以正则要允许反斜杠存在。
    const reasons = [
      ...raw.matchAll(/\\?"?(?:reason|code)\\?"?\s*:\s*\\?"?([A-Za-z_]+)\\?"?/g),
    ].map((x) => x[1]);
    const known = reasons.find((r) =>
      [
        'cutoff_not_ended',
        'TURN_NOT_COMPLETED',
        'cutoff_not_in_history',
        'MESSAGE_NOT_FOUND',
      ].includes(r)
    );

    const HINTS = {
      cutoff_not_ended: '拆分的落点还没结束。要选一条已经跑完的回复。',
      TURN_NOT_COMPLETED: '拆分的落点还没结束。要选一条已经跑完的回复。',
      cutoff_not_in_history:
        '这条消息不在该会话的可用范围里（可能太早，或不属于这个会话）。',
      MESSAGE_NOT_FOUND: '找不到这条消息，确认 id 与该会话是否匹配。',
    };

    if (known) {
      die(`分叉被产品拒绝（${known}）。\n  ${HINTS[known]}\n  \n  下一步：用 messages <会话id> 看可用消息，或直接省略 --msg 用默认。`);
    }
    die('分叉失败。原因见上面的原文。');
  }
  console.log(C.green('ok'));

  const child = result?.childSession;
  console.log();
  console.log(C.bold('完成'));
  if (child) {
    console.log('  分支 id  ', C.cyan(child.id));
    console.log('  标题     ', child.title);
    console.log('  执行环境 ', child.execEnv);
    console.log();
    console.log(C.green('刷新 DuMate 侧边栏即可看到这个分支。'));
    console.log(
      C.dim('分支顶部会显示「从 xxx 创建的分支」，点它可以回跳原会话。')
    );
  } else {
    console.log(C.yellow('产品返回了完成状态，但没有子会话详情：'));
    console.log(JSON.stringify(result, null, 2));
  }
}

// ---------- 参数解析 ----------

/**
 * 把技能装到「本机技能目录」，让新会话能自动识别。
 *
 * 为什么需要这一步：SKILL.md 只是一个文件，agent 不会自动读它。
 * 必须放到约定位置，运行环境才会把它当技能加载。
 *
 * 探测顺序：环境变量 → 已知约定 → 询问。
 * 不猜错位置，猜错等于没装。
 */
function skillDirs() {
  const home = os.homedir();
  // 各运行环境的技能目录约定。存在哪个就用哪个。
  // Windows 上 .claude 之类也在用户目录下，path.join 会正确处理分隔符。
  const candidates = [
    process.env.DUMATE_FORK_SKILL_DIR, // 用户或 agent 显式指定
    // ↓ 搭子自己的技能目录：这才是本工具最该装的地方
    ...findAccountDirs().map((d) => path.join(d, 'data', 'skills', 'user')),
    path.join(home, '.workbuddy', 'skills'),
    path.join(home, '.claude', 'skills'),
    path.join(home, '.codex', 'skills'),
    path.join(home, '.cursor', 'skills'),
    path.join(home, '.config', 'agent-skills'),
  ].filter(Boolean);

  const found = [];
  for (const c of candidates) {
    if (!fs.existsSync(c)) continue;
    // 去重（环境变量可能与某个约定重合）
    const key = path.resolve(c);
    if (!found.some((f) => path.resolve(f) === key)) found.push(c);
  }
  return found;
}

/** 目录可写吗（探测比事后报 EPERM 友好） */
function isWritable(dir) {
  try {
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

async function cmdInstall(opts) {
  const here = path.resolve(HERE, '..');
  const skillSrc = path.join(here, 'SKILL.md');
  if (!fs.existsSync(skillSrc)) {
    die(
      `找不到 SKILL.md：${skillSrc}\n` +
        '请在仓库根目录下运行，或用 --to <技能目录> 指定目标。'
    );
  }

  // 入口必须是自包含的单文件版，否则装到别处会因为 import ../src 而断掉
  const distSrc = path.join(here, 'dist', 'dumate-fork.mjs');
  if (!fs.existsSync(distSrc)) {
    die(
      '缺少单文件版入口：dist/dumate-fork.mjs\n' +
        '  先运行：node scripts/build-dist.mjs'
    );
  }
  const entry = fs.readFileSync(distSrc, 'utf8');
  if (/^import .* from ['"]\.\.\//m.test(entry)) {
    die('dist 里仍有外部依赖，无法独立安装。请重新运行 node scripts/build-dist.mjs');
  }

  // 目标
  let bases;
  if (opts.to) {
    bases = [path.resolve(String(opts.to))];
  } else {
    bases = skillDirs();
  }

  if (!bases.length) {
    console.log(C.yellow('没探测到技能目录。'));
    console.log();
    console.log('用 --to 指定一个，例如：');
    console.log('  ' + C.cyan('dumate-fork install --to "<技能目录>"'));
    console.log();
    console.log(C.dim('搭子自己的技能目录通常是：'));
    console.log(
      C.dim('  <账号目录>/data/skills/user')
    );
    process.exit(1);
  }

  // ── 先全部预检，避免装一半失败、留下误导性输出 ──
  const plan = [];
  const bad = [];
  for (const base of bases) {
    const dest = path.join(base, 'dumate-fork');
    // 目标目录可能存在也可能不存在；判断「能不能建/能不能写」
    const probe = fs.existsSync(dest) ? dest : base;
    if (!fs.existsSync(probe)) {
      bad.push({ dest, why: '父目录不存在' });
      continue;
    }
    if (!isWritable(probe)) {
      bad.push({ dest, why: '没有写权限' });
      continue;
    }
    plan.push(dest);
  }

  if (bad.length) {
    console.log(C.red('无法写入以下位置：'));
    for (const b of bad) console.log(`  ${b.dest}  (${b.why})`);
    console.log();
    console.log('改用有权限的目录：');
    console.log('  ' + C.cyan('dumate-fork install --to "<技能目录>"'));
    process.exit(1);
  }

  // ── 执行 ──
  // 启动器也要一起装：它负责找到搭子自带的运行环境，
  // 这样用户不用另外装 Node。
  const launcherSrc = path.join(here, 'bin', 'dumate-fork');

  for (const dest of plan) {
    fs.mkdirSync(dest, { recursive: true });
    fs.copyFileSync(skillSrc, path.join(dest, 'SKILL.md'));
    fs.copyFileSync(distSrc, path.join(dest, 'dumate-fork.mjs'));

    let launcherPath = null;
    if (fs.existsSync(launcherSrc)) {
      launcherPath = path.join(dest, 'dumate-fork');
      fs.copyFileSync(launcherSrc, launcherPath);
      try {
        fs.chmodSync(launcherPath, 0o755);
      } catch {}
    }

    const entryShown = launcherPath
      ? '"' + launcherPath.replace(/\\/g, '/') + '"'
      : 'node "' + path.join(dest, 'dumate-fork.mjs').replace(/\\/g, '/') + '"';

    const readme = [
      '# dumate-fork（已安装）',
      '',
      '技能定义见同目录 `SKILL.md`。',
      '',
      '入口：',
      '',
      '```',
      entryShown + ' doctor',
      '```',
      '',
      '这个启动器会用搭子自带的运行环境执行，不需要另外装 Node。',
      '',
      '第一次用之前先跑一次自检。',
      '',
    ].join('\n');
    fs.writeFileSync(path.join(dest, 'README.md'), readme, 'utf8');

    console.log(C.green('✓ ') + dest);
  }

  console.log();
  console.log(C.bold('验证'));
  const firstDest = plan[0];
  const firstLauncher = path.join(firstDest, 'dumate-fork');
  const firstEntry = fs.existsSync(firstLauncher)
    ? '"' + firstLauncher.replace(/\\/g, '/') + '"'
    : 'node "' + path.join(firstDest, 'dumate-fork.mjs').replace(/\\/g, '/') + '"';
  console.log('  ' + C.cyan(firstEntry + ' doctor'));
  console.log();
  console.log(C.dim('要开一个新会话才生效（当前会话不会重新加载技能列表）。'));
  if (plan.length > 1) {
    console.log(
      C.dim(`这次装到了 ${plan.length} 个位置；只想装一个就用 --to 指定。`)
    );
  }
}

async function cmdUninstall(opts) {
  const bases = opts.to ? [path.resolve(String(opts.to))] : skillDirs();
  let removed = 0;
  for (const base of bases) {
    const dest = path.join(base, 'dumate-fork');
    if (!fs.existsSync(dest)) continue;
    fs.rmSync(dest, { recursive: true, force: true });
    console.log('已删除 ' + dest);
    removed++;
  }
  if (!removed) console.log(C.yellow('没找到已安装的 dumate-fork。'));
  else console.log(C.green('卸载完成。'));
}

const argv = process.argv.slice(2);
const cmd = argv[0];
const opts = {};
const positional = [];
for (let i = 1; i < argv.length; i++) {
  if (argv[i].startsWith('--')) {
    const k = argv[i].slice(2);
    if (k === 'dry-run') opts['dry-run'] = true;
    else if (argv[i + 1] && !argv[i + 1].startsWith('--')) opts[k] = argv[++i];
    else opts[k] = true;
  } else positional.push(argv[i]);
}

const main = async () => {
  switch (cmd) {
    case 'install':
      return cmdInstall(opts);
    case 'uninstall':
      return cmdUninstall(opts);
    case 'doctor':
      return cmdDoctor();
    case 'list':
    case 'ls':
      return cmdList();
    case 'messages':
    case 'msg':
      if (!positional[0]) die('用法：dumate-fork messages <sessionId>');
      return cmdMessages(positional[0], opts);
    case 'fork':
      if (!positional[0]) die('用法：dumate-fork fork <sessionId> [--msg <messageId>]');
      return cmdFork(positional[0], opts);
    case '--version':
    case '-v': {
      // 版本来源优先级：
      //   1) 构建时内联的常量（装到技能目录后没有 package.json，只能靠它）
      //   2) 仓库里的 package.json（开发态）
      //   3) dev
      let v = typeof __VERSION__ !== 'undefined' ? __VERSION__ : null;
      if (!v) {
        try {
          v = JSON.parse(
            fs.readFileSync(path.resolve(HERE, '..', 'package.json'), 'utf8')
          ).version;
        } catch {}
      }
      console.log('dumate-fork ' + (v || 'dev'));
      return;
    }
    default:
      console.log(`
${C.bold('dumate-fork')} —— 给百度搭子（DuMate）补上「任务分支」

${C.bold('用法')}
  dumate-fork install                装到本机技能目录（让新会话自动识别）
  dumate-fork install --to <目录>     装到指定目录
  dumate-fork uninstall              卸载
  dumate-fork doctor                 自检：能否连上产品
  dumate-fork list                   列出所有会话
  dumate-fork messages <会话id>      看某会话的消息（含消息 id）
  dumate-fork fork <会话id>          从最后一条用户消息处分叉
  dumate-fork fork <会话id> --msg <消息id>   从指定消息处分叉
  dumate-fork fork <会话id> --dry-run        只看计划，不写入

${C.bold('说明')}
  不修改客户端本体、不重打包、不破坏签名、不直接写数据库。
  调的是产品自己的 fork 接口。见 docs/how-we-figured-out.md。
`);
  }
};

main().catch((e) => die(e.message));

#!/usr/bin/env node
/**
 * 发布前敏感内容闸门
 *
 * 用途：提交/发布前扫一遍仓库，拦住真实 id、key、账号、路径、会话标题。
 * 用法：node scripts/check-sensitive.mjs
 *
 * 判据来自 qw-edit 的教训（issue #7）：
 *   「显示层 = 对外面」 —— 任何会出现在公开页面的文字，一律按对外发布对待。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// 只扫这些文件类型
const EXTS = new Set(['.md', '.mjs', '.js', '.json', '.txt', '.yml', '.yaml']);
// 跳过
const SKIP_DIRS = new Set(['node_modules', '.git', 'scripts']);
const SKIP_FILES = new Set(['check-sensitive.mjs']);

/**
 * 规则分两类：
 *  - 结构性：真实格式的 id / key（32+ 位 hex、ses_/msg_ 前缀 + 长随机串）
 *  - 具体值：本机特有值，直接拉黑
 */
const RULES = [
  // 32 位以上的连续 hex（key / userId / deviceHash）
  {
    name: '长 hex 串（疑似 key / userId / deviceHash）',
    re: /\b[0-9a-f]{32,}\b/g,
    // 允许：示例用的占位（全 0 / 明显 a1b2c3…）
    allow: (m) => /^0{32,}$/.test(m) || /^(a1b2c3d4e5f6|f1e2d3c4b5a6)/.test(m),
  },
  // ses_ / msg_ 开头的长 id
  {
    name: '会话/消息 id（疑似真实）',
    re: /\b(?:ses|msg|prt)_[A-Za-z0-9]{20,}\b/g,
    allow: (m) => /EXAMPLE|a1b2c3d4e5f6|f1e2d3c4b5a6/.test(m),
  },
  // 本机绝对路径
  {
    name: 'macOS 用户绝对路径',
    re: /\/Users\/(?!you\b|…\b|xxx\b)[A-Za-z0-9._-]+\//g,
    allow: () => false,
  },
  // 明文 key 标题
  {
    name: 'inappkey 明文',
    re: /X-Dumate-Inapp-Key:\s*\[(?!<redacted>|a1b2c3|<)[^\]]{16,}\]/g,
    allow: () => false,
  },
  // 邮箱
  {
    name: '邮箱地址',
    re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    allow: (m) =>
      // 公开联系方式 + git 的 SSH 地址（不是邮箱）
      m === 'contact@offerkuai.com' || /^git@[\w.-]+$/.test(m),
  },
  // 文档里的真实本地端口（运行时输出不算，只查文档/源码字面量）
  {
    name: '真实本地端口字面量',
    re: /\b127\.0\.0\.1:\d{4,5}\b/g,
    allow: () => false,
  },
  // 官方内部实现标识（不应出现在公开文档里）
  {
    name: '产品内部实现标识',
    re: /\b(forkAndAdoptSession|session_fork_lineage|getForkParentDetail|sessionForkEnabled|parent_title_snapshot|cutoffMessageID|isEnterprise|execEnv|parent_id|fork_mode|fork_ordinal|typeDecided)\b/g,
    allow: () => false,
  },
  // 内部接口路径
  {
    name: '产品内部接口路径',
    re: /\/opencode\/session\b|\/session\/\{sessionID\}\/fork/g,
    allow: () => false,
  },
  // 中文语义泄露（描述产品内部结构）
  {
    name: '产品内部结构描述（中文）',
    re: /记血缘的表|血缘表|只返回顶层会话|顶层会话的过滤|另一张表/g,
    allow: () => false,
  },
  // 本机真实会话标题。
  // 不把标题明文写在这里 —— 规则本身也会进 git 历史，等于换个地方泄露。
  // 改从本地未跟踪文件读（一行一个），没有就跳过这条检查。
  {
    name: '真实会话标题（来自本地清单）',
    re: buildLocalTitleRe(),
    allow: () => false,
  },
  // 内部请求头
  {
    name: '产品内部请求头',
    re: /X-(Dumate-Inapp-Key|Opencode-Directory|Dumate-Account-Id)/g,
    allow: () => false,
  },
];

/**
 * 有些规则只对「文档」生效 —— 源码里必须写真实的接口名和请求头，否则跑不通。
 * 我们的诉求是「别把实现写进给人看的文档」，不是「代码里不能用」。
 */
const DOC_ONLY_RULES = new Set([
  '产品内部实现标识',
  '产品内部接口路径',
  '产品内部请求头',
]);

const isDoc = (file) => /\.(md|txt)$/i.test(file);

/**
 * 真实会话标题清单。
 * 放在 .gitignore 里的本机文件，不提交，避免「拦截规则本身泄露标题」。
 * 格式：每行一个标题关键词。
 */
function buildLocalTitleRe() {
  const listFile = path.join(ROOT, '.sensitive-titles.local');
  if (!fs.existsSync(listFile)) return /(?!)x/; // 永不匹配
  const words = fs
    .readFileSync(listFile, 'utf8')
    .split('\n')
    .map((x) => x.trim())
    .filter((x) => x && !x.startsWith('#'));
  if (!words.length) return /(?!)x/;
  const esc = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(esc.join('|'), 'g');
}

const hits = [];

function walk(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name.startsWith('.') && ent.name !== '.gitignore') continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (SKIP_DIRS.has(ent.name)) continue;
      walk(full);
    } else {
      if (SKIP_FILES.has(ent.name)) continue;
      if (!EXTS.has(path.extname(ent.name))) continue;
      scan(full);
    }
  }
}

function scan(file) {
  const rel = path.relative(ROOT, file);
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    for (const rule of RULES) {
      if (DOC_ONLY_RULES.has(rule.name) && !isDoc(rel)) continue;
      rule.re.lastIndex = 0;
      let m;
      while ((m = rule.re.exec(line)) !== null) {
        if (rule.allow(m[0])) continue;
        hits.push({
          file: rel,
          line: i + 1,
          rule: rule.name,
          sample: m[0].length > 60 ? m[0].slice(0, 24) + '…' + m[0].slice(-8) : m[0],
        });
      }
    }
  });
}

walk(ROOT);

// ── 历史扫描 ──
// 工作树干净 ≠ 历史干净。曾经的提交会把真实值永久留在 .git 里，
// 而且公开仓库的历史人人都能翻。这里扫全部提交的 diff。
let historyHits = [];
try {
  const { execFileSync } = await import('node:child_process');
  // 只看新增行，避免重复报旧值
  const log = execFileSync('git', ['log', '--all', '-p', '--no-color'], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    maxBuffer: 64 * 1024 * 1024,
  });
  const lines = log.split('\n');
  let curCommit = '';
  let curFile = '';
  for (const line of lines) {
    const cm = line.match(/^commit ([0-9a-f]{7,40})/);
    if (cm) { curCommit = cm[1]; continue; }
    // diff 的文件头：+++ b/path
    const fm = line.match(/^\+\+\+ b\/(.+)$/);
    if (fm) { curFile = fm[1].trim(); continue; }
    // 跳过闸门脚本自身（规则里就写着敏感词）
    if (SKIP_FILES.has(path.basename(curFile))) continue;
    if (!line.startsWith('+') || line.startsWith('+++')) continue;
    const added = line.slice(1);
    for (const rule of RULES) {
      // 实现类规则只对文档生效 —— 源码必须有这些标识才跑得通
      if (DOC_ONLY_RULES.has(rule.name) && !isDoc(curFile)) continue;
      rule.re.lastIndex = 0;
      let m;
      while ((m = rule.re.exec(added)) !== null) {
        if (rule.allow(m[0])) continue;
        historyHits.push({
          commit: curCommit.slice(0, 7),
          rule: rule.name,
          sample: m[0].length > 60 ? m[0].slice(0, 24) + '…' + m[0].slice(-8) : m[0],
        });
      }
    }
  }
} catch {
  // 不是 git 仓库时跳过（比如从 tar 包解出来的目录）
}

if (historyHits.length) {
  console.error(`✗ git 历史里有 ${historyHits.length} 处敏感内容（工作树干净也没用，历史对外可见）：\n`);
  const seen = new Set();
  for (const h of historyHits) {
    const k = h.commit + '|' + h.sample;
    if (seen.has(k)) continue;
    seen.add(k);
    console.error(`  ${h.commit}  [${h.rule}]  ${h.sample}`);
  }
  console.error('\n处理：删除提交重建历史（git reset / 重新 init），或 git filter-repo。');
  console.error('注意：已经 push 过的值视为已泄露，光改历史不够，还要让凭据失效。\n');
  process.exitCode = 1;
}

if (!hits.length && !historyHits.length) {
  console.log('✓ 敏感内容检查通过（工作树 + git 历史均无真实 id / key / 账号 / 路径 / 邮箱）');
  process.exit(0);
}

if (!hits.length) {
  // 只有历史有问题时，不要重复报工作树
  process.exit(process.exitCode ?? 1);
}

console.error(`✗ 发现 ${hits.length} 处疑似敏感内容：\n`);
const byFile = {};
for (const h of hits) (byFile[h.file] ??= []).push(h);
for (const [f, list] of Object.entries(byFile)) {
  console.error(`  ${f}`);
  for (const h of list) {
    console.error(`    L${h.line}  [${h.rule}]  ${h.sample}`);
  }
}
console.error('\n公开前必须替换成占位示例。');
process.exit(1);

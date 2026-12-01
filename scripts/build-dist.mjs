#!/usr/bin/env node
/**
 * 把 bin/dumate-fork.mjs + src/client.mjs 合并成单文件 dist/dumate-fork.mjs
 *
 * 为什么需要：`install` 会把入口复制到技能目录。如果入口还 import ../src/client.mjs，
 * 装过去就断了。所以必须产出一个自包含的文件。
 *
 * 用法：node scripts/build-dist.mjs
 *       node scripts/build-dist.mjs --check   # 只校验 dist 是否与源码同步
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(ROOT, 'bin', 'dumate-fork.mjs');
const SRC = path.join(ROOT, 'src', 'client.mjs');
const OUT = path.join(ROOT, 'dist', 'dumate-fork.mjs');

const checkOnly = process.argv.includes('--check');

const NODE_IMPORTS = [
  "import fs from 'node:fs';",
  "import path from 'node:path';",
  "import os from 'node:os';",
].join('\n');

/** 剥掉文件开头的 shebang 和紧随其后的整段块注释 */
function stripLeadingHeader(code) {
  return code
    .replace(/^#![^\n]*\n/, '')
    .replace(/^\s*\/\*\*[\s\S]*?\*\/\s*\n/, '');
}

/** 剥掉 node 内置模块 import（合并后顶部统一给一次） */
function stripNodeImports(code) {
  return code
    .replace(/^import\s+fs\s+from\s+['"]node:fs['"];?\s*$/gm, '')
    .replace(/^import\s+path\s+from\s+['"]node:path['"];?\s*$/gm, '')
    .replace(/^import\s+os\s+from\s+['"]node:os['"];?\s*$/gm, '');
}

/** 剥掉对 src/client.mjs 的 import（可能是多行具名导入） */
function stripClientImport(code) {
  return code.replace(
    /^import\s*\{[\s\S]*?\}\s*from\s*['"]\.\.?\/src\/client\.mjs['"];?\s*$/m,
    ''
  );
}

/** src 里的 export 去掉（合并后同作用域） */
function stripExports(code) {
  return code
    .replace(/^export\s+(async\s+)?function\s+/gm, '$1function ')
    .replace(/^export\s+const\s+/gm, 'const ')
    .replace(/^export\s+\{[^}]*\};?\s*$/gm, '');
}

let bin = fs.readFileSync(BIN, 'utf8');
let src = fs.readFileSync(SRC, 'utf8');

if (!/from\s*['"]\.\.?\/src\/client\.mjs['"]/.test(bin)) {
  console.error('✗ bin/dumate-fork.mjs 里找不到对 src/client.mjs 的 import');
  process.exit(1);
}

bin = stripNodeImports(stripClientImport(stripLeadingHeader(bin)));
src = stripNodeImports(stripExports(stripLeadingHeader(src)));

const VERSION = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')
).version;

const header = `#!/usr/bin/env node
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
`;

const out =
  header +
  `const __VERSION__ = '${VERSION}';\n` +
  NODE_IMPORTS +
  '\n\n' +
  '// ═════ 以下来自 src/client.mjs ═════\n\n' +
  src.trim() +
  '\n\n' +
  '// ═════ 以下来自 bin/dumate-fork.mjs ═════\n\n' +
  bin.trim() +
  '\n';

// 校验 1：不能残留相对路径 import
if (/from\s+['"]\.\.?\//.test(out)) {
  console.error('✗ 生成结果里仍有相对路径 import，装到别处会断');
  process.exit(1);
}

// 校验 2：只能有开头一个 shebang
const shebangs = out.match(/^#!/gm);
if (shebangs && shebangs.length > 1) {
  console.error(`✗ 生成结果里有 ${shebangs.length} 个 shebang`);
  process.exit(1);
}

if (checkOnly) {
  const existing = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  if (existing !== out) {
    console.error('✗ dist 与源码不同步，请运行 node scripts/build-dist.mjs');
    process.exit(1);
  }
  console.log('✓ dist 与源码同步');
  process.exit(0);
}

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, out, 'utf8');
console.log(`✓ 已生成 dist/dumate-fork.mjs (${(out.length / 1024).toFixed(1)}K)`);

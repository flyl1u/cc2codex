'use strict';
// 所有命令共用的命令行逻辑：
//   handoff   通用：--from 指定来源（默认自动找本项目最近的会话），--to 写明接手方
//   cc2codex  = handoff --from claude --to codex
//   codex2cc  = handoff --from codex --to claude
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { SOURCES, RECEIVERS, getSource, agentName, sourcesFor, scanSessions, resolveAny } = require('./agents');
const { claudeHome } = require('./locate');
const { codexHome } = require('./codex');
const { renderHandoff, renderTranscript, fmtTs } = require('./render');
const { redact } = require('./redact');

const PRESETS = {
  handoff: { from: 'auto', to: null },
  cc2codex: { from: 'claude', to: 'codex' },
  codex2cc: { from: 'codex', to: 'claude' },
};

const SKILL = 'resume-handoff';

function help(cmd) {
  const p = PRESETS[cmd];
  const srcNames = Object.values(SOURCES).map((s) => `${s.key}（${s.aliases.join('/')}）`).join('、');
  const what = p.from === 'auto' ? '其他 Agent 的会话' : `${getSource(p.from).name} 会话`;
  return `${cmd} —— 把${what}整理成交接文档，交给${p.to ? ` ${agentName(p.to)} ` : '另一个 Agent '}接着做

用法：
  ${cmd} [项目目录]            为该项目最近的会话生成 .handoff/<来源>-<id>/HANDOFF.md
  ${cmd} --list [项目目录]     列出该项目的会话
  ${cmd} --interrupted [-a]    列出中断的会话（-a 跨所有项目），并给出逐个接手的方法
  ${cmd} install-skill          把接手用的 ${SKILL} skill 装进本机所有已知 Agent

选项：
      --from <agent>        读谁的会话：${srcNames}；auto 表示所有来源${p.from !== 'auto' ? `（本命令默认 ${p.from}）` : '（默认）'}
      --to <agent>          谁来接手，只影响文档里的称呼，并在 auto 时排除它自己的会话${p.to ? `（本命令默认 ${p.to}）` : ''}
  -s, --session <id|文件>   指定会话（id 前缀或记录文件路径），默认取最近活动的；本项目找不到时会跨项目找
  -o, --out <目录>          输出目录，默认 <项目目录>/.handoff/<来源>-<会话 id 前 8 位>
  -a, --all-projects        配合 --interrupted / --list，扫描所有项目
      --since <小时>        配合 --interrupted，只看最近多少小时内活动过的会话，默认 24
      --json                配合 --interrupted / --list，输出 JSON（给 skill 用）
      --max-chars <n>       HANDOFF.md 的长度预算，默认 30000 字符
      --detail-turns <n>    末尾完整保留的轮数，默认 2
      --stdout              把 HANDOFF.md 打印到标准输出，不写文件
      --no-redact           不脱敏（默认会把疑似密钥、令牌、密码替换成 [已脱敏]）
  -q, --quiet               只打印交接文档路径（适合脚本和 hook）
  -h, --help                显示帮助
`;
}

function parseArgs(argv, preset) {
  const a = { project: null, session: null, out: null, maxChars: 30000, detailTurns: 2, list: false, stdout: false, quiet: false, cmd: null, interrupted: false, allProjects: false, sinceHours: 24, json: false, redact: true, from: preset.from, to: preset.to };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`${x} 需要一个参数`);
      return argv[++i];
    };
    if (x === '-h' || x === '--help') a.cmd = 'help';
    else if (x === '--list' || x === '-l') a.list = true;
    else if (x === '-s' || x === '--session') a.session = next();
    else if (x === '-o' || x === '--out') a.out = next();
    else if (x === '--from') a.from = next().toLowerCase();
    else if (x === '--to') a.to = next().toLowerCase();
    else if (x === '--max-chars') a.maxChars = parseInt(next(), 10) || 30000;
    else if (x === '--detail-turns') a.detailTurns = Math.max(1, parseInt(next(), 10) || 2);
    else if (x === '--stdout') a.stdout = true;
    else if (x === '-q' || x === '--quiet') a.quiet = true;
    else if (x === '--interrupted' || x === '-i') a.interrupted = true;
    else if (x === '-a' || x === '--all-projects') a.allProjects = true;
    else if (x === '--since') a.sinceHours = Math.max(1, parseFloat(next()) || 24);
    else if (x === '--json') a.json = true;
    else if (x === '--no-redact') a.redact = false;
    else if (x === 'install-skill' && !a.cmd && !a.project) a.cmd = 'install-skill';
    else if (x.startsWith('-')) throw new Error(`未知选项 ${x}，用 --help 查看用法`);
    else a.project = x;
  }
  if (a.from !== 'auto') getSource(a.from); // 尽早报出拼错的名字
  return a;
}

function git(cwd, args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  return r.status === 0 ? r.stdout.trimEnd() : null;
}

function gitSnapshot(cwd) {
  if (!cwd || !fs.existsSync(cwd) || git(cwd, ['rev-parse', '--is-inside-work-tree']) !== 'true') return null;
  const cap = (s, n) => {
    const lines = (s || '').split('\n').filter(Boolean);
    return lines.length > n ? [...lines.slice(0, n), `…另有 ${lines.length - n} 行`].join('\n') : lines.join('\n');
  };
  const parts = [];
  parts.push(`$ git branch --show-current\n${git(cwd, ['branch', '--show-current']) || '(detached)'}`);
  parts.push(`$ git status --short\n${cap(git(cwd, ['status', '--short']), 60) || '(工作区干净)'}`);
  const stat = git(cwd, ['diff', '--stat', 'HEAD']);
  if (stat) parts.push(`$ git diff --stat HEAD\n${cap(stat, 40)}`);
  const log = git(cwd, ['log', '--oneline', '-8']);
  if (log) parts.push(`$ git log --oneline -8\n${log}`);
  return parts.join('\n\n');
}

// 会话可能跨多个仓库改文件（比如 cwd 是 A，实际改的是 B），把这些仓库的状态都带上
function gitAll(target, files) {
  const top = (dir) => (fs.existsSync(dir) ? git(dir, ['rev-parse', '--show-toplevel']) : null);
  const norm = (p) => path.resolve(p).toLowerCase();
  const mainRoot = top(target);
  const roots = new Map();
  const seenDirs = new Set();
  for (const f of files) {
    const dir = path.dirname(path.resolve(target, f));
    if (seenDirs.has(dir)) continue;
    seenDirs.add(dir);
    const r = top(dir);
    if (r && (!mainRoot || norm(r) !== norm(mainRoot))) roots.set(norm(r), r);
  }
  const parts = [];
  const main = gitSnapshot(target);
  if (main) parts.push(`# 仓库 ${mainRoot}（项目目录）\n${main}`);
  for (const r of [...roots.values()].slice(0, 3)) parts.push(`# 仓库 ${r}（会话里也改过这里的文件）\n${gitSnapshot(r)}`);
  return parts.length ? parts.join('\n\n') : null;
}

// 读 Claude 会话文件末尾，找标题和最后一条用户输入，用于 --list
function peekTail(file) {
  try {
    const st = fs.statSync(file);
    const len = Math.min(st.size, 256 * 1024);
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, st.size - len);
    fs.closeSync(fd);
    const text = buf.toString('utf8');
    const grab = (re) => {
      let m, last = null;
      while ((m = re.exec(text))) last = m[1];
      if (!last) return null;
      try { return JSON.parse('"' + last + '"'); } catch { return last; }
    };
    return { title: grab(/"customTitle":"((?:[^"\\]|\\.)*)"/g), lastPrompt: grab(/"lastPrompt":"((?:[^"\\]|\\.)*)"/g) };
  } catch {
    return {};
  }
}

function listCmd(sources, projectDir, cmd) {
  const rows = [];
  for (const src of sources) {
    let list = [];
    try { list = src.sessions(projectDir, false, 0); } catch { /* 这个来源没有记录 */ }
    for (const s of list) rows.push({ src, s });
  }
  if (!rows.length) {
    console.log(`没有找到 ${projectDir} 的会话（查找位置：${sources.map((s) => s.where()).join('、')}）`);
    return;
  }
  rows.sort((x, y) => y.s.mtime - x.s.mtime);
  const multi = sources.length > 1;
  console.log(`${path.resolve(projectDir)} 的${multi ? '' : ` ${sources[0].name} `}会话（最近的在前）：\n`);
  for (const { src, s } of rows) {
    let label = s.title || '';
    if (!label && src.key === 'claude') {
      const t = peekTail(s.file);
      label = t.title || (t.lastPrompt ? t.lastPrompt.replace(/\s+/g, ' ').slice(0, 50) : '');
    }
    const size = s.size || fs.statSync(s.file).size;
    console.log(`  ${s.id.slice(0, 8)}  ${fmtTs(new Date(s.mtime).toISOString())}  ${(size / 1048576).toFixed(1).padStart(5)}MB  ${multi ? src.name.padEnd(12) + '  ' : ''}${label}`);
  }
  console.log(`\n用 ${cmd} --session <id 前缀> 选择其中一个。`);
}

const resumeLine = (s) => `接着 ${getSource(s.source).short} 的会话 ${s.id.slice(0, 8)} 继续`;

// 列出中断的会话，并按接手方的能力给出办法：
// Claude Code 能自己开新会话，skill 会逐个开；其他 Agent 一般不能，所以给用户逐条可粘贴的话
function interruptedCmd(sources, a, projectDir) {
  const all = scanSessions(sources, { projectDir, allProjects: a.allProjects, sinceHours: a.sinceHours });
  const hits = all.filter((s) => s.status === 'interrupted');
  const running = all.filter((s) => s.status === 'running');
  const names = sources.map((s) => s.name).join(' / ');
  if (a.json) {
    const pick = (s) => ({ agent: s.source, agentName: s.sourceName, id: s.id, shortId: s.id.slice(0, 8), project: s.project, title: s.title, lastActive: new Date(s.mtime).toISOString(), status: s.status, reason: s.reason, resumeLine: resumeLine(s), file: s.file });
    return void process.stdout.write(JSON.stringify({ source: sources.length === 1 ? sources[0].name : 'all', sources: sources.map((s) => s.key), interrupted: hits.map(pick), running: running.map(pick) }, null, 2) + '\n');
  }
  const scope = a.allProjects ? '所有项目' : path.resolve(projectDir);
  if (!hits.length) {
    console.log(`最近 ${a.sinceHours} 小时内，${scope} 没有中断的 ${names} 会话。`);
    if (running.length) console.log(`另有 ${running.length} 个会话可能仍在运行：${running.map((s) => s.id.slice(0, 8)).join('、')}`);
    return;
  }
  console.log(`最近 ${a.sinceHours} 小时内，${scope} 有 ${hits.length} 个中断的会话（${names}）：\n`);
  hits.forEach((s, i) => {
    console.log(`  ${String(i + 1).padStart(2)}. ${s.id.slice(0, 8)}  ${s.sourceName}  ${fmtTs(new Date(s.mtime).toISOString())}  ${s.title || '(无标题)'}`);
    console.log(`      项目：${s.project || '（未知，记录里没有工作区）'}`);
    console.log(`      原因：${s.reason}`);
  });
  if (running.length) console.log(`\n（另有 ${running.length} 个会话最近几分钟还在写入，可能仍在运行，未列入：${running.map((s) => s.id.slice(0, 8)).join('、')}）`);
  if (a.to === 'claude') console.log(`\n在 Claude Code 桌面版里说「接着其他 Agent 的活继续」，${SKILL} skill 会为每个会话各开一个新会话。`);
  console.log(`\n在接手的 Agent 里为每个会话各开一个新对话（先打开对应的项目文件夹），分别发：\n`);
  hits.forEach((s, i) => console.log(`  ${String(i + 1).padStart(2)}. [${s.project || '项目未知'}] ${resumeLine(s)}`));
}

function installSkills() {
  const root = path.join(__dirname, '..');
  const template = fs.readFileSync(path.join(root, 'skill', SKILL, 'SKILL.md'), 'utf8');
  const cli = `node "${path.join(root, 'bin', 'handoff.js')}"`;
  const installed = [];
  for (const r of RECEIVERS) {
    const dir = r.dir();
    if (!r.always && !fs.existsSync(path.dirname(dir))) continue; // 没装这个 Agent
    const self = r.key === 'agents' ? '' : ` --to ${r.key}`;
    const body = template.replace(/\{\{CLI\}\}/g, cli).replace(/\{\{TO\}\}/g, self);
    const dest = path.join(dir, SKILL);
    const file = path.join(dest, 'SKILL.md');
    fs.mkdirSync(dest, { recursive: true });
    // 已有版本和要写入的不同（可能被用户手改过），先备份再覆盖
    if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') !== body) {
      fs.copyFileSync(file, file + '.bak');
      console.log(`  原有的 ${file} 与新版不同，已备份为 SKILL.md.bak`);
    }
    fs.writeFileSync(file, body);
    installed.push(r);
    console.log(`已安装 ${r.name}：${file}`);
  }
  // 旧版的两个单向 skill 已被 resume-handoff 取代；只删除确实由本工具安装的那份
  for (const old of [path.join(codexHome(), 'skills', 'resume-from-claude'), path.join(claudeHome(), 'skills', 'resume-from-codex')]) {
    const f = path.join(old, 'SKILL.md');
    if (fs.existsSync(f) && /cc2codex|codex2cc/.test(fs.readFileSync(f, 'utf8'))) {
      fs.rmSync(old, { recursive: true, force: true });
      console.log(`已移除旧版 skill：${old}（由 ${SKILL} 取代）`);
    }
  }
  console.log(`\n共 ${installed.length} 处。没列出的 Agent，把 skill/${SKILL}/SKILL.md 复制到它的 skills 目录，并把 {{CLI}} 换成 ${cli} 即可。`);
  console.log('如果之后移动了本目录，重新运行一次 install-skill。');
}

async function run(cmd, argv) {
  const a = parseArgs(argv, PRESETS[cmd]);
  if (a.cmd === 'help') return void process.stdout.write(help(cmd));
  if (a.cmd === 'install-skill') return installSkills();
  const projectDir = path.resolve(a.project || process.cwd());
  const sources = sourcesFor(a.from, a.to);
  if (a.interrupted) return interruptedCmd(sources, a, projectDir);
  if (a.list && (a.json || a.allProjects)) {
    // --list 的扩展形式：复用扫描逻辑，列出全部会话（含状态）
    const all = scanSessions(sources, { projectDir, allProjects: a.allProjects, sinceHours: a.allProjects ? a.sinceHours : 24 * 365 });
    if (a.json) return void process.stdout.write(JSON.stringify(all.map((s) => ({ ...s, lastActive: new Date(s.mtime).toISOString() })), null, 2) + '\n');
    for (const s of all) console.log(`  ${s.id.slice(0, 8)}  ${fmtTs(new Date(s.mtime).toISOString())}  ${s.sourceName.padEnd(12)}  ${s.status === 'interrupted' ? '中断' : s.status === 'running' ? '运行中' : '完成'}  ${s.project}  ${s.title || ''}`);
    return;
  }
  if (a.list) return listCmd(sources, projectDir, cmd);

  const started = Date.now();
  const { src, s } = resolveAny(sources, { projectDir, session: a.session });
  const data = await src.parse(s);

  // 指定了会话却没给项目目录时（会话文件路径、或跨项目找到的 id），以会话记录里的 cwd 为准
  let target = projectDir;
  if (!a.project && a.session && data.meta.cwd && fs.existsSync(data.meta.cwd)) target = path.resolve(data.meta.cwd);
  if (!data.meta.cwd) data.meta.cwd = target;
  const sid = String(data.meta.sessionId || s.id);
  const dst = agentName(a.to);

  let handoff = renderHandoff(data, gitAll(target, [...data.files.keys()]), { maxChars: a.maxChars, detailTurns: a.detailTurns, to: dst });
  let transcript = renderTranscript(data);
  let redacted = 0;
  if (a.redact) {
    const h = redact(handoff);
    const t = redact(transcript);
    handoff = h.text;
    transcript = t.text;
    redacted = h.count + t.count;
  }
  if (a.stdout) return void process.stdout.write(handoff);

  // 每个会话一个子目录，多个会话同时接手时互不覆盖
  const handoffRoot = path.join(target, '.handoff');
  const outDir = path.resolve(a.out || path.join(handoffRoot, `${src.key}-${sid.slice(0, 8)}`));
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'HANDOFF.md'), handoff);
  fs.writeFileSync(path.join(outDir, 'transcript.md'), transcript);
  // 让 .handoff 自己忽略自己，不污染用户的 git
  const gi = path.join(a.out ? outDir : handoffRoot, '.gitignore');
  if (!fs.existsSync(gi)) fs.writeFileSync(gi, '*\n');

  // 本项目还有别的中断会话时提醒一下
  let others = [];
  try {
    others = scanSessions(sources, { projectDir: target, allProjects: false, sinceHours: 24 }).filter((x) => x.status === 'interrupted' && !sid.startsWith(x.id) && !x.id.startsWith(sid));
  } catch { /* 提醒失败不影响主流程 */ }

  const handoffPath = path.join(outDir, 'HANDOFF.md');
  if (a.quiet) return void console.log(handoffPath);
  const humanTurns = data.turns.filter((t) => t.user).length;
  const relOut = path.relative(process.cwd(), outDir) || '.';
  const name = data.meta.sourceName || src.name;
  console.log(`✓ 已从 ${name} 会话 ${data.meta.title ? `「${data.meta.title}」` : s.id} 生成交接文档（${((Date.now() - started) / 1000).toFixed(1)}s）`);
  console.log(`  记录 ${(fs.statSync(s.file).size / 1048576).toFixed(1)}MB → HANDOFF.md ${(Buffer.byteLength(handoff) / 1024).toFixed(0)}KB，${humanTurns} 轮用户消息，${data.files.size} 个改动文件`);
  if (data.interruption) console.log(`  中断状态：${data.interruption}`);
  if (redacted) console.log(`  已把 ${redacted} 处疑似密钥/令牌/密码替换成 [已脱敏]（需要原文用 --no-redact）`);
  console.log(`  输出：${path.join(relOut, 'HANDOFF.md')}、${path.join(relOut, 'transcript.md')}`);
  console.log(`  交接文档：${handoffPath}`);
  console.log(`\n在${dst ? ` ${dst} ` : '接手的 Agent '}里打开这个项目，发一句：`);
  console.log(`  请先完整阅读 ${path.relative(target, handoffPath).replace(/\\/g, '/')}，这是我在 ${name} 里做到一半的工作。核对代码现状后，复述目标、进度和你准备的下一步，等我确认再动手。`);
  console.log(`（装了 ${SKILL} skill 的 Agent 里，直接说「接着 ${src.short} 的活继续」也行）`);
  if (others.length) {
    console.log(`\n⚠ 这个项目最近 24 小时还有 ${others.length} 个中断的会话：${others.map((x) => `${x.id.slice(0, 8)}（${x.sourceName}）${x.title ? `「${x.title}」` : ''}`).join('、')}`);
    console.log(`  用 ${cmd} --interrupted -a 查看全部，并逐个接手。`);
  }
}

function main(cmd) {
  run(cmd, process.argv.slice(2)).catch((e) => {
    console.error(`${cmd} 出错：` + (e && e.message ? e.message : e));
    process.exit(1);
  });
}

module.exports = { main, run };

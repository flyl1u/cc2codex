'use strict';
// 解析 Antigravity（IDE 和 agy CLI）的本地会话记录
//
// 每个会话（cascade）在 ~/.gemini/<antigravity|antigravity-cli>/ 下有：
//   brain/<id>/.system_generated/logs/transcript_full.jsonl   每一步一行的 JSON（用户输入、模型回复、工具结果、系统消息、错误、压缩摘要）
//   brain/<id>/implementation_plan.md、task.md                  计划和任务清单（Antigravity 自己维护的工件）
//   conversation_summaries.db                                   SQLite：标题、工作区、运行状态、父会话（子代理）
// SQLite 用 Node 自带的 node:sqlite 读（Node 22.13+ / 24）；更早的 Node 读不了，就从会话里出现的路径推断项目目录。
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fileURLToPath } = require('url');
const { analyze } = require('./parse');

function geminiHome() {
  return process.env.GEMINI_HOME || path.join(os.homedir(), '.gemini');
}

// IDE 和 CLI 各自一套目录，结构相同
function agyRoots() {
  return [
    { name: 'antigravity', label: 'Antigravity', dir: path.join(geminiHome(), 'antigravity') },
    { name: 'antigravity-cli', label: 'Antigravity CLI', dir: path.join(geminiHome(), 'antigravity-cli') },
  ].filter((r) => fs.existsSync(path.join(r.dir, 'brain')));
}

const norm = (p) => {
  const r = path.resolve(p).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? r.toLowerCase() : r;
};

// node:sqlite 在 Node 22/23 会打一条实验特性警告，这里静默掉；更早的版本没有这个模块
let sqliteMod;
function sqlite() {
  if (sqliteMod !== undefined) return sqliteMod;
  const orig = process.emitWarning;
  process.emitWarning = function (w, ...rest) {
    if (/sqlite/i.test(String((w && w.message) || w))) return undefined;
    return orig.call(this, w, ...rest);
  };
  try { sqliteMod = require('node:sqlite'); } catch { sqliteMod = null; } finally { process.emitWarning = orig; }
  return sqliteMod;
}

function uriToPath(u) {
  if (!u) return null;
  try {
    if (/^file:/i.test(u)) return path.resolve(fileURLToPath(decodeURIComponent(u).replace(/^file:\/+/i, 'file:///')));
  } catch { /* 跨平台的 file URI 解析失败时退回手工处理 */ }
  const m = decodeURIComponent(u).replace(/^file:\/+/i, '');
  return m ? path.resolve(/^[a-z]:/i.test(m) ? m : '/' + m) : null;
}

// conversation_summaries.db → Map(id → { title, cwd, workspaces, status, parent, killed })
const summaryCache = new Map();
function summaries(rootDir) {
  const file = path.join(rootDir, 'conversation_summaries.db');
  if (!fs.existsSync(file)) return null;
  const mod = sqlite();
  if (!mod) return null;
  let mtime = 0;
  try { mtime = Math.max(fs.statSync(file).mtimeMs, fs.existsSync(file + '-wal') ? fs.statSync(file + '-wal').mtimeMs : 0); } catch { /* 忽略 */ }
  const hit = summaryCache.get(file);
  if (hit && hit.mtime === mtime) return hit.map;
  let rows;
  try {
    const db = new mod.DatabaseSync(file, { readOnly: true });
    try {
      rows = db.prepare('select conversation_id as id, title, workspace_uris as w, status, parent_conversation_id as parent, killed from conversation_summaries').all();
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
  const map = new Map();
  for (const r of rows) {
    let ws = [];
    try { ws = r.w ? JSON.parse(r.w) : []; } catch { ws = []; }
    const workspaces = ws.map(uriToPath).filter(Boolean);
    map.set(r.id, { title: r.title || null, cwd: workspaces[0] || null, workspaces, status: r.status || '', parent: r.parent || '', killed: !!r.killed });
  }
  summaryCache.set(file, { mtime, map });
  return map;
}

function transcriptFile(convDir) {
  for (const n of ['transcript_full.jsonl', 'transcript.jsonl']) {
    const f = path.join(convDir, '.system_generated', 'logs', n);
    if (fs.existsSync(f)) return f;
  }
  return null;
}

function readSteps(file) {
  const out = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line) continue;
    try { out.push(JSON.parse(line)); } catch { /* 写到一半的行 */ }
  }
  return out;
}

// 用户输入里真正的话在 <USER_REQUEST> 里，其余是 Antigravity 注入的元信息
function userText(content) {
  const s = String(content || '');
  const req = [...s.matchAll(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/g)].map((m) => m[1]);
  if (req.length) return req.join('\n\n').trim();
  return s.replace(/<([A-Z][A-Z_]+)>[\s\S]*?<\/\1>/g, '').trim();
}

function systemText(content) {
  const s = String(content || '');
  const m = s.match(/\bcontent=([\s\S]*?)(?:<\/SYSTEM_MESSAGE>|$)/);
  const body = m ? m[1] : s.replace(/^The following is a <SYSTEM_MESSAGE>[^\n]*\n*/, '').replace(/<\/?SYSTEM_MESSAGE>/g, '');
  return body.trim();
}

function resultText(content) {
  return String(content || '')
    .split('\n')
    .filter((l) => !/^(Created|Completed) At: /.test(l))
    .join('\n')
    .replace(/^Encountered error in step execution: /, '')
    .trim();
}

// Antigravity 的工具名和参数 → 统一事件里的工具（和 Claude Code 的名字对齐，渲染和统计才能复用）
function mapTool(name, args) {
  const a = args || {};
  switch (name) {
    case 'run_command': return { name: 'Bash', input: { command: a.CommandLine, description: a.toolSummary } };
    case 'read_file': return { name: 'Read', input: { file_path: a.Path } };
    case 'write_file': return { name: 'Write', input: { file_path: a.Path, content: a.Content } };
    case 'edit_file': return { name: 'Edit', input: { file_path: a.Path, old_string: a.Target, new_string: a.Replacement } };
    case 'search_web': return { name: 'WebSearch', input: { query: a.query } };
    case 'invoke_subagent': return { name: 'Agent', input: { description: a.Role || a.TypeName, subagent_type: a.TypeName, prompt: a.Prompt } };
    case 'generate_image': return { name: 'image_gen', input: { prompt: a.Prompt } };
    case 'update_steps':
      return { name: 'TodoWrite', input: { todos: (a.steps || []).map((x) => ({ content: x.title || x.content || '', status: x.status === 'done' ? 'completed' : x.status || 'pending' })) } };
    case 'update_focus': return { name: 'update_focus', input: a };
    default: return { name, input: a };
  }
}

function toEvents(steps) {
  const events = [];
  const queue = []; // 还没拿到结果的工具调用（结果按调用顺序出现在后面的 GENERIC 步骤里）
  const meta = { firstTs: null, lastTs: null, model: null };
  const push = (e, ts) => {
    if (ts) {
      e.ts = ts;
      meta.firstTs = meta.firstTs || ts;
      meta.lastTs = ts;
    }
    events.push(e);
  };
  for (const o of steps) {
    const ts = o.created_at || null;
    switch (o.type) {
      case 'USER_INPUT': {
        queue.length = 0;
        const t = userText(o.content);
        if (t) push({ kind: 'user', text: t }, ts);
        for (const m of o.media || []) push({ kind: 'image', text: `[附件 ${path.basename(String(m.uri || ''))}]` }, ts);
        break;
      }
      case 'PLANNER_RESPONSE': {
        if (o.model) meta.model = o.model;
        if (o.content && String(o.content).trim()) push({ kind: 'text', text: String(o.content).trim() }, ts);
        (o.tool_calls || []).forEach((c, i) => {
          const id = `${o.step_index}#${i}`;
          const t = mapTool(c.name, c.args);
          push({ kind: 'tool_use', id, name: t.name, input: t.input }, ts);
          queue.push(id);
        });
        break;
      }
      case 'GENERIC': {
        const id = queue.shift();
        if (!id) break;
        let text = resultText(o.content) || o.error || '';
        if (o.status === 'RUNNING') text = `（转为后台任务运行）${text}`;
        push({ kind: 'tool_result', id, isError: o.status === 'ERROR' || !!o.error || /exited with code [1-9]/.test(text), text }, ts);
        break;
      }
      case 'SYSTEM_MESSAGE': {
        const t = systemText(o.content);
        if (t) push({ kind: 'notice', text: `系统消息：${t.replace(/\s+/g, ' ').slice(0, 300)}` }, ts);
        break;
      }
      case 'ERROR_MESSAGE':
        push({ kind: 'api_error', text: String(o.error || o.content || '未知错误') }, ts);
        break;
      case 'CHECKPOINT':
        if (o.content) push({ kind: 'compact', text: String(o.content) }, ts);
        break;
      default:
        break;
    }
  }
  return { events, meta };
}

// 没有 SQLite 时推断项目目录：会话里读写过的文件、cd 过的目录，往上找 git 仓库根，出现最多的那个
const guessCache = new Map();
function guessCwd(file, steps) {
  let mtime = 0;
  try { mtime = fs.statSync(file).mtimeMs; } catch { /* 忽略 */ }
  const hit = guessCache.get(file);
  if (hit && hit.mtime === mtime) return hit.cwd;
  steps = steps || readSteps(file);
  const gem = norm(geminiHome());
  const cands = [];
  for (const o of steps) {
    for (const c of o.tool_calls || []) {
      const a = c.args || {};
      if (typeof a.Path === 'string' && path.isAbsolute(a.Path)) cands.push(path.dirname(a.Path));
      if (typeof a.Cwd === 'string' && path.isAbsolute(a.Cwd)) cands.push(a.Cwd);
      const m = typeof a.CommandLine === 'string' && a.CommandLine.match(/(?:^|[\n;&]\s*)(?:Set-Location|cd|pushd)\s+(?:-Path\s+|\/d\s+)?["']?([^"'\n;&|]+?)["']?\s*(?:$|[\n;&|])/i);
      if (m && path.isAbsolute(m[1].trim())) cands.push(m[1].trim());
    }
  }
  const counts = new Map();
  const display = new Map();
  const plain = []; // 找不到 git 仓库的候选
  for (const c of cands) {
    if (norm(c).startsWith(gem)) continue;
    let dir = path.resolve(c);
    let root = null;
    for (let i = 0; i < 12; i++) {
      if (fs.existsSync(path.join(dir, '.git'))) { root = dir; break; }
      const up = path.dirname(dir);
      if (up === dir) break;
      dir = up;
    }
    if (!root) { plain.push(path.resolve(c)); continue; }
    counts.set(norm(root), (counts.get(norm(root)) || 0) + 1);
    display.set(norm(root), root);
  }
  let best = null;
  for (const [k, n] of counts) if (!best || n > counts.get(best)) best = k;
  let cwd = best ? display.get(best) : null;
  if (!cwd && plain.length) {
    // 不在 git 仓库里：取这些目录的公共上级（不能是盘符根或用户主目录）
    let common = plain[0].split(path.sep);
    for (const p of plain.slice(1)) {
      const parts = p.split(path.sep);
      let i = 0;
      while (i < common.length && i < parts.length && (process.platform === 'win32' ? common[i].toLowerCase() === parts[i].toLowerCase() : common[i] === parts[i])) i++;
      common = common.slice(0, i);
    }
    const c = common.join(path.sep) || path.sep;
    if (common.length > 1 && path.dirname(c) !== c && norm(c) !== norm(os.homedir())) cwd = c;
  }
  guessCache.set(file, { mtime, cwd });
  return cwd;
}

function firstRequest(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(64 * 1024);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    for (const line of buf.toString('utf8', 0, n).split('\n')) {
      let o;
      try { o = JSON.parse(line); } catch { continue; }
      if (o.type === 'USER_INPUT') return userText(o.content).replace(/\s+/g, ' ').slice(0, 50) || null;
    }
  } catch { /* 忽略 */ }
  return null;
}

// 所有顶层会话（排除子代理），最近的在前
function allAgySessions() {
  const out = [];
  for (const root of agyRoots()) {
    const summ = summaries(root.dir);
    let ids = [];
    try { ids = fs.readdirSync(path.join(root.dir, 'brain')); } catch { continue; }
    for (const id of ids) {
      const file = transcriptFile(path.join(root.dir, 'brain', id));
      if (!file) continue;
      const st = fs.statSync(file);
      if (!st.size) continue;
      const m = summ ? summ.get(id) : null;
      if (m && m.parent) continue; // 子代理的会话，跟着父会话走
      out.push({
        id,
        file,
        mtime: st.mtimeMs,
        size: st.size,
        root: root.name,
        label: root.label,
        cwd: (m && m.cwd) || guessCwd(file),
        workspaces: m ? m.workspaces : null,
        title: (m && m.title) || firstRequest(file),
        convStatus: m ? m.status : null,
      });
    }
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}

function inProject(s, projectDir) {
  const want = norm(projectDir);
  const list = s.workspaces && s.workspaces.length ? s.workspaces : s.cwd ? [s.cwd] : [];
  return list.some((w) => norm(w) === want);
}

function findAgySessions(projectDir) {
  return allAgySessions().filter((s) => inProject(s, projectDir));
}

function resolveAgySession({ projectDir, session }) {
  if (session && (session.endsWith('.jsonl') || /[\\/]/.test(session))) {
    const file = path.resolve(session);
    if (!fs.existsSync(file)) throw new Error(`找不到 Antigravity 会话文件：${file}`);
    const hit = allAgySessions().find((s) => norm(s.file) === norm(file));
    return hit || { id: path.basename(path.resolve(file, '..', '..', '..')), file, mtime: fs.statSync(file).mtimeMs, cwd: guessCwd(file), title: null, label: 'Antigravity' };
  }
  if (session) {
    const all = allAgySessions();
    const hit = all.filter((s) => inProject(s, projectDir)).find((s) => s.id.startsWith(session)) || all.find((s) => s.id.startsWith(session));
    if (!hit) throw new Error(`没有 id 以 ${session} 开头的 Antigravity 会话，可用 --list 或 --interrupted --all-projects 查看。`);
    return hit;
  }
  const list = findAgySessions(projectDir);
  if (!list.length) {
    const where = agyRoots().map((r) => path.join(r.dir, 'brain')).join('、') || path.join(geminiHome(), 'antigravity', 'brain');
    throw new Error(`在 ${where} 下没有找到项目 ${path.resolve(projectDir)} 的 Antigravity 会话。\n请在 Antigravity 当时打开的工作区目录运行，或用 --session <id> 指定。`);
  }
  return list[0];
}

// task.md 里的清单：- [ ] 待办、- [/] 进行中、- [x] 完成
function parseTaskMd(text) {
  const tasks = [];
  for (const l of String(text).split('\n')) {
    const m = l.match(/^\s*[-*]\s+\[([ xX/~-])\]\s+(.+)$/);
    if (m) tasks.push({ content: m[2].replace(/<!--.*?-->/g, '').trim(), status: /[xX]/.test(m[1]) ? 'completed' : m[1] === ' ' ? 'pending' : 'in_progress' });
  }
  return tasks.length ? tasks : null;
}

async function parseAgySession(s) {
  const steps = readSteps(s.file);
  const { events, meta: m } = toEvents(steps);
  const meta = {
    agent: 'Antigravity',
    sourceName: s.label || 'Antigravity',
    file: s.file,
    title: s.title || null,
    cwd: s.cwd || guessCwd(s.file, steps),
    model: m.model,
    firstTs: m.firstTs,
    lastTs: m.lastTs,
    sessionId: s.id,
  };
  const data = analyze(meta, events);

  // brain 目录下的工件：计划和任务清单以磁盘上的最新内容为准；brain 里的临时脚本不算项目改动
  const brain = path.resolve(s.file, '..', '..', '..');
  const plan = path.join(brain, 'implementation_plan.md');
  if (fs.existsSync(plan)) {
    data.planPath = plan;
    data.planText = fs.readFileSync(plan, 'utf8');
  }
  const taskMd = path.join(brain, 'task.md');
  if (fs.existsSync(taskMd)) {
    const t = parseTaskMd(fs.readFileSync(taskMd, 'utf8'));
    const mt = new Date(fs.statSync(taskMd).mtimeMs).toISOString();
    if (t && (!data.tasks || !data.tasksTs || mt > data.tasksTs)) {
      data.tasks = t;
      data.tasksTs = mt;
    }
  }
  const gem = norm(geminiHome());
  for (const f of [...data.files.keys()]) if (norm(f).startsWith(gem)) data.files.delete(f);
  return data;
}

module.exports = { geminiHome, agyRoots, allAgySessions, findAgySessions, resolveAgySession, parseAgySession, readSteps, userText };

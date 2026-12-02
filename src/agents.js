'use strict';
// 支持的 Agent：
//   SOURCES   能读取会话记录的来源（交出方）。每加一个 Agent，只需在这里注册一个适配器
//   RECEIVERS 能接手的一方：只要把 skill 装进它的 skills 目录（交接文档是纯 Markdown，任何 Agent 都能读）
const fs = require('fs');
const os = require('os');
const path = require('path');
const { claudeHome, projectsRoot, findSessions, resolveSession } = require('./locate');
const { parseSession } = require('./parse');
const { codexHome, allCodexThreads, findCodexSessions, resolveCodexSession, parseCodexSession } = require('./codex');
const { geminiHome, allAgySessions, findAgySessions, resolveAgySession, parseAgySession } = require('./antigravity');
const { claudeStatus, codexStatus, agyStatus, withRunning } = require('./status');

function allClaudeSessions(since) {
  const out = [];
  let dirs = [];
  try { dirs = fs.readdirSync(projectsRoot()); } catch { /* 没有 projects 目录 */ }
  for (const d of dirs) {
    const dir = path.join(projectsRoot(), d);
    let names = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const n of names) {
      if (!n.endsWith('.jsonl')) continue;
      const file = path.join(dir, n);
      const st = fs.statSync(file);
      if (st.mtimeMs >= since && st.size > 0) out.push({ id: n.slice(0, -6), file, mtime: st.mtimeMs, size: st.size });
    }
  }
  return out;
}

const SOURCES = {
  claude: {
    key: 'claude',
    name: 'Claude Code',
    short: 'Claude',
    aliases: ['cc', 'claude-code', 'claudecode'],
    where: () => projectsRoot(),
    sessions: (projectDir, allProjects, since) => (allProjects ? allClaudeSessions(since) : findSessions(projectDir)),
    status: (s) => claudeStatus(s.file),
    resolve: resolveSession,
    parse: (s) => parseSession(s.file),
  },
  codex: {
    key: 'codex',
    name: 'Codex',
    short: 'Codex',
    aliases: ['openai-codex'],
    where: () => path.join(codexHome(), 'sessions'),
    sessions: (projectDir, allProjects) => (allProjects ? allCodexThreads() : findCodexSessions(projectDir)),
    status: (s) => ({ ...codexStatus(s.file), title: s.title, cwd: s.cwd }),
    resolve: resolveCodexSession,
    parse: parseCodexSession,
  },
  antigravity: {
    key: 'antigravity',
    name: 'Antigravity',
    short: 'Antigravity',
    aliases: ['agy', 'antigravity-cli', 'gemini'],
    where: () => path.join(geminiHome(), 'antigravity{,-cli}', 'brain'),
    sessions: (projectDir, allProjects) => (allProjects ? allAgySessions() : findAgySessions(projectDir)),
    status: (s) => {
      const st = { ...agyStatus(s.file), title: s.title, cwd: s.cwd };
      // Antigravity 自己记录的运行状态：仍在跑的不算中断
      if (st.status === 'interrupted' && /RUNNING/.test(s.convStatus || '') && Date.now() - s.mtime < 30 * 60 * 1000) {
        return { ...st, status: 'running', reason: 'Antigravity 显示这个会话仍在运行' };
      }
      return st;
    },
    resolve: resolveAgySession,
    parse: parseAgySession,
  },
};

// 接手方：skill 装到哪里。claude / codex / antigravity 总是安装；其余只在它的主目录已存在时安装
const home = os.homedir();
const RECEIVERS = [
  { key: 'claude', name: 'Claude Code', dir: () => path.join(claudeHome(), 'skills'), always: true, canSpawn: true },
  { key: 'codex', name: 'Codex', dir: () => path.join(codexHome(), 'skills'), always: true },
  { key: 'antigravity', name: 'Antigravity', dir: () => path.join(geminiHome(), 'config', 'skills'), always: true },
  { key: 'agents', name: '通用 ~/.agents（多数遵循 Agent Skills 约定的 Agent）', dir: () => path.join(home, '.agents', 'skills'), always: true },
  { key: 'cursor', name: 'Cursor', dir: () => path.join(home, '.cursor', 'skills') },
  { key: 'copilot', name: 'GitHub Copilot', dir: () => path.join(home, '.copilot', 'skills') },
  { key: 'workbuddy', name: 'WorkBuddy', dir: () => path.join(home, '.workbuddy', 'skills') },
  { key: 'codebuddy', name: 'CodeBuddy', dir: () => path.join(home, '.codebuddy', 'skills') },
  { key: 'trae', name: 'Trae', dir: () => path.join(home, '.trae', 'skills') },
  { key: 'trae-cn', name: 'Trae CN', dir: () => path.join(home, '.trae-cn', 'skills') },
  { key: 'qwen', name: 'Qwen Code', dir: () => path.join(home, '.qwen', 'skills') },
  { key: 'iflow', name: 'iFlow CLI', dir: () => path.join(home, '.iflow', 'skills') },
  { key: 'grok', name: 'Grok CLI', dir: () => path.join(home, '.grok', 'skills') },
  { key: 'kiro', name: 'Kiro', dir: () => path.join(home, '.kiro', 'skills') },
  { key: 'augment', name: 'Augment', dir: () => path.join(home, '.augment', 'skills') },
  { key: 'continue', name: 'Continue', dir: () => path.join(home, '.continue', 'skills') },
  { key: 'windsurf', name: 'Windsurf', dir: () => path.join(home, '.codeium', 'windsurf', 'skills') },
  { key: 'opencode', name: 'OpenCode', dir: () => path.join(home, '.config', 'opencode', 'skills') },
  { key: 'goose', name: 'Goose', dir: () => path.join(home, '.config', 'goose', 'skills') },
  { key: 'crush', name: 'Crush', dir: () => path.join(home, '.config', 'crush', 'skills') },
];

function getSource(name) {
  const k = String(name || '').toLowerCase();
  const s = Object.values(SOURCES).find((x) => x.key === k || x.aliases.includes(k));
  if (!s) throw new Error(`不认识的 Agent「${name}」。能读取会话的有：${Object.values(SOURCES).map((x) => `${x.key}（${x.aliases.join('/')}）`).join('、')}`);
  return s;
}

// 接手方的显示名：已知来源用正式名，其余按用户写的
function agentName(name) {
  if (!name) return null;
  try { return getSource(name).name; } catch { /* 不是来源 */ }
  const r = RECEIVERS.find((x) => x.key === String(name).toLowerCase());
  return r && r.key !== 'agents' ? r.name : name;
}

// from: 来源 key、'auto'（所有来源，排除 exclude）
function sourcesFor(from, exclude) {
  if (from && from !== 'auto' && from !== 'all') return [getSource(from)];
  let ex = null;
  try { ex = exclude ? getSource(exclude).key : null; } catch { /* 接手方不是可读取的来源 */ }
  return Object.values(SOURCES).filter((s) => s.key !== ex);
}

// 列出会话及其状态
function scanSessions(sources, { projectDir, allProjects, sinceHours }) {
  const since = Date.now() - sinceHours * 3600 * 1000;
  const out = [];
  for (const src of sources) {
    let sessions = [];
    try { sessions = src.sessions(projectDir, allProjects, since).filter((s) => s.mtime >= since); } catch { continue; }
    for (const s of sessions) {
      let st;
      try { st = withRunning(src.status(s), s.mtime); } catch { continue; }
      out.push({ source: src.key, sourceName: src.name, id: s.id, file: s.file, mtime: s.mtime, project: st.cwd || s.cwd || (allProjects ? null : projectDir), title: st.title || s.title || null, status: st.status, reason: st.reason });
    }
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}

// 找出要交接的会话。多个来源时：指定 id 就挨个来源找，否则取本项目最近活动的那个
function resolveAny(sources, { projectDir, session }) {
  if (sources.length === 1) return { src: sources[0], s: sources[0].resolve({ projectDir, session }) };
  const errors = [];
  let best = null;
  for (const src of sources) {
    try {
      const s = src.resolve({ projectDir, session });
      if (session) return { src, s };
      const mtime = s.mtime || fs.statSync(s.file).mtimeMs;
      if (!best || mtime > best.mtime) best = { src, s, mtime };
    } catch (e) {
      errors.push(e.message.split('\n')[0]);
    }
  }
  if (best) return best;
  throw new Error(session ? `没有 id 以 ${session} 开头的会话（查找了 ${sources.map((s) => s.name).join('、')}）。` : `项目 ${path.resolve(projectDir)} 没有可接手的会话：\n  ${errors.join('\n  ')}`);
}

module.exports = { SOURCES, RECEIVERS, getSource, agentName, sourcesFor, scanSessions, resolveAny };

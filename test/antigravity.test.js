'use strict';
// Antigravity 来源：解析、项目定位（有无 SQLite 两条路径）、状态检测、端到端命令
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { makeEnv, setOld } = require('./fixtures');
const { makeAgySession, hasSqlite } = require('./agy-fixture');

const env = makeEnv();
test.after(() => fs.rmSync(env.root, { recursive: true, force: true }));
process.env.GEMINI_HOME = env.geminiHome;
const agy = makeAgySession(env);
setOld(agy.file);

const { findAgySessions, resolveAgySession, parseAgySession } = require('../src/antigravity');
const { agyStatus } = require('../src/status');
const { renderHandoff } = require('../src/render');

test('Antigravity：没有 SQLite 时从路径推断项目目录', () => {
  const list = findAgySessions(env.project);
  assert.deepEqual(list.map((s) => s.id), [agy.id]);
  assert.equal(list[0].title, '给页面加一个夜间模式');
});

test('Antigravity：用户原话、工具调用按顺序配上结果、附件', async () => {
  const d = await parseAgySession(resolveAgySession({ projectDir: env.project }));
  assert.deepEqual(d.turns.filter((t) => t.user).map((t) => t.user), ['给页面加一个夜间模式', '按钮放右上角']);
  const all = JSON.stringify(d.turns);
  assert.ok(!all.includes('ADDITIONAL_METADATA'), '注入的元信息不应出现');
  assert.ok(!all.includes('不该出现的思考'), '思考过程不应出现');
  const tools = d.turns[0].items.filter((x) => x.type === 'tool');
  const bash = tools.find((x) => x.name === 'Bash');
  assert.match(bash.result.text, /M src\/theme\.css/);
  assert.ok(!bash.result.text.includes('Created At'));
  assert.equal(tools.find((x) => x.name === 'Edit').result.isError, true);
  assert.deepEqual(d.turns[1].images, ['[附件 shot.png]']);
  assert.ok(d.turns[0].items.some((x) => x.type === 'notice' && /build ok/.test(x.text)));
});

test('Antigravity：改动文件不含 brain 临时脚本，计划和任务取自工件，识别中断', async () => {
  const d = await parseAgySession(resolveAgySession({ projectDir: env.project }));
  assert.deepEqual([...d.files.keys()], [agy.theme], '失败的编辑和 brain 里的脚本不算改动');
  assert.match(d.planText, /CSS 变量/);
  assert.deepEqual(d.tasks.map((t) => t.status), ['completed', 'in_progress', 'pending']);
  assert.match(d.interruption, /Bash/);
  assert.equal(agyStatus(agy.file).status, 'interrupted');
  const doc = renderHandoff(d, null, { to: 'Codex' });
  assert.ok(doc.startsWith('# Antigravity → Codex 交接文档'));
  assert.match(doc, /模型：gemini-test/);
});

test('Antigravity：以正常回复结束、只剩系统消息时算完成', () => {
  const f = path.join(env.root, 'done.jsonl');
  const lines = [
    { type: 'USER_INPUT', content: '<USER_REQUEST>\nhi\n</USER_REQUEST>' },
    { type: 'PLANNER_RESPONSE', content: '你好' },
    { type: 'SYSTEM_MESSAGE', content: 'task finished' },
  ];
  fs.writeFileSync(f, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  assert.equal(agyStatus(f).status, 'done');
});

test('Antigravity：有 SQLite 时用工作区和标题，排除子代理会话', { skip: !hasSqlite && '当前 Node 没有 node:sqlite' }, () => {
  const env2 = makeEnv();
  try {
    const a = makeAgySession(env2, { id: 'sqsqsqsq-1111-2222-3333-444444444444', summaries: true });
    const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'handoff.js'), '--from', 'agy', '--list', '-a', '--json', '--since', '1000000'], {
      encoding: 'utf8',
      env: { ...process.env, GEMINI_HOME: env2.geminiHome },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!/ExperimentalWarning/.test(r.stderr), 'node:sqlite 的实验警告应被静默');
    const list = JSON.parse(r.stdout);
    assert.deepEqual(list.map((s) => s.id), [a.id], '子代理会话不应列出');
    assert.equal(list[0].title, '夜间模式');
    assert.equal(path.resolve(list[0].project).toLowerCase(), path.resolve(env2.project).toLowerCase());
  } finally {
    fs.rmSync(env2.root, { recursive: true, force: true });
  }
});

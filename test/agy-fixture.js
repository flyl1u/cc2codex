'use strict';
// Antigravity 会话：brain/<id>/.system_generated/logs/transcript_full.jsonl，字段取自真实记录，内容是虚构的。
// 含注入元信息的用户输入、带附件的输入、并行工具调用（结果按顺序出现）、失败的编辑、后台任务通知、
// update_steps 任务清单、brain 里的计划工件和临时脚本，最后停在一个没拿到结果的命令上。
// summaries=true 时再写一份 conversation_summaries.db（需要 node:sqlite），外加一个子代理会话。
const fs = require('fs');
const path = require('path');
const { writeJsonl } = require('./fixtures');

const hasSqlite = (() => {
  try { require('node:sqlite'); return true; } catch { return false; }
})();

function makeAgySession(env, { id = 'agagagag-1111-2222-3333-444444444444', summaries = false } = {}) {
  const { project } = env;
  const root = path.join(env.geminiHome, 'antigravity');
  const brain = path.join(root, 'brain', id);
  const file = path.join(brain, '.system_generated', 'logs', 'transcript_full.jsonl');
  const theme = path.join(project, 'src', 'theme.css');
  let n = 0;
  const source = (type) => (type === 'USER_INPUT' ? 'USER_EXPLICIT' : type === 'PLANNER_RESPONSE' || type === 'GENERIC' ? 'MODEL' : 'SYSTEM');
  const step = (type, extra) => ({ step_index: n, source: source(type), type, status: 'DONE', created_at: new Date(Date.UTC(2026, 0, 2, 0, 0, n++)).toISOString(), ...extra });
  const call = (name, args) => ({ name, args });
  const steps = [
    step('USER_INPUT', { content: '<USER_REQUEST>\n给页面加一个夜间模式\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: 2026-01-01T16:00:00-08:00.\n</ADDITIONAL_METADATA>' }),
    step('PLANNER_RESPONSE', {
      model: 'gemini-test',
      thinking: '不该出现的思考',
      tool_calls: [
        call('update_steps', { steps: [{ status: 'in_progress', title: '写夜间配色' }, { status: 'pending', title: '加切换按钮' }] }),
        call('run_command', { CommandLine: `Set-Location ${project}; git status --short`, toolSummary: '看 git 状态' }),
      ],
    }),
    step('GENERIC', { content: 'Created At: 2026-01-01T16:00:01-08:00\nCompleted At: 2026-01-01T16:00:01-08:00\nOK' }),
    step('GENERIC', { content: 'Created At: 2026-01-01T16:00:01-08:00\nCommand exited with code 0.\n\nCommand output:\n M src/theme.css' }),
    step('PLANNER_RESPONSE', { model: 'gemini-test', content: '先改配色。', tool_calls: [call('edit_file', { Path: theme, Target: 'a', Replacement: 'b' })] }),
    step('GENERIC', { status: 'ERROR', error: 'target content not found in the file', content: 'Encountered error in step execution: target content not found in the file' }),
    step('PLANNER_RESPONSE', {
      model: 'gemini-test',
      tool_calls: [
        call('write_file', { Path: theme, Content: 'body.dark { color: #eee; }' }),
        call('write_file', { Path: path.join(brain, 'scratch', 'tmp.ps1'), Content: 'echo 1' }),
      ],
    }),
    step('GENERIC', { content: 'Created At: x\nOK' }),
    step('GENERIC', { content: 'Created At: x\nOK' }),
    step('SYSTEM_MESSAGE', { content: 'The following is a <SYSTEM_MESSAGE> not actually sent by the user.\n\n<SYSTEM_MESSAGE>\n[Message] timestamp=x sender=system priority=MESSAGE_PRIORITY_HIGH content=Task id "t-1" finished with result: build ok\n</SYSTEM_MESSAGE>' }),
    step('ERROR_MESSAGE', { error: 'API error (attempt 1): request failed: connection reset' }),
    step('USER_INPUT', { content: '<USER_REQUEST>\n按钮放右上角\n</USER_REQUEST>', media: [{ mime_type: 'image/png', uri: 'file:///C:/x/.user_uploaded/shot.png' }] }),
    step('PLANNER_RESPONSE', { model: 'gemini-test', content: '好的，开始构建。', tool_calls: [call('run_command', { CommandLine: 'npm run build', toolSummary: '构建' })] }),
  ];
  writeJsonl(file, steps);
  fs.writeFileSync(path.join(brain, 'implementation_plan.md'), '# 夜间模式\n\n用 CSS 变量切换深色主题。\n');
  fs.writeFileSync(path.join(brain, 'task.md'), '- [x] 写夜间配色\n- [/] 加切换按钮\n- [ ] 写测试\n');

  let childId = null;
  if (summaries) {
    childId = 'child000-1111-2222-3333-444444444444';
    writeJsonl(path.join(root, 'brain', childId, '.system_generated', 'logs', 'transcript_full.jsonl'), [step('USER_INPUT', { content: '<USER_REQUEST>\n子代理任务\n</USER_REQUEST>' })]);
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(root, 'conversation_summaries.db'));
    db.exec('create table conversation_summaries (conversation_id text primary key, title text, workspace_uris text, status text, parent_conversation_id text, killed numeric)');
    const ins = db.prepare('insert into conversation_summaries values (?, ?, ?, ?, ?, 0)');
    // 和真实记录一样：file:///d%3A/my-app
    const uri = 'file:///' + encodeURIComponent(project.split(path.sep).join('/').replace(/^\//, '')).replace(/%2F/g, '/');
    ins.run(id, '夜间模式', JSON.stringify([uri]), 'CASCADE_RUN_STATUS_IDLE', '');
    ins.run(childId, '', JSON.stringify([uri]), 'CASCADE_RUN_STATUS_IDLE', id);
    db.close();
  }
  return { id, file, theme, childId };
}

module.exports = { makeAgySession, hasSqlite };

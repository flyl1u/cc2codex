#!/usr/bin/env node
'use strict';
// handoff：把任意已支持 Agent（Claude Code、Codex、Antigravity）的会话整理成交接文档，交给另一个 Agent 接着做
require('../src/cli').main('handoff');

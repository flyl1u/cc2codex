// README banner for cc2codex, built with the Readme-Banner skill:
//   node <readme-banner>/scripts/build.cjs assets/readme/scene.cjs --out assets/readme/output/hero-v3
// Left: name and promise. Right: Claude Code, Codex and Antigravity sessions become one local handoff document that the next agent picks up.
const path = require('node:path');

module.exports = ({ draw: d, sceneDir }) => {
  const icon = (name) => path.join(sceneDir, 'icons', name);
  const rows = [
    { text: 'Your requests', fill: '#F4D786' },
    { text: 'Tasks & plan', fill: '#C9DFC9' },
    { text: 'Changed files', fill: '#CDDDF1' },
    { text: 'Last steps', fill: '#E8D5E8' },
  ];
  const card = { x: 1005, y: 150, w: 250, h: 300 };

  const agents = [
    { name: 'Claude Code', icon: 'claude-code.svg', fill: '#F6DFD2', cy: 178, rot: -3, seed: 2 },
    { name: 'Codex', icon: 'codex.svg', fill: '#DFEAFA', cy: 300, rot: 2, seed: 5 },
    { name: 'Antigravity', icon: 'antigravity.svg', fill: '#E3F1E6', cy: 422, rot: -2, seed: 7 },
  ];
  const next = { cx: 1470, cy: 300, size: 140 };

  const diagram = d.group({
    art:
      // the three agents whose sessions can be read
      agents.map((a) => d.tile({ cx: 700, cy: a.cy, size: 96, fill: a.fill, rotate: a.rot, seed: a.seed, file: icon(a.icon) })).join('')
      // the handoff document in the middle
      + d.box({ x: card.x + 11, y: card.y + 11, w: card.w, h: card.h, fill: '#E7ECDD', rotate: 3, seed: 3 })
      + d.box({ x: card.x, y: card.y, w: card.w, h: card.h, fill: '#FFFDF7', rotate: 1, seed: 4 })
      + d.path(`M${card.x + 4} ${card.y + 48} Q${card.x + 125} ${card.y + 50} ${card.x + card.w - 4} ${card.y + 49}`, { color: '#9C9C8D', width: 1.8 })
      + `<circle cx="${card.x + 22}" cy="${card.y + 24}" r="4" fill="#D89A83"/><circle cx="${card.x + 36}" cy="${card.y + 24}" r="4" fill="#E4C469"/><circle cx="${card.x + 50}" cy="${card.y + 24}" r="4" fill="#9EB59C"/>`
      + rows.map((r, i) => `<rect x="${card.x + 22}" y="${card.y + 82 + i * 54}" width="24" height="24" rx="7" fill="${r.fill}"/>`).join('')
      + d.path(`M${card.x + 232} ${card.y - 22} l9 -14 M${card.x + 254} ${card.y - 8} l16 -5 M${card.x + 212} ${card.y - 28} l-1 -16`, { color: '#BD9744', width: 2.7 })
      // every agent's session flows into the one document
      + agents.map((a) => d.arrow({ from: [915, a.cy], to: [990, 300 + (a.cy - 300) * 0.45], width: 3, head: 14 })).join('')
      // and any agent with skills picks it up
      + d.arrow({ from: [1290, 300], to: [1385, 300], width: 3.2, head: 15 })
      + d.tile({ cx: next.cx, cy: next.cy, size: next.size, fill: '#F4E6C4', rotate: 3, seed: 9, kind: 'check' }),
    labels: [
      ...agents.map((a) => ({ text: a.name, x: 758, y: a.cy - 21, w: 140, h: 40, size: 23, letteringStyle: 'upright', rotate: a.rot / 2 })),
      { text: 'Next agent', x: 1385, y: 380, w: 170, h: 42, size: 27, letteringStyle: 'upright', align: 'center', rotate: 1.5 },
      { text: 'any agent with skills', x: 1365, y: 420, w: 210, h: 32, size: 19, letteringStyle: 'body', align: 'center', color: '#6E7065' },
      { text: 'HANDOFF.md', x: card.x + 66, y: card.y + 7, w: 170, h: 34, size: 22, letteringStyle: 'body', color: '#6E7065', rotate: 1 },
      ...rows.map((r, i) => ({ text: r.text, x: card.x + 58, y: card.y + 73 + i * 54, w: 185, h: 42, size: 25, letteringStyle: 'body', rotate: 1 })),
      { text: 'Picks up where it stopped', x: 960, y: 478, w: 340, h: 44, size: 27, letteringStyle: 'body', align: 'center' },
    ],
  }, { scale: 0.93, origin: [1610, 320] });

  return {
    id: 'hero',
    title: 'cc2codex - hand off a half-finished coding session between AI coding agents',
    description: 'Sessions from Claude Code, Codex or Antigravity become one local HANDOFF.md carrying your requests, tasks and plan, changed files, and the last steps; the next agent, any agent with skills, reads it and picks up where the work stopped.',
    width: 1680,
    height: 640,
    background: d.paper(),
    art:
      d.path('M62 301 Q250 312 512 298', { color: '#F4D786', width: 17, opacity: 0.7 })
      + d.path('M587 146 Q583 309 588 484', { color: '#C9C5B6', width: 1.4, opacity: 0.65 })
      + diagram.art,
    labels: [
      { text: 'Agent handoff', x: 66, y: 171, w: 440, h: 36, size: 23, letteringStyle: 'upright', color: '#6E7065' },
      { text: 'cc2codex', x: 60, y: 192, w: 505, h: 148, size: 100, bold: true, letteringStyle: 'upright', letterSpacing: -3 },
      { text: 'Out of quota? Keep going.', x: 66, y: 335, w: 495, h: 57, size: 32, letteringStyle: 'upright' },
      { text: 'One local handoff doc. No model calls.', x: 68, y: 408, w: 490, h: 42, size: 21, letteringStyle: 'upright', color: '#6E7065' },
      ...diagram.labels,
    ],
    sources: [
      'Antigravity mark: derived from the official favicon at https://antigravity.google/favicon.svg (backdrop removed, opaque gradient), copied from the author fly-island repository (src/assets/brands/marks/antigravity.svg). The mark remains a Google mark.',
      'Claude Code and Codex marks: LobeHub Icons (https://github.com/lobehub/lobe-icons), MIT license, notice in assets/readme/icons/LobeHub-LICENSE.txt. The SVG geometry was taken from the copy embedded in the fly-brief README banner by the same author. Marks remain their respective owners\' marks.',
      'Paper, boxes, document card, arrows, and lettering are original SVG geometry from the Readme-Banner skill helpers; lettering uses bundled Comic Relief and Kalam outlines (SIL OFL).',
      'Claims (offline, no model calls, three readable sources, document contents) are taken from this repository\'s implementation in src/.',
    ],
  };
};

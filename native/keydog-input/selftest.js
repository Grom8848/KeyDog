'use strict';
// 自检：用 Node 启动 keydog-input.exe --selftest，确认 stdout 前若干行是可解析的 NDJSON。
// 固定事件由 Rust 的真实 emit_* 序列化函数输出（与运行期钩子共用同一套代码路径）。
const { spawn } = require('child_process');
const path = require('path');

const exe = process.argv[2] || path.join(__dirname, '..', '..', 'bin', 'keydog-input.exe');
const child = spawn(exe, ['--selftest'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });

let buf = '';
const lines = [];
child.stdout.on('data', (c) => {
  buf += c.toString('utf8');
  let nl;
  while ((nl = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (line) lines.push(line);
  }
});
child.stderr.on('data', (c) => process.stderr.write(c));
child.on('error', (e) => { console.error('spawn error:', e.message); process.exitCode = 1; });
child.on('close', (code) => {
  const want = 8;
  if (lines.length < want) {
    console.error(`FAIL: 只收到 ${lines.length} 行，期望至少 ${want} 行`);
    process.exitCode = 1;
    return;
  }
  let parsed;
  try { parsed = lines.slice(0, want).map((l) => JSON.parse(l)); }
  catch (e) { console.error('FAIL: NDJSON 解析失败:', e.message); process.exitCode = 1; return; }

  const types = parsed.map((e) => e.type).join(',');
  const expected = 'keydown,keyup,keydown,keyup,keydown,keyup,mousemove,mousemove';
  const ok = code === 0
    && types === expected
    && parsed.every((e) => typeof e.time === 'number' && Number.isFinite(e.time))
    && parsed[0].label === 'A' && parsed[0].keycode === 30
    && parsed[0].ctrl === false && parsed[0].meta === false
    && parsed[4].ctrl === true && parsed[4].shift === true
    && parsed[6].x === 123 && parsed[6].y === 456
    && parsed[1].ctrl === undefined; // keyup 载荷不带修饰键字段

  console.log(`SELFTEST ${ok ? 'PASS' : 'FAIL'} exit=${code} lines=${lines.length} types=${types}`);
  console.log(lines.slice(0, want).join('\n'));
  if (!ok) process.exitCode = 1;
});

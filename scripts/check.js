// 本地/CI 快速检查：语法、manifest、必需文件
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
process.chdir(root);
let failed = false;
const fail = (msg) => { console.error('FAIL: ' + msg); failed = true; };
const run = (args) => {
  const r = spawnSync(process.execPath, args, { stdio: 'inherit' });
  if (r.status !== 0) failed = true;
};

for (const f of ['background.js', 'content.js', 'inject.js']) run(['--check', f]);

let m = null;
try { m = JSON.parse(fs.readFileSync('manifest.json', 'utf8')); } catch (e) { fail('manifest JSON: ' + e.message); }
if (m) {
  if (m.plugin_id !== 'ai-playlist') fail('plugin_id');
  if (!m.version) fail('version');
  if (!m.description || m.description.length > 100) fail('description');
  if (m.action?.default_popup !== 'settings.html') fail('action.default_popup');
  for (const f of ['icons/icon128.png', 'icons/author.png', 'settings.html', 'settings.css']) {
    if (!fs.existsSync(f)) fail('missing ' + f);
  }
}

if (failed) process.exit(1);
console.log('all checks passed');

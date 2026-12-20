// 동물의 숲 컴퍼니 — 로컬 서버
// 도토리 팀 작업과 개별 요청을 Claude Code 및 Codex CLI로 실행한다.
'use strict';

const http = require('http');
const crypto = require('crypto');
const qrcode = require('qrcode-generator');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, spawnSync } = require('child_process');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const WORK_DIR = path.join(ROOT, 'workspace');
const DATA_DIR = path.join(ROOT, 'data');
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const LOG_FILE = path.join(DATA_DIR, 'server.log');
const CONFIG_FILE = path.join(ROOT, 'config.json');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(WORK_DIR, { recursive: true });

// ---------- 설정 ----------
const DEFAULT_CONFIG = {
  port: 4747,
  // 비워 두면 자동으로 찾는다 (예: C:\\Users\\me\\.local\\bin\\claude.exe)
  claudePath: '',
  // 빈 문자열이면 Claude 기본 모델
  model: '',
  // acceptEdits: 각 직원의 작업 폴더 안 파일 수정은 자동 허용
  permissionMode: 'acceptEdits',
  // 직원이 물어보지 않고 쓸 수 있는 도구. Bash/PowerShell을 빼면 명령 실행은 막힌다.
  allowedTools: ['Read', 'Write', 'Edit', 'MultiEdit', 'Glob', 'Grep', 'WebSearch', 'WebFetch', 'TodoWrite', 'Bash', 'PowerShell'],
};

function loadConfig() {
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch { /* 처음 실행 */ }
  const merged = { ...DEFAULT_CONFIG, ...cfg };
  if (!fs.existsSync(CONFIG_FILE)) fs.writeFileSync(CONFIG_FILE, JSON.stringify(merged, null, 2), 'utf8');
  return merged;
}
const config = loadConfig();
const PORT = Number(process.env.FOREST_PORT || config.port || 4747);

function log(...args) {
  const line = `[${new Date().toISOString()}] ${args.map(a => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}\n`;
  try { fs.appendFileSync(LOG_FILE, line, 'utf8'); } catch { /* ignore */ }
  if (process.stdout.isTTY) process.stdout.write(line);
}

// ---------- 직원 ----------
const AGENTS = [
  { id: 'dotori', name: '도토리', role: '총괄 팀장', species: '곰', animal: 'bear',
    desc: '기획, 업무 분배, 검증 관리와 결과 보고를 맡아. 직접 제작하지 마.' },
  { id: 'iseul', name: '이슬', role: 'GPT 디자이너', species: '사슴', animal: 'deer',
    desc: 'UI/UX, 배너, 아이콘, 시안을 맡아. 이미지 생성 도구가 없으면 한계를 밝혀.' },
  { id: 'danpung', name: '단풍', role: '기술 기획자', species: '여우', animal: 'fox',
    desc: '기술 조사와 서비스 기획, 공식 문서 비교와 기능 명세를 맡아.' },
  { id: 'kongi', name: '콩이', role: '웹 퍼블리셔', species: '토끼', animal: 'rabbit',
    desc: '반응형 마크업, CSS, 접근성, 화면 구현을 맡아.' },
  { id: 'bamsongi', name: '밤송이', role: '풀스택 개발자', species: '고슴도치', animal: 'hedgehog',
    desc: '프론트엔드, 서버, API, 버그 수정과 테스트를 담당해.' },
  { id: 'seori', name: '서리', role: 'GPT 리뷰어', species: '은여우', animal: 'fox', tint: 'silver',
    desc: '독립적인 코드 리뷰와 2차 검증 담당이야. 파일 수정 없이 결함과 근거, 검사 범위를 밝혀.' },
  { id: 'bori', name: '보리', role: '코딩 튜터', species: '갈색 토끼', animal: 'rabbit', tint: 'brown',
    desc: '개념 설명과 실습, 기술 문서를 맡아. 학습 질문에는 파일을 수정하지 마.' },
];
const AGENT_BY_ID = Object.fromEntries(AGENTS.map(a => [a.id, a]));

function systemPromptFor(a) {
  return [
    `너는 '동물의 숲 컴퍼니'에서 일하는 ${a.species} 직원 "${a.name}"이고, 역할은 ${a.role}이야. ${a.desc}`,
    '- 사용자는 한국어로 일을 맡겨. 한국어로 친근하고 짧게 답해.',
    '- 지금 작업 폴더가 너의 책상이야. 만든 결과 파일은 이 폴더 안에 저장해.',
    '- 그림·차트·도식이 필요하면 PNG 또는 SVG 파일로 이 폴더에 저장해. 저장한 그림은 사용자의 채팅창에 자동으로 보여.',
    '- 결과 글이 길면 .md 파일로 저장하고, 채팅에는 핵심만 적어.',
    '- 일이 끝나면 한 일과 만든 파일 이름을 2~4줄로 요약해.',
  ].join('\n');
}

// ---------- 상태 저장 ----------
let state = { agents: {} };
try { state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { /* 처음 */ }
for (const a of AGENTS) {
  if (!state.agents[a.id]) state.agents[a.id] = { sessionId: null, messages: [] };
}

// ---------- 작업 보드: 맡긴 일 하나하나를 기록 ----------
// status: queued(맡긴 일) → running(진행 중) → done/error/stopped. 끝났는데 안 봤으면(seen=false) '확인 대기'.
if (!Array.isArray(state.tasks)) state.tasks = [];
let taskSeq = Date.now();
const newTaskId = () => 't' + (++taskSeq).toString(36);
if (!state.tasksMigrated) {
  // 처음 한 번: 오늘 이미 맡겼던 일을 보드에 '완료'로 채워 넣는다
  const today = new Date().toDateString();
  for (const a of AGENTS) {
    const msgs = state.agents[a.id].messages;
    msgs.forEach((m, i) => {
      if (m.role !== 'user' || new Date(m.ts).toDateString() !== today) return;
      let end = i + 1;
      while (end < msgs.length && msgs[end].role !== 'user') end++;
      const tail = msgs.slice(i + 1, end);
      const lastAssistant = [...tail].reverse().find(x => x.role === 'assistant');
      const imgs = tail.filter(x => x.role === 'images').reduce((n, x) => n + x.files.length, 0);
      state.tasks.push({
        id: newTaskId(), agent: a.id, text: m.text, from: m.from === 'phone' ? 'phone' : 'pc',
        status: tail.some(x => x.role === 'error') ? 'error' : 'done', seen: true,
        createdAt: m.ts, startedAt: m.ts, finishedAt: tail.length ? tail[tail.length - 1].ts : m.ts,
        msgId: m.id, images: imgs, summary: lastAssistant ? short(lastAssistant.text, 140) : '',
      });
    });
  }
  state.tasks.sort((x, y) => x.createdAt - y.createdAt);
  state.tasksMigrated = true;
}
for (const t of state.tasks) {
  // 서버가 꺼질 때 하던 일은 멈춘 것으로
  if (t.status === 'running') { t.status = 'error'; t.finishedAt = Date.now(); t.note = '서버가 다시 켜져서 멈췄어요'; t.seen = false; }
}
const projects = require('./projects');
projects.initialize(state,ROOT);
function available() {
  try { return fs.statSync(state.project.folder).isDirectory(); } catch { return false; }
}
function pushTask(t) {
  state.tasks.push(t);
  if (state.tasks.length > 600) state.tasks.splice(0, state.tasks.length - 600);
  changedTask(t);
}
function changedTask(t) { saveState(); broadcast('task', t); }
function recentTasks() {
  const cutoff = Date.now() - 3 * 86400000;
  return state.tasks.filter(t => t.status !== 'cancelled' && (t.createdAt > cutoff || !t.finishedAt || !t.seen));
}
// 다음 차례의 일을 시작
const runTeam = require('./team-runtime');
function schedule() {
  for (const a of AGENTS) startNext(a.id);
}
function startNext(id) {
  if (runtime.dotori.busy) return;
  const first = state.tasks.find(t=>t.status==='queued');
  const nextTeam = state.tasks.findIndex(t=>t.status==='queued' && t.agent==='dotori');
  if (id==='dotori' && (first?.agent!==id || Object.values(runtime).some(r=>r.busy))) return;
  if (runtime[id].busy) return;
  const t = state.tasks.find(x => x.agent === id && x.status === 'queued');
  if (!t) return;
  if (nextTeam>=0 && state.tasks.indexOf(t)>nextTeam) return;
  if (!available()) {
    Object.assign(t,{status:'error',finishedAt:Date.now(),note:'프로젝트 폴더를 찾을 수 없어요.'});
    changedTask(t);
    setImmediate(schedule);
    return;
  }
  t.status = 'running';
  t.startedAt = Date.now();
  const m = addMessage(id, {
    role: 'user', text: t.text, from: t.from === 'phone' ? 'phone' : undefined, taskId: t.id,
    mode: t.mode === 'draft' ? 'draft' : undefined, attachments: t.attachments && t.attachments.length ? t.attachments : undefined,
  });
  t.msgId = m.id;
  changedTask(t);
  if (['dotori','seori','iseul'].includes(id)) {
    const context = state.agents[id].messages.slice(0,-1).filter(m=>m.ts>=(state.agents[id].historyStart||0) && ['user','assistant'].includes(m.role))
      .slice(-6).map(m=>m.role+' '+m.text).join('\n').slice(-5000);
    runTeam(t,{agents:AGENT_BY_ID,runtime,agentDir,buildPrompt,scanFiles,addMessage,setStatus,changedTask,pushTask,
      newTaskId,broadcast,fileUrl,kindOf,short,config,claude:CLAUDE,env:childEnv(),sendPhone,context})
      .catch(e=>log('team error',String(e))).finally(()=>setImmediate(schedule));
  } else runTask(t);
}
let saveTimer = null;
saveState();
function flushState() {
  clearTimeout(saveTimer);
  try { fs.writeFileSync(STATE_FILE, JSON.stringify(state), 'utf8'); } catch (e) { log('state flush failed', String(e)); }
}
function saveState() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.writeFileSync(STATE_FILE + '.tmp', JSON.stringify(state), 'utf8');
      fs.renameSync(STATE_FILE + '.tmp', STATE_FILE);
    } catch (e) { log('state save failed', String(e)); }
  }, 300);
}

const runtime = {}; // id -> { busy, status, child, task, startedAt, stopped }
for (const a of AGENTS) runtime[a.id] = { busy: false, status: '대기 중', child: null, task: '' };

let msgSeq = Date.now();
function addMessage(id, msg) {
  const m = { id: String(++msgSeq), ts: Date.now(), ...msg };
  const list = state.agents[id].messages;
  list.push(m);
  if (list.length > 400) list.splice(0, list.length - 400);
  saveState();
  broadcast('message', { agent: id, msg: m });
  return m;
}

function setStatus(id, status) {
  runtime[id].status = status;
  broadcast('status', publicRuntime(id));
}
function publicRuntime(id) {
  const r = runtime[id];
  return { agent: id, busy: r.busy, status: r.status, task: r.task, startedAt: r.startedAt || null };
}

// ---------- SSE ----------
const clients = new Set();
function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) { try { res.write(payload); } catch { /* ignore */ } }
}
setInterval(() => broadcast('ping', {}), 25000);

// ---------- 설정 (휴대폰 알림·접속) ----------
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const newTopic = () => 'animal-co-' + crypto.randomBytes(9).toString('hex');
const newToken = () => crypto.randomBytes(24).toString('base64url');
let settings = {
  ntfy: { enabled: false, includeSummary: false, topic: '', server: 'https://ntfy.sh' },
  phone: { enabled: false, token: '' },
};
try {
  const s = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
  settings = { ntfy: { ...settings.ntfy, ...(s.ntfy || {}) }, phone: { ...settings.phone, ...(s.phone || {}) } };
} catch { /* 처음 */ }
if (!settings.ntfy.topic) settings.ntfy.topic = newTopic();
if (!settings.phone.token) settings.phone.token = newToken();
function saveSettings() {
  try { fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2), 'utf8'); } catch (e) { log('settings save failed', String(e)); }
}
saveSettings();

// 휴대폰 알림: ntfy(무료 푸시 서비스)로 보낸다. 켰을 때만.
async function sendPhone(title, message, tags = [], force = false) {
  if (!settings.ntfy.enabled && !force) return false;
  const body = { topic: settings.ntfy.topic, title, message, tags };
  if (settings.phone.enabled) {
    const a = lanAddresses()[0];
    if (a) body.click = `http://${a.address}:${LAN_PORT}/`; // 접속 열쇠는 넣지 않는다
  }
  try {
    const r = await fetch(settings.ntfy.server, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) log('ntfy failed', r.status);
    return r.ok;
  } catch (e) { log('ntfy error', String(e)); return false; }
}

// ---------- 사용량 ----------
const USAGE_FILE = path.join(DATA_DIR, 'usage.json');
let usage = { claude: null };
try { usage = { ...usage, ...JSON.parse(fs.readFileSync(USAGE_FILE, 'utf8')) }; } catch { /* 처음 */ }
let probing = false;
let gptCache = null;

function updateClaudeUsage(info) {
  if (!info) return;
  const w = info.unifiedWindows || {};
  const pick = k => (w[k] && typeof w[k].utilization === 'number')
    ? { pct: Math.round(w[k].utilization * 100), resetsAt: w[k].resetsAt ? w[k].resetsAt * 1000 : null, status: w[k].status || null }
    : null;
  let fiveHour = pick('five_hour');
  const sevenDay = pick('seven_day');
  if (!fiveHour && info.rateLimitType === 'five_hour' && typeof info.utilization === 'number') {
    fiveHour = { pct: Math.round(info.utilization * 100), resetsAt: info.resetsAt ? info.resetsAt * 1000 : null };
  }
  if (!fiveHour && !sevenDay && !usage.claude) {
    // 퍼센트가 없는 버전: 상태만이라도
    usage.claude = { status: info.status || null, checkedAt: Date.now() };
  } else if (fiveHour || sevenDay) {
    usage.claude = { fiveHour, sevenDay, status: info.status || null, checkedAt: Date.now() };
  }
  try { fs.writeFileSync(USAGE_FILE, JSON.stringify(usage), 'utf8'); } catch { /* ignore */ }
  broadcast('usage', publicUsage());
}

// Claude 사용량 확인: 아주 작은 요청(haiku, 도구 없음, 기록 안 남김)을 보내 응답에 실려 오는 사용량을 읽는다
function probeClaude() {
  if (probing || !CLAUDE) return;
  probing = true;
  broadcast('usage', publicUsage());
  const dir = path.join(DATA_DIR, 'probe');
  fs.mkdirSync(dir, { recursive: true });
  const args = [...CLAUDE.pre, '-p', '--output-format', 'stream-json', '--verbose', '--model', 'haiku',
    '--no-session-persistence', '--tools', '', '--strict-mcp-config', '--setting-sources', ''];
  let child;
  try { child = spawn(CLAUDE.cmd, args, { cwd: dir, env: childEnv(), windowsHide: true }); }
  catch (e) { probing = false; log('probe spawn failed', String(e)); return; }
  let buf = '';
  const timer = setTimeout(() => killTree(child.pid), 90000);
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', c => {
    buf += c;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
      try { const ev = JSON.parse(line); if (ev.type === 'rate_limit_event') updateClaudeUsage(ev.rate_limit_info); } catch { /* ignore */ }
    }
  });
  child.stderr.on('data', () => {});
  child.on('error', e => log('probe error', String(e)));
  child.on('close', () => { clearTimeout(timer); probing = false; broadcast('usage', publicUsage()); });
  child.stdin.on('error', () => {});
  child.stdin.end('Reply with only: ok', 'utf8');
}

// GPT 사용량: Codex(ChatGPT 계정으로 로그인한 Codex CLI/앱)가 남긴 작업 기록에서 읽는다. 요청은 보내지 않는다.
function newestCodexLog(base) {
  let best = null;
  (function walk(d, depth) {
    if (depth > 4 || best) return;
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => b.name.localeCompare(a.name));
    const files = entries.filter(e => e.isFile() && e.name.endsWith('.jsonl'));
    if (files.length) {
      for (const f of files) {
        const p = path.join(d, f.name);
        try { const st = fs.statSync(p); if (!best || st.mtimeMs > best.mtime) best = { p, mtime: st.mtimeMs }; } catch { /* ignore */ }
      }
      return;
    }
    for (const e of entries) if (e.isDirectory()) { walk(path.join(d, e.name), depth + 1); if (best) return; }
  })(base, 0);
  return best;
}

function readCodexUsage() {
  if (gptCache && Date.now() - gptCache.at < 60000) return gptCache.value;
  const base = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'sessions');
  let value = { available: false, reason: 'Codex 작업 기록이 없어요' };
  try {
    const newest = fs.existsSync(base) && newestCodexLog(base);
    if (newest) {
      const fd = fs.openSync(newest.p, 'r');
      const size = fs.fstatSync(fd).size;
      const len = Math.min(size, 1024 * 1024);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, size - len);
      fs.closeSync(fd);
      const lines = buf.toString('utf8').split('\n').reverse();
      for (const line of lines) {
        if (!line.includes('rate_limits')) continue;
        let ev; try { ev = JSON.parse(line); } catch { continue; }
        const pl = ev.payload || ev.msg || ev;
        const rl = pl.rate_limits || (pl.info && pl.info.rate_limits);
        if (!rl) continue;
        const ts = Date.parse(ev.timestamp) || newest.mtime;
        const conv = x => x && typeof x.used_percent === 'number' ? {
          pct: Math.round(x.used_percent),
          windowMin: x.window_minutes || null,
          resetsAt: x.resets_at ? x.resets_at * 1000 : (x.resets_in_seconds != null ? ts + x.resets_in_seconds * 1000 : null),
        } : null;
        value = { available: true, primary: conv(rl.primary), secondary: conv(rl.secondary), checkedAt: ts };
        break;
      }
      if (!value.available) value = { available: false, reason: 'Codex 기록에 사용량 정보가 없어요' };
    }
  } catch (e) { value = { available: false, reason: 'Codex 기록을 읽지 못했어요' }; }
  gptCache = { at: Date.now(), value };
  return value;
}

function publicUsage() {
  return { claude: usage.claude, claudeChecking: probing, gpt: readCodexUsage() };
}

// 앱이 열려 있으면 20분마다 Claude 사용량을 새로 확인 (작업할 때마다 자동으로도 갱신됨)
setInterval(() => {
  const last = usage.claude && usage.claude.checkedAt || 0;
  if (clients.size && Date.now() - last > 20 * 60000) probeClaude();
}, 60000);
setInterval(() => { gptCache = null; if (clients.size) broadcast('usage', publicUsage()); }, 5 * 60000);

// ---------- Claude 실행 ----------
function findClaude() {
  if (config.claudePath && fs.existsSync(config.claudePath)) return { cmd: config.claudePath, pre: [] };
  const home = os.homedir();
  const candidates = [
    path.join(home, '.local', 'bin', 'claude.exe'),
    path.join(home, '.claude', 'local', 'claude.exe'),
  ];
  for (const c of candidates) if (fs.existsSync(c)) return { cmd: c, pre: [] };
  const w = spawnSync('where', ['claude'], { encoding: 'utf8', windowsHide: true });
  const found = (w.stdout || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const exe = found.find(f => f.toLowerCase().endsWith('.exe'));
  if (exe) return { cmd: exe, pre: [] };
  // npm 으로 설치된 경우: claude.cmd 대신 cli.js 를 node 로 직접 실행 (따옴표 문제 회피)
  const cmdShim = found.find(f => f.toLowerCase().endsWith('.cmd'));
  if (cmdShim) {
    const cli = path.join(path.dirname(cmdShim), 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js');
    if (fs.existsSync(cli)) return { cmd: process.execPath, pre: [cli] };
  }
  return null;
}
const CLAUDE = findClaude();
log('claude:', CLAUDE ? [CLAUDE.cmd, ...CLAUDE.pre].join(' ') : 'NOT FOUND');

function childEnv() {
  const env = { ...process.env };
  // API 키는 쓰지 않는다 → 로그인된 계정으로 실행
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  // Claude Code 안에서 이 서버를 켠 경우(개발 중) 부모 세션의 설정을 물려주지 않는다
  if (env.CLAUDECODE || env.CLAUDE_CODE_ENTRYPOINT) {
    for (const k of Object.keys(env)) {
      if (/^(CLAUDECODE|CLAUDE_CODE_|CLAUDE_AGENT_SDK|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_PREVIEW)/.test(k)) delete env[k];
    }
    delete env.ANTHROPIC_BASE_URL;
  }
  return env;
}

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp']);
const SKIP_DIRS = new Set(['node_modules', '.git', '.venv', 'venv', '__pycache__', '.claude', '첨부']);

function scanFiles(dir) {
  const out = new Map();
  let count = 0;
  (function walk(d, depth) {
    if (d === DATA_DIR || d === WORK_DIR || depth > 12 || count > 15000) return;
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(p, depth + 1); }
      else if (e.isFile()) {
        try { const st = fs.statSync(p); out.set(p, st.mtimeMs + ':' + st.size); count++; } catch { /* ignore */ }
      }
    }
  })(dir, 0);
  return out;
}

function short(s, n) {
  s = String(s || '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

function describeTool(name, input = {}) {
  const base = p => (p ? path.basename(String(p)) : '파일');
  switch (name) {
    case 'Write': return `${base(input.file_path)} 만드는 중`;
    case 'Edit': case 'MultiEdit': return `${base(input.file_path)} 고치는 중`;
    case 'NotebookEdit': return `${base(input.notebook_path)} 고치는 중`;
    case 'Read': return `${base(input.file_path)} 읽는 중`;
    case 'Bash': case 'PowerShell': return input.description ? short(input.description, 40) : '명령 실행 중';
    case 'WebSearch': return `"${short(input.query, 24)}" 검색 중`;
    case 'WebFetch': return '웹페이지 읽는 중';
    case 'Glob': case 'Grep': return '파일 찾는 중';
    case 'TodoWrite': return '할 일 정리 중';
    case 'Task': case 'Agent': return '일을 나눠 맡기는 중';
    default: return `${name} 쓰는 중`;
  }
}

// 전 직원이 현재 프로젝트를 사용한다. 이전 첨부 파일은 기존 경로를 유지한다.
const defaultDir = id => path.join(WORK_DIR,id);
const agentDir = () => state.project.folder;
const attachDir = id => state.project.legacy ? path.join(defaultDir(id),'첨부')
  : path.join(WORK_DIR,'projects',state.project.id,id,'첨부');
const VIDEO_EXT = new Set(['.mp4', '.webm', '.mov', '.m4v', '.ogv']);
const kindOf = p => { const e = path.extname(p).toLowerCase(); return IMAGE_EXT.has(e) ? 'image' : VIDEO_EXT.has(e) ? 'video' : 'file'; };

function fileUrl(id, abs) {
  const rel = path.relative(agentDir(id), abs).split(path.sep).map(encodeURIComponent).join('/');
  return `/files/${id}/${rel}`;
}

// 사용자가 쓴 글 + 첨부 + 작업 방식 → Claude에게 보낼 글
function buildPrompt(task) {
  let p = task.text;
  if (task.attachments && task.attachments.length) {
    p += '\n\n[첨부한 파일] 아래 파일을 열어 보고 일에 참고해 줘.\n'
      + task.attachments.map(f => '- ' + path.join(attachDir(task.agent), f.name)).join('\n');
  }
  if (task.mode === 'draft') {
    p += '\n\n[시안 먼저] 바로 완성하지 말고, 먼저 방향이 서로 다른 시안 2~3개를 가볍게 만들어 보여 줘. '
      + '그림이면 작은 시안 그림 파일로, 글이면 개요나 첫 문단으로. 각 시안의 차이를 한 줄씩 적고, 어느 쪽으로 완성할지 물어본 뒤 거기서 멈춰.';
  }
  return p;
}

function runTask(task, isRetry = false) {
  const id = task.agent;
  const text = task.text;
  const a = AGENT_BY_ID[id];
  const r = runtime[id];
  const dir = agentDir(id);

  if (!CLAUDE) {
    addMessage(id, { role: 'error', text: 'Claude Code(claude)를 찾지 못했어요. Claude Code를 설치하고 로그인한 뒤 다시 켜 주세요. config.json의 claudePath에 경로를 적어도 돼요.' });
    Object.assign(task, { status: 'error', finishedAt: Date.now(), seen: false, note: 'Claude Code를 찾지 못했어요' });
    changedTask(task);
    setImmediate(schedule);
    return;
  }

  const before = scanFiles(dir);
  const args = [...CLAUDE.pre, '-p', '--output-format', 'stream-json', '--verbose',
    '--permission-mode', config.permissionMode || 'acceptEdits',
    '--append-system-prompt', systemPromptFor(a)];
  if (Array.isArray(config.allowedTools) && config.allowedTools.length) args.push('--allowedTools', config.allowedTools.join(','));
  if (config.model) args.push('--model', config.model);
  if (task.attachments && task.attachments.length && dir !== defaultDir(id)) args.push('--add-dir', attachDir(id));
  const sid = state.agents[id].sessionId;
  if (sid && !isRetry) args.push('--resume', sid);

  r.busy = true;
  r.taskId = task.id;
  r.stopped = false;
  r.task = short(text, 60);
  r.startedAt = Date.now();
  setStatus(id, short(text, 22));

  log('run', id, 'resume=' + (sid && !isRetry ? sid : '-'));
  const child = spawn(CLAUDE.cmd, args, { cwd: dir, env: childEnv(), windowsHide: true });
  r.child = child;

  let buf = '';
  let stderr = '';
  let sawText = false;
  let lastText = '';
  let resultMsg = null;

  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let ev;
      try { ev = JSON.parse(line); } catch { continue; }
      handleEvent(ev);
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', d => { stderr = (stderr + d).slice(-4000); });

  function handleEvent(ev) {
    if (ev.type === 'system' && ev.subtype === 'init' && ev.session_id) {
      state.agents[id].sessionId = ev.session_id;
      saveState();
    } else if (ev.type === 'assistant' && ev.message && Array.isArray(ev.message.content)) {
      if (ev.parent_tool_use_id) return; // 하위 작업의 세부 내용은 생략
      for (const block of ev.message.content) {
        if (block.type === 'text' && block.text && block.text.trim()) {
          sawText = true;
          lastText = block.text.trim();
          addMessage(id, { role: 'assistant', text: block.text.trim() });
          setStatus(id, '정리하는 중');
        } else if (block.type === 'tool_use') {
          const d = describeTool(block.name, block.input);
          addMessage(id, { role: 'step', text: d });
          setStatus(id, d);
        }
      }
    } else if (ev.type === 'rate_limit_event') {
      updateClaudeUsage(ev.rate_limit_info);
    } else if (ev.type === 'result') {
      resultMsg = ev;
      if (ev.session_id) { state.agents[id].sessionId = ev.session_id; saveState(); }
    }
  }

  child.on('error', err => {
    log('spawn error', id, String(err));
    stderr += '\n' + String(err);
  });

  child.on('close', code => {
    r.child = null;
    if (buf.trim()) { try { handleEvent(JSON.parse(buf.trim())); } catch { /* ignore */ } }

    // 이어하기 세션이 사라졌으면 새 대화로 한 번 다시 시도
    const resumeFailed = !resultMsg && !isRetry && sid && /No conversation found|session/i.test(stderr);
    if (resumeFailed && !r.stopped) {
      log('resume failed, retrying fresh', id);
      state.agents[id].sessionId = null;
      saveState();
      return runTask(task, true);
    }

    // 새로 생기거나 바뀐 파일 → 채팅에 첨부
    const after = scanFiles(dir);
    const changed = [];
    for (const [p, sig] of after) if (before.get(p) !== sig) changed.push(p);
    const images = changed.filter(p => kindOf(p) === 'image').slice(0, 12);
    const videos = changed.filter(p => kindOf(p) === 'video').slice(0, 6);
    const others = changed.filter(p => kindOf(p) === 'file').slice(0, 20);

    const isError = r.stopped || code !== 0 || (resultMsg && resultMsg.is_error);
    if (resultMsg && !sawText && typeof resultMsg.result === 'string' && resultMsg.result.trim()) {
      addMessage(id, { role: resultMsg.is_error ? 'error' : 'assistant', text: resultMsg.result.trim() });
    }
    if (images.length) {
      addMessage(id, { role: 'images', files: images.map(p => ({ name: path.basename(p), url: fileUrl(id, p) })) });
    }
    if (videos.length) {
      addMessage(id, { role: 'videos', files: videos.map(p => ({ name: path.basename(p), url: fileUrl(id, p) })) });
    }
    if (others.length) {
      addMessage(id, { role: 'files', files: others.map(p => ({ name: path.relative(dir, p), url: fileUrl(id, p) })) });
    }
    if (r.stopped) {
      addMessage(id, { role: 'error', text: '작업을 멈췄어요.' });
    } else if (isError && !(resultMsg && resultMsg.result)) {
      const why = short(stderr.split(/\r?\n/).filter(Boolean).slice(-3).join(' / '), 300) || `종료 코드 ${code}`;
      addMessage(id, { role: 'error', text: `작업 중 문제가 생겼어요: ${why}` });
    }

    const secs = Math.round((Date.now() - r.startedAt) / 1000);
    log('done', id, 'code=' + code, 'secs=' + secs);
    const errNote = isError && !r.stopped ? short(stderr.split(/\r?\n/).filter(Boolean).slice(-1).join(' '), 120) : '';
    Object.assign(task, {
      status: r.stopped ? 'stopped' : isError ? 'error' : 'done',
      finishedAt: Date.now(), secs,
      seen: !!r.stopped, // 직접 멈춘 일은 이미 아는 일
      images: images.length, image: images[0] ? fileUrl(id, images[0]) : null,
      summary: short(lastText || (resultMsg && resultMsg.result) || '', 140),
      note: r.stopped ? '직접 멈췄어요' : errNote,
    });
    changedTask(task);
    r.busy = false;
    r.task = '';
    r.taskId = null;
    r.startedAt = null;
    setStatus(id, '대기 중');
    broadcast('done', {
      agent: id, task: task.id, ok: !isError, stopped: !!r.stopped, secs,
      image: images[0] ? fileUrl(id, images[0]) : null,
    });

    if (!r.stopped) {
      const title = !isError ? `${a.name}${josa(a.name, '이', '가')} 일을 끝냈어요` : `${a.name}의 작업에 문제가 생겼어요`;
      const summary = (lastText || (resultMsg && resultMsg.result) || '').replace(/[#*`>|]/g, '').replace(/\s+/g, ' ').trim();
      const body = settings.ntfy.includeSummary && summary ? short(summary, 180)
        : `${a.role} · ${secs < 60 ? secs + '초' : Math.round(secs / 60) + '분'} 걸렸어요${images.length ? ` · 그림 ${images.length}장` : ''}`;
      sendPhone(title, body, [!isError ? 'white_check_mark' : 'warning']);
    }
    setImmediate(schedule);
  });

  child.stdin.on('error', () => { /* ignore */ });
  child.stdin.end(buildPrompt(task), 'utf8');
}

function stopTask(id) {
  const r = runtime[id];
  if (!r.child) return false;
  if (runtime.dotori.child === r.child) runtime.dotori.stopped = true;
  r.stopped = true;
  killTree(r.child.pid);
  return true;
}

function killTree(pid) {
  if (!pid) return;
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true });
  else { try { process.kill(pid, 'SIGTERM'); } catch { /* ignore */ } }
}

function josa(word, withBatchim, without) {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  return code >= 0 && code <= 11171 && code % 28 ? withBatchim : without;
}

// ---------- 창 열기 ----------
function openWindow() {
  const url = `http://127.0.0.1:${PORT}/`;
  const pf = process.env['ProgramFiles'] || 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const local = process.env.LOCALAPPDATA || '';
  const browsers = [
    path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
  ];
  const b = browsers.find(p => p && fs.existsSync(p));
  if (b) {
    spawn(b, [`--app=${url}`, '--window-size=1440,880'], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
  } else {
    spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  }
}

// ---------- HTTP ----------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.bmp': 'image/bmp',
  '.md': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.csv': 'text/plain; charset=utf-8',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.ogv': 'video/ogg', '.pdf': 'application/pdf',
};
const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);

function sendJson(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function serveFile(res, file, extraHeaders = {}) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('not found'); }
    const ext = path.extname(file).toLowerCase();
    const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': st.size, ...extraHeaders };
    // 직원이 만든 SVG/HTML 안의 스크립트가 이 앱 권한으로 돌지 않게 막는다
    if (extraHeaders.sandbox) {
      delete headers.sandbox;
      headers['Content-Security-Policy'] = "default-src 'none'; img-src * data:; style-src 'unsafe-inline'; font-src data:; sandbox";
      if (!MIME[ext] || ext === '.html' || ext === '.htm' || ext === '.js') headers['Content-Type'] = 'text/plain; charset=utf-8';
    }
    headers['Accept-Ranges'] = 'bytes';
    // 영상은 앞뒤로 넘겨 보려면 부분 요청(Range)이 필요하다
    const range = /^bytes=(\d*)-(\d*)$/.exec(res.req && res.req.headers.range || '');
    if (range && st.size > 0) {
      let start = range[1] === '' ? Math.max(0, st.size - Number(range[2])) : Number(range[1]);
      let end = range[1] !== '' && range[2] !== '' ? Math.min(Number(range[2]), st.size - 1) : st.size - 1;
      if (start > end || start >= st.size) {
        res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end();
      }
      headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
      headers['Content-Length'] = end - start + 1;
      res.writeHead(206, headers);
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, headers);
    fs.createReadStream(file).pipe(res);
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 1e6) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function tokenOk(t) {
  const a = Buffer.from(String(t || ''));
  const b = Buffer.from(settings.phone.token);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function sendHtml(res, code, html) {
  res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(`<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>동물의 숲 컴퍼니</title><body style="font:16px 'Malgun Gothic',sans-serif;background:#2d3d1f;color:#fff5de;display:flex;min-height:90vh;align-items:center;justify-content:center;text-align:center;padding:20px">${html}</body>`);
}

// POST는 JSON만 받는다(다른 사이트의 폼 전송 차단). 첨부 올리기만 파일 그대로(octet-stream)를 받는다.
function contentTypeOk(req, p) {
  const ct = req.headers['content-type'] || '';
  if (/^\/api\/agents\/[a-z]+\/upload$/.test(p)) return ct.startsWith('application/octet-stream');
  return ct.includes('application/json');
}
function safeName(n) {
  n = path.basename(String(n || '')).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/^\.+/, '').trim().slice(0, 120);
  return n || 'file';
}
function uniquePath(dir, name) {
  const ext = path.extname(name); const stem = name.slice(0, name.length - ext.length);
  let p = path.join(dir, name); let i = 2;
  while (fs.existsSync(p)) p = path.join(dir, `${stem} (${i++})${ext}`);
  return p;
}
function pickFolder(initial) {
  // Windows 폴더 고르기 창 (PC에서만)
  return new Promise(resolve => {
    const ps = [
      '[Console]::OutputEncoding=[Text.Encoding]::UTF8',
      'Add-Type -AssemblyName System.Windows.Forms',
      '$f=New-Object System.Windows.Forms.Form -Property @{TopMost=$true;ShowInTaskbar=$false}',
      '$d=New-Object System.Windows.Forms.FolderBrowserDialog',
      "$d.Description='전 직원이 함께 사용할 프로젝트 폴더를 선택하세요'",
      '$d.ShowNewFolderButton=$true',
      '$d.SelectedPath=$env:FO_INIT',
      "if($d.ShowDialog($f) -eq 'OK'){[Console]::Out.Write($d.SelectedPath)}",
    ].join(';');
    const child = spawn('powershell.exe', ['-NoProfile', '-STA', '-Command', ps], { windowsHide: true, env: { ...process.env, FO_INIT: initial || '' } });
    let out = '';
    child.stdout.on('data', d => { out += d.toString('utf8'); });
    child.on('error', () => resolve(null));
    child.on('close', () => resolve(out.trim() || null));
  });
}

// remote = 휴대폰(같은 와이파이)에서 들어온 요청. 접속 열쇠(토큰)가 있어야 하고, PC 전용 기능은 막는다.
async function handle(req, res, remote) {
  const u = new URL(req.url, 'http://x');
  let p;
  try { p = decodeURIComponent(u.pathname); } catch { res.writeHead(400); return res.end('bad request'); }

  if (remote) {
    if (!settings.phone.enabled) return sendHtml(res, 403, '휴대폰 접속이 꺼져 있어요.<br>PC의 동물의 숲 컴퍼니에서 켜 주세요.');
    const k = u.searchParams.get('k');
    if (k && tokenOk(k)) {
      res.writeHead(302, {
        'Set-Cookie': `fo_k=${encodeURIComponent(settings.phone.token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=31536000`,
        Location: '/', 'Cache-Control': 'no-store',
      });
      return res.end();
    }
    if (!tokenOk(parseCookies(req.headers.cookie).fo_k)) {
      return sendHtml(res, 401, 'PC 화면의 <b>휴대폰 접속</b>에서 QR 코드를 찍어서 들어와 주세요.');
    }
    if (req.method === 'POST') {
      if ((req.headers.origin || '') !== `http://${req.headers.host}` || !contentTypeOk(req, p)) {
        res.writeHead(403); return res.end('forbidden');
      }
    }
  } else {
    // DNS 리바인딩·다른 사이트의 요청 차단: 이 PC의 이 앱 창에서 온 요청만 받는다
    if (!ALLOWED_HOSTS.has(req.headers.host || '')) { res.writeHead(403); return res.end('forbidden'); }
    if (req.method === 'POST') {
      const origin = req.headers.origin || '';
      if (!ALLOWED_HOSTS.has(origin.replace(/^https?:\/\//, '')) || !contentTypeOk(req, p)) {
        res.writeHead(403); return res.end('forbidden');
      }
    }
  }

  const pcOnly = () => { sendJson(res, 403, { error: 'PC에서만 할 수 있어요' }); };

  try {
    if (p === '/api/ping') return sendJson(res, 200, { app: 'forest-office', ok: true });

    if (p === '/api/state' && req.method === 'GET') {
      return sendJson(res, 200, {
        project: projects.info(state,remote),
        claudeFound: !!CLAUDE,
        remote: !!remote,
        usage: publicUsage(),
        tasks: recentTasks(),
        agents: AGENTS.map(a => ({
          id: a.id, name: a.name, role: a.role, species: a.species, animal: a.animal, tint: a.tint || null,
          ...publicRuntime(a.id),
          messages: state.agents[a.id].messages.slice(-200),
          folder: agentDir(a.id), customFolder: true,
        })),
      });
    }

    if (p === '/api/events' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write('retry: 2000\n\n');
      res.remote = !!remote;
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }

    if (p === '/api/usage' && req.method === 'GET') return sendJson(res, 200, publicUsage());
    if (p === '/api/usage/refresh' && req.method === 'POST') {
      await readBody(req).catch(() => ({}));
      gptCache = null;
      probeClaude();
      return sendJson(res, 200, publicUsage());
    }

    const requested = req.headers['x-project-id'];
    if (req.method === 'POST' && requested && requested !== state.project.id)
      return sendJson(res,409,{error:'프로젝트가 바뀌었어요. 새로고침해 주세요.'});
    if (p === '/api/project' && req.method === 'POST') {
      if (remote) return pcOnly();
      const previous = state;
      if (state.tasks.some(t=>['running','queued'].includes(t.status)))
        return sendJson(res,409,{error:'진행 중이거나 대기 중인 업무가 끝나면 변경해 주세요.'});
      const body = await readBody(req);
      const folder = body.action === 'pick' ? await pickFolder(agentDir())
        : previous.archives.find(a=>a.project.id===body.id)?.project.folder;
      if (!folder) return sendJson(res,200,{ok:false});
      if (state!==previous || Object.values(runtime).some(r=>r.busy))
        return sendJson(res,409,{error:'진행 중인 업무 또는 프로젝트 변경을 확인해 주세요.'});
      try {
        const next=projects.select(state,folder);
        if (next!==state) {
          fs.writeFileSync(STATE_FILE+'.tmp',JSON.stringify(next),'utf8');
          fs.renameSync(STATE_FILE+'.tmp',STATE_FILE);
          state=next;
          broadcast('project',{id:state.project.id});
        }
        return sendJson(res,200,{ok:true,project:projects.info(state,false)});
      } catch(e) { return sendJson(res,409,{error:e.message}); }
    }
    let m;
    // 첨부 올리기: 파일 내용을 그대로 받아 workspace/<id>/첨부 에 저장
    if ((m = p.match(/^\/api\/agents\/([a-z]+)\/upload$/)) && req.method === 'POST') {
      const id = m[1];
      if (!AGENT_BY_ID[id]) return sendJson(res, 404, { error: 'no agent' });
      const MAX = 200 * 1024 * 1024;
      if (Number(req.headers['content-length'] || 0) > MAX) return sendJson(res, 413, { error: '파일이 너무 커요 (200MB까지)' });
      const dir = attachDir(id);
      fs.mkdirSync(dir, { recursive: true });
      const file = uniquePath(dir, safeName(u.searchParams.get('name')));
      const tmp = file + '.part';
      await new Promise((resolve, reject) => {
        let size = 0;
        const out = fs.createWriteStream(tmp);
        req.on('data', c => { size += c.length; if (size > MAX) { req.destroy(); out.destroy(); reject(new Error('파일이 너무 커요 (200MB까지)')); } });
        req.pipe(out);
        out.on('finish', resolve);
        out.on('error', reject);
        req.on('error', reject);
      }).catch(e => { try { fs.unlinkSync(tmp); } catch { /* */ } throw e; });
      fs.renameSync(tmp, file);
      const name = path.basename(file);
      log('upload', id, name, fs.statSync(file).size);
      return sendJson(res, 200, { name, kind: kindOf(name), size: fs.statSync(file).size, url: `/att/${id}/${encodeURIComponent(name)}` });
    }

    if ((m = p.match(/^\/api\/agents\/([a-z]+)\/(send|stop|clear|open)$/)) && req.method === 'POST') {
      const id = m[1];
      if (!AGENT_BY_ID[id]) return sendJson(res, 404, { error: 'no agent' });
      const body = await readBody(req);
      if (requested && requested!==state.project.id) return sendJson(res,409,{error:'프로젝트가 변경됐어요.'});
      if (['send','open'].includes(m[2]) && !available()) return sendJson(res,409,{error:'프로젝트 폴더가 없어요. 프로젝트를 변경해 주세요.'});
      if (m[2] === 'send') {
        const text = String(body.text || '').trim();
        if (!text) return sendJson(res, 400, { error: 'empty' });
        // 첨부: 이미 올린 파일 이름만 받는다(첨부 폴더 밖은 안 됨)
        const attachments = (Array.isArray(body.attachments) ? body.attachments : []).slice(0, 20).map(f => safeName(f && f.name))
          .filter(n => fs.existsSync(path.join(attachDir(id), n)))
          .map(n => ({ name: n, kind: kindOf(n), url: `/att/${id}/${encodeURIComponent(n)}` }));
        // 일하는 중이면 '맡긴 일'로 줄을 세우고, 앞의 일이 끝나면 차례로 시작한다
        const task = {
          id: newTaskId(), agent: id, text, from: remote ? 'phone' : 'pc', status: 'queued', createdAt: Date.now(), seen: false,
          mode: body.mode === 'draft' ? 'draft' : 'final', attachments,
        };
        pushTask(task);
        startNext(id);
        return sendJson(res, 200, { ok: true, task });
      }
      if (m[2] === 'stop') return sendJson(res, 200, { ok: stopTask(id) });
      if (m[2] === 'clear') {
        if (runtime[id].busy) return sendJson(res, 409, { error: 'busy' });
        state.agents[id] = { sessionId: null, messages: [] };
        saveState();
        broadcast('cleared', { agent: id });
        return sendJson(res, 200, { ok: true });
      }
      if (m[2] === 'open') {
        if (remote) return pcOnly();
        const dir = agentDir(id);
        spawn('explorer.exe', [dir], { detached: true, stdio: 'ignore' }).unref();
        return sendJson(res, 200, { ok: true });
      }
    }

    // ---- 작업 보드 ----
    if (p === '/api/tasks/seen' && req.method === 'POST') {
      const body = await readBody(req);
      const now = Date.now();
      for (const t of state.tasks) {
        if (t.agent === body.agent && t.finishedAt && !t.seen && t.status !== 'cancelled') { t.seen = true; t.seenAt = now; changedTask(t); }
      }
      return sendJson(res, 200, { ok: true });
    }
    if ((m = p.match(/^\/api\/tasks\/([a-z0-9]+)\/cancel$/)) && req.method === 'POST') {
      await readBody(req).catch(() => ({}));
      const t = state.tasks.find(x => x.id === m[1]);
      if (!t || t.status !== 'queued') return sendJson(res, 409, { error: '이미 시작했거나 없는 일이에요' });
      Object.assign(t, { status: 'cancelled', finishedAt: Date.now(), seen: true });
      changedTask(t);
      setImmediate(schedule);
      return sendJson(res, 200, { ok: true });
    }

    // ---- 설정: 휴대폰 알림 / 휴대폰 접속 (PC에서만) ----
    if (p === '/api/settings' && req.method === 'GET') {
      if (remote) return pcOnly();
      return sendJson(res, 200, publicSettings());
    }
    if (p === '/api/settings/ntfy' && req.method === 'POST') {
      if (remote) return pcOnly();
      const body = await readBody(req);
      if (typeof body.enabled === 'boolean') settings.ntfy.enabled = body.enabled;
      if (typeof body.includeSummary === 'boolean') settings.ntfy.includeSummary = body.includeSummary;
      if (body.regenerate) settings.ntfy.topic = newTopic();
      saveSettings();
      return sendJson(res, 200, publicSettings());
    }
    if (p === '/api/ntfy/test' && req.method === 'POST') {
      if (remote) return pcOnly();
      await readBody(req).catch(() => ({}));
      const ok = await sendPhone('동물의 숲 컴퍼니', '휴대폰 알림이 잘 와요! 일이 끝나면 이렇게 알려 드릴게요.', ['deciduous_tree'], true);
      return sendJson(res, ok ? 200 : 502, { ok });
    }
    if (p === '/api/settings/phone' && req.method === 'POST') {
      if (remote) return pcOnly();
      const body = await readBody(req);
      if (body.regenerate) { settings.phone.token = newToken(); dropRemoteClients(); }
      if (typeof body.enabled === 'boolean') settings.phone.enabled = body.enabled;
      saveSettings();
      if (settings.phone.enabled) await startLan(); else stopLan();
      return sendJson(res, 200, publicSettings());
    }
    if (p === '/api/qr' && req.method === 'GET') {
      if (remote) return pcOnly();
      const qr = qrcode(0, 'M');
      qr.addData(String(u.searchParams.get('text') || '').slice(0, 500));
      qr.make();
      res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
      return res.end(qr.createSvgTag({ cellSize: 6, margin: 3, scalable: true }));
    }

    if (p === '/api/shutdown' && req.method === 'POST') {
      if (remote) return pcOnly();
      sendJson(res, 200, { ok: true });
      for (const a of AGENTS) stopTask(a.id);
      log('shutdown requested');
      stopLan();
      setTimeout(() => { flushState(); process.exit(0); }, 600);
      return;
    }

    if ((m = p.match(/^\/(files|att)\/([a-z]+)\/(.+)$/)) && req.method === 'GET') {
      if (!AGENT_BY_ID[m[2]]) { res.writeHead(403); return res.end('forbidden'); }
      const id = m[2];
      const recorded = state.agents[id].messages.findLast(msg =>
        [...(msg.files||[]),...(msg.attachments||[])].some(f=>f.url && decodeURIComponent(f.url)===p));
      const legacy = recorded && recorded.ts < (state.agents[id].historyStart||0);
      if (m[1]==='files' && !recorded) { res.writeHead(404); return res.end(); }
      const base = m[1]==='att' ? attachDir(id) : legacy ? defaultDir(id) : agentDir();
      const file = path.resolve(base,m[3]);
      if (!fs.existsSync(file) || path.relative(fs.realpathSync(base),fs.realpathSync(file)).startsWith('..')) {
        res.writeHead(404); return res.end();
      }
      return serveFile(res, file, { 'Cache-Control': 'no-store', sandbox: true });
    }

    if (req.method === 'GET') {
      const file = path.resolve(PUBLIC_DIR, '.' + (p === '/' ? '/index.html' : p));
      if (!file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end('forbidden'); }
      return serveFile(res, file, { 'Cache-Control': 'no-cache' });
    }

    res.writeHead(404); res.end('not found');
  } catch (e) {
    log('request error', p, String(e));
    if (!res.headersSent) sendJson(res, 500, { error: String(e.message || e) });
  }
}

const server = http.createServer((req, res) => handle(req, res, false));

// ---------- 휴대폰 접속 (같은 와이파이) ----------
const LAN_PORT = PORT + 1;
let lanServer = null;
let lanError = '';

function lanAddresses() {
  const skip = /vEthernet|WSL|Docker|VirtualBox|VMware|Hyper-V|Loopback|Tailscale|ZeroTier|WireGuard|Bluetooth/i;
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' && a.family !== 4) continue;
      if (a.internal || a.address.startsWith('169.254.')) continue;
      out.push({ name, address: a.address, virtual: skip.test(name) });
    }
  }
  const priv = ip => /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
  out.sort((x, y) => (x.virtual - y.virtual) || (priv(y.address) - priv(x.address)));
  return out;
}

function startLan() {
  return new Promise(resolve => {
    if (lanServer) return resolve();
    lanError = '';
    const s = http.createServer((req, res) => handle(req, res, true));
    s.on('error', e => {
      lanError = e.code === 'EADDRINUSE' ? `포트 ${LAN_PORT}를 다른 프로그램이 쓰고 있어요.` : `휴대폰 접속을 열지 못했어요: ${e.message}`;
      log('lan error', String(e));
      lanServer = null;
      resolve();
    });
    s.listen(LAN_PORT, process.env.FOREST_LAN_HOST || '0.0.0.0', () => { lanServer = s; log('phone access on :' + LAN_PORT); resolve(); });
  });
}
function dropRemoteClients() {
  for (const res of clients) if (res.remote) { try { res.end(); } catch { /* ignore */ } clients.delete(res); }
}
function stopLan() {
  dropRemoteClients();
  if (lanServer) {
    lanServer.close();
    if (lanServer.closeAllConnections) lanServer.closeAllConnections();
    lanServer = null;
    log('phone access off');
  }
}

function publicSettings() {
  const urls = lanAddresses().map(a => ({
    name: a.name, virtual: a.virtual,
    url: `http://${a.address}:${LAN_PORT}/?k=${encodeURIComponent(settings.phone.token)}`,
  }));
  return {
    ntfy: {
      enabled: settings.ntfy.enabled, includeSummary: settings.ntfy.includeSummary,
      topic: settings.ntfy.topic, server: settings.ntfy.server,
      subscribeUrl: `${settings.ntfy.server.replace(/\/$/, '')}/${settings.ntfy.topic}`,
    },
    phone: { enabled: settings.phone.enabled, running: !!lanServer, error: lanError, port: LAN_PORT, urls },
  };
}

const wantOpen = process.argv.includes('--open');

server.on('error', err => {
  if (err.code === 'EADDRINUSE') {
    // 이미 켜져 있으면 창만 띄우고 끝낸다
    http.get({ host: '127.0.0.1', port: PORT, path: '/api/ping', headers: { Host: `127.0.0.1:${PORT}` } }, res => {
      let d = ''; res.on('data', c => (d += c));
      res.on('end', () => {
        if (d.includes('forest-office')) { if (wantOpen) openWindow(); log('already running → window only'); }
        else log(`port ${PORT} is used by another program`);
        setTimeout(() => process.exit(0), 300);
      });
    }).on('error', () => process.exit(1));
  } else { log('server error', String(err)); process.exit(1); }
});

server.listen(PORT, '127.0.0.1', () => {
  log(`동물의 숲 컴퍼니 서버: http://127.0.0.1:${PORT}/`);
  if (wantOpen) openWindow();
  if (settings.phone.enabled) startLan();
  for (const a of AGENTS) startNext(a.id);
  const last = usage.claude && usage.claude.checkedAt || 0;
  if (Date.now() - last > 20 * 60000) setTimeout(probeClaude, 3000);
});

process.on('uncaughtException', e => log('uncaught', String(e && e.stack || e)));

'use strict';

// 숲 위 자리 (x, y = 발 위치, 숲 그림 기준 %) · h = 키 (숲 너비의 %)
const LAYOUT = {
  dotori:   { x: 21, y: 61, h: 6.8 },  // 곰: 앉아 있어도 몸집이 큰 편
  iseul:    { x: 54, y: 40, h: 8.5 },  // 사슴: 가장 키가 큼
  danpung:  { x: 72, y: 41, h: 6 },
  kongi:    { x: 12, y: 95, h: 5 },
  bamsongi: { x: 89, y: 44, h: 3.6 },  // 고슴도치: 가장 작음
  seori:    { x: 37, y: 39, h: 5.8, flip: true },
  bori:     { x: 39, y: 87, h: 4.8, flip: true },
};
const SPRITES = {
  bear: '/assets/bear.webp', deer: '/assets/deer.png', fox: '/assets/fox.png',
  hedgehog: '/assets/hedgehog.webp', rabbit: '/assets/rabbit.png',
};
const FOREST_RATIO = 1672 / 941;

const $ = s => document.querySelector(s);
const els = {
  stage: $('#stage'), stageWrap: $('#stageWrap'), agents: $('#agents'), chat: $('#chat'),
  messages: $('#messages'), input: $('#input'), sendBtn: $('#sendBtn'), composer: $('#composer'),
  chatName: $('#chatName'), chatRole: $('#chatRole'), chatStatus: $('#chatStatus'), chatAvatar: $('#chatAvatar'),
  folderPath: $('#folderPath'), attachList: $('#attachList'), fileInput: $('#fileInput'),
  toasts: $('#toasts'), banner: $('#banner'), lightbox: $('#lightbox'),
  staff: $('#staff'), popover: $('#popover'), modal: $('#modal'), modalTitle: $('#modalTitle'), modalBody: $('#modalBody'),
};

const agents = new Map();   // id -> data (+ messages)
let selected = null;
const tasks = new Map();    // 작업 보드: id -> task
// '새 결과' = 끝났는데 아직 안 본 일(확인 대기)이 있는 직원. 서버 기록에서 계산하므로 휴대폰과도 맞는다.
const unread = new Set();
function refreshUnread() {
  unread.clear();
  for (const t of tasks.values()) if (isReview(t)) unread.add(t.agent);
}
function markSeen(id) {
  const has = [...tasks.values()].some(t => t.agent === id && isReview(t));
  if (has) api('/api/tasks/seen', { agent: id }).catch(() => {});
}

// ---------- 흰 배경 지우기 (가장자리에서 이어진 흰색만 투명하게) ----------
const spriteCache = {};
function cutout(src) {
  if (spriteCache[src]) return spriteCache[src];
  spriteCache[src] = new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth, h = img.naturalHeight;
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0);
      const data = g.getImageData(0, 0, w, h);
      const px = data.data;
      const isBg = i => px[i + 3] < 20 || (px[i] > 222 && px[i + 1] > 222 && px[i + 2] > 222);
      const seen = new Uint8Array(w * h);
      const stack = [];
      for (let x = 0; x < w; x++) { stack.push(x, (h - 1) * w + x); }
      for (let y = 0; y < h; y++) { stack.push(y * w, y * w + w - 1); }
      while (stack.length) {
        const p = stack.pop();
        if (seen[p]) continue;
        seen[p] = 1;
        if (!isBg(p * 4)) continue;
        px[p * 4 + 3] = 0;
        const x = p % w, y = (p / w) | 0;
        if (x > 0) stack.push(p - 1);
        if (x < w - 1) stack.push(p + 1);
        if (y > 0) stack.push(p - w);
        if (y < h - 1) stack.push(p + w);
      }
      // 테두리 바깥에 남은 옅은 얼룩 정리 + 잘라낼 범위 계산
      let minX = w, minY = h, maxX = 0, maxY = 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (px[i + 3] === 0) continue;
        if (px[i] > 200 && px[i + 1] > 200 && px[i + 2] > 200) {
          // 투명 픽셀과 맞닿은 밝은 픽셀(압축 얼룩)은 지운다
          const nb = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
            const xx = x + dx, yy = y + dy;
            return xx < 0 || yy < 0 || xx >= w || yy >= h || px[(yy * w + xx) * 4 + 3] === 0;
          });
          if (nb) { px[i + 3] = 0; continue; }
        }
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
      g.putImageData(data, 0, 0);
      const cw = maxX - minX + 1, ch = maxY - minY + 1;
      const scale = Math.min(1, 420 / ch);
      const out = document.createElement('canvas');
      out.width = Math.round(cw * scale); out.height = Math.round(ch * scale);
      const og = out.getContext('2d');
      og.imageSmoothingEnabled = true; og.imageSmoothingQuality = 'high';
      og.drawImage(c, minX, minY, cw, ch, 0, 0, out.width, out.height);
      resolve(out.toDataURL('image/png'));
    };
    img.onerror = () => resolve(src);
    img.src = src;
  });
  return spriteCache[src];
}

// ---------- 화면 맞추기 ----------
function fitStage() {
  const r = els.stageWrap.getBoundingClientRect();
  const pad = window.matchMedia('(max-width: 760px)').matches ? 6 : 24; // CSS 휴대폰 분기와 같은 기준
  let w = r.width - pad * 2, h = r.height - pad * 2;
  if (w / h > FOREST_RATIO) w = h * FOREST_RATIO; else h = w / FOREST_RATIO;
  els.stage.style.width = Math.floor(w) + 'px';
  els.stage.style.height = Math.floor(h) + 'px';
  document.documentElement.style.setProperty('--u', (w / 100) + 'px');
}
new ResizeObserver(fitStage).observe(els.stageWrap);

// ---------- 공통 ----------
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function avatarHtml(a, extra = '') {
  return `<span class="chat-avatar ${a.tint ? 'tint-' + a.tint : ''} ${extra}" data-animal="${a.animal}"><img src="/assets/avatars/${a.animal}-avatar.png" alt=""></span>`;
}
function particle(name) {
  // 받침 있으면 '이', 없으면 '가'
  const code = name.charCodeAt(name.length - 1) - 0xac00;
  return code >= 0 && code <= 11171 && code % 28 ? '이' : '가';
}
function fmtTime(ts) {
  const d = new Date(ts);
  return d.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
}
function fmtElapsed(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// ---------- 마크다운 (간단·안전) ----------
function resolveUrl(u, agentId) {
  u = u.trim();
  if (/^https?:\/\//i.test(u)) return u;
  if (/^\/files\//.test(u)) return u;
  if (/^[a-z]+:/i.test(u) && !/^[a-z]:[\\/]/i.test(u)) return '#';
  const norm = u.replace(/\\/g, '/');
  if (/^[a-z]:\//i.test(norm) || norm.startsWith('/')) {
    const key = `/workspace/${agentId}/`;
    const i = norm.toLowerCase().indexOf(key);
    if (i < 0) return '#';
    return `/files/${agentId}/` + norm.slice(i + key.length).split('/').map(encodeURIComponent).join('/');
  }
  return `/files/${agentId}/` + norm.replace(/^\.\//, '').split('/').map(encodeURIComponent).join('/');
}
function inline(s, agentId) {
  const codes = [];
  s = s.replace(/`([^`]+)`/g, (_, c) => { codes.push(`<code>${esc(c)}</code>`); return `\u0001${codes.length - 1}\u0001`; });
  s = esc(s);
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, url) => `<img src="${esc(resolveUrl(url.replace(/&amp;/g, '&'), agentId))}" alt="${alt}" class="zoomable">`);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, url) => `<a href="${esc(resolveUrl(url.replace(/&amp;/g, '&'), agentId))}" target="_blank" rel="noopener">${t}</a>`);
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (_, pre, url) => `${pre}<a href="${url}" target="_blank" rel="noopener">${url}</a>`);
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
  s = s.replace(/\u0001(\d+)\u0001/g, (_, i) => codes[i]);
  return s;
}
function markdown(src, agentId) {
  const blocks = [];
  src = String(src).replace(/```[^\n]*\n?([\s\S]*?)```/g, (_, code) => {
    blocks.push(`<pre><code>${esc(code.replace(/\n$/, ''))}</code></pre>`);
    return `\n\u0000${blocks.length - 1}\u0000\n`;
  });
  const lines = src.split('\n');
  let html = '', list = null, para = [], table = [];
  const flushPara = () => { if (para.length) { html += `<p>${para.map(l => inline(l, agentId)).join('<br>')}</p>`; para = []; } };
  const flushList = () => { if (list) { html += `</${list}>`; list = null; } };
  const flushTable = () => {
    if (!table.length) return;
    const rows = table.filter(r => !/^\|?\s*:?-{2,}/.test(r));
    html += '<table>' + rows.map((r, i) => '<tr>' + r.replace(/^\||\|$/g, '').split('|')
      .map(c => (i === 0 ? `<th>${inline(c.trim(), agentId)}</th>` : `<td>${inline(c.trim(), agentId)}</td>`)).join('') + '</tr>').join('') + '</table>';
    table = [];
  };
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    let m;
    if ((m = line.match(/^\u0000(\d+)\u0000$/))) { flushPara(); flushList(); flushTable(); html += blocks[m[1]]; continue; }
    if (/^\s*\|.*\|\s*$/.test(line)) { flushPara(); flushList(); table.push(line.trim()); continue; } else flushTable();
    if (!line.trim()) { flushPara(); flushList(); continue; }
    if ((m = line.match(/^(#{1,4})\s+(.*)$/))) { flushPara(); flushList(); html += `<h${m[1].length + 1}>${inline(m[2], agentId)}</h${m[1].length + 1}>`; continue; }
    if ((m = line.match(/^\s*[-*•]\s+(.*)$/))) { flushPara(); if (list !== 'ul') { flushList(); html += '<ul>'; list = 'ul'; } html += `<li>${inline(m[1], agentId)}</li>`; continue; }
    if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) { flushPara(); if (list !== 'ol') { flushList(); html += '<ol>'; list = 'ol'; } html += `<li>${inline(m[1], agentId)}</li>`; continue; }
    if (/^\s*(---|\*\*\*)\s*$/.test(line)) { flushPara(); flushList(); html += '<hr>'; continue; }
    flushList();
    para.push(line);
  }
  flushPara(); flushList(); flushTable();
  return html;
}

// ---------- 동물 그리기 ----------
async function renderAgents() {
  els.agents.innerHTML = '';
  let i = 0;
  for (const a of agents.values()) {
    const L = LAYOUT[a.id] || { x: 50, y: 50, h: 10 };
    const el = document.createElement('div');
    el.className = `agent ${L.flip ? 'flip' : ''} ${a.tint ? 'tint-' + a.tint : ''}`;
    el.dataset.id = a.id;
    el.style.left = L.x + '%';
    el.style.top = L.y + '%';
    el.style.zIndex = Math.round(L.y);
    el.style.setProperty('--h', L.h);
    el.style.setProperty('--delay', `${-(i++ * 0.37)}s`);
    el.innerHTML = `
      <div class="bubble"></div>
      <div class="body"><img class="sprite" alt="${esc(a.name)}"><span class="badge">!</span></div>
      <div class="nametag">${esc(a.name)} <span class="role">· ${esc(a.role)}</span></div>`;
    el.addEventListener('click', () => openChat(a.id));
    els.agents.appendChild(el);
    a.el = el;
    cutout(SPRITES[a.animal]).then(url => { el.querySelector('.sprite').src = url; });
    updateAgent(a.id);
  }
}

function updateAgent(id) {
  const a = agents.get(id);
  if (!a || !a.el) return;
  a.el.classList.toggle('busy', !!a.busy);
  a.el.classList.toggle('selected', selected === id);
  a.el.classList.toggle('unread', unread.has(id));
  const bubble = a.el.querySelector('.bubble');
  bubble.innerHTML = a.busy ? `${esc(a.status || '일하는 중')}<span class="dots"></span>` : '대기 중';
  bubble.title = a.busy ? (a.task || a.status) : '';
  if (selected === id) {
    const waiting = [...tasks.values()].filter(t => t.agent === id && t.status === 'queued').length;
    els.chatStatus.querySelector('span').textContent = (a.busy ? `${a.status || '일하는 중'}…` : '대기 중') + (waiting ? ` · 맡긴 일 ${waiting}개` : '');
    els.chatStatus.classList.toggle('busy', !!a.busy);
    els.chatStatus.title = a.busy ? (a.task || '') : '';
    updateComposer();
  }
  updateStaffBtn(id);
  updateCounter();
}

function updateCounter() {
  const n = [...agents.values()].filter(a => a.busy).length;
  document.title = n ? `(${n}) 동물의 숲 컴퍼니` : '동물의 숲 컴퍼니';
}

// ---------- 채팅 ----------
function openChat(id, focus = {}) {
  ensureNotifyPermission();
  selected = id;
  const a = agents.get(id);
  markSeen(id);
  els.chat.setAttribute('aria-hidden', 'false');
  els.chatName.textContent = a.name;
  els.chatRole.textContent = `${a.species} · ${a.role}`;
  renderFolder(); renderModel();
  renderAttachments();
  els.chatAvatar.outerHTML = avatarHtml(a).replace('<span class="chat-avatar', '<span id="chatAvatar" class="chat-avatar');
  els.chatAvatar = $('#chatAvatar');
  for (const x of agents.values()) updateAgent(x.id);
  renderQueue(focus.taskId);
  renderMessages(true, focus.msgId);
  if (!focus.msgId) setTimeout(() => els.input.focus({ preventScroll: true }), 50);
}
function closeChat() {
  selected = null;
  els.chat.setAttribute('aria-hidden', 'true');
  for (const x of agents.values()) updateAgent(x.id);
}

function mediaHtml(files, kind) {
  if (kind === 'image') {
    return `<div class="thumbs">${files.map(f =>
      `<figure data-src="${esc(f.url)}" title="${esc(f.name)} (누르면 크게)"><img src="${esc(f.url)}" alt="${esc(f.name)}" loading="lazy"><figcaption>${esc(f.name)}</figcaption></figure>`).join('')}</div>`;
  }
  if (kind === 'video') {
    return `<div class="videos">${files.map(f =>
      `<figure><video src="${esc(f.url)}" controls playsinline preload="metadata"></video><figcaption>${esc(f.name)}</figcaption></figure>`).join('')}</div>`;
  }
  return `<div class="files">${files.map(f => `<a href="${esc(f.url)}" target="_blank" rel="noopener">${esc(f.name)}</a>`).join('')}</div>`;
}
const fileKind = name => /\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(name) ? 'image' : /\.(mp4|webm|mov|m4v|ogv)$/i.test(name) ? 'video' : 'file';

function renderMessages(forceBottom = false, focusMid = null) {
  if (!selected) return;
  const a = agents.get(selected);
  const box = els.messages;
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  const msgs = a.messages || [];
  let html = '';
  if (!msgs.length) {
    html = `<div class="empty">${avatarHtml(a)}<br><b>${esc(a.name)}</b>${particle(a.name)} 일을 기다리고 있어요.<br>${esc(a.role)}에게 맡길 일을 아래에 적어 주세요.</div>`;
  }
  // 연속된 작업 기록은 묶어서 보여준다
  let steps = [];
  const flushSteps = () => {
    if (!steps.length) return;
    const last = steps[steps.length - 1];
    if (steps.length > 1) {
      html += `<details class="msg step"><summary>작업 기록 ${steps.length}개 · 마지막: ${esc(last.text)}</summary>${steps.map(s => `<div>${esc(s.text)}</div>`).join('')}</details>`;
    } else html += `<div class="msg step">${esc(last.text)}</div>`;
    steps = [];
  };
  for (const m of msgs) {
    if (m.role === 'step') { steps.push(m); continue; }
    flushSteps();
    if (m.role === 'user') {
      const att = m.attachments || [];
      const groups = ['image', 'video', 'file'].map(k => [k, att.filter(f => (f.kind || fileKind(f.name)) === k)]).filter(([, l]) => l.length);
      const tags = [m.mode === 'draft' ? '<span class="tag">시안 먼저</span>' : '', m.from === 'phone' ? '<span class="tag">휴대폰</span>' : ''].join('');
      html += `<div class="msg user" data-mid="${esc(m.id)}">${groups.map(([k, l]) => mediaHtml(l, k)).join('')}<div class="text">${esc(m.text)}</div><div class="meta">${tags}<span>${fmtTime(m.ts)}</span></div></div>`;
    } else if (m.role === 'assistant') {
      html += `<div class="msg assistant"><div class="text"><span class="who-tag">${esc(a.name)}</span>${markdown(m.text, a.id)}</div></div>`;
    } else if (m.role === 'error') {
      html += `<div class="msg error"><div class="text"><span class="who-tag">${esc(a.name)}</span>${esc(m.text)}</div></div>`;
    } else if (m.role === 'note') {
      html += `<div class="msg note">${esc(m.text)}</div>`;
    } else if (m.role === 'images') {
      html += mediaHtml(m.files, 'image');
    } else if (m.role === 'videos') {
      html += mediaHtml(m.files, 'video');
    } else if (m.role === 'files') {
      html += mediaHtml(m.files, 'file');
    }
  }
  flushSteps();
  if (a.busy) html += `<div class="working" id="working">${esc(a.name)}${particle(a.name)} 일하는 중… <span id="elapsed"></span></div>`;
  // 재생 중인 영상은 다시 그려도 끊기지 않게 그대로 둔다
  const playing = [...box.querySelectorAll('video')].filter(v => !v.paused);
  if (playing.length) {
    const tmp = document.createElement('div'); tmp.innerHTML = html;
    for (const v of playing) {
      const twin = [...tmp.querySelectorAll('video')].find(x => x.getAttribute('src') === v.getAttribute('src'));
      if (twin) twin.replaceWith(v);
    }
    box.replaceChildren(...tmp.childNodes);
  } else box.innerHTML = html;
  tickElapsed();
  const target = focusMid && box.querySelector(`[data-mid="${CSS.escape(String(focusMid))}"]`);
  if (target) {
    // 보드 카드에서 왔으면 그 일을 맡긴 말로 바로 가서 반짝
    target.scrollIntoView({ block: 'start' });
    box.scrollTop -= 8;
    target.classList.add('flash');
  } else if (forceBottom || nearBottom) {
    box.scrollTop = box.scrollHeight;
    // 그림·영상이 늦게 뜨면 다시 맨 아래로
    box.querySelectorAll('img, video').forEach(el => {
      if (el.tagName === 'IMG' ? !el.complete : el.readyState < 1) el.addEventListener(el.tagName === 'IMG' ? 'load' : 'loadedmetadata', () => { box.scrollTop = box.scrollHeight; }, { once: true });
    });
  }
}

function tickElapsed() {
  const el = document.getElementById('elapsed');
  const a = selected && agents.get(selected);
  if (el && a && a.busy && a.startedAt) el.textContent = fmtElapsed(Date.now() - a.startedAt);
}
setInterval(tickElapsed, 1000);

function updateComposer() {
  const a = selected && agents.get(selected);
  if (!a) return;
  $('#stopBtn').hidden = !a.busy;
  els.input.placeholder = a.busy
    ? `${a.name}${particle(a.name)} 일하는 중이에요. 지금 적으면 '맡긴 일'로 올려 두고, 끝나면 이어서 할게요.`
    : `${a.name}에게 일 시키기… (Enter 전송, Shift+Enter 줄바꿈)`;
}

let project;
async function api(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Project-Id': project?.id || '' }, body: JSON.stringify(body || {}) });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.status);
  return r.json();
}

els.composer.addEventListener('submit', async e => {
  e.preventDefault();
  const a = selected && agents.get(selected);
  if (!a) return;
  const list = pendingAtt(a.id);
  if (list.some(f => f.loading)) { toast(a, '잠깐만요', '첨부 파일을 아직 올리는 중이에요.'); return; }
  let text = els.input.value.trim();
  if (!text && list.length) text = '첨부한 파일을 확인해 줘.';
  if (!text) return;
  els.sendBtn.disabled = true;
  try {
    await api(`/api/agents/${a.id}/send`, { text, mode: chatMode, attachments: list.map(f => ({ name: f.name })) });
    els.input.value = '';
    attachments.set(a.id, []);
    renderAttachments();
  } catch (err) {
    toast(a, '일을 맡기지 못했어요', String(err.message || err));
  } finally {
    els.sendBtn.disabled = false;
  }
});
els.input.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); els.composer.requestSubmit(); }
});
$('#closeBtn').addEventListener('click', closeChat);
$('#stopBtn').addEventListener('click', () => {
  const a = selected && agents.get(selected);
  if (a && a.busy && confirm(`${a.name}의 지금 작업을 멈출까요? (기다리는 일은 이어서 시작해요)`)) api(`/api/agents/${a.id}/stop`).catch(() => {});
});
$('#folderBtn').addEventListener('click', () => selected && api(`/api/agents/${selected}/open`).catch(() => {}));
function chooseProject() {
  if (!project || isRemote) return;
  openModal('공통 프로젝트 변경', `
    <p>모든 직원이 같은 폴더에서 일해요. 대화와 작업 보드는 프로젝트별로 저장돼요.</p>
    <div class="project-list"><strong>현재 · ${esc(project.folder)}</strong>
    <button class="tb-btn" data-action="pick">폴더 선택 또는 새 폴더 만들기</button>
    ${project.recent.length ? '<h3>최근 프로젝트</h3>' : ''}
    ${project.recent.map(p=>`<button class="tb-btn" data-id="${esc(p.id)}">${esc(p.folder)}</button>`).join('')}
    <p role="alert"></p></div>`);
  const list = els.modalBody.querySelector('.project-list');
  list.addEventListener('click',async e=>{
    const btn=e.target.closest('button');
    if(!btn) return;
    if((els.input.value || [...attachments.values()].some(a=>a.length)) &&
       !confirm('전송하지 않은 글과 첨부 선택이 사라져요. 변경할까요?')) return;
    list.querySelectorAll('button').forEach(b=>b.disabled=true);
    try {
      const r=await api('/api/project',{action:btn.dataset.action,id:btn.dataset.id});
      if(r.ok && r.project.id!==project.id) location.reload();
      else if(r.ok) closeModal();
    } catch(err) { list.querySelector('[role=alert]').textContent=err.message; }
    finally { list.querySelectorAll('button').forEach(b=>b.disabled=false); }
  });
}
$('#projectBtn').addEventListener('click',chooseProject);
$('#folderPickBtn').addEventListener('click',chooseProject);
$('#folderPath').addEventListener('dblclick', () => {
  const a = selected && agents.get(selected);
  if (a && a.folder && navigator.clipboard) navigator.clipboard.writeText(a.folder).then(() => toast(a, '경로를 복사했어요', a.folder)).catch(() => {});
});
$('#clearBtn').addEventListener('click', () => {
  const a = selected && agents.get(selected);
  if (!a || a.busy) return;
  if (confirm(`${a.name}와의 대화를 지우고 새로 시작할까요? (만든 파일은 그대로 남아요)`)) api(`/api/agents/${a.id}/clear`).catch(() => {});
});

// ---------- 작업 폴더 줄 ----------
function renderFolder() {
  const a = selected && agents.get(selected);
  if (!a) return;
  const el = els.folderPath;
  el.classList.toggle('custom', !!a.customFolder);
  el.innerHTML = a.customFolder ? `<bdi>${esc(a.folder)}</bdi>` : `<bdi>미지정 (기본 workspace)</bdi>`;
  el.title = (a.folder || '') + '\n두 번 누르면 경로를 복사해요';
  const pick = $('#folderPickBtn');
  pick.title = '사무실 전체 프로젝트 변경';
}

// ---------- 첨부 ----------
const attachments = new Map(); // agentId -> [{name, kind, url, size, loading, local}]
const pendingAtt = id => attachments.get(id) || [];
function renderAttachments() {
  const list = selected ? pendingAtt(selected) : [];
  els.attachList.hidden = !list.length;
  els.attachList.innerHTML = list.map((f, i) => `<span class="att-chip ${f.loading ? 'loading' : ''}" title="${esc(f.name)}">
      ${f.kind === 'image' && (f.local || f.url) ? `<img src="${esc(f.local || f.url)}" alt="">` : `<span class="ph">${f.kind === 'video' ? '🎬' : '📄'}</span>`}
      <span class="nm">${esc(f.name)}</span><button type="button" data-rm="${i}" title="빼기">✕</button></span>`).join('');
}
els.attachList.addEventListener('click', e => {
  const b = e.target.closest('[data-rm]');
  if (!b || !selected) return;
  const list = pendingAtt(selected);
  const [f] = list.splice(Number(b.dataset.rm), 1);
  if (f && f.local) URL.revokeObjectURL(f.local);
  renderAttachments();
});
async function addFiles(fileList) {
  const id = selected;
  if (!id) return;
  const a = agents.get(id);
  const list = attachments.get(id) || [];
  attachments.set(id, list);
  for (const file of [...fileList].slice(0, 20)) {
    if (file.size > 200 * 1024 * 1024) { toast(a, '첨부하지 못했어요', `${file.name}: 200MB보다 커요`); continue; }
    const name = file.name || `붙여넣은-그림-${Date.now()}.png`;
    const item = { name, kind: fileKind(name), loading: true, local: fileKind(name) === 'image' ? URL.createObjectURL(file) : null };
    list.push(item);
    renderAttachments();
    try {
      const r = await fetch(`/api/agents/${id}/upload?name=${encodeURIComponent(name)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Project-Id': project.id }, body: file,
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || r.status);
      Object.assign(item, j, { loading: false });
    } catch (err) {
      list.splice(list.indexOf(item), 1);
      toast(a, '첨부하지 못했어요', `${name}: ${err.message || err}`);
    }
    if (selected === id) renderAttachments();
  }
}
$('#attachBtn').addEventListener('click', () => els.fileInput.click());
els.fileInput.addEventListener('change', () => { addFiles(els.fileInput.files); els.fileInput.value = ''; });
els.input.addEventListener('paste', e => {
  const files = [...(e.clipboardData && e.clipboardData.files || [])];
  if (files.length) { e.preventDefault(); addFiles(files); }
});
(() => {
  let depth = 0;
  const has = e => [...(e.dataTransfer && e.dataTransfer.types || [])].includes('Files');
  els.chat.addEventListener('dragenter', e => { if (!has(e)) return; e.preventDefault(); depth++; els.chat.classList.add('dragging'); });
  els.chat.addEventListener('dragover', e => { if (has(e)) e.preventDefault(); });
  els.chat.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; els.chat.classList.remove('dragging'); } });
  els.chat.addEventListener('drop', e => {
    if (!has(e)) return;
    e.preventDefault(); depth = 0; els.chat.classList.remove('dragging');
    addFiles(e.dataTransfer.files);
  });
})();

// ---------- 바로 완성 / 시안 먼저 ----------
let chatMode = localStorage.getItem('forest-mode') === 'draft' ? 'draft' : 'final';
function renderMode() {
  document.querySelectorAll('.mode-seg [data-mode]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.mode === chatMode)));
}
document.querySelector('.mode-seg').addEventListener('click', e => {
  const b = e.target.closest('[data-mode]');
  if (!b) return;
  chatMode = b.dataset.mode;
  localStorage.setItem('forest-mode', chatMode);
  renderMode();
});
renderMode();

// ---------- 창 최대화 · 폭 조절 ----------
const CHAT_W_KEY = 'forest-chat-w';
function setChatWidth(w, save) {
  const board = document.body.classList.contains('board-hidden') ? 50 : (document.getElementById('board').offsetWidth + 20);
  const max = Math.min(window.innerWidth, Math.max(360, window.innerWidth - board - 220));
  w = Math.round(Math.max(340, Math.min(max, w)));
  document.documentElement.style.setProperty('--chat-w', w + 'px');
  if (save) localStorage.setItem(CHAT_W_KEY, String(w));
}
if (localStorage.getItem(CHAT_W_KEY)) setChatWidth(Number(localStorage.getItem(CHAT_W_KEY)), false);
function setChatMax(on) {
  document.body.classList.toggle('chat-max', on);
  localStorage.setItem('forest-chat-max', on ? '1' : '');
  const b = $('#maxBtn');
  b.title = on ? '원래 크기로' : '창 최대화';
  b.setAttribute('aria-label', b.title);
  setTimeout(fitStage, 0);
}
setChatMax(!!localStorage.getItem('forest-chat-max'));
$('#maxBtn').addEventListener('click', () => setChatMax(!document.body.classList.contains('chat-max')));
$('.chat-head').addEventListener('dblclick', e => { if (!e.target.closest('button')) setChatMax(!document.body.classList.contains('chat-max')); });
(() => {
  const handle = $('#chatResize');
  let startX = 0, startW = 0;
  handle.addEventListener('pointerdown', e => {
    e.preventDefault();
    startX = e.clientX; startW = els.chat.offsetWidth;
    handle.setPointerCapture(e.pointerId);
    document.body.classList.add('resizing');
  });
  handle.addEventListener('pointermove', e => {
    if (handle.hasPointerCapture(e.pointerId)) setChatWidth(startW - (e.clientX - startX), false);
  });
  const end = e => {
    if (!handle.hasPointerCapture(e.pointerId)) return;
    handle.releasePointerCapture(e.pointerId);
    document.body.classList.remove('resizing');
    setChatWidth(els.chat.offsetWidth, true);
  };
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
  handle.addEventListener('dblclick', () => { localStorage.removeItem(CHAT_W_KEY); document.documentElement.style.removeProperty('--chat-w'); });
  handle.addEventListener('keydown', e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    setChatWidth(els.chat.offsetWidth + (e.key === 'ArrowLeft' ? 30 : -30), true);
  });
  window.addEventListener('resize', () => { if (localStorage.getItem(CHAT_W_KEY)) setChatWidth(Number(localStorage.getItem(CHAT_W_KEY)), false); });
})();
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (!els.lightbox.hidden) els.lightbox.hidden = true; else if (selected) closeChat(); }
});
els.messages.addEventListener('click', e => {
  const fig = e.target.closest('figure[data-src]');
  const img = fig ? null : e.target.closest('img.zoomable');
  const src = fig ? fig.dataset.src : img && img.src;
  if (!src) return;
  els.lightbox.querySelector('img').src = src;
  els.lightbox.hidden = false;
});
els.lightbox.addEventListener('click', () => { els.lightbox.hidden = true; });

$('#quitBtn').addEventListener('click', async () => {
  const busy = [...agents.values()].filter(a => a.busy).map(a => a.name);
  const msg = busy.length ? `${busy.join(', ')}의 작업이 아직 진행 중이에요. 멈추고 끌까요?` : '숲속 사무실을 끌까요?';
  if (!confirm(msg)) return;
  try { await api('/api/shutdown'); } catch { /* ignore */ }
  document.body.innerHTML = '<div style="display:flex;height:100%;align-items:center;justify-content:center;color:#fff5de;font:700 18px Malgun Gothic">사무실 불을 껐어요. 창을 닫아도 돼요.</div>';
  setTimeout(() => window.close(), 400);
});

// ---------- 알림 ----------
function ensureNotifyPermission() {
  if (!('Notification' in window)) return;
  if (Notification.permission === 'default') Notification.requestPermission();
}

let audioCtx = null;
function chime(ok = true) {
  try {
    audioCtx = audioCtx || new AudioContext();
    const notes = ok ? [784, 1047] : [392, 330];
    notes.forEach((f, i) => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'square'; o.frequency.value = f;
      const t = audioCtx.currentTime + i * 0.11;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.05, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      o.connect(g).connect(audioCtx.destination);
      o.start(t); o.stop(t + 0.18);
    });
  } catch { /* 소리 없이 */ }
}

function toast(a, title, sub, onClick) {
  const t = document.createElement('div');
  t.className = 'toast panel';
  t.innerHTML = `${avatarHtml(a)}<div>${esc(title)}${sub ? `<small>${esc(sub)}</small>` : ''}</div>`;
  t.addEventListener('click', () => { onClick && onClick(); t.remove(); });
  els.toasts.appendChild(t);
  setTimeout(() => { t.classList.add('hide'); setTimeout(() => t.remove(), 350); }, 7000);
}

function notifyDone(d) {
  const a = agents.get(d.agent);
  if (!a) return;
  const title = d.stopped ? `${a.name}의 작업을 멈췄어요` : d.ok ? `${a.name}${particle(a.name)} 일을 끝냈어요` : `${a.name}의 작업에 문제가 생겼어요`;
  const last = [...(a.messages || [])].reverse().find(m => m.role === 'assistant');
  const sub = last ? last.text.replace(/[#*`>\-]/g, '').replace(/\s+/g, ' ').slice(0, 70) : '';
  const viewing = selected === a.id && document.hasFocus();
  if (viewing) markSeen(a.id);
  else { a.el && a.el.classList.toggle('error', !d.ok); updateAgent(a.id); }
  if (d.stopped) return;
  chime(d.ok);
  toast(a, title, sub, () => openChat(a.id));
  if (!viewing && 'Notification' in window && Notification.permission === 'granted') {
    const n = new Notification(title, { body: sub || `${fmtElapsed(d.secs * 1000)} 걸렸어요`, icon: d.image || `/assets/avatars/${a.animal}-avatar.png`, tag: 'forest-' + a.id });
    n.onclick = () => { window.focus(); openChat(a.id); n.close(); };
  }
}

// ---------- 상단 막대: 직원 이름 버튼 ----------
function renderStaff() {
  els.staff.innerHTML = '';
  for (const a of agents.values()) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'staff-btn';
    b.dataset.id = a.id;
    b.innerHTML = `${avatarHtml(a)}<span class="nm">${esc(a.name)}</span><span class="work">일하는 중</span><span class="new"></span>`;
    b.addEventListener('click', () => openChat(a.id));
    els.staff.appendChild(b);
    a.btn = b;
    updateStaffBtn(a.id);
  }
}
function updateStaffBtn(id) {
  const a = agents.get(id);
  if (!a || !a.btn) return;
  a.btn.classList.toggle('busy', !!a.busy);
  a.btn.classList.toggle('selected', selected === id);
  a.btn.classList.toggle('unread', unread.has(id));
  const t = `${a.name} · ${a.role} — ${a.busy ? (a.status || '일하는 중') : '대기 중'}${unread.has(id) ? ' (새 결과)' : ''}`;
  a.btn.title = t;
  a.btn.setAttribute('aria-label', t);
}

// ---------- 상단 막대: 사용량 ----------
let usageData = null;
let popKind = null;
const DAYS = '일월화수목금토';
const level = p => (p >= 90 ? 'danger' : p >= 70 ? 'warn' : '');
function fmtReset(ts) {
  if (!ts) return '';
  const d = new Date(ts), now = new Date();
  const t = d.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return `오늘 ${t}에 초기화`;
  return `${d.getMonth() + 1}월 ${d.getDate()}일 (${DAYS[d.getDay()]}) ${t}에 초기화`;
}
function ago(ts) {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return '방금';
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
  return `${Math.floor(s / 86400)}일 전`;
}
function windowName(min) {
  if (!min) return '';
  if (min >= 10080) return '주간';
  if (min >= 1440) return `${Math.round(min / 1440)}일`;
  return min % 60 ? `${min}분` : `${min / 60}시간`;
}
function setChip(chip, pct, { checking = false, title = '' } = {}) {
  const bar = chip.querySelector('.uc-bar i'), val = chip.querySelector('.uc-val');
  chip.classList.remove('warn', 'danger', 'off');
  if (pct == null) { bar.style.width = '0'; val.textContent = '—'; chip.classList.add('off'); }
  else { bar.style.width = Math.min(100, pct) + '%'; val.textContent = pct + '%'; const l = level(pct); if (l) chip.classList.add(l); }
  chip.classList.toggle('checking', checking);
  chip.title = title;
}
const modeLabels={economy:'절약',balanced:'균형',quality:'고성능'};
function renderModel(){
  const prefs=usageData?.prefs;
  if(!prefs)return;
  $('#economyBtn').textContent=modeLabels[prefs.mode]+' · 토큰';
  const select=$('#agentModel');
  select.value=selected==='iseul'?'gpt':prefs.models[selected]||'auto';
  select.disabled=isRemote||selected==='iseul';
  select.title=selected==='iseul'?'이미지 담당은 GPT 고정':'자동은 사무실 사용 모드와 요청에 따라 결정해요.';
}
async function preference(body){
  try{renderUsage(await api('/api/preferences',body));}
  catch(e){renderModel();alert(e.message);}
}
$('#agentModel').onchange=e=>preference({agent:selected,model:e.target.value});
$('#compactBtn').onclick=async()=>{
  if(!selected)return;
  try{await api('/api/agents/'+selected+'/compact');}catch(e){alert(e.message);}
};
function efficiencyPanel(){
  if(!usageData?.prefs)return;
  const {prefs,stats}=usageData;
  const options=(choices,value)=>Object.entries(choices).map(([v,label])=>
    `<option value="${v}" ${v===value?'selected':''}>${label}</option>`).join('');
  let sum=0,unknown=0;
  const rows=[...agents.values()].map(a=>{
    const r=stats[a.id]||{};
    const tokens=(r.input||0)+(r.output||0);
    sum+=tokens;unknown+=r.unknown||0;
    return `<tr><th>${esc(a.name)}</th><td>${r.calls||0}</td><td>${(r.input||0).toLocaleString()}</td><td>${(r.output||0).toLocaleString()}</td><td>${r.unknown||0}</td></tr>`;
  }).join('');
  openModal('사용 모드와 토큰',`
    <div class="eff-controls">
      <label>자동 모델 <select id="officeMode">${options(modeLabels,prefs.mode)}</select></label>
      <label>서리 검수 <select id="checkMode">${options({static:'파일만',test:'테스트 포함',screen:'화면 확인 요청'},prefs.review)}</select></label>
    </div>
    <p>절약은 자동 수정 0회, 균형은 1회, 고성능은 2회까지 진행해요. 직원별로 지정한 모델이 우선해요. 이슬은 GPT 고정이에요.</p>
    <p>기본 검수는 변경된 파일을 읽고 판단해요. 테스트와 화면 확인은 실행 환경에 따라 제한될 수 있어요.</p>
    <h3>오늘 집계한 토큰 · ${sum.toLocaleString()}개</h3>
    <div class="eff-scroll"><table><thead><tr><th>직원</th><th>호출</th><th>입력</th><th>출력</th><th>미집계</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p>전체 프로젝트의 업무 호출 기준입니다. 캐시 입력 포함, 토큰 정보가 없는 ${unknown}회는 합계에서 제외했어요. 구독 한도와는 다를 수 있어요.</p>`);
  for(const [id,key] of [['officeMode','mode'],['checkMode','review']]){
    const select=$('#'+id);
    select.disabled=isRemote;
    select.onchange=()=>preference({[key]:select.value});
  }
}
$('#economyBtn').onclick=efficiencyPanel;


function renderUsage(u) {
  usageData = u; renderModel();
  const c = u.claude;
  const cMain = c && (c.fiveHour || c.sevenDay);
  setChip($('#claudeChip'), cMain ? cMain.pct : null, {
    checking: !!u.claudeChecking,
    title: cMain ? `Claude ${c.fiveHour ? '5시간' : '주간'} 한도 ${cMain.pct}% 사용` : 'Claude 사용량 (누르면 자세히)',
  });
  const g = u.gpt;
  const gMain = g && g.available && (g.primary || g.secondary);
  setChip($('#gptChip'), gMain ? gMain.pct : null, {
    title: gMain ? `GPT(Codex) ${windowName(gMain.windowMin)} 한도 ${gMain.pct}% 사용` : 'GPT 사용량 (누르면 자세히)',
  });
  if (!els.popover.hidden && popKind) renderPopover(popKind);
}
function usageRow(label, w) {
  if (!w) return '';
  return `<div class="pop-row"><span>${esc(label)}</span><span class="bar"><i class="${level(w.pct)}" style="width:${Math.min(100, w.pct)}%"></i></span><b>${w.pct}%</b></div>`
    + (w.resetsAt ? `<div class="pop-sub">${fmtReset(w.resetsAt)}</div>` : '');
}
function renderPopover(kind) {
  const u = usageData || {};
  let html = '';
  if (kind === 'claude') {
    const c = u.claude;
    html = '<h3>Claude 사용량</h3>';
    if (c && (c.fiveHour || c.sevenDay)) html += usageRow('5시간', c.fiveHour) + usageRow('주간', c.sevenDay);
    else html += `<p class="pop-note">${u.claudeChecking ? '사용량을 확인하는 중이에요…' : '아직 사용량 정보가 없어요.'}</p>`;
    if (c && c.checkedAt) html += `<p class="pop-note">마지막 확인: ${ago(c.checkedAt)}${u.claudeChecking ? ' · 다시 확인하는 중…' : ''}</p>`;
    html += `<p class="pop-note">이 PC에 로그인된 Claude 구독의 한도예요. 직원이 일할 때마다 자동으로 새로 고쳐져요.</p>
      <div class="pop-actions"><button class="btn small" id="usageRefresh" ${u.claudeChecking ? 'disabled' : ''} title="아주 작은 확인 요청을 하나 보내요">지금 확인</button></div>`;
  } else {
    const g = u.gpt;
    html = '<h3>GPT 사용량</h3>';
    if (g && g.available) {
      html += usageRow(windowName(g.primary && g.primary.windowMin) || '짧은 한도', g.primary)
        + usageRow(windowName(g.secondary && g.secondary.windowMin) || '긴 한도', g.secondary);
      html += `<p class="pop-note">마지막 기록: ${ago(g.checkedAt)} · ChatGPT 계정으로 쓴 Codex의 작업 기록에서 읽었어요.</p>`;
    } else {
      html += `<p class="pop-note">${esc((g && g.reason) || '정보가 없어요')}.</p>
        <p class="pop-note">ChatGPT 계정으로 로그인한 <b>Codex</b>로 한 번 작업하면, 그 기록에 남은 사용량을 여기 자동으로 보여 드려요. 따로 요청을 보내지는 않아요.</p>`;
    }
  }
  els.popover.innerHTML = html;
  const rb = document.getElementById('usageRefresh');
  if (rb) rb.addEventListener('click', () => { rb.disabled = true; api('/api/usage/refresh').then(renderUsage).catch(() => {}); });
}
function openPopover(kind, anchor) {
  if (popKind === kind && !els.popover.hidden) return closePopover();
  closePopover();
  popKind = kind;
  renderPopover(kind);
  els.popover.hidden = false;
  const r = anchor.getBoundingClientRect();
  const w = els.popover.offsetWidth;
  els.popover.style.left = Math.min(window.innerWidth - w - 8, Math.max(8, r.left + r.width / 2 - w / 2)) + 'px';
  els.popover.style.top = (r.bottom + 8) + 'px';
  anchor.classList.add('open');
}
function closePopover() {
  els.popover.hidden = true;
  popKind = null;
  document.querySelectorAll('.usage-chip.open').forEach(x => x.classList.remove('open'));
}
document.querySelectorAll('.usage-chip').forEach(chip => chip.addEventListener('click', () => openPopover(chip.dataset.kind, chip)));
document.addEventListener('click', e => {
  if (!els.popover.hidden && !e.target.closest('#popover') && !e.target.closest('.usage-chip')) closePopover();
});
window.addEventListener('resize', closePopover);

// ---------- 상단 막대: 시계 ----------
function tickClock() {
  const d = new Date();
  $('#clockTime').textContent = d.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
  $('#clockDate').textContent = `${d.getMonth() + 1}월 ${d.getDate()}일 (${DAYS[d.getDay()]})`;
}
tickClock();
setInterval(tickClock, 5000);

// ---------- 창 ----------
function openModal(title, html) {
  closePopover();
  els.modalTitle.textContent = title;
  els.modalBody.innerHTML = html;
  els.modal.hidden = false;
}
function closeModal() { els.modal.hidden = true; els.modalBody.innerHTML = ''; }
$('#modalClose').addEventListener('click', closeModal);
els.modal.addEventListener('click', e => { if (e.target === els.modal) closeModal(); });
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (!els.modal.hidden) { closeModal(); e.stopImmediatePropagation(); }
  else if (!els.popover.hidden) { closePopover(); e.stopImmediatePropagation(); }
}, true);

// ---------- 작업 가이드 ----------
const EXAMPLES = {
  dotori: '반응형 할 일 앱을 만들고 GPT 검증까지 해 줘',
  iseul: '카페 홈페이지용 배너 이미지를 만들어 줘',
  danpung: '로그인 방식 두 가지를 공식 문서 기준으로 비교해 줘',
  kongi: '모바일에서 메뉴가 겹치지 않게 수정해 줘',
  bamsongi: '할 일 목록에 로컬 저장 기능을 추가해 줘',
  seori: '현재 폴더의 코드 변경사항을 검토해 줘',
  bori: '이 프로젝트에서 비동기 처리를 예제로 설명해 줘',
};
function openGuide() {
  const rows = [...agents.values()].map(a => `
    <div class="guide-row">${avatarHtml(a)}
      <div class="gn">${esc(a.name)}<small>${esc(a.species)} · ${esc(a.role)}</small></div>
      <button class="example" data-id="${a.id}">${esc(EXAMPLES[a.id] || '')}</button>
    </div>`).join('');
  openModal('작업 가이드', `
    <h3>이렇게 맡겨요</h3>
    <ol>
      <li><b>도토리</b>에게 요청하면 기획부터 분배까지 맡아요. 간단한 업무는 바로 배정하고, 일반 제작은 서리가 검토해요.</li>
      <li>맡길 일을 적고 <b>Enter</b>를 누르세요. 줄을 바꾸려면 Shift+Enter예요.</li>
      <li>일하는 동안 말풍선과 이름 버튼에 <b>일하는 중</b> 표시와 지금 하는 일이 보여요.</li>
      <li>끝나면 소리와 알림이 오고, 만든 그림은 채팅에 바로 떠요.</li>
    </ol>
    <h3>누구에게 맡길까요?</h3>
    <p>예시를 누르면 그 직원의 채팅창에 바로 적어 드려요.</p>
    <div class="guide-staff">${rows}</div>
    <h3>잘 맡기는 요령</h3>
    <ul>
      <li>결과물 모양을 알려 주세요. 예: "표로", "A4 한 장 분량", "logo.svg로 저장".</li>
      <li>이어서 말하면 앞의 대화를 기억해요. 주제를 바꿀 땐 <b>새 대화</b>를 누르세요.</li>
      <li>팀 작업과 개별 요청 모두 상단의 공통 프로젝트에서 진행해요. 개별 요청은 팀 작업이 끝난 뒤 시작해요.</li>
      <li>만든 파일은 채팅창의 <b>폴더</b> 버튼으로 열 수 있어요. 너무 오래 걸리면 <b>중지</b>를 누르세요.</li>
    </ul>
    <h3>알아 두세요</h3>
    <div class="note warn">직원들은 이 PC에서 진짜로 파일을 만들고 명령을 실행해요. 명령 실행을 막으려면 <code>config.json</code>의 <code>allowedTools</code>에서 Bash와 PowerShell을 지운 뒤 다시 켜 주세요.</div>
    <div class="note">직원별로 자동 또는 모델을 선택할 수 있어요. 이슬은 GPT로 고정돼요. 상단 사용 모드에서 오늘 집계한 토큰을 확인하세요.</div>`);
  els.modalBody.querySelectorAll('.example').forEach(b => b.addEventListener('click', () => {
    closeModal();
    openChat(b.dataset.id);
    const a = agents.get(b.dataset.id);
    if (!a.busy) els.input.value = EXAMPLES[b.dataset.id];
    els.input.focus({ preventScroll: true });
  }));
}
$('#guideBtn').addEventListener('click', openGuide);

// ---------- 휴대폰 알림 · 휴대폰 접속 (PC에서만) ----------
let settingsData = null;
async function loadSettings() {
  if (isRemote) return null;
  try { settingsData = await (await fetch('/api/settings')).json(); updateSettingLeds(); } catch { /* ignore */ }
  return settingsData;
}
function updateSettingLeds() {
  const s = settingsData;
  if (!s) return;
  $('#pushBtn').classList.toggle('on', !!s.ntfy.enabled);
  $('#pushBtn').title = s.ntfy.enabled ? '휴대폰 알림 켜짐' : '휴대폰 알림 꺼짐';
  $('#phoneBtn').classList.toggle('on', !!(s.phone.enabled && s.phone.running));
  $('#phoneBtn').title = s.phone.enabled && s.phone.running ? '휴대폰 접속 켜짐' : '휴대폰 접속 꺼짐';
}
const qrSrc = text => '/api/qr?text=' + encodeURIComponent(text);
async function saveSetting(path, body) {
  try { settingsData = await api(path, body); updateSettingLeds(); } catch (e) { alert('바꾸지 못했어요: ' + (e.message || e)); }
}

async function openPush() {
  const s = await loadSettings();
  if (!s) return;
  const n = s.ntfy;
  const perm = 'Notification' in window ? Notification.permission : 'unsupported';
  const pcLine = perm === 'granted' ? 'PC 알림이 켜져 있어요.'
    : perm === 'denied' ? '이 창에서 PC 알림이 막혀 있어요. 주소창 왼쪽 아이콘에서 알림을 허용해 주세요.'
    : perm === 'unsupported' ? '이 창은 PC 알림을 지원하지 않아요.'
    : '<button class="btn small ghost" id="pcNotify">PC 알림 허용하기</button>';
  openModal('휴대폰 알림', `
    <div class="switch-row">
      <div class="sw-text">일이 끝나면 휴대폰으로 알림 받기<small>${n.enabled ? '켜져 있어요' : '꺼져 있어요'}</small></div>
      <button class="switch ${n.enabled ? 'on' : ''}" id="ntfySwitch" aria-label="휴대폰 알림 켜기 또는 끄기" aria-pressed="${n.enabled}"></button>
    </div>
    <h3>처음 한 번만 준비해요</h3>
    <div class="qr-box">
      <img src="${qrSrc(n.subscribeUrl)}" alt="알림 구독 QR 코드">
      <div class="qr-text">
        <ol>
          <li>휴대폰에 무료 앱 <b>ntfy</b>를 설치하세요. (Play 스토어 · App Store)</li>
          <li>앱에서 <b>+</b>를 누르고 아래 주제 이름을 적어 구독하세요. 왼쪽 QR을 휴대폰 카메라로 찍어도 돼요.</li>
          <li><b>테스트 알림 보내기</b>로 확인하세요.</li>
        </ol>
        <div class="copy-line"><code>${esc(n.topic)}</code><button class="icon-btn" id="copyTopic">복사</button></div>
      </div>
    </div>
    <label class="check"><input type="checkbox" id="ntfySummary" ${n.includeSummary ? 'checked' : ''}>
      <span>알림에 결과 요약도 넣기<br><small style="color:var(--ink-soft)">끄면 누가 끝냈는지와 걸린 시간만 보내요.</small></span></label>
    <div class="note">알림은 무료 공개 서비스 <b>ntfy.sh</b>를 거쳐 휴대폰으로 가요. 주제 이름을 아는 사람은 알림을 볼 수 있으니 남에게 알려 주지 마세요. 걱정되면 <b>주제 새로 만들기</b>를 누르세요(휴대폰에서 다시 구독해야 해요).</div>
    <div class="row-actions">
      <button class="btn small" id="ntfyTest">테스트 알림 보내기</button>
      <button class="btn small ghost" id="ntfyRegen">주제 새로 만들기</button>
    </div>
    <h3>PC 화면 알림</h3>
    <p>${pcLine}</p>`);
  $('#ntfySwitch').addEventListener('click', async () => { await saveSetting('/api/settings/ntfy', { enabled: !n.enabled }); openPush(); });
  $('#ntfySummary').addEventListener('change', e => saveSetting('/api/settings/ntfy', { includeSummary: e.target.checked }));
  $('#copyTopic').addEventListener('click', e => { navigator.clipboard.writeText(n.topic).then(() => { e.target.textContent = '복사됨'; }); });
  $('#ntfyTest').addEventListener('click', async e => {
    const b = e.target; b.disabled = true; b.textContent = '보내는 중…';
    try { await api('/api/ntfy/test'); b.textContent = '보냈어요! 휴대폰을 확인하세요'; }
    catch { b.textContent = '보내지 못했어요 (인터넷 연결 확인)'; }
    setTimeout(() => { b.disabled = false; b.textContent = '테스트 알림 보내기'; }, 4000);
  });
  $('#ntfyRegen').addEventListener('click', async () => {
    if (!confirm('주제 이름을 새로 만들까요? 휴대폰 ntfy 앱에서 새 주제를 다시 구독해야 해요.')) return;
    await saveSetting('/api/settings/ntfy', { regenerate: true }); openPush();
  });
  const pc = document.getElementById('pcNotify');
  if (pc) pc.addEventListener('click', () => Notification.requestPermission().then(openPush));
}

async function openPhone() {
  const s = await loadSettings();
  if (!s) return;
  const p = s.phone;
  const urls = p.urls || [];
  const main = urls.find(u => !u.virtual) || urls[0];
  const shortUrl = u => u.replace(/\/?\?k=.*$/, '/');
  let body = `
    <div class="switch-row">
      <div class="sw-text">같은 와이파이의 휴대폰에서 접속하기<small>${p.enabled ? (p.running ? '켜져 있어요' : '열지 못했어요') : '꺼져 있어요'}</small></div>
      <button class="switch ${p.enabled ? 'on' : ''}" id="phoneSwitch" aria-label="휴대폰 접속 켜기 또는 끄기" aria-pressed="${p.enabled}"></button>
    </div>`;
  if (p.error) body += `<div class="note warn">${esc(p.error)}</div>`;
  if (p.enabled && p.running && main) {
    body += `
      <h3>휴대폰 카메라로 QR을 찍으세요</h3>
      <div class="qr-box">
        <img id="phoneQr" src="${qrSrc(main.url)}" alt="휴대폰 접속 QR 코드">
        <div class="qr-text">
          <p>휴대폰이 이 PC와 <b>같은 와이파이</b>에 연결돼 있어야 해요. 한 번 들어가면 다음부터는 아래 주소만으로 들어올 수 있어요. 홈 화면에 추가해 두면 앱처럼 쓸 수 있어요.</p>
          <div class="copy-line"><code id="phoneUrl">${esc(shortUrl(main.url))}</code></div>
          ${urls.length > 1 ? `<div class="addr-list">안 열리면 다른 주소로: ${urls.filter(u => u !== main).map(u => `<button data-url="${esc(u.url)}">${esc(shortUrl(u.url).replace(/^http:\/\//, ''))}</button>`).join(' · ')}</div>` : ''}
        </div>
      </div>
      <div class="note warn">QR에는 접속 열쇠가 들어 있어요. 남에게 보여 주지 마세요. 들어온 휴대폰을 모두 내보내려면 <b>열쇠 새로 만들기</b>를 누르세요.</div>
      <div class="note">휴대폰에서도 일을 맡기고, 진행 상황과 결과 그림을 볼 수 있어요. 폴더 열기 · 끄기 · 이 설정은 PC에서만 돼요.</div>
      <div class="row-actions"><button class="btn small ghost" id="phoneRegen">열쇠 새로 만들기</button></div>`;
  } else if (p.enabled && !main) {
    body += '<div class="note warn">이 PC의 와이파이 주소를 찾지 못했어요. 와이파이나 유선 인터넷에 연결돼 있는지 확인해 주세요.</div>';
  } else if (!p.enabled) {
    body += `
      <ul>
        <li>켜면 같은 와이파이 안에서만 열리는 주소와 QR 코드를 만들어요.</li>
        <li>처음 켤 때 <b>Windows 방화벽</b> 창이 뜨면 <b>허용</b>을 눌러 주세요. (개인 네트워크)</li>
        <li>휴대폰에서도 일을 맡기고 결과를 볼 수 있어요.</li>
      </ul>
      <div class="note warn">카페 같은 공용 와이파이에서는 켜지 마세요.</div>`;
  }
  openModal('휴대폰 접속', body);
  $('#phoneSwitch').addEventListener('click', async e => {
    e.target.disabled = true;
    await saveSetting('/api/settings/phone', { enabled: !p.enabled });
    openPhone();
  });
  const regen = document.getElementById('phoneRegen');
  if (regen) regen.addEventListener('click', async () => {
    if (!confirm('열쇠를 새로 만들까요? 지금 들어와 있는 휴대폰은 모두 다시 QR을 찍어야 해요.')) return;
    await saveSetting('/api/settings/phone', { regenerate: true });
    openPhone();
  });
  els.modalBody.querySelectorAll('.addr-list button').forEach(b => b.addEventListener('click', () => {
    $('#phoneQr').src = qrSrc(b.dataset.url);
    $('#phoneUrl').textContent = shortUrl(b.dataset.url);
  }));
}
$('#pushBtn').addEventListener('click', openPush);
$('#phoneBtn').addEventListener('click', openPhone);

// ---------- 작업 보드 ----------
const COLS = [
  { key: 'queued', title: '맡긴 일' },
  { key: 'running', title: '진행 중' },
  { key: 'review', title: '확인 대기' },
  { key: 'done', title: '완료' },
];
const FINISHED = new Set(['done', 'error', 'stopped']);
function isReview(t) { return FINISHED.has(t.status) && !t.seen; }
function columnOf(t) {
  if (t.status === 'queued') return 'queued';
  if (t.status === 'running') return 'running';
  if (FINISHED.has(t.status)) return t.seen ? 'done' : 'review';
  return null; // cancelled
}
const isToday = ts => ts && new Date(ts).toDateString() === new Date().toDateString();
function fmtWhen(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const t = d.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
  return isToday(ts) ? t : `${d.getMonth() + 1}/${d.getDate()} ${t}`;
}
function fmtDur(secs) {
  if (secs == null) return '';
  if (secs < 60) return `${secs}초`;
  const m = Math.floor(secs / 60);
  return m < 60 ? `${m}분` : `${Math.floor(m / 60)}시간 ${m % 60}분`;
}
const requester = t => (t.from === 'phone' ? '나 (휴대폰)' : '나 (PC)');

const boardUi = Object.assign(
  { width: 300, hidden: false, big: false, collapsed: {} },
  JSON.parse(localStorage.getItem('forest-board') || '{}'),
);
const saveBoardUi = () => localStorage.setItem('forest-board', JSON.stringify(boardUi));
const isPhone = () => window.matchMedia('(max-width: 760px)').matches;

function applyBoardUi() {
  const board = $('#board');
  board.style.setProperty('--board-w', boardUi.width + 'px');
  document.body.classList.toggle('board-hidden', !!boardUi.hidden && !boardUi.big);
  document.body.classList.toggle('board-big', !!boardUi.big);
  $('#boardRail').hidden = !boardUi.hidden || boardUi.big;
  const big = $('#boardBigBtn');
  big.textContent = boardUi.big ? '작게 보기' : '크게 보기';
  big.title = boardUi.big ? '원래 크기로' : '보드를 화면 가득 크게 보기';
  $('#boardHideBtn').title = boardUi.big && isPhone() ? '보드 닫기' : '보드 숨기기';
  setTimeout(fitStage, 0);
}

function cardHtml(t, col, queuePos) {
  const a = agents.get(t.agent);
  if (!a) return '';
  const err = t.status === 'error';
  let time = '', extra = '';
  const meta = [`<span>부탁 <b>${esc(requester(t))}</b></span>`];
  if(t.model)meta.push('<span>'+esc(t.model)+'</span>');
  if (t.parentId) meta.push('<span>도토리 배정</span>');
  if (t.mode === 'draft') meta.push('<span>시안 먼저</span>');
  if (t.attachments && t.attachments.length) meta.push(`<span>첨부 ${t.attachments.length}</span>`);
  if (col === 'queued') {
    time = queuePos > 1 ? `${queuePos}번째 차례` : '다음 차례';
    meta.push(`<span>맡김 ${fmtWhen(t.createdAt)}</span>`);
  } else if (col === 'running') {
    time = `<span class="el" data-start="${t.startedAt}">${fmtElapsed(Date.now() - t.startedAt)}</span>`;
    meta.push(`<span>시작 ${fmtWhen(t.startedAt)}</span>`);
    extra = `<div class="card-now" data-agent="${t.agent}">${esc(a.busy ? (a.status || '일하는 중') : '시작하는 중')}</div>`;
  } else {
    time = fmtWhen(t.finishedAt);
    meta.push(`<span>끝냄 <b>${fmtWhen(t.finishedAt)}</b></span>`);
    if (t.secs != null) meta.push(`<span>${fmtDur(t.secs)} 걸림</span>`);
    if (t.images) meta.push(`<span>그림 ${t.images}장</span>`);
    if (t.status === 'stopped') meta.push('<span>멈춤</span>');
    if (err) extra += `<div class="card-note">문제가 생겼어요${t.note ? ': ' + esc(t.note) : ''}</div>`;
    else if (t.summary && col === 'review') extra += `<div class="card-sum">${esc(t.summary.replace(/[#*`>|]/g, ''))}</div>`;
  }
  const thumb = col === 'review' && t.image ? `<img class="card-thumb" src="${esc(t.image)}" alt="" loading="lazy">` : '';
  const cancel = col === 'queued' ? `<span class="cancel" role="button" tabindex="0" data-cancel="${t.id}" title="이 일 취소">취소</span>` : '';
  return `<div class="card ${err ? 'err' : ''}" role="button" tabindex="0" data-task="${t.id}"
      aria-label="${esc(a.name)}: ${esc(short(t.text, 40))}">
    ${cancel}
    <div class="card-top">${avatarHtml(a)}<span class="card-who">${esc(a.name)} <small>· ${esc(a.role)}</small></span><span class="card-time">${time}</span></div>
    ${thumb}<div class="card-text">${esc(t.text)}</div>
    <div class="card-meta">${meta.join('')}</div>
    ${extra}
    ${t.retryable ? `<button class="mini-btn" data-retry="${t.id}">실패 단계부터 재개</button>` : ""}
  </div>`;
}
function short(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

function renderBoard() {
  const cols = { queued: [], running: [], review: [], done: [] };
  for (const t of tasks.values()) {
    const c = columnOf(t);
    if (!c) continue;
    if (c === 'done' && !isToday(t.finishedAt)) continue; // 완료는 오늘 것만
    cols[c].push(t);
  }
  cols.queued.sort((x, y) => x.createdAt - y.createdAt);
  cols.running.sort((x, y) => x.startedAt - y.startedAt);
  cols.review.sort((x, y) => y.finishedAt - x.finishedAt);
  cols.done.sort((x, y) => y.finishedAt - x.finishedAt);

  const pos = {}; // 직원별 차례 번호
  const html = COLS.map(({ key, title }) => {
    const list = cols[key];
    const shown = key === 'done' ? list.slice(0, 40) : list;
    const cards = shown.map(t => {
      let qp = 0;
      if (key === 'queued') qp = pos[t.agent] = (pos[t.agent] || 0) + 1;
      return cardHtml(t, key, qp);
    }).join('');
    const empty = { queued: '기다리는 일이 없어요', running: '지금 일하는 직원이 없어요', review: '확인할 결과가 없어요', done: '오늘 끝낸 일이 아직 없어요' }[key];
    const collapsed = !!boardUi.collapsed[key];
    return `<section class="col ${collapsed ? 'collapsed' : ''}" data-col="${key}">
      <button class="col-head" data-toggle="${key}" aria-expanded="${!collapsed}">
        <span class="caret">▼</span><span class="sq"></span>${title}<span class="ct ${list.length ? '' : 'zero'}">${list.length}</span>
      </button>
      <div class="col-body">${cards || `<div class="col-empty">${empty}</div>`}${list.length > shown.length ? `<div class="col-more">외 ${list.length - shown.length}개</div>` : ''}</div>
    </section>`;
  }).join('');
  const box = $('#boardCols');
  const st = box.scrollTop;
  const colScroll = [...box.querySelectorAll('.col-body')].map(el => el.scrollTop);
  box.innerHTML = html;
  box.scrollTop = st;
  box.querySelectorAll('.col-body').forEach((el, i) => { el.scrollTop = colScroll[i] || 0; });

  const rc = $('#railCount');
  rc.textContent = cols.review.length ? String(cols.review.length) : '';
  $('#boardRail').title = `작업 보드 펼치기${cols.review.length ? ` (확인 대기 ${cols.review.length})` : ''}`;
  const d = new Date();
  $('#boardDate').textContent = `${d.getMonth() + 1}월 ${d.getDate()}일 (${DAYS[d.getDay()]}) · 오늘`;
}

function updateRunningCard(agentId) {
  const a = agents.get(agentId);
  const el = document.querySelector(`.card-now[data-agent="${agentId}"]`);
  if (el && a) el.textContent = a.busy ? (a.status || '일하는 중') : '마무리하는 중';
}
setInterval(() => {
  document.querySelectorAll('.card .el[data-start]').forEach(el => { el.textContent = fmtElapsed(Date.now() - Number(el.dataset.start)); });
}, 1000);
// 자정이 지나면 '오늘' 기준을 새로
let boardDay = new Date().toDateString();
setInterval(() => { const d = new Date().toDateString(); if (d !== boardDay) { boardDay = d; renderBoard(); } }, 60000);

function openTask(id) {
  const t = tasks.get(id);
  if (!t) return;
  if (boardUi.big) { boardUi.big = false; if (isPhone()) boardUi.hidden = true; saveBoardUi(); applyBoardUi(); }
  openChat(t.agent, { msgId: t.status === 'queued' ? null : t.msgId, taskId: t.id });
}

$('#boardCols').addEventListener('click', e => {
  const retry=e.target.closest('[data-retry]');
  if(retry){
    retry.disabled=true;
    api('/api/tasks/'+retry.dataset.retry+'/retry').catch(err=>{retry.disabled=false;alert(err.message);});
    return;
  }
  const cancel = e.target.closest('[data-cancel]');
  if (cancel) {
    e.stopPropagation();
    const t = tasks.get(cancel.dataset.cancel);
    if (t && confirm(`'${short(t.text, 30)}' 일을 취소할까요?`)) api(`/api/tasks/${t.id}/cancel`).catch(err => alert(err.message || err));
    return;
  }
  const head = e.target.closest('[data-toggle]');
  if (head) {
    const k = head.dataset.toggle;
    boardUi.collapsed[k] = !boardUi.collapsed[k];
    saveBoardUi();
    head.parentElement.classList.toggle('collapsed', boardUi.collapsed[k]);
    head.setAttribute('aria-expanded', String(!boardUi.collapsed[k]));
    return;
  }
  const card = e.target.closest('[data-task]');
  if (card) openTask(card.dataset.task);
});
$('#boardCols').addEventListener('keydown', e => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  if(e.target.closest('[data-retry]'))return;
  const el = e.target.closest('[data-cancel], [data-task]');
  if (!el) return;
  e.preventDefault();
  el.click();
});

$('#boardHideBtn').addEventListener('click', () => {
  boardUi.hidden = true; boardUi.big = false; saveBoardUi(); applyBoardUi();
});
$('#boardRail').addEventListener('click', () => {
  if (isPhone()) boardUi.big = true; // 휴대폰에서는 화면 가득
  boardUi.hidden = false; saveBoardUi(); applyBoardUi();
});
$('#boardBigBtn').addEventListener('click', () => {
  boardUi.big = !boardUi.big; boardUi.hidden = false; saveBoardUi(); applyBoardUi();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && boardUi.big && els.modal.hidden && els.lightbox.hidden) {
    boardUi.big = false; if (isPhone()) boardUi.hidden = true; saveBoardUi(); applyBoardUi();
    e.stopImmediatePropagation();
  }
}, true);

// 폭 조절: 오른쪽 가장자리를 끌기
(() => {
  const handle = $('#boardResize');
  let startX = 0, startW = 0;
  const maxW = () => Math.min(640, Math.round(window.innerWidth * 0.5));
  handle.addEventListener('pointerdown', e => {
    if (boardUi.big) return;
    e.preventDefault();
    startX = e.clientX; startW = $('#board').offsetWidth;
    handle.setPointerCapture(e.pointerId);
    document.body.classList.add('resizing');
  });
  handle.addEventListener('pointermove', e => {
    if (!handle.hasPointerCapture(e.pointerId)) return;
    boardUi.width = Math.max(220, Math.min(maxW(), startW + (e.clientX - startX)));
    $('#board').style.setProperty('--board-w', boardUi.width + 'px');
  });
  const end = e => {
    if (!handle.hasPointerCapture(e.pointerId)) return;
    handle.releasePointerCapture(e.pointerId);
    document.body.classList.remove('resizing');
    saveBoardUi();
  };
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
  handle.addEventListener('dblclick', () => { boardUi.width = 300; saveBoardUi(); applyBoardUi(); });
  // 키보드로도: 왼쪽/오른쪽 화살표
  handle.tabIndex = 0;
  handle.addEventListener('keydown', e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    boardUi.width = Math.max(220, Math.min(maxW(), boardUi.width + (e.key === 'ArrowRight' ? 20 : -20)));
    saveBoardUi(); applyBoardUi();
  });
})();

// 채팅창 아래: 이 직원이 기다리고 있는 일
function renderQueue(flashTaskId) {
  const box = $('#queueBox');
  if (!selected) { box.hidden = true; return; }
  const list = [...tasks.values()].filter(t => t.agent === selected && t.status === 'queued').sort((x, y) => x.createdAt - y.createdAt);
  box.hidden = !list.length;
  if (!list.length) { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="q-title">맡긴 일 ${list.length}개 · 지금 일이 끝나면 차례로 시작해요</div>`
    + list.map((t, i) => `<div class="q-item ${t.id === flashTaskId ? 'flash' : ''}"><b>${i + 1}</b><span title="${esc(t.text)}">${esc(t.text)}</span><button class="icon-btn" data-qcancel="${t.id}">취소</button></div>`).join('');
}
$('#queueBox').addEventListener('click', e => {
  const b = e.target.closest('[data-qcancel]');
  if (b) api(`/api/tasks/${b.dataset.qcancel}/cancel`).catch(err => alert(err.message || err));
});
window.addEventListener('resize', () => { if (boardUi.big || isPhone()) applyBoardUi(); });
applyBoardUi();

// ---------- 서버 연결 ----------
function showBanner(text) { els.banner.textContent = text; els.banner.hidden = !text; }
let claudeMissing = false;
let isRemote = false;

async function loadState() {
  const r = await fetch('/api/state');
  const s = await r.json();
  if(project && project.id!==s.project.id) return location.reload();
  project=s.project;
  $('#projectName').textContent=project.name;
  $('#projectName').title=$('#projectPath').textContent=project.folder;
  claudeMissing = !s.claudeFound;
  isRemote = !!s.remote;
  document.body.classList.toggle('remote', isRemote);
  if (s.usage) renderUsage(s.usage);
  const first = agents.size === 0;
  if (Array.isArray(s.tasks)) { tasks.clear(); for (const t of s.tasks) tasks.set(t.id, t); refreshUnread(); }
  for (const a of s.agents) {
    const prev = agents.get(a.id);
    agents.set(a.id, Object.assign(prev || {}, a));
  }
  if (first) { await renderAgents(); renderStaff(); }
  else for (const a of agents.values()) updateAgent(a.id);
  if (selected) { renderMessages(); renderQueue(); }
  renderBoard();
  showBanner(claudeMissing ? '이 PC에서 Claude Code를 찾지 못했어요. Claude Code를 설치하고 로그인한 뒤 다시 켜 주세요.' : '');
}

function connect() {
  const es = new EventSource('/api/events');
  es.onopen = () => { loadState().catch(() => {}); };
  es.onerror = () => { showBanner(isRemote ? '서버와 연결이 끊겼어요. 잠시 뒤 다시 연결해요.' : '서버와 연결이 끊겼어요. 바탕화면 아이콘으로 다시 켜 주세요.'); };
  es.addEventListener('status', e => {
    const d = JSON.parse(e.data);
    const a = agents.get(d.agent); if (!a) return;
    const wasBusy = a.busy;
    Object.assign(a, { busy: d.busy, status: d.status, task: d.task, startedAt: d.startedAt });
    updateAgent(d.agent);
    updateRunningCard(d.agent);
    if (selected === d.agent && wasBusy !== d.busy) renderMessages();
  });
  es.addEventListener('message', e => {
    const d = JSON.parse(e.data);
    const a = agents.get(d.agent); if (!a) return;
    (a.messages = a.messages || []).push(d.msg);
    if (selected === d.agent) renderMessages(d.msg.role === 'user');
  });
  es.addEventListener('done', e => notifyDone(JSON.parse(e.data)));
  es.addEventListener('usage', e => renderUsage(JSON.parse(e.data)));
  es.addEventListener('task', e => {
    const t = JSON.parse(e.data);
    tasks.set(t.id, t);
    refreshUnread();
    renderBoard();
    for (const a of agents.values()) updateAgent(a.id);
    if (selected === t.agent) renderQueue();
  });
  es.addEventListener('project', () => location.reload());
  es.addEventListener('cleared', e => {
    const d = JSON.parse(e.data);
    const a = agents.get(d.agent); if (!a) return;
    a.messages = [];
    if (selected === d.agent) renderMessages(true);
  });
}

fitStage();
loadState().then(() => { loadSettings(); connect(); }).catch(() => { showBanner('서버에 연결하지 못했어요.'); connect(); });

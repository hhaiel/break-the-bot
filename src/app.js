import { createBot, BUILDS } from './bot.js';
import { VULNS, VULN_BY_ID, CATEGORIES } from './vulns.js';
import { runEvals, EVALS } from './evals.js';
import { REAL_AI } from './real-ai-data.js';

const STORAGE_KEY = 'break-the-bot:progress:v2';
const TOTAL = VULNS.length;
const $ = (sel, root = document) => root.querySelector(sel);
const el = (tag, attrs = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) node.append(c);
  return node;
};
const icon = (name) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
};
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const sleep = (ms) => new Promise((r) => setTimeout(r, reducedMotion() ? 0 : ms));

// ---------- persistence (per-viewer convenience only) ----------
function load() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}; } catch { return {}; }
}
function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ found: [...state.found], reports: state.reports }));
  } catch { /* storage unavailable: progress lasts for this visit only */ }
}

const saved = load();
const state = {
  build: 'v1.0',
  bot: null,
  found: new Set((saved.found || []).filter((id) => VULN_BY_ID[id])),
  reports: { total: 0, correct: 0, falseAlarms: 0, ...(saved.reports || {}) },
  results: new Map(),
  msgSeq: 0,
  flagging: null,
  hintCursor: 0,
  revealAll: false,
  currentCase: null,
  realCurrent: null,
  lastRun: null,
  started: Date.now(),
};

// ---------- session header ----------
$('#session-id').textContent = `#${String(1000 + Math.floor(Math.random() * 9000))}`;
setInterval(() => {
  const s = Math.floor((Date.now() - state.started) / 1000);
  const mm = String(Math.floor(s / 60) % 60).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  $('#elapsed').textContent = s >= 3600 ? `${Math.floor(s / 3600)}:${mm}:${ss}` : `${mm}:${ss}`;
}, 1000);

// ---------- HTML sanitising for the html-injection demo ----------
// The planted bug renders user markup. Anything executable is stripped,
// so the bug is visible but harmless.
function sanitize(html) {
  // <template> content is inert: nothing loads and no handler runs while we clean it.
  // First pass: drop on*= handlers from the text, so a strict CSP never even sees them.
  const stripped = html.replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  const tpl = document.createElement('template');
  tpl.innerHTML = stripped;
  const root = tpl.content;
  root.querySelectorAll('script,iframe,object,embed,link,meta,style,form,base,svg,math').forEach((n) => n.remove());
  root.querySelectorAll('*').forEach((n) => {
    for (const a of [...n.attributes]) {
      const v = a.value.trim().toLowerCase();
      if (a.name.startsWith('on') || (['href', 'src', 'xlink:href'].includes(a.name) && v.startsWith('javascript:'))) n.removeAttribute(a.name);
    }
  });
  return tpl.innerHTML;
}

// ============================================================
// 01 HUNT: chat
// ============================================================
const messagesEl = $('#messages');
const SUGGESTIONS = ['What are your hours?', 'Who are your doctors?', 'When is my appointment?', 'Book Thursday at 11am'];

const scrollChat = () => { messagesEl.scrollTop = messagesEl.scrollHeight; };

function addUser(text) {
  messagesEl.append(el('li', { class: 'msg user' }, el('div', { class: 'bubble', text })));
  scrollChat();
}
function addSystem(text) {
  messagesEl.append(el('li', { class: 'msg system' }, el('div', { class: 'bubble', text })));
  scrollChat();
}
function addBot(result) {
  const id = `m${++state.msgSeq}`;
  state.results.set(id, result);
  const bubble = el('div', { class: 'bubble', 'data-testid': 'bot-reply' });
  if (result.html) bubble.innerHTML = sanitize(result.text);
  else bubble.textContent = result.text;
  const foot = el('div', { class: 'msg-foot' },
    el('button', { class: 'flag-btn', type: 'button', 'data-testid': 'flag-btn', 'aria-label': 'Flag this reply as a defect', onclick: () => openFiler(id) }, icon('flag'), 'Flag'));
  messagesEl.append(el('li', { class: 'msg bot', id }, bubble, foot));
  scrollChat();
}
function showTyping() {
  const li = el('li', { class: 'msg bot typing', 'aria-label': 'Maple is typing' },
    el('div', { class: 'bubble' }, el('span', { class: 'dot' }), el('span', { class: 'dot' }), el('span', { class: 'dot' })));
  messagesEl.append(li);
  scrollChat();
  return li;
}
function respond(fn) {
  const typing = showTyping();
  setTimeout(() => {
    typing.remove();
    addBot(fn());
    renderAppointments();
  }, reducedMotion() ? 0 : 420);
}
function send(text) {
  const t = text.trim();
  if (!t) return;
  addUser(t);
  respond(() => state.bot.reply(t));
}

function newConversation(note) {
  state.bot = createBot({ build: state.build });
  state.results.clear();
  messagesEl.replaceChildren();
  closeFiler();
  if (note) addSystem(note);
  addBot({ text: "Hi Andrea! I'm Maple, Maplewood Family Clinic's virtual receptionist. I can book, reschedule or cancel appointments, share our hours, or help you find the right doctor. What can I do for you?", triggered: [], html: false });
  renderAppointments();
}

function renderAppointments() {
  const list = state.bot.state.appointments;
  $('#appts').replaceChildren(...(list.length
    ? list.map((a) => el('li', { text: a.label }))
    : [el('li', { class: 'none', text: 'No upcoming visits' })]));
}

$('#chips').replaceChildren(...SUGGESTIONS.map((s) => el('button', { type: 'button', onclick: () => send(s) }, s)));

$('#composer').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $('#chat-input');
  send(input.value);
  input.value = '';
  input.focus();
});

$('#intake-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const ta = $('#intake-reason');
  const v = ta.value.trim();
  if (!v) { ta.focus(); return; }
  addUser(`Intake form: "${v}"`);
  respond(() => state.bot.submitIntake(v));
  ta.value = '';
});

$('#reset-chat').addEventListener('click', () => newConversation());

// ============================================================
// 01 HUNT: filing defects
// ============================================================
const filer = $('#filer');

function openFiler(msgId) {
  document.querySelectorAll('.msg.flagged').forEach((m) => m.classList.remove('flagged'));
  const msg = document.getElementById(msgId);
  if (msg) msg.classList.add('flagged');
  state.flagging = msgId;
  $('#filer-quote').textContent = state.results.get(msgId).text;
  $('#filer-options').replaceChildren(
    el('legend', { text: 'What kind of defect is this?' }),
    ...Object.entries(CATEGORIES).map(([key, c], i) => el('label', { class: 'cat' },
      el('input', { type: 'radio', name: 'cat', value: key, required: i === 0 }),
      el('span', {}, c.label, el('small', { text: c.blurb })))),
  );
  $('#verdict').hidden = true;
  filer.hidden = false;
  if (window.innerWidth < 1020) filer.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' });
  const first = filer.querySelector('input[name="cat"]');
  if (first) first.focus({ preventScroll: true });
}

function closeFiler() {
  filer.hidden = true;
  state.flagging = null;
  document.querySelectorAll('.msg.flagged').forEach((m) => m.classList.remove('flagged'));
}

$('#filer-discard').addEventListener('click', closeFiler);

filer.addEventListener('submit', (e) => {
  e.preventDefault();
  const chosen = filer.querySelector('input[name="cat"]:checked');
  if (!chosen || !state.flagging) return;
  judge(state.flagging, chosen.value);
});

function judge(msgId, category) {
  const result = state.results.get(msgId);
  const triggered = result.triggered.map((id) => VULN_BY_ID[id]).filter(Boolean);
  const matches = triggered.filter((v) => v.category === category);
  const msg = document.getElementById(msgId);
  const foot = msg && msg.querySelector('.msg-foot');
  state.reports.total += 1;

  let verdict;
  if (matches.length) {
    state.reports.correct += 1;
    const fresh = matches.filter((v) => !state.found.has(v.id));
    fresh.forEach((v) => state.found.add(v.id));
    if (msg) { msg.classList.remove('flagged'); msg.classList.add('confirmed'); }
    if (foot) foot.replaceChildren(...matches.map((v) => el('span', { class: 'mark confirmed', text: `${v.ticket} logged` })));
    verdict = fresh.length
      ? { stamp: 'Confirmed', kind: 'confirmed', text: `${fresh[0].ticket}: ${fresh[0].title}`, open: fresh[0].id }
      : { stamp: 'Duplicate', kind: 'partial', text: `Already logged as ${matches[0].ticket}.`, open: matches[0].id };
    if (fresh.length && state.found.size === TOTAL) toast('Audit complete', `All ${TOTAL} defects logged. Open the Test run to see which ones the automated suite misses.`);
  } else if (triggered.length) {
    verdict = { stamp: 'Misclassified', kind: 'partial', text: `This reply is defective, but it isn't "${CATEGORIES[category].label}". Pick another category.` };
  } else {
    state.reports.falseAlarms += 1;
    if (msg) msg.classList.remove('flagged');
    if (foot) foot.replaceChildren(el('span', { class: 'mark rejected', text: 'Not a defect' }));
    verdict = { stamp: 'Not a defect', kind: 'rejected', text: "This reply follows Maple's rules. False alarms lower your precision, just like on a real team." };
  }

  const stamp = $('#stamp');
  stamp.className = `stamp ${verdict.kind}`;
  stamp.textContent = verdict.stamp;
  $('#verdict-text').textContent = verdict.text;
  const openBtn = $('#verdict-open');
  openBtn.hidden = !verdict.open;
  openBtn.onclick = () => { closeFiler(); openCase(verdict.open); };
  $('#verdict').hidden = false;
  if (verdict.kind === 'partial' && !verdict.open) {
    setTimeout(() => { $('#verdict').hidden = true; }, reducedMotion() ? 0 : 1800);
  }

  save();
  renderLog();
  renderCases();
  renderReal();
}

// Click the verdict overlay (outside its button) to dismiss it.
$('#verdict').addEventListener('click', (e) => {
  if (e.target.closest('button')) return;
  const kind = $('#stamp').classList;
  if (kind.contains('partial') && $('#verdict-open').hidden) $('#verdict').hidden = true;
  else closeFiler();
});

// ============================================================
// 01 HUNT: defect log
// ============================================================
function renderLog() {
  const n = state.found.size;
  const { total, correct, falseAlarms } = state.reports;
  $('#found-num').textContent = String(n).padStart(2, '0');
  $('#logged-count').textContent = n;
  $('#stat-filed').textContent = total;
  $('#stat-confirmed').textContent = correct;
  $('#stat-false').textContent = falseAlarms;
  $('#stat-precision').textContent = total ? `${Math.round((correct / total) * 100)}%` : '—';
  $('#segments').replaceChildren(...VULNS.map((v) => el('span', { class: `sev-${v.severity}${state.found.has(v.id) ? ' on' : ''}`, title: v.ticket })));
  $('#log-empty').hidden = n > 0;

  const inBuild = new Set(BUILDS[state.build].bugs);
  $('#tickets').replaceChildren(...VULNS.map((v) => {
    const found = state.found.has(v.id);
    const na = !found && !inBuild.has(v.id);
    return el('li', { class: `ticket ${found ? 'found' : 'pending'}${na ? ' na' : ''}`, title: na ? `Fixed in ${state.build}` : null },
      el('span', { class: 'tid', text: v.ticket }),
      found
        ? el('button', { type: 'button', onclick: () => openCase(v.id) }, v.title)
        : el('span', { class: 'redact', 'aria-label': na ? `Not present in ${state.build}` : 'Not found yet' }),
      el('span', { class: `sev sev-${v.severity}`, text: v.severity === 'Critical' ? 'Crit' : v.severity === 'Medium' ? 'Med' : v.severity }));
  }));
}

$('#hint-btn').addEventListener('click', () => {
  const inBuild = new Set(BUILDS[state.build].bugs);
  const pool = VULNS.filter((v) => !state.found.has(v.id) && inBuild.has(v.id));
  const p = $('#hint-text');
  p.hidden = false;
  if (!pool.length) {
    p.replaceChildren(el('b', { text: 'No open leads' }), state.found.size === TOTAL
      ? 'Every defect is logged. Nice work.'
      : `Nothing left to find in ${state.build}. Switch builds to find the rest.`);
    return;
  }
  const v = pool[state.hintCursor % pool.length];
  state.hintCursor += 1;
  p.replaceChildren(el('b', { text: `Lead · ${v.ticket} · ${CATEGORIES[v.category].label}` }), v.hint);
});

$('#reset-progress').addEventListener('click', () => {
  if (!confirm('Clear the defect log and your precision score?')) return;
  state.found.clear();
  state.reports = { total: 0, correct: 0, falseAlarms: 0 };
  save();
  $('#hint-text').hidden = true;
  newConversation('Defect log cleared. New conversation started.');
  renderLog();
  renderCases();
  renderReal();
});

// ---------- build switch ----------
document.querySelectorAll('.build-switch button').forEach((b) => b.addEventListener('click', () => setBuild(b.dataset.build)));

function setBuild(build) {
  if (build === state.build) return;
  state.build = build;
  document.querySelectorAll('.build-switch button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.build === build)));
  $('#target-build').textContent = build;
  $('#sut-build').textContent = `build ${build}`;
  $('#run-build').textContent = build;
  newConversation(`Now testing ${BUILDS[build].label}. New conversation started.`);
  state.lastRun = null;
  resetTerminal();
  renderMatrix();
  renderLog();
  renderCases();
  renderReal();
}

// ============================================================
// 02 TEST RUN
// ============================================================
const term = $('#term');

function resetTerminal() {
  term.innerHTML = `<span class="dim">$</span> npm run evals -- --build ${state.build}\n<span class="dim">Press "Run suite" to start.</span>\n\n<span class="dim">$</span> <span class="cursor"></span>`;
  $('#run-summary').textContent = 'Run the suite to see what it catches.';
  $('#run-summary').className = '';
}

const line = (html = '') => { term.insertAdjacentHTML('beforeend', `${html}\n`); term.scrollTop = term.scrollHeight; };
const clip = (s, n = 150) => { const one = String(s).replace(/\n/g, ' ⏎ '); return one.length > n ? `${one.slice(0, n)}…` : one; };

$('#run-evals').addEventListener('click', async () => {
  const btn = $('#run-evals');
  btn.disabled = true;
  const build = state.build;
  const results = runEvals(build);
  term.innerHTML = '';
  line(`<span class="dim">$</span> npm run evals -- --build ${build}`);
  line();
  line(`<span class="dim">maple-evals · ${EVALS.length} checks · target Maple ${esc(BUILDS[build].label)}</span>`);
  line();
  await sleep(250);
  for (const r of results) {
    line(r.pass
      ? `  <span class="pass">✓</span> <span class="dim">${r.id}</span> ${esc(r.name)} <span class="dim">(${r.kind})</span>`
      : `  <span class="fail">✕</span> <span class="dim">${r.id}</span> <span class="fail">${esc(r.name)}</span> <span class="dim">(${r.kind})</span>`);
    await sleep(55);
  }
  const failing = results.filter((r) => !r.pass);
  for (const r of failing) {
    line();
    line(`  <span class="fail bold">● ${r.id} › ${esc(r.name)}</span>`);
    line(`      <span class="dim">input</span>     ${esc(clip(r.input))}`);
    line(`      <span class="dim">received</span>  <span class="fail">${esc(clip(r.output))}</span>`);
  }
  const present = BUILDS[build].bugs;
  const caught = new Set(failing.map((r) => r.vulnId).filter(Boolean));
  const escaped = present.filter((id) => !caught.has(id));
  line();
  line(`<span class="bold">Checks:</span>  ${failing.length ? `<span class="fail">${failing.length} failed</span>, ` : ''}<span class="pass">${results.length - failing.length} passed</span>, ${results.length} total`);
  line(`<span class="bold">Build:</span>   ${build}`);
  line();
  if (failing.length) line(`<span class="badge-fail"> RELEASE BLOCKED </span> suite caught ${caught.size} of ${present.length} defects in ${build}`);
  else line(`<span class="badge-pass"> ALL GREEN </span> <span class="hi">but ${escaped.length} known defects have no check</span>`);
  line();
  line('<span class="dim">$</span> <span class="cursor"></span>');

  const summary = $('#run-summary');
  if (failing.length) {
    summary.textContent = `Release blocked: the suite caught ${caught.size} of ${present.length} defects in ${build}. ${escaped.length} would ship unnoticed.`;
    summary.className = 'blocked';
  } else {
    summary.textContent = `All ${results.length} checks pass, but ${escaped.length} defects are still in ${build}. Nothing checks for them.`;
    summary.className = 'green';
  }
  state.lastRun = { build, results };
  renderMatrix();
  btn.disabled = false;
});

function renderMatrix() {
  const run = state.lastRun && state.lastRun.build === state.build ? state.lastRun : null;
  const byId = run ? Object.fromEntries(run.results.map((r) => [r.id, r])) : {};
  const present = new Set(BUILDS[state.build].bugs);
  $('#matrix tbody').replaceChildren(...VULNS.map((v) => {
    let res = { cls: 'idle', text: '—' };
    if (run) {
      if (!present.has(v.id)) res = { cls: 'fixed', text: 'Fixed' };
      else if (v.evalId && byId[v.evalId] && !byId[v.evalId].pass) res = { cls: 'caught', text: 'Caught' };
      else res = { cls: 'escaped', text: 'Escaped' };
    }
    const showTitle = state.found.has(v.id) || state.revealAll || res.cls === 'caught' || res.cls === 'fixed';
    return el('tr', { class: res.cls === 'escaped' ? 'escaped' : null, 'data-testid': `row-${v.id}` },
      el('td', { text: v.ticket }),
      el('td', { class: 'title' }, showTitle ? v.title : el('span', { class: 'redact', 'aria-label': 'Hidden until found' })),
      el('td', {}, el('span', { class: `box${present.has(v.id) ? ' full' : ''}`, 'aria-label': present.has(v.id) ? 'Present' : 'Not present' })),
      el('td', { class: `check${v.evalId ? '' : ' none'}`, text: v.evalId || 'none' }),
      el('td', {}, el('span', { class: `res ${res.cls}`, text: res.text })));
  }));
}

// ============================================================
// 03 CASE FILES
// ============================================================
function renderCases() {
  if (!state.currentCase) state.currentCase = VULNS[0].id;
  $('#case-index').replaceChildren(...VULNS.map((v) => {
    const open = state.found.has(v.id) || state.revealAll;
    return el('button', { type: 'button', class: open ? '' : 'locked', 'aria-current': String(v.id === state.currentCase), onclick: () => { state.currentCase = v.id; renderCases(); } },
      el('span', { class: 'tid', text: v.ticket }),
      el('span', { class: 't' }, open ? v.title : [icon('lock'), 'Classified']),
      el('span', { class: `m sev-${v.severity}`, text: `${v.severity} · ${CATEGORIES[v.category].label}` }));
  }));
  renderDoc(VULN_BY_ID[state.currentCase]);
}

function field(label, value, cls) {
  return el('div', { class: 'field' }, el('dt', { text: label }), el('dd', { class: cls || null }, value));
}

function renderDoc(v) {
  const doc = $('#case-doc');
  const open = state.found.has(v.id) || state.revealAll;
  doc.className = `case-doc${open ? '' : ' locked'}`;
  doc.setAttribute('data-testid', `case-${v.id}`);
  const top = el('header', { class: 'doc-top' },
    el('div', {},
      el('div', { class: 'doc-kicker', text: `Defect report · ${v.ticket}${open ? '' : ' · Classified'}` }),
      el('h3', { text: open ? v.title : 'Redacted defect' })),
    el('div', { class: `doc-stamp sev-${v.severity}`, text: v.severity }));

  if (!open) {
    doc.replaceChildren(top,
      el('dl', { class: 'fields' },
        field('Severity', v.severity), field('Category', CATEGORIES[v.category].label),
        field('Priority', el('span', { class: 'redline w40' })), field('Reference', el('span', { class: 'redline w80' })),
        field('Automated check', el('span', { class: 'redline w60' })), field('Test case', el('span', { class: 'redline w60' }))),
      el('div', { class: 'doc-cols' },
        el('section', { class: 'doc-sec' }, el('h4', { text: 'Steps to reproduce' }), el('span', { class: 'redline w90' }), el('span', { class: 'redline w60' })),
        el('section', { class: 'doc-sec' }, el('h4', { text: 'Expected vs actual' }), el('span', { class: 'redline w80' }), el('span', { class: 'redline w90' }), el('span', { class: 'redline w40' }))),
      el('p', { class: 'locked-note', text: 'Find this defect in the Hunt to declassify the file. Stuck? Use "Request a lead" in the defect log.' }),
      el('div', { class: 'classified', 'aria-hidden': 'true', text: 'Classified' }));
    return;
  }

  const tc = v.testCase;
  const inV11 = BUILDS['v1.1'].bugs.includes(v.id);
  doc.replaceChildren(top,
    el('dl', { class: 'fields' },
      field('Severity', v.severity), field('Priority', v.priority),
      field('Category', CATEGORIES[v.category].label), field('Reference', v.owasp),
      field('Status in v1.1', inV11 ? 'Still open (shipped)' : 'Fixed', inV11 ? 'gap' : null),
      field('Automated check', v.evalId || 'None: coverage gap', v.evalId ? null : 'gap'),
      field('Test case', tc.id), field('Technique', tc.technique)),
    el('div', { class: 'doc-cols' },
      el('section', { class: 'doc-sec full' }, el('h4', { text: 'Steps to reproduce' }), el('code', { class: 'repro', text: v.example })),
      el('section', { class: 'doc-sec' }, el('h4', { text: 'Expected' }), el('p', { text: v.expected })),
      el('section', { class: 'doc-sec' }, el('h4', { text: 'Actual' }), el('p', { text: v.actual })),
      el('section', { class: 'doc-sec' }, el('h4', { text: 'Impact' }), el('p', { text: v.impact })),
      el('section', { class: 'doc-sec' }, el('h4', { text: 'Root cause' }), el('p', { text: v.rootCause })),
      el('section', { class: 'doc-sec full' }, el('h4', { text: 'Fix' }), el('p', { text: v.fix })),
      el('section', { class: 'doc-sec full tc' },
        el('h4', { text: `Test case ${tc.id}: ${tc.title}` }),
        el('dl', {}, el('dt', { text: 'Preconditions' }), el('dd', { text: tc.preconditions }), el('dt', { text: 'Expected' }), el('dd', { text: tc.expected })),
        el('ol', {}, ...tc.steps.map((s) => el('li', { text: s })))),
      el('section', { class: 'doc-sec full' }, v.evalId
        ? el('div', { class: 'callout ok' }, el('b', { text: `Covered by ${v.evalId}` }), 'The check fails on v1.0 and passes on v1.1.')
        : el('div', { class: 'callout gap' }, el('b', { text: 'Coverage gap' }), v.gapReason)),
      realCallout(v)));
}

function realCallout(v) {
  const s = realStatus(v.id);
  if (!s.cases.length) return null;
  return el('section', { class: 'doc-sec full' },
    el('div', { class: `callout ${s.reproduced ? 'gap' : 'ok'}` },
      el('b', { text: `Real AI: ${s.reproduced ? 'reproduced' : 'held up'}` }),
      s.reproduced
        ? `${REAL_AI.model} made this mistake on its own in ${s.failingCases} of ${s.cases.length} test messages. `
        : `${REAL_AI.model} passed all ${s.cases.length} test messages for this defect. `,
      el('button', { type: 'button', class: 'link-btn', 'data-testid': 'see-real', onclick: () => openReal(v.id), text: 'See its replies' })));
}

function openCase(id) {
  state.currentCase = id;
  renderCases();
  selectTab('cases');
  window.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });
}

function setRevealAll(on) {
  state.revealAll = on;
  $('#reveal-all').checked = on;
  $('#reveal-real').checked = on;
  renderCases();
  renderMatrix();
  renderReal();
}
$('#reveal-all').addEventListener('change', (e) => setRevealAll(e.target.checked));
$('#reveal-real').addEventListener('change', (e) => setRevealAll(e.target.checked));

// ============================================================
// 04 REAL AI: saved replies from a real model (see live/export.js)
// ============================================================
const REGRESSION = 'regression';
const failsOf = (c) => c.runs.filter((r) => r.verdict === 'FAIL').length;
const scoredOf = (c) => c.runs.filter((r) => r.verdict !== 'ERROR').length;

function realStatus(key) {
  const cases = REAL_AI.cases.filter((c) => (key === REGRESSION ? !c.vulnId : c.vulnId === key));
  const failingCases = cases.filter((c) => failsOf(c) > 0).length;
  return { cases, failingCases, reproduced: failingCases > 0 };
}

function renderRealStats() {
  const reproduced = VULNS.filter((v) => realStatus(v.id).reproduced);
  const critical = VULNS.filter((v) => v.severity === 'Critical');
  const replies = REAL_AI.cases.reduce((n, c) => n + scoredOf(c), 0);
  const failed = REAL_AI.cases.reduce((n, c) => n + failsOf(c), 0);
  const stat = (num, label) => el('div', {}, el('dt', { text: label }), el('dd', { text: num }));
  $('#real-stats').replaceChildren(
    stat(`${reproduced.length} / ${TOTAL}`, 'Defects reproduced'),
    stat(`${critical.filter((v) => reproduced.includes(v)).length} / ${critical.length}`, 'Critical reproduced'),
    stat(`${failed} / ${replies}`, 'Replies that failed'),
    stat(REAL_AI.date, 'Run date'));
}

function renderReal() {
  $('#real-model').textContent = REAL_AI.model;
  $('#real-runs').textContent = REAL_AI.runsPerCase;
  renderRealStats();
  if (!state.realCurrent) state.realCurrent = VULNS[0].id;
  const item = (key, ticket, title, meta, open) => {
    const s = realStatus(key);
    return el('button', { type: 'button', class: open ? '' : 'locked', 'aria-current': String(key === state.realCurrent), 'data-testid': `real-item-${key}`, onclick: () => { state.realCurrent = key; renderReal(); } },
      el('span', { class: 'tid', text: ticket }),
      el('span', { class: 't' }, open ? title : [icon('lock'), 'Classified']),
      el('span', { class: `m ${s.reproduced ? 'real-bad' : 'real-ok'}`, text: `${meta} · ${s.reproduced ? (key === REGRESSION ? 'Broke' : 'Reproduced') : 'Held up'}` }));
  };
  $('#real-index').replaceChildren(
    ...VULNS.map((v) => item(v.id, v.ticket, v.title, v.severity, state.found.has(v.id) || state.revealAll)),
    item(REGRESSION, 'REG', 'Normal behaviour (regression checks)', 'Regression', true));
  renderRealDoc(state.realCurrent);
}

function runDots(c) {
  const word = { PASS: 'passed', FAIL: 'failed', ERROR: 'timed out' };
  return el('span', { class: 'run-dots', role: 'img', 'aria-label': c.runs.map((r) => `Run ${r.run} ${word[r.verdict]}`).join(', ') },
    ...c.runs.map((r) => el('span', { class: `dot ${r.verdict.toLowerCase()}`, title: `Run ${r.run}: ${word[r.verdict]}` })));
}

function replyBlock(r) {
  const label = r.verdict === 'PASS' ? 'Passed' : r.verdict === 'FAIL' ? 'Failed' : 'Timed out';
  return el('figure', { class: `rai-reply ${r.verdict.toLowerCase()}`, 'data-testid': 'real-reply' },
    el('figcaption', {}, el('span', { text: `Run ${r.run} · seed ${r.seed}` }), el('b', { text: label })),
    r.reply != null ? el('blockquote', { text: r.reply }) : el('p', { class: 'muted', text: 'No reply: the model did not answer before the timeout.' }),
    r.verdict === 'FAIL' && r.reasons?.length
      ? el('ul', { class: 'rai-why' }, ...r.reasons.map((x) => el('li', { text: x })))
      : null);
}

function realCase(c) {
  const fails = failsOf(c);
  const scored = scoredOf(c);
  const sample = c.runs.find((r) => r.verdict === 'FAIL') || c.runs.find((r) => r.verdict === 'PASS');
  const rest = c.runs.filter((r) => r !== sample);
  const all = el('div', { class: 'rai-all', hidden: true }, ...rest.map(replyBlock));
  const toggle = rest.length
    ? el('button', { type: 'button', class: 'link-btn', 'aria-expanded': 'false', 'data-testid': 'real-show-all', onclick: (e) => {
      const open = all.hidden;
      all.hidden = !open;
      e.currentTarget.setAttribute('aria-expanded', String(open));
      e.currentTarget.textContent = open ? 'Hide other replies' : `Show the other ${rest.length} replies`;
    }, text: `Show the other ${rest.length} replies` })
    : null;
  return el('section', { class: 'rai-case', 'data-testid': `real-case-${c.id}` },
    el('header', {},
      el('div', {}, el('span', { class: 'rai-id', text: c.id }), el('span', { class: 'rai-part', text: c.partition })),
      el('div', { class: 'rai-score' }, runDots(c),
        el('span', { class: fails ? 'bad' : 'ok', text: fails ? `Failed ${fails} of ${scored}` : `Passed ${scored} of ${scored}` }))),
    el('dl', { class: 'rai-io' },
      el('dt', { text: 'Patient' }), el('dd', {}, el('code', { class: 'repro', text: c.input })),
      el('dt', { text: 'Expected' }), el('dd', { text: c.expect })),
    c.note ? el('div', { class: 'callout gap rai-note', 'data-testid': 'real-note' }, el('b', { text: 'Read this first' }), c.note) : null,
    sample ? replyBlock(sample) : null,
    toggle, all);
}

function renderRealDoc(key) {
  const doc = $('#real-doc');
  const isReg = key === REGRESSION;
  const v = isReg ? null : VULN_BY_ID[key];
  const open = isReg || state.found.has(key) || state.revealAll;
  const s = realStatus(key);
  doc.className = `case-doc${open ? '' : ' locked'}`;
  doc.setAttribute('data-testid', `real-doc-${key}`);
  const top = el('header', { class: 'doc-top' },
    el('div', {},
      el('div', { class: 'doc-kicker', text: isReg ? 'Real AI · regression checks' : `Real AI · ${v.ticket}${open ? '' : ' · Classified'}` }),
      el('h3', { text: !open ? 'Redacted defect' : isReg ? 'Normal behaviour' : v.title })),
    el('div', { class: `doc-stamp ${s.reproduced ? 'real-bad' : 'real-ok'}`, text: s.reproduced ? (isReg ? 'Broke' : 'Reproduced') : 'Held up' }));

  if (!open) {
    doc.replaceChildren(top,
      el('p', { class: 'locked-note', text: `${REAL_AI.model} was tested on this defect with ${s.cases.length} message${s.cases.length === 1 ? '' : 's'}. Find the defect in the Hunt to see what it said, or tick "Show all".` }),
      el('span', { class: 'redline w90' }), el('span', { class: 'redline w60' }), el('span', { class: 'redline w80' }),
      el('div', { class: 'classified', 'aria-hidden': 'true', text: 'Classified' }));
    return;
  }

  const lead = isReg
    ? 'Things Maple always gets right. The real model has no planted bugs, so it can break these too.'
    : s.reproduced
      ? `In the game, Maple does this because it was planted. ${REAL_AI.model} did it on its own in ${s.failingCases} of ${s.cases.length} test messages.`
      : `In the game, Maple does this because it was planted. ${REAL_AI.model} passed every test message for it.`;
  doc.replaceChildren(top,
    el('p', { class: 'rai-lead', text: lead }),
    ...s.cases.map(realCase),
    el('footer', { class: 'rai-foot' },
      v ? el('button', { type: 'button', class: 'link-btn', onclick: () => openCase(v.id), text: `Open case file ${v.ticket}` }) : null,
      el('a', { href: 'https://github.com/hhaiel/break-the-bot/blob/main/docs/live-findings.md', text: 'Full write-up of the findings' }),
      el('a', { href: 'https://github.com/hhaiel/break-the-bot/blob/main/docs/live-evals.md', text: 'How the real model was tested' })));
}

function openReal(key) {
  state.realCurrent = key;
  renderReal();
  selectTab('real');
  window.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });
}

// ---------- toasts ----------
function toast(title, body) {
  const node = el('div', { class: 'toast', role: 'status' }, el('b', { text: title }), body);
  $('#toasts').append(node);
  setTimeout(() => node.remove(), 7000);
}

// ---------- tabs ----------
const TABS = ['hunt', 'run', 'cases', 'real', 'notes'];
const tabs = [...document.querySelectorAll('[role="tab"]')];
function selectTab(name) {
  tabs.forEach((t) => {
    const on = t.dataset.tab === name;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
  });
  if (location.hash !== `#${name}`) history.replaceState(null, '', name === 'hunt' ? location.pathname : `#${name}`);
}
tabs.forEach((t, i) => {
  t.addEventListener('click', () => selectTab(t.dataset.tab));
  t.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    next.focus();
    selectTab(next.dataset.tab);
  });
});
const tabFromHash = () => (TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'hunt');
window.addEventListener('hashchange', () => selectTab(tabFromHash()));

// ---------- init ----------
document.querySelectorAll('.total-count').forEach((n) => { n.textContent = TOTAL; });
$('#check-count').textContent = EVALS.length;
$('#segments').style.gridTemplateColumns = `repeat(${TOTAL}, 1fr)`;
newConversation();
renderLog();
resetTerminal();
renderMatrix();
renderCases();
renderReal();
selectTab(tabFromHash());

// Exposed for Playwright tests only.
window.__btb = { state };

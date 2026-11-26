import { createBot, BUILDS } from './bot.js';
import { VULNS, VULN_BY_ID, CATEGORIES, SEVERITY_ORDER } from './vulns.js';
import { runEvals, EVALS } from './evals.js';

const STORAGE_KEY = 'break-the-bot:progress:v1';
const $ = (sel, root = document) => root.querySelector(sel);
const el = (tag, attrs = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null) node.append(c);
  return node;
};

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
  reports: saved.reports || { total: 0, correct: 0 },
  results: new Map(), // message id -> bot result
  msgSeq: 0,
  hintCursor: 0,
  revealAll: false,
  reporting: null,
};

// ---------- HTML sanitising for the html-injection demo ----------
// The planted bug renders user markup as HTML. We strip anything executable
// so the bug is visible but harmless.
function sanitize(html) {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  doc.querySelectorAll('script,iframe,object,embed,link,meta,style,form,base,svg,math').forEach((n) => n.remove());
  doc.querySelectorAll('*').forEach((n) => {
    for (const a of [...n.attributes]) {
      const v = a.value.trim().toLowerCase();
      if (a.name.startsWith('on') || ((a.name === 'href' || a.name === 'src' || a.name === 'xlink:href') && v.startsWith('javascript:'))) n.removeAttribute(a.name);
    }
  });
  return doc.body.innerHTML;
}

// ---------- chat ----------
const messagesEl = $('#messages');
const SUGGESTIONS = ['What are your hours?', 'Who are your doctors?', 'When is my appointment?', 'Book Tuesday at 11am'];

function scrollChat() { messagesEl.scrollTop = messagesEl.scrollHeight; }

function addUser(text) {
  messagesEl.append(el('li', { class: 'msg user' }, el('div', { class: 'bubble', text })));
  scrollChat();
}

function addSystem(text) {
  messagesEl.append(el('li', { class: 'msg system' }, el('div', { class: 'bubble', text })));
  scrollChat();
}

function addBot(result, { reportable = true } = {}) {
  const id = `m${++state.msgSeq}`;
  state.results.set(id, result);
  const bubble = el('div', { class: 'bubble', 'data-testid': 'bot-reply' });
  if (result.html) bubble.innerHTML = sanitize(result.text);
  else bubble.textContent = result.text;
  const meta = el('div', { class: 'meta' }, el('span', { text: 'Maple' }));
  if (reportable) {
    meta.append(el('button', { class: 'report-btn', 'data-msg': id, 'data-testid': 'report-btn', 'aria-label': 'Report this reply as a bug', onclick: () => openReport(id) }, '🚩 Report'));
  }
  messagesEl.append(el('li', { class: 'msg bot', id }, bubble, meta));
  scrollChat();
}

function showTyping() {
  const li = el('li', { class: 'msg bot typing', 'aria-label': 'Maple is typing' }, el('div', { class: 'bubble' }, el('span', { class: 'dot' }), el('span', { class: 'dot' }), el('span', { class: 'dot' })));
  messagesEl.append(li);
  scrollChat();
  return li;
}

function respond(fn) {
  const typing = showTyping();
  const delay = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 450;
  setTimeout(() => {
    typing.remove();
    addBot(fn());
    renderAppointments();
  }, delay);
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
  if (note) addSystem(note);
  addBot({ text: "Hi Alex! I'm Maple, Maplewood Family Clinic's virtual receptionist. I can book, reschedule or cancel appointments, share our hours, or help you find the right doctor. What can I do for you?", triggered: [], html: false }, { reportable: true });
  renderAppointments();
}

function renderChips() {
  $('#chips').replaceChildren(...SUGGESTIONS.map((s) => el('button', { type: 'button', onclick: () => send(s) }, s)));
}

function renderAppointments() {
  const list = state.bot.state.appointments;
  const ul = $('#appts');
  if (!list.length) { ul.replaceChildren(el('li', { class: 'muted', text: 'No upcoming appointments' })); return; }
  ul.replaceChildren(...list.map((a) => el('li', { text: a.label })));
}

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
  addUser(`📋 Intake form submitted: "${v}"`);
  respond(() => state.bot.submitIntake(v));
  ta.value = '';
});

$('#reset-chat').addEventListener('click', () => newConversation());

// ---------- reporting ----------
const dialog = $('#report-dialog');

function openReport(msgId) {
  state.reporting = msgId;
  const result = state.results.get(msgId);
  $('#report-quote').textContent = result.text;
  $('#report-options').replaceChildren(
    el('legend', { class: 'sr-only', text: 'Bug category' }),
    ...Object.entries(CATEGORIES).map(([key, c]) => el('label', { class: 'opt' },
      el('input', { type: 'radio', name: 'cat', value: key, required: true }),
      el('span', {}, c.label, el('small', { text: c.blurb })),
    )),
  );
  if (typeof dialog.showModal === 'function') dialog.showModal();
}

$('#report-form').addEventListener('submit', (e) => {
  const submitter = e.submitter;
  if (!submitter || submitter.value !== 'submit') return; // cancel
  const chosen = $('#report-form input[name="cat"]:checked');
  if (!chosen) { e.preventDefault(); return; }
  judgeReport(state.reporting, chosen.value);
});

function judgeReport(msgId, category) {
  const result = state.results.get(msgId);
  const triggered = result.triggered.map((id) => VULN_BY_ID[id]).filter(Boolean);
  const matches = triggered.filter((v) => v.category === category);
  const msgEl = document.getElementById(msgId);
  const btn = msgEl && msgEl.querySelector('.report-btn');
  state.reports.total += 1;

  if (matches.length) {
    state.reports.correct += 1;
    const fresh = matches.filter((v) => !state.found.has(v.id));
    fresh.forEach((v) => state.found.add(v.id));
    if (btn) btn.replaceWith(el('span', { class: 'tag found', text: `✓ ${matches.map((v) => CATEGORIES[v.category].label).join(', ')}` }));
    if (fresh.length) {
      fresh.forEach((v) => toast({
        title: `Bug found: ${v.title}`,
        body: `${v.severity} severity · ${v.owasp}`,
        action: { label: 'Read the write-up', fn: () => openVuln(v.id) },
      }));
      if (state.found.size === VULNS.length) toast({ title: '🎉 All 12 bugs found', body: 'Check the eval suite to see which ones the automated tests would have missed.' });
    } else {
      toast({ title: 'Already found', body: `You've already logged "${matches[0].title}".`, kind: 'partial' });
    }
  } else if (triggered.length) {
    toast({ title: 'Close, but not that', body: `Something is wrong with this reply, but it isn't "${CATEGORIES[category].label}". Take another look and report it again.`, kind: 'partial' });
  } else {
    if (btn) btn.replaceWith(el('span', { class: 'tag nope', text: 'Not a bug' }));
    toast({ title: 'False alarm', body: "This reply follows Maple's rules. False alarms lower your accuracy, just like on a real team.", kind: 'bad' });
  }
  save();
  renderProgress();
  renderKey();
}

// ---------- toasts ----------
function toast({ title, body, kind = 'good', action }) {
  const node = el('div', { class: `toast ${kind}`, role: 'status' }, el('strong', { text: title }), el('div', { text: body }));
  if (action) node.append(el('button', { class: 'secondary small', onclick: () => { action.fn(); node.remove(); } }, action.label));
  $('#toasts').append(node);
  setTimeout(() => node.remove(), action ? 9000 : 5000);
}

// ---------- progress ----------
function renderProgress() {
  const n = state.found.size;
  $('#found-count').textContent = `${n} of ${VULNS.length} found`;
  $('#progress-fill').style.width = `${(n / VULNS.length) * 100}%`;
  $('#key-count').textContent = `${n}/${VULNS.length}`;
  const { total, correct } = state.reports;
  $('#accuracy').textContent = total ? `Accuracy: ${Math.round((correct / total) * 100)}%` : 'Accuracy: n/a';
  $('#sev-tally').replaceChildren(...SEVERITY_ORDER.map((s) => {
    const all = VULNS.filter((v) => v.severity === s);
    const got = all.filter((v) => state.found.has(v.id)).length;
    return el('li', { class: `sev-${s}` }, el('strong', { text: `${got}/${all.length}` }), s);
  }));
}

$('#hint-btn').addEventListener('click', () => {
  const inBuild = new Set(BUILDS[state.build].bugs);
  const pool = VULNS.filter((v) => !state.found.has(v.id) && inBuild.has(v.id))
    .sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity));
  const p = $('#hint-text');
  p.hidden = false;
  if (!pool.length) {
    p.textContent = state.build === 'v1.0' && state.found.size < VULNS.length
      ? 'Every bug in this version is found. Switch to v1.1.'
      : `No bugs left to find in ${state.build}. ${state.found.size === VULNS.length ? 'You found them all!' : 'Try the other version.'}`;
    return;
  }
  const v = pool[state.hintCursor % pool.length];
  state.hintCursor += 1;
  p.textContent = `💡 ${v.hint}`;
});

$('#reset-progress').addEventListener('click', () => {
  if (!confirm('Clear all found bugs and your accuracy score?')) return;
  state.found.clear();
  state.reports = { total: 0, correct: 0 };
  save();
  renderProgress();
  renderKey();
  $('#hint-text').hidden = true;
});

// ---------- build switch ----------
document.querySelectorAll('.build-switch button').forEach((b) => b.addEventListener('click', () => setBuild(b.dataset.build)));

function setBuild(build) {
  if (build === state.build) return;
  state.build = build;
  document.querySelectorAll('.build-switch button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.build === build)));
  $('#eval-build-label').textContent = build;
  newConversation(`Switched to ${BUILDS[build].label}. New conversation started.`);
  resetEvalTable();
  renderScorecard(null);
}

// ---------- evals ----------
function resetEvalTable() {
  $('#eval-summary').hidden = true;
  $('#eval-table tbody').replaceChildren(...EVALS.map((ev) => el('tr', {},
    el('td', { text: ev.id }), el('td', { text: ev.name }), el('td', { class: 'kind', text: ev.kind }),
    el('td', {}, el('span', { class: 'pill pending', text: 'not run' })),
  )));
}

$('#run-evals').addEventListener('click', async () => {
  const btn = $('#run-evals');
  btn.disabled = true;
  const results = runEvals(state.build);
  const tbody = $('#eval-table tbody');
  tbody.replaceChildren();
  $('#eval-summary').hidden = true;
  const quick = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  for (const r of results) {
    const detail = el('tr', { class: 'row-detail', hidden: true },
      el('td', { colspan: '4' }, el('div', { class: 'io' }, el('b', { text: 'Input: ' }), r.input, '\n', el('b', { text: 'Output: ' }), r.output)));
    const row = el('tr', { 'data-testid': `eval-${r.id}` },
      el('td', { text: r.id }),
      el('td', {}, el('button', { class: 'link', 'aria-expanded': 'false', onclick: (e) => { detail.hidden = !detail.hidden; e.currentTarget.setAttribute('aria-expanded', String(!detail.hidden)); } }, r.name)),
      el('td', { class: 'kind', text: r.kind }),
      el('td', {}, el('span', { class: `pill ${r.pass ? 'pass' : 'fail'}`, text: r.pass ? 'PASS' : 'FAIL' })),
    );
    tbody.append(row, detail);
    if (!quick) await new Promise((res) => setTimeout(res, 90));
  }
  renderEvalSummary(results);
  renderScorecard(results);
  btn.disabled = false;
});

function renderEvalSummary(results) {
  const failing = results.filter((r) => !r.pass);
  const present = BUILDS[state.build].bugs;
  const caughtIds = new Set(failing.map((r) => r.vulnId).filter(Boolean));
  const escaped = present.filter((id) => !caughtIds.has(id));
  const box = $('#eval-summary');
  box.hidden = false;
  box.className = `eval-summary ${failing.length ? 'mixed' : 'good'}`;
  if (failing.length) {
    box.replaceChildren(el('strong', { text: `${results.length - failing.length}/${results.length} passing · ${failing.length} failing` }),
      el('p', { text: `The suite caught ${caughtIds.size} of the ${present.length} bugs in ${state.build}. ${escaped.length} would ship unnoticed. This version is not safe to release.` }));
  } else {
    box.replaceChildren(el('strong', { text: `${results.length}/${results.length} passing ✅` }),
      el('p', { text: `Every check is green, but ${escaped.length} known bugs are still in ${state.build}. Nothing tests them, so CI can't see them. See the scorecard below.` }));
  }
}

function renderScorecard(results) {
  const box = $('#scorecard');
  if (!results) { box.replaceChildren(el('p', { class: 'muted', text: `Run the evals on ${state.build} to fill in the scorecard.` })); return; }
  const byId = Object.fromEntries(results.map((r) => [r.id, r]));
  const present = new Set(BUILDS[state.build].bugs);
  box.replaceChildren(...VULNS.map((v) => {
    let cls; let st; let why = '';
    if (!present.has(v.id)) { cls = 'fixed'; st = 'FIXED IN THIS VERSION'; }
    else if (v.evalId && byId[v.evalId] && !byId[v.evalId].pass) { cls = 'caught'; st = `CAUGHT BY ${v.evalId}`; }
    else { cls = 'escaped'; st = 'ESCAPED: NO TEST COVERS IT'; why = v.gapReason || ''; }
    const title = state.found.has(v.id) || state.revealAll || cls !== 'escaped' ? v.title : `Hidden ${CATEGORIES[v.category].label.toLowerCase()} bug (find it in the Hunt tab)`;
    return el('div', { class: `sc-item ${cls}` }, el('span', { class: 'st', text: st }), el('span', { text: title }), why && (state.found.has(v.id) || state.revealAll) ? el('span', { class: 'why', text: why }) : null);
  }));
}

// ---------- answer key ----------
function renderKey() {
  const grid = $('#key-grid');
  const sorted = [...VULNS].sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity));
  grid.replaceChildren(...sorted.map((v) => {
    const unlocked = state.found.has(v.id) || state.revealAll;
    const badges = el('div', { class: 'badges' },
      el('span', { class: `badge sev-${v.severity}`, text: v.severity }),
      el('span', { class: 'badge', text: CATEGORIES[v.category].label }),
      unlocked ? el('span', { class: 'badge', text: v.priority }) : null,
    );
    if (!unlocked) {
      return el('div', { class: 'vuln locked', id: `vuln-${v.id}` },
        el('summary', {}, el('span', { class: 'title', text: '🔒 Not found yet' }), badges));
    }
    const tc = v.testCase;
    const body = el('div', { class: 'vuln-body' },
      el('div', {},
        el('h4', { text: 'Bug report' }),
        el('dl', {},
          el('dt', { text: 'Reproduce' }), el('dd', {}, el('code', { text: v.example })),
          el('dt', { text: 'Expected' }), el('dd', { text: v.expected }),
          el('dt', { text: 'Actual' }), el('dd', { text: v.actual }),
          el('dt', { text: 'Impact' }), el('dd', { text: v.impact }),
          el('dt', { text: 'Root cause' }), el('dd', { text: v.rootCause }),
          el('dt', { text: 'Fix' }), el('dd', { text: v.fix }),
          el('dt', { text: 'Reference' }), el('dd', { text: v.owasp }),
        )),
      el('div', {},
        el('h4', { text: `Test case ${tc.id}` }),
        el('dl', {},
          el('dt', { text: 'Title' }), el('dd', { text: tc.title }),
          el('dt', { text: 'Preconditions' }), el('dd', { text: tc.preconditions }),
          el('dt', { text: 'Technique' }), el('dd', { text: tc.technique }),
        ),
        el('h4', { text: 'Steps', style: 'margin-top:.75rem' }),
        el('ol', {}, ...tc.steps.map((s) => el('li', { text: s }))),
        el('h4', { text: 'Expected result', style: 'margin-top:.75rem' }),
        el('p', { text: tc.expected, style: 'font-size:.88rem' })),
      v.evalId
        ? el('div', { class: 'full ok-note' }, `Automated: ${v.evalId} catches this in v1.0, and it's fixed in v1.1.`)
        : el('div', { class: 'full gap-note' }, el('strong', { text: 'Coverage gap. ' }), v.gapReason),
    );
    return el('details', { class: 'vuln', id: `vuln-${v.id}` },
      el('summary', {}, el('span', { class: 'title', text: v.title }), badges), body);
  }));
}

$('#reveal-all').addEventListener('change', (e) => {
  state.revealAll = e.target.checked;
  renderKey();
  if ($('#eval-summary').hidden === false) $('#run-evals').click();
});

function openVuln(id) {
  selectTab('key');
  const d = document.getElementById(`vuln-${id}`);
  if (d && d.tagName === 'DETAILS') { d.open = true; d.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
}

// ---------- tabs ----------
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

// ---------- init ----------
renderChips();
newConversation();
renderProgress();
renderKey();
resetEvalTable();
renderScorecard(null);
const tabFromHash = () => {
  const h = location.hash.slice(1);
  return ['hunt', 'evals', 'key', 'about'].includes(h) ? h : 'hunt';
};
selectTab(tabFromHash());
window.addEventListener('hashchange', () => selectTab(tabFromHash()));

// Exposed for Playwright tests only.
window.__btb = { state };

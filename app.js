/* 영민이의 한국어 — 단어 학습 · 테스트 · 복습 (브라우저 localStorage 저장) */
const KEY = 'yeongmin-korean-v1';
const INTERVALS = [1, 3, 7, 14, 30];   // 복습 간격(일): 맞힐 때마다 한 단계씩 늘어남
const TEST_TYPES = ['meaning', 'word', 'dictation'];

let WORDS = [];          // 전체 어휘 (data/words.json)
let BY_LEVEL = {};       // 등급별 인덱스
let ORDER = [];          // 설정된 등급만 포함한 학습 순서
let S;                   // 저장 상태
let EX = {};             // 예문: "단어|품사" -> {s: 문장, t: 빈칸 형태}
let EXLIST = [];         // 예문 목록(오답 보기용)
let T = null;            // 테스트 세션
let currentTab = 'home';

const $ = (s) => document.querySelector(s);
const view = () => document.getElementById('view');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = (s) => String(s).replace(/\s+/g, '').normalize('NFC').toLowerCase();

function todayStr(d = new Date()) {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}
function addDays(str, n) {
  const [y, m, d] = str.split('-').map(Number);
  return todayStr(new Date(y, m - 1, d + n));
}
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function speak(text) {
  if (!('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'ko-KR';
  u.rate = 0.9;
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
}

/* 단어 데이터: 압축본(.gz)을 우선 쓰고, 지원되지 않으면 원본 JSON을 씁니다 (첫 로딩 용량을 약 1/5로 줄임) */
async function loadWords() {
  if (typeof DecompressionStream === 'function') {
    try {
      // 압축본을 base64 텍스트로 저장해 두었음 (게시 도구가 .gz 파일을 허용하지 않아서)
      const b64 = (await (await fetch('data/words.gz.txt')).text()).trim();
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const text = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
      return JSON.parse(text);
    } catch { /* 아래 원본으로 대체 */ }
  }
  return await (await fetch('data/words.json')).json();
}

/* ---------- 상태 ---------- */
function defaultState() {
  return { startDate: todayStr(), perDay: 20, levels: [1, 2, 3, 4, 5], progress: {}, history: {}, today: null };
}
function load() {
  try { return { ...defaultState(), ...JSON.parse(localStorage.getItem(KEY) || '{}') }; }
  catch { return defaultState(); }
}
/* 저장: 이 기기(localStorage) + 계정 저장소(db). 계정 저장소가 있으면 재접속해도 기록이 남습니다. */
let CLOUD = null;        // {db, path} — 계정 저장소를 쓸 수 있을 때만 설정
let saveTimer = null;
function save() {
  S.savedAt = Date.now();
  try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { /* 저장 공간 오류는 무시 */ }
  if (CLOUD) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(pushCloud, 600);
  }
}
// 저장소 응답 형식이 함수형이든 속성형이든 모두 처리
function unwrapSnap(snap) {
  if (!snap) return null;
  const exists = typeof snap.exists === 'function' ? snap.exists() : snap.exists;
  if (!exists) return null;
  const data = typeof snap.data === 'function' ? snap.data() : snap.data;
  return data || null;
}
// 저장 상태: 'local'(계정 저장 없음) | 'pending' | 'ok' | 'error'
let SYNC = { state: 'local', at: null };
function setSync(state) {
  SYNC = { state, at: Date.now() };
  renderSyncBadge();
}
function renderSyncBadge() {
  const el = document.getElementById('sync');
  if (!el) return;
  const map = {
    local: ['이 기기에만 저장', 'muted'],
    pending: ['저장 중…', 'muted'],
    ok: ['● 계정 저장됨', 'ok'],
    error: ['● 계정 저장 실패', 'bad'],
  };
  const [text, cls] = map[SYNC.state] || map.local;
  el.textContent = text;
  el.style.color = cls === 'ok' ? 'var(--ok)' : cls === 'bad' ? 'var(--bad)' : 'var(--sub)';
}
async function pushCloud() {
  if (!CLOUD) return;
  const payload = JSON.parse(JSON.stringify(S));
  setSync('pending');
  try {
    const ref = CLOUD.db.doc(CLOUD.path);
    await ref.set(payload);
    const back = unwrapSnap(await ref.get());          // 저장 후 다시 읽어서 확인
    setSync(back && back.savedAt === payload.savedAt ? 'ok' : 'error');
  } catch {
    setSync('error');
  }
}
async function initCloud() {
  const claude = window.claude;
  if (!claude || typeof claude.use !== 'function') return;
  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), 4000));
  const ready = (async () => {
    const db = await claude.use('db');
    const user = await claude.use('user');
    if (!db || !user) return null;
    const id = await user.id();
    return { db, path: `data/users/${id}/state` };
  })().catch(() => null);
  CLOUD = (await Promise.race([ready, timeout])) || null;
}
// 반환: {ok: 읽기 성공 여부, data: 저장된 기록 또는 null}
async function pullCloud() {
  if (!CLOUD) return { ok: false, data: null };
  try {
    const snap = await CLOUD.db.doc(CLOUD.path).get();
    return { ok: true, data: unwrapSnap(snap) };
  } catch {
    return { ok: false, data: null };
  }
}
window.addEventListener('pagehide', () => {
  if (CLOUD && saveTimer) { clearTimeout(saveTimer); pushCloud(); }
});

function buildOrder() {
  ORDER = [];
  for (let lv = 1; lv <= 5; lv++) if (S.levels.includes(lv)) ORDER.push(...(BY_LEVEL[lv] || []));
}

/* 오늘의 계획: 복습 대상 + 새 단어 (하루에 한 번 만들고 저장) */
function ensurePlan() {
  const t = todayStr();
  if (S.today && S.today.date === t) return S.today;
  const reviews = Object.keys(S.progress).map(Number)
    .filter((i) => S.progress[i].due <= t)
    .sort((a, b) => S.progress[a].due.localeCompare(S.progress[b].due))
    .slice(0, 60);
  const news = [];
  for (const i of ORDER) {
    if (news.length >= S.perDay) break;
    if (!S.progress[i]) news.push(i);
  }
  S.today = { date: t, reviews, news };
  save();
  return S.today;
}

function exOf(i) {
  const x = WORDS[i];
  return EX[x.w + '|' + x.h + '|' + x.p] || null;   // 동음이의어 번호까지 맞아야 예문 표시
}
function highlight(sentence, target) {
  return esc(sentence).replace(esc(target), `<mark style="background:#fff1a8;border-radius:4px;padding:0 2px">${esc(target)}</mark>`);
}

function introduce(i, known) {
  const t = todayStr();
  S.progress[i] = known
    ? { step: INTERVALS.length - 1, ok: 0, ng: 0, wrong: false, due: addDays(t, 30), status: 'known' }
    : { step: 0, ok: 0, ng: 0, wrong: false, due: addDays(t, 1), status: 'learning' };
  bumpDay('studied');
  save();
}

// 하루 활동 기록: 새 단어 학습(studied)과 테스트 답(answer)을 모두 학습일로 셉니다
function bumpDay(kind, correct) {
  const t = todayStr();
  const h = S.history[t] || { total: 0, correct: 0, studied: 0 };
  if (kind === 'studied') h.studied = (h.studied || 0) + 1;
  if (kind === 'answer') { h.total = (h.total || 0) + 1; if (correct) h.correct = (h.correct || 0) + 1; }
  S.history[t] = h;
}
function dayCount(d) {
  const h = S.history[d];
  return h ? (h.total || 0) + (h.studied || 0) : 0;
}

function recordAnswer(i, correct) {
  const t = todayStr();
  const p = S.progress[i] || { step: 0, ok: 0, ng: 0, wrong: false, status: 'learning' };
  if (correct) {
    p.ok++;
    p.wrong = false;
    p.step = Math.min(p.step + 1, INTERVALS.length - 1);
  } else {
    p.ng++;
    p.wrong = true;
    p.step = 0;
  }
  p.due = addDays(t, INTERVALS[p.step]);
  S.progress[i] = p;
  bumpDay('answer', correct);
  save();
}

function streak() {
  let n = 0;
  let d = todayStr();
  if (!dayCount(d)) d = addDays(d, -1);
  while (dayCount(d)) { n++; d = addDays(d, -1); }
  return n;
}

/* ---------- 화면: 홈 ---------- */
function renderHome() {
  const plan = ensurePlan();
  const learned = Object.keys(S.progress).length;
  const introducedToday = plan.news.filter((i) => S.progress[i]).length;
  const pct = plan.news.length ? Math.round((introducedToday / plan.news.length) * 100) : 100;
  view().innerHTML = `
    <div class="card">
      <div class="muted">${esc(plan.date)} 오늘의 학습</div>
      <div class="big">새 단어 ${plan.news.length}개</div>
      <div class="muted">복습 ${plan.reviews.length}개 대기 중</div>
      <div class="bar"><i style="width:${pct}%"></i></div>
      <p class="hint">새 단어 진행 ${introducedToday} / ${plan.news.length}</p>
    </div>
    <div class="card row">
      <div class="stat"><b>${streak()}</b><span>연속 학습(일)</span></div>
      <div class="stat"><b>${learned}</b><span>학습한 단어</span></div>
    </div>
    <div class="btn-row">
      <button data-go="study">학습 시작</button>
      <button class="ghost" data-go="test">테스트</button>
    </div>`;
}

/* ---------- 화면: 학습 카드 ---------- */
function renderStudy() {
  const plan = ensurePlan();
  const pending = plan.news.filter((i) => !S.progress[i]);
  if (!pending.length) {
    view().innerHTML = `
      <div class="card">
        <div class="big">오늘 새 단어 완료 🎉</div>
        <p class="muted">${plan.news.length}개를 모두 익혔어요. 테스트로 확인해 볼까요?</p>
        <button data-go="test">테스트 하러 가기</button>
      </div>`;
    return;
  }
  const i = pending[0];
  const w = WORDS[i];
  view().innerHTML = `
    <div class="card">
      <div class="row muted"><span>새 단어 ${plan.news.length - pending.length + 1} / ${plan.news.length}</span><span class="grow"></span><span class="tag">${w.lv}등급</span></div>
      <div class="big">${esc(w.w)}</div>
      <div class="row"><span class="tag">${esc(w.p)}</span><span class="tag">${esc(w.o)}</span>${w.f ? `<span class="tag">${esc(w.f)}</span>` : ''}</div>
      <div id="gloss" class="mid" style="display:none;margin-top:14px">${esc(w.g)}</div>
      <div id="exBox" class="mid" style="display:none;margin-top:14px;padding:12px;border-radius:12px;background:#f5f7fb">${exOf(i) ? highlight(exOf(i).s, exOf(i).t) : '<span class="muted">예문 준비 중</span>'}</div>
      <div class="btn-row" style="margin-top:16px">
        <button class="ghost" id="speakBtn">🔊 듣기</button>
        <button class="ghost" id="revealBtn">뜻 보기</button>
      </div>
    </div>
    <div class="btn-row">
      <button class="ghost" id="knownBtn">이미 알아요</button>
      <button id="learnBtn">알겠어요 ✔</button>
    </div>
    <p class="hint">'이미 알아요'를 누르면 30일 뒤에 한 번 확인합니다.</p>`;
  $('#speakBtn').onclick = () => speak(w.w);
  $('#revealBtn').onclick = () => {
    const show = $('#gloss').style.display === 'none';
    $('#gloss').style.display = show ? 'block' : 'none';
    $('#exBox').style.display = show ? 'block' : 'none';
  };
  $('#learnBtn').onclick = () => { introduce(i, false); renderStudy(); };
  $('#knownBtn').onclick = () => { introduce(i, true); renderStudy(); };
}

/* ---------- 테스트 ---------- */
function distractors(i, n = 3) {
  const pool = ORDER.length ? ORDER : WORDS.map((_, k) => k);
  const target = WORDS[i];
  const out = new Set();
  let guard = 0;
  while (out.size < n && guard++ < 2000) {
    const j = pool[Math.floor(Math.random() * pool.length)];
    const c = WORDS[j];
    if (j === i || c.w === target.w || c.g === target.g || out.has(j)) continue;
    if (c.p !== target.p && Math.random() < 0.7) continue;   // 같은 품사 위주로 보기 구성
    out.add(j);
  }
  return [...out];
}

function clozeDistractors(correct, n = 3) {
  const out = new Set();
  let guard = 0;
  while (out.size < n && guard++ < 2000 && EXLIST.length > 1) {
    const t = EXLIST[Math.floor(Math.random() * EXLIST.length)].t;
    if (t !== correct) out.add(t);
  }
  return [...out];
}

function startTest(mode) {
  const plan = ensurePlan();
  let pool;
  if (mode === 'today') {
    pool = [...plan.news.filter((i) => S.progress[i]), ...plan.reviews];
    pool = [...new Set(pool)].slice(0, 25);
  } else {
    pool = Object.keys(S.progress).map(Number).slice(-400);
    pool = shuffle(pool).slice(0, 10);
  }
  if (!pool.length) {
    view().innerHTML = `<div class="card"><div class="big">테스트할 단어가 없어요</div><p class="muted">먼저 학습 탭에서 새 단어를 익혀 주세요.</p><button data-go="study">학습 하러 가기</button></div>`;
    return;
  }
  T = {
    mode,
    items: shuffle(pool).map((i) => {
      const types = exOf(i) ? [...TEST_TYPES, 'cloze'] : TEST_TYPES;
      return { i, type: types[Math.floor(Math.random() * types.length)] };
    }),
    idx: 0, score: 0, miss: [], answered: false,
  };
  renderTestQ();
}

function renderTestMenu() {
  view().innerHTML = `
    <div class="card">
      <div class="big">테스트</div>
      <p class="muted">뜻 고르기, 단어 고르기, 받아쓰기로 확인합니다. 틀린 단어는 내일 다시 나와요.</p>
    </div>
    <div class="btn-row">
      <button id="tToday">오늘 단어 테스트</button>
      <button class="ghost" id="tRandom">랜덤 복습 10문제</button>
    </div>`;
  $('#tToday').onclick = () => startTest('today');
  $('#tRandom').onclick = () => startTest('random');
}

function renderTestQ() {
  if (T.idx >= T.items.length) return renderTestDone();
  const item = T.items[T.idx];
  const w = WORDS[item.i];
  T.answered = false;
  const head = `<div class="row muted"><span>${T.idx + 1} / ${T.items.length}</span><span class="grow"></span><span>맞힌 수 ${T.score}</span></div>
    <div class="bar"><i style="width:${(T.idx / T.items.length) * 100}%"></i></div>`;

  if (item.type === 'cloze') {
    const ex = exOf(item.i);
    const blank = esc(ex.s).replace(esc(ex.t), '<b style="letter-spacing:2px">＿＿＿</b>');
    const opts = shuffle([ex.t, ...clozeDistractors(ex.t)]);
    view().innerHTML = `
      <div class="card">${head}
        <p class="muted" style="margin-top:14px">빈칸에 알맞은 말을 고르세요</p>
        <div class="mid" style="margin-top:10px">${blank}</div>
        <div class="btn-row" style="margin-top:10px"><button class="ghost" id="replay">🔊 문장 듣기</button></div>
        <div class="choices">${opts.map((o) => `<button data-s="${esc(o)}">${esc(o)}</button>`).join('')}</div>
        <div id="fb"></div>
      </div>`;
    $('#replay').onclick = () => speak(ex.s);
    view().querySelectorAll('[data-s]').forEach((b) => {
      b.onclick = () => {
        if (T.answered) return;
        T.answered = true;
        const ok = b.dataset.s === ex.t;
        view().querySelectorAll('[data-s]').forEach((x) => {
          if (x.dataset.s === ex.t) x.classList.add('right');
        });
        if (!ok) b.classList.add('wrong');
        finishAnswer(ok, w);
      };
    });
    return;
  }

  if (item.type === 'dictation') {
    view().innerHTML = `
      <div class="card">${head}
        <p class="muted" style="margin-top:14px">듣고 단어를 적어 주세요</p>
        <div class="btn-row"><button class="ghost" id="replay">🔊 다시 듣기</button></div>
        <p class="hint">뜻: ${esc(w.g)}</p>
        <input type="text" id="ans" placeholder="한글로 입력" autocomplete="off" style="margin-top:10px" />
        <div class="btn-row" style="margin-top:12px"><button id="check">확인</button></div>
        <div id="fb"></div>
      </div>`;
    speak(w.w);
    $('#replay').onclick = () => speak(w.w);
    const input = $('#ans');
    input.focus();
    const submit = () => {
      if (T.answered || !input.value.trim()) return;
      const ok = norm(input.value) === norm(w.w);
      T.answered = true;
      finishAnswer(ok, w);
    };
    $('#check').onclick = submit;
    input.onkeydown = (e) => { if (e.key === 'Enter') submit(); };
    return;
  }

  const askMeaning = item.type === 'meaning';
  const choices = shuffle([item.i, ...distractors(item.i)]);
  const prompt = askMeaning
    ? `<div class="big">${esc(w.w)}</div><p class="muted">${esc(w.p)}</p>`
    : `<div class="mid" style="margin-top:12px">${esc(w.g)}</div>`;
  view().innerHTML = `
    <div class="card">${head}
      <p class="muted" style="margin-top:14px">${askMeaning ? '뜻으로 맞는 것을 고르세요' : '이 뜻에 맞는 단어를 고르세요'}</p>
      ${prompt}
      <div class="choices">${choices.map((j) => `<button data-j="${j}">${esc(askMeaning ? WORDS[j].g : WORDS[j].w)}</button>`).join('')}</div>
      <div id="fb"></div>
    </div>`;
  view().querySelectorAll('[data-j]').forEach((b) => {
    b.onclick = () => {
      if (T.answered) return;
      T.answered = true;
      const j = Number(b.dataset.j);
      const ok = j === item.i;
      view().querySelectorAll('[data-j]').forEach((x) => {
        if (Number(x.dataset.j) === item.i) x.classList.add('right');
      });
      if (!ok) b.classList.add('wrong');
      finishAnswer(ok, w);
    };
  });
}

function finishAnswer(ok, w) {
  const item = T.items[T.idx];
  recordAnswer(item.i, ok);
  if (ok) T.score++; else T.miss.push(item.i);
  $('#fb').innerHTML = `
    <div class="feedback ${ok ? 'ok' : 'bad'}">
      ${ok ? '정답이에요! 👏' : `아쉬워요. 정답은 <b>${esc(w.w)}</b> 입니다.`}
      <div style="color:var(--ink);margin-top:6px">${esc(w.w)} · ${esc(w.g)}</div>
    </div>
    <div class="btn-row" style="margin-top:12px"><button id="nextQ">다음 ›</button></div>`;
  $('#nextQ').onclick = () => { T.idx++; renderTestQ(); };
  const next = $('#nextQ');
  next.focus();
}

function renderTestDone() {
  const total = T.items.length;
  const pct = Math.round((T.score / total) * 100);
  const missHtml = T.miss.length
    ? T.miss.map((i) => `<div class="wrong-item"><div><b>${esc(WORDS[i].w)}</b><div class="muted">${esc(WORDS[i].g)}</div></div><button class="ghost" style="width:auto" data-speak="${esc(WORDS[i].w)}">🔊</button></div>`).join('')
    : '<p class="muted">틀린 단어가 없어요. 잘했어요!</p>';
  view().innerHTML = `
    <div class="card">
      <div class="big">${T.score} / ${total}</div>
      <div class="bar"><i style="width:${pct}%"></i></div>
      <p class="muted">정답률 ${pct}%</p>
    </div>
    <div class="card"><b>틀린 단어</b><div style="margin-top:8px">${missHtml}</div></div>
    <div class="btn-row"><button class="ghost" data-go="test">다시 테스트</button><button data-go="home">홈으로</button></div>`;
  view().querySelectorAll('[data-speak]').forEach((b) => { b.onclick = () => speak(b.dataset.speak); });
  T = null;
}

/* ---------- 오답 노트 ---------- */
function renderWrong() {
  const list = Object.keys(S.progress).map(Number)
    .filter((i) => S.progress[i].wrong)
    .sort((a, b) => S.progress[b].ng - S.progress[a].ng);
  const rows = list.slice(0, 200).map((i) => `
    <div class="wrong-item">
      <div><b>${esc(WORDS[i].w)}</b> <span class="muted">${esc(WORDS[i].p)}</span><div class="muted">${esc(WORDS[i].g)}</div></div>
      <div class="row" style="gap:6px;flex-wrap:nowrap">
        <button class="ghost" style="width:auto" data-speak="${esc(WORDS[i].w)}">🔊</button>
        <button class="ghost" style="width:auto" data-clear="${i}">외웠어요</button>
      </div>
    </div>`).join('');
  view().innerHTML = `
    <div class="card">
      <div class="row"><b>오답 노트</b><span class="grow"></span><span class="muted">${list.length}개</span></div>
      ${list.length ? `<div style="margin-top:8px">${rows}</div>` : '<p class="muted">아직 틀린 단어가 없어요.</p>'}
      ${list.length > 200 ? '<p class="hint">상위 200개만 표시합니다.</p>' : ''}
    </div>
    ${list.length ? '<button class="ghost" data-go="test">틀린 단어 다시 테스트</button>' : ''}`;
  view().querySelectorAll('[data-speak]').forEach((b) => { b.onclick = () => speak(b.dataset.speak); });
  view().querySelectorAll('[data-clear]').forEach((b) => {
    b.onclick = () => { S.progress[b.dataset.clear].wrong = false; save(); renderWrong(); };
  });
}

/* ---------- 기록 ---------- */
function renderStats() {
  let ok = 0, ng = 0;
  for (const k of Object.keys(S.progress)) { ok += S.progress[k].ok; ng += S.progress[k].ng; }
  const acc = ok + ng ? Math.round((ok / (ok + ng)) * 100) : 0;
  const days = [];
  for (let k = 6; k >= 0; k--) {
    const d = addDays(todayStr(), -k);
    days.push({ d, n: dayCount(d) });
  }
  const max = Math.max(1, ...days.map((x) => x.n));
  const bars = days.map((x) => `<div style="height:${Math.round((x.n / max) * 100)}%"><span>${x.d.slice(5)}</span></div>`).join('');
  view().innerHTML = `
    <div class="card row">
      <div class="stat"><b>${streak()}</b><span>연속 학습(일)</span></div>
      <div class="stat"><b>${Object.keys(S.progress).length}</b><span>학습한 단어</span></div>
      <div class="stat"><b>${acc}%</b><span>정답률</span></div>
    </div>
    <div class="card"><b>최근 7일 문제 수</b><div class="week" style="margin-bottom:24px">${bars}</div></div>`;
}

/* ---------- 설정 ---------- */
function renderSettings() {
  view().innerHTML = `
    <div class="card">
      <b>저장 방식</b>
      <p class="hint">${({
        ok: '진도는 계정에 저장되어 있고, 저장 후 다시 읽어 확인했습니다. 다시 접속해도 유지됩니다.',
        error: '계정 저장에 실패했습니다. 지금 기록은 이 브라우저에만 있으니 "내보내기"로 백업해 주세요.',
        pending: '저장 중입니다.',
        local: '이 브라우저에만 저장됩니다. 기기나 브라우저를 바꾸면 기록이 보이지 않을 수 있어요.',
      })[SYNC.state] || ''}</p>
    </div>
    <div class="card">
      <b>하루 새 단어 수</b>
      <input type="number" id="perDay" min="5" max="60" value="${S.perDay}" style="margin-top:8px" />
      <p class="hint">변경 후 오늘 계획이 다시 만들어집니다.</p>
    </div>
    <div class="card">
      <b>학습할 등급</b>
      ${[1, 2, 3, 4, 5].map((lv) => `<label class="check"><input type="checkbox" data-lv="${lv}" ${S.levels.includes(lv) ? 'checked' : ''}/> ${lv}등급 (${(BY_LEVEL[lv] || []).length}개)</label>`).join('')}
      <p class="hint">1등급이 가장 기초, 5등급이 가장 어려운 어휘입니다.</p>
    </div>
    <div class="card">
      <b>백업</b>
      <p class="hint">브라우저 데이터가 지워지면 진도도 사라지므로 가끔 내려받아 두세요.</p>
      <div class="btn-row" style="margin-top:8px"><button class="ghost" id="exp">내보내기</button><button class="ghost" id="imp">가져오기</button></div>
      <textarea id="expBox" readonly style="display:none;width:100%;height:120px;margin-top:10px;font-size:12px;border-radius:12px;padding:10px;border:1px solid var(--line)"></textarea>
      <button class="ghost" id="copy" style="display:none;margin-top:8px">복사하기</button>
      <input type="file" id="impFile" accept="application/json" style="display:none" />
      <p class="hint" id="msg"></p>
    </div>
    <div class="card">
      <button class="danger" id="reset">학습 기록 전부 지우기</button>
    </div>`;
  $('#perDay').onchange = (e) => {
    S.perDay = Math.min(60, Math.max(5, Number(e.target.value) || 20));
    S.today = null; save(); renderSettings();
  };
  view().querySelectorAll('[data-lv]').forEach((c) => {
    c.onchange = () => {
      const lv = Number(c.dataset.lv);
      S.levels = c.checked ? [...new Set([...S.levels, lv])] : S.levels.filter((x) => x !== lv);
      if (!S.levels.length) { S.levels = [lv]; c.checked = true; }
      buildOrder(); S.today = null; save(); renderSettings();
    };
  });
  const msg = (t) => { const m = $('#msg'); if (m) m.textContent = t; };
  // 내보내기: 파일 다운로드 대신 텍스트 상자에 보여 주고 복사 버튼 제공
  $('#exp').onclick = () => {
    const box = $('#expBox');
    box.style.display = 'block';
    $('#copy').style.display = 'block';
    box.value = JSON.stringify(S);
    box.select();
    msg('아래 내용을 복사해서 메모장 등에 보관하세요.');
  };
  $('#copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText($('#expBox').value);
      msg('복사했어요.');
    } catch { $('#expBox').select(); msg('직접 선택해서 복사해 주세요.'); }
  };
  $('#imp').onclick = () => $('#impFile').click();
  $('#impFile').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      S = { ...defaultState(), ...JSON.parse(await f.text()) };
      buildOrder(); save(); renderSettings(); msg('가져왔어요.');
    } catch { msg('올바른 백업 파일이 아니에요.'); }
  };
  // 초기화: 두 번 눌러야 실행
  let armed = false;
  $('#reset').onclick = () => {
    if (!armed) {
      armed = true;
      $('#reset').textContent = '한 번 더 누르면 모두 지워져요';
      return;
    }
    S = defaultState(); buildOrder(); save(); renderSettings();
  };
}

/* ---------- 라우팅 ---------- */
const SCREENS = {
  home: renderHome,
  study: renderStudy,
  test: renderTestMenu,
  wrong: renderWrong,
  stats: renderStats,
  settings: renderSettings,
};
function show(tab) {
  if (T && tab !== 'test') T = null;   // 진행 중 테스트에서 나가면 세션 종료
  currentTab = tab;
  document.querySelectorAll('.tabbar button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  SCREENS[tab]();
  window.scrollTo(0, 0);
}

document.addEventListener('click', (e) => {
  const go = e.target.closest('[data-go]');
  if (go) show(go.dataset.go);
  const tab = e.target.closest('.tabbar [data-tab]');
  if (tab) show(tab.dataset.tab);
});

(async function main() {
  view().innerHTML = '<div class="card muted">단어 데이터를 불러오는 중…</div>';
  try {
    WORDS = await loadWords();
  } catch (err) {
    view().innerHTML = '<div class="card">데이터를 불러오지 못했어요. 인터넷 연결을 확인해 주세요.</div>';
    return;
  }
  WORDS.forEach((w, i) => { (BY_LEVEL[w.lv] = BY_LEVEL[w.lv] || []).push(i); });
  try {
    EXLIST = await (await fetch('data/examples.json')).json();
    EXLIST.forEach((e) => { EX[e.k] = { s: e.s, t: e.t }; });
  } catch { /* 예문 파일이 없어도 단어 학습은 그대로 동작 */ }
  await initCloud();
  S = load();
  if (CLOUD) {
    const r = await pullCloud();
    if (!r.ok) {
      setSync('error');                           // 읽기 실패: 기록을 덮어쓰지 않고 이 기기 기록으로 계속
    } else if (r.data && (r.data.savedAt || 0) >= (S.savedAt || 0)) {
      S = { ...defaultState(), ...r.data };       // 계정 기록이 더 최신이면 그것을 사용
      setSync('ok');
    } else {
      pushCloud();                                // 이 기기 기록이 더 최신이면 계정으로 올림
    }
  }
  if (!S.startDate) S.startDate = todayStr();
  buildOrder();
  save();
  show('home');
})();

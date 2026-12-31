// 사이트 본체: 상태 보관(브라우저 저장), 코어 설정, 젬 편집, 계산 실행, 결과 표시
import { evaluateInBrowser, prewarmPolicies } from '../../engine/browser/run.js';
import {
  GEM_TYPES, CHAOS_CORES, CORE_GRADES, defaultCores, defaultWeapon, blankGem, fromEngineGem,
  validateGem, toEngineInput, CALC_VERSION, coresFromApi, gemsFromApi, mergeCharacter, reuseIds, gemKey,
} from './model.js';
import { createEditor } from './editor.js';
import { createResults } from './results.js';
import { createCapture } from './capture.js';

const $ = (id) => document.getElementById(id);
const KEY = 'arkgrid-helper-v1';
const store = {
  load() { try { return JSON.parse(localStorage.getItem(KEY)); } catch (e) { return null; } },
  save(v) { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch (e) { /* 저장 불가(사생활 보호 모드 등): 무시 */ } },
};

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const CHAR_VERSION = 1, CHAR_MAX = 10; // 저장한 캐릭터의 형식 버전(바뀌면 옛것은 버림), 최대 개수

const saved = store.load();
// 전투력 계산식이 바뀌면 옛 계산 결과와 옛 기준의 캐릭터 값은 버림 (젬·코어 설정은 유지)
if (saved && saved.calc !== CALC_VERSION) { saved.last = null; saved.prev = null; saved.weapon = null; }
const state = {
  cores: saved?.cores ?? defaultCores(),
  weapon: saved?.weapon ?? defaultWeapon(),
  gems: saved?.gems ?? [],
  // 기본값: 당장 깎을 젬 5개, 비울 칸 5개. 예전 기본값(30/10)으로 저장된 설정은 한 번 새 기본값으로 바꿈(v:2)
  settings: { iterations: 200, seed: 12345, role: '딜러', ...(saved?.settings ?? {}), ...(saved?.settings?.v === 2 ? {} : { N: 5, k: 5 }), v: 2 },
  grade: saved?.grade ?? '영웅',
  famFilter: 'all',
  last: saved?.last ?? null,   // { result, meta, sig:[[id,서명]...], key }
  prev: saved?.prev ?? null,
  example: saved?.example ?? false,
  // 불러온 캐릭터(최근 것부터): { id, name, server, className, itemLevel, role, at(불러온 시각), cores, weapon, api(장착 젬 원본), gems(보유 젬), unlocked(잠금을 푼 젬) }
  chars: saved?.charV === CHAR_VERSION ? saved.chars ?? [] : [],
  charId: saved?.charV === CHAR_VERSION ? saved.charId ?? null : null,
};
const curChar = () => state.chars.find((c) => c.id === state.charId) ?? null;
/** 지금 화면의 내용을 불러온 캐릭터 항목에 넣어 둠 (캐릭터를 바꿔도 젬 목록이 남게) */
function stash() { const c = curChar(); if (c) Object.assign(c, { cores: state.cores, weapon: state.weapon, gems: state.gems, role: state.settings.role }); }
const persist = () => { stash(); store.save({ calc: CALC_VERSION, charV: CHAR_VERSION, chars: state.chars, charId: state.charId, cores: state.cores, weapon: state.weapon, gems: state.gems, settings: state.settings, grade: state.grade, last: state.last, prev: state.prev, example: state.example }); };

let toastTimer;
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
}

// ---- 안내 접기 기억 ----
const notice = $('notice');
// ---- 테마 (자동 = 기기 설정 따름 / 밝게 / 어둡게). 색은 css의 :root 토큰과 [data-theme]으로 바뀜 ----
const THEMES = [['auto', '자동'], ['light', '밝게'], ['dark', '어둡게']];
const themeBtn = $('theme-btn');
const applyTheme = (t) => {
  if (t === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
  themeBtn.textContent = `테마: ${THEMES.find(([k]) => k === t)[1]}`;
};
let theme = 'auto';
try { const t = localStorage.getItem(KEY + '-theme'); if (t === 'light' || t === 'dark') theme = t; } catch (e) {}
applyTheme(theme);
themeBtn.addEventListener('click', () => {
  theme = THEMES[(THEMES.findIndex(([k]) => k === theme) + 1) % THEMES.length][0];
  applyTheme(theme);
  try { if (theme === 'auto') localStorage.removeItem(KEY + '-theme'); else localStorage.setItem(KEY + '-theme', theme); } catch (e) {}
});
try { if (localStorage.getItem(KEY + '-notice') === '0') notice.open = false; } catch (e) {}
notice.addEventListener('toggle', () => { try { localStorage.setItem(KEY + '-notice', notice.open ? '1' : '0'); } catch (e) {} });

// ---- 1. 캐릭터·코어 ----
function renderCores() {
  const ready = !!curChar() || state.example;
  $('cores').hidden = !ready; $('weapon').hidden = !ready;
  $('cores').innerHTML = state.cores.map((c, i) => {
    const gradeSel = `<select class="sel" data-i="${i}" data-f="grade" aria-label="${c.family} ${c.slot} 등급">${CORE_GRADES.map((g) => `<option${g === c.grade ? ' selected' : ''}>${g}</option>`).join('')}</select>`;
    let nameSel = '';
    if (c.family === '혼돈') {
      nameSel = `<select class="sel" data-i="${i}" data-f="name" aria-label="혼돈 ${c.slot} 코어 종류">${[...new Set([...CHAOS_CORES[c.slot], c.name])].map((n) => `<option${n === c.name ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>`;
    }
    const meta = c.family === '질서' ? c.name : '';
    return `<div class="card core${c.enabled ? '' : ' off'}"><div class="core-head"><b>${c.family} ${c.slot}</b>` +
      `<label class="check"><input type="checkbox" data-i="${i}" data-f="enabled"${c.enabled ? ' checked' : ''}> 장착</label></div>${nameSel}${gradeSel}${meta ? `<span class="meta">${esc(meta)}</span>` : ''}</div>`;
  }).join('');
  renderWeapon();
  const on = state.cores.filter((c) => c.enabled);
  $('cores-sum').textContent = !ready ? '' : `장착 ${on.length}개 · 질서 ${on.filter((c) => c.family === '질서').length} / 혼돈 ${on.filter((c) => c.family === '혼돈').length}`;
}
$('cores').addEventListener('change', (e) => {
  const el = e.target, i = Number(el.dataset.i), f = el.dataset.f;
  if (!f) return;
  state.cores[i][f] = f === 'enabled' ? el.checked : el.value;
  renderCores(); changed();
});
const WEAPON_FIELDS = [
  ['baseAtk', '기본 공격력 (캐릭터 정보 공격력 툴팁)', 1], ['F', "무기 공격력 고정값 합 (장비, '장비 기본 효과 %' 포함)", 1], ['pPct', '무기 공격력 % 합 (장비)', 0.01],
  ['c', '기본 공격력 고정값 합 (장비·시즌5 보주)', 1], ['basePct', '기본 공격력 % 합 (장비·보석)', 0.01], ['amp', '공격 증폭력 합 (장비 재련)', 1],
];
function renderWeapon() {
  $('weapon-grid').innerHTML = WEAPON_FIELDS.map(([k, label, step]) =>
    `<label>${label}<input class="nin" type="number" step="${step}" data-k="${k}" value="${state.weapon[k]}"></label>`).join('');
}
$('weapon-grid').addEventListener('change', (e) => {
  const k = e.target.dataset.k; if (!k) return;
  const v = Number(e.target.value);
  if (Number.isFinite(v) && v >= 0) { state.weapon[k] = v; changed(); } else e.target.value = state.weapon[k];
});

// ---- 캐릭터 불러오기 (/api/character → 공식 API 대리 호출). 저장된 캐릭터는 호출하지 않고, '다시 불러오기'를 누를 때만 새로 받음 ----
const charMsg = (text, err = false) => { $('char-msg').innerHTML = `<span${err ? ' class="err"' : ''}>${esc(text)}</span>`; };
const when = (t) => { const d = new Date(t); return `${d.getMonth() + 1}월 ${d.getDate()}일 ${d.getHours()}시 ${String(d.getMinutes()).padStart(2, '0')}분`; };
function renderChar() {
  const c = curChar();
  $('char-cur').hidden = !c;
  if (c) $('char-info').innerHTML = `<b>${esc(c.name)}</b> ${esc([c.server, c.className, c.itemLevel && `아이템 레벨 ${c.itemLevel}`].filter(Boolean).join(' · '))}<br>${when(c.at)}에 불러옴 · 장비나 젬 배치가 바뀌었으면 다시 불러오세요`;
  $('char-recent').hidden = !state.chars.length;
  $('char-recent').innerHTML = state.chars.map((x) => `<span class="char-chip"${x.id === state.charId ? ' data-on' : ''}><button type="button" data-pick="${esc(x.id)}" title="저장된 값 쓰기">${esc(x.name)}</button><button type="button" data-drop="${esc(x.id)}" aria-label="${esc(x.name)} 저장 지우기" title="저장 지우기">×</button></span>`).join('');
}
/** 캐릭터 항목을 화면에 올림. switched: 보던 캐릭터가 아니면 이전 계산 결과는 비교할 수 없어 지움 */
function useChar(c, switched) {
  const hadChar = !!curChar(); // 캐릭터를 불러오기 전에 읽어 둔 화면은 이 캐릭터 것으로 보고 남김
  if (switched) controller?.abort();
  state.charId = c.id; state.example = false;
  state.cores = c.cores; state.weapon = c.weapon; state.gems = c.gems; state.settings.role = c.role;
  if (switched) { state.last = null; state.prev = null; $('status').textContent = ''; }
  renderChar(); renderCores(); renderSettings(); editor.render(); showResults(); changed();
  capture.characterChanged(switched && hadChar);
}
function applyCharacter(data) {
  const p = data.profile, id = p.name.toLowerCase(), cur = curChar(), old = state.chars.find((x) => x.id === id);
  // 아직 불러온 캐릭터가 없을 때 이미 읽어 둔 젬(예시 제외)은 이 캐릭터의 젬으로 봄
  const held = cur?.id === id ? state.gems : old ? old.gems : !cur && !state.example ? state.gems : [];
  const switched = cur ? cur.id !== id : state.example;
  stash();
  const c = {
    id, name: p.name, server: p.server, className: p.className, itemLevel: p.itemLevel, role: data.role, at: data.fetchedAt ?? Date.now(),
    cores: coresFromApi(data.cores), weapon: data.weapon ? Object.fromEntries(WEAPON_FIELDS.map(([k]) => [k, data.weapon[k]])) : defaultWeapon(),
    api: data.gems, gems: mergeCharacter(gemsFromApi(data.gems), held), unlocked: old?.unlocked ?? [],
  };
  state.chars = [c, ...state.chars.filter((x) => x.id !== id)].slice(0, CHAR_MAX);
  useChar(c, switched);
}
function pickChar(c) {
  if (c.id === state.charId) return;
  stash();
  useChar(c, true);
  charMsg('저장된 값을 불러왔습니다.');
}
let charCooldown = 0;
async function loadCharacter(name, fresh = false) {
  if (!name) { charMsg('캐릭터 이름을 넣어 주세요.', true); return; }
  if (Date.now() < charCooldown) { charMsg('잠시 뒤에 다시 눌러 주세요.'); return; }
  charCooldown = Date.now() + 5000; // 연타 방지: 5초에 한 번
  $('char-go').disabled = $('char-reload').disabled = true;
  charMsg('불러오는 중… (서버가 잠들어 있었다면 처음 한 번은 30초쯤 걸릴 수 있습니다)');
  try {
    const res = await fetch('api/character', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, fresh }) });
    let data = null; try { data = await res.json(); } catch {}
    if (!res.ok) throw new Error(data?.error || (res.status === 404 || res.status === 405 ? '이 주소에서는 캐릭터 불러오기를 쓸 수 없습니다.' : `오류 ${res.status}`));
    applyCharacter(data);
    if (data.weapon) charMsg(`${data.role} · 코어 ${data.cores.length}개 · 장착 젬 ${data.gems.length}개를 채웠습니다.`);
    else charMsg(`캐릭터 값을 읽지 못해 기본값을 넣었습니다 (${data.weaponError || '알 수 없음'}). '계산에 쓰는 캐릭터 값'을 확인해 주세요.`, true);
    $('char-name').value = '';
    toast('캐릭터를 불러왔습니다');
  } catch (err) {
    charMsg(`불러오지 못했습니다: ${err.message}${curChar() ? ' 저장된 값으로는 계속 계산할 수 있습니다.' : ''}`, true);
  } finally {
    $('char-go').disabled = $('char-reload').disabled = false;
  }
}
$('char-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = $('char-name').value.trim(), known = state.chars.find((c) => c.id === name.toLowerCase());
  if (!known) { loadCharacter(name); return; }
  pickChar(known); $('char-name').value = '';
  charMsg('저장된 값을 불러왔습니다. 장비나 젬이 바뀌었으면 다시 불러오기를 누르세요.');
});
const reloadChar = () => { const c = curChar(); if (c) loadCharacter(c.name, true); };
$('char-reload').addEventListener('click', reloadChar);
$('char-recent').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.pick) { pickChar(state.chars.find((c) => c.id === b.dataset.pick)); return; }
  if (b.dataset.armed !== '1') { // 저장한 젬 목록도 지워지므로 두 번 눌러야 지움
    b.dataset.armed = '1'; b.textContent = '지우기';
    setTimeout(() => { if (b.isConnected) { b.dataset.armed = ''; b.textContent = '×'; } }, 3000);
    return;
  }
  const id = b.dataset.drop;
  if (id === state.charId) { controller?.abort(); state.charId = null; state.gems = []; state.last = state.prev = null; capture.characterChanged(true); }
  state.chars = state.chars.filter((c) => c.id !== id);
  renderChar(); renderCores(); editor.render(); showResults(); changed();
  charMsg('저장된 캐릭터를 지웠습니다.');
});
/** 다른 프리셋 젬(노란 투구)의 잠금을 사용자가 바꾼 것을 기억 */
function rememberLock(g) {
  const c = curChar(); if (!c) return;
  const k = gemKey(g);
  c.unlocked = c.unlocked.filter((x) => x !== k);
  if (!g.locked) c.unlocked.push(k);
  persist();
}

// ---- 2. 젬 ----
let controller = null; // 계산 중이면 AbortController
const results = createResults({
  table: $('tbl'), fchips: $('fchips'), onlyChanged: $('only-changed'), more: $('more'), diff: $('diff'),
  placement: $('placement'), sub: $('result-sub'), tip: $('tip'),
}, { onEdit: (id) => editor.focusGem(id) });

const editor = createEditor({
  table: $('editor'),
  getGems: () => state.gems,
  setGems: (g) => { state.gems = g; },
  onChange: () => changed(),
  onLock: rememberLock,
  reveal: () => { $('gem-list').open = true; },
  famFilter: () => state.famFilter,
  resetFam: () => { state.famFilter = 'all'; renderGemFam(); },
});
function renderGemFam() { document.querySelectorAll('#gem-fam button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.f === state.famFilter))); }
document.querySelectorAll('#gem-fam button').forEach((b) => b.addEventListener('click', () => { state.famFilter = b.dataset.f; renderGemFam(); editor.render(); }));

function renderGemSummary() {
  const n = state.gems.length;
  const bad = state.gems.filter((g) => validateGem(g).length).length;
  const fam = (f) => state.gems.filter((g) => GEM_TYPES[g.type]?.family === f).length;
  $('gem-count').textContent = `${n}개`;
  $('gems-sum').innerHTML = `질서 ${fam('질서')} · 혼돈 ${fam('혼돈')} · 잠금 ${state.gems.filter((g) => g.locked).length}` +
    (bad ? ` · <span class="err">입력 오류 ${bad}줄</span>` : '') + (state.example ? ' · <b>예시 데이터</b>(장착 24개는 실제, 나머지 76개는 가상)' : '') + (n > 100 ? ' · <span class="err">젬 탭 한도 100개 초과</span>' : '');
  const other = state.gems.filter((g) => g.other && g.locked).length;
  $('lock-line').hidden = !other;
  $('lock-line').innerHTML = `다른 프리셋 젬 ${other}개를 잠갔습니다 <button class="btn small" type="button">모두 풀기</button>`;
  $('gems-empty').hidden = n > 0;
  $('gem-list-sub').textContent = n ? `${n}개 · 펼쳐서 고치거나, 새로 깎은 젬을 젬 추가로 넣으세요` : '비어 있음';
}

$('lock-line').addEventListener('click', (e) => {
  if (!e.target.closest('button')) return;
  for (const g of state.gems) if (g.other && g.locked) { g.locked = false; rememberLock(g); }
  editor.render(); changed();
});
$('add-gem').addEventListener('click', () => {
  const last = state.gems[state.gems.length - 1];
  const g = blankGem(last?.type ?? '안정');
  state.gems.push(g);
  $('gem-list').open = true;
  editor.render(); changed();
  editor.focusGem(g.id);
});
$('clear-btn').addEventListener('click', () => {
  if ($('clear-btn').dataset.armed !== '1') {
    $('clear-btn').dataset.armed = '1'; $('clear-btn').textContent = '정말 모두 지우기';
    setTimeout(() => { $('clear-btn').dataset.armed = ''; $('clear-btn').textContent = '모두 지우기'; }, 3000);
    return;
  }
  state.gems = []; state.example = false; $('clear-btn').dataset.armed = ''; $('clear-btn').textContent = '모두 지우기';
  editor.render(); changed(); toast('젬 목록을 비웠습니다');
});
async function loadExample() {
  const res = await fetch('examples/demo_input.json');
  if (!res.ok) throw new Error('예시 파일을 못 읽음');
  const ex = await res.json();
  controller?.abort();
  stash(); // 보던 캐릭터는 저장 목록에 남음
  state.charId = null; state.cores = defaultCores(); state.weapon = defaultWeapon(); state.settings.role = '딜러'; state.last = state.prev = null;
  state.gems = ex.gems.map(fromEngineGem);
  state.cores = state.cores.map((c) => {
    const m = ex.cores.find((x) => x.family === c.family && x.slot === c.slot);
    return m ? { ...c, name: m.name, grade: m.grade, enabled: true } : c;
  });
  state.example = true;
}
$('example-btn').addEventListener('click', async () => {
  try {
    await loadExample();
    renderChar(); renderCores(); renderWeapon(); renderSettings(); editor.render(); showResults(); changed(); capture.characterChanged(true);
    charMsg('예시(딜러)를 보고 있습니다. 내 젬을 판정하려면 캐릭터를 불러오세요.');
    toast('예시 젬 100개를 불러왔습니다');
  }
  catch (e) { toast(`예시를 불러오지 못했습니다: ${e.message}`); }
});
// ---- 화면 인식 ----
$('rec-collapse').addEventListener('click', () => {
  const body = $('rec-body'), open = body.hidden;
  body.hidden = !open;
  $('rec-collapse').setAttribute('aria-expanded', String(open));
  $('rec-collapse').textContent = open ? '접기' : '펴기';
});
const capture = createCapture({
  start: $('rec-start'), stop: $('rec-stop'), files: $('rec-files'), status: $('rec-status'), tol: $('rec-tol'),
  viewBtn: $('rec-view-btn'), view: $('rec-view'), canvas: $('rec-canvas'), viewNote: $('rec-view-note'),
  tabs: $('rec-tabs'), cover: $('rec-cover'), table: $('rec-table'), empty: $('rec-empty'), notes: $('rec-notes'), total: $('rec-total'),
  apply: $('rec-apply'), reset: $('rec-reset'), pip: $('rec-pip'), pipLabel: $('rec-pip-label'),
}, {
  getChar: () => { const c = curChar(); return c && { api: gemsFromApi(c.api), unlocked: new Set(c.unlocked) }; },
  onLock: rememberLock,
  onReload: () => reloadChar(),
  // '확인'을 눌러야 들어옴: 읽은 계열의 젬을 인식 결과로 바꿈. 안 읽은 계열은 그대로 (계산은 3. 계산의 버튼으로만)
  onApply: (gems, fams) => {
    const keep = state.example ? [] : state.gems.filter((g) => !fams.includes(GEM_TYPES[g.type]?.family));
    const all = [...gems, ...keep].sort((a, b) => (GEM_TYPES[a.type]?.family === '혼돈') - (GEM_TYPES[b.type]?.family === '혼돈'));
    state.gems = reuseIds(all, state.gems);
    if (state.example) { state.example = false; state.last = state.prev = null; renderCores(); showResults(); }
    $('gem-list').open = false;
    editor.render(); changed();
    toast(`${fams.join('·')} 젬 ${gems.length}개를 보유 젬 목록에 반영했습니다`);
  },
});

// ---- 3. 계산 ----
const nIn = $('n-in'), fxIn = $('fx-in'), kIn = $('k-in'), itIn = $('it-in');
function renderSettings() {
  prewarmPolicies(state.settings.role).catch(() => {}); // 가공 정책표를 미리 만들어 둠 (실패하면 계산할 때 다시)
  nIn.value = state.settings.N; fxIn.value = state.settings.fixedN ?? 0; kIn.value = state.settings.k; itIn.value = String(state.settings.iterations);
  document.querySelectorAll('#seg-g button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.g === state.grade)));
  document.querySelectorAll('#seg-role button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.r === state.settings.role)));
}
document.querySelectorAll('#seg-role button').forEach((b) => b.addEventListener('click', () => { state.settings.role = b.dataset.r; renderSettings(); changed(); }));
document.querySelectorAll('#seg-g button').forEach((b) => b.addEventListener('click', () => { state.grade = b.dataset.g; renderSettings(); changed(); }));
for (const [el, key, lo, hi] of [[nIn, 'N', 1, 300], [fxIn, 'fixedN', 0, 300], [kIn, 'k', 1, 100]]) {
  el.addEventListener('change', () => {
    const v = Math.round(Number(el.value));
    if (Number.isFinite(v) && v >= lo && v <= hi) state.settings[key] = v;
    if ((state.settings.fixedN ?? 0) > state.settings.N) state.settings.fixedN = state.settings.N; // 고정형은 전체 수를 넘을 수 없음
    renderSettings(); changed();
  });
}
itIn.addEventListener('change', () => { state.settings.iterations = Number(itIn.value); changed(); });

function engineInput() {
  const input = toEngineInput(state);
  input.settings.gradeDist = { [state.grade]: 1 };
  if (!input.settings.fixedN) delete input.settings.fixedN; // 0이면 예전 계산과 같은 입력
  return input;
}
const inputKey = () => JSON.stringify(engineInput());
const isStale = () => !!state.last && state.last.key !== inputKey();
const gemSig = (g) => `${g.type}|${g.will}|${g.points}|${g.e1}${g.l1}|${g.e2}${g.l2}|${g.locked ? 1 : 0}`;

function inputProblems() {
  if (!curChar() && !state.example) return ['먼저 1단계에서 캐릭터를 불러오세요'];
  const p = [];
  if (!state.gems.length) p.push('젬이 없습니다');
  else if (state.gems.every((g) => g.core)) p.push('장착하지 않은 젬이 아직 없습니다. 2단계에서 게임 화면의 젬을 읽으세요');
  const bad = state.gems.filter((g) => validateGem(g).length).length;
  if (bad) p.push(`입력 오류가 있는 젬 ${bad}줄을 고치세요`);
  if (!state.cores.some((c) => c.enabled)) p.push('장착한 코어가 없습니다');
  return p;
}

/** 계산할 수 없으면 버튼을 막고 이유를 보여 줌 */
function updateRun() {
  const problems = inputProblems();
  $('run').disabled = !!controller || problems.length > 0;
  $('run-block').hidden = !problems.length;
  $('run-block').textContent = problems.join(' · ');
}
async function run() {
  if (inputProblems().length) { updateRun(); return; }
  const input = engineInput();
  const key = JSON.stringify(input);
  controller = new AbortController();
  $('run').disabled = true; $('cancel').hidden = false; document.body.classList.add('busy');
  $('status').innerHTML = '<span class="prog"><i id="pbar"></i></span><span id="ptext">준비 중</span>';
  const t0 = performance.now();
  try {
    const result = await evaluateInBrowser(input, {
      signal: controller.signal,
      onProgress: (d, t) => { $('pbar').style.width = `${(d / t) * 100}%`; $('ptext').textContent = `시뮬레이션 ${d}/${t}`; },
    });
    const meta = { role: input.settings.role, grade: state.grade, N: state.settings.N, fixedN: state.settings.fixedN ?? 0, iterations: state.settings.iterations, seconds: (performance.now() - t0) / 1000 };
    state.prev = state.last;
    state.last = { result, meta, key, sig: state.gems.map((g) => [g.id, gemSig(g)]) };
    persist();
    $('status').textContent = `계산 완료 · ${meta.seconds.toFixed(1)}초`;
    showResults();
    $('result-sec').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  } catch (err) {
    $('status').innerHTML = err.name === 'AbortError' ? '계산을 취소했습니다.' : `<span class="err">계산 실패: ${err.message}</span>`;
  } finally {
    controller = null; updateRun(); $('cancel').hidden = true; document.body.classList.remove('busy');
  }
}
$('run').addEventListener('click', run);
$('cancel').addEventListener('click', () => controller && controller.abort());

function showResults() {
  if (!state.last) { $('result-sec').hidden = true; return; }
  $('result-sec').hidden = false;
  const numbers = new Map(state.gems.map((g, i) => [g.id, i + 1]));
  const asRun = (r) => r && { ...r, sig: new Map(r.sig) };
  results.show(asRun(state.last), asRun(state.prev), numbers);
  editor.render();
  updateStale();
}
function updateStale() { $('stale').hidden = !isStale(); }

function changed() {
  renderGemSummary();
  updateStale();
  updateRun();
  persist();
}

// ---- 시작 ----
renderChar(); renderCores(); renderSettings(); renderGemFam(); editor.render(); renderGemSummary(); updateRun();
showResults();
persist();

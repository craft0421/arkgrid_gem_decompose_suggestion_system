// 사이트 데이터 모델: 젬·코어 입력 검증, 엔진 입력 변환, CSV 가져오기/내보내기
import COEF from '../../engine/coefficients.js';
import { CHAOS_KINDS, weaponX } from '../../engine/cp.js';

export const GEM_TYPES = {
  안정: { family: '질서', baseWill: 8, pool: ['공격력', '추가피해', '아군피해강화', '낙인력'] },
  견고: { family: '질서', baseWill: 9, pool: ['공격력', '보스피해', '아군피해강화', '아군공격강화'] },
  불변: { family: '질서', baseWill: 10, pool: ['추가피해', '보스피해', '낙인력', '아군공격강화'] },
  침식: { family: '혼돈', baseWill: 8, pool: ['공격력', '추가피해', '아군피해강화', '낙인력'] },
  왜곡: { family: '혼돈', baseWill: 9, pool: ['공격력', '보스피해', '아군피해강화', '아군공격강화'] },
  붕괴: { family: '혼돈', baseWill: 10, pool: ['추가피해', '보스피해', '낙인력', '아군공격강화'] },
};
export const TYPE_NAMES = Object.keys(GEM_TYPES);
export const EFFECT_LABEL = { 공격력: '공격력', 추가피해: '추가 피해', 보스피해: '보스 피해', 아군피해강화: '아군 피해 강화', 아군공격강화: '아군 공격 강화', 낙인력: '낙인력' };
export const CORE_GRADES = ['고대', '유물', '전설', '영웅'];
export const SLOTS = ['해', '달', '별'];

const normEffect = (s) => {
  const t = String(s ?? '').replace(/\s+/g, '');
  return Object.keys(EFFECT_LABEL).find((k) => k === t) ?? t;
};

// 혼돈 코어 이름 목록 (slot별). coefficients.json 의 members ("해:재빠른 공격")에서 만듦
export const CHAOS_CORES = (() => {
  const out = { 해: [], 달: [], 별: [] };
  for (const kind of ['현란형', '추가피해형', 'A형', 'B형', '공격력형', '무기형', '딜러 0'].filter((k) => CHAOS_KINDS.includes(k))) {
    for (const m of COEF.cores.혼돈[kind].members) {
      const [slot, name] = m.split(':');
      out[slot].push(name);
    }
  }
  return out;
})();

let seq = 0;
export const newId = () => `g${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 5)}`;

/**
 * 편집기용 젬 객체: { id, type, will, points, e1, l1, e2, l2, locked, core?, other? }
 *   core: 장착한 코어 ('질서 해' 등, API에서 받은 장착 젬), other: 화면에서 노란 투구가 보인 젬(다른 프리셋에서 사용)
 */
export function blankGem(type = '안정') {
  const pool = GEM_TYPES[type].pool;
  return { id: newId(), type, will: GEM_TYPES[type].baseWill - 3, points: 3, e1: pool[0], l1: 1, e2: pool[1], l2: 1, locked: false };
}

/** 엔진 입력 형식({type, willEff|will, points, effects}) → 편집기 젬 */
export function fromEngineGem(g) {
  const t = GEM_TYPES[g.type];
  const list = Array.isArray(g.effects) ? g.effects : Object.entries(g.effects || {});
  const will = g.will ?? (t ? t.baseWill - g.willEff : null);
  return {
    id: g.id && !/^g\d+$/.test(g.id) ? g.id : newId(), type: g.type, will, points: g.points,
    e1: normEffect(list[0]?.[0]), l1: list[0]?.[1], e2: normEffect(list[1]?.[0]), l2: list[1]?.[1], locked: !!g.locked,
  };
}

/** 편집기 젬 → 엔진 입력 */
export function toEngineGem(g) {
  return { id: g.id, type: g.type, will: g.will, points: g.points, effects: [[g.e1, g.l1], [g.e2, g.l2]], locked: g.locked };
}

/** 젬 하나 검사 → 오류 메시지 배열 (빈 배열이면 정상) */
export function validateGem(g) {
  const err = [];
  const t = GEM_TYPES[g.type];
  if (!t) return ['타입을 고르세요'];
  const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
  if (!isInt(g.will, t.baseWill - 5, t.baseWill - 1)) err.push(`${g.type} 젬의 필요 의지력은 ${t.baseWill - 5}~${t.baseWill - 1}`);
  if (!isInt(g.points, 1, 5)) err.push('포인트는 1~5');
  if (!t.pool.includes(g.e1) || !t.pool.includes(g.e2)) err.push(`${g.type} 젬에 없는 효과`);
  else if (g.e1 === g.e2) err.push('두 효과가 같음');
  if (!isInt(g.l1, 1, 5) || !isInt(g.l2, 1, 5)) err.push('효과 Lv는 1~5');
  return err;
}

/** 코어 설정: { family, slot, name, grade, enabled } × 6 + 무기 코어 파라미터 */
export function defaultCores() {
  return [
    ...SLOTS.map((slot) => ({ family: '질서', slot, name: '', grade: '고대', enabled: true })),
    { family: '혼돈', slot: '해', name: '현란한 공격', grade: '고대', enabled: true },
    { family: '혼돈', slot: '달', name: '불타는 일격', grade: '고대', enabled: true },
    { family: '혼돈', slot: '별', name: '공격', grade: '고대', enabled: true },
  ];
}
// '무기'·'공격' 코어 입력값 (게임/API에서 보는 값). 기본값: 측정 캐릭터(차원술사 2026-12-31, 2부)
export function defaultWeapon() {
  return { F: 571146, pPct: 5.64, c: 4920, baseAtk: 902261, basePct: 12.29, amp: 7997 };
}
/** 전투력 계산식 버전. 저장된 값이 이보다 낮으면 옛 결과·옛 무기 값을 버림 (2 = 2부 이후, 3 = 무기 코어에 공격 증폭력·보석 반영) */
export const CALC_VERSION = 3;
export function weaponToEngine(w) {
  const p = w.pPct / 100;
  const X = weaponX({ baseAtk: w.baseAtk, basePct: w.basePct / 100, c: w.c, amp: w.amp });
  return { F: w.F, p, c: w.c, X };
}

/** 사이트 상태 → 엔진 입력 */
export function toEngineInput(state) {
  const cores = state.cores.filter((c) => c.enabled).map((c) => {
    const core = { family: c.family, slot: c.slot, name: c.name || `${c.family} ${c.slot}`, grade: c.grade };
    if (c.family === '혼돈' && c.name === '무기') core.weapon = weaponToEngine(state.weapon);
    if (c.family === '혼돈' && c.name === '공격') core.baseAtk = state.weapon.baseAtk;
    return core;
  });
  return { cores, gems: state.gems.map(toEngineGem), settings: { ...state.settings } };
}

// ---- 캐릭터 불러오기 (/api/character 응답) ----
/** 응답의 코어 → 코어 설정 6칸. 없는 칸은 장착 안 함 */
export function coresFromApi(list) {
  return defaultCores().map((d) => {
    const c = list.find((x) => x.family === d.family && x.slot === d.slot);
    return c ? { ...d, name: c.name, grade: CORE_GRADES.includes(c.grade) ? c.grade : d.grade } : { ...d, enabled: false };
  });
}
/** 응답의 장착 젬 → 편집기 젬 (core 붙음) */
export const gemsFromApi = (list) => list.map((g) => ({ ...fromEngineGem({ ...g, id: null }), core: g.core }));

/** 내용이 같은 젬인지 비교하는 열쇠 (효과 순서는 무시) */
export const gemKey = (g) => `${g.type}|${g.will}|${g.points}|${[`${g.e1}${g.l1}`, `${g.e2}${g.l2}`].sort().join('|')}`;
/** list에서 g와 내용이 같은 젬 하나를 빼서 돌려줌. 없으면 null */
function takeSame(list, g) {
  const k = gemKey(g), i = list.findIndex((x) => gemKey(x) === k);
  return i < 0 ? null : list.splice(i, 1)[0];
}
/** 새 목록의 젬이 예전 목록에 있던 것이면 id를 이어받음 (직전 계산과 비교하려고) */
export function reuseIds(gems, old) {
  const pool = old.slice();
  return gems.map((g) => { const o = takeSame(pool, g); return o ? { ...g, id: o.id } : g; });
}

/**
 * 캐릭터를 (다시) 불러왔을 때의 보유 젬 = API 장착 젬 + 예전 목록에서 그만큼을 뺀 나머지.
 * 장착을 바꾸기만 했다면 전체 개수가 그대로 유지된다.
 */
export function mergeCharacter(api, old) {
  const pool = old.slice();
  const eq = api.map((g) => { const o = takeSame(pool, g); return o ? { ...g, id: o.id, locked: !!(o.core && o.locked) } : g; });
  return [...eq, ...pool.map(({ core, ...g }) => g)];
}

/**
 * 화면에서 읽은 한 계열의 젬 + API의 장착 젬 → 보유 젬.
 *   api: 그 계열의 API 장착 젬, sets: 화면 맨 위에서 본 장착 젬 묶음들(코어마다 하나), rest: 미장착 줄, unlocked: 사용자가 잠금을 푼 젬의 gemKey
 * 장착 젬은 API 값을 쓰고, 화면의 장착 줄은 대조에만 쓴다.
 *   - 묶음이 API의 어느 코어와 같으면(못 믿는 줄은 봐줌) 그대로
 *   - 절반 이상 같거나, 다른 묶음이 이미 맞아서 같은 프리셋임이 확실하면 → 젬을 바꾼 것. 그 코어는 화면 값을 씀 (changed)
 *   - 맞는 묶음이 하나도 없으면 → 다른 프리셋 화면 (foreign). API 젬이 목록에도 보이므로 두 번 넣지 않음
 *   - 장착 줄이 아예 없으면(모두 해제한 프리셋) 코어의 젬이 거의 다 목록에 보일 때만 두 번 넣지 않음
 * 다른 프리셋 표시(other)가 있는 미장착 젬은 미리 잠근다. 반환 { gems, changed:[코어], foreign, listed }
 */
export function mergeScan({ api, sets = [], rest = [], unlocked = new Set() }) {
  const cores = new Map();
  for (const g of api) cores.set(g.core, [...(cores.get(g.core) ?? []), g]);
  const same = (a, b) => { const p = b.slice(); return a.filter((g) => takeSame(p, g)).length; };
  const state = new Map(); // 코어 → 'match' | 화면 젬 묶음
  const changed = [], left = [];
  for (const set of sets) {
    const free = [...cores].filter(([c]) => state.get(c) !== 'match').map(([c, gs]) => ({ c, gs, n: same(set, gs) })).sort((a, b) => b.n - a.n);
    const doubt = set.filter((g) => g.check).length;
    const hit = free.find((x) => x.gs.length === set.length && x.n + doubt >= set.length && x.n > 0);
    if (hit) state.set(hit.c, 'match');
    else left.push(set);
  }
  const extra = [];
  for (const pass of [0, 1]) for (const set of left.splice(0)) {
    const free = [...cores].filter(([c]) => !state.has(c)).map(([c, gs]) => ({ c, gs, n: same(set, gs) })).sort((a, b) => b.n - a.n)[0];
    if ([...cores.values()].some((gs) => gs.length === set.length && same(set, gs) === set.length)) continue; // 이미 맞춘 코어를 또 본 것
    if (free && (free.n * 2 >= Math.max(1, free.gs.length) || (pass && state.size))) { state.set(free.c, set); changed.push(free.c); } else if (pass) extra.push(...set); else left.push(set);
  }
  const foreign = extra.length > 0 && !state.size;
  const pool = [...rest, ...extra.map((g) => ({ ...g, other: true }))];
  const eq = [];
  let listed = 0;
  for (const [c, gs] of cores) {
    const s = state.get(c);
    eq.push(...(Array.isArray(s) ? s.map((g) => ({ ...g, core: c })) : gs));
    if (state.size || !pool.length) continue; // 같은 프리셋: 다른 코어의 장착 젬은 목록에 안 나옴
    if (foreign || same(gs, pool) * 4 >= gs.length * 3) for (const g of gs) {
      if (takeSame(pool, g)) { listed++; continue; }
      // 한두 글자를 잘못 읽은 같은 젬 (확인 필요 줄만)
      const near = pool.findIndex((x) => x.check && ['type', 'will', 'points', 'e1', 'l1', 'e2', 'l2'].filter((k) => x[k] === g[k]).length >= 6);
      if (near >= 0) { pool.splice(near, 1); listed++; }
    }
  }
  const gems = [
    ...eq.map(({ other, ...g }) => ({ ...g, locked: false })),
    ...pool.map((g) => ({ ...g, locked: !!g.other && !unlocked.has(gemKey(g)) })),
  ];
  return { gems, changed, foreign, listed };
}

// ---- CSV ----
const CSV_HEAD = ['타입', '필요의지력', '포인트', '효과1', 'Lv1', '효과2', 'Lv2', '잠금'];
export function gemsToCsv(gems) {
  const rows = gems.map((g) => [g.type, g.will, g.points, EFFECT_LABEL[g.e1] ?? g.e1, g.l1, EFFECT_LABEL[g.e2] ?? g.e2, g.l2, g.locked ? 'O' : '']);
  return [CSV_HEAD, ...rows].map((r) => r.join(',')).join('\r\n');
}
/** CSV 텍스트 → { gems, errors:[{line, msg}] } (머리줄 있어도 없어도 됨) */
export function csvToGems(text) {
  const gems = [], errors = [];
  text.replace(/^﻿/, '').split(/\r?\n/).forEach((line, i) => {
    const cells = line.split(/[,\t]/).map((c) => c.trim());
    if (!line.trim() || cells[0] === '타입') return;
    const [type, will, points, e1, l1, e2, l2, locked] = cells;
    const g = { id: newId(), type, will: Number(will), points: Number(points), e1: normEffect(e1), l1: Number(l1), e2: normEffect(e2), l2: Number(l2), locked: /^(o|y|1|true|잠금)$/i.test(locked || '') };
    const err = validateGem(g);
    if (err.length) errors.push({ line: i + 1, msg: err.join(', ') });
    else gems.push(g);
  });
  return { gems, errors };
}

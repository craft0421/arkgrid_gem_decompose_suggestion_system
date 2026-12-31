// 전투력 모델 — 2부(2026-12-23) 이후 (docs/PART2_CHANGES.md 5절, data/coefficients.json)
//   딜러 = 보주 고정값 + M × Π(코어 배율) × (1 + 젬 공격력% + '공격' 코어%) × (1 + 젬 추가 피해% + '안정적인 공격' 코어%) × (1 + 젬 보스 피해%)
//   서폿 = 보주 고정값 + M × Π(코어 배율) × (1 + 낙인력%) × (1 + 아군 피해 강화%) × (1 + 아군 공격 강화%)
//   젬 효과% = 레벨합 × 계수를 0.01% 단위로 내림(딜러)·반올림(서폿). 보주 고정값과 M은 배치와 무관하므로 여기서는 배율만 계산
import { COEF, CORE_GRADES, TIERS, ROLES, effectHundredths } from './data.js';

const C = COEF.cores;

/** 포인트 합이 도달한 구간 (등급 최대 구간으로 제한). 10 미만이면 0 */
export function tierOf(points, grade) {
  const max = CORE_GRADES[grade].maxTier;
  let t = 0;
  for (const x of TIERS) if (points >= x && x <= max) t = x;
  return t;
}

export const CHAOS_KINDS = ['A형', 'B형', '현란형', '추가피해형', '공격력형', '무기형', '딜러 0'];
/** 혼돈 코어 이름 → CHAOS_KINDS 중 하나 */
export function chaosKind(slot, name) {
  const key = `${slot}:${String(name).trim()}`;
  for (const kind of CHAOS_KINDS) {
    if (C.혼돈[kind].members.includes(key)) return kind;
  }
  return null;
}

/**
 * 무기 코어 파라미터.
 *   F: 무공 고정 합(API 장비), p: 무공% 합(장비. 이관 전에는 + 0.001×깨달음 카르마 레벨),
 *   c: 완갑 '기본 공격력' 고정값, X: √(주스탯×F(1+p)/6) 또는 stat(주스탯)을 주면 계산
 */
export function weaponParams({ F, p, c, X, stat }) {
  if (X == null) {
    if (stat == null) throw new Error('무기 코어: X 또는 stat(주스탯) 필요');
    X = Math.sqrt(stat * F * (1 + p) / 6);
  }
  return { F, p, c, X, d: X / (X + c) };
}

/**
 * 무기 코어가 키우는 부분 X = √(주스탯×무공/6)를 화면에 보이는 기본 공격력에서 거꾸로 구한다.
 *   2부(공격 증폭력 amp > 0): 기본 공격력 = (X + c) × (1 + 기본공% 합) × (1 + 증폭력/14000)
 *   화면·API 값에는 만찬이 들어 있어 base_ratio를 곱하고, API에 안 나오는 펫 목장(1%)·동료(0.64%)는 HIDDEN_BASE_PCT로 더한다
 */
export const AMP_UNIT = 14000;
const HIDDEN_BASE_PCT = 0.0164;
export function weaponX({ baseAtk, basePct, c, amp = 0 }) {
  if (!amp) return baseAtk / (1 + basePct) - c; // 이관 전
  return (baseAtk * C.혼돈.공격력형.base_ratio) / ((1 + basePct + HIDDEN_BASE_PCT) * (1 + amp / AMP_UNIT)) - c;
}

// 측정 캐릭터(차원술사, 2026-12-31 장비) 값. 사용자 값이 없을 때만 쓰는 기본값
export const DEFAULT_BASE_ATK = 902261;
export const DEFAULT_WEAPON = weaponParams({ F: 571146, p: 0.0564, c: 4920, X: weaponX({ baseAtk: DEFAULT_BASE_ATK, basePct: 0.1229, c: 4920, amp: 7997 }) });

function weaponPct(tier, w, grade) {
  if (!tier) return 0;
  const opts = grade === '유물' ? C.혼돈.무기형.core_options_유물 : C.혼돈.무기형.core_options;
  const [flat, pct] = opts[String(tier)];
  const ratio = Math.sqrt((w.F + flat) * (1 + w.p + pct) / (w.F * (1 + w.p)));
  return 100 * w.d * (ratio - 1);
}

function tableValue(table, tier) {
  return tier ? table[String(tier)] : 0;
}

const NONE = { mul: 0, add: 0 };
/** 서폿 전투력에 반영되는 해·달 코어 종류. '무기'는 따로 처리하고, 나머지는 0 */
const supportKind = (core) => ['4%형', '3%형'].find((k) => C.혼돈.support[k].members.includes(`${core.slot}:${String(core.name).trim()}`));

/**
 * 코어 하나의 전투력 함수를 만든다. role에 따라 같은 코어라도 값이 다르다 (질서 코어는 같음).
 * core = { family:'질서'|'혼돈', slot:'해'|'달'|'별', name, grade, weapon?, baseAtk? }
 *   weapon: '무기' 코어용, baseAtk: '공격' 코어용 기본 공격력(API·게임 툴팁 값)
 * 반환에 추가되는 것
 *   parts(points) → { mul: 곱해지는 %, add: 젬 효과와 더해지는 % }, addEffect: add가 더해지는 젬 효과 이름(없으면 null)
 *   pct(points)   → 젬 효과가 없을 때 이 코어만의 전투력 % (표시용)
 *   logValue(points) → 배치 계산용 가치. weights(아래 effectWeights)를 setWeights로 넣으면 현재 레벨 합 주변에서의 가치
 */
export function makeCore(core, role = '딜러') {
  const grade = core.grade;
  if (!CORE_GRADES[grade]) throw new Error(`코어 등급 오류: ${grade}`);
  const warnings = [];
  let kind, at, addEffect = null;
  // 유물: 17P 이상 구간이 고대보다 1.0%p 낮음 (질서 해·달·별, A·B·현란형). 나머지 종류는 유물 표가 따로 있음
  const table = (t) => (tier) => ({ mul: tableValue(t, tier) - (grade === '유물' && tier >= 17 ? 1.0 : 0), add: 0 });
  const own = (k) => C.혼돈[k][grade === '유물' ? '유물' : '고대'];
  if (core.family === '질서') {
    kind = core.slot === '별' ? '질서_별' : '질서_해달';
    at = table(C[kind].고대);
  } else if (core.family === '혼돈') {
    kind = chaosKind(core.slot, core.name);
    if (!kind) {
      warnings.push(`혼돈 코어 '${core.slot}:${core.name}'는 계수 미확인 → 전투력 0으로 계산`);
      kind = '딜러 0';
    }
    if (role === '서폿' && kind !== '무기형') {
      kind = supportKind(core) ?? '서폿 0';
      at = kind === '서폿 0' ? () => NONE : table(C.혼돈.support[kind].고대);
    } else if (kind === '딜러 0') at = () => NONE;
    else if (kind === '무기형') {
      const w = core.weapon ? weaponParams(core.weapon) : DEFAULT_WEAPON;
      if (!core.weapon) warnings.push('무기 코어 파라미터 미입력 → 측정 캐릭터(차원술사) 값으로 근사');
      // 유물은 17P 옵션이 고대의 2/3 (E10 확정). 서폿은 같은 식에 추가 배율이 더 곱해짐
      const extra = C.혼돈.support.무기_추가배율[grade === '유물' ? '유물' : '고대'];
      at = (tier) => {
        const mul = weaponPct(tier, w, grade);
        return { mul: role === '서폿' ? 100 * ((1 + mul / 100) * (1 + tableValue(extra, tier) / 100) - 1) : mul, add: 0 };
      };
    } else if (kind === '추가피해형') {
      addEffect = '추가피해';
      at = (tier) => ({ mul: 0, add: tableValue(own(kind), tier) });
    } else if (kind === '공격력형') {
      addEffect = '공격력';
      if (!(core.baseAtk > 0)) warnings.push("'공격' 코어: 기본 공격력 미입력 → 측정 캐릭터(차원술사) 값으로 근사");
      const base = (core.baseAtk > 0 ? core.baseAtk : DEFAULT_BASE_ATK) * C.혼돈.공격력형.base_ratio;
      at = (tier) => {
        if (!tier) return NONE;
        const [pct, flat] = own(kind)[String(tier)];
        return { mul: (100 * flat) / base, add: pct };
      };
    } else at = table(C.혼돈[kind].고대);
  } else throw new Error(`계열 오류: ${core.family}`);

  let weights = null;
  const parts = (points) => at(tierOf(points, grade));
  return {
    ...core, role, kind, will: CORE_GRADES[grade].will, warnings, addEffect, parts,
    pct: (points) => { const { mul, add } = parts(points); return add ? 100 * ((1 + mul / 100) * (1 + add / 100) - 1) : mul; },
    setWeights: (w) => { weights = w; },
    logValue: (points) => {
      const { mul, add } = parts(points);
      return Math.log1p(mul / 100) + (add ? (add / 100) * (weights?.[addEffect] ?? 1) : 0);
    },
  };
}

/** 효과별 합계 배율. levelSums = 젬 레벨 합, coreAdd = 코어가 더하는 % (예: { 공격력: 2.2 }) */
export function effectMultiplier(levelSums, coreAdd = {}, role = '딜러') {
  let m = 1;
  for (const e of ROLES[role].effects) m *= 1 + effectHundredths(role, e, levelSums[e] || 0) / 10000 + (coreAdd[e] || 0) / 100;
  return m;
}

const placementRole = (placement) => placement[0]?.core.role ?? '딜러'; // 역할은 코어(makeCore)에 들어 있음

/** 배치의 효과별 젬 레벨 합과 코어가 더하는 % */
function placementTotals(placement) {
  let mul = 1;
  const sums = {}, coreAdd = {};
  for (const { core, gems } of placement) {
    let pts = 0;
    for (const g of gems) {
      pts += g.points;
      for (const [e, lv] of Object.entries(g.effects)) sums[e] = (sums[e] || 0) + lv;
    }
    const p = core.parts(pts);
    mul *= 1 + p.mul / 100;
    if (p.add) coreAdd[core.addEffect] = (coreAdd[core.addEffect] || 0) + p.add;
  }
  return { mul, sums, coreAdd };
}

/**
 * 배치 전체의 전투력 배율 (보주 고정값 제외).
 * placement = [{ core(makeCore 결과), gems:[gem...] }]
 */
export function placementMultiplier(placement) {
  const { mul, sums, coreAdd } = placementTotals(placement);
  return mul * effectMultiplier(sums, coreAdd, placementRole(placement));
}

/**
 * 효과별 가중치 = 1 / (1 + 그 효과의 현재 합). 같은 효과끼리는 더해지므로, 이미 많이 쌓인 효과의 1%는 전투력을 1%보다 덜 올린다.
 * 배치 계산(로그 합)에서 ln(1 + 합)을 현재 배치 주변의 직선으로 바꿔 쓰기 위한 값
 */
export function effectWeights(placement) {
  const { sums, coreAdd } = placementTotals(placement), role = placementRole(placement);
  return Object.fromEntries(ROLES[role].effects.map((e) => [e, 1 / (1 + effectHundredths(role, e, sums[e] || 0) / 10000 + (coreAdd[e] || 0) / 100)]));
}

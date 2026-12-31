// 게임 규칙 상수와 측정 계수 (docs/GAME_DATA.md, data/coefficients.json)
// 브라우저·Node 공용: 계수는 data/coefficients.json에서 생성한 JS 모듈로 읽음 (scripts/build-coef.js)
import COEF_DATA from './coefficients.js';

export const COEF = COEF_DATA;

export const FAMILIES = ['질서', '혼돈'];
export const SLOTS = ['해', '달', '별'];

// 젬 타입: 기본 의지력과 효과 풀 (풀 순서는 고정, 효과는 풀 인덱스로 다룸)
export const GEM_TYPES = {
  안정: { family: '질서', baseWill: 8, pool: ['공격력', '추가피해', '아군피해강화', '낙인력'] },
  견고: { family: '질서', baseWill: 9, pool: ['공격력', '보스피해', '아군피해강화', '아군공격강화'] },
  불변: { family: '질서', baseWill: 10, pool: ['추가피해', '보스피해', '낙인력', '아군공격강화'] },
  침식: { family: '혼돈', baseWill: 8, pool: ['공격력', '추가피해', '아군피해강화', '낙인력'] },
  왜곡: { family: '혼돈', baseWill: 9, pool: ['공격력', '보스피해', '아군피해강화', '아군공격강화'] },
  붕괴: { family: '혼돈', baseWill: 10, pool: ['추가피해', '보스피해', '낙인력', '아군공격강화'] },
};
export const TYPES_BY_FAMILY = { 질서: ['안정', '견고', '불변'], 혼돈: ['침식', '왜곡', '붕괴'] };

// 효과 이름 표기 흔들림 정리 (API는 "추가 피해", "보스 피해" 처럼 띄어 씀)
const EFFECT_ALIASES = {
  '추가 피해': '추가피해', '보스 피해': '보스피해', '아군 피해 강화': '아군피해강화',
  '아군 공격 강화': '아군공격강화',
};
export function normEffect(name) {
  const n = String(name).trim();
  return EFFECT_ALIASES[n] ?? n.replace(/\s+/g, '');
}

// 역할별 젬 효과 계수: 레벨 1당 전투력 % [분자, 분모] (2부 이후, data/coefficients.json)
// 분수로 둬야 0.01% 단위 내림(딜러)·반올림(서폿)에서 부동소수 오차가 안 생김. 다른 역할의 효과는 전투력에 반영되지 않음(게임 실측)
const roleEffects = (names, table, round) => {
  const frac = Object.fromEntries(names.map((e) => [e, table[e]]));
  return { effects: names, frac, coef: Object.fromEntries(names.map((e) => [e, frac[e][0] / frac[e][1]])), round };
};
export const ROLES = {
  딜러: roleEffects(['공격력', '추가피해', '보스피해'], COEF.gem_effects_dealer, false),
  서폿: roleEffects(['낙인력', '아군피해강화', '아군공격강화'], COEF.gem_effects_support, true),
};
/** 레벨 합 L의 효과 % (0.01% 단위 정수): 딜러는 내림, 서폿은 반올림 */
export function effectHundredths(role, e, L) {
  const { frac, round } = ROLES[role], [n, d] = frac[e];
  return round ? Math.floor((2 * L * 100 * n + d) / (2 * d)) : Math.floor((L * 100 * n) / d);
}

// 코어 등급: 공급 의지력과 활성 가능한 최대 구간
export const CORE_GRADES = {
  고대: { will: 17, maxTier: 20 },
  유물: { will: 15, maxTier: 20 },
  전설: { will: 12, maxTier: 14 },
  영웅: { will: 9, maxTier: 10 },
};
export const TIERS = [10, 14, 17, 18, 19, 20];

// 가공 규칙 (GAME_DATA 4-1)
export const PROCESS_GRADES = {
  고급: { attempts: 5, rerolls: 0 },
  희귀: { attempts: 7, rerolls: 1 },
  영웅: { attempts: 9, rerolls: 2 },
  // 고정형 영웅 젬 선택 상자(2026-06~): 공격형·지원형 상자에서 타입을 고르면 처음 효과 2개가 그 역할의 효과로 정해져 나옴. 가공 중에는 보통 젬처럼 바뀔 수 있음
  // (공식 공지 13483). 가공 횟수·다른 항목 보기는 영웅 젬과 같다고 봄
  '고정형 영웅': { attempts: 9, rerolls: 2, fixed: true },
};

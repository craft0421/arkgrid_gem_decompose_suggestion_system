// 공식 API(/armories/characters/{이름}) 응답에서 코어·장착 젬·무기 코어 파라미터 추출 (Phase 2.5 선행)
// API로는 장착 젬만 받을 수 있음 (GAME_DATA.md 8-2)
import { weaponParams, weaponX } from './cp.js';

const strip = (s) => String(s ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const parseTooltip = (t) => (typeof t === 'string' ? JSON.parse(t) : t);

function tooltipText(tip) {
  const out = [];
  const walk = (x) => {
    if (x == null) return;
    if (typeof x === 'string') out.push(strip(x));
    else if (typeof x === 'object') Object.values(x).forEach(walk);
  };
  walk(parseTooltip(tip));
  return out.join(' ');
}

/** "질서의 해 코어 : 왜곡된 시간선" → { family, slot, name } */
export function parseCoreName(full) {
  const m = /(질서|혼돈)의\s*(해|달|별)\s*코어\s*:\s*(.+)$/.exec(strip(full));
  if (!m) throw new Error(`코어 이름 해석 실패: ${full}`);
  return { family: m[1], slot: m[2], name: m[3].trim() };
}

/** 젬 툴팁 → makeGem 입력 */
export function parseGem(gem) {
  const tip = parseTooltip(gem.Tooltip);
  const title = strip(tip.Element_000?.value);
  const tm = /(질서|혼돈)의\s*젬\s*:\s*(\S+)/.exec(title);
  if (!tm) throw new Error(`젬 이름 해석 실패: ${title}`);
  const text = tooltipText(tip);
  const wm = /의지력 효율\s*(\d)/.exec(text);
  const pm = /(?:질서|혼돈) 포인트\s*:\s*(\d)/.exec(text);
  const effects = [...text.matchAll(/\[([^\]]+)\]\s*Lv\.(\d)/g)].map((m) => [m[1], Number(m[2])]);
  return { type: tm[2], willEff: Number(wm[1]), points: Number(pm[1]), effects, active: gem.IsActive !== false };
}

/** ArkGrid → { cores:[...], placement:[{coreIdx, gems:[...]}] } */
export function parseArkGrid(armory) {
  const cores = [], gems = [], placement = [];
  for (const slot of armory.ArkGrid?.Slots ?? []) {
    const core = { ...parseCoreName(slot.Name), grade: slot.Grade, apiPoint: slot.Point };
    const ci = cores.push(core) - 1;
    const gi = [];
    for (const g of slot.Gems ?? []) {
      const pg = parseGem(g);
      if (!pg.active) continue;
      gi.push(gems.push({ ...pg, id: `${core.family}${core.slot}-${gi.length + 1}` }) - 1);
    }
    placement.push({ coreIdx: ci, gems: gi });
  }
  return { cores, gems, placement };
}

/**
 * 무기 코어 파라미터 (GAME_DATA.md 7-5):
 *  F = 장비 '무기 공격력 +N' 합, p = 장비 '무기 공격력 +N%' 합 (이관 전 응답이면 + 0.001 × 깨달음 카르마 레벨. 2부에서 카르마가 없어져 0),
 *  2부부터 (docs/PART2_CHANGES.md '무기 코어' 항목):
 *   - '장비 기본 효과 +N%'가 붙은 장비는 표시된 무기 공격력에 N%를 더 줌 (표시값에는 안 들어 있음)
 *   - 기본 공격력 = (√(주스탯×무공/6) + c) × (1 + Σ기본공%) × (1 + 공격 증폭력 합 / 14000)
 *   - 보석 기본 공격력 %는 ArmorySkills의 보석 설명에 있음, 시즌5 보주는 season5OrbBaseAtk
 *  c = 장비 '기본 공격력 +N' 합 (시즌5 보주 포함), X = API 기본 공격력 / (1 + Σ기본공%) − c
 *  (API 기본 공격력은 조회 시점 버프를 포함 → X가 약간 달라질 수 있으나 d에만 쓰여 영향 작음)
 */
/** 시즌5 보주(뇌운)의 기본 공격력. 게임 툴팁 확인: 낙원력 563,263 → 4458, 685,574 → 4503. API에는 낙원력만 나옴 */
export const season5OrbBaseAtk = (power) => 4250 + Math.floor((power * 37) / 100000);
export function weaponParamsFromArmory(armory) {
  let F = 0, pEquip = 0, c = 0, basePct = 0, amp = 0;
  for (const e of armory.ArmoryEquipment ?? []) {
    const t = tooltipText(e.Tooltip);
    const bonus = 1 + Number(/장비 기본 효과 \+([\d.]+)%/.exec(t)?.[1] ?? 0) / 100;
    for (const m of t.matchAll(/무기 공격력 \+([\d.]+)(%?)/g)) {
      if (m[2]) pEquip += Number(m[1]) / 100; else F += Number(m[1]) * bonus;
    }
    for (const m of t.matchAll(/공격 증폭력 \+(\d+)/g)) amp += Number(m[1]);
    if (e.Type === '보주') {
      const s5 = /시즌\s*5 달성 최대 낙원력\s*:\s*(\d+)/.exec(t);
      if (s5) c += season5OrbBaseAtk(Number(s5[1]));
    }
    for (const m of t.matchAll(/기본 공격력 \+([\d.]+)(%?)/g)) {
      if (m[2]) basePct += Number(m[1]) / 100; else c += Number(m[1]);
    }
  }
  const gemDesc = strip(armory.ArmoryGem?.Effects?.Description);
  const gm = /기본 공격력 총합\s*:\s*([\d.]+)%/.exec(gemDesc);
  if (gm) basePct += Number(gm[1]) / 100;
  for (const s of armory.ArmorySkills ?? []) for (const g of [s.DamageGem, s.HasteGem]) {
    const m = g && /기본 공격력(?:이)?\s*\+?\s*([\d.]+)%/.exec(tooltipText(g.Tooltip));
    if (m) basePct += Number(m[1]) / 100;
  }
  const karma = (armory.ArkPassive?.Points ?? []).find((p) => p.Name === '깨달음');
  const km = /(\d+)레벨/.exec(karma?.Description ?? '');
  const karmaLevel = km ? Number(km[1]) : 0;
  const p = pEquip + 0.001 * karmaLevel;
  const stat = (armory.ArmoryProfile?.Stats ?? []).find((s) => s.Type === '공격력');
  const bm = /기본 공격력은\s*([\d,]+)/.exec((stat?.Tooltip ?? []).map(strip).join(' '));
  const baseAtk = bm ? Number(bm[1].replace(/,/g, '')) : null;
  if (!baseAtk) throw new Error('API 응답에서 기본 공격력을 찾지 못함 (무기 코어 파라미터 계산 불가)');
  const X = weaponX({ baseAtk, basePct, c, amp });
  return { ...weaponParams({ F, p, c, X }), karmaLevel, basePct, baseAtk, amp };
}

/**
 * 보주가 더하는 고정 전투력. 젬·코어와 무관하게 더해지므로 배치 비교에는 필요 없고, 실제 전투력 수치를 계산할 때만 쓴다.
 * 보주 설명의 '고정 피해' ÷ (시즌3: 120만, 시즌4: 200만). 고정 피해가 없는 보주(시즌5)는 0. (2026-12-31 측정 8명과 일치)
 * 모르는 시즌이면 null
 */
const ORB_DIVISOR = { 3: 1.2e6, 4: 2e6 };
export function orbCombatPower(armory) {
  const orb = (armory.ArmoryEquipment ?? []).find((e) => e.Type === '보주');
  if (!orb) return 0;
  const t = tooltipText(orb.Tooltip);
  const dmg = /([\d,]+)\s*의\s*고정 피해/.exec(t);
  if (!dmg) return 0;
  const div = ORB_DIVISOR[/시즌\s*(\d+)\s*달성/.exec(t)?.[1]];
  return div ? Number(dmg[1].replace(/,/g, '')) / div : null;
}

export function combatPower(armory) {
  return Number(String(armory.ArmoryProfile?.CombatPower ?? '').replace(/,/g, ''));
}

/** 아크 패시브 깨달음 이름이 이 중 하나면 서폿 (도화가·발키리·바드·홀리나이트) */
const SUPPORT_TITLES = new Set(['만개', '해방자', '절실한 구원', '축복의 오라']);

/**
 * 사이트에 보낼 요약 (서버에서 사용): 화면에 필요한 값만 남기고 툴팁 원문은 버린다.
 * { role:'딜러'|'서폿', profile, cores:[{family,slot,name,grade,point}], gems:[엔진 젬 + core], weapon:{F,pPct,c,baseAtk,basePct,karmaLevel}|null, weaponError }
 */
export function summarizeArmory(armory) {
  const p = armory.ArmoryProfile ?? {};
  const profile = {
    name: p.CharacterName ?? '', server: p.ServerName ?? '', className: p.CharacterClassName ?? '',
    itemLevel: p.ItemAvgLevel ?? '', combatPower: combatPower(armory) || null, orbCombatPower: orbCombatPower(armory), arkPassive: armory.ArkPassive?.Title ?? '',
  };
  const { cores, gems, placement } = parseArkGrid(armory);
  const outGems = [];
  placement.forEach(({ coreIdx, gems: gi }) => gi.forEach((i) => {
    const { active, ...g } = gems[i];
    outGems.push({ ...g, core: `${cores[coreIdx].family} ${cores[coreIdx].slot}` });
  }));
  let weapon = null, weaponError = null;
  try {
    const w = weaponParamsFromArmory(armory);
    const r = (x, n) => Math.round(x * 10 ** n) / 10 ** n;
    weapon = { F: Math.round(w.F), pPct: r(w.p * 100, 2), c: Math.round(w.c), baseAtk: w.baseAtk, basePct: r(w.basePct * 100, 2), amp: w.amp, karmaLevel: w.karmaLevel };
  } catch (e) { weaponError = e.message; }
  return {
    role: SUPPORT_TITLES.has(profile.arkPassive) ? '서폿' : '딜러',
    profile,
    cores: cores.map(({ family, slot, name, grade, apiPoint }) => ({ family, slot, name, grade, point: apiPoint })),
    gems: outGems, weapon, weaponError,
  };
}

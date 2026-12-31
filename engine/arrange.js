// 계열 하나(질서 또는 혼돈)의 최적 젬 배치 (PLAN.md 3-4)
// 목표: Σ_코어 core.logValue + Σ_젬 효과가치/100 최대화
//  - 코어마다 젬 ≤ 4개, 필요 의지력 합 ≤ 코어 공급 의지력
//  - 젬 효과는 원래 전체 레벨합에 floor를 취해 곱하지만, 젬 하나의 효과가 작아 배치 비교에는 선형 근사를 쓴다
//    (최종 전투력은 cp.placementMultiplier로 정확히 다시 계산)
// 구현: 4개 이하 부분집합을 타입 배열로 열거 → 코어별 가치 정렬 → 겹치지 않게 분기 한정 탐색.
//       부분집합의 젬 구성은 96비트 마스크(Int32 ×3)로 겹침 검사.
import { undominatedIndices } from './dominance.js';

const MAX_PER_CORE = 4;
const MAX_CAND = 96;
const EPS = 1e-13;

function coreLogValue(core, pts) { return core.logValue(pts); }

/**
 * cores: makeCore 결과 배열 (같은 계열), gems: makeGem 결과 배열 (같은 계열)
 * 옵션 bias(g): 동점일 때 덜 선호할수록 큰 값 (예: 미래 젬에 1e-9) — 보유 젬을 우선 쓰게 함
 * 반환: { value, assign: [[gem 인덱스...] per core] }
 */
export function bestArrangement(cores, gems, opts = {}) {
  const K = cores.length;
  if (!K) return { value: 0, assign: [] };
  // 같은 코어(공급 의지력·포인트별 가치가 모두 같음)는 서로 바꿔도 값이 같으므로 뒤쪽에 붙여 대칭을 제거한다
  const sig = cores.map((c) => `${c.will}|${Array.from({ length: 21 }, (_, p) => coreLogValue(c, p)).join(',')}`);
  const order = cores.map((_, k) => k).sort((a, b) => {
    const ca = sig.filter((s) => s === sig[a]).length, cb = sig.filter((s) => s === sig[b]).length;
    return ca - cb || (sig[a] < sig[b] ? -1 : sig[a] > sig[b] ? 1 : a - b);
  });
  const res = solve(order.map((k) => cores[k]), gems, opts, order.map((k) => sig[k]));
  const assign = new Array(K);
  order.forEach((k, pos) => { assign[k] = res.assign[pos]; });
  return { value: res.value, assign };
}

function solve(cores, gems, { bias = () => 0, prefilter = true } = {}, sig) {
  const K = cores.length;
  const limit = K * MAX_PER_CORE;
  let cand = prefilter ? undominatedIndices(gems, limit) : gems.map((_, i) => i);
  if (cand.length > MAX_CAND) throw new Error(`배치 후보 젬이 너무 많음 (${cand.length} > ${MAX_CAND})`);
  const n = cand.length;
  const W = new Int32Array(n), P = new Int32Array(n), E = new Float64Array(n);
  cand.forEach((gi, j) => { W[j] = gems[gi].will; P[j] = gems[gi].points; E[j] = gems[gi].eff / 100 - bias(gems[gi]); });
  const maxBudget = Math.max(...cores.map((c) => c.will));
  // 코어별 포인트→가치 표 (포인트 0~20)
  const CV = cores.map((c) => Float64Array.from({ length: 21 }, (_, p) => coreLogValue(c, p)));

  // 크기 0~4 부분집합 열거
  let cap = 1 + n + (n * (n - 1)) / 2 + (n * (n - 1) * (n - 2)) / 6 + (n * (n - 1) * (n - 2) * (n - 3)) / 24;
  const sW = new Int32Array(cap), sP = new Int32Array(cap), sE = new Float64Array(cap);
  const m0 = new Int32Array(cap), m1 = new Int32Array(cap), m2 = new Int32Array(cap);
  const mem = new Int32Array(cap * 4).fill(-1);
  let S = 0;
  const bit = (j, word) => ((j >> 5) === word ? 1 << (j & 31) : 0);
  const add = (w, p, e, a, b, c, d) => {
    sW[S] = w; sP[S] = p; sE[S] = e;
    let x0 = 0, x1 = 0, x2 = 0;
    for (const j of [a, b, c, d]) if (j >= 0) { x0 |= bit(j, 0); x1 |= bit(j, 1); x2 |= bit(j, 2); }
    m0[S] = x0; m1[S] = x1; m2[S] = x2;
    mem[S * 4] = a; mem[S * 4 + 1] = b; mem[S * 4 + 2] = c; mem[S * 4 + 3] = d;
    S++;
  };
  add(0, 0, 0, -1, -1, -1, -1);
  for (let a = 0; a < n; a++) {
    const wa = W[a]; if (wa > maxBudget) continue;
    add(wa, P[a], E[a], a, -1, -1, -1);
    for (let b = a + 1; b < n; b++) {
      const wb = wa + W[b]; if (wb > maxBudget) continue;
      const pb = P[a] + P[b], eb = E[a] + E[b];
      add(wb, pb, eb, a, b, -1, -1);
      for (let c = b + 1; c < n; c++) {
        const wc = wb + W[c]; if (wc > maxBudget) continue;
        const pc = pb + P[c], ec = eb + E[c];
        add(wc, pc, ec, a, b, c, -1);
        for (let d = c + 1; d < n; d++) {
          const wd = wc + W[d]; if (wd > maxBudget) continue;
          add(wd, pc + P[d], ec + E[d], a, b, c, d);
        }
      }
    }
  }

  // 코어별 가치
  const vals = cores.map((core, k) => {
    const v = new Float64Array(S);
    const cv = CV[k];
    for (let s = 0; s < S; s++) v[s] = sW[s] > core.will ? -Infinity : cv[sP[s] > 20 ? 20 : sP[s]] + sE[s];
    return v;
  });

  let u0 = 0, u1 = 0, u2 = 0;
  const free = (s) => ((m0[s] & u0) | (m1[s] & u1) | (m2[s] & u2)) === 0;
  const take = (s) => { u0 |= m0[s]; u1 |= m1[s]; u2 |= m2[s]; };
  const drop = (s) => { u0 &= ~m0[s]; u1 &= ~m1[s]; u2 &= ~m2[s]; };

  // 하한: 코어 순서대로 겹치지 않게 최선 선택
  let lb = 0;
  for (let k = 0; k < K; k++) {
    let best = -Infinity, bs = 0;
    const v = vals[k];
    for (let s = 0; s < S; s++) if (v[s] > best && free(s)) { best = v[s]; bs = s; }
    lb += best; take(bs);
  }
  u0 = u1 = u2 = 0;
  const maxV = vals.map((v) => { let m = -Infinity; for (let s = 0; s < S; s++) if (v[s] > m) m = v[s]; return m; });
  const sumMax = maxV.reduce((t, x) => t + x, 0);

  // 하한으로 가지치기 후 내림차순 정렬. 탐색 중 캐시 효율을 위해 정렬 순서대로 마스크·가치를 복사해 둠
  const lists = vals.map((v, k) => {
    const need = lb - (sumMax - maxV[k]) - 1e-12;
    const ids = [];
    for (let s = 0; s < S; s++) if (v[s] >= need) ids.push(s);
    ids.sort((x, y) => v[y] - v[x] || x - y);
    const L = ids.length;
    const a0 = new Int32Array(L), a1 = new Int32Array(L), a2 = new Int32Array(L), av = new Float64Array(L);
    for (let i = 0; i < L; i++) { const s = ids[i]; a0[i] = m0[s]; a1[i] = m1[s]; a2[i] = m2[s]; av[i] = v[s]; }
    return { ids, a0, a1, a2, av, L };
  });
  // 바로 앞 코어와 같은 코어면 목록도 같으므로 위치가 앞 코어 선택 이상인 것만 본다 (대칭 제거)
  const sameAsPrev = sig.map((s, k) => k > 0 && s === sig[k - 1]);

  // 남은 코어 j의 상한 = 지금 비어 있는 젬만으로 만들 수 있는 최선 (남은 코어끼리의 겹침만 무시) = 목록에서 처음 나오는 안 겹치는 부분집합.
  // 계산 시간의 대부분이 이 찾기라서
  //  - 젬 g가 들어간 부분집합의 위치를 비트로 적어 두고(has[g]) 32개씩 한 번에 봄. busy[k] = k단계까지 고른 젬들의 has를 합친 것
  //  - 젬을 더 쓸수록 위치는 뒤로만 가므로 부모 단계에서 찾은 위치(from)부터 봄
  //  - 목록은 가치 내림차순이라, 가치가 minV 이하로 떨어지면 지금까지의 최선을 이길 수 없으므로 멈춤 (위치 = L, 가치 -Infinity)
  for (const l of lists) {
    l.words = (l.L + 31) >> 5;
    l.has = new Int32Array(n * l.words);
    for (let i = 0; i < l.L; i++) for (let t = 0; t < 4; t++) {
      const g = mem[l.ids[i] * 4 + t];
      if (g >= 0) l.has[g * l.words + (i >> 5)] |= 1 << (i & 31);
    }
    l.busy = Array.from({ length: K }, () => new Int32Array(l.words));
  }
  /** 코어 j의 목록에서, k단계까지 고른 젬 + 이번에 고른 부분집합 s의 젬과 안 겹치는 첫 위치 (s = 0이면 빈 부분집합) */
  const firstFree = (j, from, minV, k, s) => {
    const { av, L, words, has } = lists[j], busy = lists[j].busy[k];
    const g0 = mem[s * 4] * words, g1 = mem[s * 4 + 1] * words, g2 = mem[s * 4 + 2] * words, g3 = mem[s * 4 + 3] * words; // 없는 자리는 음수
    let skip = -1 << (from & 31);
    for (let w = from >> 5; w < words && av[Math.max(from, w << 5)] > minV; w++) {
      let b = busy[w];
      if (g0 >= 0) b |= has[g0 + w];
      if (g1 >= 0) b |= has[g1 + w];
      if (g2 >= 0) b |= has[g2 + w];
      if (g3 >= 0) b |= has[g3 + w];
      const ok = ~b & skip;
      skip = -1;
      if (ok) {
        const i = (w << 5) + 31 - Math.clz32(ok & -ok);
        return i < L && av[i] > minV ? i : L;
      }
    }
    return L;
  };
  /** k단계에서 부분집합 s를 고르고 k+1단계로 들어가기 전에, 뒤 코어들의 busy를 채움 */
  const enter = (k, s) => {
    for (let j = k + 1; j < K; j++) {
      const { words, has, busy } = lists[j], from = busy[k], to = busy[k + 1];
      to.set(from);
      for (let t = 0; t < 4; t++) { const g = mem[s * 4 + t]; if (g >= 0) for (let w = 0, o = g * words; w < words; w++) to[w] |= has[o + w]; }
    }
  };
  const valueAt = (j, i) => (i < lists[j].L ? lists[j].av[i] : -Infinity);
  const SLACK = 1e-14; // 멈추는 기준의 반올림 여유 (멈춘 뒤에도 원래 조건으로 다시 비교함)

  let bestVal = -Infinity;
  const pick = new Int32Array(K), bestPick = new Int32Array(K), pos = new Int32Array(K);
  // first[k][j]: k단계에 들어왔을 때 코어 j(≥k)의 첫 안 겹치는 위치
  const first = Array.from({ length: K + 1 }, () => new Int32Array(K));
  const dfs = (k, cur) => {
    const { a0, a1, a2, av, ids, L } = lists[k];
    const start = sameAsPrev[k] ? Math.max(pos[k - 1], first[k][k]) : first[k][k];
    if (k === K - 1) { // 마지막 코어: 처음 가능한 것이 최선
      const i = firstFree(k, start, bestVal + EPS - cur - SLACK, k, 0);
      if (i < L && cur + av[i] > bestVal + EPS) { bestVal = cur + av[i]; pick[k] = ids[i]; bestPick.set(pick); }
      return;
    }
    let R = 0; // 부모 상태 기준 상한 (s를 더 고르면 줄어들기만 함)
    for (let j = k + 1; j < K; j++) R += valueAt(j, first[k][j]);
    const next = first[k + 1];
    for (let i = start; i < L; i++) {
      const val = cur + av[i];
      if (val + R <= bestVal + EPS) return;
      if (((a0[i] & u0) | (a1[i] & u1) | (a2[i] & u2)) !== 0) continue;
      const s = ids[i];
      let rest = R; // 코어를 하나씩 확인하며 상한을 좁힘
      for (let j = k + 1; j < K && val + rest > bestVal + EPS; j++) {
        const others = rest - valueAt(j, first[k][j]);
        next[j] = firstFree(j, first[k][j], bestVal + EPS - val - others - SLACK, k, s);
        rest = others + valueAt(j, next[j]);
      }
      if (val + rest > bestVal + EPS) {
        pick[k] = s; pos[k] = i;
        enter(k, s);
        u0 |= a0[i]; u1 |= a1[i]; u2 |= a2[i];
        dfs(k + 1, val);
        u0 &= ~a0[i]; u1 &= ~a1[i]; u2 &= ~a2[i];
      }
    }
  };
  for (let j = 0; j < K; j++) first[0][j] = firstFree(j, 0, -Infinity, 0, 0);
  dfs(0, 0);

  const assign = [];
  for (let k = 0; k < K; k++) {
    const s = bestPick[k], out = [];
    for (let t = 0; t < 4; t++) { const j = mem[s * 4 + t]; if (j >= 0) out.push(cand[j]); }
    assign.push(out);
  }
  return { value: bestVal, assign };
}

/** 검증용 완전 탐색 (젬 8개 이하 권장): 각 젬을 미사용 또는 코어 k에 배정 */
export function bruteForceArrangement(cores, gems) {
  const n = gems.length, K = cores.length;
  let best = -Infinity, bestAssign = null;
  const slot = new Array(n).fill(-1);
  (function rec(i) {
    if (i === n) {
      let v = 0;
      const assign = cores.map(() => []);
      for (let j = 0; j < n; j++) if (slot[j] >= 0) assign[slot[j]].push(j);
      for (let k = 0; k < K; k++) {
        const g = assign[k];
        if (g.length > MAX_PER_CORE) return;
        const w = g.reduce((s, j) => s + gems[j].will, 0);
        if (w > cores[k].will) return;
        v += coreLogValue(cores[k], g.reduce((s, j) => s + gems[j].points, 0)) + g.reduce((s, j) => s + gems[j].eff / 100, 0);
      }
      if (v > best + 1e-15) { best = v; bestAssign = assign; }
      return;
    }
    for (let k = -1; k < K; k++) { slot[i] = k; rec(i + 1); }
  })(0);
  return { value: best, assign: bestAssign };
}

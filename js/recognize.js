// 아크 그리드 젬 목록 화면 인식 (docs/SCREEN_RECOGNITION.md)
// 입력 이미지 형식: { width, height, data: RGBA Uint8(Clamped)Array } — 브라우저 ImageData와 같음. Node 테스트에서도 사용.
//
// 순서: 화면을 1080 기준 배율로 맞춤 → 정렬 막대("의지력 순 ▲ / 포인트 순 ▼")를 찾아 목록 위치를 정함(창 이동 대응)
//      → 9줄을 읽음(숫자·효과·Lv·장착·타입) → 스크롤 막대 위치 → 여러 장을 겹침+스크롤 위치로 이어 붙임
// 주의: 목록에는 같은 계열의 '다른 코어에 장착된 젬'이 나오지 않음 (선택한 코어에 장착된 젬 + 미장착 젬만)
//       장착 젬 24개는 공식 API에서 받으므로 화면의 장착 줄은 대조에만 씀 (web/js/model.js mergeScan)

// ---- 기준 좌표 (1920×1080, 정렬 막대 왼쪽 위 = 원점) ----
// 2부(2026-12-23) 이후 화면. 실측: screenshot/part2 젬 탭 6장, 막대 왼쪽 위 (1265, 361)
export const GEO = {
  anchor: { w: 428, h: 32 },
  row0: 53, pitch: 65, line2: 29,     // 첫 줄 숫자 윗변(원점 기준), 줄 간격, 둘째 줄 오프셋
  digitX: 67, digitW: 24,             // 숫자 탐색 영역
  bandX: 128, bandW: 185,             // 효과 줄 (이름 + Lv), 해제 버튼 장식 앞까지
  btnX: 328, btnW: 60, btnTint: 45,   // 해제 버튼. 2부부터 푸른빛이 강함(파랑−빨강 24~37)
  glyphX: 18, glyphDy: 5, glyphS: 26, // 타입 문양 (줄 윗변 기준)
  iconX: 2, iconW: 52,                // 아이콘 전체 (계열 색 판별)
  helmX: 34, helmY: 26, helmW: 23, helmH: 22, // 노란 투구(다른 프리셋에서 쓰는 젬) 표시 자리: 아이콘 오른쪽 아래
  thumbX: 421, thumbW: 7, trackTop: 51, trackBottom: 596, // 스크롤 막대 (원점 기준 y)
  thumbRange: 485,                    // 손잡이 이동 범위: 맨 위 51 ~ 맨 아래 536 (실측 2026-12-31)
  rows: 9,
};
/** 2부 이전 화면. 사이트에서는 안 쓰고 옛 캡처로 만든 견본·테스트에만 씀 */
export const GEO_PART1 = {
  anchor: { w: 428, h: 32 },          // 정렬 막대 두 칸 영역 (기준 화면 x 1272~1700, y 268~300)
  row0: 56, pitch: 63, line2: 28,     // 첫 줄 숫자 윗변(원점 기준), 줄 간격, 둘째 줄 오프셋
  digitX: 64, digitW: 24,             // 숫자 탐색 영역
  bandX: 126, bandW: 242,             // 효과 줄 (이름 + Lv)
  btnX: 328, btnW: 60, btnTint: 25,   // 해제 버튼
  glyphX: 16, glyphDy: 6, glyphS: 26, // 타입 문양 (줄 윗변 기준)
  iconX: 2, iconW: 52,                // 아이콘 전체 (계열 색 판별)
  thumbX: 416, thumbW: 11, trackTop: 59, trackBottom: 594, thumbRange: 475, // 스크롤 막대 (원점 기준 y)
  rows: 9,
};
const LINE_H = 17;

export const GEM_TYPES = {
  안정: { family: '질서', baseWill: 8, pool: ['공격력', '추가피해', '아군피해강화', '낙인력'] },
  견고: { family: '질서', baseWill: 9, pool: ['공격력', '보스피해', '아군피해강화', '아군공격강화'] },
  불변: { family: '질서', baseWill: 10, pool: ['추가피해', '보스피해', '낙인력', '아군공격강화'] },
  침식: { family: '혼돈', baseWill: 8, pool: ['공격력', '추가피해', '아군피해강화', '낙인력'] },
  왜곡: { family: '혼돈', baseWill: 9, pool: ['공격력', '보스피해', '아군피해강화', '아군공격강화'] },
  붕괴: { family: '혼돈', baseWill: 10, pool: ['추가피해', '보스피해', '낙인력', '아군공격강화'] },
};

// ---- 픽셀 특징 ----
const clip01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const px = (img, x, y) => { const i = (y * img.width + x) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2]]; };
const whiteL = (r, g, b) => clip01((Math.min(r, g, b) - 60) / 150);
// 노란 글씨(Lv): 노란 기가 있는 픽셀만 남기고 밝기로 세기를 매김 (가는 획이 약해지지 않게)
const yellowL = (r, g, b) => (Math.min(r, g) - b > 30 ? clip01(((r + g) / 2 - 70) / 110) : 0);
const glyphL = (r, g, b) => clip01((Math.min(r, g, b) - 150) / 80);

/**
 * 숫자용 흰 글씨 세기: 배경이 밝은 줄(고대 젬의 크림색 배경, 최소 채널 약 100)은 배경만큼 기준을 올림.
 * 어두운 배경(중앙값 48 이하)에서는 whiteL과 똑같음
 */
function digitField(img, x0, y0, w, h) {
  const v = [];
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) if (x >= 0 && y >= 0 && x < img.width && y < img.height) v.push(Math.min(...px(img, x, y)));
  v.sort((a, b) => a - b);
  const lo = Math.min(160, Math.max(60, (v[v.length >> 1] ?? 0) + 12));
  return field(img, x0, y0, w, h, (r, g, b) => clip01((Math.min(r, g, b) - lo) / (210 - lo)));
}
function field(img, x0, y0, w, h, fn) {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const X = x0 + x, Y = y0 + y;
    if (X < 0 || Y < 0 || X >= img.width || Y >= img.height) continue;
    const [r, g, b] = px(img, X, Y);
    out[y * w + x] = fn(r, g, b);
  }
  return { w, h, d: out };
}
const colMax = (f, c) => { let m = 0; for (let y = 0; y < f.h; y++) m = Math.max(m, f.d[y * f.w + c]); return m; };
function sub(f, x0, w) { // 가로 [x0, x0+w) 잘라내기 (넘치면 0)
  const out = new Float32Array(w * f.h);
  for (let y = 0; y < f.h; y++) for (let x = 0; x < w; x++) { const X = x0 + x; if (X >= 0 && X < f.w) out[y * w + x] = f.d[y * f.w + X]; }
  return { w, h: f.h, d: out };
}

/** 잉크(값>0.4)가 시작하는 위·왼쪽 모서리에 맞춰 w×h로 잘라냄 (줄마다 1px씩 다른 세로 위치 보정) */
function inkBox(f, w, h) {
  let top = -1, left = -1;
  for (let y = 0; y < f.h && top < 0; y++) for (let x = 0; x < f.w; x++) if (f.d[y * f.w + x] > 0.4) { top = y; break; }
  for (let x = 0; x < f.w && left < 0; x++) for (let y = 0; y < f.h; y++) if (f.d[y * f.w + x] > 0.4) { left = x; break; }
  const out = new Float32Array(w * h);
  if (top >= 0) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const Y = top + y, X = left + x;
    if (Y < f.h && X < f.w) out[y * w + x] = f.d[Y * f.w + X];
  }
  return { w, h, d: out };
}

// ---- 배율 맞추기 ----
/** 화면 전체 캡처 기준 UI 배율 (docs: min(높이, 너비×9/16)/1080) */
export const uiScale = (w, h) => Math.min(h, (w * 9) / 16) / 1080;
/** 배율 s인 이미지를 기준(1080) 크기로 다시 그림 (양선형) */
export function rescale(img, s) {
  if (Math.abs(s - 1) < 0.005) return img;
  const W = Math.round(img.width / s), H = Math.round(img.height / s);
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    const sy = Math.min(img.height - 1.001, Math.max(0, (y + 0.5) * s - 0.5)), y0 = Math.floor(sy), fy = sy - y0;
    for (let x = 0; x < W; x++) {
      const sx = Math.min(img.width - 1.001, Math.max(0, (x + 0.5) * s - 0.5)), x0 = Math.floor(sx), fx = sx - x0;
      const i00 = (y0 * img.width + x0) * 4, i01 = i00 + 4, i10 = i00 + img.width * 4, i11 = i10 + 4, o = (y * W + x) * 4;
      for (let c = 0; c < 3; c++) {
        data[o + c] = (img.data[i00 + c] * (1 - fx) + img.data[i01 + c] * fx) * (1 - fy) + (img.data[i10 + c] * (1 - fx) + img.data[i11 + c] * fx) * fy;
      }
      data[o + 3] = 255;
    }
  }
  return { width: W, height: H, data };
}

// ---- 기준 표식(정렬 막대) 찾기 ----
function grayDown(img, k) { // k배 축소 흑백
  const W = Math.floor(img.width / k), H = Math.floor(img.height / k), out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let s = 0;
    for (let dy = 0; dy < k; dy++) for (let dx = 0; dx < k; dx++) { const [r, g, b] = px(img, x * k + dx, y * k + dy); s += (r + g + b) / 3; }
    out[y * W + x] = s / (k * k);
  }
  return { w: W, h: H, d: out };
}
/** 템플릿 대조 (평균 절대차, 밝기 그대로). 반환 { x, y, score } — score 낮을수록 일치. 기본 방식 */
function matchTemplate(G, T, x0 = 0, y0 = 0, x1 = G.w - T.w, y1 = G.h - T.h, step = 1) {
  let best = { x: 0, y: 0, score: Infinity };
  const tn = T.w * T.h;
  for (let y = Math.max(0, y0); y <= Math.min(y1, G.h - T.h); y += step) {
    for (let x = Math.max(0, x0); x <= Math.min(x1, G.w - T.w); x += step) {
      let s = 0;
      for (let ty = 0; ty < T.h && s < best.score * tn; ty++) {
        const gi = (y + ty) * G.w + x, ti = ty * T.w;
        for (let tx = 0; tx < T.w; tx++) s += Math.abs(G.d[gi + tx] - T.d[ti + tx]);
      }
      if (s / tn < best.score) best = { x, y, score: s / tn };
    }
  }
  return best;
}
/**
 * 템플릿 대조 — 밝기·대비를 맞춘 뒤 모양만 비교. **기본 방식으로 못 찾았을 때만** 씀 (readFrame).
 * 창마다 평균을 빼고 표준편차로 나눈 값끼리 평균 절대차. 점수는 템플릿 표준편차를 곱해 기본 방식과 같은 단위.
 * 대비가 낮은 엉뚱한 무늬도 '모양'만 비슷하면 맞을 수 있어서, 찾은 뒤 밝기를 되돌려 기본 방식으로 한 번 더 확인함.
 */
function matchTemplateNorm(G, T, x0 = 0, y0 = 0, x1 = G.w - T.w, y1 = G.h - T.h) {
  const tn = T.w * T.h;
  if (!T.n) { // 템플릿 정규화 (한 번만)
    let m = 0; for (let i = 0; i < tn; i++) m += T.d[i]; m /= tn;
    let v = 0; for (let i = 0; i < tn; i++) v += (T.d[i] - m) ** 2;
    const sd = Math.sqrt(v / tn) || 1;
    T.n = Float32Array.from(T.d, (t) => (t - m) / sd); T.mean = m; T.sd = sd;
  }
  // 창 평균·표준편차를 빠르게 구하려고 적분 영상(합, 제곱합)
  const W1 = G.w + 1, S = new Float64Array(W1 * (G.h + 1)), Q = new Float64Array(W1 * (G.h + 1));
  for (let y = 0; y < G.h; y++) {
    let rs = 0, rq = 0;
    for (let x = 0; x < G.w; x++) {
      const v = G.d[y * G.w + x]; rs += v; rq += v * v;
      S[(y + 1) * W1 + x + 1] = S[y * W1 + x + 1] + rs; Q[(y + 1) * W1 + x + 1] = Q[y * W1 + x + 1] + rq;
    }
  }
  const box = (A, x, y) => A[(y + T.h) * W1 + x + T.w] - A[y * W1 + x + T.w] - A[(y + T.h) * W1 + x] + A[y * W1 + x];
  let best = { x: 0, y: 0, score: Infinity }, bestN = Infinity;
  for (let y = Math.max(0, y0); y <= Math.min(y1, G.h - T.h); y++) {
    for (let x = Math.max(0, x0); x <= Math.min(x1, G.w - T.w); x++) {
      const m = box(S, x, y) / tn, sd = Math.sqrt(Math.max(0, box(Q, x, y) / tn - m * m));
      if (sd < 2) continue; // 거의 단색인 곳은 건너뜀 (정규화하면 잡음만 커짐)
      const inv = 1 / sd, lim = bestN * tn;
      let s = 0;
      for (let ty = 0; ty < T.h && s < lim; ty++) {
        const gi = (y + ty) * G.w + x, ti = ty * T.w;
        for (let tx = 0; tx < T.w; tx++) s += Math.abs((G.d[gi + tx] - m) * inv - T.n[ti + tx]);
      }
      if (s / tn < bestN) { bestN = s / tn; best = { x, y, score: bestN * T.sd }; }
    }
  }
  return best;
}
/** 기준 크기 이미지에서 정렬 막대 위치 찾기 (거친 탐색 → 정밀 보정). norm = 밝기 맞춘 비교 */
export function findAnchor(img, T, norm = false) {
  const mt = norm ? matchTemplateNorm : matchTemplate;
  const k = T.anchorQ.k;
  const G = grayDown(img, k);
  const coarse = mt(G, T.anchorQ);
  const G1 = grayDown(img, 1);
  return mt(G1, T.anchorF, coarse.x * k - k * 2, coarse.y * k - k * 2, coarse.x * k + k * 2, coarse.y * k + k * 2);
}

/**
 * 화면 밝기 추정 (찾은 정렬 막대 위치에서). 화면 ≈ gain × 기준 + bias, meanDiff = 막대 평균 밝기 − 기준 평균.
 * 4배 축소(anchorQ)끼리 비교: 해상도를 맞추며 생기는 흐림은 대비를 낮춰 '어두워졌다'로 오인되는데(원본 크기 비교 시 gain 0.74~0.93),
 * 축소하면 흐림 영향이 거의 사라짐(정상 화면 26가지 해상도에서 gain 0.91~1.07). 평균 밝기는 흐림과 무관.
 */
export function estimateBrightness(img, T, ax, ay) {
  const Q = T.anchorQ, k = Q.k, n = Q.w * Q.h;
  ax -= Q.ox; ay -= Q.oy; // 축소 견본은 k의 배수 위치에서 떴으므로 막대 왼쪽 위와의 차이만큼 맞춤 (1px만 어긋나도 gain이 0.6 → 0.49로 틀어짐)
  let mx = 0, my = 0;
  const ys = new Float32Array(n);
  for (let y = 0; y < Q.h; y++) for (let x = 0; x < Q.w; x++) {
    let s = 0;
    for (let dy = 0; dy < k; dy++) for (let dx = 0; dx < k; dx++) {
      const X = ax + x * k + dx, Y = ay + y * k + dy;
      if (X >= 0 && Y >= 0 && X < img.width && Y < img.height) { const [r, g, b] = px(img, X, Y); s += (r + g + b) / 3; }
    }
    ys[y * Q.w + x] = s / (k * k); my += ys[y * Q.w + x]; mx += Q.d[y * Q.w + x];
  }
  mx /= n; my /= n;
  let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) { sxy += (Q.d[i] - mx) * (ys[i] - my); sxx += (Q.d[i] - mx) ** 2; }
  const gain = sxx > 0 ? sxy / sxx : 1;
  return { gain, bias: my - gain * mx, meanDiff: my - mx };
}
/**
 * 밝기가 기준과 확실히 다를 때만 화면 전체를 기준 밝기로 되돌림.
 * 기준: 막대 평균 밝기 차이 3 초과. 실측 — 정상 캡처 98장(모든 해상도) −0.8~+1.5, 밝기 10%만 바꿔도 ±5.5 이상, 실제 문의 화면 −18.8.
 * → 정상 화면은 보정하지 않으므로 예전과 결과가 똑같음.
 */
export const BRIGHTNESS_TRIGGER = 3;
export function normalizeBrightness(img, est, force = false) {
  const { gain, bias, meanDiff } = est;
  if ((!force && Math.abs(meanDiff) <= BRIGHTNESS_TRIGGER) || !(gain > 0.2 && gain < 5)) return img;
  const data = new Uint8ClampedArray(img.data.length), inv = 1 / gain;
  for (let i = 0; i < data.length; i += 4) {
    data[i] = (img.data[i] - bias) * inv; data[i + 1] = (img.data[i + 1] - bias) * inv; data[i + 2] = (img.data[i + 2] - bias) * inv; data[i + 3] = 255;
  }
  return { width: img.width, height: img.height, data };
}

/** 직전 위치 hint {x,y} 주변 ±r px만 대조 */
export function findAnchorNear(img, T, hint, r = 4) {
  const x0 = hint.x - r, y0 = hint.y - r, w = T.anchorF.w + 2 * r, h = T.anchorF.h + 2 * r;
  if (x0 < 0 || y0 < 0 || x0 + w > img.width || y0 + h > img.height) return null;
  const G = { w, h, d: new Float32Array(w * h) };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [R, Gr, B] = px(img, x0 + x, y0 + y); G.d[y * w + x] = (R + Gr + B) / 3; }
  const m = matchTemplate(G, T.anchorF);
  return { x: m.x + x0, y: m.y + y0, score: m.score };
}

// ---- 한 줄 특징 추출 (템플릿 생성과 인식이 같은 함수를 씀) ----
export function rowFeatures(img, ax, ay, r, geo = GEO) {
  const top = ay + geo.row0 + geo.pitch * r;
  const f = { r };
  for (const [li, dy] of [[0, 0], [1, geo.line2]]) {
    const y0 = top + dy - 3;
    const dg = digitField(img, ax + geo.digitX, y0, geo.digitW, LINE_H);
    let c0 = -1;
    for (let c = 0; c < dg.w; c++) if (colMax(dg, c) > 0.4) { c0 = c; break; }
    f[`d${li}`] = c0 < 0 ? null : sub(dg, c0, 10);
    const bw = field(img, ax + geo.bandX, y0, geo.bandW, LINE_H, whiteL);
    const by = field(img, ax + geo.bandX, y0, geo.bandW, LINE_H, yellowL);
    const yc = []; for (let c = 0; c < by.w; c++) if (colMax(by, c) > 0.45) yc.push(c);
    if (!yc.length) { f[`n${li}`] = null; f[`l${li}`] = null; continue; }
    const runs = []; let s = yc[0], p = yc[0];
    for (const c of yc.slice(1)) { if (c > p + 2) { runs.push([s, p]); s = c; } p = c; }
    runs.push([s, p]);
    f[`l${li}`] = inkBox(sub(by, runs[runs.length - 1][0], 9), 9, 12);
    const nameEnd = runs[0][0] - 2;
    let n0 = -1; for (let c = 0; c < nameEnd; c++) if (colMax(bw, c) > 0.4) { n0 = c; break; }
    f[`n${li}`] = n0 < 0 ? null : sub(sub(bw, 0, nameEnd), n0, 120);
  }
  // 해제 버튼(회색 상자) 비율. 마우스를 올린 줄은 배경 전체가 밝아지므로(42 → 57) 버튼 왼쪽 빈 배경보다 확실히 밝은 픽셀만 셈
  const bgs = [];
  for (let y = top + 4; y < top + 30; y += 3) for (let x = ax + 300; x < ax + 314; x += 3) { const [R, G, B] = px(img, x, y); bgs.push((R + G + B) / 3); }
  bgs.sort((a, b) => a - b);
  const btnLo = Math.max(55, bgs[bgs.length >> 1] + 10);
  let gray = 0, n = 0;
  for (let y = top + 4; y < top + 30; y++) for (let x = ax + geo.btnX; x < ax + geo.btnX + geo.btnW; x++) {
    const [R, G, B] = px(img, x, y); const m = (R + G + B) / 3;
    if (Math.abs(R - B) < geo.btnTint && m > btnLo && m < 140) gray++; n++;
  }
  f.btn = gray / n;
  f.glyph = field(img, ax + geo.glyphX, top + geo.glyphDy, geo.glyphS, geo.glyphS, glyphL);
  // 아이콘 색: 파랑이 더 세면 혼돈
  let rs = 0, bs = 0;
  for (let y = top + 2; y < top + 32; y++) for (let x = ax + geo.iconX + 8; x < ax + geo.iconX + 38; x++) { const [R, , B] = px(img, x, y); rs += R; bs += B; }
  f.family = bs > rs ? '혼돈' : '질서';
  // 노란 투구: 아이콘 배경(고대·유물의 갈색 포함)에는 없는 진한 노랑의 비율. 실측 있음 0.27~0.30, 없음 0.00 (171줄)
  f.helmet = 0;
  if (geo.helmX != null) {
    let y1 = 0;
    for (let y = top + geo.helmY; y < top + geo.helmY + geo.helmH; y++) for (let x = ax + geo.helmX; x < ax + geo.helmX + geo.helmW; x++) {
      if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue;
      const [R, G, B] = px(img, x, y); if (Math.min(R, G) - B > 130) y1++;
    }
    f.helmet = y1 / (geo.helmW * geo.helmH);
  }
  return f;
}

/** 스크롤 막대 손잡이 윗변 (원점 기준 y). 막대가 없으면 null */
export function thumbTop(img, ax, ay, geo = GEO) {
  const x0 = ax + geo.thumbX;
  let run = 0, start = -1;
  for (let y = ay + geo.trackTop - 2; y < ay + geo.trackBottom + 14; y++) {
    let s = 0; for (let x = x0; x < x0 + geo.thumbW; x++) { const [r, g, b] = px(img, x, y); s += (r + g + b) / 3; }
    if (s / geo.thumbW > 60) { if (run === 0) start = y; run++; if (run >= 30) return start - ay; } else run = 0;
  }
  return null;
}

// ---- 분류 ----
/** 평균 절대차. 글자 렌더링이 1px씩 어긋나는 경우가 있어 가로·세로 ±1px 이동 중 최소값을 씀 */
export function shiftDist(f, e) {
  let best = Infinity;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    let s = 0;
    for (let y = 0; y < e.h; y++) {
      const fy = y + dy;
      for (let x = 0; x < e.w; x++) {
        const fx = x + dx;
        const v = fy >= 0 && fy < f.h && fx >= 0 && fx < f.w ? f.d[fy * f.w + fx] : 0;
        s += Math.abs(v - e.d[y * e.w + x]);
      }
    }
    if (s < best) best = s;
  }
  return best / (e.w * e.h);
}
/** 가장 가까운 견본. 반환 { label, d, margin(2등 다른 라벨과의 차) } */
export function nearest(feat, exemplars, allowed) {
  let best = null, second = null;
  for (const e of exemplars) {
    if (allowed && !allowed.includes(e.label)) continue;
    const d = shiftDist(feat, e);
    if (!best || d < best.d) { if (best && best.label !== e.label) second = best; best = { label: e.label, d }; }
    else if (e.label !== best.label && (!second || d < second.d)) second = { label: e.label, d };
  }
  return best ? { label: best.label, d: best.d, margin: second ? second.d - best.d : 1 } : null;
}

/**
 * Lv 3과 5는 렌더링에 따라 견본 거리만으로 헷갈림(실측: 다른 캐릭터 화면에서 5→3 오인식 22건 중 7건은 경고도 없었음).
 * 5에만 있는 '위쪽 왼쪽 세로획'으로 다시 판정하고, 견본 판정과 다르면 획 판정을 따르며 경고를 남김.
 * f: inkBox로 위·왼쪽을 맞춘 Lv 특징(9×12)
 */
function checkLv35(f, label, warn) {
  if (label !== 3 && label !== 5) return label;
  let bottom = 0;
  for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x++) if (f.d[y * f.w + x] > 0.45) bottom = y;
  const yq = Math.max(2, Math.round(bottom * 0.3));
  let left = 0;
  for (let y = yq - 1; y <= yq + 1; y++) for (let x = 0; x < 2; x++) left = Math.max(left, f.d[y * f.w + x] ?? 0);
  const byStroke = left > 0.45 ? 5 : 3;
  if (byStroke !== label && !warn.includes('Lv 확인 필요')) warn.push('Lv 확인 필요');
  return byStroke;
}

/** 줄 특징 → 젬. 확신이 낮은 항목은 warn에 적음 */
export function classifyRow(f, T, scale = 1, tol = 1) {
  if (!f.d0 || !f.d1 || !f.n0 || !f.n1 || !f.l0 || !f.l1) return null; // 빈 줄
  const warn = [];
  // 1080이 아닌 화면은 배율을 맞추며 흐려져 거리가 커짐(실측 10~20배) → 거리 기준을 늘리고, 2등과의 차이를 거리에 비례해 봄
  const loose = (Math.abs(scale - 1) < 0.01 ? 1 : 12) * tol; // tol: 사용자가 고르는 허용 오차 (엄격 0.7 / 보통 1 / 느슨 1.6)
  const pick = (feat, list, what, allowed) => {
    const r = nearest(feat, list, allowed);
    if (!r) { warn.push(`${what} 인식 불가`); return null; }
    if (r.d > T.thr[what] * loose || r.margin < Math.max(T.thr.margin, 0.15 * r.d) / tol) warn.push(`${what} 확인 필요`);
    return r.label;
  };
  const will = pick(f.d0, T.digit, '숫자'), points = pick(f.d1, T.digit, '숫자');
  const e1 = pick(f.n0, T.name, '효과'), e2 = pick(f.n1, T.name, '효과');
  const l1 = checkLv35(f.l0, pick(f.l0, T.lv, 'Lv'), warn), l2 = checkLv35(f.l1, pick(f.l1, T.lv, 'Lv'), warn);
  // 타입: 계열·효과·의지력으로 후보를 줄이고, 후보가 여럿이면 문양으로 고름
  const cands = Object.entries(GEM_TYPES).filter(([, t]) => t.family === f.family && t.pool.includes(e1) && t.pool.includes(e2) && will >= t.baseWill - 5 && will <= t.baseWill - 1).map(([k]) => k);
  let type = null;
  if (cands.length === 1) type = cands[0];
  else if (cands.length > 1) {
    const withTpl = cands.filter((c) => T.glyph.some((g) => g.label === c));
    const g = withTpl.length ? nearest(f.glyph, T.glyph, withTpl) : null;
    type = g ? g.label : cands[0];
    // 견본 없는 타입(예: 불변)이 후보에 있으면, 문양이 견본과 충분히 가까울 때만 확신
    if (!g || (withTpl.length < cands.length && g.d > T.thr.문양 * loose) || g.margin < T.thr.margin) warn.push('타입 확인 필요');
  } else warn.push('타입 판별 불가(효과·의지력 조합이 맞는 타입 없음)');
  return { type, family: f.family, will, points, e1, l1, e2, l2, equipped: f.btn > 0.15, otherPreset: f.helmet > 0.12, warn }; // 해제 버튼 있는 줄 0.27~0.56, 없는 줄 0.00~0.01 (감마가 바뀐 화면 포함 실측) → 가운데 0.15
}

/** 이미지 한 장 → { ok, anchor, scale, thumb, family, rows } */
export function readFrame(raw, T, opts = {}) {
  // opts.scale: 화면 일부만 잘라 넣을 때 등 배율을 직접 지정
  const scale = opts.scale ?? uiScale(raw.width, raw.height);
  const img = rescale(raw, scale);
  // 직전 화면의 기준 위치 근처를 먼저 봄 (창을 옮기지 않았다면 전체 탐색을 건너뛰어 빠름)
  let anchor = opts.hint ? findAnchorNear(img, T, opts.hint) : null;
  if (!anchor || anchor.score > T.thr.anchor) anchor = findAnchor(img, T);
  const tol = opts.tol ?? 1, lim = T.thr.anchor * tol;
  let brightness = null, img2 = img;
  if (anchor.score <= lim) {
    // 기본 방식으로 찾음: 막대 평균 밝기가 기준과 확실히 다를 때만 밝기를 되돌려 글자·문양을 읽음 (정상 화면은 보정 없음)
    brightness = estimateBrightness(img, T, anchor.x, anchor.y);
    img2 = normalizeBrightness(img, brightness);
  } else {
    // 못 찾음 → 화면이 어둡거나 밝게 잡혔을 수 있으니 밝기를 맞춰 한 번 더 찾음 (2026-11-29 실제 문의: 약 35% 어두운 화면)
    // 엉뚱한 화면을 젬 목록으로 오인하지 않게: 찾은 곳의 밝기를 기준으로 되돌린 뒤 기본 방식으로 다시 대조해 통과해야만 인정
    const cand = findAnchor(img, T, true);
    if (cand.score <= lim) {
      const est = estimateBrightness(img, T, cand.x, cand.y);
      if (est.gain > 0.4 && est.gain < 2.5) {
        const fixed = normalizeBrightness(img, est, true);
        const check = findAnchorNear(fixed, T, cand, 1);
        if (check && check.score <= lim) { anchor = check; brightness = est; img2 = fixed; }
      }
    }
    if (img2 === img) return { ok: false, reason: '젬 목록을 찾지 못함 (아크 그리드 → 젬 탭이 보이는지 확인)', anchor, scale };
  }
  const corrected = img2 !== img;
  const rows = [];
  for (let r = 0; r < GEO.rows; r++) {
    const g = classifyRow(rowFeatures(img2, anchor.x, anchor.y, r), T, scale, tol);
    if (g) rows.push(g);
  }
  const fam = rows.length ? (rows.filter((g) => g.family === '혼돈').length > rows.length / 2 ? '혼돈' : '질서') : null;
  return { ok: true, anchor, scale, thumb: thumbTop(img2, anchor.x, anchor.y), family: fam, rows, brightness: { ...brightness, corrected } };
}

// ---- 템플릿 (scripts/build-rec-templates.js가 만든 압축 데이터 → 사용 형태) ----
function b64ToBytes(s) {
  if (typeof atob === 'function') { const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
  return Uint8Array.from(Buffer.from(s, 'base64'));
}
const unpack = (e) => { const b = b64ToBytes(e.b64); const d = new Float32Array(b.length); for (let i = 0; i < b.length; i++) d[i] = b[i] / 255; return { label: e.label, w: e.w, h: e.h, d }; };
export function prepareTemplates(raw) {
  const anchorF = unpack(raw.anchorF);
  for (let i = 0; i < anchorF.d.length; i++) anchorF.d[i] *= 255;
  const anchorQ = unpack(raw.anchorQ);
  for (let i = 0; i < anchorQ.d.length; i++) anchorQ.d[i] *= 255;
  anchorQ.k = raw.anchorQ.k; anchorQ.ox = raw.anchorQ.ox ?? 0; anchorQ.oy = raw.anchorQ.oy ?? 0;
  return { anchorF, anchorQ, digit: raw.digit.map(unpack), lv: raw.lv.map(unpack), name: raw.name.map(unpack), glyph: raw.glyph.map(unpack), thr: raw.thr };
}

// ---- 여러 장 이어 붙이기 ----
const rowKey = (g) => `${g.type}|${g.will}|${g.points}|${g.e1}${g.l1}|${g.e2}${g.l2}|${g.equipped ? 1 : 0}`;

/**
 * 같은 스크롤 위치(손잡이 ±1px)에서 찍힌 화면들을 줄마다 다수결로 하나로 합침.
 * 마우스를 올린 줄이 밝아지거나 스크롤 중간에 찍혀 한 장만 다르게 읽힌 줄을 걸러 냄.
 */
function consensus(group) {
  const len = Math.max(...group.map((f) => f.rows.length));
  const rows = [];
  for (let r = 0; r < len; r++) {
    const votes = new Map();
    for (const f of group) {
      const g = f.rows[r]; if (!g) continue;
      const k = rowKey(g), v = votes.get(k) ?? { n: 0, clean: null, any: g };
      v.n++; if (!g.warn.length && !v.clean) v.clean = g;
      votes.set(k, v);
    }
    const sorted = [...votes.values()].sort((a, b) => b.n - a.n || (b.clean ? 1 : 0) - (a.clean ? 1 : 0));
    const top = sorted[0];
    const g = { ...(top.clean ?? top.any), warn: [...(top.clean ?? top.any).warn] };
    if (sorted.length > 1 && sorted[1].n * 2 >= top.n && !g.warn.includes('화면마다 다르게 읽힘')) g.warn.push('화면마다 다르게 읽힘');
    rows.push(g);
  }
  return rows;
}

/**
 * 같은 계열 화면들을 '목록 안의 위치'로 이어 붙임 (화면 순서·스크롤 방향과 무관 → 위아래로 여러 번 스크롤해도 중복 없음).
 *
 * 목록 구조: 맨 위에 '선택한 코어'의 장착 젬 e개(0~4, 해제 버튼 있음) + 아래에 미장착 젬 U개(어느 코어를 골라도 같은 순서).
 * 다른 코어에 장착된 젬은 목록에 안 나옴 → 코어를 바꾸면 e와 전체 길이(U+e)가 달라짐. 모든 젬을 해제한 프리셋이면 e=0.
 * 화면의 첫 줄 위치 = (손잡이 위치 − 맨 위) / 한 줄 픽셀, 한 줄 픽셀 = GEO.thumbRange / (U+e − 9).
 * U 후보마다, 화면마다 가능한 e(줄 경계에서 1.5px 안 + 맨 위 장착 줄 수가 맞는 것) 중 이미 놓인 내용과 가장 맞는 e를 골라 놓고,
 * (겹친 칸 내용이 다른 수×3 + 못 본 칸 수)가 가장 적은 U를 고름. e는 맨 위 화면에서 본 값들로 제한(맨 위를 못 봤으면 0~4).
 * 반환 { rows(장착 젬 묶음들 + 미장착 U줄), sets(장착 젬 묶음들), rest(미장착 줄), total, gaps:[{after, missing, from, to}], consistent, conflicts, equippedSets }
 */
export function stitch(frames) {
  const fs = frames.filter((f) => f.ok && f.rows.length);
  if (!fs.length) return { rows: [], sets: [], rest: [], total: 0, gaps: [], consistent: true, conflicts: 0, equippedSets: 0 };
  const withT = fs.filter((f) => f.thumb != null);
  if (!withT.length) { // 스크롤 막대 없음 = 9줄 이하 한 화면
    const heads = new Map(), tails = [];
    for (const f of fs) {
      let q = 0; while (q < f.rows.length && f.rows[q].equipped) q++;
      if (q) heads.set(f.rows.slice(0, q).map(rowKey).sort().join(','), f.rows.slice(0, q));
      tails.push({ rows: f.rows.slice(q) });
    }
    const sets = [...heads.values()], rest = consensus(tails), rows = [...sets.flat(), ...rest];
    return { rows, sets, rest, total: rows.length, gaps: [], consistent: true, conflicts: 0, equippedSets: sets.length };
  }
  // 손잡이 위치(±1px)와 내용(9줄 중 7줄 이상 같음)으로 묶고 묶음마다 다수결
  const sorted = withT.slice().sort((a, b) => a.thumb - b.thumb);
  const groups = [];
  const similar = (A, B) => { let n = 0; const m = Math.min(A.length, B.length); for (let j = 0; j < m; j++) if (rowKey(A[j]) === rowKey(B[j])) n++; return n >= Math.max(1, m - 2) && A.length === B.length; };
  for (const f of sorted) {
    const g = groups.find((x) => Math.abs(f.thumb - x.frames[0].thumb) <= 1 && similar(x.frames[0].rows, f.rows));
    if (g) g.frames.push(f); else groups.push({ frames: [f] });
  }
  for (const g of groups) {
    const ts = g.frames.map((f) => f.thumb).sort((a, b) => a - b);
    g.off = ts[ts.length >> 1] - GEO.trackTop;
    g.rows = consensus(g.frames);
    g.keys = g.rows.map(rowKey);
    g.q = 0; while (g.q < g.rows.length && g.rows[g.q].equipped) g.q++; // 맨 위부터 이어지는 장착 줄 수
  }
  // 맨 위 화면에서 본 e 값들 (못 봤으면 0~4 모두 허용)
  const tops = groups.filter((g) => g.off <= 1);
  const eAllowed = tops.length ? [...new Set(tops.map((g) => g.q))] : [0, 1, 2, 3, 4];
  const maxLen = Math.max(...groups.map((g) => g.rows.length));

  const place = (U) => {
    const cand = groups.map((g) => {
      const out = [];
      for (const e of eAllowed) {
        const N = U + e; if (N <= 9 || N < g.rows.length) continue;
        const p = GEO.thumbRange / (N - 9), start = Math.round(g.off / p), err = Math.abs(g.off - start * p);
        if (err > Math.min(1.5, 0.3 * p) || start + g.rows.length > N) continue;
        if (start < e ? g.q !== e - start : start === 0 && g.q > 0) continue; // 맨 위에 보이는 장착 줄 수가 맞아야 함 (아래쪽 화면은 장착 표시 오인식에 흔들리지 않게 보지 않음)
        out.push({ e, start, mis: (err / p) ** 2 });
      }
      return out;
    });
    if (cand.some((c) => !c.length)) return null;
    const cells = new Map(); // U 안의 위치 → Map(내용 → 표 수)
    const add = (g, c, sign = 1) => g.keys.forEach((k, j) => {
      const u = c.start + j - c.e; if (u < 0) return; // 장착 줄은 따로
      const m = cells.get(u) ?? new Map(); m.set(k, (m.get(k) ?? 0) + sign); cells.set(u, m);
    });
    const clash = (g, c) => g.keys.reduce((n, k, j) => { const u = c.start + j - c.e; if (u < 0) return n; const m = cells.get(u); if (!m) return n; const tot = [...m.values()].reduce((a, b) => a + b, 0); return n + tot - (m.get(k) ?? 0); }, 0);
    const order = groups.map((g, i) => i).sort((a, b) => cand[a].length - cand[b].length || groups[b].frames.length - groups[a].frames.length);
    const pick = new Array(groups.length); let mis = 0;
    for (const i of order) {
      let best = null;
      for (const c of cand[i]) { const x = clash(groups[i], c) * 10 + c.mis; if (!best || x < best.x) best = { c, x }; }
      pick[i] = best.c; mis += best.c.mis; add(groups[i], best.c);
    }
    let conflicts = 0;
    for (const m of cells.values()) { const tot = [...m.values()].reduce((a, b) => a + b, 0); conflicts += tot - Math.max(...m.values()); }
    const uncovered = U - [...cells.keys()].filter((u) => u < U).length;
    return { U, pick, conflicts, uncovered, score: (conflicts * 3 + uncovered) * 1000 + mis };
  };
  let best = null;
  for (let U = Math.max(1, maxLen - 4); U <= 200; U++) { const r = place(U); if (r && (!best || r.score < best.score)) best = r; }
  if (!best) { // 스크롤 위치로 못 맞춤 (손잡이 인식 이상): 위치 순서대로 단순히 잇고 경고
    const rows = groups.flatMap((g) => g.rows);
    return { rows, sets: [], rest: rows, total: rows.length, gaps: [], consistent: false, conflicts: 0, equippedSets: 0 };
  }
  // 장착 젬: 선택한 코어마다 다른 묶음 → 내용이 같은 묶음은 하나로
  const eqSets = new Map();
  groups.forEach((g, i) => {
    const c = best.pick[i], n = Math.max(0, c.e - c.start);
    if (!n || c.start !== 0) return;
    const set = g.rows.slice(0, n), k = set.map(rowKey).sort().join(',');
    if (!eqSets.has(k)) eqSets.set(k, set);
  });
  // 미장착 U줄: 칸마다 가장 많이 읽힌 내용 (다르게 읽힌 칸은 경고)
  const slots = new Array(best.U).fill(null);
  groups.forEach((g, i) => g.rows.forEach((row, j) => {
    const u = best.pick[i].start + j - best.pick[i].e; if (u < 0 || u >= best.U) return;
    const m = slots[u] ?? (slots[u] = new Map());
    const v = m.get(g.keys[j]) ?? { n: 0, row }; v.n += g.frames.length; if (v.row.warn.length && !row.warn.length) v.row = row; m.set(g.keys[j], v);
  }));
  const eRows = [...eqSets.values()].flat().map((r) => ({ ...r, warn: [...r.warn] }));
  const rows = [...eRows], gaps = [];
  const eShow = eAllowed.length === 1 ? eAllowed[0] : 0; // 게임 목록에서의 줄 번호 = 장착 줄 수 + U 안의 위치
  for (let u = 0; u < best.U; u++) {
    const m = slots[u];
    if (!m) {
      const last = gaps[gaps.length - 1];
      if (last && last.to === u + eShow) { last.missing++; last.to = u + eShow + 1; } else gaps.push({ after: rows.length, missing: 1, from: u + eShow + 1, to: u + eShow + 1 });
      continue;
    }
    const vs = [...m.values()].sort((a, b) => b.n - a.n);
    const row = { ...vs[0].row, warn: [...vs[0].row.warn] };
    if (vs.length > 1 && !row.warn.includes('화면마다 다르게 읽힘')) row.warn.push('화면마다 다르게 읽힘');
    rows.push(row);
  }
  return { rows, sets: [...eqSets.values()], rest: rows.slice(eRows.length), total: best.U + eRows.length, gaps, consistent: best.conflicts === 0, conflicts: best.conflicts, equippedSets: eqSets.size };
}

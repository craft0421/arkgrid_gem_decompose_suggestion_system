// 캐릭터 불러오기: 로스트아크 Open API 대리 호출 (server.js와 개발 서버 scripts/serve.js가 같이 씀)
//   POST /api/character  {"name":"캐릭터명", "fresh":true?} → 역할·코어·장착 젬·캐릭터 값 요약 + fetchedAt
//   fresh: '다시 불러오기'. 5분 캐시를 건너뛰되 30초 안에 받은 것은 그대로 돌려줌
// API 키는 여러 개를 쓸 수 있다. 값은 코드·로그·응답 어디에도 남기지 않고, 문제가 있으면 몇 번째 키인지만 로그에 남긴다.
const PER_IP = { limit: 10, windowMs: 60_000 }; // 한 사람당 분당 10회
const KEY_LIMIT = 90, KEY_WINDOW = 60_000;      // 키마다 분당 90회 (공식 한도: 키마다 분당 100회)
const DEAD_MS = 30 * 60_000;                    // 401·403이 난 키는 30분 동안 뺌
const CACHE_MS = 5 * 60_000, FRESH_MS = 30_000, CACHE_MAX = 500;

/** 환경변수에서 키 모으기: LOSTARK_API_KEY, LOSTARK_API_KEY_2, … (Render) / API_KEY, API_KEY_2, … (내 PC의 .env). 빈 값과 중복은 버림 */
export function apiKeysFrom(env) {
  const names = Object.keys(env).map((k) => /^(LOSTARK_)?API_KEY(?:_(\d+))?$/.exec(k)).filter(Boolean)
    .sort((a, b) => (a[1] ? 0 : 1) - (b[1] ? 0 : 1) || Number(a[2] ?? 1) - Number(b[2] ?? 1)).map((m) => m[0]);
  return [...new Set(names.map((k) => String(env[k] ?? '').trim()).filter(Boolean))];
}

/** 키 묶음: 남은 횟수가 많은 키부터 내어 줌 */
export function createKeyPool(keys, now = Date.now) {
  const pool = keys.map((key, i) => ({ key, no: i + 1, hits: [], remaining: null, resetAt: 0, blockedUntil: 0, deadUntil: 0 }));
  const left = (k) => {
    const t = now();
    if (t < k.deadUntil || t < k.blockedUntil) return 0;
    k.hits = k.hits.filter((x) => t - x < KEY_WINDOW);
    const mine = KEY_LIMIT - k.hits.length;
    return k.remaining != null && t < k.resetAt ? Math.min(mine, k.remaining) : mine;
  };
  return {
    size: pool.length,
    /** 쓸 키 하나 (사용 횟수에 바로 셈). 없으면 null */
    take(tried = new Set()) {
      let best = null, n = 0;
      for (const k of pool) { const l = tried.has(k) ? 0 : left(k); if (l > n) { best = k; n = l; } }
      if (best) { best.hits.push(now()); if (best.remaining != null) best.remaining--; }
      return best;
    },
    allDead: () => pool.every((k) => now() < k.deadUntil),
    /** 공식 응답의 남은 횟수(X-RateLimit-*)와 상태 코드를 반영 */
    report(k, status, headers) {
      const num = (h) => { const v = headers?.get?.(h); return v == null || v === '' ? NaN : Number(v); };
      const remaining = num('x-ratelimit-remaining'), reset = num('x-ratelimit-reset') * 1000; // reset: 초 단위 시각
      if (Number.isFinite(remaining) && reset > now() && reset < now() + 5 * KEY_WINDOW) { k.remaining = remaining; k.resetAt = reset; }
      if (status === 429) k.blockedUntil = reset > now() && reset < now() + 5 * KEY_WINDOW ? reset : now() + KEY_WINDOW;
      if (status === 401 || status === 403) k.deadUntil = now() + DEAD_MS;
    },
  };
}

/**
 * keys: API 키 목록, summarize: engine/armory.js의 summarizeArmory
 * 반환: async (name, ip, fresh) → { status, body }
 */
export function createCharacterApi({ keys, summarize, base = 'https://developer-lostark.game.onstove.com', now = Date.now, log = console.error }) {
  const pool = createKeyPool(keys, now), ipHits = new Map(), cache = new Map(), flying = new Map();
  const fail = (status, error) => ({ status, body: { error } });

  function allowIp(ip) {
    const t = now(), mine = (ipHits.get(ip) ?? []).filter((x) => t - x < PER_IP.windowMs);
    if (mine.length >= PER_IP.limit) return false;
    mine.push(t); ipHits.set(ip, mine);
    if (ipHits.size > 5000) for (const [k, v] of ipHits) if (!v.some((x) => t - x < PER_IP.windowMs)) ipHits.delete(k);
    return true;
  }

  /** 429면 다른 키로 한 번 더, 401·403이면 그 키를 빼고 다음 키로 */
  async function callUpstream(name) {
    const tried = new Set();
    let limited = 0;
    for (;;) {
      const k = pool.take(tried);
      if (!k) {
        if (pool.allDead()) return fail(502, '서버 API 키에 문제가 있습니다.');
        return fail(429, limited ? '로스트아크 API 호출 한도에 걸렸습니다. 1분 뒤 다시 시도해 주세요.' : '지금 이용자가 많습니다. 1분 뒤 다시 시도해 주세요.');
      }
      tried.add(k);
      let up;
      try {
        up = await fetch(`${base}/armories/characters/${encodeURIComponent(name)}`, {
          headers: { accept: 'application/json', authorization: `bearer ${k.key}` }, signal: AbortSignal.timeout(10_000),
        });
      } catch { return fail(504, '로스트아크 서버가 응답하지 않습니다. 잠시 후 다시 시도해 주세요.'); }
      pool.report(k, up.status, up.headers);
      if (up.status === 401 || up.status === 403) { log(`[api] ${k.no}번 키 오류 ${up.status} → 30분 동안 뺌`); continue; }
      if (up.status === 429) {
        log(`[api] ${k.no}번 키 한도 초과(429)`);
        if (++limited < 2) continue;
        return fail(429, '로스트아크 API 호출 한도에 걸렸습니다. 1분 뒤 다시 시도해 주세요.');
      }
      if (up.status === 503) return fail(503, '로스트아크 서버 점검 중입니다.');
      if (!up.ok) { log(`[api] upstream ${up.status}`); return fail(502, `로스트아크 API 오류 (${up.status})`); }
      let armory;
      try { armory = await up.json(); } catch { armory = null; }
      if (!armory || !armory.ArmoryProfile) return fail(404, '캐릭터를 찾지 못했습니다. 이름을 확인해 주세요. (대문자 I와 소문자 l처럼 비슷한 글자도 확인)');
      if (!armory.ArkGrid?.Slots?.length) return fail(404, '이 캐릭터는 아크 그리드 정보가 없습니다.');
      try { return { status: 200, body: { ...summarize(armory), fetchedAt: now() } }; } catch (e) { log(`[api] 해석 실패: ${e.message}`); return fail(500, '캐릭터 정보를 해석하지 못했습니다.'); }
    }
  }

  return async function character(rawName, ip, fresh = false) {
    if (!pool.size) return fail(503, '서버에 API 키가 설정되지 않았습니다.');
    const name = String(rawName ?? '').trim();
    if (!/^[가-힣A-Za-z0-9]{2,12}$/.test(name)) return fail(400, '캐릭터 이름은 한글·영문·숫자 2~12자입니다.');
    const id = name.toLowerCase(), hit = cache.get(id);
    if (hit && now() - hit.at < (fresh ? FRESH_MS : CACHE_MS)) return hit.res;
    if (!allowIp(ip)) return fail(429, '잠시 후 다시 시도해 주세요. (1분에 10회까지)');
    if (flying.has(id)) return flying.get(id); // 같은 이름을 동시에 부르면 한 번만 호출
    const p = callUpstream(name).finally(() => flying.delete(id));
    flying.set(id, p);
    const res = await p;
    if (res.status === 200) {
      cache.delete(id); cache.set(id, { at: now(), res });
      if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    }
    return res;
  };
}

/** HTTP 요청 처리 (본문 1KB까지). send(res, status, body) */
export async function handleCharacter(api, req, res, send) {
  if (req.method !== 'POST') return send(res, 405, { error: 'POST만 됩니다.' });
  let body;
  try {
    let size = 0; const chunks = [];
    for await (const c of req) { size += c.length; if (size > 1024) throw new Error('too large'); chunks.push(c); }
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch { return send(res, 400, { error: '요청 형식이 잘못되었습니다.' }); }
  const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
  const r = await api(body?.name, ip, body?.fresh === true);
  return send(res, r.status, r.body);
}

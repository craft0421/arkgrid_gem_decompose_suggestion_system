// 배포용 서버 (외부 의존성 없음): 사이트 파일 + 캐릭터 불러오기 API 대리 호출
//   node server.js            (deploy/ 폴더 안에서. 빌드: node scripts/build-dist.js)
//   환경변수 LOSTARK_API_KEY   로스트아크 Open API 키 (필수, 코드·로그·응답에 절대 남기지 않음)
//            LOSTARK_API_KEY_2, _3 …  키를 더 쓸 때 (선택). 키마다 분당 90회씩 늘어남
//                              내 PC에서는 프로젝트의 .env(API_KEY, API_KEY_2 …)를 읽어 실행: node --env-file=../.env server.js
//            PORT              Render가 넣어 줌 (기본 10000)
//            LOSTARK_API_BASE  시험용 (기본 공식 주소)
//   POST /api/character  {"name":"캐릭터명"} → 역할·코어·장착 젬·캐릭터 값 요약 (character.js, engine/armory.js summarizeArmory)
//   GET  /healthz
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { summarizeArmory } from './engine/armory.js';
import { apiKeysFrom, createCharacterApi, handleCharacter } from './character.js';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PORT = Number(process.env.PORT || 10000);
const keys = apiKeysFrom(process.env);
const api = createCharacterApi({ keys, summarize: summarizeArmory, base: process.env.LOSTARK_API_BASE || undefined });
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const STATIC_DIRS = new Set(['css', 'js', 'engine', 'examples']); // server.js·character.js·package.json은 내보내지 않음

const send = (res, status, body, type = 'application/json; charset=utf-8', extra = {}) => {
  res.writeHead(status, {
    'content-type': type, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
    'cache-control': 'no-cache', ...extra,
  });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
const fail = (res, status, message) => send(res, status, { error: message });

async function serveStatic(path, res) {
  const rel = path === '/' ? 'index.html' : normalize(decodeURIComponent(path)).replace(/^[\\/]+/, '');
  const parts = rel.split(/[\\/]/);
  if (parts.includes('..') || !(rel === 'index.html' || STATIC_DIRS.has(parts[0]))) return fail(res, 404, 'not found');
  try {
    send(res, 200, await readFile(join(ROOT, rel)), TYPES[extname(rel)] || 'application/octet-stream');
  } catch { fail(res, 404, 'not found'); }
}

createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, 'http://x');
    if (pathname === '/healthz') return send(res, 200, 'ok', 'text/plain');
    if (pathname === '/api/character') return await handleCharacter(api, req, res, send);
    if (req.method !== 'GET' && req.method !== 'HEAD') return fail(res, 405, 'method not allowed');
    return await serveStatic(pathname, res);
  } catch (e) {
    console.error(`[server] ${e.message}`);
    if (!res.headersSent) fail(res, 500, '서버 오류');
  }
}).listen(PORT, () => console.log(`listening on ${PORT}${keys.length ? ` (API 키 ${keys.length}개)` : ' (LOSTARK_API_KEY 없음: 캐릭터 불러오기 꺼짐)'}`));

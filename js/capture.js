// 화면 인식 패널: 화면 공유(자동 캡처) 또는 캡처 파일 → 인식 → 아래 목록에 실시간 표시 → 표에서 수정 → '확인'으로 보유 젬 목록에 반영
//  - 공유 중에는 0.1초마다 캡처하고, 연속 두 장이 똑같이 읽힌(화면이 멈춘) 경우만 받아들임 → 스크롤 도중·마우스 강조 순간의 오인식을 거름
//  - 줄은 '목록 안 위치'로 합치므로 위아래로 여러 번 스크롤해도 중복되지 않음 (recognize.js stitch)
//  - 공유 중에는 목록이 계속 갱신되므로 읽기 전용, 공유를 끝내면 수정 가능
//  - 브라우저 탭이 가려져(게임 창을 보는 중) 타이머가 느려지는 것을 피하려고 캡처 주기는 Worker 타이머로 줌
import { stitch, GEO } from './recognize.js';
import { GEM_TYPES, newId, mergeScan } from './model.js';
const EFF = { 공격력: '공격력', 추가피해: '추피', 보스피해: '보피', 아군피해강화: '아피강', 아군공격강화: '아공강', 낙인력: '낙인력' };
import { createEditor } from './editor.js';
import { createPip, pipSupported } from './pip.js';

const CAPTURE_MS = 100;
const rowKey = (g) => `${g.type}|${g.will}|${g.points}|${g.e1}${g.l1}|${g.e2}${g.l2}|${g.equipped ? 1 : 0}`;

/**
 * getChar() → { api: 장착 젬(편집기 형식), unlocked: 사용자가 잠금을 푼 젬 열쇠 Set } 또는 null (아직 안 불러옴)
 * onLock(gem): 다른 프리셋 젬의 잠금을 바꿈, onReload(): 캐릭터 다시 불러오기, onApply(gems, 읽은 계열들)
 */
export function createCapture(els, { onApply, getChar, onLock, onReload }) {
  let worker = null, busy = false, seq = 0;
  const pending = new Map();
  let frames = [], rejected = 0, lowRes = false;
  let stream = null, video = null, ticker = null;
  const cap = document.createElement('canvas');
  const capCtx = cap.getContext('2d', { willReadFrequently: true });
  let lastFrame = null;  // 공유 화면 보기용 (마지막 인식 결과)
  let review = [];       // 인식한 젬 목록 (편집기 젬)
  let tab = '질서';
  let edited = false;    // 인식 뒤 사용자가 표에서 고쳤는지
  let sum = null;
  let merged = {};       // 계열별 mergeScan 결과 (캐릭터를 불러온 경우)
  let restartArmed = false; // 고친 내용이 있을 때 '한 번 더 누르세요' 상태
  let notesHtml = [], surface = null; // 작은 창에도 보여 줄 안내, 공유한 대상(monitor | window | browser)
  let starting = false;  // 공유 대상을 고르는 중 (버튼을 여러 번 눌러도 한 번만)
  let pendingKey = null; // 직전 캡처의 인식 내용 (같아야 받아들임)

  // ---- 인식 Worker ----
  function ensureWorker() {
    if (worker) return worker;
    worker = new Worker(new URL('./rec-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => { const p = pending.get(e.data.id); pending.delete(e.data.id); busy = false; p?.(e.data); };
    worker.onerror = (e) => { busy = false; setStatus(`<span class="err">인식기 오류: ${e.message}</span>`); };
    return worker;
  }
  function recognize(imageData) {
    return new Promise((resolve) => {
      const id = ++seq; busy = true;
      pending.set(id, resolve);
      const buf = imageData.data.buffer;
      ensureWorker().postMessage({ id, width: imageData.width, height: imageData.height, buffer: buf, tol: Number(els.tol.value) || 1 }, [buf]);
    });
  }
  /** 새 화면이면 true */
  function addFrame(fr) {
    if (!fr.ok) { rejected++; return false; }
    if (!fr.rows.length) return false;
    if (fr.scale < 0.95) lowRes = true;
    const key = `${fr.family}|${fr.thumb}|${fr.rows.map(rowKey).join(',')}`;
    // 같은 화면은 여러 장 쌓아 다수결에 쓰되, 너무 많이 쌓이지 않게 같은 화면은 3장까지
    if (frames.filter((f) => f.key === key).length >= 3) return false;
    const isNew = !frames.some((f) => f.key === key);
    frames.push({ ...fr, key });
    return isNew;
  }

  // ---- 이어 붙이기 (계열별). 코어마다 다른 맨 위 장착 젬 처리는 stitch가 함 ----
  function summarize() {
    const out = {};
    for (const fam of ['질서', '혼돈']) {
      const fs = frames.filter((f) => f.family === fam);
      if (fs.length) out[fam] = { ...stitch(fs), frames: fs.length };
    }
    return out;
  }
  /** 인식한 줄 → 편집기 젬 (타입을 못 정한 줄도 후보 타입으로 넣고 확인 표시) */
  function toEditorGem(g, fam) {
    let type = g.type; const check = g.warn.slice();
    if (!type) {
      const fits = Object.entries(GEM_TYPES).filter(([, t]) => t.family === fam && t.pool.includes(g.e1) && t.pool.includes(g.e2)).map(([k]) => k);
      type = fits[0] ?? Object.keys(GEM_TYPES).find((k) => GEM_TYPES[k].family === fam);
      if (!check.some((c) => c.startsWith('타입'))) check.push('타입 확인 필요');
    }
    const pool = GEM_TYPES[type].pool;
    const e1 = pool.includes(g.e1) ? g.e1 : pool[0];
    const e2 = pool.includes(g.e2) && g.e2 !== e1 ? g.e2 : pool.find((x) => x !== e1);
    return { id: newId(), type, will: g.will, points: g.points, e1, l1: g.l1, e2, l2: g.l2, locked: false, ...(g.otherPreset ? { other: true } : {}), check: check.length ? check.join(', ') : null };
  }

  // ---- 인식한 젬 목록 (표에서 바로 수정) ----
  const editor = createEditor({
    table: els.table, getGems: () => review, setGems: (g) => { review = g; },
    onLock,
    onChange: (f, g) => { if (!(f === 'locked' && g.other)) edited = true; renderCounts(); }, // 투구 젬의 잠금은 따로 기억하므로 '고친 내용'이 아님
    famFilter: () => tab, resetFam: () => {},
  });
  const famOf = (g) => GEM_TYPES[g.type]?.family;
  function renderCounts() {
    const n = (f) => review.filter((g) => famOf(g) === f).length;
    const w = (f) => review.filter((g) => famOf(g) === f && g.check).length;
    els.tabs.querySelectorAll('button[data-f]').forEach((b) => {
      const f = b.dataset.f;
      b.setAttribute('aria-pressed', String(f === tab));
      b.innerHTML = `${f} <span class="n">${n(f)}</span>${w(f) ? ` <span class="warn-dot" title="확인이 필요한 줄 ${w(f)}개">${w(f)}</span>` : ''}`;
    });
    els.total.innerHTML = `인식한 젬 <b class="num">${review.length}</b> / 100 <span class="sub">(질서 ${n('질서')}개, 혼돈 ${n('혼돈')}개)</span>`;
    const warns = review.filter((g) => g.check).length;
    const notes = [];
    // 1단계를 건너뛰면 다른 코어의 장착 젬이 빠져 개수가 모자라므로 맨 위에 눈에 띄게 알림
    if (!getChar()) notes.push('<span class="need"><b>1단계(캐릭터 불러오기)를 완료해야 보유 젬과 계산이 정상적으로 측정됩니다.</b><br>지금은 다른 코어에 장착한 젬이 빠져서 실제보다 적게 인식됩니다.</span>');
    else if (review.length && sum && !Object.keys(merged).length) notes.push('<span class="need"><b>장착 젬이 아직 빠져 있습니다.</b><br>표에서 고친 내용을 지키려고 그대로 두었습니다. <b>초기화</b>한 뒤 다시 읽으면 채워집니다.</span>');
    if (warns) notes.push(`<span class="err">확인이 필요한 줄 ${warns}개</span>(노란 줄) — 틀린 값은 표에서 고치세요`);
    if (sum) for (const f of ['질서', '혼돈']) {
      const s = sum[f]; if (!s) continue;
      const m = merged[f];
      if (m?.changed.length) notes.push(`<span class="err">${f}: 젬 배치가 바뀐 것 같습니다 (${m.changed.join(', ')}).</span> 다시 불러오세요. 화면에서 본 코어는 우선 화면 값을 썼습니다 <button class="btn small" data-act="reload">다시 불러오기</button>`);
      else if (m?.foreign) notes.push(`<span class="err">${f}: 화면의 장착 젬이 불러온 캐릭터와 다릅니다.</span> 1단계의 캐릭터가 맞는지, 평소 쓰는 프리셋인지 확인한 뒤 초기화하고 다시 읽으세요. 둘 다 맞으면 다시 불러오세요 <button class="btn small" data-act="reload">다시 불러오기</button>`);
      else if (m) notes.push(`${f}: 장착 젬 ${m.gems.filter((g) => g.core).length}개는 불러온 캐릭터 정보로 넣었습니다`);
      if (s.gaps.length) notes.push(`<span class="err">${f}: 못 읽은 줄 ${s.gaps.reduce((a, g) => a + g.missing, 0)}개 (${s.gaps.map((g) => (g.from === g.to ? `${g.from}` : `${g.from}~${g.to}`)).join(', ')}번째) — 그 위치로 스크롤해 잠깐 멈추면 채워집니다</span>`);
      if (!s.consistent) notes.push(`<span class="err">${f}: 같은 위치가 화면마다 다르게 읽힌 곳이 있습니다 — 노란 줄을 확인하세요</span>`);
    }
    const locked = review.filter((g) => g.other && g.locked).length;
    if (locked) notes.push(`다른 프리셋 젬 ${locked}개를 잠갔습니다${stream ? '' : ' <button class="btn small" data-act="unlock">모두 풀기</button>'}`);
    els.notes.innerHTML = notes.map((n) => `<span class="note">${n}</span>`).join('');
    notesHtml = notes;
    pip.update(pipState());
    renderCover();
    els.apply.disabled = !review.length || !!stream;
    els.empty.hidden = review.length > 0;
    els.table.closest('.rec-list').hidden = review.length === 0;
  }
  // ---- 작은 창 (게임 위에 띄움) ----
  const gapSegs = (s) => s.gaps.map((g) => `<i class="gap" style="left:${((g.from - 1) / s.total) * 100}%;width:${(g.missing / s.total) * 100}%" title="${g.from}~${g.to}번째 줄 못 읽음"></i>`).join('');
  const gotOf = (s) => s.total - s.gaps.reduce((a, g) => a + g.missing, 0);
  function pipState() {
    const seen = lastFrame?.ok && lastFrame.rows.length;
    return {
      sharing: !!stream,
      message: restartArmed ? '<span class="err">표에서 고친 내용이 사라집니다. 그래도 시작하려면 한 번 더 누르세요.</span>' : !stream ? (review.length ? '공유를 끝냈습니다. 사이트에서 <b>확인</b>을 누르세요.' : '게임 창을 골라 주세요.')
        : surface === 'browser' ? '<span class="err">브라우저 탭을 공유 중입니다. 게임 창을 골라 다시 시작하세요.</span>'
          : !seen ? '<span class="err">젬 목록이 안 보입니다. 아크 그리드 → 젬 탭을 여세요.</span>'
            : surface === 'monitor' ? '화면 전체를 공유 중입니다. 이 창이 젬 목록을 가리면 읽지 못합니다.' : '목록을 천천히 내려 주세요.',
      families: ['질서', '혼돈'].map((f) => {
        const s = sum?.[f];
        return { name: f, count: review.filter((g) => famOf(g) === f).length, warn: review.filter((g) => famOf(g) === f && g.check).length, total: s?.total ?? 0, got: s ? gotOf(s) : 0, segs: s?.total ? gapSegs(s) : '<i class="none"></i>' };
      }),
      notes: notesHtml, rows: stream && seen ? lastFrame.rows : [],
    };
  }
  const pip = createPip({
    onAction: (act) => { if (act === 'start') startShare(); else if (act === 'stop') stopShare(); else noteAction(act); },
    onClose: () => {},
  });
  const PIP_KEY = 'arkgrid-helper-v1-pip';
  els.pipLabel.hidden = !pipSupported();
  try { els.pip.checked = localStorage.getItem(PIP_KEY) !== '0'; } catch (e) { /* 저장 불가: 기본값(켬) */ }
  els.pip.addEventListener('change', async () => {
    try { localStorage.setItem(PIP_KEY, els.pip.checked ? '1' : '0'); } catch (e) { /* 무시 */ }
    if (!els.pip.checked) pip.close(); else if (stream) await pip.open(pipState());
  });

  // 읽은 위치 막대: 현재 탭 계열의 목록 전체 중 읽은 곳(초록)과 빈 곳(빨강)
  function renderCover() {
    const s = sum?.[tab];
    if (!s || !s.total) { els.cover.hidden = true; return; }
    els.cover.hidden = false;
    const segs = gapSegs(s), got = gotOf(s);
    els.cover.innerHTML = `<div class="cover-head"><span>읽은 위치 · ${tab}</span><span class="num">${got} / ${s.total}줄${s.gaps.length ? '' : ' · 빈 곳 없음'}</span></div><div class="cover-bar">${segs}</div>`;
  }
  function renderList() {
    els.table.closest('.rec-list').classList.toggle('readonly', !!stream);
    els.table.querySelectorAll('input, select, button').forEach((x) => { x.disabled = !!stream; });
    editor.render();
    els.table.querySelectorAll('input, select, button').forEach((x) => { x.disabled = !!stream; });
    renderCounts();
  }
  els.tabs.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-f]'); if (!b) return;
    tab = b.dataset.f; renderList();
  });
  /** 인식 결과로 목록을 새로 만듦 (사용자가 고친 내용은 사라짐) */
  function rebuild() {
    sum = summarize();
    merged = {};
    const ch = getChar();
    review = ['질서', '혼돈'].flatMap((f) => {
      const s = sum[f]; if (!s) return [];
      const conv = (rows) => rows.map((g) => toEditorGem(g, f));
      if (!ch) return conv(s.rows);
      merged[f] = mergeScan({ api: ch.api.filter((g) => famOf(g) === f), sets: s.sets.map(conv), rest: conv(s.rest), unlocked: ch.unlocked });
      return merged[f].gems;
    });
    edited = false;
    if (review.length && !review.some((g) => famOf(g) === tab)) tab = famOf(review[0]);
    renderList();
  }

  function setStatus(html) { els.status.innerHTML = html; }
  function extraStatus() {
    const extra = [];
    if (rejected) extra.push(`젬 목록이 아닌 화면 ${rejected}장 건너뜀`);
    if (lowRes) extra.push('<span class="err">해상도가 낮아 오인식이 많을 수 있음(1920×1080 이상 권장)</span>');
    return extra.length ? ` · ${extra.join(' · ')}` : '';
  }

  // ---- 공유 화면 보기: 마지막 캡처 위에 읽는 영역 표시 ----
  function drawView() {
    if (els.view.hidden) return;
    if (!lastFrame || !cap.width) { els.viewNote.textContent = '아직 캡처한 화면이 없습니다. 화면 공유를 시작하세요.'; return; }
    const cv = els.canvas, w = Math.max(240, els.view.clientWidth || 960);
    cv.width = w; cv.height = Math.round(w * cap.height / cap.width);
    const ctx = cv.getContext('2d');
    ctx.drawImage(cap, 0, 0, cv.width, cv.height);
    const fr = lastFrame;
    if (!fr.ok || !fr.anchor) {
      els.viewNote.innerHTML = '<span class="err">젬 목록을 찾지 못했습니다.</span> 아크 그리드 → 젬 탭이 보이는지, 해상도가 1920×1080 이상인지 확인하세요.';
      return;
    }
    const s = fr.scale * (cv.width / cap.width), ax = fr.anchor.x, ay = fr.anchor.y;
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#2a78d6';
    ctx.strokeRect(ax * s, ay * s, GEO.anchor.w * s, GEO.anchor.h * s);
    const label = (g) => `${g.will}/${g.points} ${EFF[g.e1] ?? g.e1} ${g.l1} · ${EFF[g.e2] ?? g.e2} ${g.l2}${g.type ? ` · ${g.type}` : ''}${g.equipped ? ' · 장착' : ''}`;
    const fs = Math.max(10, Math.round(13 * s * 1.6));
    ctx.font = `600 ${fs}px system-ui, sans-serif`; ctx.textBaseline = 'middle';
    fr.rows.forEach((g, r) => {
      const col = g.warn.length ? '#e0a100' : '#1b9e5a';
      const x = ax * s, y = (ay + GEO.row0 + GEO.pitch * r - 11) * s, bw = 411 * s, bh = 60 * s;
      ctx.strokeStyle = col; ctx.strokeRect(x, y, bw, bh);
      // 읽은 값을 줄 왼쪽에 표시 (게임 화면과 바로 비교)
      const t = label(g), tw = ctx.measureText(t).width + 10, tx = Math.max(2, x - tw - 6);
      ctx.fillStyle = 'rgba(0,0,0,.72)'; ctx.fillRect(tx, y + bh / 2 - fs * 0.75, tw, fs * 1.5);
      ctx.fillStyle = col === '#1b9e5a' ? '#7ee2a8' : '#ffd166'; ctx.fillText(t, tx + 5, y + bh / 2);
    });
    els.viewNote.textContent = `${fr.family ?? ''} 목록 ${fr.rows.length}줄 읽음 · 파란 상자 = 기준 위치, 초록 = 읽음, 노랑 = 확인 필요. 상자가 젬 줄과 어긋나면 해상도·창 모드를 확인하세요.`;
  }
  els.viewBtn.addEventListener('click', () => {
    els.view.hidden = !els.view.hidden;
    els.viewBtn.textContent = els.view.hidden ? '공유 화면 보기' : '공유 화면 끄기';
    els.viewBtn.setAttribute('aria-pressed', String(!els.view.hidden));
    drawView();
  });

  // ---- 화면 공유 ----
  async function startShare() {
    if (starting || stream) return;
    if (!navigator.mediaDevices?.getDisplayMedia) { setStatus('<span class="err">이 브라우저는 화면 공유를 지원하지 않습니다. PC의 크롬·엣지를 쓰거나 캡처 파일 넣기를 쓰세요.</span>'); return; }
    if (edited && !restartArmed) {
      restartArmed = true;
      setStatus('<span class="err">표에서 고친 내용은 새 인식 결과가 들어오면 사라집니다.</span> 먼저 <b>확인</b>으로 반영하거나, 그래도 시작하려면 한 번 더 누르세요.');
      pip.update(pipState());
      return;
    }
    restartArmed = false; starting = true;
    try {
      // 작은 창은 클릭 직후에만 열 수 있어 공유 대상을 고르기 전에 엶. 반드시 다 열린 뒤에 공유를 요청할 것:
      // 크롬은 작은 창이 앞에 있으면 선택 창을 거기에 붙이는데, 둘을 동시에 열면 선택 창이 뜨자마자 닫혀 취소로 끝난다 (docs/SCREEN_RECOGNITION.md 9절)
      if (els.pip.checked) await pip.open(pipState());
      stream = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: 'window', frameRate: 15 }, audio: false }); // 선택 창이 '창' 탭부터 열림
    } catch (err) {
      stream = null; pip.close();
      setStatus(err.name === 'NotAllowedError' ? '화면 공유를 취소했습니다. 목록에 게임 창이 없었다면 다시 시작한 뒤 몇 초 기다려 보세요(아래 <b>잘 안 될 때</b> 참고).' : `<span class="err">화면 공유 실패: ${err.message}</span>`); return;
    } finally { starting = false; }
    video = document.createElement('video');
    video.srcObject = stream; video.muted = true; video.playsInline = true; await video.play();
    surface = stream.getVideoTracks()[0].getSettings().displaySurface ?? null;
    stream.getVideoTracks()[0].addEventListener('ended', stopShare);
    els.start.hidden = true; els.stop.hidden = false;
    renderList();
    setStatus('공유 중 — 게임에서 젬 목록을 맨 위부터 끝까지 스크롤하세요(휠 한 칸씩). 질서와 혼돈을 모두 보여 주세요.');
    // 가려진 탭에서도 느려지지 않는 Worker 타이머로 캡처 주기를 줌
    const src = `setInterval(() => postMessage(0), ${CAPTURE_MS});`;
    ticker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    ticker.onmessage = tick;
  }
  async function tick() {
    if (busy || !video?.videoWidth) return;
    cap.width = video.videoWidth; cap.height = video.videoHeight;
    capCtx.drawImage(video, 0, 0);
    const res = await recognize(capCtx.getImageData(0, 0, cap.width, cap.height));
    if (!stream) return;
    if (!res.ok) { setStatus(`<span class="err">인식 오류: ${res.message}</span>`); return; }
    lastFrame = res.frame;
    const fr = res.frame;
    const key = fr.ok ? `${fr.family}|${fr.thumb}|${fr.rows.map(rowKey).join(',')}` : null;
    if (key && key === pendingKey) { if (addFrame(fr)) rebuild(); } // 화면이 멈춘 것을 두 번 확인한 뒤에만
    pendingKey = key;
    drawView(); pip.update(pipState());
    setStatus(`공유 중 — 스크롤하며 질서·혼돈 목록을 끝까지 보여 주세요. 끝나면 <b>공유 끝내기</b>${extraStatus()}`);
  }
  function stopShare() {
    pendingKey = null;
    ticker?.terminate(); ticker = null;
    stream?.getTracks().forEach((t) => t.stop()); stream = null; video = null;
    els.start.hidden = false; els.stop.hidden = true;
    renderList();
    setStatus(review.length ? `공유를 끝냈습니다. 목록을 확인하고 틀린 값은 표에서 고친 뒤 <b>확인</b>을 누르세요${extraStatus()}` : `인식한 젬이 없습니다. 아크 그리드 → 젬 탭이 보이는지 확인하세요${extraStatus()}`);
  }

  // ---- 캡처 파일 ----
  async function readFiles(files) {
    const list = [...files].filter((f) => f.type.startsWith('image/'));
    if (!list.length) return;
    for (let i = 0; i < list.length; i++) {
      setStatus(`캡처 파일 읽는 중 ${i + 1}/${list.length}`);
      const bmp = await createImageBitmap(list[i]);
      cap.width = bmp.width; cap.height = bmp.height;
      capCtx.drawImage(bmp, 0, 0); bmp.close?.();
      const res = await recognize(capCtx.getImageData(0, 0, cap.width, cap.height));
      if (res.ok) { lastFrame = res.frame; addFrame(res.frame); } else setStatus(`<span class="err">${list[i].name}: ${res.message}</span>`);
    }
    rebuild(); drawView();
    setStatus(`캡처 ${list.length}장을 읽었습니다. 목록을 확인하고 틀린 값은 표에서 고친 뒤 <b>확인</b>을 누르세요${extraStatus()}`);
  }

  // ---- 반영 / 초기화 ----
  els.apply.addEventListener('click', () => {
    if (!review.length || stream) return;
    onApply(review.map(({ check, ...g }) => g), ['질서', '혼돈'].filter((f) => sum?.[f]));
    edited = false;
    setStatus(`젬 ${review.length}개를 보유 젬 목록에 반영했습니다. 아래 <b>3. 계산</b>에서 계산을 누르세요.`);
  });
  els.reset.addEventListener('click', () => {
    if (els.reset.dataset.armed !== '1') {
      els.reset.dataset.armed = '1'; els.reset.textContent = '정말 초기화';
      setTimeout(() => { els.reset.dataset.armed = ''; els.reset.textContent = '초기화'; }, 3000);
      return;
    }
    els.reset.dataset.armed = ''; els.reset.textContent = '초기화';
    clear();
    setStatus('인식 결과를 지웠습니다.');
  });
  function clear() {
    frames = []; pendingKey = null; rejected = 0; lowRes = false; review = []; edited = false; lastFrame = null; sum = null; merged = {};
    renderList(); drawView();
  }
  els.notes.addEventListener('click', (e) => noteAction(e.target.closest('button[data-act]')?.dataset.act));
  function noteAction(act) {
    if (act === 'reload') onReload();
    if (act === 'unlock') { for (const g of review) if (g.other && g.locked) { g.locked = false; onLock(g); } renderList(); }
  }
  /** 캐릭터를 (다시) 불러온 뒤 장착 젬을 새로 맞춤. switched면 다른 캐릭터이므로 인식 결과를 비움 */
  function characterChanged(switched) {
    if (switched && frames.length) { clear(); setStatus('캐릭터를 바꿔서 인식 결과를 비웠습니다.'); return; }
    if (!frames.length) { renderCounts(); return; }
    if (edited) { renderCounts(); setStatus('캐릭터 정보를 바꿨습니다. 표에서 고친 내용을 지키려고 인식한 목록은 그대로 두었습니다.'); return; }
    rebuild();
  }
  els.start.addEventListener('click', startShare);
  els.stop.addEventListener('click', stopShare);
  els.files.addEventListener('change', (e) => { readFiles(e.target.files); e.target.value = ''; });
  addEventListener('resize', drawView);
  renderList();
  return { readFiles, characterChanged };
}

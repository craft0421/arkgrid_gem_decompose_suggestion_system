// 게임 위에 띄우는 작은 창 (Document Picture-in-Picture: PC 크롬·엣지 116 이상). 인식 현황과 안내를 게임을 보면서 확인하는 용도
// 내용은 capture.js가 update()로 넘기고, 여기서는 그리기만 한다. 젬 값을 고치는 일은 사이트 표에서 한다.
import { EFFECT_LABEL } from './model.js';

export const pipSupported = () => 'documentPictureInPicture' in window;

/** 작은 창에 그릴 내용. s = { sharing, families:[{name,count,got,total,warn}], notes:[html], message, rows:[인식 줄], locked } */
export function pipHtml(s) {
  const fam = s.families.map((f) => `<div class="pip-fam"><b>${f.name}</b><span class="num">${f.count}개</span>` +
    `<div class="cover-bar">${f.segs}</div><span class="pip-sub">${f.total ? (f.got < f.total ? `못 읽은 줄 ${f.total - f.got}` : '빈 곳 없음') : '아직 안 읽음'}${f.warn ? ` · 확인 ${f.warn}` : ''}</span></div>`).join('');
  const rows = s.rows.map((g) => `<li class="${g.warn.length ? 'chk' : ''}"><span class="num">${g.will} / ${g.points}</span><span>${EFFECT_LABEL[g.e1] ?? '?'} ${g.l1} · ${EFFECT_LABEL[g.e2] ?? '?'} ${g.l2}</span>${g.equipped ? '<i>장착</i>' : g.otherPreset ? '<i>다른 프리셋</i>' : ''}</li>`).join('');
  return `<div class="pip-top"><button class="btn ${s.sharing ? 'danger' : 'primary'}" data-pip="${s.sharing ? 'stop' : 'start'}">${s.sharing ? '공유 끝내기' : '화면 공유 시작'}</button><span class="pip-msg">${s.message}</span></div>` +
    `<div class="pip-fams">${fam}</div>` +
    (s.notes.length ? `<div class="pip-notes">${s.notes.map((n) => `<p>${n}</p>`).join('')}</div>` : '') +
    (rows ? `<h3>지금 화면에서 읽은 젬</h3><ol class="pip-rows">${rows}</ol>` : '');
}

/** onAction('start' | 'stop' | 'reload' | 'unlock'), onClose(): 사용자가 창을 닫음 */
export function createPip({ onAction, onClose }) {
  let win = null, last = '';
  function update(state) {
    if (!win) return;
    const html = pipHtml(state);
    if (html === last) return; // 0.1초마다 불리므로 바뀐 때만 다시 그림 (버튼을 누르는 도중에 갈아 끼우지 않게)
    last = html;
    win.document.getElementById('pip').innerHTML = html;
  }
  /** 사용자가 누른 직후에만 열 수 있음. 못 열면 false */
  async function open(state) {
    if (!pipSupported()) return false;
    if (win) return true;
    let w;
    try { w = await window.documentPictureInPicture.requestWindow({ width: 380, height: 600 }); } catch { return false; }
    win = w; last = '';
    const d = w.document;
    d.title = '젬 읽기';
    d.documentElement.lang = 'ko';
    if (document.documentElement.dataset.theme) d.documentElement.dataset.theme = document.documentElement.dataset.theme;
    for (const l of document.querySelectorAll('link[rel="stylesheet"]')) { const c = d.createElement('link'); c.rel = 'stylesheet'; c.href = l.href; d.head.append(c); }
    d.body.className = 'pip-body';
    d.body.innerHTML = '<div id="pip"></div>';
    d.body.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      const act = b.dataset.pip ?? b.dataset.act;
      if (act) onAction(act);
    });
    w.addEventListener('pagehide', () => { if (win !== w) return; win = null; onClose(); });
    update(state);
    return true;
  }
  const close = () => { const w = win; win = null; w?.close(); };
  return { open, close, update, isOpen: () => !!win };
}

// 포토달력 — 매일 한 장 사진 달력
{
/* ============ 공통 ============ */
const $ = s => document.querySelector(s);
const pad = n => String(n).padStart(2, '0');
const keyOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseKey = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const WD = ['일', '월', '화', '수', '목', '금', '토'];
const EN = ['JANUARY','FEBRUARY','MARCH','APRIL','MAY','JUNE','JULY','AUGUST','SEPTEMBER','OCTOBER','NOVEMBER','DECEMBER'];
const MODES = [[7, '달력'], [4, '4'], [5, '5'], [6, '6']];
const ZOOM = [7, 6, 5, 4]; // 핀치로 벌리면 오른쪽(크게)으로
const PAPERS = { a4l: [297, 210, 'A4 가로'], a4p: [210, 297, 'A4 세로'], a3l: [420, 297, 'A3 가로'], a3p: [297, 420, 'A3 세로'], sq: [300, 300, '정사각 30cm (포토북)'] };
const MAXPX = 16000000; // 아이폰 Safari 캔버스 한도(약 1,670만 픽셀) 안쪽
const KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

const DEF = { mode: 7, fw: 0, time: '20:00', paper: 'a4l', dpi: 300, fmt: 'jpg', title: true, nums: true, gap: true, toPhotos: true };
let S = { ...DEF };
try { S = { ...DEF, ...JSON.parse(localStorage.getItem('pc.settings') || '{}') }; } catch (e) {}
if (![7, 4, 5, 6].includes(S.mode)) S.mode = 4; // 예전 1·2·3열 설정 정리
const saveS = () => { try { localStorage.setItem('pc.settings', JSON.stringify(S)); } catch (e) {} };

let cur = new Date(); cur = new Date(cur.getFullYear(), cur.getMonth(), 1);

let toastT;
function toast(msg, ms = 2600) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms); }

function monthModel(d) {
  const y = d.getFullYear(), m = d.getMonth(), n = new Date(y, m + 1, 0).getDate();
  const lead = (new Date(y, m, 1).getDay() - S.fw + 7) % 7;
  const days = Array.from({ length: n }, (_, i) => keyOf(new Date(y, m, i + 1)));
  const cells = [...Array(lead).fill(null), ...days];
  while (cells.length % 7) cells.push(null);
  return { y, m, n, lead, days, cells, weeks: cells.length / 7 };
}

const loadScript = src => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('라이브러리를 불러오지 못했어요')); document.head.appendChild(s); });
const lib = {
  async zip() { if (!window.JSZip) await loadScript('vendor/jszip.min.js'); return window.JSZip; },
  async pdf() { if (!window.jspdf) await loadScript('vendor/jspdf.umd.min.js'); return window.jspdf.jsPDF; },
  async exif() { if (!window.exifr) await loadScript('vendor/exifr.lite.umd.js'); return window.exifr; }
};

/* ============ 저장소 ============
   Local: 이 기기 브라우저(IndexedDB)에만 저장. 서버로 보내지 않음.
   Capacitor 앱 안에서도 그대로 사용 (앱 전용 공간에 저장됨) */
function idbOpen() { return new Promise((res, rej) => { const r = indexedDB.open('photocal', 1); r.onupgradeneeded = () => r.result.createObjectStore('photos'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
function idbDo(db, mode, fn) { return new Promise((res, rej) => { const t = db.transaction('photos', mode); const req = fn(t.objectStore('photos')); t.oncomplete = () => res(req && req.result); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); }); }

const Local = {
  name: '이 기기에만 (서버로 보내지 않음)', keys: new Set(), urls: new Map(), mem: new Map(), db: null,
  async init() { try { this.db = await idbOpen(); (await idbDo(this.db, 'readonly', s => s.getAllKeys())).forEach(k => this.keys.add(k)); } catch (e) { this.db = null; this.name = '임시 메모리 (새로고침하면 사라짐)'; } },
  has(k) { return this.keys.has(k); },
  count() { return this.keys.size; },
  all() { return [...this.keys]; },
  async rec(k) { return this.db ? idbDo(this.db, 'readonly', s => s.get(k)) : this.mem.get(k); },
  async thumbURL(k) { if (this.urls.has(k)) return this.urls.get(k); const r = await this.rec(k); if (!r) return null; const u = URL.createObjectURL(r.thumb); this.urls.set(k, u); return u; },
  async blob(k, thumb) { const r = await this.rec(k); return r ? (thumb ? r.thumb : r.full) : null; },
  async put(k, full, thumb) { const r = { full, thumb, at: Date.now() }; if (this.db) await idbDo(this.db, 'readwrite', s => s.put(r, k)); else this.mem.set(k, r); this.keys.add(k); this.drop(k); },
  async del(k) { if (this.db) await idbDo(this.db, 'readwrite', s => s.delete(k)); else this.mem.delete(k); this.keys.delete(k); this.drop(k); },
  drop(k) { const u = this.urls.get(k); if (u) { URL.revokeObjectURL(u); this.urls.delete(k); } }
};

const store = Local;

/* ============ 사진 처리 ============ */
async function decode(blob) {
  const url = URL.createObjectURL(blob);
  try { const img = new Image(); img.src = url; await img.decode(); return img; } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
function encode(img, max, q) {
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  const s = Math.min(1, max / Math.max(iw, ih)), w = Math.round(iw * s), h = Math.round(ih * s);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, w, h);
  return new Promise((res, rej) => c.toBlob(b => { c.width = c.height = 0; b ? res(b) : rej(new Error('사진을 변환하지 못했어요')); }, 'image/jpeg', q));
}
async function savePhoto(k, file) {
  const img = await decode(file);
  const full = await encode(img, 4096, 0.92);   // 원본 보관 (인쇄용)
  const thumb = await encode(img, 900, 0.82);   // 화면 표시용
  await store.put(k, full, thumb);
}

/* ============ 화면 ============ */
const cal = $('#cal');
$('#modes').innerHTML = MODES.map(([v, l]) => `<button data-v="${v}" aria-label="${v === 7 ? '한 달 달력' : v + '열'}">${l}</button>`).join('');

function render() {
  const M = monthModel(cur), today = keyOf(new Date());
  $('#ttl').textContent = `${M.y}년 ${M.m + 1}월`;
  const filled = M.days.filter(k => store.has(k)).length;
  $('#prog').innerHTML = `<b>${filled}</b> / ${M.n}일 채움`;
  for (const b of $('#modes').children) b.setAttribute('aria-pressed', String(+b.dataset.v === S.mode));
  const month = S.mode === 7;
  cal.className = month ? 'month' : 'grid';
  cal.style.setProperty('--rows', M.weeks); cal.style.setProperty('--cols', S.mode);
  $('#wk').hidden = !month;
  $('#wk').innerHTML = Array.from({ length: 7 }, (_, i) => { const w = (S.fw + i) % 7; return `<div class="w${w}">${WD[w]}</div>`; }).join('');
  const list = month ? M.cells : M.days;
  cal.innerHTML = list.map(k => {
    if (!k) return '<div class="blank"></div>';
    const d = parseKey(k), w = d.getDay();
    return `<button class="cell w${w}${k === today ? ' today' : ''}" data-k="${k}" aria-label="${d.getMonth() + 1}월 ${d.getDate()}일"><img alt=""><b>${d.getDate()}</b>${month ? '' : `<i>${WD[w]}</i>`}</button>`;
  }).join('');
  for (const el of cal.querySelectorAll('.cell')) {
    const k = el.dataset.k; if (!store.has(k)) continue;
    store.thumbURL(k).then(u => { if (!u || !el.isConnected) return; const img = el.querySelector('img'); img.onload = () => el.classList.add('has'); img.src = u; });
  }
  $('#banner').hidden = store.has(today);
}

function go(delta) { cur = new Date(cur.getFullYear(), cur.getMonth() + delta, 1); render(); cal.scrollTop = 0; }
function goToday() { const t = new Date(); cur = new Date(t.getFullYear(), t.getMonth(), 1); render(); scrollToToday(); }
function scrollToToday() { const el = cal.querySelector('.today'); if (el && S.mode !== 7) el.scrollIntoView({ block: 'center' }); }
function setMode(v) { if (v === S.mode) return; S.mode = v; saveS(); render(); scrollToToday(); }

$('#bPrev').onclick = () => go(-1);
$('#bNext').onclick = () => go(1);
$('#ttl').onclick = goToday;
$('#modes').onclick = e => { const b = e.target.closest('button'); if (b) setMode(+b.dataset.v); };
cal.onclick = e => { const c = e.target.closest('.cell'); if (c) openDay(c.dataset.k); };
$('#fab').onclick = () => { goToday(); openDay(keyOf(new Date())); };
$('#banner').onclick = $('#fab').onclick;

// 스와이프(월 이동) · 핀치(보기 전환)
let t0 = null, pinch0 = 0;
const dist = ts => Math.hypot(ts[0].clientX - ts[1].clientX, ts[0].clientY - ts[1].clientY);
cal.addEventListener('touchstart', e => {
  if (e.touches.length === 2) { pinch0 = dist(e.touches); t0 = null; }
  else if (e.touches.length === 1) t0 = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
}, { passive: true });
cal.addEventListener('touchmove', e => { if (e.touches.length === 2) e.preventDefault(); }, { passive: false });
cal.addEventListener('touchend', e => {
  if (pinch0 && e.touches.length < 2) {
    const ch = e.changedTouches, all = [...e.touches, ...ch];
    if (all.length >= 2) {
      const r = dist(all) / pinch0, i = ZOOM.indexOf(S.mode);
      if (r > 1.2 && i < ZOOM.length - 1) setMode(ZOOM[i + 1]);
      else if (r < 0.83 && i > 0) setMode(ZOOM[i - 1]);
    }
    pinch0 = 0; return;
  }
  if (!t0) return;
  const dx = e.changedTouches[0].clientX - t0.x, dy = e.changedTouches[0].clientY - t0.y;
  if (Date.now() - t0.t < 600 && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
  t0 = null;
}, { passive: true });
document.addEventListener('gesturestart', e => e.preventDefault());

// 다이얼로그 공통
for (const d of document.querySelectorAll('dialog')) {
  d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
}

/* ============ 날짜 화면 ============ */
let dayKey = null, delArm = 0;
async function openDay(k) {
  dayKey = k; delArm = 0;
  const d = parseKey(k);
  $('#dTitle').textContent = `${d.getMonth() + 1}월 ${d.getDate()}일 (${WD[d.getDay()]})`;
  $('#dDel').classList.remove('arm');
  $('#dDay').showModal();
  await showDayPhoto();
}
async function showDayPhoto() {
  const img = $('#dImg'), has = store.has(dayKey);
  $('#dDel').disabled = !has;
  $('#dCam').querySelector('span').textContent = has ? '다시 찍기' : '카메라로 찍기';
  if (img.src.startsWith('blob:')) URL.revokeObjectURL(img.src);
  img.hidden = true; img.removeAttribute('src');
  $('#dEmpty').hidden = has;
  if (!has) return;
  const k = dayKey;
  try {
    const u = await store.thumbURL(k); if (k !== dayKey) return;
    img.src = u; img.hidden = false;
    const b = await store.blob(k, false); if (k !== dayKey || !b) return; // 큰 사진으로 교체
    img.src = URL.createObjectURL(b);
  } catch (e) {}
}
$('#dCam').onclick = () => $('#fCam').click();
$('#dLib').onclick = () => $('#fLib').click();
$('#dDel').onclick = async () => {
  if (!delArm) { delArm = 1; $('#dDel').classList.add('arm'); setTimeout(() => { delArm = 0; $('#dDel').classList.remove('arm'); }, 3000); return; }
  try { await store.del(dayKey); toast('삭제했어요'); render(); showDayPhoto(); } catch (e) { toast('삭제하지 못했어요'); }
};
// 고른 날짜와 사진을 찍은 날짜가 다르면 어디에 넣을지 물어보기
const dayLabel = (k, ref) => { const d = parseKey(k); return (ref && ref.slice(0, 4) !== k.slice(0, 4) ? `${d.getFullYear()}년 ` : '') + `${d.getMonth() + 1}월 ${d.getDate()}일`; };
function askMismatch(k, shot) {
  return new Promise(res => {
    const d = $('#dMis'); let done = false;
    const fin = v => { if (done) return; done = true; d.onclose = null; if (d.open) d.close(); res(v); };
    $('#mText').textContent = `이 사진은 ${dayLabel(shot, k)}에 찍은 사진이에요.`;
    $('#mHere').textContent = `${dayLabel(k, shot)}에 넣기 (고른 날짜)`;
    $('#mShot').textContent = `${dayLabel(shot, k)}에 넣기 (찍은 날짜)`;
    $('#mNote').textContent = store.has(shot) ? `${dayLabel(shot, k)}에는 이미 사진이 있어서, 그쪽에 넣으면 바뀌어요.` : '';
    $('#mHere').onclick = () => fin('here'); $('#mShot').onclick = () => fin('shot');
    d.onclose = () => fin('cancel');
    d.showModal();
  });
}
async function onPicked(input) {
  const f = input.files && input.files[0], fromCam = input.id === 'fCam'; input.value = ''; if (!f || !dayKey) return;
  let k = dayKey;
  let shot = null; try { shot = await shotDate(await lib.exif(), f); } catch (e) {}
  if (shot && shot !== k) {
    const c = await askMismatch(k, shot);
    if (c === 'cancel') return;
    if (c === 'shot') {
      k = dayKey = shot; const d = parseKey(k);
      $('#dTitle').textContent = `${d.getMonth() + 1}월 ${d.getDate()}일 (${WD[d.getDay()]})`;
      cur = new Date(d.getFullYear(), d.getMonth(), 1); render();
    }
  }
  const btns = [$('#dCam'), $('#dLib')];
  btns.forEach(b => b.disabled = true);
  const el = cal.querySelector(`[data-k="${k}"]`); if (el) el.classList.add('busy');
  $('#dEmpty').hidden = true; $('#dImg').hidden = false; $('#dImg').src = URL.createObjectURL(f);
  try {
    await savePhoto(k, f); render(); toast('저장했어요'); if (k === dayKey) showDayPhoto();
    // 카메라로 찍은 사진은 사진 앱에도 남길 수 있게 저장 창 띄우기 (웹앱은 사진 앱에 직접 저장할 수 없음)
    if (fromCam && S.toPhotos) saveFile(`PhotoCalendar-${k}.jpg`, f, { keep: true, title: '사진 앱에도 저장',
      hint: "'공유 / 저장'을 누른 뒤 '이미지 저장'을 고르면 사진 앱에 들어가요. 필요 없으면 닫기를 누르세요." });
  }
  catch (e) { toast('저장하지 못했어요: ' + (e.message || e)); render(); if (k === dayKey) showDayPhoto(); }
  finally { btns.forEach(b => b.disabled = false); }
}
$('#fCam').onchange = e => onPicked(e.target);
$('#fLib').onchange = e => onPicked(e.target);

/* ============ 여러 장 넣기 / 백업 ============ */
// 사진 속 촬영 정보(EXIF)에서 찍은 날짜 읽기
async function shotDate(ex, f) {
  try {
    const t = await ex.parse(f, { tiff: true, exif: true, xmp: true, silentErrors: true });
    if (!t) return null;
    for (const v of [t.DateTimeOriginal, t.CreateDate, t.DateTimeDigitized, t.DateCreated, t.ModifyDate]) {
      if (v instanceof Date && !isNaN(v)) return keyOf(v);
      const m = typeof v === 'string' && v.match(/^(\d{4})[:-](\d{2})[:-](\d{2})/);
      if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    }
  } catch (e) {}
  return null;
}
// 날짜를 못 읽은 사진: 한 장씩 보여 주고 날짜를 직접 정해서 넣기
let askQ = [], askURL = null;
function firstEmptyDay() { const M = monthModel(cur); return M.days.find(k => !store.has(k)) || keyOf(new Date()); }
function askDates(files) { askQ = files.slice(); askNext(); }
function askNext() {
  if (askURL) { URL.revokeObjectURL(askURL); askURL = null; }
  if (!askQ.length) { $('#dAsk').close(); return; }
  const f = askQ[0];
  $('#aTitle').textContent = `날짜 정하기 (${askQ.length}장 남음)`;
  askURL = URL.createObjectURL(f); $('#aImg').src = askURL;
  $('#aDate').value = firstEmptyDay(); aDateNote();
  if (!$('#dAsk').open) $('#dAsk').showModal();
}
function aDateNote() { const v = $('#aDate').value; $('#aNote').textContent = v && store.has(v) ? '이 날짜에는 이미 사진이 있어요. 넣으면 바뀌어요.' : ''; }
$('#aDate').oninput = aDateNote;
$('#aSkip').onclick = () => { askQ.shift(); askNext(); };
$('#aPut').onclick = async () => {
  const k = $('#aDate').value; if (!KEY_RE.test(k)) { toast('날짜를 골라 주세요'); return; }
  const btn = $('#aPut'); btn.disabled = true;
  try { await savePhoto(k, askQ[0]); const d = parseKey(k); cur = new Date(d.getFullYear(), d.getMonth(), 1); render(); toast(`${d.getMonth() + 1}월 ${d.getDate()}일에 넣었어요`, 1500); askQ.shift(); askNext(); }
  catch (e) { toast('저장하지 못했어요: ' + (e.message || e)); }
  finally { btn.disabled = false; }
};
$('#dAsk').addEventListener('close', () => { askQ = []; if (askURL) { URL.revokeObjectURL(askURL); askURL = null; } });

$('#sBulk').onclick = () => $('#fBulk').click();
$('#fBulk').onchange = async e => {
  let files = [...e.target.files]; e.target.value = ''; if (!files.length) return;
  $('#dSet').close();
  try {
    // zip이면 풀어서 이미지만
    const out = [];
    for (const f of files) {
      if (/\.zip$/i.test(f.name) || f.type.includes('zip')) {
        const Z = await lib.zip(), z = await Z.loadAsync(f);
        for (const ent of Object.values(z.files)) if (!ent.dir && /\.(jpe?g|png|webp|heic)$/i.test(ent.name)) out.push(new File([await ent.async('blob')], ent.name.split('/').pop(), { type: 'image/jpeg' }));
      } else out.push(f);
    }
    files = out;
    let ex = null; try { ex = await lib.exif(); } catch (err) {}
    let added = 0, skipped = 0, failed = 0; const undated = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      toast(`${i + 1} / ${files.length} 넣는 중…`, 60000);
      let k = null;
      const m = f.name.match(/(\d{4})-(\d{2})-(\d{2})/); // 백업 파일 이름
      if (m) k = `${m[1]}-${m[2]}-${m[3]}`;
      if (!k && ex) k = await shotDate(ex, f);
      if (!k) { undated.push(f); continue; }
      if (store.has(k)) { skipped++; continue; }
      try { await savePhoto(k, f); added++; } catch (err) { failed++; }
    }
    render();
    toast(`${added}장 추가` + (skipped ? ` · 이미 사진 있는 날 ${skipped}장 건너뜀` : '') + (failed ? ` · 저장 실패 ${failed}장` : '') + (undated.length ? ` · 날짜를 못 읽은 ${undated.length}장은 직접 정해 주세요` : ''), 5000);
    if (undated.length) askDates(undated);
  } catch (err) { toast('불러오지 못했어요: ' + (err.message || err), 4000); }
};

$('#sBackup').onclick = async () => {
  const keys = store.all().sort(); if (!keys.length) { toast('아직 사진이 없어요'); return; }
  try {
    const Z = await lib.zip(), z = new Z();
    for (let i = 0; i < keys.length; i++) { toast(`백업 준비 ${i + 1} / ${keys.length}`, 60000); z.file(keys[i] + '.jpg', await store.blob(keys[i], false)); }
    const blob = await z.generateAsync({ type: 'blob', compression: 'STORE' });
    toast('백업 파일이 준비됐어요', 1500);
    saveFile(`PhotoCalendar-backup-${keyOf(new Date())}.zip`, blob);
  } catch (e) { toast('백업 실패: ' + (e.message || e), 4000); }
};

/* ============ 파일 저장 ============
   만들어진 파일을 '저장' 창에 올려 두고, 사용자가 버튼을 누르면 아이폰 공유 시트(사진 저장·파일 저장·AirDrop·인쇄)를 연다.
   (공유 시트는 버튼을 누른 직후에만 열 수 있어서, 오래 걸리는 렌더링 뒤에 한 번 더 누르게 함)
   나중에 Capacitor 앱에서는 이 함수만 @capacitor/filesystem + @capacitor/share로 바꾸면 됨 */
const MIME = { jpg: 'image/jpeg', png: 'image/png', pdf: 'application/pdf', zip: 'application/zip', ics: 'text/calendar' };
let ready = null;
function saveFile(name, data, opt = {}) {
  const ext = name.split('.').pop().toLowerCase();
  const file = new File([data], name, { type: MIME[ext] || 'application/octet-stream' });
  ready = file;
  $('#rName').textContent = name;
  $('#rSize').textContent = (file.size / 1048576).toFixed(file.size > 1048576 ? 1 : 2) + ' MB';
  const canShare = !!(navigator.canShare && navigator.canShare({ files: [file] }));
  $('#rShare').hidden = !canShare;
  $('#rTitle').textContent = opt.title || '파일 준비 완료';
  $('#rHint').textContent = opt.hint && canShare ? opt.hint : ext === 'ics' ? "'공유/저장'에서 캘린더를 고르거나, '다운로드' 후 열면 캘린더에 추가돼요."
    : canShare ? "'공유/저장'을 누르면 사진 앱 저장, 파일 앱 저장, AirDrop, 인쇄를 고를 수 있어요." : '';
  if (!opt.keep) for (const d of document.querySelectorAll('dialog[open]')) if (d.id !== 'dReady') d.close();
  if (!$('#dReady').open) $('#dReady').showModal();
}
$('#rShare').onclick = async () => {
  if (!ready) return;
  try { await navigator.share({ files: [ready], title: ready.name }); $('#dReady').close(); }
  catch (e) { if (e.name !== 'AbortError') toast('공유하지 못했어요. 다운로드를 눌러 주세요.'); }
};
$('#rDown').onclick = () => {
  if (!ready) return;
  const a = document.createElement('a'); a.href = URL.createObjectURL(ready); a.download = ready.name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
};
$('#dReady').addEventListener('close', () => { ready = null; });

/* ============ 설정 ============ */
$('#bSet').onclick = () => {
  $('#sTime').value = S.time; $('#sFw').value = String(S.fw); $('#sToPhotos').checked = S.toPhotos;
  $('#sWhere').textContent = store.name; $('#sCount').textContent = store.count() + '장';
  $('#dSet').showModal();
};
$('#sTime').onchange = e => { if (e.target.value) { S.time = e.target.value; saveS(); } };
$('#sFw').onchange = e => { S.fw = +e.target.value; saveS(); render(); };
$('#sToPhotos').onchange = e => { S.toPhotos = e.target.checked; saveS(); };
$('#sIcs').onclick = async () => {
  const [h, mi] = S.time.split(':'), t = new Date(), now = new Date();
  const ds = `${t.getFullYear()}${pad(t.getMonth() + 1)}${pad(t.getDate())}`;
  const st = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}T${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}00Z`;
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//PhotoCalendar//KO', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT',
    `UID:photocal-daily-${Date.now()}@photocal`, `DTSTAMP:${st}`, `DTSTART:${ds}T${h}${mi}00`, 'DURATION:PT10M', 'RRULE:FREQ=DAILY',
    'SUMMARY:📷 오늘의 사진 찍기', 'DESCRIPTION:포토달력에 오늘의 한 장을 남겨주세요.',
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:오늘의 사진 찍기', 'TRIGGER:PT0M', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  saveFile('PhotoCalendar-reminder.ics', ics);
};

/* ============ 내보내기 ============ */
$('#xPaper').innerHTML = Object.entries(PAPERS).map(([k, v]) => `<option value="${k}">${v[2]}</option>`).join('');
let xYear = false, xLay = 7; // xLay: 7=달력형, 4·5·6 = N×N 이어붙이기
function pagePx(paper, dpi) {
  const [w, h] = PAPERS[paper], wi = w / 25.4, hi = h / 25.4;
  let d = dpi; if (wi * d * hi * d > MAXPX) d = Math.floor(Math.sqrt(MAXPX / (wi * hi)));
  return { W: Math.round(wi * d), H: Math.round(hi * d), dpi: d, mm: [w, h] };
}
function syncExp() {
  const P = pagePx(S.paper, S.dpi);
  $('#xPaper').value = S.paper;
  for (const [id, v] of [['#xDpi', String(S.dpi)], ['#xFmt', S.fmt], ['#xRange', xYear ? 'y' : 'm']]) for (const b of $(id).children) b.setAttribute('aria-pressed', String(b.dataset.v === v));
  $('#xYear').textContent = `${cur.getFullYear()}년 전체`;
  $('#xPx').textContent = `${P.W} × ${P.H} px`;
  $('#xNote').textContent = P.dpi < S.dpi ? `아이폰 브라우저 한도 때문에 ${P.dpi}dpi로 맞췄어요. A3를 더 높은 해상도로 뽑으려면 앱 버전이 필요해요.` : (S.dpi >= 300 ? '인쇄용으로 충분한 해상도예요.' : '');
  for (const b of $('#xLay').children) b.setAttribute('aria-pressed', String(+b.dataset.v === xLay));
  const n = allPages().length;
  $('#xLayNote').textContent = xLay === 7 ? '한 달을 요일에 맞춘 달력 한 장으로 출력해요.'
    : `하루 한 칸씩 ${xLay}×${xLay}(${xLay * xLay}일)로 이어서 채워요. 한 달에 ${Math.ceil(31 / (xLay * xLay))}쪽 안팎이고, 세로 용지에 꽉 맞아요.`;
  $('#xFmtNote').textContent = (S.fmt === 'pdf' ? `모두 ${n}쪽짜리 PDF 한 파일로 저장해요.` : n > 1 ? `이미지 ${n}장을 zip 하나로 묶어 저장해요.` : '') ;
  $('#xTitle').checked = S.title; $('#xNums').checked = S.nums; $('#xGap').checked = S.gap;
}
const FONT = '-apple-system,"Apple SD Gothic Neo","Noto Sans KR",system-ui,sans-serif';
const wdColor = w => w === 0 ? '#e0402b' : w === 6 ? '#2f6fd6' : '#1b1918';
function drawTitle(x, y, m, left, top, th, right, rightEdge) {
  const base = top + th * 0.8; x.textAlign = 'left'; x.textBaseline = 'alphabetic';
  x.fillStyle = '#1b1918'; x.font = `800 ${th * 0.8}px ${FONT}`; x.fillText(String(m + 1), left, base);
  const nx = left + x.measureText(String(m + 1)).width + th * 0.18;
  x.font = `700 ${th * 0.2}px ${FONT}`; x.fillText(EN[m], nx, base - th * 0.3);
  x.font = `400 ${th * 0.17}px ${FONT}`; x.fillStyle = '#8a837e'; x.fillText(String(y), nx, base - th * 0.04);
  if (right) { x.textAlign = 'right'; x.font = `600 ${th * 0.17}px ${FONT}`; x.fillText(right, rightEdge, base - th * 0.04); x.textAlign = 'left'; }
}
// 사진 한 칸: 칸을 꽉 채우도록 가운데 기준으로 잘라 그림 (사진 원본 해상도 그대로 사용)
async function drawCell(x, k, cx, cy, cw, ch, opt, thumbs, style) {
  let bmp = null; if (store.has(k)) { try { bmp = await bitmapOf(k, thumbs); } catch (e) {} }
  if (bmp) {
    const s = Math.max(cw / bmp.width, ch / bmp.height), sw = cw / s, sh = ch / s;
    x.imageSmoothingQuality = 'high';
    x.drawImage(bmp, (bmp.width - sw) / 2, (bmp.height - sh) / 2, sw, sh, cx, cy, cw, ch);
    bmp.close && bmp.close();
  } else { x.fillStyle = '#f0ece8'; x.fillRect(cx, cy, cw, ch); }
  if (!opt.nums) return;
  const d = parseKey(k), w = d.getDay(), u = Math.min(cw, ch);
  const fs = style === 'grid' ? cw * 0.15 : u * 0.17, p = style === 'grid' ? cw * 0.06 : u * 0.06;
  x.textAlign = 'left'; x.textBaseline = 'alphabetic';
  const ink = () => { if (bmp) { x.shadowColor = 'rgba(0,0,0,.55)'; x.shadowBlur = fs * 0.25; x.fillStyle = '#fff'; } else x.fillStyle = wdColor(w); };
  x.font = `700 ${fs}px ${FONT}`; ink(); x.fillText(String(d.getDate()), cx + p, cy + p + fs * 0.8);
  if (style === 'grid') { x.font = `600 ${fs * 0.45}px ${FONT}`; ink(); x.fillText(WD[w], cx + p, cy + ch - p); }
  x.shadowColor = 'transparent'; x.shadowBlur = 0;
}
// N×N 배치: 그 달의 날짜를 N×N칸씩 이어서 한 쪽에. 칸은 화면과 같은 3:4 비율
async function renderGrid(pg, N, W, H, opt, thumbs) {
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, W, H);
  const sh = Math.min(W, H), mg = sh * 0.045, th = opt.title ? sh * 0.12 : 0, gap = opt.gap ? sh * 0.006 : 0;
  const aw = W - 2 * mg, ah = H - 2 * mg - th;
  let cw = (aw - (N - 1) * gap) / N, ch = cw * 4 / 3;
  if (ch * N + (N - 1) * gap > ah) { ch = (ah - (N - 1) * gap) / N; cw = ch * 3 / 4; }
  const gw = N * cw + (N - 1) * gap, ox = mg + (aw - gw) / 2, oy = mg + th;
  if (opt.title) drawTitle(x, pg.y, pg.m, ox, mg, th, pg.n > 1 ? `${pg.p + 1} / ${pg.n}` : '', ox + gw);
  const days = monthModel(new Date(pg.y, pg.m, 1)).days.slice(pg.p * N * N, (pg.p + 1) * N * N);
  for (let i = 0; i < days.length; i++) await drawCell(x, days[i], ox + (i % N) * (cw + gap), oy + Math.floor(i / N) * (ch + gap), cw, ch, opt, thumbs, 'grid');
  return c;
}
function pagesFor(y, m, lay) {
  if (lay === 7) return [{ y, m, p: 0, n: 1 }];
  const n = Math.ceil(new Date(y, m + 1, 0).getDate() / (lay * lay));
  return Array.from({ length: n }, (_, p) => ({ y, m, p, n }));
}
function allPages() { const y = cur.getFullYear(); return (xYear ? [...Array(12).keys()] : [cur.getMonth()]).flatMap(m => pagesFor(y, m, xLay)); }
const renderAny = (pg, W, H, opt, thumbs) => xLay === 7 ? renderPage(pg.y, pg.m, W, H, opt, thumbs) : renderGrid(pg, xLay, W, H, opt, thumbs);
async function bitmapOf(k, thumb) { const b = await store.blob(k, thumb); return b ? createImageBitmap(b) : null; }
async function renderPage(y, m, W, H, opt, thumbs) {
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, W, H);
  const M = monthModel(new Date(y, m, 1)), sh = Math.min(W, H);
  const mg = sh * 0.045, th = opt.title ? sh * 0.12 : 0, hh = sh * 0.04, gap = opt.gap ? sh * 0.005 : 0;
  const cw = (W - 2 * mg - 6 * gap) / 7, ch = (H - 2 * mg - th - hh - (M.weeks - 1) * gap) / M.weeks;
  x.textBaseline = 'alphabetic';
  if (opt.title) drawTitle(x, y, m, mg, mg, th, '', W - mg);
  x.textAlign = 'center'; x.font = `700 ${hh * 0.48}px ${FONT}`;
  for (let i = 0; i < 7; i++) { const w = (S.fw + i) % 7; x.fillStyle = wdColor(w); x.fillText(WD[w], mg + i * (cw + gap) + cw / 2, mg + th + hh * 0.66); }
  for (let i = 0; i < M.cells.length; i++) {
    const k = M.cells[i]; if (!k) continue;
    await drawCell(x, k, mg + (i % 7) * (cw + gap), mg + th + hh + Math.floor(i / 7) * (ch + gap), cw, ch, opt, thumbs, 'month');
  }
  return c;
}
const toBlob = (c, type, q) => new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('이미지를 만들지 못했어요 (용량 부족일 수 있어요)')), type, q));
const freeCanvas = c => { c.width = c.height = 0; };

let pvJob = 0;
async function preview() {
  const job = ++pvJob, P = pagePx(S.paper, 72), scale = 640 / Math.max(P.W, P.H);
  const c = await renderAny(allPages()[0], Math.round(P.W * scale * 1.5), Math.round(P.H * scale * 1.5), S, true);
  if (job !== pvJob) return;
  const pv = $('#pv'); pv.width = c.width; pv.height = c.height; pv.getContext('2d').drawImage(c, 0, 0); freeCanvas(c);
}
// 4·5·6열 배치는 세로 비율(3:4)이라 가로 용지면 세로로 바꿔 줌
function setLay(v) { xLay = v; if (v !== 7 && PAPERS[S.paper][0] > PAPERS[S.paper][1]) { S.paper = S.paper.replace('l', 'p'); saveS(); } }
$('#bExp').onclick = () => { setLay(S.mode); syncExp(); $('#dExp').showModal(); preview(); };
const segPick = (id, fn) => { $(id).onclick = e => { const b = e.target.closest('button'); if (b) { fn(b.dataset.v); saveS(); syncExp(); preview(); } }; };
segPick('#xDpi', v => S.dpi = +v);
segPick('#xFmt', v => S.fmt = v);
segPick('#xRange', v => xYear = v === 'y');
segPick('#xLay', v => setLay(+v));
$('#xPaper').onchange = e => { S.paper = e.target.value; saveS(); syncExp(); preview(); };
for (const [id, f] of [['#xTitle', 'title'], ['#xNums', 'nums'], ['#xGap', 'gap']]) $(id).onchange = e => { S[f] = e.target.checked; saveS(); preview(); };

$('#xGo').onclick = async () => {
  const btn = $('#xGo'), P = pagePx(S.paper, S.dpi), y = cur.getFullYear(), pages = allPages();
  const suf = xLay === 7 ? '' : `-${xLay}x${xLay}`;
  const nm = pg => `PhotoCalendar-${y}-${pad(pg.m + 1)}${suf}` + (pg.n > 1 ? `-${pg.p + 1}` : '');
  btn.disabled = true;
  try {
    let name, out;
    if (S.fmt === 'pdf') {
      const jsPDF = await lib.pdf(), [wmm, hmm] = P.mm, ori = wmm > hmm ? 'landscape' : 'portrait';
      const doc = new jsPDF({ orientation: ori, unit: 'mm', format: [wmm, hmm], compress: true });
      for (let i = 0; i < pages.length; i++) {
        btn.textContent = `${i + 1} / ${pages.length} 만드는 중…`;
        const c = await renderAny(pages[i], P.W, P.H, S, false);
        const b = await toBlob(c, 'image/jpeg', 0.93); freeCanvas(c);
        if (i) doc.addPage([wmm, hmm], ori);
        doc.addImage(new Uint8Array(await b.arrayBuffer()), 'JPEG', 0, 0, wmm, hmm, undefined, 'NONE');
      }
      out = doc.output('blob'); name = (xYear ? `PhotoCalendar-${y}${suf}` : `PhotoCalendar-${y}-${pad(pages[0].m + 1)}${suf}`) + '.pdf';
    } else {
      const type = S.fmt === 'png' ? 'image/png' : 'image/jpeg', files = [];
      for (let i = 0; i < pages.length; i++) {
        btn.textContent = `${i + 1} / ${pages.length} 만드는 중…`;
        const c = await renderAny(pages[i], P.W, P.H, S, false);
        files.push([nm(pages[i]) + '.' + S.fmt, await toBlob(c, type, 0.95)]); freeCanvas(c);
      }
      if (files.length === 1) [name, out] = files[0];
      else { const Z = await lib.zip(), z = new Z(); files.forEach(([n, b]) => z.file(n, b)); out = await z.generateAsync({ type: 'blob', compression: 'STORE' }); name = (xYear ? `PhotoCalendar-${y}` : `PhotoCalendar-${y}-${pad(pages[0].m + 1)}`) + `${suf}-${S.fmt.toUpperCase()}.zip`; }
    }
    saveFile(name, out);
  } catch (e) { toast('내보내기 실패: ' + (e.message || e), 4000); }
  finally { btn.disabled = false; btn.textContent = '내보내기'; }
};

/* ============ 시작 ============ */
(async () => {
  await Local.init(); render(); scrollToToday();
  // 브라우저가 저장 공간을 임의로 비우지 않도록 요청
  try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) {}
})();
// 오프라인 실행 · 홈 화면 앱
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}

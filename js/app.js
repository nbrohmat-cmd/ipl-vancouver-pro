/* ============================================================
   IPL Warga Vancouver Ext — Frontend PWA (Metode PRO)
   SPA instan: data dimuat sekali → semua filter, pencarian, laporan dihitung di browser.
   Transport: fetch POST ke Apps Script /exec (REST JSON, text/plain tanpa preflight CORS).
   Cache: localStorage (warga) / sessionStorage (pengurus) → tampil seketika, segarkan di latar.
   ============================================================ */
'use strict';

// ════════════════════════════════════════════════════════════
// BAGIAN 1: STATE & UTILITAS
// ════════════════════════════════════════════════════════════
const S = {
  st: null,            // state dari server
  peran: 'WARGA',
  token: '',
  page: 'dasbor',
  periode: '',         // YYYY-MM untuk dasbor & kas
  kavSel: '',          // kavling aktif di Cek Status / Bayar
  pay: null,           // state wizard bayar
  ker: null,           // state formulir keringanan
  tab: { validasi: 'antrean', laporan: 'tahunan' },
  filters: {},
  charts: {},
  loading: false,
  online: true
};
const BLN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const BLS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const KAT_KELUAR = { GAJI_SATPAM: ['Gaji Satpam', 'bi-shield-check', '#166534'], SAMPAH: ['Sampah', 'bi-trash3', '#0f766e'], KEBERSIHAN: ['Kebersihan', 'bi-flower1', '#14b8a6'], PJU: ['Listrik PJU', 'bi-lightbulb', '#1d4ed8'], KONSUMSI: ['Konsumsi', 'bi-cup-hot', '#a16207'], PERBAIKAN: ['Perbaikan', 'bi-tools', '#ea580c'], PEMBELIAN: ['Pembelian', 'bi-bag', '#7c3aed'], ADMIN_BANK: ['Ops & Adm Bank', 'bi-bank', '#64748b'], LAINNYA: ['Lain-lain', 'bi-three-dots', '#94a3b8'] };
const SUMBER = { SUBSIDI_JAYALAND: 'Subsidi Jaya Land', NVE: 'Pendapatan NVE', BUNGA_BANK: 'Bunga Bank', SEWA_FASILITAS: 'Sewa / Fasilitas', LAINNYA: 'Lainnya' };
const KONDISI = { DIHUNI: 'Dihuni', BELUM_DITEMPATI: 'Belum Ditempati', TANAH_KOSONG: 'Tanah Kosong' };
const STLBL = { L: 'Lunas', M: 'Menunggu', P: 'Sebagian', T: 'Menunggak', B: 'Belum', X: 'Tidak ditagih' };
const OPSI_KER = { DISKON: 'Diskon Pelunasan', CICILAN: 'Cicilan Bertahap', TUNDA: 'Penundaan Jatuh Tempo' };

const $ = (sel, root) => (root || document).querySelector(sel);
const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
const esc = s => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => { if (typeof v === 'number') return v; let s = String(v === undefined || v === null ? '' : v).replace(/[^0-9.,\-]/g, ''); if (s.indexOf(',') >= 0) s = s.replace(/\./g, '').replace(',', '.'); else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, ''); const n = Number(s); return isNaN(n) ? 0 : n; }; // titik = ribuan (format Indonesia)
const rp = (n, plain) => (plain ? '' : 'Rp ') + Math.round(num(n)).toLocaleString('id-ID');
const rpj = n => { n = num(n); return Math.abs(n) >= 1e6 ? 'Rp ' + (n / 1e6).toLocaleString('id-ID', { maximumFractionDigits: 1 }) + ' jt' : rp(n); };
const pad = n => (n < 10 ? '0' : '') + n;
const addM = (p, k) => { const y = +p.slice(0, 4), m = +p.slice(5, 7) - 1 + k; return (y + Math.floor(m / 12)) + '-' + pad(((m % 12) + 12) % 12 + 1); };
const bln = (p, short) => p === 'AWAL' ? 'Tunggakan Awal' : (short ? BLS : BLN)[+p.slice(5, 7) - 1] + ' ' + p.slice(0, 4);
const tgl = (s, withTime) => {
  if (!s) return '-';
  const d = String(s);
  const out = (+d.slice(8, 10)) + ' ' + BLS[+d.slice(5, 7) - 1] + ' ' + d.slice(0, 4);
  return withTime && d.length > 10 ? out + ', ' + d.slice(11, 16) + ' WIB' : out;
};
const todayStr = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const ls = {
  get: (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* abaikan */ } },
  del: k => { try { localStorage.removeItem(k); } catch (e) { /* abaikan */ } }
};
const isPeng = () => S.peran === 'BENDAHARA' || S.peran === 'PENGURUS';
const isBend = () => S.peran === 'BENDAHARA';

function terbilang(n) {
  n = Math.floor(Math.abs(num(n)));
  const s = ['', 'Satu', 'Dua', 'Tiga', 'Empat', 'Lima', 'Enam', 'Tujuh', 'Delapan', 'Sembilan', 'Sepuluh', 'Sebelas'];
  const f = x => {
    if (x < 12) return s[x];
    if (x < 20) return f(x - 10) + ' Belas';
    if (x < 100) return f(Math.floor(x / 10)) + ' Puluh' + (x % 10 ? ' ' + f(x % 10) : '');
    if (x < 200) return 'Seratus' + (x - 100 ? ' ' + f(x - 100) : '');
    if (x < 1000) return f(Math.floor(x / 100)) + ' Ratus' + (x % 100 ? ' ' + f(x % 100) : '');
    if (x < 2000) return 'Seribu' + (x - 1000 ? ' ' + f(x - 1000) : '');
    if (x < 1e6) return f(Math.floor(x / 1000)) + ' Ribu' + (x % 1000 ? ' ' + f(x % 1000) : '');
    if (x < 1e9) return f(Math.floor(x / 1e6)) + ' Juta' + (x % 1e6 ? ' ' + f(x % 1e6) : '');
    return f(Math.floor(x / 1e9)) + ' Miliar' + (x % 1e9 ? ' ' + f(x % 1e9) : '');
  };
  return (n === 0 ? 'Nol' : f(n)) + ' Rupiah';
}

function waLink(phone, text) {
  let p = String(phone || '').replace(/[^0-9]/g, '');
  if (p.startsWith('0')) p = '62' + p.slice(1);
  return 'https://wa.me/' + p + '?text=' + encodeURIComponent(text || '');
}
function bukaWA(phone, text) { window.open(waLink(phone, text), '_blank'); }

function salin(teks, label) {
  const done = () => toast((label || 'Teks') + ' disalin', 'ok', 'bi-clipboard-check');
  try {
    if (navigator.clipboard && window.isSecureContext) { navigator.clipboard.writeText(teks).then(done, () => fallback()); return; }
  } catch (e) { /* lanjut ke fallback */ }
  fallback();
  function fallback() {
    const ta = document.createElement('textarea'); ta.value = teks; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); done(); } catch (e) { toast('Salin manual: ' + teks, 'warn'); }
    ta.remove();
  }
}

// ── Panggilan server: REST API Apps Script (fetch) ──
const CFG = window.IPL_CONFIG || {};
const API_URL = CFG.API_URL || '';
const KEY_TOKEN = 'ipl:v1:token', KEY_STATE = 'ipl:v1:state', KEY_ADMIN = 'ipl:v1:admin';
const sst = {
  get: (k, d) => { try { const v = sessionStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set: (k, v) => { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* kuota penuh: abaikan */ } },
  del: k => { try { sessionStorage.removeItem(k); } catch (e) { /* abaikan */ } }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const uid = () => (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
const AKSI_TULIS = /^(bayar\.|keringanan\.|kas\.|mutasi\.|sp\.|kavling\.|cfg\.|crm\.|auth\.gantiPin|data\.segarkan|wa\.(kirim|antrean|template))/;
function errApi(code, message) { const e = new Error(message || 'Gagal'); e.code = code; return e; }

/**
 * rpc(aksi, payload, opsi) → respons utuh {ok, data, message, meta}
 *  • baca: timeout 25 dtk, coba ulang 3× (jeda 0,6 · 2,4 dtk)
 *  • tulis: timeout 90 dtk, 1× coba ulang dengan reqId SAMA (server idempoten → tidak dobel)
 */
async function rpc(action, payload, opt) {
  opt = opt || {};
  if (!API_URL || /GANTI_DENGAN/.test(API_URL)) throw errApi('ERROR', 'API_URL belum diisi di js/config.js');
  const write = opt.write !== undefined ? opt.write : AKSI_TULIS.test(action);
  const reqId = write ? (opt.reqId || uid()) : '';
  const body = JSON.stringify({ action: action, payload: payload || {}, token: opt.token !== undefined ? opt.token : (S.token || ''), reqId: reqId });
  const tries = write ? 2 : 3;
  let last = null;
  for (let i = 0; i < tries; i++) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), write ? 90000 : 25000);
    try {
      const res = await fetch(API_URL, { method: 'POST', body: body, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow', cache: 'no-store', credentials: 'omit', signal: ctl.signal });
      clearTimeout(timer);
      if (!res.ok) throw errApi('NETWORK', 'Server membalas ' + res.status);
      let j;
      try { j = await res.json(); } catch (e) { throw errApi('NETWORK', 'Balasan server tidak valid. Pastikan Web App di-deploy dengan akses "Siapa saja".'); }
      setOnline(true);
      if (j.meta && j.meta.ver) S.lastVer = j.meta.ver;
      if (!j.ok) {
        const e = errApi((j.error && j.error.code) || 'ERROR', (j.error && j.error.message) || 'Gagal');
        if (e.code === 'UNAUTHORIZED' && S.token && opt.token === undefined && action !== 'auth.login') sesiBerakhir();
        throw e;
      }
      return j;
    } catch (e) {
      clearTimeout(timer);
      if (e.code && e.code !== 'NETWORK') throw e; // ditolak server: jangan diulang
      last = e.name === 'AbortError' ? errApi('NETWORK', 'Koneksi lambat — server belum menjawab. Coba lagi.') : (e.code ? e : errApi('NETWORK', 'Koneksi ke server gagal. Periksa internet Anda.'));
      if (i < tries - 1) await sleep(600 * (i + 1) * (i + 1));
    }
  }
  setOnline(false);
  throw last;
}
/** Hanya data. */
function call(action, payload, opt) { return rpc(action, payload, opt).then(j => j.data); }
/** Data + pesan sukses ({data, message}). */
function callMsg(action, payload, opt) { return rpc(action, payload, opt).then(j => ({ data: j.data, message: j.message || 'Berhasil' })); }

/** Token ditolak server → kembali ke tampilan warga (data publik tetap ada). */
function sesiBerakhir(diam) {
  if (!S.token) return;
  S.token = ''; S.peran = 'WARGA';
  sst.del(KEY_TOKEN); sst.del(KEY_ADMIN);
  if (!diam) toast('Sesi pengurus berakhir. Silakan masuk ulang dengan PIN.', 'warn');
  const cached = ls.get(KEY_STATE, null);
  if (cached && cached.kav) setState(cached, true);
  if (NAV.some(n => n.p === S.page && (n.role || n.bend)) || S.page === 'menu') go('dasbor');
  refresh().catch(() => { });
}
/** Segarkan data di latar (UI tidak menunggu). */
function refreshBg() { refresh().catch(e => { if (e.code !== 'UNAUTHORIZED') fail(e); }); }
function setOnline(v) {
  S.online = v;
  const b = $('#onlineBadge'); if (!b) return;
  b.classList.toggle('off', !v);
  const d = new Date();
  $('#onlineTxt').textContent = v ? 'Sistem Online (Sinkron ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ' WIB)' : 'Offline — menampilkan data tersimpan';
}

// ── Toast ──
function toast(msg, type, icon) {
  const t = document.createElement('div');
  t.className = 'toast ' + (type || 'ok');
  const ic = icon || { ok: 'bi-check-circle-fill c-lunas', err: 'bi-x-octagon-fill c-berat', warn: 'bi-exclamation-triangle-fill c-sedang', info: 'bi-info-circle-fill c-teal' }[type || 'ok'];
  t.innerHTML = '<i class="bi ' + ic + '"></i><div class="grow">' + esc(msg) + '</div>';
  $('#toasts').appendChild(t);
  setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity .3s'; setTimeout(() => t.remove(), 300); }, type === 'err' ? 6000 : 3500);
}
const fail = e => toast(e && e.message ? e.message : String(e), 'err');

// ── Tombol loading ──
async function busy(btn, fn) {
  if (btn && btn.disabled) return;
  const html = btn ? btn.innerHTML : '';
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Memproses…'; }
  try { return await fn(); } catch (e) { fail(e); } finally { if (btn && document.body.contains(btn)) { btn.disabled = false; btn.innerHTML = html; } }
}

// ── Modal ──
function modal(o) {
  const root = $('#modalRoot');
  const wrap = document.createElement('div');
  wrap.className = 'modal-back';
  wrap.innerHTML = '<div class="modal ' + (o.size || '') + '" role="dialog" aria-modal="true">' +
    '<div class="modal-h">' + (o.icon ? '<div class="mi" style="' + (o.iconBg ? 'background:' + o.iconBg : '') + '"><i class="bi ' + o.icon + '"></i></div>' : '') +
    '<div class="grow"><h3>' + o.title + '</h3>' + (o.sub ? '<p>' + o.sub + '</p>' : '') + '</div>' +
    (o.headExtra || '') + '<button class="x" aria-label="Tutup" data-close><i class="bi bi-x-lg"></i></button></div>' +
    '<div class="modal-b">' + (o.body || '') + '</div>' + (o.foot ? '<div class="modal-f">' + o.foot + '</div>' : '') + '</div>';
  const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); if (o.onClose) o.onClose(); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  wrap.addEventListener('click', e => { if (e.target === wrap || e.target.closest('[data-close]')) close(); });
  document.addEventListener('keydown', onKey);
  root.appendChild(wrap);
  if (o.onOpen) o.onOpen(wrap, close);
  return { el: wrap, close: close };
}
function konfirmasi(title, pesan, okLabel, danger) {
  return new Promise(resolve => {
    const m = modal({
      title: title, icon: danger ? 'bi-exclamation-triangle' : 'bi-question-circle', iconBg: danger ? 'var(--berat)' : '', size: 'sm',
      body: '<p class="muted">' + pesan + '</p>',
      foot: '<button class="btn ghost" data-close>Batal</button><button class="btn ' + (danger ? 'danger solid' : 'primary') + '" id="cfOk">' + (okLabel || 'Ya, lanjutkan') + '</button>',
      onClose: () => resolve(false)
    });
    $('#cfOk', m.el).onclick = () => { m.el.remove(); resolve(true); };
  });
}
function mintaTeks(title, label, placeholder, wajib) {
  return new Promise(resolve => {
    const m = modal({
      title: title, icon: 'bi-pencil-square', size: 'sm',
      body: '<div class="field"><label>' + label + '</label><textarea class="ta" id="mtTxt" placeholder="' + esc(placeholder || '') + '"></textarea></div>',
      foot: '<button class="btn ghost" data-close>Batal</button><button class="btn primary" id="mtOk">Simpan</button>',
      onClose: () => resolve(null)
    });
    $('#mtTxt', m.el).focus();
    $('#mtOk', m.el).onclick = () => {
      const v = $('#mtTxt', m.el).value.trim();
      if (wajib && !v) { toast('Wajib diisi', 'warn'); return; }
      m.el.remove(); resolve(v);
    };
  });
}

// ── Berkas: pilih, kompres gambar (≤1MB), pratinjau ──
function pilihBerkas(accept) {
  return new Promise(resolve => {
    const inp = $('#hiddenFile');
    inp.value = ''; inp.accept = accept || 'image/*,application/pdf';
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return resolve(null);
      try { resolve(await prosesBerkas(f)); } catch (e) { fail(e); resolve(null); }
    };
    inp.click();
  });
}
function prosesBerkas(f) {
  return new Promise((resolve, reject) => {
    if (f.type === 'application/pdf') {
      if (f.size > 4.5 * 1024 * 1024) return reject(new Error('PDF maksimal 4,5 MB.'));
      const r = new FileReader();
      r.onload = () => resolve({ b64: r.result.split(',')[1], mime: f.type, name: f.name, size: f.size, preview: '' });
      r.onerror = () => reject(new Error('Gagal membaca berkas.'));
      r.readAsDataURL(f); return;
    }
    if (!/^image\//.test(f.type)) return reject(new Error('Gunakan foto (JPG/PNG) atau PDF.'));
    const img = new Image();
    const url = URL.createObjectURL(f);
    img.onload = () => {
      let { width: w, height: h } = img;
      const max = 1600;
      if (Math.max(w, h) > max) { const k = max / Math.max(w, h); w = Math.round(w * k); h = Math.round(h * k); }
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
      let q = 0.82, data = c.toDataURL('image/jpeg', q);
      while (data.length * 0.75 > 1024 * 1024 && q > 0.35) { q -= 0.1; data = c.toDataURL('image/jpeg', q); }
      URL.revokeObjectURL(url);
      resolve({ b64: data.split(',')[1], mime: 'image/jpeg', name: f.name.replace(/\.\w+$/, '') + '.jpg', size: Math.round(data.length * 0.75), preview: data });
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Foto tidak dapat dibaca.')); };
    img.src = url;
  });
}
function filePrevHtml(file, onChange) {
  if (!file) return '';
  return '<div class="file-prev">' + (file.preview ? '<img src="' + file.preview + '" alt="Pratinjau">' : '<div class="pdf"><i class="bi bi-file-earmark-pdf"></i></div>') +
    '<div class="grow"><b class="ellipsis" style="display:block">' + esc(file.name) + '</b><div class="small muted">Terkompresi otomatis · ' + Math.round(file.size / 1024) + ' KB</div>' +
    '<button class="btn ghost sm mt-1" onclick="' + onChange + '"><i class="bi bi-arrow-repeat"></i> Ganti berkas</button></div></div>';
}
function unduhB64(b64, name, mime) {
  try {
    const bin = atob(b64); const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([arr], { type: mime || 'application/pdf' }));
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return true;
  } catch (e) { return false; }
}
function lihatBerkas(fileId, judul) {
  if (!fileId) { toast('Tidak ada berkas terlampir', 'warn'); return; }
  const m = modal({ title: judul || 'Pratinjau Berkas', icon: 'bi-image', size: 'lg', body: '<div id="bkBox" class="center"><div class="sk" style="height:320px"></div></div>', foot: '<button class="btn ghost" data-close><i class="bi bi-x-lg"></i> Tutup</button><button class="btn primary" id="bkDl" disabled><i class="bi bi-download"></i> Unduh</button>' });
  call('berkas.get', { fileId: fileId }).then(d => {
    const src = 'data:' + d.mime + ';base64,' + d.b64;
    $('#bkBox', m.el).innerHTML = /image/.test(d.mime) ? '<img src="' + src + '" style="max-height:70vh;border-radius:12px">' : '<iframe src="' + src + '" style="width:100%;height:70vh;border:0;border-radius:12px"></iframe>';
    const b = $('#bkDl', m.el); b.disabled = false; b.onclick = () => unduhB64(d.b64, d.name, d.mime);
  }).catch(e => { $('#bkBox', m.el).innerHTML = '<div class="empty"><i class="bi bi-exclamation-circle"></i>' + esc(e.message) + '</div>'; });
}

// ── CSV ──
function unduhCSV(rows, nama) {
  const csv = rows.map(r => r.map(c => { const s = String(c === undefined || c === null ? '' : c); return /[",;\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(';')).join('\n');
  const b64 = btoa(unescape(encodeURIComponent('﻿' + csv)));
  unduhB64(b64, nama + '.csv', 'text/csv');
}

// ════════════════════════════════════════════════════════════
// BAGIAN 2: AKSES DATA (dari state lokal)
// ════════════════════════════════════════════════════════════
function KV(kode) {
  const k = S.kavIdx && S.kavIdx[kode];
  if (!k) return null;
  return { kode: k[0], kel: k[1], no: k[2], nama: k[3], tipe: k[4], kond: k[5], aktif: k[6], wa: k[7], cat: k[8], awal: k[9], t: (S.st.tag[k[0]] || { st: {}, tb: 0, tn: 0, dep: 0, tarif: 0 }) };
}
function semuaKav() { return S.st ? S.st.kav.map(k => KV(k[0])) : []; }
function ditagih(k) { return k && k.aktif !== 'N' && (k.t.tarif > 0 || Object.values(k.t.st).some(v => v[1] > 0)); }
function stBulan(k, p) {
  const v = k.t.st[p];
  if (v) return v;
  return [p < (S.st.cfg.periode_mulai_tagihan || '2026-01') ? 'X' : (k.t.tarif > 0 ? 'B' : 'X'), k.t.tarif, k.t.tarif, '', ''];
}
function urutBelum(k) {
  return Object.keys(k.t.st).sort((a, b) => a === 'AWAL' ? -1 : b === 'AWAL' ? 1 : (a < b ? -1 : 1)).filter(p => ['T', 'B', 'P'].includes(k.t.st[p][0]));
}
function levelTunggak(tb) { return tb > 3 ? 'berat' : tb >= 2 ? 'sedang' : tb >= 1 ? 'tunggu' : 'lunas'; }
function keringananAktif(kode) {
  return (S.st.kering || []).find(r => r.kode === kode && ['DIAJUKAN', 'DIVERIFIKASI', 'DISETUJUI'].includes(r.status));
}
function kelompokList() {
  const seen = []; (S.st ? S.st.kav : []).forEach(k => { if (!seen.includes(k[1])) seen.push(k[1]); });
  return seen;
}
function kasBulan(p) { return (S.st.kas.bulan[p]) || { ipl: 0, lain: 0, out: 0, diskon: 0, kat: {}, src: {}, blok: {}, nIpl: 0 }; }
function saldoAkhir(p) {
  const k = S.st.kas;
  if (p <= k.acuan) return p === k.acuan ? k.s0 : null;
  let s = k.s0;
  let q = addM(k.acuan, 1), g = 0;
  while (q <= p && g++ < 240) { const b = kasBulan(q); s += b.ipl + b.lain - b.out; q = addM(q, 1); }
  return s;
}
function kepatuhan(p, filterKel) {
  let tot = 0, lunas = 0, tunggu = 0;
  semuaKav().forEach(k => {
    if (filterKel && k.kel !== filterKel) return;
    const v = stBulan(k, p);
    if (v[0] === 'X' || v[1] <= 0) return;
    tot++;
    if (v[0] === 'L') lunas++; else if (v[0] === 'M') tunggu++;
  });
  return { tot, lunas, tunggu, pct: tot ? Math.round(lunas / tot * 1000) / 10 : 0 };
}

// ════════════════════════════════════════════════════════════
// BAGIAN 3: BOOT, SINKRON & NAVIGASI
// ════════════════════════════════════════════════════════════
const NAV = [
  { p: 'dasbor', t: 'Dasbor Kas & IPL', i: 'bi-grid-1x2' },
  { p: 'status', t: 'Cek Status Rumah', i: 'bi-house-check' },
  { p: 'bayar', t: 'Bayar IPL', i: 'bi-wallet2' },
  { p: 'keringanan', t: 'Keringanan', i: 'bi-hand-thumbs-up', hideFor: [] },
  { p: 'validasi', t: 'Validasi & Bendahara', i: 'bi-patch-check', role: true, cnt: true },
  { p: 'laporan', t: 'Rekap & Laporan', i: 'bi-file-earmark-bar-graph', role: true },
  { p: 'kavling', t: 'Data Kavling', i: 'bi-buildings', role: true },
  { p: 'penagihan', t: 'Penagihan & WA', i: 'bi-whatsapp', role: true },
  { p: 'pengaturan', t: 'Pengaturan', i: 'bi-gear', bend: true }
];
const RENDER = {};
S.tab.penagihan = 'pipeline';

document.addEventListener('DOMContentLoaded', boot);

function boot() {
  const sess = sst.get(KEY_TOKEN, null);
  if (sess && sess.exp > Date.now()) { S.token = sess.token; S.peran = sess.peran; } else sst.del(KEY_TOKEN);
  S.kavSel = ls.get('ipl_kav', '');
  ls.del('ipl_state'); ls.del('ipl_sess'); // kunci versi lama
  updateThemeIcon();
  S.initRoute = bacaRute();
  // Tampilkan instan dari cache lokal (stale-while-revalidate)
  const cached = isPeng() ? sst.get(KEY_ADMIN, null) : ls.get(KEY_STATE, null);
  if (cached && cached.kav) { setState(cached, true); hideSplash(); }
  refresh(true).then(() => hideSplash()).catch(e => { hideSplash(); if (!S.st) showFatal(e); else fail(e); });
  setInterval(cekVersi, 60000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') cekVersi(true); });
  window.addEventListener('popstate', () => { if (S.st) terapkanRute(bacaRute(), true); });
  window.addEventListener('online', () => { setOnline(true); cekVersi(true); });
  window.addEventListener('offline', () => setOnline(false));
  pasangPWA();
}

// ── Rute yang bisa dibagikan: #/status/J10-19 · #/tt/TT-IPL-2026-0104 · #/bayar/J10-19 · #/laporan/kas/2026-09 ──
function bacaRute() {
  const q = new URLSearchParams(location.search);
  const r = { page: '', a: '', b: '', tt: q.get('tt') || '', kav: q.get('kav') || '' };
  const h = decodeURIComponent((location.hash || '').replace(/^#\/?/, '')).split('/').filter(Boolean);
  if (h[0] === 'tt') r.tt = h.slice(1).join('/');
  else { r.page = h[0] || q.get('page') || ''; r.a = h[1] || ''; r.b = h[2] || ''; }
  return r;
}
function terapkanRute(r, noPush) {
  const o = { noPush: !!noPush };
  if (r.tt) { bukaTandaTerima(r.tt, o); return; }
  if (r.kav && S.kavIdx[r.kav.toUpperCase()]) { S.kavSel = r.kav.toUpperCase(); ls.set('ipl_kav', S.kavSel); go('status', o); return; }
  const p = r.page;
  if (p === 'status' && r.a && S.kavIdx[r.a.toUpperCase()]) { S.kavSel = r.a.toUpperCase(); ls.set('ipl_kav', S.kavSel); }
  if (p === 'bayar' && r.a && S.kavIdx[r.a.toUpperCase()] && (!S.pay || S.pay.kode !== r.a.toUpperCase())) { mulaiBayar(r.a.toUpperCase()); return; }
  if (p === 'laporan' && r.a) { S.tab.laporan = r.a; if (/^\d{4}-\d{2}$/.test(r.b)) { S.periode = r.b; S.filters.kasP = r.b; } }
  if (p === 'validasi' && r.a) S.tab.validasi = r.a;
  if (p === 'penagihan' && r.a) S.tab.penagihan = r.a;
  go(p && RENDER[p] ? p : 'dasbor', o);
}
function hashHalaman(page) {
  if (page === 'status' && S.kavSel) return '#/status/' + S.kavSel;
  if (page === 'bayar' && S.pay && S.pay.kode) return '#/bayar/' + S.pay.kode;
  if (page === 'laporan') return '#/laporan/' + (S.tab.laporan || 'tahunan');
  if (page === 'validasi') return '#/validasi/' + (S.tab.validasi || 'antrean');
  if (page === 'dokumen' && TT_CUR) return '#/tt/' + String(TT_CUR.no_tt || TT_CUR.id).replace(/\//g, '-');
  return '#/' + page;
}
function urlPublik() {
  const u = (S.st && S.st.cfg && S.st.cfg.url_publik) || CFG.URL_PUBLIK || (location.origin + location.pathname.replace(/index\.html$/, ''));
  return String(u).replace(/\/+$/, '');
}
function hideSplash() { const s = $('#splash'); if (s) { s.style.opacity = '0'; setTimeout(() => s.remove(), 300); } }
function showFatal(e) {
  $('#main').innerHTML = '<div class="card center mt-6" style="max-width:560px;margin:40px auto"><i class="bi bi-plug" style="font-size:40px;color:var(--berat)"></i><h3 class="mt-2">Aplikasi belum siap</h3><p class="muted mt-2">' + esc(e.message) + '</p><button class="btn primary mt-4" onclick="location.reload()"><i class="bi bi-arrow-clockwise"></i> Muat ulang</button></div>';
}

async function refresh(first) {
  let j = null;
  if (first && window.__BOOT) { // diprefetch oleh index.html sebelum app.js selesai dimuat
    try { j = await window.__BOOT; } catch (e) { j = null; }
    window.__BOOT = null;
    if (j && !j.ok) { if (j.error && j.error.code === 'UNAUTHORIZED' && S.token) { sesiBerakhir(true); } j = null; }
    else if (j) setOnline(true);
  }
  const peng = isPeng();
  if (!j) j = await rpc(peng ? 'admin.bootstrap' : 'app.bootstrap', {});
  const st = j.data;
  if (peng && st.peran === 'WARGA') { sesiBerakhir(); return; }
  setState(st, false, first);
  if (st.peran === 'WARGA') { const c = Object.assign({}, st); delete c.peran; ls.set(KEY_STATE, c); }
  else sst.set(KEY_ADMIN, st);
}
let VER_CEK = 0;
async function cekVersi(paksa) {
  if (document.visibilityState !== 'visible' || !S.st) return;
  // pengurus: tiap 60 dtk · warga: tiap 5 menit / saat tab kembali aktif
  if (!paksa && !isPeng() && Date.now() - VER_CEK < 300000) return;
  VER_CEK = Date.now();
  try {
    const v = await call('app.version', {});
    if (isPeng() && v.peran === 'WARGA') { sesiBerakhir(); return; }
    if (v.ver !== S.st.ver) await refresh();
  } catch (e) { /* offline: abaikan */ }
}

function setState(st, fromCache, first) {
  const firstRender = !S.st;
  S.st = st;
  S.kavIdx = {}; st.kav.forEach(k => { S.kavIdx[k[0]] = k; });
  if (!S.periode || first) S.periode = st.periodeNow;
  if (!fromCache) S.peran = st.peran || S.peran;
  renderChrome();
  if (firstRender) {
    terapkanRute(S.initRoute || bacaRute(), true);
  } else {
    // render ulang halaman aktif tanpa mengganggu input pengguna yang sedang mengetik
    const a = document.activeElement;
    const typing = a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') && $('#pg-' + S.page).contains(a);
    if (!typing && !(S.page === 'bayar' && S.pay && S.pay.step >= 3) && S.page !== 'keringanan' && S.page !== 'dokumen') RENDER[S.page] && RENDER[S.page]();
  }
}

function renderChrome() {
  const c = S.st.cfg;
  $('#hdrNama').textContent = c.nama_aplikasi || 'IPL Warga Vancouver Ext';
  $('#hdrSub').textContent = c.subjudul || '';
  $('#ftBank').textContent = (c.rekening_bank || 'BCA') + ': ' + (c.rekening_no || '');
  $('#ftAn').textContent = c.rekening_an || '';
  $('#ftAlamat').textContent = (c.alamat_sekretariat || '') + (c.hotline ? ' • Hotline: ' + c.hotline : '');
  $('#ftYear').textContent = S.st.now.slice(0, 4);
  // periode
  const sel = $('#selPeriode');
  const opts = [];
  for (let i = -12; i <= 2; i++) opts.push(addM(S.st.periodeNow, i));
  sel.innerHTML = opts.reverse().map(p => '<option value="' + p + '"' + (p === S.periode ? ' selected' : '') + '>' + bln(p) + '</option>').join('');
  // nav
  const cnt = (S.st.pend || 0) + (S.st.keringPend || 0);
  $('#topNav').innerHTML = NAV.filter(n => (!n.role || isPeng()) && (!n.bend || isBend())).map(n =>
    '<a href="#" data-p="' + n.p + '" class="' + (S.page === n.p ? 'active' : '') + '" onclick="event.preventDefault();go(\'' + n.p + '\')"><i class="bi ' + n.i + '"></i>' + n.t + (n.cnt && cnt ? ' <span class="cnt">' + cnt + '</span>' : '') + '</a>'
  ).join('') + (!isPeng() ? '<a href="#" onclick="event.preventDefault();aksiPengurus()"><i class="bi bi-patch-check"></i>Validasi &amp; Bendahara</a><a href="#" onclick="event.preventDefault();aksiPengurus()"><i class="bi bi-file-earmark-bar-graph"></i>Rekap &amp; Laporan</a>' : '');
  // role button
  const rb = $('#btnRole');
  if (isPeng()) {
    rb.innerHTML = '<i class="bi bi-person-badge"></i><span class="hide-mobile">' + (isBend() ? 'Bendahara' : 'Pengurus') + '</span>';
    rb.title = 'Akun pengurus';
  } else {
    rb.innerHTML = '<i class="bi bi-lock"></i><span class="hide-mobile">Masuk Pengurus</span>';
  }
  const nb = $('#btnNotif');
  nb.style.display = isPeng() ? '' : 'none';
  $('#notifCnt').textContent = cnt; $('#notifCnt').style.display = cnt ? '' : 'none';
  $('#bnavPeng').textContent = isPeng() ? 'Menu' : 'Pengurus';
  const bc = $('#bnavCnt'); bc.textContent = cnt; bc.classList.toggle('hidden', !(isPeng() && cnt));
  $$('#bnav button').forEach(b => b.classList.toggle('active', b.dataset.p === S.page || (b.dataset.p === 'menu' && ['menu', 'validasi', 'laporan', 'kavling', 'pengaturan', 'penagihan'].includes(S.page))));
}

function go(page, opt) {
  opt = opt || {};
  if (!RENDER[page]) page = 'dasbor';
  const needRole = NAV.find(n => n.p === page);
  if (needRole && needRole.role && !isPeng()) { bukaPin(); return; }
  if (needRole && needRole.bend && !isBend()) { toast('Menu ini khusus bendahara', 'warn'); return; }
  S.page = page;
  $$('.page').forEach(s => s.classList.toggle('active', s.id === 'pg-' + page));
  $$('#topNav a').forEach(a => a.classList.toggle('active', a.dataset.p === page));
  $$('#bnav button').forEach(b => b.classList.toggle('active', b.dataset.p === page || (b.dataset.p === 'menu' && ['menu', 'validasi', 'laporan', 'kavling', 'pengaturan', 'penagihan'].includes(page))));
  if (S.st) RENDER[page]();
  if (!opt.keepScroll) window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
  const h = hashHalaman(page);
  try { if (location.hash !== h) history[opt.noPush ? 'replaceState' : 'pushState'](null, '', location.pathname + h); } catch (e) { /* abaikan */ }
}
function setPeriode(p) { S.periode = p; if (RENDER[S.page]) RENDER[S.page](); }

function toggleTheme() {
  const cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', cur);
  ls.set('ipl_theme', cur); try { localStorage.setItem('ipl_theme', cur); } catch (e) { /* abaikan */ }
  updateThemeIcon();
  if (S.page === 'dasbor') RENDER.dasbor();
}
function updateThemeIcon() { const d = document.documentElement.getAttribute('data-theme') === 'dark'; const i = $('#themeIco'); if (i) i.className = 'bi ' + (d ? 'bi-sun' : 'bi-moon-stars'); }

// ════════════════════════════════════════════════════════════
// BAGIAN 4: MASUK PENGURUS (PIN)
// ════════════════════════════════════════════════════════════
function aksiPengurus(fromBottom) {
  if (!isPeng()) { bukaPin(); return; }
  if (fromBottom) { go('menu'); return; }
  const m = modal({
    title: isBend() ? 'Bendahara' : 'Pengurus', sub: 'Sesi aktif · berlaku 6 jam sejak masuk', icon: 'bi-person-badge', size: 'sm',
    body: '<div class="stack">' + NAV.filter(n => n.role && (!n.bend || isBend())).map(n => '<button class="btn block" style="justify-content:flex-start" data-go="' + n.p + '"><i class="bi ' + n.i + '"></i>' + n.t + '</button>').join('') + '</div>',
    foot: '<button class="btn danger" id="btnOut"><i class="bi bi-box-arrow-right"></i> Keluar</button>'
  });
  $$('[data-go]', m.el).forEach(b => b.onclick = () => { m.close(); go(b.dataset.go); });
  $('#btnOut', m.el).onclick = () => { m.close(); keluarPengurus(); };
}
async function keluarPengurus() {
  const t = S.token;
  S.token = ''; S.peran = 'WARGA'; sst.del(KEY_TOKEN); sst.del(KEY_ADMIN);
  rpc('auth.logout', {}, { token: t }).catch(() => { });
  toast('Anda telah keluar dari mode pengurus', 'info');
  const cached = ls.get(KEY_STATE, null);
  if (cached) setState(cached, true);
  go('dasbor');
  refreshBg();
}
function bukaPin() {
  let peran = 'BENDAHARA', pin = '';
  const m = modal({
    title: 'Masuk Akses Pengurus &amp; Bendahara', sub: 'Sistem Administrasi &amp; Pembukuan IPL Paguyuban Vancouver Extension', icon: 'bi-shield-lock',
    body: '<div class="row between mb-2"><span class="eyebrow">Langkah 1: Pilih Peran</span><span class="pill lunas"><i class="bi bi-lock-fill"></i> Sesi aman 6 jam</span></div>' +
      '<div class="role-pick"><button class="on" data-r="BENDAHARA"><b><i class="bi bi-bank"></i> Bendahara</b><span class="pill lunas" style="align-self:flex-start">Akses Penuh</span><span class="small muted">Validasi bukti transfer, kelola buku kas, pengeluaran &amp; subsidi.</span></button>' +
      '<button data-r="PENGURUS"><b><i class="bi bi-people"></i> Pengurus &amp; RW</b><span class="pill info" style="align-self:flex-start">Monitoring</span><span class="small muted">Pantau kepatuhan, penunggak, setujui keringanan, cetak laporan.</span></button></div>' +
      '<div class="card flat mt-4" style="background:var(--card-3)"><div class="center"><b style="font-family:var(--font-h);font-size:16px" id="pinTitle">Masukkan 6 Digit PIN Bendahara</b><div class="small muted">Gunakan keypad layar atau keyboard</div></div>' +
      '<div class="pin-dots" id="pinDots">' + '<span></span>'.repeat(6) + '</div>' +
      '<div class="keypad">' + [1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => '<button data-k="' + n + '">' + n + '</button>').join('') +
      '<button class="del" data-k="del"><i class="bi bi-backspace"></i> Hapus</button><button data-k="0">0</button><button class="ok" data-k="ok"><i class="bi bi-check-lg"></i> Masuk</button></div></div>'
  });
  const dots = () => { $$('#pinDots span', m.el).forEach((s, i) => { s.className = i < pin.length ? 'f' : (i === pin.length ? 'c' : ''); }); };
  dots();
  const submit = async () => {
    if (pin.length !== 6) return;
    const dEl = $('#pinDots', m.el);
    try {
      dEl.style.opacity = '.5';
      const d = await call('auth.login', { peran: peran, pin: pin });
      S.token = d.token; S.peran = d.peran;
      sst.set(KEY_TOKEN, { token: d.token, peran: d.peran, exp: (d.exp || Date.now() + d.berlaku * 1000) - 60000 });
      m.close();
      toast('Selamat datang, ' + (d.peran === 'BENDAHARA' ? 'Bendahara' : 'Pengurus'), 'ok');
      setState(d.state, false); sst.set(KEY_ADMIN, d.state); // token + data pengurus dalam satu panggilan
      go(d.peran === 'BENDAHARA' ? 'validasi' : 'laporan');
    } catch (e) {
      pin = ''; dots(); dEl.style.opacity = '1';
      dEl.classList.remove('shake'); void dEl.offsetWidth; dEl.classList.add('shake');
      fail(e);
    }
  };
  const press = k => {
    if (k === 'del') pin = pin.slice(0, -1);
    else if (k === 'ok') return submit();
    else if (pin.length < 6) pin += k;
    dots();
    if (pin.length === 6) submit();
  };
  $$('[data-k]', m.el).forEach(b => b.onclick = () => press(b.dataset.k));
  $$('[data-r]', m.el).forEach(b => b.onclick = () => {
    peran = b.dataset.r; $$('[data-r]', m.el).forEach(x => x.classList.toggle('on', x === b));
    $('#pinTitle', m.el).textContent = 'Masukkan 6 Digit PIN ' + (peran === 'BENDAHARA' ? 'Bendahara' : 'Pengurus');
    pin = ''; dots();
  });
  const onKey = e => {
    if (!document.body.contains(m.el)) { document.removeEventListener('keydown', onKey); return; }
    if (/^\d$/.test(e.key)) press(e.key); else if (e.key === 'Backspace') press('del'); else if (e.key === 'Enter') press('ok');
  };
  document.addEventListener('keydown', onKey);
}

// ════════════════════════════════════════════════════════════
// BAGIAN 5: KOMPONEN UI BERSAMA
// ════════════════════════════════════════════════════════════
function metric(o) {
  return '<div class="metric' + (o.solid ? ' solid' : '') + (o.click ? ' click' : '') + '" style="--accent:' + (o.accent || 'var(--primary)') + ';--ico-bg:' + (o.icoBg || 'var(--primary-soft)') + '"' + (o.click ? ' onclick="' + o.click + '"' : '') + '>' +
    '<div class="row between nowrap"><div class="ico"><i class="bi ' + o.icon + '"></i></div>' + (o.tag ? o.tag : '') + '</div>' +
    '<div class="lbl">' + o.lbl + '</div><div class="val"' + (o.color ? ' style="color:' + o.color + '"' : '') + '>' + o.val + '</div>' + (o.sub ? '<div class="sub">' + o.sub + '</div>' : '') + '</div>';
}
function pageHead(o) {
  return '<div class="row between mb-4" style="align-items:flex-end">' +
    '<div class="grow">' + (o.crumbs ? '<div class="crumbs">' + o.crumbs.map((c, i) => i === o.crumbs.length - 1 ? '<b>' + c + '</b>' : c + ' <i class="bi bi-chevron-right xs"></i>').join(' ') + '</div>' : '') +
    (o.eyebrow ? '<div class="eyebrow">' + o.eyebrow + '</div>' : '') + '<h1 class="page-title">' + o.title + '</h1>' + (o.sub ? '<p class="muted mt-1">' + o.sub + '</p>' : '') + '</div>' +
    (o.actions ? '<div class="row">' + o.actions + '</div>' : '') + '</div>';
}
function pillStatus(s, extra) {
  const map = { L: ['lunas', 'bi-check-lg', 'LUNAS'], M: ['tunggu', 'bi-hourglass-split', 'PROSES'], P: ['berat', 'bi-exclamation', 'SEBAGIAN'], T: ['berat', 'bi-exclamation-lg', 'MENUNGGAK'], B: ['belum', 'bi-clock', 'BELUM'], X: ['belum', 'bi-dash', 'TIDAK DITAGIH'] };
  const m = map[s] || map.B;
  return '<span class="pill ' + m[0] + '"><i class="bi ' + m[1] + '"></i>' + (extra || m[2]) + '</span>';
}
function emptyBox(icon, text) { return '<div class="empty"><i class="bi ' + icon + '"></i>' + text + '</div>'; }
function selectKavHtml(id, val, onch, opts) {
  opts = opts || {};
  const list = semuaKav().filter(k => !opts.filter || opts.filter(k));
  return '<select class="sel" id="' + id + '" onchange="' + onch + '">' + (opts.placeholder ? '<option value="">' + opts.placeholder + '</option>' : '') +
    kelompokList().map(g => {
      const items = list.filter(k => k.kel === g);
      if (!items.length) return '';
      return '<optgroup label="Blok ' + g + '">' + items.map(k => '<option value="' + k.kode + '"' + (k.kode === val ? ' selected' : '') + '>' + k.kode + ' — ' + esc(k.nama) + (opts.showTunggak && k.t.tb ? ' (' + k.t.tb + ' bln)' : '') + '</option>').join('') + '</optgroup>';
    }).join('') + '</select>';
}
function chartColors() {
  const dark = document.documentElement.getAttribute('data-theme') === 'dark';
  return { grid: dark ? 'rgba(148,163,184,.12)' : 'rgba(15,23,42,.06)', text: dark ? '#a3b1c6' : '#475569', in: dark ? '#22c55e' : '#166534', out: dark ? '#60a5fa' : '#1d4ed8', teal: dark ? '#2dd4bf' : '#0f766e' };
}
let CHART_LOADING = null;
function muatChart() {
  if (window.Chart) return Promise.resolve();
  if (!CHART_LOADING) CHART_LOADING = new Promise((res, rej) => { const s = document.createElement('script'); s.src = './js/vendor/chart.umd.min.js'; s.async = true; s.onload = res; s.onerror = () => { CHART_LOADING = null; rej(); }; document.head.appendChild(s); });
  return CHART_LOADING;
}
function whenChart(fn) {
  if (window.Chart) { fn(); return; }
  muatChart().then(fn).catch(() => { });
  return;
  let n = 0; const t = setInterval(() => { if (window.Chart || n++ > 50) { clearInterval(t); if (window.Chart) fn(); } }, 100);
}
// ════════════════════════════════════════════════════════════
// BAGIAN 6: DASBOR
// ════════════════════════════════════════════════════════════
RENDER.dasbor = function () {
  const p = S.periode, st = S.st, kas = st.kas, b = kasBulan(p);
  const kp = kepatuhan(p);
  const saldo = p >= st.periodeNow ? kas.saldo : (saldoAkhir(p) === null ? kas.saldo : saldoAkhir(p));
  const prev = kasBulan(addM(p, -1));
  const masuk = b.ipl + b.lain, masukPrev = prev.ipl + prev.lain;
  const delta = masukPrev ? Math.round((masuk - masukPrev) / masukPrev * 100) : 0;
  const katKeys = Object.keys(b.kat);
  const pendRows = isPeng() ? (st.bayar || []).filter(x => x.status === 'MENUNGGU') : [];
  const fb = S.filters.dasBlok || 'all';
  const sebelumKas = p <= kas.acuan;

  let h = '';
  if (isPeng() && (st.pend || st.keringPend)) {
    const tot = pendRows.reduce((a, x) => a + num(x.nominal_transfer), 0);
    h += '<div class="notice warn mb-4"><div class="ic" style="background:#fde68a;color:#92400e"><i class="bi bi-bell-fill"></i></div><div class="grow"><div class="row"><b style="font-family:var(--font-h)">Pemberitahuan Validasi Kas</b><span class="pill" style="background:#d97706;color:#fff">' + (st.pend + st.keringPend) + ' MENUNGGU</span></div>' +
      '<div class="small mt-1">Terdapat <b>' + st.pend + ' pembayaran</b> menunggu validasi' + (tot ? ' sejumlah <b class="c-lunas">' + rp(tot) + '</b>' : '') + (pendRows.length ? ' (' + pendRows.slice(0, 4).map(x => x.kode).join(', ') + (pendRows.length > 4 ? ', …' : '') + ')' : '') + (st.keringPend ? ' dan <b>' + st.keringPend + ' permohonan keringanan</b>' : '') + '.</div></div>' +
      '<button class="btn warn" onclick="go(\'validasi\')"><i class="bi bi-clipboard-check"></i><span class="hide-mobile">Periksa Sekarang</span></button></div>';
  }
  h += '<div class="row between mb-3" style="align-items:flex-end"><div><div class="eyebrow">Ringkasan Finansial Lingkungan</div><h2 style="font-size:20px;font-weight:800">Metrik Fiskal &amp; Status Penagihan</h2></div>' +
    '<div class="row"><label class="hide-desktop hdr-period" style="background:var(--card);border:1px solid var(--border);border-radius:10px;padding:6px 10px;display:inline-flex;gap:6px;align-items:center"><i class="bi bi-calendar3 c-teal"></i><select onchange="setPeriode(this.value)" style="border:0;background:transparent;font-weight:700;font-family:var(--font-h);color:var(--text)">' + $('#selPeriode').innerHTML + '</select></label><span class="small muted hide-mobile">Data per ' + tgl(st.now) + '</span></div></div>';

  h += '<div class="grid g5 mb-4">' +
    metric({ icon: 'bi-cash-coin', lbl: 'Pemasukan ' + bln(p), val: sebelumKas ? rp(b.ipl) : rp(masuk), sub: '<i class="bi bi-check-circle c-lunas"></i> ' + b.nIpl + ' pembayaran IPL sah', tag: delta && !sebelumKas ? '<span class="pill ' + (delta >= 0 ? 'lunas' : 'berat') + '"><i class="bi bi-graph-' + (delta >= 0 ? 'up' : 'down') + '-arrow"></i>' + (delta > 0 ? '+' : '') + delta + '%</span>' : '', click: isPeng() ? "go('laporan');S.tab.laporan='kas';RENDER.laporan()" : '' }) +
    metric({ icon: 'bi-receipt', lbl: 'Pengeluaran ' + bln(p), val: rp(b.out), accent: '#1d4ed8', icoBg: 'var(--info-bg)', sub: katKeys.length ? katKeys.slice(0, 3).map(k => (KAT_KELUAR[k] || [k])[0]).join(', ') : 'Belum ada pengeluaran', tag: '<span class="pill info">' + katKeys.length + ' Pos</span>' }) +
    metric({ icon: 'bi-bank', lbl: 'Saldo Kas Tersedia', val: rp(saldo), solid: true, sub: '<i class="bi bi-patch-check"></i> ' + (st.cfg.rekening_bank || 'BCA') + ' ' + (st.cfg.rekening_no || '').slice(0, 4) + '…', tag: '<span class="pill" style="background:rgba(255,255,255,.15);color:#fff"><span class="dot" style="color:#86efac"></span>Rekening ' + (st.cfg.rekening_bank || 'BCA') + '</span>' }) +
    metric({ icon: 'bi-building-exclamation', lbl: 'Piutang Subsidi ' + esc(st.cfg.nama_pengembang || 'Jaya Land'), val: rp(kas.piutang), color: kas.piutang ? 'var(--sedang)' : '', accent: '#ea580c', icoBg: 'var(--sedang-bg)', sub: kas.piutangN ? '<i class="bi bi-clock-history c-sedang"></i> ' + kas.piutangN + ' bulan menunggu pencairan' : '<i class="bi bi-check-circle c-lunas"></i> Tidak ada piutang', tag: kas.piutangN ? '<span class="pill sedang">Tertunda</span>' : '' }) +
    metric({ icon: 'bi-house-heart', lbl: 'Tingkat Kepatuhan Warga', val: kp.lunas + ' / ' + kp.tot, accent: '#0f766e', icoBg: 'var(--teal-softer)', sub: (kp.tot - kp.lunas) ? '<i class="bi bi-exclamation-circle c-berat"></i> ' + (kp.tot - kp.lunas) + ' rumah belum lunas ' + BLS[+p.slice(5) - 1] : '<i class="bi bi-stars c-lunas"></i> Semua lunas', tag: '<span class="pill lunas">' + kp.pct.toLocaleString('id-ID') + '% Lunas</span>', click: "go('status')" }) +
    '</div>';

  // Ketertiban per blok
  const bloks = kelompokList().map(g => ({ g: g, k: kepatuhan(p, g) })).filter(x => x.k.tot > 0);
  const shown = bloks.filter(x => fb === 'all' || (fb === 'hi' ? x.k.pct >= 90 : x.k.pct < 90));
  const blokRow = x => {
    const cls = x.k.pct >= 85 ? '' : x.k.pct >= 50 ? 'amber' : 'red';
    const col = x.k.pct >= 85 ? 'var(--lunas)' : x.k.pct >= 50 ? 'var(--tunggu)' : 'var(--berat)';
    return '<div class="blok-row" onclick="lihatBlok(\'' + x.g + '\')"><div class="top"><span><b>Blok ' + x.g + '</b> <span class="small ' + (x.k.pct === 100 ? 'c-lunas bold' : 'muted') + '">' + (x.k.pct === 100 ? 'Semua Lunas' : x.k.lunas + '/' + x.k.tot + ' Lunas') + (x.k.tunggu ? ' · ' + x.k.tunggu + ' proses' : '') + '</span></span><span class="pct" style="color:' + col + '">' + Math.round(x.k.pct) + '%</span></div><div class="prog ' + cls + '"><i style="width:' + x.k.pct + '%"></i></div></div>';
  };
  h += '<div class="split mb-4"><div class="card"><div class="card-h"><div><h3><i class="bi bi-bar-chart-line c-primary"></i>Ketertiban Iuran Tiap Blok</h3><p>Monitoring kavling tertagih Blok J10–J18 · ' + bln(p) + '</p></div>' +
    '<div class="seg"><button class="' + (fb === 'all' ? 'active' : '') + '" onclick="S.filters.dasBlok=\'all\';RENDER.dasbor()">Semua</button><button class="' + (fb === 'hi' ? 'active' : '') + '" onclick="S.filters.dasBlok=\'hi\';RENDER.dasbor()">≥90%</button><button class="' + (fb === 'lo' ? 'active' : '') + '" onclick="S.filters.dasBlok=\'lo\';RENDER.dasbor()">&lt;90%</button></div></div>' +
    '<div class="legend mb-3"><span><i class="dot" style="color:var(--lunas)"></i>Sangat Tertib (≥85%)</span><span><i class="dot" style="color:var(--tunggu-dot)"></i>Cukup (50–84%)</span><span><i class="dot" style="color:var(--berat)"></i>Perhatian (&lt;50%)</span></div>' +
    '<div class="grid g2" style="gap:10px">' + (shown.length ? shown.map(blokRow).join('') : emptyBox('bi-funnel', 'Tidak ada blok pada filter ini')) + '</div></div>';

  // Kanan: tren + beban
  const months = []; for (let i = 11; i >= 0; i--) months.push(addM(p, -i));
  const surplus = sebelumKas ? null : masuk - b.out;
  h += '<div class="stack"><div class="card"><div class="card-h"><div><h3><i class="bi bi-graph-up-arrow c-primary"></i>Tren Arus Kas 12 Bulan</h3><p>' + bln(months[0], true) + ' – ' + bln(p, true) + ' (juta rupiah)</p></div><div class="legend"><span><i class="dot" style="color:' + chartColors().in + '"></i>Masuk</span><span><i class="dot" style="color:' + chartColors().out + '"></i>Keluar</span></div></div>' +
    '<div style="height:220px;position:relative"><canvas id="chTren" aria-label="Grafik arus kas"></canvas></div>' +
    (surplus !== null ? '<div class="notice ' + (surplus >= 0 ? 'ok' : 'err') + ' mt-3" style="padding:12px 14px"><div class="grow"><div class="small muted">' + (surplus >= 0 ? 'Surplus' : 'Defisit') + ' Operasional ' + bln(p, true) + '</div><b style="font-family:var(--font-h);font-size:18px" class="' + (surplus >= 0 ? 'c-lunas' : 'c-berat') + '">' + (surplus >= 0 ? '+' : '−') + rp(Math.abs(surplus)) + '</b></div><span class="pill ' + (surplus >= 0 ? 'lunas' : 'berat') + '">Arus Kas ' + (surplus >= 0 ? 'Positif' : 'Negatif') + '</span></div>'
      : '<div class="notice mt-3 small"><i class="bi bi-info-circle c-teal"></i> Buku kas aplikasi dimulai setelah ' + bln(kas.acuan) + ' (saldo acuan ' + rp(kas.s0) + '). Grafik bulan sebelumnya hanya memuat penerimaan IPL.</div>') + '</div>';
  const totKat = katKeys.reduce((a, k) => a + b.kat[k], 0);
  h += '<div class="card"><div class="card-h"><h3><i class="bi bi-ui-checks c-primary"></i>Distribusi Beban ' + BLS[+p.slice(5) - 1] + '</h3><span class="small muted">Total: ' + rp(totKat) + '</span></div>' +
    (katKeys.length ? katKeys.sort((a, c) => b.kat[c] - b.kat[a]).map(k => { const m = KAT_KELUAR[k] || [k, '', '#94a3b8']; const pc = totKat ? b.kat[k] / totKat * 100 : 0; return '<div class="mb-3"><div class="row between small"><span><i class="dot" style="color:' + m[2] + '"></i> ' + m[0] + '</span><b>' + rp(b.kat[k]) + '</b></div><div class="prog mt-1" style="height:6px"><i style="width:' + pc + '%;background:' + m[2] + '"></i></div></div>'; }).join('') : emptyBox('bi-receipt', 'Belum ada pengeluaran pada bulan ini')) + '</div>';
  h += insightHtml(p, kp, b, bloks) + '</div></div>';

  // Layanan + demografi
  const all = semuaKav();
  const dh = all.filter(k => k.kond === 'DIHUNI').length, bd = all.filter(k => k.kond === 'BELUM_DITEMPATI').length, tk = all.filter(k => k.kond === 'TANAH_KOSONG').length;
  h += '<div class="split"><div class="card"><div class="card-h"><div><h3><i class="bi bi-lightning-charge c-primary"></i>Layanan Mandiri Warga</h3><p>Cek status tagihan rumah, kirim bukti setor IPL, atau ajukan keringanan.</p></div></div><div class="grid g3">' +
    '<button class="svc" onclick="go(\'status\')"><span class="si"><i class="bi bi-geo-alt"></i></span><b>Cek Status Rumah</b><p>Cari nomor blok &amp; lihat riwayat lunas 12 bulan</p></button>' +
    '<button class="svc dark" onclick="go(\'bayar\')"><span class="si"><i class="bi bi-credit-card-2-front"></i></span><b>Bayar IPL Sekarang</b><p>Transfer ke rekening paguyuban &amp; unggah bukti</p></button>' +
    '<button class="svc" onclick="go(\'keringanan\')"><span class="si"><i class="bi bi-hand-thumbs-up"></i></span><b>Ajukan Keringanan</b><p>Diskon pelunasan, cicilan, atau penundaan</p></button>' +
    '</div></div><div class="card"><div class="card-h"><div><h3><i class="bi bi-map c-primary"></i>Demografi Kavling</h3><p>Okupansi Vancouver Extension Blok J10–J18</p></div><b class="c-primary" style="font-family:var(--font-h);font-size:18px">' + all.length + ' Kavling</b></div>' +
    '<div class="grid g3" style="grid-template-columns:repeat(3,1fr);gap:10px"><div class="demo"><i class="bi bi-people-fill c-lunas"></i><b>' + dh + '</b><small>Dihuni</small><em class="c-lunas">Wajib IPL</em></div><div class="demo"><i class="bi bi-building c-tunggu"></i><b>' + bd + '</b><small>Belum Dihuni</small><em class="c-tunggu">−' + rp(st.cfg.potongan_belum_ditempati) + '</em></div><div class="demo"><i class="bi bi-image-alt c-teal"></i><b>' + tk + '</b><small>Tanah Kosong</small><em class="c-sedang">Subsidi Pengembang</em></div></div>' +
    '<div class="notice ok mt-3" style="padding:10px 14px"><div class="grow small"><i class="bi bi-bullseye"></i> Target tertagih aktif: <b>' + kp.tot + ' rumah</b></div><b class="c-lunas small">Capaian: ' + kp.pct.toLocaleString('id-ID') + '%</b></div></div></div>';

  $('#pg-dasbor').innerHTML = h;
  whenChart(() => drawTren(months));
};

function insightHtml(p, kp, b, bloks) {
  const tips = [];
  const st = S.st;
  if (kp.tot) tips.push('Kepatuhan ' + bln(p) + ' mencapai <b>' + kp.pct.toLocaleString('id-ID') + '%</b> (' + kp.lunas + ' dari ' + kp.tot + ' rumah)' + (kp.tunggu ? ', ' + kp.tunggu + ' masih menunggu validasi.' : '.'));
  const sorted = bloks.slice().sort((a, c) => a.k.pct - c.k.pct);
  if (sorted.length > 1) tips.push('Blok perlu perhatian: <b>' + sorted[0].g + '</b> (' + Math.round(sorted[0].k.pct) + '%). Blok paling tertib: <b>' + sorted[sorted.length - 1].g + '</b> (' + Math.round(sorted[sorted.length - 1].k.pct) + '%).');
  const nunggak = semuaKav().filter(k => k.t.tb > 0);
  const kritis = nunggak.filter(k => k.t.tb > 3).length;
  if (nunggak.length) tips.push('<b>' + nunggak.length + ' kavling</b> memiliki tunggakan' + (kritis ? ', ' + kritis + ' di antaranya kritis (>3 bulan)' : '') + (isPeng() ? ' senilai ' + rp(nunggak.reduce((a, k) => a + k.t.tn, 0)) : '') + '.');
  if (st.kas.piutang) tips.push('Subsidi ' + esc(st.cfg.nama_pengembang) + ' tertunda <b>' + st.kas.piutangN + ' bulan</b> (' + rp(st.kas.piutang) + ') — belum menambah saldo kas.');
  if (b.out && (b.ipl + b.lain)) tips.push('Rasio beban terhadap pemasukan bulan ini <b>' + Math.round(b.out / (b.ipl + b.lain) * 100) + '%</b>.');
  return '<div class="insight"><h4><i class="bi bi-stars"></i>Analisis Otomatis</h4><ul>' + tips.map(t => '<li>' + t + '</li>').join('') + '</ul></div>';
}

function drawTren(months) {
  const el = $('#chTren'); if (!el) return;
  if (S.charts.tren) S.charts.tren.destroy();
  const c = chartColors();
  const acuan = S.st.kas.acuan;
  const dIn = months.map(m => { const b = kasBulan(m); return (b.ipl + (m > acuan ? b.lain : 0)) / 1e6; });
  const dOut = months.map(m => kasBulan(m).out / 1e6);
  S.charts.tren = new Chart(el, {
    type: 'bar',
    data: { labels: months.map(m => BLS[+m.slice(5) - 1]), datasets: [{ label: 'Masuk', data: dIn, backgroundColor: c.in, borderRadius: 4, maxBarThickness: 16 }, { label: 'Keluar', data: dOut, backgroundColor: c.out, borderRadius: 4, maxBarThickness: 16 }] },
    options: {
      responsive: true, maintainAspectRatio: false, animation: { duration: 400 },
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: x => x.dataset.label + ': ' + rp(x.raw * 1e6) } } },
      scales: { x: { grid: { display: false }, ticks: { color: c.text, font: { size: 11 } } }, y: { grid: { color: c.grid }, ticks: { color: c.text, font: { size: 11 }, callback: v => v + 'Jt' } } }
    }
  });
}

function lihatBlok(g) {
  const p = S.periode;
  const list = semuaKav().filter(k => k.kel === g && ditagih(k));
  const m = modal({
    title: 'Blok ' + g + ' · ' + bln(p), sub: list.length + ' kavling tertagih', icon: 'bi-buildings', size: 'lg',
    body: '<div class="grid g3" style="gap:10px">' + list.map(k => {
      const v = stBulan(k, p);
      return '<button class="mcell ' + v[0] + ' pickable" data-k="' + k.kode + '" style="min-height:80px"><b>' + k.kode + '</b><span class="small ellipsis">' + esc(k.nama) + '</span><span class="st">' + STLBL[v[0]] + (isPeng() && k.t.tb ? ' · ' + k.t.tb + ' bln' : '') + '</span></button>';
    }).join('') + '</div>'
  });
  $$('[data-k]', m.el).forEach(b => b.onclick = () => { m.close(); S.kavSel = b.dataset.k; ls.set('ipl_kav', S.kavSel); go('status'); });
}

// ════════════════════════════════════════════════════════════
// BAGIAN 7: CEK STATUS RUMAH
// ════════════════════════════════════════════════════════════
function pilihKav(kode) {
  if (!S.kavIdx[kode]) return;
  S.kavSel = kode; ls.set('ipl_kav', kode);
  const rec = ls.get('ipl_kav_recent', []).filter(x => x !== kode); rec.unshift(kode); ls.set('ipl_kav_recent', rec.slice(0, 5));
  RENDER[S.page]();
}
function cariKav(q) {
  q = String(q || '').toUpperCase().replace(/\s+/g, '').replace(/[\/.]/g, '-');
  if (!q) return [];
  const qn = q.replace(/^J?(\d+)-?(\d+)$/, (m, a, b) => 'J' + a + '-' + pad(+b));
  return semuaKav().filter(k => k.kode === qn || k.kode.replace('-', '').includes(q.replace('-', '')) || k.kode.includes(q) || k.nama.toUpperCase().replace(/\s+/g, '').includes(q)).slice(0, 8);
}
function searchBox(id, placeholder) {
  return '<div class="search"><i class="bi bi-search"></i><input class="inp" id="' + id + '" placeholder="' + placeholder + '" autocomplete="off" oninput="onCari(this)" onkeydown="onCariKey(event,this)"><button class="clear" onclick="this.previousElementSibling.value=\'\';onCari(this.previousElementSibling)" aria-label="Hapus"><i class="bi bi-x-lg"></i></button><div class="suggest hidden"></div></div>';
}
const onCari = debounce(function (inp) {
  const box = inp.parentElement.querySelector('.suggest');
  const res = cariKav(inp.value);
  if (!inp.value || !res.length) { box.classList.add('hidden'); box.innerHTML = inp.value ? '' : ''; if (inp.value) { box.innerHTML = '<div class="empty small">Kavling tidak ditemukan</div>'; box.classList.remove('hidden'); } return; }
  box.innerHTML = res.map((k, i) => '<button class="' + (i === 0 ? 'hl' : '') + '" onmousedown="pilihKav(\'' + k.kode + '\')"><span class="code">' + k.kode + '</span><span class="grow ellipsis">' + esc(k.nama) + '</span><span class="small muted">' + KONDISI[k.kond] + '</span></button>').join('');
  box.classList.remove('hidden');
}, 120);
function onCariKey(e, inp) {
  if (e.key === 'Enter') { const r = cariKav(inp.value); if (r[0]) pilihKav(r[0].kode); }
  if (e.key === 'Escape') inp.parentElement.querySelector('.suggest').classList.add('hidden');
}
document.addEventListener('click', e => { if (!e.target.closest('.search')) $$('.suggest').forEach(s => s.classList.add('hidden')); });

function pemilihKavHtml(prefix) {
  const k = S.kavSel ? KV(S.kavSel) : null;
  const kel = k ? k.kel : (S.filters[prefix + 'Kel'] || kelompokList()[0]);
  const rec = ls.get('ipl_kav_recent', []).filter(x => S.kavIdx[x]);
  return '<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(200px,1fr));align-items:end">' +
    '<div class="field"><label class="xs muted" style="text-transform:uppercase;letter-spacing:.06em">1. Kelompok Blok</label><select class="sel" onchange="S.filters.' + prefix + 'Kel=this.value;S.kavSel=\'\';RENDER[S.page]()">' + kelompokList().map(g => '<option' + (g === kel ? ' selected' : '') + '>' + g + '</option>').join('') + '</select></div>' +
    '<div class="field"><label class="xs muted" style="text-transform:uppercase;letter-spacing:.06em">2. Nomor Rumah</label><select class="sel" onchange="pilihKav(this.value)"><option value="">— Pilih nomor —</option>' + semuaKav().filter(x => x.kel === kel).map(x => '<option value="' + x.kode + '"' + (x.kode === S.kavSel ? ' selected' : '') + '>Nomor ' + pad(x.no) + ' (' + esc(x.nama) + ')</option>').join('') + '</select></div>' +
    (rec.length ? '<div class="field"><label class="xs muted" style="text-transform:uppercase;letter-spacing:.06em">Pintasan</label><div class="chips">' + rec.map(c => '<button class="chip' + (c === S.kavSel ? ' active' : '') + '" onclick="pilihKav(\'' + c + '\')">' + c + '</button>').join('') + '</div></div>' : '') +
    '</div>';
}

RENDER.status = function () {
  const k = S.kavSel ? KV(S.kavSel) : null;
  const year = S.filters.stYear || S.st.periodeNow.slice(0, 4);
  let h = '<div class="notice mb-4 small" style="padding:10px 14px"><i class="bi bi-phone c-teal"></i><span class="grow">Kavling pilihan Anda otomatis tersimpan di perangkat ini.</span><span class="hide-mobile"><span class="dot" style="color:#16a34a"></span> Data realtime · Blok J10–J18</span></div>';
  h += '<div class="card mb-4"><div class="row between" style="align-items:flex-start;gap:16px"><div style="flex:1 1 320px"><div class="eyebrow">Modul Verifikasi Warga</div><h1 class="page-title mt-1">Cek Status Iuran Kavling &amp; Rumah</h1><p class="muted mt-1">Pilih blok dan nomor rumah, atau ketik cepat nomor kavling untuk melihat riwayat iuran dan tanda terima.</p></div>' +
    '<div style="flex:0 1 320px;width:100%"><div class="xs muted mb-2" style="font-weight:600">Cari Cepat Nomor Rumah / Nama</div>' + searchBox('cariStatus', 'contoh: J10-38 atau J12/04') + '</div></div><div class="mt-4">' + pemilihKavHtml('st') + '</div></div>';
  if (!k) {
    h += '<div class="card">' + emptyBox('bi-house-door', 'Pilih kavling untuk melihat status iuran.') + '</div>';
    $('#pg-status').innerHTML = h; return;
  }
  const t = k.t;
  const thisYear = Array.from({ length: 12 }, (_, i) => year + '-' + pad(i + 1));
  const lunasN = thisYear.filter(p => stBulan(k, p)[0] === 'L').length;
  const tagihN = thisYear.filter(p => stBulan(k, p)[0] !== 'X').length;
  const last = Object.keys(t.st).filter(p => p !== 'AWAL' && t.st[p][0] === 'L').sort().pop();
  const pend = Object.keys(t.st).filter(p => t.st[p][0] === 'M');
  const ker = keringananAktif(k.kode);
  const tarif = t.tarif;
  let statTerakhir;
  if (!ditagih(k)) statTerakhir = '<span class="pill belum">TIDAK DITAGIH</span>';
  else if (t.tb) statTerakhir = '<b class="c-berat" style="font-family:var(--font-h);font-size:17px"><i class="bi bi-exclamation-triangle"></i> MENUNGGAK ' + t.tb + ' BULAN</b>';
  else if (last) statTerakhir = '<b class="c-lunas" style="font-family:var(--font-h);font-size:17px"><i class="bi bi-patch-check"></i> LUNAS S/D ' + bln(last).toUpperCase() + '</b>';
  else statTerakhir = '<b class="muted">BELUM ADA PEMBAYARAN</b>';
  const lastInfo = last && t.st[last][4] ? 'Dibayar ' + tgl(t.st[last][4]) : '';
  h += '<div class="split mb-4"><div class="card"><div class="row between" style="align-items:flex-start;gap:12px"><div class="kav-id"><div class="kv"><small>KAV</small><b>' + pad(k.no) + '</b></div><div style="min-width:0"><div class="row"><span class="code">BLOK ' + k.kode + '</span><span class="pill ' + (k.kond === 'DIHUNI' ? 'lunas' : k.kond === 'BELUM_DITEMPATI' ? 'tunggu' : 'belum') + '"><span class="dot"></span>' + KONDISI[k.kond] + '</span>' + (ker ? '<span class="pill info"><i class="bi bi-hand-thumbs-up"></i>' + OPSI_KER[ker.opsi] + ' · ' + ker.status.toLowerCase() + '</span>' : '') + '</div>' +
    '<div class="nm mt-1 mono">' + esc(k.nama) + '</div><div class="xs muted">' + (isPeng() ? (k.wa ? '<i class="bi bi-whatsapp"></i> ' + esc(k.wa) : 'No. WA belum tercatat') : 'Identitas warga disamarkan sesuai kebijakan privasi Warga Vancouver Extension') + '</div></div></div>' +
    '<div class="right" style="flex:1 1 200px"><div class="xs muted bold" style="letter-spacing:.06em">STATUS IPL TERAKHIR</div><div class="mt-1">' + statTerakhir + '</div><div class="xs muted">' + lastInfo + '</div></div></div>' +
    '<div class="grid g4 mt-4" style="gap:10px"><div class="stat-mini"><small>Tipe Unit</small><b>' + (k.tipe === 'POJOK' ? 'Pojok' : 'Standar') + '</b><span>' + KONDISI[k.kond] + '</span></div>' +
    '<div class="stat-mini"><small>Tarif Bulanan</small><b>' + (tarif ? rp(tarif) : 'Rp 0') + '</b><span>' + (k.kond === 'TANAH_KOSONG' ? 'Subsidi pengembang' : 'Keamanan &amp; sampah') + '</span></div>' +
    '<div class="stat-mini ok"><small>Total Lunas (' + year + ')</small><b>' + lunasN + ' dari ' + tagihN + ' Bln</b><span>' + (tagihN ? Math.round(lunasN / tagihN * 1000) / 10 : 0) + '% diselesaikan</span></div>' +
    '<div class="stat-mini ' + (t.tb ? 'bad' : 'ok') + '"><small>Sisa Tunggakan</small><b>' + (t.tb ? t.tb + ' Bulan' : 'Nihil') + '</b><span>' + (t.tb ? (isPeng() ? rp(t.tn) : 'Segera diselesaikan') : 'Kolektibilitas lancar') + '</span></div></div></div>';
  // Rekening
  const berita = 'IPL ' + k.kode + ' ' + (urutBelum(k)[0] ? (urutBelum(k)[0] === 'AWAL' ? 'TUNGGAKAN' : BLS[+urutBelum(k)[0].slice(5) - 1].toUpperCase()) : '');
  h += '<div class="rek"><div class="row between"><b style="font-family:var(--font-h);font-size:16px;color:#fff"><i class="bi bi-bank"></i> Rekening Paguyuban</b><span class="pill" style="background:rgba(255,255,255,.15);color:#dcfce7">' + esc(S.st.cfg.rekening_bank) + ' RESMI</span></div><div class="small" style="color:#bbf7d0">Nomor Rekening Kas Lingkungan:</div>' +
    '<div class="box"><div><div class="no">' + esc(S.st.cfg.rekening_no) + '</div><div class="small" style="color:#bbf7d0">a.n. ' + esc(S.st.cfg.rekening_an) + '</div></div><button class="cp" onclick="salin(\'' + S.st.cfg.rekening_no + '\',\'Nomor rekening\')"><i class="bi bi-copy"></i> Salin</button></div>' +
    '<div class="small" style="color:#bbf7d0">Sertakan berita transfer: <span class="pill" style="background:#fff;color:#14532d">' + esc(berita) + '</span></div>' +
    '<button class="btn mint lg block" onclick="mulaiBayar(\'' + k.kode + '\')" ' + (ditagih(k) ? '' : 'disabled') + '><i class="bi bi-wallet2"></i> Bayar Tagihan IPL Sekarang</button>' +
    (t.tb >= 2 && !ker ? '<button class="btn white block" onclick="go(\'keringanan\')"><i class="bi bi-hand-thumbs-up"></i> Ajukan Keringanan / Cicilan</button>' : '') + '</div></div>';

  // Matriks tahun
  const years = []; const y0 = +(S.st.cfg.periode_mulai_tagihan || '2026-01').slice(0, 4);
  for (let y = y0; y <= +S.st.periodeNow.slice(0, 4) + 1; y++) years.push(String(y));
  const cnt = { L: 0, M: 0, T: 0, B: 0 };
  thisYear.forEach(p => { const s = stBulan(k, p)[0]; if (s === 'P') cnt.T++; else if (cnt[s] !== undefined) cnt[s]++; });
  h += '<div class="card mb-4"><div class="card-h"><div><h3><i class="bi bi-grid-3x3-gap c-primary"></i>Matriks Status IPL Tahun ' + year + '</h3><p>Ketuk kartu bulan untuk unduh tanda terima digital, bagikan, atau bayar.</p></div>' +
    '<div class="row"><div class="seg">' + years.map(y => '<button class="' + (y === year ? 'active' : '') + '" onclick="S.filters.stYear=\'' + y + '\';RENDER.status()">' + y + '</button>').join('') + '</div><span class="pill lunas"><i class="bi bi-check-circle"></i>Lunas (' + cnt.L + ')</span><span class="pill tunggu"><i class="bi bi-hourglass"></i>Validasi (' + cnt.M + ')</span>' + (cnt.T ? '<span class="pill berat">Menunggak (' + cnt.T + ')</span>' : '') + '<span class="pill belum">Belum (' + cnt.B + ')</span></div></div>';
  if (t.st.AWAL && year === String(y0)) h += mcardHtml(k, 'AWAL', true);
  h += '<div class="grid g4" style="gap:12px">' + thisYear.map(p => mcardHtml(k, p)).join('') + '</div></div>';

  // Info bawah
  h += '<div class="grid g3"><div class="card row nowrap" style="align-items:flex-start;gap:12px"><div class="ic" style="width:44px;height:44px;border-radius:12px;display:grid;place-items:center;background:' + (t.tb ? 'var(--berat-bg);color:var(--berat)' : 'var(--lunas-bg);color:var(--lunas)') + ';flex:none"><i class="bi bi-shield-check" style="font-size:20px"></i></div><div><b style="font-family:var(--font-h)">Riwayat Tunggakan: ' + (t.tb ? t.tb + ' bulan' : 'Nihil') + '</b><p class="small muted mt-1">' + (t.tb ? 'Kavling ' + k.kode + ' masih memiliki tagihan lewat jatuh tempo (tgl ' + S.st.cfg.jatuh_tempo_hari + ' setiap bulan).' : 'Kavling ' + k.kode + ' tidak memiliki catatan tunggakan berjalan.') + '</p>' + (t.dep > 0 ? '<div class="small c-lunas bold mt-1">Saldo lebih bayar: ' + rp(t.dep) + '</div>' : '') + '</div></div>' +
    '<div class="card row nowrap" style="align-items:flex-start;gap:12px"><div style="width:44px;height:44px;border-radius:12px;display:grid;place-items:center;background:var(--teal-softer);color:var(--teal);flex:none"><i class="bi bi-shield" style="font-size:20px"></i></div><div><b style="font-family:var(--font-h)">Fasilitas Tercover</b><p class="small muted mt-1">' + esc(S.st.cfg.fasilitas_ipl || '') + '</p></div></div>' +
    '<div class="card row nowrap" style="align-items:flex-start;gap:12px"><div style="width:44px;height:44px;border-radius:12px;display:grid;place-items:center;background:var(--info-bg);color:var(--info);flex:none"><i class="bi bi-headset" style="font-size:20px"></i></div><div><b style="font-family:var(--font-h)">Klarifikasi Pembayaran?</b><p class="small muted mt-1">Bila status belum berubah >1×24 jam setelah transfer, hubungi bendahara.</p>' + (S.st.cfg.wa_bendahara ? '<a href="' + waLink(S.st.cfg.wa_bendahara, 'Halo Bendahara, saya ingin klarifikasi pembayaran IPL kavling ' + k.kode) + '" target="_blank" class="small bold">Hubungi Bendahara via WA <i class="bi bi-arrow-right"></i></a>' : '') + '</div></div></div>';
  $('#pg-status').innerHTML = h;
};

function mcardHtml(k, p, wide) {
  const v = stBulan(k, p); const s = v[0];
  const nom = v[1], pid = v[3], tg = v[4];
  let meta = '', acts = '';
  if (s === 'L') {
    meta = '<div class="meta"><span class="mono">' + (pid && !/^IMP/.test(pid) ? pid : 'Impor rekap') + '</span><span>' + (tg ? tgl(tg) : '') + '</span></div>';
    acts = pid && !/^IMP/.test(pid) ? '<button class="btn xs" onclick="bukaTandaTerima(\'' + pid + '\')"><i class="bi bi-file-earmark-pdf"></i>PDF</button><button class="btn xs icon" onclick="bagikanTT(\'' + pid + '\')" aria-label="Bagikan"><i class="bi bi-share"></i></button>' : '<span class="xs faint">Data sebelum aplikasi (rekap Excel)</span>';
  } else if (s === 'M') {
    meta = '<div class="small c-tunggu">Bukti terunggah · menunggu pengecekan mutasi bank oleh bendahara</div>';
    acts = '<span class="xs c-tunggu"><i class="bi bi-eye"></i> ' + (pid || '') + '</span>';
  } else if (s === 'T' || s === 'P' || s === 'B') {
    meta = '<div class="small muted">' + (s === 'B' ? 'Jatuh tempo: ' + S.st.cfg.jatuh_tempo_hari + ' ' + bln(p, true) : s === 'P' ? 'Sisa ' + rp(v[2]) + ' belum dibayar' : 'Lewat jatuh tempo') + '</div>';
    acts = '<button class="btn primary sm block" style="flex:1" onclick="mulaiBayar(\'' + k.kode + '\',\'' + p + '\')"><i class="bi bi-credit-card"></i> Bayar ' + (p === 'AWAL' ? 'Tunggakan' : 'Bulan Ini') + '</button>';
  } else meta = '<div class="small faint">Tidak ada tagihan</div>';
  return '<div class="mcard ' + s + '"' + (wide ? ' style="margin-bottom:12px"' : '') + '><div class="h"><b>' + bln(p) + '</b>' + pillStatus(s) + '</div><div class="amt">' + (s === 'X' ? 'Rp 0' : rp(nom)) + '</div>' + meta + (acts ? '<div class="acts">' + acts + '</div>' : '') + '</div>';
}

// ════════════════════════════════════════════════════════════
// BAGIAN 8: BAYAR IPL (WIZARD 4 LANGKAH)
// ════════════════════════════════════════════════════════════
function mulaiBayar(kode, sampai) {
  S.kavSel = kode; ls.set('ipl_kav', kode);
  const k = KV(kode);
  const order = urutBelum(k);
  let items = [];
  if (sampai && order.includes(sampai)) items = [sampai];
  else items = order.slice(0, 1);
  S.pay = { kode: kode, items: items, step: 1, tanggal: todayStr(), bank: 'BCA', nama: '', catatan: '', file: null, bebas: 0, year: items[0] && items[0] !== 'AWAL' ? items[0].slice(0, 4) : S.st.periodeNow.slice(0, 4) };
  go('bayar');
}
function payTotal() {
  const P = S.pay, k = KV(P.kode);
  if (P.bebas) return P.bebas;
  return P.items.reduce((a, p) => a + (k.t.st[p] ? k.t.st[p][2] : k.t.tarif), 0);
}
function payDiskon() {
  const P = S.pay; const ker = keringananAktif(P.kode);
  if (ker && ker.opsi === 'DISKON' && ker.status === 'DISETUJUI' && P.items.includes('AWAL') || (ker && ker.opsi === 'DISKON' && ker.status === 'DISETUJUI' && P.items.length >= KV(P.kode).t.tb)) return num(ker.diskon_nominal);
  return 0;
}
function payBerita() {
  const P = S.pay;
  if (P.bebas) return 'IPL ' + P.kode + ' CICILAN';
  const ms = P.items.map(p => p === 'AWAL' ? 'TGK' : BLS[+p.slice(5) - 1].toUpperCase());
  return 'IPL ' + P.kode + ' ' + (ms.length > 3 ? ms[0] + '-' + ms[ms.length - 1] : ms.join(' '));
}
function togglePayMonth(p) {
  const P = S.pay, k = KV(P.kode); const order = urutBelum(k);
  if (!order.includes(p)) return;
  P.bebas = 0;
  const max = num(S.st.cfg.maks_bulan_per_bayar || 12) + (order[0] === 'AWAL' ? 1 : 0);
  if (P.items.includes(p)) P.items = P.items.filter(x => x !== p);
  else if (P.items.length >= max) { toast('Maksimal ' + S.st.cfg.maks_bulan_per_bayar + ' bulan per pembayaran', 'warn'); return; }
  else P.items = order.filter(x => x === p || P.items.includes(x));
  RENDER.bayar();
}
function payQuick(n) {
  const P = S.pay, k = KV(P.kode); const order = urutBelum(k);
  P.bebas = 0;
  if (n === 'des') { const y = S.st.periodeNow.slice(0, 4); P.items = order.filter(p => p === 'AWAL' || p <= y + '-12'); }
  else P.items = order.slice(0, n + (order[0] === 'AWAL' && n > 1 ? 1 : 0));
  const max = num(S.st.cfg.maks_bulan_per_bayar || 12) + (order[0] === 'AWAL' ? 1 : 0);
  P.items = P.items.slice(0, max);
  RENDER.bayar();
}

RENDER.bayar = function () {
  const el = $('#pg-bayar');
  if (!S.pay || !S.kavIdx[S.pay.kode]) {
    let h = '<div class="hero mb-4"><span class="pill"><span class="dot" style="color:#86efac"></span>PEMBAYARAN IURAN WARGA</span><h2 class="mt-2">Formulir Pembayaran Iuran Warga (IPL)</h2><p>Pilih kavling Anda terlebih dahulu. Pembayaran diverifikasi bendahara dan tanda terima resmi terbit otomatis.</p></div>';
    h += '<div class="card"><div class="mb-3">' + searchBox('cariBayar', 'Ketik nomor kavling, contoh J10-38') + '</div>' + pemilihKavHtml('by') + '</div>';
    el.innerHTML = h;
    if (S.kavSel) { mulaiBayar(S.kavSel); }
    return;
  }
  const P = S.pay, k = KV(P.kode), c = S.st.cfg;
  const steps = ['Pilih Bulan', 'Rekening & Bayar', 'Unggah Bukti', 'Konfirmasi'];
  let h = '<div class="hero mb-4 hide-mobile"><div class="row between" style="align-items:flex-start;gap:16px"><div><span class="pill"><span class="dot" style="color:#86efac"></span>KAVLING AKTIF ' + k.kode + ' • ' + esc(k.nama).toUpperCase() + '</span><h2 class="mt-2">Formulir Pembayaran Iuran Warga (IPL)</h2><p>Sistem pembukuan terbuka paguyuban Blok J10–J18. Transfer ke rekening resmi bendahara, bukti diverifikasi maksimal 1×24 jam.</p></div>' +
    '<div class="card flat" style="background:rgba(255,255,255,.08);border-color:rgba(255,255,255,.15);color:#fff;min-width:240px"><div class="xs bold" style="color:#86efac;letter-spacing:.06em">TARIF KAVLING</div><div style="font-family:var(--font-h);font-size:24px;font-weight:800">' + rp(k.t.tarif) + '<span class="small" style="color:#bbf7d0;font-weight:500"> /bulan</span></div><div class="small" style="color:#bbf7d0">' + (k.tipe === 'POJOK' ? 'Pojok' : 'Standar') + ' · ' + KONDISI[k.kond] + '</div></div></div></div>';
  h += '<div class="card hide-desktop mb-3 tight"><div class="row nowrap"><div class="kav-id" style="align-items:center;gap:10px"><div class="kv" style="width:48px;height:48px"><i class="bi bi-house" style="font-size:20px"></i></div></div><div class="grow"><div class="row"><b style="font-family:var(--font-h);font-size:17px">Kavling ' + k.kode + '</b><span class="pill lunas">' + KONDISI[k.kond] + '</span></div><div class="small muted">Tarif pokok: ' + rp(k.t.tarif) + ' / bulan</div></div><button class="btn ghost sm" onclick="S.pay=null;S.kavSel=\'\';RENDER.bayar()">Ganti</button></div></div>';
  h += '<div class="card mb-4 tight"><div class="steps">' + steps.map((s, i) => '<div class="s ' + (i + 1 < P.step ? 'done' : i + 1 === P.step ? 'cur' : '') + '"><div class="n">' + (i + 1 < P.step ? '<i class="bi bi-check-lg"></i>' : i + 1) + '</div><small>Langkah ' + (i + 1) + '</small><span>' + s + '</span></div>').join('') + '</div></div>';
  if (P.step === 1) h += bayarStep1(k);
  else if (P.step === 2) h += bayarStep2(k);
  else if (P.step === 3) h += bayarStep3(k);
  else h += bayarStep4(k);
  el.innerHTML = h;
};

function ringkasanTagihan(k) {
  const P = S.pay, tot = payTotal(), dsk = payDiskon();
  const ms = P.items.map(p => p === 'AWAL' ? 'Tunggakan awal' : bln(p, true));
  return '<div class="card"><div class="row between mb-3"><h3 style="font-size:18px">Ringkasan Tagihan</h3><span class="dot" style="color:#16a34a"></span></div>' +
    '<div class="stack" style="gap:10px"><div class="row between"><span class="muted">Kavling</span><b>' + k.kode + '</b></div><div class="row between"><span class="muted">Tarif Pokok</span><b>' + rp(k.t.tarif) + ' / bln</b></div>' +
    '<div class="row between"><span class="muted">Periode Dipilih</span><b>' + (P.bebas ? 'Termin cicilan' : P.items.length + ' item') + '</b></div>' + (ms.length ? '<div class="small muted" style="text-align:right">' + ms.join(', ') + '</div>' : '') +
    (dsk ? '<div class="row between c-lunas"><span>Diskon keringanan disetujui</span><b>−' + rp(dsk) + '</b></div>' : '') + (k.t.dep > 0 ? '<div class="row between c-lunas"><span>Saldo lebih bayar</span><b>' + rp(k.t.dep) + '</b></div>' : '') + '</div>' +
    '<hr style="border:0;border-top:1px solid var(--border);margin:16px 0"><div class="xs muted bold" style="letter-spacing:.06em">TOTAL TAGIHAN FINAL</div><div class="row between"><b style="font-family:var(--font-h);font-size:30px;color:var(--primary)">' + rp(Math.max(0, tot - dsk)) + '</b><span class="small muted">NET</span></div>' +
    '<div class="notice mt-3" style="display:block;padding:12px 14px"><div class="xs bold muted" style="letter-spacing:.06em">ALOKASI KAS IPL:</div><div class="small mt-1"><i class="bi bi-shield-check c-teal"></i> Petugas Keamanan 24 Jam</div><div class="small"><i class="bi bi-trash3 c-teal"></i> Pengangkutan Sampah</div><div class="small"><i class="bi bi-lightbulb c-teal"></i> Pemeliharaan PJU &amp; Taman Blok J</div></div></div>' +
    (S.st.cfg.wa_bendahara ? '<div class="card mt-4 row nowrap" style="gap:12px"><div style="width:48px;height:48px;border-radius:12px;background:var(--teal-softer);color:var(--teal);display:grid;place-items:center;flex:none"><i class="bi bi-headset" style="font-size:22px"></i></div><div class="grow"><b style="font-family:var(--font-h)">Ada Kendala Transfer?</b><div class="small muted">Hubungi Bendahara via WA jika nominal tidak sesuai.</div></div><button class="btn sm soft" onclick="bukaWA(S.st.cfg.wa_bendahara,\'Halo Bendahara, saya ada kendala pembayaran IPL ' + k.kode + '\')">Chat WA</button></div>' : '');
}

function bayarStep1(k) {
  const P = S.pay, order = urutBelum(k);
  const ker = keringananAktif(k.kode);
  const y = P.year;
  const months = Array.from({ length: 12 }, (_, i) => y + '-' + pad(i + 1));
  const now = S.st.periodeNow;
  const years = []; const y0 = +(S.st.cfg.periode_mulai_tagihan || '2026-01').slice(0, 4);
  for (let yy = y0; yy <= +now.slice(0, 4) + 1; yy++) years.push(String(yy));
  const nUnpaid = order.length;
  let h = '<div class="split s-wide"><div class="card"><div class="card-h"><div><h3>Pilih Kavling &amp; Bulan Iuran</h3><p>Ketuk bulan yang akan dibayarkan (boleh lebih dari satu). Tunggakan lama tetap tercatat sampai dilunasi.</p></div><button class="chip" onclick="S.pay=null;S.kavSel=\'\';RENDER.bayar()"><i class="bi bi-house"></i>Kavling ' + k.kode + ' <i class="bi bi-pencil xs"></i></button></div>';
  if (!nUnpaid) h += '<div class="notice ok mb-3"><i class="bi bi-patch-check-fill c-lunas" style="font-size:22px"></i><div>Semua tagihan kavling ini sudah lunas atau sedang divalidasi. Terima kasih!</div></div>';
  if (ker && ker.status === 'DISETUJUI' && ker.opsi === 'CICILAN') {
    const term = num(ker.cicilan) + k.t.tarif;
    h += '<div class="notice mb-3" style="display:block"><b><i class="bi bi-calendar2-range c-teal"></i> Angsuran disetujui (' + esc(ker.nomor) + ')</b><div class="small mt-1">Cicilan ' + rp(ker.cicilan) + ' × ' + ker.termin + ' termin + IPL berjalan. Bayar termin bulan ini: <b>' + rp(term) + '</b></div><button class="btn sm teal mt-2" onclick="S.pay.bebas=' + term + ';S.pay.items=[];RENDER.bayar()"><i class="bi bi-check2-circle"></i> Bayar Termin ' + rp(term) + '</button>' + (P.bebas ? ' <span class="pill teal">Dipilih</span>' : '') + '</div>';
  }
  h += '<div class="xs muted bold mb-2" style="letter-spacing:.06em">PILIHAN CEPAT PEMBAYARAN</div><div class="grid g3 mb-4" style="gap:10px">' +
    '<button class="btn soft" onclick="payQuick(1)" ' + (nUnpaid ? '' : 'disabled') + '><i class="bi bi-calendar-event"></i>Bayar 1 ' + (order[0] === 'AWAL' ? 'Item' : 'Bulan') + (order[0] && order[0] !== 'AWAL' ? ' (' + BLS[+order[0].slice(5) - 1] + ')' : '') + '</button>' +
    '<button class="btn deep" onclick="payQuick(\'des\')" ' + (nUnpaid ? '' : 'disabled') + '><i class="bi bi-calendar-range"></i>S/D Desember ' + now.slice(0, 4) + '</button>' +
    '<button class="btn soft" onclick="payQuick(12)" ' + (nUnpaid ? '' : 'disabled') + '><i class="bi bi-calendar-check"></i>Bayar 12 Bulan Penuh</button></div>';
  if (k.t.st.AWAL && ['T', 'P'].includes(k.t.st.AWAL[0])) {
    const on = P.items.includes('AWAL');
    h += '<button class="mcell T pickable' + (on ? ' sel' : '') + ' mb-3" style="width:100%;min-height:60px" onclick="togglePayMonth(\'AWAL\')"><b>Tunggakan s.d. ' + bln(addM(S.st.cfg.periode_mulai_tagihan, -1)) + '</b><span class="small">' + rp(k.t.st.AWAL[2]) + ' · wajib diselesaikan lebih dulu</span><i class="bi ' + (on ? 'bi-check-circle-fill' : 'bi-circle') + ' ic"></i></button>';
  }
  h += '<div class="row between mb-2"><span class="xs muted bold" style="letter-spacing:.06em">PILIH DETAIL KALENDER ' + y + '</span><div class="seg">' + years.map(yy => '<button class="' + (yy === y ? 'active' : '') + '" onclick="S.pay.year=\'' + yy + '\';RENDER.bayar()">' + yy + '</button>').join('') + '</div></div>';
  h += '<div class="mgrid wide">' + months.map(p => {
    const v = stBulan(k, p); const s = v[0];
    const pick = order.includes(p); const on = P.items.includes(p);
    const lbl = s === 'L' ? 'Lunas' : s === 'M' ? 'Validasi' : s === 'X' ? '—' : (p < now ? 'Menunggak' : p === now ? 'Jatuh Tempo' : 'Mendatang');
    return '<button class="mcell ' + (on ? 'sel' : s) + (pick ? ' pickable' : '') + '" ' + (pick ? 'onclick="togglePayMonth(\'' + p + '\')"' : 'disabled') + '><b>' + BLS[+p.slice(5) - 1] + ' ' + p.slice(0, 4) + '</b>' +
      (s === 'L' || s === 'X' || s === 'M' ? '<span class="st">' + lbl + '</span>' : '<span class="small">' + rp(v[2]) + '</span><span class="st">' + lbl + '</span>') +
      '<i class="bi ' + (on ? 'bi-check-circle-fill' : s === 'L' ? 'bi-check-circle' : s === 'M' ? 'bi-hourglass-split' : pick ? 'bi-circle' : '') + ' ic"></i></button>';
  }).join('') + '</div>';
  h += '<div class="notice mt-3 small" style="padding:10px 14px"><i class="bi bi-info-circle c-teal"></i> Bulan hijau sudah diverifikasi bendahara; kuning sedang divalidasi; merah menunggak. Pembayaran dicatat untuk bulan yang Anda pilih.</div>';
  h += '<div class="row mt-4 hide-mobile" style="justify-content:flex-end"><button class="btn primary lg" onclick="payNext(2)" ' + (P.items.length || P.bebas ? '' : 'disabled') + '>Lanjut: Info Rekening Transfer <i class="bi bi-arrow-right"></i></button></div></div>';
  h += '<div class="hide-mobile">' + ringkasanTagihan(k) + '</div></div>';
  h += '<div class="sticky-total"><div class="row between nowrap"><div><div class="small muted">Total Tagihan (' + (P.bebas ? 'termin' : P.items.length + ' item') + ')</div><b style="font-family:var(--font-h);font-size:24px">' + rp(Math.max(0, payTotal() - payDiskon())) + '</b></div><span class="pill lunas"><i class="bi bi-patch-check"></i>Verifikasi &lt; 24 Jam</span></div><button class="btn primary lg block mt-2" onclick="payNext(2)" ' + (P.items.length || P.bebas ? '' : 'disabled') + '>Lanjut: Rekening &amp; Transfer <i class="bi bi-arrow-right"></i></button></div>';
  return h;
}
function payNext(step) {
  const P = S.pay;
  if (step >= 2 && !P.items.length && !P.bebas) { toast('Pilih minimal satu bulan', 'warn'); return; }
  if (step === 4) return kirimBayar();
  P.step = step; RENDER.bayar(); window.scrollTo(0, 0);
}

function bayarStep2(k) {
  const P = S.pay, c = S.st.cfg, tot = Math.max(0, payTotal() - payDiskon());
  const ms = P.bebas ? 'Termin cicilan' : P.items.map(p => p === 'AWAL' ? 'Tunggakan' : bln(p, true)).join(', ');
  let h = '<div class="split"><div class="stack"><div class="card"><div class="row nowrap" style="gap:12px"><div style="width:44px;height:44px;border-radius:12px;background:var(--lunas-bg);color:var(--lunas);display:grid;place-items:center;flex:none"><i class="bi bi-geo-alt" style="font-size:20px"></i></div><div class="grow"><div class="row"><b style="font-family:var(--font-h);font-size:16px">Kavling ' + k.kode + '</b><span class="pill teal">' + KONDISI[k.kond] + '</span></div><div class="small muted">Pemilik: ' + esc(k.nama) + '</div></div></div>' +
    '<div class="card flat mt-3" style="background:var(--card-3)"><div class="row between small"><span class="muted">Rincian Periode (' + (P.bebas ? 'cicilan' : P.items.length + ' item') + ')</span><b class="right" style="max-width:60%">' + ms + '</b></div><div class="row between small mt-2"><span class="muted">Tarif IPL Bulanan</span><span>' + rp(k.t.tarif) + ' / bln</span></div>' + (payDiskon() ? '<div class="row between small mt-2 c-lunas"><span>Diskon keringanan</span><b>−' + rp(payDiskon()) + '</b></div>' : '') +
    '<div class="row between mt-3"><b>Total Pembayaran</b><b style="font-family:var(--font-h);font-size:26px;color:var(--primary)">' + rp(tot) + '</b></div></div></div>';
  h += '<div class="card"><div class="row between mb-3"><div class="row nowrap"><span style="font-family:var(--font-h);font-weight:800;color:#1d4ed8;background:var(--info-bg);padding:6px 10px;border-radius:8px">' + esc(c.rekening_bank) + '</span><div><b style="font-family:var(--font-h)">Rekening Resmi Paguyuban</b><div class="xs c-lunas bold">Terverifikasi Paguyuban J10–J18</div></div></div><i class="bi bi-patch-check-fill c-lunas" style="font-size:22px"></i></div>' +
    '<div class="copy-row mb-2"><div><div class="small muted">Nomor Rekening ' + esc(c.rekening_bank) + '</div><div class="v">' + esc(c.rekening_no) + '</div><div class="small muted">a.n. ' + esc(c.rekening_an) + ' (Bendahara)</div></div><button class="btn primary sm" onclick="salin(\'' + c.rekening_no + '\',\'Nomor rekening\')"><i class="bi bi-copy"></i>Salin</button></div>' +
    '<div class="copy-row mb-2"><div><div class="small muted">Nominal Transfer Tepat</div><div class="v c-primary">' + Math.round(tot) + '</div><div class="small muted">Transfer tanpa kode unik</div></div><button class="btn soft sm" onclick="salin(\'' + Math.round(tot) + '\',\'Nominal\')"><i class="bi bi-copy"></i>Salin</button></div>' +
    '<div class="copy-row"><div><div class="small muted">Catatan / Berita Transfer</div><div class="v" style="font-size:16px;font-family:monospace">' + esc(payBerita()) + '</div><div class="small muted">Tulis di kolom berita m-Banking</div></div><button class="btn soft sm" onclick="salin(\'' + esc(payBerita()) + '\',\'Berita transfer\')"><i class="bi bi-copy"></i>Salin</button></div></div></div>';
  h += '<div class="stack"><div class="card"><h3 style="font-size:16px" class="mb-3"><i class="bi bi-lightbulb c-tunggu"></i> 3 Langkah Mudah Pembayaran</h3><div class="tl">' +
    '<div class="it"><span class="n" style="background:var(--info-bg);color:var(--info)">1</span><div><p style="color:var(--text);font-size:13.5px">Buka aplikasi <b>m-Banking</b> (BCA atau bank lain via BI-Fast).</p></div></div>' +
    '<div class="it"><span class="n" style="background:var(--info-bg);color:var(--info)">2</span><div><p style="color:var(--text);font-size:13.5px">Tempel nomor rekening <b>' + esc(c.rekening_no) + '</b> dan nominal <b>' + rp(tot) + '</b>.</p></div></div>' +
    '<div class="it"><span class="n" style="background:var(--info-bg);color:var(--info)">3</span><div><p style="color:var(--text);font-size:13.5px">Ambil <b>tangkapan layar</b> bukti transfer berhasil untuk diunggah pada langkah berikutnya.</p></div></div></div></div>' +
    '<button class="btn primary lg block" onclick="payNext(3)">Sudah Transfer, Lanjut Unggah Bukti <i class="bi bi-arrow-right"></i></button><button class="btn ghost block" onclick="payNext(1)"><i class="bi bi-arrow-left"></i> Kembali ke Pilih Bulan</button></div></div>';
  return h;
}

function bayarStep3(k) {
  const P = S.pay, tot = Math.max(0, payTotal() - payDiskon()), c = S.st.cfg;
  const ker = keringananAktif(k.kode);
  let h = '<div class="split"><div class="stack"><div class="card flat" style="background:var(--card-3)"><div class="row between"><b style="font-family:var(--font-h)"><i class="bi bi-geo-alt"></i> Kavling ' + k.kode + '</b><span class="pill lunas">' + (P.bebas ? 'CICILAN' : P.items.length + ' ITEM') + '</span></div><div class="card flat mt-2 row between"><div><div class="small muted">Periode Tagihan</div><b>' + (P.bebas ? 'Termin cicilan' : P.items.map(p => p === 'AWAL' ? 'Tunggakan' : bln(p, true)).join(', ')) + '</b></div><div class="right"><div class="small muted">Total Transfer</div><b style="font-family:var(--font-h);font-size:20px;color:var(--primary)">' + rp(tot) + '</b></div></div><div class="small muted mt-2"><i class="bi bi-bank"></i> Tujuan: <b>' + esc(c.rekening_bank + ' ' + c.rekening_no) + '</b> (a.n ' + esc(c.rekening_an) + ')</div></div>';
  h += '<div class="card"><div class="row between mb-3"><h3 style="font-size:16px"><i class="bi bi-receipt"></i> Bukti Struk Transfer</h3>' + (P.file ? '<span class="pill lunas"><span class="dot"></span>Siap Kirim</span>' : '<span class="pill belum">Wajib</span>') + '</div>' +
    (P.file ? filePrevHtml(P.file, 'pilihBuktiBayar()') : '<div class="drop" onclick="pilihBuktiBayar()"><i class="bi bi-cloud-arrow-up big"></i><div class="bold mt-2">Ketuk untuk unggah bukti transfer</div><div class="small muted">JPG, PNG, atau PDF · dikompres otomatis maks. 1 MB</div></div>') + '</div></div>';
  h += '<div class="stack"><div class="card"><h3 style="font-size:16px" class="mb-3"><i class="bi bi-person-vcard"></i> Data Rekening Pengirim</h3><div class="form-grid">' +
    '<div class="field"><label class="req">Nama Pemilik Rekening Pengirim</label><div class="inp-group"><i class="bi bi-person"></i><input class="inp" id="pyNama" value="' + esc(P.nama) + '" placeholder="Sesuai nama di m-Banking" oninput="S.pay.nama=this.value"></div><span class="help">Boleh berbeda jika dibayarkan oleh kerabat atau tetangga.</span></div>' +
    '<div class="field"><label class="req">Tanggal Pengiriman</label><input type="date" class="inp" id="pyTgl" value="' + P.tanggal + '" max="' + todayStr() + '" onchange="S.pay.tanggal=this.value"></div>' +
    '<div class="field"><label>Nominal yang Ditransfer</label><div class="inp-group"><span class="pre">Rp</span><input class="inp" id="pyNom" inputmode="numeric" value="' + Math.round(P.nominal || tot).toLocaleString('id-ID') + '" oninput="S.pay.nominal=num(this.value)"></div></div>' +
    '<div class="field"><label class="req">Bank Pengirim</label><div class="chips">' + ['BCA', 'Mandiri', 'BRI', 'BNI', 'Lainnya'].map(b => '<button class="chip' + (P.bank === b ? ' active' : '') + '" onclick="S.pay.bank=\'' + b + '\';$$(\'#pg-bayar .chips .chip\').forEach(x=>x.classList.toggle(\'active\',x===this))">' + b + '</button>').join('') + '</div></div>' +
    '<div class="field"><label>Catatan Warga <span class="hint">Opsional</span></label><textarea class="ta" style="min-height:70px" id="pyCat" placeholder="Misal: titip bayar lewat adik" oninput="S.pay.catatan=this.value">' + esc(P.catatan) + '</textarea></div>' +
    (k.t.tb >= 2 && !ker ? '<label class="check"><input type="checkbox" ' + (P.minta ? 'checked' : '') + ' onchange="S.pay.minta=this.checked;$(\'#pyMintaBox\').classList.toggle(\'hidden\',!this.checked)"><span>Saya membayar kurang dari tagihan dan memohon <b>keringanan/diskon</b> kepada bendahara.</span></label><div id="pyMintaBox" class="' + (P.minta ? '' : 'hidden') + '"><textarea class="ta" style="min-height:60px" placeholder="Alasan singkat permohonan" oninput="S.pay.alasan=this.value">' + esc(P.alasan || '') + '</textarea></div>' : '') +
    '</div></div><div class="notice ok"><div class="ic" style="color:var(--lunas)"><i class="bi bi-shield-check"></i></div><div class="small"><b class="c-lunas">Verifikasi Cepat &amp; Transparan</b><br>Status otomatis menjadi <b class="c-tunggu">Menunggu Validasi</b>. Kuitansi resmi diterbitkan maksimal 1×24 jam oleh bendahara.</div></div>' +
    '<button class="btn primary lg block" id="btnKirimBayar" onclick="payNext(4)"><i class="bi bi-send"></i> Kirim Bukti Pembayaran</button><button class="btn ghost block" onclick="payNext(2)"><i class="bi bi-arrow-left"></i> Kembali</button><div class="xs muted center"><i class="bi bi-lock"></i> Tercatat otomatis di pembukuan kas Vancouver Extension</div></div></div>';
  return h;
}
async function pilihBuktiBayar() {
  const f = await pilihBerkas('image/*,application/pdf');
  if (f) { S.pay.file = f; RENDER.bayar(); }
}
async function kirimBayar() {
  const P = S.pay, k = KV(P.kode);
  P.nama = ($('#pyNama') || {}).value || P.nama;
  if (!P.nama.trim()) { toast('Nama pemilik rekening pengirim wajib diisi', 'warn'); $('#pyNama') && $('#pyNama').focus(); return; }
  if (!P.file && !isBend()) { toast('Unggah bukti transfer terlebih dahulu', 'warn'); return; }
  const tot = Math.max(0, payTotal() - payDiskon());
  const btn = $('#btnKirimBayar');
  await busy(btn, async () => {
    const ker = keringananAktif(P.kode);
    const data = {
      kode: P.kode, items: P.bebas ? [] : P.items, nominal_bebas: P.bebas || 0, nominal_transfer: P.nominal || tot, nama_pembayar: P.nama, bank: P.bank, tanggal: P.tanggal,
      catatan: (P.catatan || '') + (ker && ker.status === 'DISETUJUI' ? ' [Keringanan ' + ker.nomor + ']' : ''), minta_keringanan: !!P.minta || !!payDiskon(), alasan_keringanan: P.alasan || (payDiskon() ? 'Diskon pelunasan disetujui ' + ker.nomor : ''), file: P.file
    };
    const res = await call('bayar.kirim', data, { reqId: P.reqId || (P.reqId = uid()) });
    // Optimistic: tandai bulan menunggu di state lokal
    (P.items || []).forEach(p => { if (k.t.st[p]) { k.t.st[p][0] = 'M'; k.t.st[p][3] = res.id; } });
    P.result = res; P.step = 4;
    RENDER.bayar(); window.scrollTo(0, 0);
    toast('Bukti terkirim! Menunggu validasi bendahara.', 'ok');
    refreshBg();
  });
}
function bayarStep4(k) {
  const P = S.pay, r = P.result || {};
  const tot = num(r.nominal_transfer);
  let h = '<div style="max-width:560px;margin:0 auto" class="stack"><div class="card center" style="background:linear-gradient(180deg,var(--lunas-bg),var(--card))"><div style="width:72px;height:72px;border-radius:50%;background:var(--lunas-cell);color:var(--lunas);display:grid;place-items:center;margin:0 auto;font-size:36px"><i class="bi bi-check-circle"></i></div><h2 class="mt-3" style="font-size:24px;font-weight:800">Pembayaran Terkirim!</h2><p class="muted mt-1">Bukti transfer telah diterima sistem kas Vancouver Ext dan menunggu validasi bendahara lingkungan.</p>' +
    '<div class="row mt-3" style="justify-content:center"><span class="pill tunggu"><i class="bi bi-arrow-repeat"></i>Menunggu Validasi (Maks 1×24 Jam)</span></div><button class="chip mt-2" onclick="salin(\'' + esc(r.id) + '\',\'ID pembayaran\')">ID: ' + esc(r.id) + ' <i class="bi bi-copy"></i></button></div>';
  h += '<div class="card" style="padding:0;overflow:hidden"><div class="row between" style="background:var(--header-grad);color:#fff;padding:14px 16px"><div><div class="xs bold" style="color:#86efac;letter-spacing:.06em">TANDA TERIMA SEMENTARA</div><b style="font-family:var(--font-h);color:#fff">Bukti Setor Kas Warga</b></div><i class="bi bi-lock" style="font-size:20px"></i></div><div style="padding:16px" class="stack">' +
    '<div class="row between small"><span class="muted">No. Registrasi</span><b class="mono">' + esc(r.id) + '</b></div><div class="row between small"><span class="muted">Waktu Kirim</span><b>' + tgl(r.dibuat, true) + '</b></div>' +
    '<div class="row between small"><span class="muted">Unit / Kavling</span><b><i class="bi bi-geo-alt c-teal"></i> Kavling ' + k.kode + ' (' + KONDISI[k.kond] + ')</b></div><div class="row between small"><span class="muted">Pengirim</span><b>' + esc(r.nama_pembayar) + ' (' + esc(r.bank_pengirim) + ')</b></div>' +
    '<div class="card flat" style="background:var(--card-3)"><div class="row between mb-2"><span class="xs bold muted" style="letter-spacing:.06em">RINCIAN PERIODE BAYAR</span><span class="pill lunas">' + (r.jumlah_bulan || 0) + ' Item</span></div>' + (r.periode_list ? String(r.periode_list).split(',').map(p => '<div class="row between small"><span><i class="dot" style="color:var(--lunas)"></i> IPL ' + bln(p) + '</span><span>' + rp(k.t.st[p] ? k.t.st[p][1] : 0) + '</span></div>').join('') : '<div class="small">Pembayaran termin / nominal bebas</div>') + '</div>' +
    '<div class="xs bold muted" style="letter-spacing:.06em">TOTAL SETORAN</div><b style="font-family:var(--font-h);font-size:30px;color:var(--primary)">' + rp(tot) + '</b><div class="notice ok small" style="padding:10px 14px"><i>“Terbilang: ' + terbilang(tot) + '”</i></div></div></div>';
  const msg = 'Bukti setor IPL ' + k.kode + ' (' + r.id + ') sebesar ' + rp(tot) + ' telah dikirim dan menunggu validasi bendahara. Cek status: ' + urlPublik() + '/?kav=' + k.kode;
  h += '<button class="btn primary lg block" onclick="bukaWA(\'\',' + JSON.stringify(msg).replace(/"/g, '&quot;') + ')"><i class="bi bi-share"></i> Bagikan Bukti ke WhatsApp</button><button class="btn outline block" onclick="S.pay=null;go(\'status\')"><i class="bi bi-arrow-left"></i> Kembali ke Status Kavling ' + k.kode + '</button>' +
    '<div class="card"><h3 style="font-size:15px" class="mb-3"><i class="bi bi-question-square"></i> Apa langkah berikutnya?</h3><div class="tl"><div class="it"><span class="n">1</span><div><b>Pencocokan Mutasi</b><p>Bendahara mencocokkan setoran dengan mutasi rekening ' + esc(S.st.cfg.rekening_bank) + ' maksimal 1×24 jam.</p></div></div><div class="it"><span class="n">2</span><div><b>Status Lunas Resmi</b><p>Kalender iuran kavling ' + k.kode + ' otomatis berubah hijau (LUNAS) dan tanda terima resmi dapat diunduh.</p></div></div></div></div></div>';
  return h;
}
// ════════════════════════════════════════════════════════════
// BAGIAN 9: PERMOHONAN KERINGANAN & ANGSURAN (WARGA)
// ════════════════════════════════════════════════════════════
RENDER.keringanan = function () {
  const c = S.st.cfg;
  if (!S.ker) S.ker = { kode: '', opsi: 'CICILAN', termin: Math.min(5, num(c.termin_maks) || 6), dp: 0, tunda: 30, diskon: num(c.diskon_maks_persen) || 15, nama: '', wa: '', email: '', kategori: '', alasan: '', file: null, setuju: false };
  const K = S.ker;
  if (!K.kode && S.kavSel && KV(S.kavSel) && KV(S.kavSel).t.tb > 0) K.kode = S.kavSel;
  const k = K.kode ? KV(K.kode) : null;
  const tn = k ? k.t.tn : 0, tb = k ? k.t.tb : 0;
  const aktif = k ? keringananAktif(k.kode) : null;
  const periodeTunggak = k ? Object.keys(k.t.st).filter(p => ['T', 'P'].includes(k.t.st[p][0])).sort((a, b) => a === 'AWAL' ? -1 : b === 'AWAL' ? 1 : a < b ? -1 : 1) : [];
  if (k && !K.dp) K.dp = Math.round(tn * 0.3 / 1000) * 1000;
  const sisa = Math.max(0, tn - K.dp);
  const cicil = K.termin ? Math.ceil(sisa / K.termin / 1000) * 1000 : 0;
  const mulai = addM(S.st.periodeNow, 1);
  const diskonNom = Math.round(tn * K.diskon / 100);

  let h = pageHead({ crumbs: ['Dasbor Kas &amp; IPL', 'Layanan Warga', 'Permohonan Keringanan &amp; Angsuran'], eyebrow: '<span class="pill sedang">FORM KERINGANAN</span>', title: 'Formulir Permohonan Keringanan &amp; Angsuran IPL', sub: 'Pengajuan restrukturisasi tunggakan: diskon pelunasan, cicilan tanpa bunga, atau penundaan jatuh tempo. Diputuskan oleh bendahara &amp; ketua paguyuban.' });
  h += '<div class="split"><div class="stack">';
  // 1. Identitas
  h += '<div class="card"><div class="card-h"><h3><span class="pill dark">1</span> Data Identitas Kavling &amp; Pemohon</h3></div><div class="form-grid two">' +
    '<div class="field span2"><label class="req">Unit Kavling Terdaftar ' + (tb > 3 ? '<span class="pill berat">Tunggakan Kritis &gt; 3 Bln</span>' : tb ? '<span class="pill sedang">' + tb + ' bulan</span>' : '') + '</label>' + selectKavHtml('krKav', K.kode, 'S.ker.kode=this.value;S.ker.dp=0;RENDER.keringanan()', { placeholder: '— Pilih kavling yang memiliki tunggakan —', filter: x => x.t.tb > 0, showTunggak: true }) + '</div>' +
    '<div class="field"><label class="req">Nama Pemohon / Penghuni</label><input class="inp" value="' + esc(K.nama) + '" oninput="S.ker.nama=this.value" placeholder="Nama lengkap"><span class="help">Dapat diwakilkan istri/suami/ahli waris.</span></div>' +
    '<div class="field"><label>Status Hunian Kavling</label><input class="inp" value="' + (k ? KONDISI[k.kond] + ' · ' + (k.tipe === 'POJOK' ? 'Pojok' : 'Standar') : '') + '" disabled></div>' +
    '<div class="field"><label class="req">No. WhatsApp Aktif</label><div class="inp-group"><span class="pre">+62</span><input class="inp" inputmode="tel" value="' + esc(K.wa) + '" oninput="S.ker.wa=this.value" placeholder="812xxxxxxx"></div></div>' +
    '<div class="field"><label>Email <span class="hint">Opsional</span></label><input class="inp" type="email" value="' + esc(K.email) + '" oninput="S.ker.email=this.value" placeholder="nama@email.com"></div></div></div>';
  if (aktif) {
    h += '<div class="notice warn"><div class="ic"><i class="bi bi-info-circle"></i></div><div><b>Kavling ini sudah memiliki permohonan ' + esc(aktif.nomor) + '</b><div class="small">' + OPSI_KER[aktif.opsi] + ' · status: <b>' + aktif.status + '</b>. Hubungi bendahara untuk perubahan.</div></div></div>';
  }
  // 2. Rincian tunggakan
  h += '<div class="card"><div class="card-h"><h3><span class="pill dark">2</span> Rincian Posisi Tunggakan Berjalan</h3><span class="pill lunas"><i class="bi bi-arrow-repeat"></i>Sinkron Buku Kas</span></div>' +
    (k ? '<div class="grid g4" style="gap:10px"><div class="stat-mini"><small>Periode Nunggak</small><b class="c-berat">' + tb + ' Bulan</b><span>' + (periodeTunggak.length ? (periodeTunggak[0] === 'AWAL' ? 's.d. ' + bln(addM(c.periode_mulai_tagihan, -1), true) : bln(periodeTunggak[0], true)) + ' – ' + bln(periodeTunggak[periodeTunggak.length - 1] === 'AWAL' ? addM(c.periode_mulai_tagihan, -1) : periodeTunggak[periodeTunggak.length - 1], true) : '') + '</span></div>' +
      '<div class="stat-mini"><small>Tarif Pokok/Bln</small><b>' + rp(k.t.tarif) + '</b><span>' + (k.tipe === 'POJOK' ? 'Pojok' : 'Standar') + '</span></div><div class="stat-mini"><small>Denda Terlambat</small><b>Rp 0</b><span>Tanpa denda</span></div>' +
      '<div class="stat-mini" style="background:var(--info-bg)"><small>Total Kewajiban</small><b class="c-primary">' + rp(tn) + '</b><span>Wajib direstrukturisasi</span></div></div>' +
      '<div class="mt-3 small">' + periodeTunggak.map(p => '<div class="row between" style="padding:4px 0;border-bottom:1px dashed var(--border)"><span>' + (p === 'AWAL' ? 'Tunggakan sebelum ' + bln(c.periode_mulai_tagihan) : 'IPL ' + bln(p)) + '</span><b>' + rp(k.t.st[p][2]) + '</b></div>').join('') + '</div>'
      : emptyBox('bi-house', 'Pilih kavling untuk menampilkan rincian tunggakan')) + '</div>';
  // 3. Opsi
  const opsiCard = (o, title, badge, desc) => '<label class="radio-card' + (K.opsi === o ? ' on' : '') + '"><input type="radio" name="krOpsi" ' + (K.opsi === o ? 'checked' : '') + ' onchange="S.ker.opsi=\'' + o + '\';RENDER.keringanan()"><div class="grow"><div class="row between"><b style="font-family:var(--font-h)">' + title + '</b>' + badge + '</div><div class="small muted mt-1">' + desc + '</div></div></label>';
  h += '<div class="card"><div class="card-h"><h3><span class="pill dark">3</span> Pilihan Bentuk Keringanan</h3><p class="grow" style="flex-basis:100%">Tentukan skema sesuai kemampuan anggaran keluarga.</p></div><div class="stack" style="gap:10px">' +
    opsiCard('DISKON', 'Opsi A: Diskon Pelunasan Sekaligus', '<span class="pill lunas">Diskon s.d. ' + c.diskon_maks_persen + '%</span>', 'Potongan ' + K.diskon + '% (hemat ' + rp(diskonNom) + ') apabila melunasi seluruh tunggakan dalam 7 hari setelah disetujui.') +
    opsiCard('CICILAN', 'Opsi B: Restrukturisasi Cicilan Bertahap', '<span class="pill dark">Rekomendasi · Bunga 0%</span>', 'Bayar uang muka, sisa tunggakan dipecah 2–' + c.termin_maks + ' termin bersama IPL reguler.') +
    opsiCard('TUNDA', 'Opsi C: Penundaan Jatuh Tempo', '<span class="pill sedang">Maks ' + c.tunda_maks_hari + ' Hari</span>', 'Penangguhan pembayaran 30–' + c.tunda_maks_hari + ' hari dengan fasilitas lingkungan tetap aktif.') + '</div></div>';
  // 4. Simulasi
  h += '<div class="card"><div class="card-h"><h3><span class="pill dark">4</span> Simulasi Rencana Pembayaran</h3><span class="pill info">Status Simulasi: ' + (k ? 'Valid' : '—') + '</span></div>';
  if (K.opsi === 'CICILAN') {
    const terms = []; for (let i = 2; i <= (num(c.termin_maks) || 6); i++) terms.push(i);
    h += '<div class="form-grid two"><div class="field"><label>Durasi Termin Cicilan</label><div class="chips">' + terms.map(t => '<button class="chip' + (K.termin === t ? ' active' : '') + '" onclick="S.ker.termin=' + t + ';RENDER.keringanan()">' + t + ' Kali</button>').join('') + '</div></div>' +
      '<div class="field"><label>Komitmen Pembayaran Awal (DP)</label><div class="inp-group"><span class="pre">Rp</span><input class="inp" inputmode="numeric" value="' + K.dp.toLocaleString('id-ID') + '" onchange="S.ker.dp=Math.min(' + tn + ',num(this.value));RENDER.keringanan()"></div><span class="help">Saran 30%: ' + rp(Math.round(tn * 0.3 / 1000) * 1000) + '</span></div></div>' +
      '<div class="grid g3 mt-3" style="gap:10px"><div class="stat-mini"><small>Sisa Pokok Diangsur</small><b>' + rp(sisa) + '</b></div><div class="stat-mini"><small>Cicilan Tunggakan / Bln</small><b>' + rp(cicil) + '</b></div><div class="stat-mini ok"><small>+ IPL Reguler Berjalan</small><b>' + rp(cicil + (k ? k.t.tarif : 0)) + ' / Bln</b></div></div>' +
      '<div class="tbl-wrap mt-3"><table class="tbl"><thead><tr><th>Termin</th><th>Bulan</th><th>Jatuh Tempo</th><th class="r">Pokok Cicilan</th><th class="r">IPL Berjalan</th><th class="r">Total Setor</th></tr></thead><tbody>' +
      '<tr><td>DP</td><td>' + bln(S.st.periodeNow, true) + '</td><td>7 hari setelah disetujui</td><td class="r">' + rp(K.dp) + '</td><td class="r">-</td><td class="r bold">' + rp(K.dp) + '</td></tr>' +
      Array.from({ length: K.termin }, (_, i) => { const p = addM(mulai, i); return '<tr><td>Termin ' + (i + 1) + '</td><td>' + bln(p, true) + '</td><td>' + c.jatuh_tempo_hari + ' ' + bln(p, true) + '</td><td class="r">' + rp(cicil) + '</td><td class="r">' + rp(k ? k.t.tarif : 0) + '</td><td class="r bold">' + rp(cicil + (k ? k.t.tarif : 0)) + '</td></tr>'; }).join('') + '</tbody></table></div>';
  } else if (K.opsi === 'DISKON') {
    h += '<div class="field"><label>Persentase diskon yang dimohon (maks ' + c.diskon_maks_persen + '%)</label><input type="range" min="0" max="' + c.diskon_maks_persen + '" value="' + K.diskon + '" oninput="S.ker.diskon=+this.value;RENDER.keringanan()" style="width:100%;accent-color:var(--primary)"></div>' +
      '<div class="grid g3 mt-3" style="gap:10px"><div class="stat-mini"><small>Total Tunggakan</small><b>' + rp(tn) + '</b></div><div class="stat-mini ok"><small>Diskon ' + K.diskon + '%</small><b>−' + rp(diskonNom) + '</b></div><div class="stat-mini" style="background:var(--info-bg)"><small>Wajib Dilunasi</small><b class="c-primary">' + rp(tn - diskonNom) + '</b></div></div>';
  } else {
    const d = new Date(); d.setDate(d.getDate() + K.tunda);
    h += '<div class="field"><label>Lama penundaan</label><div class="chips">' + [30, 45, 60].filter(x => x <= num(c.tunda_maks_hari || 60)).map(x => '<button class="chip' + (K.tunda === x ? ' active' : '') + '" onclick="S.ker.tunda=' + x + ';RENDER.keringanan()">' + x + ' Hari</button>').join('') + '</div></div>' +
      '<div class="notice mt-3"><i class="bi bi-calendar-check c-teal" style="font-size:20px"></i><div>Tunggakan <b>' + rp(tn) + '</b> wajib dilunasi paling lambat <b>' + tgl(d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())) + '</b>. Selama masa tenggang tidak diterbitkan Surat Peringatan.</div></div>';
  }
  h += '</div>';
  // 5. Justifikasi
  h += '<div class="card"><div class="card-h"><h3><span class="pill dark">5</span> Justifikasi Permohonan &amp; Bukti Pendukung</h3></div><div class="form-grid">' +
    '<div class="field"><label class="req">Kategori Utama Kendala</label><select class="sel" onchange="S.ker.kategori=this.value"><option value="">— Pilih —</option>' + ['Kendala arus kas usaha / pekerjaan', 'Kehilangan pekerjaan / PHK', 'Biaya kesehatan keluarga', 'Rumah belum ditempati / disewakan', 'Musibah / bencana', 'Lainnya'].map(x => '<option' + (K.kategori === x ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></div>' +
    '<div class="field"><label class="req">Catatan Penjelasan &amp; Komitmen Pelunasan <span class="hint" id="krCnt">' + K.alasan.length + ' / 600</span></label><textarea class="ta" maxlength="600" oninput="S.ker.alasan=this.value;$(\'#krCnt\').textContent=this.value.length+\' / 600\'" placeholder="Jelaskan kondisi dan komitmen Anda (min. 20 karakter)">' + esc(K.alasan) + '</textarea></div>' +
    '<div class="field"><label>Dokumen Pendukung <span class="hint">Opsional · PDF/JPG/PNG</span></label>' + (K.file ? filePrevHtml(K.file, 'pilihDokKer()') : '<div class="drop" onclick="pilihDokKer()"><i class="bi bi-cloud-arrow-up big"></i><div class="bold mt-2">Klik untuk unggah berkas</div><div class="small c-lunas mt-1"><i class="bi bi-shield-lock"></i> Kerahasiaan data terjamin</div></div>') + '</div></div></div>';
  h += '<div class="card"><label class="check"><input type="checkbox" ' + (K.setuju ? 'checked' : '') + ' onchange="S.ker.setuju=this.checked"><span>Saya menyatakan data di atas benar, bersedia mematuhi kesepakatan yang disetujui pengurus, dan memahami fasilitas lingkungan tetap berjalan selama komitmen pembayaran dipenuhi.</span></label>' +
    '<div class="row mt-4" style="justify-content:flex-end"><button class="btn ghost" onclick="S.ker=null;go(\'status\')">Batal</button><button class="btn primary lg" id="btnKer" onclick="kirimKeringanan()" ' + (aktif || !k ? 'disabled' : '') + '><i class="bi bi-send"></i> Kirim Pengajuan Keringanan</button></div></div>';
  h += '</div>';
  // Kanan
  const beban = K.opsi === 'CICILAN' ? cicil + (k ? k.t.tarif : 0) : K.opsi === 'DISKON' ? tn - diskonNom : tn;
  h += '<div class="stack"><div class="card"><div class="row between mb-3"><div><div class="xs muted bold" style="letter-spacing:.06em">RINGKASAN PENGAJUAN</div><b class="mono">DRAF</b></div><span class="pill tunggu"><span class="dot"></span>Draf Aktif</span></div>' +
    '<div class="stack small" style="gap:8px"><div class="row between"><span class="muted">Unit Kavling</span><b>' + (k ? k.kode + ' (' + (k.tipe === 'POJOK' ? 'Pojok' : 'Standar') + ')' : '-') + '</b></div><div class="row between"><span class="muted">Total Tunggakan</span><b class="c-berat">' + rp(tn) + '</b></div><div class="row between"><span class="muted">Bentuk</span><b>' + OPSI_KER[K.opsi] + '</b></div>' +
    (K.opsi === 'CICILAN' ? '<div class="row between"><span class="muted">Uang Muka (DP)</span><b>' + rp(K.dp) + '</b></div><div class="row between"><span class="muted">Skema Angsuran</span><b>' + rp(cicil) + ' × ' + K.termin + '</b></div>' : '') +
    (K.opsi === 'DISKON' ? '<div class="row between"><span class="muted">Diskon</span><b class="c-lunas">−' + rp(diskonNom) + '</b></div>' : '') + '</div>' +
    '<div class="card flat mt-3" style="background:var(--card-3)"><div class="small muted">' + (K.opsi === 'CICILAN' ? 'Total Beban Tagihan per Bulan' : K.opsi === 'DISKON' ? 'Total Dilunasi Sekaligus' : 'Dilunasi Setelah Masa Tenggang') + '</div><b style="font-family:var(--font-h);font-size:28px">' + rp(beban) + '</b>' + (K.opsi === 'CICILAN' ? '<span class="small muted"> / bulan</span>' : '') + '</div><div class="xs muted center mt-2"><i class="bi bi-check-circle"></i> Simulasi dikunci saat formulir dikirim</div></div>' +
    '<div class="card"><h3 style="font-size:15px" class="mb-3"><i class="bi bi-diagram-3"></i> Alur Persetujuan Musyawarah</h3><div class="tl">' +
    '<div class="it"><span class="n">1</span><div><b>Warga Mengajukan Form</b><p>Hari H — dokumen masuk ke dasbor pengurus dan nomor tiket dibuat.</p></div></div>' +
    '<div class="it"><span class="n">2</span><div><b>Verifikasi Bendahara</b><p>1–2 hari kerja — rekonsiliasi mutasi bank &amp; konfirmasi via WhatsApp.</p></div></div>' +
    '<div class="it off"><span class="n">3</span><div><b>Persetujuan Ketua</b><p>Wajib untuk tunggakan di atas ' + rp(c.batas_persetujuan_ketua) + '.</p></div></div>' +
    '<div class="it off"><span class="n">4</span><div><b>Jadwal Tagihan Aktif</b><p>Skema tampil di halaman Cek Status &amp; Bayar IPL.</p></div></div></div></div>' +
    '<div class="card"><h3 style="font-size:15px" class="mb-3"><i class="bi bi-chat-dots"></i> Bantuan &amp; Konsultasi</h3><div class="row between nowrap card flat" style="background:var(--card-3)"><div><b class="small">Bendahara</b><div class="xs muted">' + esc(c.ttd_bendahara_nama) + '</div></div>' + (c.wa_bendahara ? '<button class="btn sm primary" onclick="bukaWA(S.st.cfg.wa_bendahara,\'Halo Bendahara, saya ingin konsultasi keringanan IPL\')"><i class="bi bi-whatsapp"></i>WhatsApp</button>' : '') + '</div></div></div></div>';
  $('#pg-keringanan').innerHTML = h;
};
async function pilihDokKer() { const f = await pilihBerkas(); if (f) { S.ker.file = f; RENDER.keringanan(); } }
async function kirimKeringanan() {
  const K = S.ker;
  if (!K.kode) return toast('Pilih kavling', 'warn');
  if (!K.nama.trim()) return toast('Nama pemohon wajib diisi', 'warn');
  if (!K.wa.trim()) return toast('Nomor WhatsApp wajib diisi', 'warn');
  if (!K.kategori) return toast('Pilih kategori kendala', 'warn');
  if (K.alasan.trim().length < 20) return toast('Penjelasan minimal 20 karakter', 'warn');
  if (!K.setuju) return toast('Centang pernyataan persetujuan', 'warn');
  await busy($('#btnKer'), async () => {
    const r = await call('keringanan.ajukan', { kode: K.kode, opsi: K.opsi, nama_pemohon: K.nama, no_wa: K.wa.replace(/^0/, ''), email: K.email, diskon_persen: K.diskon, termin: K.termin, dp: K.dp, tunda_hari: K.tunda, kategori: K.kategori, alasan: K.alasan, file: K.file }, { reqId: K.reqId || (K.reqId = uid()) });
    S.ker = null;
    modal({ title: 'Pengajuan Terkirim', sub: 'Nomor tiket ' + esc(r.nomor), icon: 'bi-check2-circle', size: 'sm', body: '<p>Permohonan <b>' + OPSI_KER[r.opsi] + '</b> untuk kavling <b>' + r.kode + '</b> telah diterima. Bendahara akan memverifikasi dan menghubungi Anda via WhatsApp dalam 1–2 hari kerja.</p>', foot: '<button class="btn primary" data-close>Selesai</button>' });
    go('status'); refreshBg();
  });
}

// ════════════════════════════════════════════════════════════
// BAGIAN 10: VALIDASI & BENDAHARA (HUB)
// ════════════════════════════════════════════════════════════
RENDER.validasi = function () {
  const st = S.st, tab = S.tab.validasi;
  const pend = (st.bayar || []).filter(b => b.status === 'MENUNGGU');
  const kerPend = (st.kering || []).filter(k => ['DIAJUKAN', 'DIVERIFIKASI'].includes(k.status));
  const mutBelum = (st.mutasi || []).filter(m => m.status === 'BELUM').length;
  let h = '<div class="hero mb-4"><div class="row between" style="gap:16px;align-items:flex-start"><div><span class="pill"><span class="dot" style="color:#86efac"></span>Mode ' + (isBend() ? 'Bendahara' : 'Pengurus') + ' Aktif (PIN Terverifikasi)</span><h2 class="mt-2">Rekonsiliasi &amp; Kas Masuk</h2><p>Periode berjalan: ' + bln(st.periodeNow) + ' · Saldo kas ' + rp(st.kas.saldo) + '</p></div>' +
    (isPeng() ? '<div class="row">' + (isBend() ? '<button class="btn mint" onclick="formBayarLangsung()"><i class="bi bi-cash-stack"></i> Input Pembayaran</button><button class="btn white" onclick="formPengeluaran()"><i class="bi bi-receipt"></i> Catat Pengeluaran</button><button class="btn white" onclick="formRutin()"><i class="bi bi-list-check"></i> Isi Pengeluaran Rutin</button>' : '') + '<button class="btn white" onclick="segarkan(this)" title="Muat ulang setelah mengedit spreadsheet"><i class="bi bi-arrow-clockwise"></i> Segarkan Data</button></div>' : '') + '</div></div>';
  const tabs = [['antrean', 'bi-clipboard-check', 'Validasi Pembayaran', pend.length], ['keringanan', 'bi-hand-thumbs-up', 'Keringanan', kerPend.length], ['jayaland', 'bi-building', 'Pemasukan Lain & Jaya Land', st.kas.piutangN], ['pengeluaran', 'bi-journal-text', 'Buku Pengeluaran', 0], ['rekon', 'bi-arrow-left-right', 'Rekonsiliasi BCA', mutBelum], ['riwayat', 'bi-clock-history', 'Riwayat Pembayaran', 0]];
  h += '<div class="tabs mb-4">' + tabs.map(t => '<button class="' + (tab === t[0] ? 'active' : '') + '" onclick="S.tab.validasi=\'' + t[0] + '\';RENDER.validasi()"><i class="bi ' + t[1] + '"></i>' + t[2] + (t[3] ? '<span class="cnt">' + t[3] + '</span>' : '') + '</button>').join('') + '</div>';
  h += '<div id="valBody"></div>';
  $('#pg-validasi').innerHTML = h;
  ({ antrean: tabAntrean, keringanan: tabKeringanan, jayaland: tabJayaland, pengeluaran: tabPengeluaran, rekon: tabRekon, riwayat: tabRiwayat })[tab]();
};

function posisiKasCard() {
  const st = S.st, pend = (st.bayar || []).filter(b => b.status === 'MENUNGGU');
  const kp = kepatuhan(st.periodeNow);
  return '<div class="card"><h3 style="font-size:17px" class="mb-3">Posisi Kas Berjalan</h3><div class="stack small" style="gap:10px"><div class="row between"><span class="muted">Saldo acuan (' + bln(st.kas.acuan, true) + ')</span><b>' + rp(st.kas.s0) + '</b></div><div class="row between"><span class="muted">Saldo Buku Kas</span><b class="c-lunas">' + rp(st.kas.saldo) + '</b></div><div class="row between c-tunggu"><span>Antrean Validasi (' + pend.length + ')</span><b>+ ' + rp(pend.reduce((a, b) => a + num(b.nominal_transfer), 0)) + '</b></div><div class="row between c-sedang"><span>Piutang ' + esc(st.cfg.nama_pengembang) + '</span><b>' + rp(st.kas.piutang) + '</b></div></div>' +
    '<div class="card flat mt-3 row between" style="background:var(--lunas-bg)"><span class="small">Kavling Lunas ' + bln(st.periodeNow, true) + '</span><b class="c-lunas">' + kp.lunas + ' / ' + kp.tot + ' (' + kp.pct.toLocaleString('id-ID') + '%)</b></div></div>';
}

// ── Tab: Antrean validasi ──
function tabAntrean() {
  const st = S.st;
  const pend = (st.bayar || []).filter(b => b.status === 'MENUNGGU').sort((a, b) => a.dibuat < b.dibuat ? -1 : 1);
  const tot = pend.reduce((a, b) => a + num(b.nominal_transfer), 0);
  let h = '<div class="split"><div>';
  h += '<div class="card mb-3 tight"><div class="row between"><label class="check" style="align-items:center"><input type="checkbox" id="cbAll" onchange="$$(\'.vcard .cb\').forEach(c=>c.checked=this.checked)" ' + (isBend() && pend.length ? '' : 'disabled') + '><span><b style="font-family:var(--font-h)">' + pend.length + ' Pembayaran Menunggu Konfirmasi</b><br><span class="small muted">Total antrean: <b>' + rp(tot) + '</b></span></span></label>' +
    (isBend() && pend.length ? '<button class="btn primary" id="btnSahMassal" onclick="sahMassal(this)"><i class="bi bi-check2-all"></i> Sahkan yang Dicentang</button>' : '') + '</div></div>';
  if (!pend.length) h += '<div class="card">' + emptyBox('bi-inbox', 'Tidak ada pembayaran yang menunggu validasi. Kerja bagus!') + '</div>';
  pend.forEach(b => {
    const k = KV(b.kode) || { nama: '-', kond: '' };
    const ker = keringananAktif(b.kode);
    const kurang = num(b.nominal_tagihan) - num(b.nominal_transfer);
    const items = String(b.periode_list || '').split(',').filter(Boolean);
    h += '<div class="vcard" data-id="' + b.id + '">' + (isBend() ? '<input type="checkbox" class="cb" value="' + b.id + '">' : '') + '<div class="grow" style="min-width:0">' +
      '<div class="row"><b class="mono c-info" style="color:var(--info)">#' + b.id + '</b><span class="pill teal">' + esc(b.metode === 'TRANSFER' ? 'Transfer ' + (b.bank_pengirim || '') : b.metode) + '</span>' + (k.kond === 'BELUM_DITEMPATI' ? '<span class="pill belum">Belum Ditempati</span>' : '') + '<span class="xs muted">Masuk: ' + tgl(b.dibuat, true) + '</span></div>' +
      '<div class="mt-1" style="font-family:var(--font-h);font-size:18px;font-weight:700">Kavling ' + b.kode + ' <span class="muted" style="font-size:14px;font-weight:500">• ' + esc(b.nama_pembayar) + (k.nama && k.nama !== b.nama_pembayar ? ' (pemilik: ' + esc(k.nama) + ')' : '') + '</span></div>' +
      '<div class="row mt-2"><span class="pill info"><i class="bi bi-calendar3"></i> ' + (items.length ? items.map(p => p === 'AWAL' ? 'Tunggakan' : bln(p, true)).join(', ') + ' (' + items.length + ')' : 'Nominal bebas / cicilan') + '</span><span class="pill lunas">' + rp(b.nominal_transfer) + '</span>' + (kurang > 0 ? '<span class="pill berat">Kurang ' + rp(kurang) + '</span>' : '') + '</div>' +
      '<div class="small muted mt-1">Tanggal transfer: ' + tgl(b.tanggal_bayar) + (b.catatan ? ' · <i>"' + esc(b.catatan) + '"</i>' : '') + '</div>' +
      (b.minta_keringanan ? '<div class="notice warn mt-2" style="padding:8px 12px"><i class="bi bi-hand-thumbs-up"></i><span class="small"><b>Minta keringanan:</b> ' + esc(b.minta_keringanan) + (ker && ker.opsi === 'DISKON' && ker.status === 'DISETUJUI' ? ' · Diskon disetujui ' + rp(ker.diskon_nominal) : '') + '</span></div>' : '') +
      (isBend() ? '<div class="row mt-3" style="justify-content:flex-end"><button class="btn danger sm" onclick="tolakBayar(\'' + b.id + '\')"><i class="bi bi-x-circle"></i> Tolak</button><button class="btn sm" onclick="sahBayar(\'' + b.id + '\')"><i class="bi bi-sliders"></i> Koreksi / Diskon</button><button class="btn primary sm" onclick="sahCepat(\'' + b.id + '\',this)"><i class="bi bi-check-circle"></i> SAH (Keluarkan TT)</button></div>' : '') +
      '</div><div class="thumb" onclick="lihatBerkas(\'' + b.bukti_file_id + '\',\'Bukti ' + b.id + '\')" data-file="' + b.bukti_file_id + '"><i class="bi bi-image" style="font-size:26px"></i></div></div>';
  });
  h += '</div><div class="stack">' + subsidiCard() + posisiKasCard() + '</div></div>';
  $('#valBody').innerHTML = h;
  // muat thumbnail bukti secara bertahap (maks 6 sekaligus)
  $$('.vcard .thumb[data-file]').slice(0, 6).forEach(t => {
    const id = t.dataset.file; if (!id) { t.innerHTML = '<span class="xs">Tanpa bukti</span>'; return; }
    call('berkas.get', { fileId: id }).then(d => { if (/image/.test(d.mime)) t.innerHTML = '<img src="data:' + d.mime + ';base64,' + d.b64 + '" alt="Bukti">'; else t.innerHTML = '<i class="bi bi-file-earmark-pdf" style="font-size:30px;color:var(--berat)"></i>'; }).catch(() => { });
  });
}
function subsidiCard() {
  const st = S.st, list = (st.masuk || []).filter(r => r.sumber === 'SUBSIDI_JAYALAND' && r.status === 'PIUTANG').sort((a, b) => a.periode < b.periode ? -1 : 1);
  return '<div class="card"><div class="row between mb-3"><div class="row nowrap"><i class="bi bi-buildings c-primary" style="font-size:22px"></i><div><b style="font-family:var(--font-h);font-size:16px">Subsidi ' + esc(st.cfg.nama_pengembang) + '</b><div class="xs muted">Kavling tanah kosong Blok J10–J18</div></div></div>' + (list.length ? '<span class="pill sedang">Tertunda</span>' : '<span class="pill lunas">Lunas</span>') + '</div>' +
    '<div class="card flat" style="background:var(--sedang-bg)"><div class="xs bold c-sedang" style="letter-spacing:.06em">TOTAL PIUTANG BERJALAN</div><b style="font-family:var(--font-h);font-size:26px">' + rp(st.kas.piutang) + '</b><div class="small muted">Akumulasi ' + list.length + ' bulan subsidi operasional</div></div>' +
    list.slice(0, 4).map(r => { const late = Math.max(0, Math.round((new Date(st.now) - new Date(r.periode + '-' + pad(+st.cfg.jatuh_tempo_hari || 10))) / 86400000)); return '<div class="row between mt-2 small"><div><b>Subsidi ' + bln(r.periode) + '</b><div class="xs muted">' + r.id + '</div></div><div class="right"><b>' + rp(r.nominal) + '</b>' + (late ? '<div class="xs c-berat">Lewat ' + late + ' hari</div>' : '') + '</div></div>'; }).join('') +
    (isBend() && list.length ? '<button class="btn teal block mt-3" onclick="formTerimaJL()"><i class="bi bi-check2-square"></i> Tandai Diterima dari ' + esc(st.cfg.nama_pengembang) + '</button>' : '') + '</div>';
}
function cariBayar(id) { return (S.st.bayar || []).find(b => b.id === id); }
function diskonOtomatis(b) {
  const ker = keringananAktif(b.kode);
  if (ker && ker.opsi === 'DISKON' && ker.status === 'DISETUJUI') return { d: Math.min(num(ker.diskon_nominal), Math.max(0, num(b.nominal_tagihan) - num(b.nominal_transfer))) || 0, a: 'Diskon pelunasan ' + ker.nomor };
  return { d: 0, a: '' };
}
async function sahCepat(id, btn) {
  const b = cariBayar(id); if (!b) return;
  const kurang = num(b.nominal_tagihan) - num(b.nominal_transfer);
  const dk = diskonOtomatis(b);
  if (kurang > 0 && !dk.d) { sahBayar(id); return; }
  await kirimValidasi([{ id: id, aksi: 'SAH', diskon: dk.d, alasan_diskon: dk.a }], btn);
}
async function sahMassal(btn) {
  const ids = $$('.vcard .cb:checked').map(c => c.value);
  if (!ids.length) return toast('Centang minimal satu pembayaran', 'warn');
  const list = ids.map(id => { const b = cariBayar(id); const dk = diskonOtomatis(b); return { id: id, aksi: 'SAH', diskon: dk.d, alasan_diskon: dk.a }; });
  if (!(await konfirmasi('Sahkan ' + ids.length + ' pembayaran?', 'Nomor tanda terima akan diterbitkan dan status tagihan berubah menjadi LUNAS. Pembayaran yang nominalnya kurang dari tagihan akan dicatat sebagai pembayaran sebagian (kecuali ada diskon keringanan yang sudah disetujui).', 'Sahkan Sekaligus'))) return;
  await kirimValidasi(list, btn);
}
async function kirimValidasi(list, btn) {
  await busy(btn, async () => {
    const r = await call('bayar.validasi', { list: list });
    // optimistic: hapus kartu
    list.forEach(v => { const el = $('.vcard[data-id="' + v.id + '"]'); if (el) el.remove(); const b = cariBayar(v.id); if (b) b.status = v.aksi === 'SAH' ? 'SAH' : 'DITOLAK'; });
    toast(r.length + ' pembayaran diproses', 'ok');
    RENDER.validasi(); refreshBg();
  });
}
function sahBayar(id) {
  const b = cariBayar(id); if (!b) return;
  const dk = diskonOtomatis(b);
  const kurang = Math.max(0, num(b.nominal_tagihan) - num(b.nominal_transfer));
  const m = modal({
    title: 'Sahkan Pembayaran ' + id, sub: 'Kavling ' + b.kode + ' · ' + esc(b.nama_pembayar), icon: 'bi-patch-check',
    body: '<div class="form-grid two"><div class="field"><label>Nominal Tagihan</label><input class="inp" value="' + rp(b.nominal_tagihan) + '" disabled></div>' +
      '<div class="field"><label class="req">Nominal Diterima (sesuai mutasi)</label><div class="inp-group"><span class="pre">Rp</span><input class="inp" id="svNom" inputmode="numeric" value="' + num(b.nominal_transfer).toLocaleString('id-ID') + '"></div></div>' +
      '<div class="field"><label>Diskon / Keringanan</label><div class="inp-group"><span class="pre">Rp</span><input class="inp" id="svDisk" inputmode="numeric" value="' + (dk.d || (b.minta_keringanan ? kurang : 0)).toLocaleString('id-ID') + '"></div><span class="help">Tidak masuk kas; dicatat sebagai potongan agar tagihan dianggap lunas.</span></div>' +
      '<div class="field"><label>Alasan Diskon</label><input class="inp" id="svAl" value="' + esc(dk.a || b.minta_keringanan || '') + '" placeholder="Wajib bila ada diskon"></div></div>' +
      '<div class="notice mt-3 small" id="svInfo"></div>',
    foot: '<button class="btn ghost" data-close>Batal</button><button class="btn primary" id="svOk"><i class="bi bi-check-circle"></i> Sahkan &amp; Terbitkan TT</button>'
  });
  const upd = () => { const n = num($('#svNom', m.el).value), d = num($('#svDisk', m.el).value); const sisa = num(b.nominal_tagihan) - n - d; $('#svInfo', m.el).innerHTML = '<i class="bi bi-calculator c-teal"></i> Kredit tagihan: <b>' + rp(n + d) + '</b> (' + rp(n) + ' kas + ' + rp(d) + ' diskon). ' + (sisa > 0 ? '<span class="c-berat">Sisa ' + rp(sisa) + ' tetap menjadi tunggakan.</span>' : sisa < 0 ? '<span class="c-lunas">Lebih ' + rp(-sisa) + ' menjadi deposit bulan berikutnya.</span>' : '<span class="c-lunas">Pas — semua bulan terpilih lunas.</span>'); };
  $$('input', m.el).forEach(i => i.oninput = upd); upd();
  $('#svOk', m.el).onclick = async () => {
    const d = num($('#svDisk', m.el).value), al = $('#svAl', m.el).value.trim();
    if (d > 0 && !al) return toast('Isi alasan diskon', 'warn');
    m.close();
    await kirimValidasi([{ id: id, aksi: 'SAH', nominal_transfer: num($('#svNom', m.el).value), diskon: d, alasan_diskon: al }]);
  };
}
async function tolakBayar(id) {
  const al = await mintaTeks('Tolak Pembayaran ' + id, 'Alasan penolakan (dikirim ke warga)', 'Contoh: bukti transfer tidak terbaca / nominal tidak ditemukan di mutasi', true);
  if (!al) return;
  await kirimValidasi([{ id: id, aksi: 'TOLAK', alasan_tolak: al }]);
}

function formBayarLangsung(kodeAwal) {
  let kode = kodeAwal || '', items = [], file = null;
  const m = modal({
    title: 'Input Pembayaran Langsung', sub: 'Tunai / transfer di luar aplikasi · langsung SAH', icon: 'bi-cash-stack', size: 'lg',
    body: '<div class="form-grid two"><div class="field span2"><label class="req">Kavling</label>' + selectKavHtml('blKav', kode, '', { placeholder: '— Pilih kavling —', filter: x => ditagih(x) }) + '</div><div class="field span2" id="blMonths"></div>' +
      '<div class="field"><label class="req">Nama Pembayar</label><input class="inp" id="blNama"></div><div class="field"><label class="req">Tanggal</label><input type="date" class="inp" id="blTgl" value="' + todayStr() + '"></div>' +
      '<div class="field"><label>Metode</label><select class="sel" id="blMet"><option value="TUNAI">Tunai (kas kecil)</option><option value="TRANSFER">Transfer BCA</option></select></div>' +
      '<div class="field"><label>Nominal Diterima</label><div class="inp-group"><span class="pre">Rp</span><input class="inp" id="blNom" inputmode="numeric"></div></div>' +
      '<div class="field"><label>Diskon / Keringanan</label><div class="inp-group"><span class="pre">Rp</span><input class="inp" id="blDisk" inputmode="numeric" value="0"></div></div><div class="field"><label>Alasan Diskon</label><input class="inp" id="blAl"></div>' +
      '<div class="field span2"><label>Bukti / Kuitansi <span class="hint">Opsional</span></label><div id="blFile"><button class="btn soft" id="blPick"><i class="bi bi-paperclip"></i> Lampirkan</button></div></div></div>',
    foot: '<button class="btn ghost" data-close>Batal</button><button class="btn primary" id="blOk"><i class="bi bi-check-circle"></i> Simpan &amp; Sahkan</button>'
  });
  const renderM = () => {
    const box = $('#blMonths', m.el);
    if (!kode) { box.innerHTML = ''; return; }
    const k = KV(kode), order = urutBelum(k);
    $('#blNama', m.el).value = $('#blNama', m.el).value || (isPeng() ? k.nama : '');
    box.innerHTML = '<label class="lbl-f">Bulan yang dibayar <span class="hint">ketuk untuk memilih / membatalkan</span></label><div class="mgrid wide mt-2">' + order.slice(0, 16).map(p => '<button class="mcell ' + (items.includes(p) ? 'sel' : k.t.st[p][0]) + ' pickable" data-p="' + p + '"><b>' + (p === 'AWAL' ? 'Tunggakan' : bln(p, true)) + '</b><span class="small">' + rp(k.t.st[p][2]) + '</span></button>').join('') + '</div>' + (order.length ? '' : '<div class="small c-lunas">Tidak ada tagihan terbuka.</div>');
    $$('[data-p]', box).forEach(b => b.onclick = () => { const q = b.dataset.p; items = items.includes(q) ? items.filter(x => x !== q) : order.filter(x => x === q || items.includes(x)); $('#blNom', m.el).value = items.reduce((a, p) => a + k.t.st[p][2], 0).toLocaleString('id-ID'); renderM(); });
  };
  $('#blKav', m.el).onchange = e => { kode = e.target.value; items = []; renderM(); };
  renderM();
  $('#blPick', m.el).onclick = async e => { e.preventDefault(); file = await pilihBerkas(); if (file) $('#blFile', m.el).innerHTML = filePrevHtml(file, ''); };
  $('#blOk', m.el).onclick = async e => {
    if (!kode) return toast('Pilih kavling', 'warn');
    if (!items.length && !num($('#blNom', m.el).value)) return toast('Pilih bulan atau isi nominal', 'warn');
    const d = num($('#blDisk', m.el).value);
    if (d > 0 && !$('#blAl', m.el).value.trim()) return toast('Isi alasan diskon', 'warn');
    await busy(e.currentTarget, async () => {
      const r = await callMsg('bayar.input', { kode: kode, items: items, nominal_bebas: items.length ? 0 : num($('#blNom', m.el).value), nominal_transfer: num($('#blNom', m.el).value), diskon: d, alasan_diskon: $('#blAl', m.el).value, nama_pembayar: $('#blNama', m.el).value || 'Warga', tanggal: $('#blTgl', m.el).value, metode: $('#blMet', m.el).value, bank: $('#blMet', m.el).value === 'TRANSFER' ? 'BCA' : 'Tunai', file: file });
      m.close(); toast(r.message, 'ok'); refreshBg();
    });
  };
}

// ── Tab: Keringanan (pengurus) ──
function tabKeringanan() {
  const list = (S.st.kering || []).slice().sort((a, b) => a.dibuat < b.dibuat ? 1 : -1);
  const f = S.filters.kerSt || 'aktif';
  const shown = list.filter(r => f === 'semua' || (f === 'aktif' ? ['DIAJUKAN', 'DIVERIFIKASI'].includes(r.status) : r.status === f));
  let h = '<div class="card"><div class="card-h"><div><h3><i class="bi bi-hand-thumbs-up c-primary"></i>Permohonan Keringanan &amp; Angsuran</h3><p>Verifikasi oleh bendahara · tunggakan &gt; ' + rp(S.st.cfg.batas_persetujuan_ketua) + ' wajib disetujui Ketua/Pengurus.</p></div><div class="seg">' +
    [['aktif', 'Perlu Tindakan'], ['DISETUJUI', 'Disetujui'], ['DITOLAK', 'Ditolak'], ['semua', 'Semua']].map(x => '<button class="' + (f === x[0] ? 'active' : '') + '" onclick="S.filters.kerSt=\'' + x[0] + '\';tabKeringanan()">' + x[1] + '</button>').join('') + '</div></div>';
  if (!shown.length) h += emptyBox('bi-inbox', 'Tidak ada permohonan pada filter ini');
  shown.forEach(r => {
    const k = KV(r.kode) || {};
    const butuhKetua = num(r.tunggakan_nominal) > num(S.st.cfg.batas_persetujuan_ketua);
    const stCls = { DIAJUKAN: 'tunggu', DIVERIFIKASI: 'info', DISETUJUI: 'lunas', DITOLAK: 'berat', SELESAI: 'belum' }[r.status];
    const skema = r.opsi === 'DISKON' ? 'Diskon ' + r.diskon_persen + '% = ' + rp(r.diskon_nominal) + ' · bayar ' + rp(num(r.tunggakan_nominal) - num(r.diskon_nominal)) : r.opsi === 'CICILAN' ? 'DP ' + rp(r.dp) + ' + ' + rp(r.cicilan) + ' × ' + r.termin + ' termin mulai ' + bln(r.mulai_periode, true) : 'Ditunda ' + r.tunda_hari + ' hari s.d. ' + tgl(r.tunda_sampai);
    let acts = '';
    if (isBend() && r.status === 'DIAJUKAN') acts = '<button class="btn danger sm" data-a="TOLAK">Tolak</button><button class="btn sm" data-a="VERIFIKASI"><i class="bi bi-check2"></i> Verifikasi</button>' + (!butuhKetua ? '<button class="btn primary sm" data-a="SETUJUI"><i class="bi bi-check2-circle"></i> Setujui</button>' : '');
    else if (r.status === 'DIVERIFIKASI' && (S.peran === 'PENGURUS' || (isBend() && !butuhKetua))) acts = '<button class="btn danger sm" data-a="TOLAK">Tolak</button><button class="btn primary sm" data-a="SETUJUI"><i class="bi bi-check2-circle"></i> Setujui</button>';
    else if (isBend() && r.status === 'DISETUJUI') acts = '<button class="btn sm" data-a="SELESAI"><i class="bi bi-flag"></i> Tandai Selesai</button>';
    h += '<div class="lcard" data-id="' + r.id + '"><div class="row between"><div class="row"><b class="mono">' + esc(r.nomor) + '</b><span class="pill ' + stCls + '">' + r.status + '</span><span class="pill teal">' + OPSI_KER[r.opsi] + '</span>' + (butuhKetua ? '<span class="pill sedang">Perlu Ketua</span>' : '') + '</div><span class="xs muted">' + tgl(r.dibuat, true) + '</span></div>' +
      '<div><b style="font-family:var(--font-h);font-size:16px">Kavling ' + r.kode + '</b> <span class="muted">· ' + esc(r.nama_pemohon) + ' · <a href="' + waLink(r.no_wa, 'Halo ' + r.nama_pemohon + ', terkait permohonan keringanan IPL ' + r.nomor + '…') + '" target="_blank"><i class="bi bi-whatsapp"></i> ' + esc(r.no_wa) + '</a></span></div>' +
      '<div class="row small"><span>Tunggakan: <b class="c-berat">' + rp(r.tunggakan_nominal) + '</b> (' + r.tunggakan_bulan + ' bln)</span><span class="muted">·</span><span><b>' + skema + '</b></span></div>' +
      '<div class="small muted"><b>' + esc(r.kategori) + ':</b> ' + esc(r.alasan) + '</div>' + (r.catatan_pengurus ? '<div class="small"><i class="bi bi-chat-left-text"></i> ' + esc(r.catatan_pengurus) + '</div>' : '') +
      '<div class="row" style="justify-content:flex-end">' + (r.file_id ? '<button class="btn ghost sm" onclick="lihatBerkas(\'' + r.file_id + '\',\'Dokumen ' + esc(r.nomor) + '\')"><i class="bi bi-paperclip"></i> Dokumen</button>' : '') + acts + '</div></div>';
  });
  h += '</div>';
  $('#valBody').innerHTML = h;
  $$('#valBody [data-a]').forEach(b => b.onclick = () => putuskanKer(b.closest('[data-id]').dataset.id, b.dataset.a, b));
}
async function putuskanKer(id, aksi, btn) {
  const r = (S.st.kering || []).find(x => x.id === id);
  let kor = {};
  if (aksi === 'TOLAK') { const c = await mintaTeks('Tolak ' + r.nomor, 'Alasan penolakan', '', true); if (!c) return; kor.catatan = c; }
  else if ((aksi === 'VERIFIKASI' || aksi === 'SETUJUI') && isBend()) {
    const ok = await new Promise(res => {
      const m = modal({
        title: (aksi === 'SETUJUI' ? 'Setujui ' : 'Verifikasi ') + r.nomor, sub: OPSI_KER[r.opsi] + ' · Kavling ' + r.kode, icon: 'bi-sliders', size: 'sm',
        body: (r.opsi === 'DISKON' ? '<div class="field"><label>Diskon (%)</label><input class="inp" id="kkD" type="number" value="' + r.diskon_persen + '"></div>' : r.opsi === 'CICILAN' ? '<div class="form-grid two"><div class="field"><label>DP</label><input class="inp" id="kkDp" inputmode="numeric" value="' + num(r.dp).toLocaleString('id-ID') + '"></div><div class="field"><label>Termin</label><input class="inp" id="kkT" type="number" value="' + r.termin + '"></div></div>' : '<div class="field"><label>Hari penundaan</label><input class="inp" id="kkH" type="number" value="' + r.tunda_hari + '"></div>') +
          '<div class="field mt-3"><label>Catatan untuk warga</label><textarea class="ta" id="kkC" style="min-height:70px">' + esc(r.catatan_pengurus || '') + '</textarea></div>',
        foot: '<button class="btn ghost" data-close>Batal</button><button class="btn primary" id="kkOk">Simpan Keputusan</button>', onClose: () => res(false)
      });
      $('#kkOk', m.el).onclick = () => {
        kor.catatan = $('#kkC', m.el).value;
        if ($('#kkD', m.el)) kor.diskon_persen = num($('#kkD', m.el).value);
        if ($('#kkDp', m.el)) { kor.dp = num($('#kkDp', m.el).value); kor.termin = num($('#kkT', m.el).value); }
        if ($('#kkH', m.el)) kor.tunda_hari = num($('#kkH', m.el).value);
        m.el.remove(); res(true);
      };
    });
    if (!ok) return;
  } else if (!(await konfirmasi(aksi === 'SETUJUI' ? 'Setujui permohonan?' : 'Tandai selesai?', 'Permohonan ' + r.nomor + ' (' + OPSI_KER[r.opsi] + ', kavling ' + r.kode + ').'))) return;
  await busy(btn, async () => {
    const res = await callMsg('keringanan.putuskan', { id: id, aksi: aksi, koreksi: kor || {} });
    toast(res.message, 'ok');
    if (aksi === 'SETUJUI' || aksi === 'VERIFIKASI') {
      const d = res.data;
      const msg = 'Yth. ' + d.nama_pemohon + ', permohonan keringanan IPL ' + d.nomor + ' (kavling ' + d.kode + ') telah ' + (aksi === 'SETUJUI' ? 'DISETUJUI' : 'diverifikasi bendahara') + '. ' + (d.opsi === 'CICILAN' ? 'Skema: DP ' + rp(d.dp) + ' lalu ' + rp(d.cicilan) + ' x ' + d.termin + ' termin + IPL berjalan.' : d.opsi === 'DISKON' ? 'Diskon ' + rp(d.diskon_nominal) + ', silakan lunasi ' + rp(num(d.tunggakan_nominal) - num(d.diskon_nominal)) + ' dalam 7 hari.' : 'Batas pelunasan: ' + tgl(d.tunda_sampai) + '.') + ' Terima kasih.';
      if (S.st.wa && S.st.wa.aktif && S.st.cfgFull && S.st.cfgFull.wa_auto_keringanan !== 'N' && aksi === 'SETUJUI') toast('Notifikasi WA otomatis masuk antrean', 'info');
      else if (await konfirmasi('Kabari warga via WhatsApp?', esc(msg), 'Buka WhatsApp')) bukaWA(d.no_wa, msg);
    }
    refreshBg();
  });
}

// ── Tab: Pemasukan lain & Jaya Land ──
function tabJayaland() {
  const st = S.st, all = st.masuk || [];
  const jl = all.filter(r => r.sumber === 'SUBSIDI_JAYALAND').sort((a, b) => a.periode < b.periode ? 1 : -1);
  const y = st.periodeNow.slice(0, 4);
  const cair = jl.filter(r => r.status === 'DITERIMA' && (r.tgl_diterima || '').slice(0, 4) === y).reduce((a, r) => a + num(r.nominal), 0);
  const p = st.periodeNow;
  const nve = all.filter(r => r.sumber === 'NVE' && (r.tgl_diterima || r.tanggal).slice(0, 7) === p).reduce((a, r) => a + num(r.nominal), 0);
  const lain = all.filter(r => !['SUBSIDI_JAYALAND', 'NVE'].includes(r.sumber) && (r.tgl_diterima || r.tanggal).slice(0, 7) === p).reduce((a, r) => a + num(r.nominal), 0);
  let h = '<div class="row between mb-3"><div class="row">' + (isBend() ? '<button class="btn primary" onclick="formPemasukan()"><i class="bi bi-plus-circle"></i> Catat Pemasukan NVE / Lainnya</button><button class="btn teal" onclick="formTerimaJL()"><i class="bi bi-check2-square"></i> Tandai Diterima Subsidi</button>' : '') + '</div><button class="btn soft sm" onclick="eksporPemasukan()"><i class="bi bi-download"></i> Unduh Rekap</button></div>';
  h += '<div class="grid g4 mb-4">' + metric({ icon: 'bi-clipboard-x', lbl: 'Piutang Subsidi ' + esc(st.cfg.nama_pengembang), val: rp(st.kas.piutang), color: 'var(--sedang)', accent: '#ea580c', icoBg: 'var(--sedang-bg)', sub: st.kas.piutangN + ' bulan tertunggak' }) +
    metric({ icon: 'bi-calendar-check', lbl: 'Subsidi Cair (' + y + ')', val: rp(cair), sub: jl.filter(r => r.status === 'DITERIMA').length + ' bulan terealisasi' }) +
    metric({ icon: 'bi-shop', lbl: 'Pendapatan NVE (' + bln(p, true) + ')', val: rp(nve), accent: '#0f766e', icoBg: 'var(--teal-softer)', sub: nve ? 'Diterima' : 'Belum diterima' }) +
    metric({ icon: 'bi-piggy-bank', lbl: 'Bunga Bank & Lainnya', val: rp(lain), accent: '#1d4ed8', icoBg: 'var(--info-bg)', sub: 'Bulan ini' }) + '</div>';
  h += '<div class="card mb-4"><div class="card-h"><div><h3><i class="bi bi-buildings c-primary"></i>Piutang &amp; Kompensasi Subsidi Pengembang</h3><p>Rp ' + num(st.cfg.subsidi_jayaland_bulanan).toLocaleString('id-ID') + '/bulan · diakui sebagai pendapatan saat dana masuk; sebelum itu dicatat sebagai piutang.</p></div></div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Periode</th><th>ID</th><th class="r">Nominal</th><th>Status</th><th>Diterima / Ref</th><th></th></tr></thead><tbody>' +
    (jl.length ? jl.map(r => '<tr><td><b>' + bln(r.periode) + '</b></td><td class="mono small">' + r.id + '</td><td class="r ' + (r.status === 'PIUTANG' ? 'c-berat' : '') + ' bold">' + rp(r.nominal) + '</td><td>' + (r.status === 'PIUTANG' ? '<span class="pill sedang"><span class="dot"></span>PIUTANG</span>' : '<span class="pill lunas"><span class="dot"></span>DITERIMA</span>') + '</td><td class="small">' + (r.status === 'DITERIMA' ? tgl(r.tgl_diterima) + (r.ref ? '<br><span class="muted">' + esc(r.ref) + '</span>' : '') : '-') + '</td><td class="r">' + (r.bukti_file_id ? '<button class="btn xs soft" onclick="lihatBerkas(\'' + r.bukti_file_id + '\')"><i class="bi bi-paperclip"></i></button> ' : '') + (isBend() && r.status === 'PIUTANG' ? '<button class="btn xs primary" onclick="formTerimaJL([\'' + r.id + '\'])">Cairkan</button>' : isBend() ? '<button class="btn xs ghost" onclick="hapusMasuk(\'' + r.id + '\')" title="Batalkan pencairan"><i class="bi bi-arrow-counterclockwise"></i></button>' : '') + '</td></tr>').join('') : '<tr><td colspan="6">' + emptyBox('bi-inbox', 'Belum ada data subsidi') + '</td></tr>') + '</tbody></table></div></div>';
  const others = all.filter(r => r.sumber !== 'SUBSIDI_JAYALAND').sort((a, b) => (a.tgl_diterima || a.tanggal) < (b.tgl_diterima || b.tanggal) ? 1 : -1);
  h += '<div class="card"><div class="card-h"><div><h3><i class="bi bi-journal-plus c-primary"></i>Buku Pemasukan Non-IPL</h3><p>NVE, bunga bank, sewa fasilitas, dan penerimaan lain.</p></div></div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>ID</th><th>Tanggal</th><th>Sumber</th><th>Uraian</th><th class="r">Nominal</th><th></th></tr></thead><tbody>' +
    (others.length ? others.map(r => '<tr><td class="mono small">' + r.id + '</td><td>' + tgl(r.tgl_diterima || r.tanggal) + '</td><td><span class="pill teal">' + (SUMBER[r.sumber] || r.sumber) + '</span></td><td>' + esc(r.uraian) + (r.ref ? '<div class="xs muted">' + esc(r.ref) + '</div>' : '') + '</td><td class="r bold c-lunas">+' + rp(r.nominal) + '</td><td class="r">' + (r.bukti_file_id ? '<button class="btn xs soft" onclick="lihatBerkas(\'' + r.bukti_file_id + '\')"><i class="bi bi-paperclip"></i></button> ' : '') + (isBend() ? '<button class="btn xs ghost" onclick="hapusMasuk(\'' + r.id + '\')"><i class="bi bi-trash"></i></button>' : '') + '</td></tr>').join('') : '<tr><td colspan="6">' + emptyBox('bi-inbox', 'Belum ada pemasukan lain') + '</td></tr>') + '</tbody></table></div></div>';
  $('#valBody').innerHTML = h;
}
function eksporPemasukan() {
  unduhCSV([['ID', 'Tanggal', 'Sumber', 'Periode', 'Uraian', 'Nominal', 'Status', 'Tgl Diterima', 'Ref']].concat((S.st.masuk || []).map(r => [r.id, r.tanggal, SUMBER[r.sumber] || r.sumber, r.periode, r.uraian, r.nominal, r.status, r.tgl_diterima, r.ref])), 'Pemasukan_Lain_' + S.st.now);
}
function formTerimaJL(ids) {
  const list = (S.st.masuk || []).filter(r => r.sumber === 'SUBSIDI_JAYALAND' && r.status === 'PIUTANG').sort((a, b) => a.periode < b.periode ? -1 : 1);
  if (!list.length) return toast('Tidak ada piutang subsidi', 'info');
  let sel = ids || list.map(r => r.id), file = null;
  const m = modal({
    title: 'Konfirmasi Pencairan Subsidi ' + esc(S.st.cfg.nama_pengembang), sub: 'Pencatatan realisasi dana kompensasi kavling tanah kosong ke Buku Kas', icon: 'bi-buildings', size: 'lg',
    body: '<div class="xs muted bold mb-2" style="letter-spacing:.06em">INVOICE PIUTANG</div><div class="grid g2" id="jlList" style="gap:10px"></div><div class="notice ok mt-3" id="jlTot"></div>' +
      '<div class="form-grid two mt-4"><div class="field"><label class="req">Tanggal Dana Masuk di Rekening</label><input type="date" class="inp" id="jlTgl" value="' + todayStr() + '"></div><div class="field"><label>Rekening Penerima</label><input class="inp" id="jlRek" value="' + esc(S.st.cfg.rekening_bank + ' ' + S.st.cfg.rekening_no) + '"></div>' +
      '<div class="field"><label>Nomor Referensi / ID Transaksi Bank</label><input class="inp" id="jlRef" placeholder="TRF-JL-…"></div><div class="field"><label>Bukti Transfer <span class="hint">Opsional</span></label><div id="jlFile"><button class="btn soft" id="jlPick"><i class="bi bi-paperclip"></i> Lampirkan</button></div></div></div>',
    foot: '<button class="btn ghost" data-close>Batal</button><button class="btn primary" id="jlOk"><i class="bi bi-check2-circle"></i> Konfirmasi Pencairan</button>'
  });
  const draw = () => {
    $('#jlList', m.el).innerHTML = list.map(r => '<label class="radio-card' + (sel.includes(r.id) ? ' on' : '') + '"><input type="checkbox" value="' + r.id + '" ' + (sel.includes(r.id) ? 'checked' : '') + '><div class="grow"><div class="row between"><b class="mono">' + r.id + '</b><span class="pill lunas">Siap Dicairkan</span></div><div class="small">Periode ' + bln(r.periode) + '</div><div class="row between mt-1"><span class="small muted">Subtotal</span><b>' + rp(r.nominal) + '</b></div></div></label>').join('');
    const tot = list.filter(r => sel.includes(r.id)).reduce((a, r) => a + num(r.nominal), 0);
    $('#jlTot', m.el).innerHTML = '<i class="bi bi-cash-coin c-lunas" style="font-size:22px"></i><div class="grow"><div class="small muted">Total Pencairan (' + sel.length + ' bulan)</div><b style="font-family:var(--font-h);font-size:20px">' + rp(tot) + '</b> <span class="small muted">(' + terbilang(tot) + ')</span></div><div class="small">Saldo baru: <b>' + rp(S.st.kas.saldo + tot) + '</b></div>';
    $$('#jlList input', m.el).forEach(i => i.onchange = () => { sel = $$('#jlList input:checked', m.el).map(x => x.value); draw(); });
  };
  draw();
  $('#jlPick', m.el).onclick = async () => { file = await pilihBerkas(); if (file) $('#jlFile', m.el).innerHTML = filePrevHtml(file, ''); };
  $('#jlOk', m.el).onclick = async e => {
    if (!sel.length) return toast('Pilih minimal satu periode', 'warn');
    await busy(e.currentTarget, async () => {
      const r = await callMsg('kas.subsidiJL', { ids: sel,  tanggal: $('#jlTgl', m.el).value, ref: $('#jlRef', m.el).value, rekening: $('#jlRek', m.el).value, file: file });
      m.close(); toast(r.message, 'ok'); refreshBg();
    });
  };
}
function formPemasukan() {
  let file = null;
  const m = modal({
    title: 'Catat Pemasukan Non-IPL', sub: 'NVE, bunga bank, sewa fasilitas, dll.', icon: 'bi-journal-plus',
    body: '<div class="form-grid two"><div class="field"><label class="req">Sumber</label><select class="sel" id="pmS">' + Object.keys(SUMBER).filter(k => k !== 'SUBSIDI_JAYALAND').map(k => '<option value="' + k + '">' + SUMBER[k] + '</option>').join('') + '</select></div><div class="field"><label class="req">Tanggal Diterima</label><input type="date" class="inp" id="pmT" value="' + todayStr() + '"></div>' +
      '<div class="field span2"><label class="req">Uraian</label><input class="inp" id="pmU" placeholder="Contoh: Kontribusi NVE Oktober 2026"></div><div class="field"><label class="req">Nominal</label><div class="inp-group"><span class="pre">Rp</span><input class="inp" id="pmN" inputmode="numeric" value="' + num(S.st.cfgFull && S.st.cfgFull.nve_bulanan).toLocaleString('id-ID') + '"></div></div><div class="field"><label>No. Referensi</label><input class="inp" id="pmR"></div>' +
      '<div class="field span2"><label>Bukti <span class="hint">Opsional</span></label><div id="pmF"><button class="btn soft" id="pmPick"><i class="bi bi-paperclip"></i> Lampirkan</button></div></div></div>',
    foot: '<button class="btn ghost" data-close>Batal</button><button class="btn primary" id="pmOk">Simpan</button>'
  });
  $('#pmS', m.el).onchange = e => { if (e.target.value !== 'NVE') $('#pmN', m.el).value = ''; };
  $('#pmPick', m.el).onclick = async () => { file = await pilihBerkas(); if (file) $('#pmF', m.el).innerHTML = filePrevHtml(file, ''); };
  $('#pmOk', m.el).onclick = async e => {
    await busy(e.currentTarget, async () => {
      const r = await callMsg('kas.masuk.simpan', { sumber: $('#pmS', m.el).value, tanggal: $('#pmT', m.el).value, uraian: $('#pmU', m.el).value || SUMBER[$('#pmS', m.el).value], nominal: num($('#pmN', m.el).value), ref: $('#pmR', m.el).value, file: file });
      m.close(); toast(r.message, 'ok'); refreshBg();
    });
  };
}
async function hapusMasuk(id) {
  if (!(await konfirmasi('Hapus / batalkan pemasukan?', 'Data ' + id + ' akan dihapus (subsidi pengembang kembali menjadi piutang).', 'Ya, hapus', true))) return;
  try { const r = await callMsg('kas.masuk.hapus', { id: id }); toast(r.message, 'ok'); S.st.masuk = (S.st.masuk || []).filter(x => x.id !== id || x.sumber === 'SUBSIDI_JAYALAND'); RENDER.validasi(); refreshBg(); } catch (e) { fail(e); }
}

// ── Tab: Buku pengeluaran ──
function tabPengeluaran() {
  const st = S.st, p = S.filters.outPer || st.periodeNow, kat = S.filters.outKat || '', q = (S.filters.outQ || '').toLowerCase();
  const all = (st.keluar || []).filter(r => r.tanggal.slice(0, 7) === p);
  const rows = all.filter(r => (!kat || r.kategori === kat) && (!q || (r.id + r.uraian + r.penerima).toLowerCase().includes(q))).sort((a, b) => a.tanggal < b.tanggal ? 1 : -1);
  const tot = all.reduce((a, r) => a + num(r.nominal), 0);
  const rutinK = ['GAJI_SATPAM', 'SAMPAH', 'PJU', 'KEBERSIHAN', 'KONSUMSI'];
  const rutin = all.filter(r => rutinK.includes(r.kategori)).reduce((a, r) => a + num(r.nominal), 0);
  const insid = all.filter(r => ['PERBAIKAN', 'PEMBELIAN'].includes(r.kategori)).reduce((a, r) => a + num(r.nominal), 0);
  const byKat = {}; all.forEach(r => { byKat[r.kategori] = (byKat[r.kategori] || 0) + num(r.nominal); });
  const months = []; for (let i = 0; i < 13; i++) months.push(addM(st.periodeNow, -i));
  let h = '<div class="row between mb-3"><div class="crumbs mb-0">Kas Lingkungan <i class="bi bi-chevron-right xs"></i> Buku Pengeluaran Kas <i class="bi bi-chevron-right xs"></i><span class="pill info">Periode ' + bln(p, true) + '</span></div>' +
    '<div class="row">' + (isBend() ? '<button class="btn soft sm" onclick="formRutin()"><i class="bi bi-lightning-charge"></i> Isi Template Rutin</button>' : '') + '<button class="btn soft sm" onclick="eksporKeluar()"><i class="bi bi-download"></i> Unduh Rekap</button>' + (isBend() ? '<button class="btn primary sm" onclick="formPengeluaran()"><i class="bi bi-plus-circle"></i> Catat Pengeluaran Baru</button>' : '') + '</div></div>';
  h += '<div class="grid g4 mb-4">' + metric({ icon: 'bi-receipt-cutoff', lbl: 'Total Pengeluaran ' + bln(p, true), val: rp(tot), accent: '#dc2626', icoBg: 'var(--berat-bg)', sub: all.length + ' transaksi' }) +
    metric({ icon: 'bi-arrow-repeat', lbl: 'Pos Rutin Operasional', val: rp(rutin), accent: '#1d4ed8', icoBg: 'var(--info-bg)', sub: tot ? Math.round(rutin / tot * 1000) / 10 + '% dari total belanja' : '-' }) +
    metric({ icon: 'bi-tools', lbl: 'Insidentil & Perbaikan', val: rp(insid), accent: '#d97706', icoBg: 'var(--tunggu-bg)', sub: all.filter(r => ['PERBAIKAN', 'PEMBELIAN'].includes(r.kategori)).length + ' kegiatan' }) +
    metric({ icon: 'bi-shield-check', lbl: 'Saldo Kas Riil', val: rp(st.kas.saldo), solid: true, sub: 'Buku kas aplikasi' }) + '</div>';
  h += '<div class="row between mb-2"><h3 style="font-size:16px"><i class="bi bi-pie-chart"></i> Alokasi Beban per Kategori</h3><span class="xs muted">' + Object.keys(byKat).length + ' kategori</span></div><div class="grid g6 mb-4" style="gap:10px">' +
    Object.keys(KAT_KELUAR).filter(k => byKat[k]).map(k => '<div class="kat" style="cursor:pointer" onclick="S.filters.outKat=\'' + k + '\';tabPengeluaran()"><small style="color:' + KAT_KELUAR[k][2] + '">' + KAT_KELUAR[k][0] + '<i class="dot"></i></small><b>' + rp(byKat[k]) + '</b><span><span></span><span>' + (tot ? Math.round(byKat[k] / tot * 1000) / 10 : 0) + '%</span></span></div>').join('') + (Object.keys(byKat).length ? '' : '<div class="small muted">Belum ada pengeluaran.</div>') + '</div>';
  h += '<div class="card mb-3 tight"><div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px"><div class="search"><i class="bi bi-search"></i><input class="inp" placeholder="Cari ID, uraian, penerima…" value="' + esc(S.filters.outQ || '') + '" oninput="S.filters.outQ=this.value;clearTimeout(window._oq);window._oq=setTimeout(tabPengeluaran,250)"></div>' +
    '<select class="sel" onchange="S.filters.outPer=this.value;tabPengeluaran()">' + months.map(m => '<option value="' + m + '"' + (m === p ? ' selected' : '') + '>' + bln(m) + '</option>').join('') + '</select>' +
    '<select class="sel" onchange="S.filters.outKat=this.value;tabPengeluaran()"><option value="">Semua Kategori</option>' + Object.keys(KAT_KELUAR).map(k => '<option value="' + k + '"' + (k === kat ? ' selected' : '') + '>' + KAT_KELUAR[k][0] + '</option>').join('') + '</select></div><div class="xs muted mt-2">Menampilkan ' + rows.length + ' dari ' + all.length + ' transaksi</div></div>';
  h += '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>No / Ref</th><th>Tanggal</th><th>Kategori</th><th>Uraian</th><th>Penerima</th><th>Metode</th><th class="r">Nominal</th><th>Nota</th>' + (isBend() ? '<th></th>' : '') + '</tr></thead><tbody>' +
    (rows.length ? rows.map(r => { const kk = KAT_KELUAR[r.kategori] || KAT_KELUAR.LAINNYA; return '<tr><td class="mono small">' + r.id + '</td><td class="small">' + tgl(r.tanggal) + '</td><td><span class="pill" style="background:' + kk[2] + '18;color:' + kk[2] + '"><i class="bi ' + kk[1] + '"></i>' + kk[0] + '</span></td><td style="min-width:200px">' + esc(r.uraian) + '</td><td class="small">' + esc(r.penerima) + '</td><td><span class="pill info">' + esc(r.metode) + '</span></td><td class="r bold">' + rp(r.nominal) + '</td><td>' + (r.nota_file_id ? '<button class="btn xs soft" onclick="lihatBerkas(\'' + r.nota_file_id + '\',\'Nota ' + r.id + '\')"><i class="bi bi-receipt"></i> Lihat</button>' : '<span class="xs faint">-</span>') + '</td>' + (isBend() ? '<td class="r" style="white-space:nowrap"><button class="btn xs ghost" onclick="formPengeluaran(\'' + r.id + '\')"><i class="bi bi-pencil"></i></button><button class="btn xs ghost" onclick="hapusKeluar(\'' + r.id + '\')"><i class="bi bi-trash"></i></button></td>' : '') + '</tr>'; }).join('') : '<tr><td colspan="9">' + emptyBox('bi-journal', 'Belum ada pengeluaran pada periode ini') + '</td></tr>') +
    '</tbody>' + (rows.length ? '<tfoot><tr><td colspan="6">Total</td><td class="r">' + rp(rows.reduce((a, r) => a + num(r.nominal), 0)) + '</td><td colspan="2"></td></tr></tfoot>' : '') + '</table></div>';
  h += '<div class="card mt-4 row nowrap" style="gap:14px"><i class="bi bi-shield-check c-lunas" style="font-size:24px"></i><div class="grow"><b style="font-family:var(--font-h)">Jejak Audit Buku Kas</b> <span class="pill lunas">Tercatat di Log</span><p class="small muted">Semua perubahan pengeluaran tercatat di sheet Log beserta peran &amp; waktu. Nota asli tersimpan di Google Drive folder Nota Pengeluaran.</p></div><div class="right small hide-mobile"><div class="muted">Dibukukan oleh</div><b>' + esc(st.cfg.ttd_bendahara_nama) + '</b> <span class="pill lunas">Bendahara</span></div></div>';
  $('#valBody').innerHTML = h;
}
function eksporKeluar() {
  unduhCSV([['ID', 'Tanggal', 'Kategori', 'Uraian', 'Penerima', 'Metode', 'Nominal']].concat((S.st.keluar || []).map(r => [r.id, r.tanggal, (KAT_KELUAR[r.kategori] || [r.kategori])[0], r.uraian, r.penerima, r.metode, r.nominal])), 'Pengeluaran_' + S.st.now);
}
function formPengeluaran(id) {
  const r = id ? (S.st.keluar || []).find(x => x.id === id) : null;
  let file = null, metode = r ? r.metode : 'TRANSFER';
  const m = modal({
    title: (r ? 'Ubah' : 'Catat') + ' Pengeluaran Kas Paguyuban', sub: 'Buku Kas Keluar &amp; Pengeluaran Operasional Lingkungan Blok J10–J18', icon: 'bi-receipt', size: 'lg',
    headExtra: r ? '' : '<button class="btn teal sm hide-mobile" id="peRutin" style="margin-right:8px"><i class="bi bi-lightning-charge"></i> Isi Template Rutin</button>',
    body: '<div class="form-grid two"><div class="field"><label class="req">Tanggal Pengeluaran <span class="hint">Sesuai tanggal nota</span></label><input type="date" class="inp" id="peT" value="' + (r ? r.tanggal : todayStr()) + '"></div>' +
      '<div class="field"><label class="req">Kategori Pengeluaran</label><select class="sel" id="peK">' + Object.keys(KAT_KELUAR).map(k => '<option value="' + k + '"' + (r && r.kategori === k ? ' selected' : '') + '>' + KAT_KELUAR[k][0] + '</option>').join('') + '</select></div>' +
      '<div class="field span2"><label class="req">Uraian / Keterangan <span class="hint">Rincian pekerjaan &amp; lokasi</span></label><textarea class="ta" id="peU" style="min-height:70px">' + esc(r ? r.uraian : '') + '</textarea></div>' +
      '<div class="field"><label>Penerima Dana / Toko / Vendor</label><input class="inp" id="peP" value="' + esc(r ? r.penerima : '') + '"></div>' +
      '<div class="field"><label class="req">Nominal Pengeluaran</label><div class="inp-group"><span class="pre">Rp</span><input class="inp big c-berat" id="peN" inputmode="numeric" value="' + (r ? num(r.nominal).toLocaleString('id-ID') : '') + '"></div><span class="help" id="peTb"></span></div>' +
      '<div class="field span2"><label>Metode Pembayaran Kas</label><div class="grid g2" style="gap:10px"><label class="radio-card' + (metode === 'TRANSFER' ? ' on' : '') + '"><input type="radio" name="peM" value="TRANSFER" ' + (metode === 'TRANSFER' ? 'checked' : '') + '><div><b><i class="bi bi-bank"></i> Transfer Kas ' + esc(S.st.cfg.rekening_bank) + '</b><div class="small muted">Rek. ' + esc(S.st.cfg.rekening_no) + '</div></div></label><label class="radio-card' + (metode === 'TUNAI' ? ' on' : '') + '"><input type="radio" name="peM" value="TUNAI" ' + (metode === 'TUNAI' ? 'checked' : '') + '><div><b><i class="bi bi-cash"></i> Kas Tunai</b><div class="small muted">Petty cash bendahara</div></div></label></div></div>' +
      '<div class="field span2"><label>Unggah Nota / Kuitansi / Foto <span class="hint">Opsional · JPG, PNG, PDF</span></label><div id="peF">' + (r && r.nota_file_id ? '<div class="small c-lunas mb-2"><i class="bi bi-check-circle"></i> Nota sudah terlampir</div>' : '') + '<div class="drop" id="pePick"><i class="bi bi-cloud-arrow-up big"></i><div class="small mt-1">Ketuk untuk melampirkan nota</div></div></div></div></div>',
    foot: '<button class="btn ghost" data-close>Batal</button><button class="btn primary" id="peOk"><i class="bi bi-save"></i> Simpan Pengeluaran</button>'
  });
  const tb = () => { $('#peTb', m.el).textContent = num($('#peN', m.el).value) ? 'Terbilang: ' + terbilang($('#peN', m.el).value) : ''; };
  $('#peN', m.el).oninput = tb; tb();
  $$('input[name=peM]', m.el).forEach(i => i.onchange = () => { metode = i.value; $$('input[name=peM]', m.el).forEach(x => x.closest('.radio-card').classList.toggle('on', x.checked)); });
  $('#pePick', m.el).onclick = async () => { file = await pilihBerkas(); if (file) $('#peF', m.el).innerHTML = filePrevHtml(file, ''); };
  if ($('#peRutin', m.el)) $('#peRutin', m.el).onclick = () => { m.close(); formRutin(); };
  $('#peOk', m.el).onclick = async e => {
    if (!$('#peU', m.el).value.trim()) return toast('Isi uraian', 'warn');
    if (!num($('#peN', m.el).value)) return toast('Isi nominal', 'warn');
    await busy(e.currentTarget, async () => {
      const res = await callMsg('kas.keluar.simpan', { id: id || '', tanggal: $('#peT', m.el).value, kategori: $('#peK', m.el).value, uraian: $('#peU', m.el).value, penerima: $('#peP', m.el).value, nominal: num($('#peN', m.el).value), metode: metode, file: file });
      m.close(); toast(res.message, 'ok'); refreshBg();
    });
  };
}
async function hapusKeluar(id) {
  if (!(await konfirmasi('Hapus pengeluaran?', 'Data ' + id + ' akan dihapus permanen (tercatat di log).', 'Hapus', true))) return;
  try { const r = await callMsg('kas.keluar.hapus', { id: id }); toast(r.message, 'ok'); S.st.keluar = (S.st.keluar || []).filter(x => x.id !== id); RENDER.validasi(); refreshBg(); } catch (e) { fail(e); }
}
function formRutin() {
  let tpl = [];
  try { tpl = JSON.parse((S.st.cfgFull || {}).template_rutin || '[]'); } catch (e) { tpl = []; }
  // gunakan nominal terakhir dari riwayat bila ada
  const rows = tpl.map(t => ({ kategori: t[0], uraian: t[1], penerima: t[2], nominal: t[3], on: true }));
  const m = modal({
    title: 'Catat Pengeluaran Kas Paguyuban', sub: 'Template rutin bulanan · ' + rows.length + ' pos', icon: 'bi-lightning-charge', size: 'lg',
    body: '<div class="row between mb-3"><span class="small"><i class="bi bi-magic c-teal"></i> Prefilled dari template. Centang pos yang hendak dibukukan sekaligus.</span><input type="date" class="inp" id="rtT" style="max-width:180px" value="' + todayStr() + '"></div><div id="rtList" class="stack" style="gap:10px"></div>' +
      '<button class="btn ghost sm mt-3" id="rtAdd"><i class="bi bi-plus"></i> Tambah pos</button><label class="check mt-3"><input type="checkbox" id="rtSave" checked><span>Simpan perubahan nominal sebagai template bulan berikutnya</span></label><div class="grid g3 mt-4" id="rtSum" style="gap:10px"></div>',
    foot: '<button class="btn ghost" data-close>Batal</button><button class="btn primary" id="rtOk"><i class="bi bi-check2-all"></i> Bukukan Pos Terpilih</button>'
  });
  const draw = () => {
    $('#rtList', m.el).innerHTML = rows.map((r, i) => '<div class="card flat tight" style="background:var(--card-3)"><div class="row nowrap" style="gap:10px;align-items:flex-start"><input type="checkbox" data-i="' + i + '" class="rtOn" style="width:22px;height:22px;accent-color:var(--primary);margin-top:12px" ' + (r.on ? 'checked' : '') + '><div class="grow grid" style="grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px">' +
      '<input class="inp" data-i="' + i + '" data-f="uraian" value="' + esc(r.uraian) + '" placeholder="Uraian"><input class="inp" data-i="' + i + '" data-f="penerima" value="' + esc(r.penerima) + '" placeholder="Penerima">' +
      '<select class="sel" data-i="' + i + '" data-f="kategori">' + Object.keys(KAT_KELUAR).map(k => '<option value="' + k + '"' + (r.kategori === k ? ' selected' : '') + '>' + KAT_KELUAR[k][0] + '</option>').join('') + '</select>' +
      '<div class="inp-group"><span class="pre">Rp</span><input class="inp bold" data-i="' + i + '" data-f="nominal" inputmode="numeric" value="' + num(r.nominal).toLocaleString('id-ID') + '"></div></div></div></div>').join('');
    sum();
    $$('.rtOn', m.el).forEach(c => c.onchange = () => { rows[c.dataset.i].on = c.checked; sum(); });
    $$('[data-f]', m.el).forEach(inp => inp.oninput = inp.onchange = () => { rows[inp.dataset.i][inp.dataset.f] = inp.dataset.f === 'nominal' ? num(inp.value) : inp.value; sum(); });
  };
  const sum = () => {
    const tot = rows.filter(r => r.on).reduce((a, r) => a + num(r.nominal), 0);
    $('#rtSum', m.el).innerHTML = '<div class="stat-mini"><small>Total ' + rows.filter(r => r.on).length + ' Pos</small><b class="c-berat">' + rp(tot) + '</b></div><div class="stat-mini"><small>Sumber Kas</small><b><i class="bi bi-bank"></i> ' + esc(S.st.cfg.rekening_bank) + '</b></div><div class="stat-mini ok"><small>Estimasi Saldo Akhir</small><b>' + rp(S.st.kas.saldo - tot) + '</b></div>';
  };
  draw();
  $('#rtAdd', m.el).onclick = () => { rows.push({ kategori: 'LAINNYA', uraian: '', penerima: '', nominal: 0, on: true }); draw(); };
  $('#rtOk', m.el).onclick = async e => {
    const pick = rows.filter(r => r.on && num(r.nominal) > 0);
    if (!pick.length) return toast('Pilih minimal satu pos dengan nominal', 'warn');
    await busy(e.currentTarget, async () => {
      const r = await callMsg('kas.keluar.rutin', { rows: pick, tanggal: $('#rtT', m.el).value, template: $('#rtSave', m.el).checked ? rows.filter(x => x.uraian) : null });
      m.close(); toast(r.message, 'ok'); refreshBg();
    });
  };
}

// ── Tab: Rekonsiliasi mutasi BCA ──
function tabRekon() {
  const st = S.st, list = (st.mutasi || []).slice().sort((a, b) => a.tanggal < b.tanggal ? 1 : -1);
  const f = S.filters.rkF || 'semua';
  const shown = list.filter(m => f === 'semua' || m.status === f);
  const cocok = list.filter(m => m.status === 'COCOK').length, belum = list.filter(m => m.status === 'BELUM').length;
  const refInfo = m => {
    if (m.ref_tipe === 'PEMBAYARAN') { const b = cariBayar(m.ref_id); return b ? '<b>Pembayaran IPL ' + b.kode + '</b><div class="xs muted">' + b.id + ' · ' + esc(b.nama_pembayar) + '</div>' : m.ref_id; }
    if (m.ref_tipe === 'PEMASUKAN') { const r = (st.masuk || []).find(x => x.id === m.ref_id); return r ? '<b>' + (SUMBER[r.sumber] || r.sumber) + '</b><div class="xs muted">' + r.id + '</div>' : m.ref_id; }
    if (m.ref_tipe === 'PENGELUARAN') { const r = (st.keluar || []).find(x => x.id === m.ref_id); return r ? '<b>' + esc(r.uraian).slice(0, 50) + '</b><div class="xs muted">' + r.id + '</div>' : m.ref_id; }
    if (m.ref_tipe === 'ABAIKAN') return '<span class="muted">Diabaikan</span>';
    return '<span class="c-tunggu small">Belum ditemukan di buku kas</span>';
  };
  let h = '<div class="row between mb-3"><div><h2 style="font-size:20px;font-weight:800">Pencocokan Rekening Koran ' + esc(st.cfg.rekening_bank) + '</h2><span class="pill lunas mt-1">Rek ' + esc(st.cfg.rekening_no) + ' a.n. ' + esc(st.cfg.rekening_an) + '</span></div>' +
    (isBend() ? '<div class="row"><button class="btn soft sm" onclick="formImporMutasi()"><i class="bi bi-file-earmark-arrow-up"></i> Impor Mutasi / CSV</button><button class="btn primary sm" onclick="cocokkanOtomatis(this)"><i class="bi bi-lightning-charge"></i> Cocokkan Otomatis</button></div>' : '') + '</div>';
  h += '<div class="grid g4 mb-4">' + metric({ icon: 'bi-bank', lbl: 'Saldo Buku Kas Paguyuban', val: rp(st.kas.saldo), sub: 'Realtime dari aplikasi' }) +
    metric({ icon: 'bi-check2-circle', lbl: 'Mutasi Cocok', val: cocok + ' / ' + list.length, accent: '#15803d', sub: list.length ? Math.round(cocok / list.length * 100) + '% klir' : 'Belum ada mutasi diimpor' }) +
    metric({ icon: 'bi-question-diamond', lbl: 'Belum Teridentifikasi', val: String(belum), accent: '#d97706', icoBg: 'var(--tunggu-bg)', color: belum ? 'var(--tunggu)' : '', sub: 'Perlu ditautkan' }) +
    metric({ icon: 'bi-clipboard-data', lbl: 'Total Mutasi Diimpor', val: String(list.length), accent: '#1d4ed8', icoBg: 'var(--info-bg)', sub: list.filter(m => m.jenis === 'CR').length + ' masuk / ' + list.filter(m => m.jenis === 'DB').length + ' keluar' }) + '</div>';
  h += '<div class="card"><div class="card-h"><div><h3>Daftar Pencocokan Buku Kas vs Mutasi Bank</h3><p>Cocok otomatis berdasarkan nominal, tanggal (±3 hari), dan kode kavling di berita transfer.</p></div><div class="seg">' + [['semua', 'Semua'], ['BELUM', 'Belum Cocok'], ['COCOK', 'Cocok'], ['ABAIKAN', 'Diabaikan']].map(x => '<button class="' + (f === x[0] ? 'active' : '') + '" onclick="S.filters.rkF=\'' + x[0] + '\';tabRekon()">' + x[1] + '</button>').join('') + '</div></div>';
  h += '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Tanggal</th><th>Mutasi Rekening Koran</th><th class="r">Nominal</th><th>Buku Kas Paguyuban</th><th>Status</th>' + (isBend() ? '<th></th>' : '') + '</tr></thead><tbody>' +
    (shown.length ? shown.slice(0, 300).map(m => '<tr><td class="small" style="white-space:nowrap">' + tgl(m.tanggal) + '</td><td style="min-width:220px" class="small">' + esc(m.keterangan) + '</td><td class="r bold ' + (m.jenis === 'CR' ? 'c-lunas' : 'c-berat') + '" style="white-space:nowrap">' + (m.jenis === 'CR' ? 'CR ' : 'DB ') + rp(m.nominal) + '</td><td style="min-width:180px">' + refInfo(m) + '</td><td>' + (m.status === 'COCOK' ? '<span class="pill lunas"><i class="bi bi-check2"></i>MATCHED</span>' : m.status === 'ABAIKAN' ? '<span class="pill belum">ABAIKAN</span>' : '<span class="pill tunggu">BELUM</span>') + '</td>' +
      (isBend() ? '<td class="r">' + (m.status === 'BELUM' ? '<button class="btn xs primary" onclick="tindakMutasi(\'' + m.id + '\')">Tindak lanjut</button>' : '') + '</td>' : '') + '</tr>').join('') : '<tr><td colspan="6">' + emptyBox('bi-file-earmark-spreadsheet', 'Belum ada mutasi. Klik "Impor Mutasi / CSV" lalu tempel data dari KlikBCA / e-Statement.') + '</td></tr>') + '</tbody></table></div></div>';
  h += '<div class="grid g2 mt-4"><div class="card row nowrap" style="gap:14px;align-items:flex-start"><i class="bi bi-shield-check c-lunas" style="font-size:24px"></i><div><b style="font-family:var(--font-h)">Integritas &amp; Akuntabilitas Kas</b><p class="small muted mt-1">Indikator keberhasilan: saldo kas di dasbor = saldo laporan kas = saldo rekening ' + esc(st.cfg.rekening_bank) + ' (selisih Rp 0 setelah rekonsiliasi).</p></div></div>' +
    '<div class="card"><b style="font-family:var(--font-h)"><i class="bi bi-question-circle c-tunggu"></i> Transfer Tanpa Keterangan?</b><p class="small muted mt-1">Mutasi masuk yang belum teridentifikasi dapat ditautkan ke kavling (otomatis dialokasikan ke tagihan terlama), dicatat sebagai pemasukan lain, atau diabaikan.</p><div class="row between mt-2 small"><span>Mutasi pending saat ini</span><b>' + belum + ' mutasi</b></div></div></div>';
  $('#valBody').innerHTML = h;
}
function formImporMutasi() {
  const m = modal({
    title: 'Impor Mutasi Rekening', sub: 'Tempel dari KlikBCA (Mutasi Rekening), e-Statement, atau CSV', icon: 'bi-file-earmark-arrow-up', size: 'lg',
    body: '<div class="notice small mb-3"><i class="bi bi-info-circle c-teal"></i><div>Setiap baris minimal memuat <b>tanggal</b> (dd/mm atau dd/mm/yyyy), <b>keterangan</b>, dan <b>nominal</b> dengan penanda <b>CR</b> (masuk) / <b>DB</b> (keluar), atau kolom Debet;Kredit terpisah. Baris yang sudah pernah diimpor otomatis dilewati.</div></div>' +
      '<div class="row mb-2"><label class="small">Tahun mutasi:</label><input class="inp" id="imY" type="number" style="max-width:120px" value="' + S.st.now.slice(0, 4) + '"><button class="btn soft sm" id="imFile"><i class="bi bi-upload"></i> Pilih berkas CSV/TXT</button></div>' +
      '<textarea class="ta" id="imTxt" style="min-height:240px;font-family:monospace;font-size:12.5px" placeholder="01/10 TRSF E-BANKING CR 0110/FTSCY/WS95031 IPL J10-38 OKT AGUS SISWANTO 215.000,00 CR\n05/10 BIAYA ADM 14.000,00 DB"></textarea>',
    foot: '<button class="btn ghost" data-close>Batal</button><button class="btn primary" id="imOk"><i class="bi bi-lightning-charge"></i> Impor &amp; Cocokkan</button>'
  });
  $('#imFile', m.el).onclick = () => {
    const inp = $('#hiddenFile'); inp.value = ''; inp.accept = '.csv,.txt,text/csv,text/plain';
    inp.onchange = () => { const f = inp.files[0]; if (!f) return; const r = new FileReader(); r.onload = () => { $('#imTxt', m.el).value = r.result; }; r.readAsText(f); };
    inp.click();
  };
  $('#imOk', m.el).onclick = async e => {
    const t = $('#imTxt', m.el).value.trim(); if (!t) return toast('Tempel data mutasi terlebih dahulu', 'warn');
    await busy(e.currentTarget, async () => { const r = await callMsg('mutasi.impor', { teks: t, tahun: $('#imY', m.el).value }); m.close(); toast(r.message, 'ok'); refreshBg(); });
  };
}
async function cocokkanOtomatis(btn) { await busy(btn, async () => { const r = await callMsg('mutasi.cocokkan', {}); toast(r.message, 'ok'); refreshBg(); }); }
function tindakMutasi(id) {
  const mt = (S.st.mutasi || []).find(x => x.id === id); if (!mt) return;
  const cr = mt.jenis === 'CR';
  const guess = (mt.keterangan.toUpperCase().match(/J\s?(\d{2})\s?[-\/. ]?\s?(?:NO\.?\s?)?(\d{1,2})/) || []);
  const guessKode = guess[1] ? 'J' + guess[1] + '-' + pad(+guess[2]) : '';
  const m = modal({
    title: 'Tindak Lanjut Mutasi', sub: tgl(mt.tanggal) + ' · ' + (cr ? 'CR ' : 'DB ') + rp(mt.nominal), icon: 'bi-arrow-left-right',
    body: '<div class="card flat mb-3" style="background:var(--card-3)"><div class="small">' + esc(mt.keterangan) + '</div></div>' +
      (cr ? '<div class="field mb-3"><label>Tautkan ke Kavling Warga</label>' + selectKavHtml('tmKav', S.kavIdx[guessKode] ? guessKode : '', '', { placeholder: '— Pilih kavling —', filter: x => ditagih(x) }) + '<span class="help">Nominal dialokasikan otomatis ke tagihan terlama & langsung SAH.</span></div><div class="field mb-3"><label>Nama Pengirim</label><input class="inp" id="tmNama" value="' + esc(mt.keterangan.split(' ').slice(-3).join(' ')) + '"></div>' : '') +
      '<div class="field"><label>Atau catat sebagai</label><select class="sel" id="tmJenis">' + (cr ? '<option value="BAYAR">Pembayaran IPL kavling (di atas)</option>' + Object.keys(SUMBER).filter(k => k !== 'SUBSIDI_JAYALAND').map(k => '<option value="MASUK:' + k + '">Pemasukan: ' + SUMBER[k] + '</option>').join('') : Object.keys(KAT_KELUAR).map(k => '<option value="KELUAR:' + k + '">Pengeluaran: ' + KAT_KELUAR[k][0] + '</option>').join('')) + '<option value="ABAIKAN">Abaikan (bukan transaksi paguyuban)</option></select></div>',
    foot: '<button class="btn ghost" data-close>Batal</button><button class="btn primary" id="tmOk">Simpan</button>'
  });
  $('#tmOk', m.el).onclick = async e => {
    const j = $('#tmJenis', m.el).value; let aksi = j.split(':')[0], d = {};
    if (aksi === 'BAYAR') { d.kode = $('#tmKav', m.el).value; d.nama = $('#tmNama', m.el).value; if (!d.kode) return toast('Pilih kavling', 'warn'); }
    if (aksi === 'MASUK') d.sumber = j.split(':')[1];
    if (aksi === 'KELUAR') d.kategori = j.split(':')[1];
    await busy(e.currentTarget, async () => { const r = await callMsg('mutasi.tindak', { id: id, aksi: aksi, data: d }); m.close(); toast(r.message, 'ok'); refreshBg(); });
  };
}

// ── Tab: Riwayat pembayaran (semua status) ──
function tabRiwayat() {
  const st = S.st, q = (S.filters.rwQ || '').toLowerCase(), fs = S.filters.rwS || '';
  const rows = (st.bayar || []).filter(b => b.sumber !== 'IMPOR' && (!fs || b.status === fs) && (!q || (b.id + b.kode + b.nama_pembayar + b.no_tt).toLowerCase().includes(q))).sort((a, b) => a.dibuat < b.dibuat ? 1 : -1);
  let h = '<div class="card mb-3 tight"><div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px"><div class="search"><i class="bi bi-search"></i><input class="inp" placeholder="Cari ID, kavling, nama, no. TT…" value="' + esc(S.filters.rwQ || '') + '" oninput="S.filters.rwQ=this.value;clearTimeout(window._rq);window._rq=setTimeout(tabRiwayat,250)"></div><select class="sel" onchange="S.filters.rwS=this.value;tabRiwayat()"><option value="">Semua status</option>' + ['MENUNGGU', 'SAH', 'DITOLAK', 'BATAL'].map(s => '<option' + (s === fs ? ' selected' : '') + '>' + s + '</option>').join('') + '</select></div></div>';
  h += '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>ID / No. TT</th><th>Tanggal</th><th>Kavling</th><th>Pembayar</th><th>Periode</th><th class="r">Diterima</th><th class="r">Diskon</th><th>Status</th><th></th></tr></thead><tbody>' +
    (rows.length ? rows.slice(0, 400).map(b => '<tr><td class="mono small">' + b.id + (b.no_tt ? '<div class="c-lunas">' + b.no_tt + '</div>' : '') + '</td><td class="small">' + tgl(b.tanggal_bayar) + '</td><td><b>' + b.kode + '</b></td><td class="small">' + esc(b.nama_pembayar) + '<div class="xs muted">' + esc(b.metode) + ' · ' + esc(b.sumber) + '</div></td><td class="small">' + (b.periode_list ? String(b.periode_list).split(',').map(p => p === 'AWAL' ? 'Tgk' : bln(p, true)).join(', ') : 'Bebas') + '</td><td class="r bold">' + rp(b.nominal_transfer) + '</td><td class="r small">' + (num(b.diskon) ? '<span class="c-lunas" title="' + esc(b.alasan_diskon) + '">' + rp(b.diskon) + '</span>' : '-') + '</td><td>' + ({ SAH: '<span class="pill lunas">SAH</span>', MENUNGGU: '<span class="pill tunggu">MENUNGGU</span>', DITOLAK: '<span class="pill berat" title="' + esc(b.alasan_tolak) + '">DITOLAK</span>', BATAL: '<span class="pill belum">BATAL</span>' }[b.status] || b.status) + '</td>' +
      '<td class="r" style="white-space:nowrap">' + (b.bukti_file_id ? '<button class="btn xs ghost" onclick="lihatBerkas(\'' + b.bukti_file_id + '\')" title="Bukti"><i class="bi bi-image"></i></button>' : '') + (b.status === 'SAH' ? '<button class="btn xs ghost" onclick="bukaTandaTerima(\'' + b.id + '\')" title="Tanda terima"><i class="bi bi-file-earmark-pdf"></i></button>' : '') + (isBend() && b.status === 'SAH' ? '<button class="btn xs ghost" onclick="batalBayar(\'' + b.id + '\')" title="Batalkan"><i class="bi bi-x-octagon"></i></button>' : '') + '</td></tr>').join('') : '<tr><td colspan="9">' + emptyBox('bi-inbox', 'Belum ada pembayaran melalui aplikasi') + '</td></tr>') + '</tbody></table></div>';
  $('#valBody').innerHTML = h;
}
async function batalBayar(id) {
  const al = await mintaTeks('Batalkan Pembayaran ' + id, 'Alasan pembatalan', 'Contoh: dana tidak masuk / salah kavling', true);
  if (!al) return;
  try { const r = await callMsg('bayar.batal', { id: id, alasan: al }); toast(r.message, 'ok'); refreshBg(); } catch (e) { fail(e); }
}

async function segarkan(btn) {
  await busy(btn, async () => { const r = await callMsg('data.segarkan', {}); await refresh(); toast(r.message, 'ok'); });
}
// ════════════════════════════════════════════════════════════
// BAGIAN 11: TEMPLATE DOKUMEN (CETAK & PDF)
// Tabel sederhana + CSS dasar agar rapi di browser maupun konversi PDF Apps Script.
// ════════════════════════════════════════════════════════════
const DOC_CSS = '.dc{font-family:Inter,Arial,Helvetica,sans-serif;color:#0f172a;font-size:12px;line-height:1.5}.dc table{border-collapse:collapse;width:100%}.dc .kop td{vertical-align:middle}.dc .logo{width:52px;height:52px;border-radius:12px;background:#14532d;color:#fff;text-align:center;font-weight:800;font-size:20px;line-height:52px}' +
  '.dc .org{font-size:16px;font-weight:800;color:#14532d;letter-spacing:.01em}.dc .org2{font-size:11.5px;color:#334155}.dc .rule{border-top:3px double #14532d;margin:10px 0 16px}.dc h1{font-size:19px;font-weight:800;text-align:center;margin:6px 0 2px;letter-spacing:.01em}.dc .subt{text-align:center;color:#475569;font-size:11.5px;margin-bottom:14px}' +
  '.dc .box{border:1px solid #e2e8f0;border-radius:8px;padding:10px 12px;background:#f8fafc}.dc .lbl{color:#64748b;font-size:11px}.dc .val{font-weight:700}.dc .t{border:1px solid #cbd5e1}.dc .t th{background:#14532d;color:#fff;font-size:10.5px;text-transform:uppercase;letter-spacing:.04em;padding:7px 8px;text-align:left;border:1px solid #14532d}.dc .t td{padding:6px 8px;border:1px solid #e2e8f0;vertical-align:top}.dc .t .r{text-align:right}.dc .t .c{text-align:center}' +
  '.dc .t tr.g td{background:#f0fdf4;color:#14532d;font-weight:700;font-size:11px}.dc .t tr.tot td{background:#14532d;color:#fff;font-weight:800}.dc .t tr.sub td{background:#f1f5f9;font-weight:700}.dc .sec{font-size:13px;font-weight:800;color:#14532d;margin:16px 0 6px}.dc .big{font-size:22px;font-weight:800;color:#14532d}' +
  '.dc .ok{color:#15803d}.dc .bad{color:#dc2626}.dc .warn{color:#a16207}.dc .muted{color:#64748b}.dc .note{background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:10px 12px}.dc .alert{background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:10px 12px}.dc .sign td{text-align:center;vertical-align:top;padding:4px 8px}.dc .sign .sp{height:62px}.dc .sign .nm{font-weight:800;text-decoration:underline}' +
  '.dc .stamp{display:inline-block;border:2px solid #15803d;color:#15803d;border-radius:8px;padding:2px 10px;font-weight:800;font-size:11px;transform:rotate(-6deg)}.dc .void{display:inline-block;border:2px solid #dc2626;color:#dc2626;border-radius:8px;padding:2px 10px;font-weight:800;font-size:14px}.dc .mx{font-weight:800;text-align:center;font-size:11px}.dc .mL{color:#15803d;background:#dcfce7}.dc .mM{color:#a16207;background:#fef9c3}.dc .mT,.dc .mP{color:#b91c1c;background:#fee2e2}.dc .mB{color:#94a3b8}.dc .mX{color:#cbd5e1}.dc .small{font-size:10.5px}';
(function () { const s = document.createElement('style'); s.textContent = DOC_CSS; document.head.appendChild(s); })();

// Dokumen A4 di layar HP: diperkecil utuh agar pas lebar layar (tidak terpotong); cubit untuk memperbesar.
function fitPapers() {
  const narrow = window.innerWidth < 760;
  document.querySelectorAll('.paper-wrap > .paper:not(.land)').forEach(el => {
    if (!narrow) { el.style.zoom = ''; el.style.width = ''; el.style.maxWidth = ''; return; }
    const W = 794, wrap = el.parentElement, cs = getComputedStyle(wrap);
    const avail = wrap.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    el.style.width = W + 'px'; el.style.maxWidth = 'none';
    el.style.zoom = Math.min(1, avail / W).toFixed(4);
  });
}
(function () {
  let t = 0; const run = () => { if (t) return; t = requestAnimationFrame(() => { t = 0; fitPapers(); }); };
  new MutationObserver(run).observe(document.body, { childList: true, subtree: true });
  window.addEventListener('resize', run);
})();
function kop(rightHtml) {
  const c = S.st.cfg;
  return '<table class="kop"><tr><td style="width:62px"><div class="logo">VE</div></td><td><div class="org">' + esc((c.nama_paguyuban || 'Paguyuban Warga Vancouver Extension').toUpperCase()) + '</div><div class="org2">' + esc(c.subjudul || '') + '</div><div class="org2">Sekretariat: ' + esc(c.alamat_sekretariat || '-') + (c.hotline ? ' • Hotline ' + esc(c.hotline) : '') + ' • Rekening ' + esc(c.rekening_bank + ' ' + c.rekening_no) + ' a.n. ' + esc(c.rekening_an) + '</div></td>' +
    (rightHtml ? '<td style="width:210px;text-align:right">' + rightHtml + '</td>' : '') + '</tr></table><div class="rule"></div>';
}
function ttdBlok(list, tempat) {
  const c = S.st.cfg;
  return '<div style="text-align:right;margin-top:18px">' + esc(tempat || c.kota_ttd || '') + ', ' + tgl(S.st.now) + '</div><table class="sign" style="margin-top:6px"><tr>' + list.map(x => '<td><div class="small muted">' + x[0] + '</div><div style="font-weight:700">' + x[1] + '</div><div class="sp">' + (x[3] || '') + '</div><div class="nm">' + esc(x[2] || '(.........................)') + '</div></td>').join('') + '</tr></table>';
}
function ttdStandar() {
  const c = S.st.cfg;
  return ttdBlok([['Dibuat oleh,', 'Bendahara', c.ttd_bendahara_nama], ['Diperiksa oleh,', 'Sekretaris', c.ttd_sekretaris_nama], ['Mengetahui &amp; Menyetujui,', esc(c.ttd_ketua_jabatan || 'Ketua Paguyuban'), c.ttd_ketua_nama]]);
}
function wrapDoc(inner, land) {
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><style>@page{size:A4 ' + (land ? 'landscape' : 'portrait') + ';margin:12mm}body{margin:0}' + DOC_CSS + '</style></head><body><div class="dc">' + inner + '</div></body></html>';
}
function cetakDoc(inner, land) {
  $('#printArea').innerHTML = '<style>@page{size:A4 ' + (land ? 'landscape' : 'portrait') + ';margin:12mm}</style><div class="paper dc">' + inner + '</div>';
  setTimeout(() => window.print(), 50);
}
async function pdfDoc(inner, nama, jenis, land, btn) {
  await busy(btn, async () => {
    const d = await call('dok.pdf', { html: wrapDoc(inner, land), nama: nama, jenis: jenis });
    if (!unduhB64(d.b64, d.name, 'application/pdf')) { toast('Unduhan diblokir browser — gunakan tombol Cetak lalu pilih "Simpan sebagai PDF"', 'warn'); return; }
    toast('PDF diunduh' + (d.url ? ' & diarsipkan di Google Drive' : ''), 'ok');
  });
}
function docToolbar(o) {
  return '<div class="card tight mb-3"><div class="row between"><div class="row">' + (o.back ? '<button class="btn ghost sm" onclick="' + o.back + '"><i class="bi bi-arrow-left"></i> Kembali</button>' : '') + '<div><b class="mono">' + (o.title || '') + '</b>' + (o.badge || '') + '<div class="xs muted">' + (o.sub || '') + '</div></div></div>' +
    '<div class="row">' + (o.extra || '') + '<button class="btn soft sm" onclick="' + o.print + '"><i class="bi bi-printer"></i> Cetak A4</button><button class="btn primary sm" onclick="' + o.pdf + '"><i class="bi bi-download"></i> Unduh PDF</button>' + (o.wa ? '<button class="btn teal sm" onclick="' + o.wa + '"><i class="bi bi-whatsapp"></i> WhatsApp</button>' : '') + '</div></div></div>';
}

// ── Tanda terima ──
let TT_CUR = null;
async function bukaTandaTerima(idAtauNo, opt) {
  TT_CUR = { no_tt: idAtauNo };
  if (S.page !== 'dokumen') go('dokumen', opt);
  $('#pg-dokumen').innerHTML = '<div class="sk" style="height:60px;margin-bottom:12px"></div><div class="sk" style="height:640px"></div>';
  try {
    const d = await call('tt.get', { q: idAtauNo });
    TT_CUR = d; TT_A4 = false;
    renderTT();
  } catch (e) { $('#pg-dokumen').innerHTML = '<div class="card">' + emptyBox('bi-receipt', esc(e.message)) + '<div class="center"><button class="btn primary" onclick="go(\'status\')">Ke Cek Status</button></div></div>'; }
}
// QR tanda tangan digital: PNG data-URI (dirender juga oleh konversi PDF Apps Script)
const QR_CACHE = {};
function qrSrc(text) {
  if (QR_CACHE[text]) return QR_CACHE[text];
  try {
    const q = qrcode(0, 'M'); q.addData(text); q.make();
    const n = q.getModuleCount(), m = 2, sc = 6, sz = (n + m * 2) * sc;
    const cv = document.createElement('canvas'); cv.width = cv.height = sz;
    const g = cv.getContext('2d'); g.fillStyle = '#ffffff'; g.fillRect(0, 0, sz, sz); g.fillStyle = '#0f172a';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) g.fillRect((c + m) * sc, (r + m) * sc, sc, sc);
    return (QR_CACHE[text] = cv.toDataURL('image/png'));
  } catch (e) { return ''; }
}
function qrTtd(text, px) {
  const s = qrSrc(text);
  return s ? '<img src="' + s + '" alt="QR tanda tangan digital" width="' + px + '" height="' + px + '" style="width:' + px + 'px;height:' + px + 'px;display:block;margin:4px auto">' : '<span class="stamp">✓ TERTANDATANGANI DIGITAL</span>';
}
function docTT(d) {
  const c = S.st.cfg, k = d.kavling;
  const items = String(d.periode_list || '').split(',').filter(Boolean);
  const kv = KV(d.kode);
  const tarifOf = p => kv && kv.t.st[p] ? kv.t.st[p][1] : 0;
  const batal = d.status === 'BATAL', sah = d.status === 'SAH';
  const verif = urlPublik() + '/?tt=' + encodeURIComponent(d.no_tt || d.id);
  const rows = items.length ? items.map((p, i) => '<tr><td class="c">' + (i + 1) + '</td><td><b>' + (p === 'AWAL' ? 'Tunggakan s.d. ' + bln(addM(c.periode_mulai_tagihan, -1)) : 'IPL Bulan ' + bln(p)) + '</b><div class="small muted">Kavling ' + d.kode + '</div></td><td class="r">' + rp(tarifOf(p)) + '</td><td class="small">' + esc(c.fasilitas_ipl || '') + '</td><td class="r">' + rp(tarifOf(p)) + '</td></tr>').join('')
    : '<tr><td class="c">1</td><td><b>Pembayaran IPL / cicilan tunggakan</b><div class="small muted">Dialokasikan ke tagihan terlama</div></td><td class="r">-</td><td class="small">' + esc(c.fasilitas_ipl || '') + '</td><td class="r">' + rp(num(d.nominal_transfer) + num(d.diskon)) + '</td></tr>';
  return kop('<div class="box" style="text-align:left"><div class="small" style="color:#15803d;font-weight:700">DOKUMEN RESMI PEMBAYARAN KAS</div><div style="font-weight:800">REF: ' + esc(d.no_tt || d.id) + '</div></div>') +
    '<h1>BUKTI TANDA TERIMA PEMBAYARAN IPL</h1><div class="subt">Iuran Pengelolaan Lingkungan — ' + esc(c.fasilitas_ipl || '') + '</div>' +
    (batal ? '<div style="text-align:center;margin-bottom:10px"><span class="void">DIBATALKAN</span> <span class="small bad">' + esc(d.alasan_tolak) + '</span></div>' : '') +
    '<table><tr><td style="width:50%;padding-right:6px"><div class="box"><table><tr><td class="lbl">Nomor Kuitansi</td><td class="val" style="text-align:right">' + esc(d.no_tt || '(menunggu validasi)') + '</td></tr><tr><td class="lbl">ID Transaksi</td><td class="val ok" style="text-align:right">' + esc(d.id) + '</td></tr><tr><td class="lbl">Metode</td><td class="val" style="text-align:right">' + esc(d.metode === 'TRANSFER' ? 'Transfer Bank (' + (d.bank_pengirim || '-') + ')' : d.metode) + '</td></tr></table></div></td>' +
    '<td style="width:50%;padding-left:6px"><div class="box"><table><tr><td class="lbl">Tanggal Pembayaran</td><td class="val" style="text-align:right">' + tgl(d.tanggal_bayar) + '</td></tr><tr><td class="lbl">Waktu Validasi</td><td class="val" style="text-align:right">' + (d.waktu_validasi ? tgl(d.waktu_validasi, true) : '-') + '</td></tr><tr><td class="lbl">Status</td><td class="val ' + (sah ? 'ok' : batal ? 'bad' : 'warn') + '" style="text-align:right">' + (sah ? '✓ TERVERIFIKASI &amp; SAH' : d.status) + '</td></tr></table></div></td></tr></table>' +
    '<div class="sec">IDENTITAS WARGA &amp; OBJEK IURAN</div><div class="box"><table><tr><td style="width:33%"><div class="lbl">Unit / No. Kavling</div><div style="font-size:16px;font-weight:800">Blok ' + esc(k.kelompok_blok) + ' No. ' + esc(k.nomor) + '</div><div class="ok" style="font-weight:700">Kode: ' + esc(k.kode) + '</div></td><td style="width:33%"><div class="lbl">Nama Pemilik Terdaftar</div><div class="val">' + esc(k.nama) + '</div><div class="small muted">' + (KONDISI[k.kondisi] || '') + ' (Tipe ' + (k.tipe === 'POJOK' ? 'Pojok' : 'Standar') + ')</div></td><td><div class="lbl">Rekening Penyetor &amp; Tujuan</div><div class="small"><b>Pengirim:</b> ' + esc(d.nama_pembayar) + ' (' + esc(d.bank_pengirim || '-') + ')</div><div class="small"><b>Tujuan:</b> ' + esc(c.rekening_bank + ' ' + c.rekening_no) + ' a.n. ' + esc(c.rekening_an) + '</div></td></tr></table></div>' +
    '<div class="sec">RINCIAN TAGIHAN &amp; ALOKASI PERIODE</div><table class="t"><tr><th style="width:30px">No</th><th>Uraian Periode Iuran</th><th class="r">Tarif</th><th>Keterangan Layanan</th><th class="r">Jumlah (IDR)</th></tr>' + rows + '</table>' +
    '<table style="margin-top:8px"><tr><td style="width:45%"></td><td><table><tr><td class="muted">Subtotal Iuran (' + (items.length || 1) + ' item)</td><td style="text-align:right">' + rp(d.nominal_tagihan) + '</td></tr>' + (num(d.diskon) ? '<tr><td class="ok">Diskon / Keringanan<div class="small muted">' + esc(d.alasan_diskon) + '</div></td><td class="ok" style="text-align:right">−' + rp(d.diskon) + '</td></tr>' : '') +
    '<tr><td class="muted">Biaya Administrasi Bank</td><td class="ok" style="text-align:right">Rp 0</td></tr><tr><td style="font-weight:800;padding-top:8px;border-top:1px solid #cbd5e1">TOTAL PEMBAYARAN DITERIMA</td><td class="big" style="text-align:right;border-top:1px solid #cbd5e1">' + rp(d.nominal_transfer) + '</td></tr></table></td></tr></table>' +
    '<div class="box" style="margin-top:6px"><span class="small ok" style="font-weight:700">TERBILANG:</span> <i>“' + terbilang(d.nominal_transfer) + '”</i></div>' +
    (sah ? '<div class="note" style="margin-top:12px"><b class="ok">Pernyataan Status Iuran:</b> ' + (d.lunasSampai ? 'kewajiban iuran kavling <b>' + esc(d.kode) + '</b> tercatat <b>LUNAS sampai dengan ' + bln(d.lunasSampai).toUpperCase() + '</b>.' : 'pembayaran telah dicatat pada buku kas paguyuban.') + ' Sisa tunggakan berjalan: <b>' + (d.tunggakan ? rp(d.tunggakan) : 'Rp 0 (Nihil)') + '</b>.</div>' : '') +
    '<table style="margin-top:14px"><tr><td style="width:40%;vertical-align:top"><div class="box"><b>Verifikasi Keaslian</b><div class="small muted">' + (sah ? 'Pindai QR pada tanda tangan bendahara, atau buka' : 'Buka') + ' tautan berikut untuk mencocokkan dokumen dengan buku kas digital paguyuban:</div><div class="small" style="word-break:break-all;color:#0f766e">' + esc(verif) + '</div></div></td><td>' +
    '<table class="sign"><tr><td><div class="small muted">Mengetahui,</div><div style="font-weight:700">' + esc(c.ttd_ketua_jabatan || 'Ketua Paguyuban') + '</div><div class="sp"></div><div class="nm">' + esc(c.ttd_ketua_nama || '(.........................)') + '</div></td><td><div class="small muted">Diterima &amp; Disahkan oleh,</div><div style="font-weight:700">Bendahara</div>' + (sah ? qrTtd(verif, 92) + '<div class="small ok" style="font-weight:700">TTD DIGITAL · PINDAI UNTUK VERIFIKASI</div>' : '<div class="sp small muted"><br>(QR terbit setelah disahkan)</div>') + '<div class="nm">' + esc(c.ttd_bendahara_nama || '') + '</div></td></tr></table></td></tr></table>' +
    '<div class="small muted" style="margin-top:14px;border-top:1px solid #e2e8f0;padding-top:8px">Dokumen ini diterbitkan &amp; disahkan secara digital melalui Sistem Aplikasi IPL Vancouver Extension. Dicetak: ' + tgl(S.st.now) + '.</div>';
}
// ── Tanda terima versi HP (struk ringkas) — tampilan layar saja; Cetak/PDF tetap A4 ──
const MTT_CSS = '.mtt{max-width:440px;margin:0 auto;background:#fff;color:#0f172a;border-radius:18px;overflow:hidden;box-shadow:0 10px 30px rgba(15,23,42,.14);font-family:Inter,Arial,sans-serif;font-size:14px;line-height:1.45}' +
  '.mtt .hd{background:linear-gradient(150deg,#14532d,#0f766e);color:#fff;padding:18px 18px 22px;text-align:center}.mtt .hd .lg{width:42px;height:42px;border-radius:12px;background:#fff;color:#14532d;font-weight:800;line-height:42px;margin:0 auto 8px}' +
  '.mtt .hd .o{font-size:12px;opacity:.85;letter-spacing:.02em}.mtt .hd .t{font-size:16px;font-weight:800;margin-top:2px;color:#fff}.mtt .st{display:inline-block;margin-top:10px;padding:5px 12px;border-radius:999px;font-weight:800;font-size:12px;background:#dcfce7;color:#15803d}.mtt .st.w{background:#fef9c3;color:#a16207}.mtt .st.b{background:#fee2e2;color:#b91c1c}' +
  '.mtt .amt{text-align:center;padding:18px 16px 14px;border-bottom:1px dashed #cbd5e1}.mtt .amt .l{font-size:12px;color:#64748b}.mtt .amt .v{font-size:30px;font-weight:800;color:#14532d;letter-spacing:-.01em}.mtt .amt .tb{font-size:12px;color:#475569;font-style:italic}' +
  '.mtt .sc{padding:12px 16px;border-bottom:1px dashed #cbd5e1}.mtt .sc:last-child{border-bottom:0}.mtt .h{font-size:11px;font-weight:800;color:#14532d;letter-spacing:.06em;margin-bottom:6px}' +
  '.mtt .r{display:flex;justify-content:space-between;gap:12px;padding:4px 0}.mtt .r .k{color:#64748b;flex:0 0 auto}.mtt .r .x{font-weight:700;text-align:right;word-break:break-word;min-width:0}.mtt .r.tot{border-top:1px solid #e2e8f0;margin-top:4px;padding-top:8px}.mtt .r.tot .x{color:#14532d;font-size:16px}' +
  '.mtt .ok{color:#15803d}.mtt .bad{color:#dc2626}.mtt .note{background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:10px 12px;font-size:13px}.mtt .sm{font-size:12px;color:#64748b}.mtt .lnk{font-size:12px;color:#0f766e;word-break:break-all}' +
  '.mtt .stamp{display:inline-block;border:2px solid #15803d;color:#15803d;border-radius:8px;padding:2px 10px;font-weight:800;font-size:11px;transform:rotate(-4deg);margin:6px 0}.mtt .nm{font-weight:800}';
(function () { const s = document.createElement('style'); s.textContent = MTT_CSS; document.head.appendChild(s); })();
function docTTMobile(d) {
  const c = S.st.cfg, k = d.kavling;
  const items = String(d.periode_list || '').split(',').filter(Boolean);
  const kv = KV(d.kode);
  const tarifOf = p => kv && kv.t.st[p] ? kv.t.st[p][1] : 0;
  const batal = d.status === 'BATAL', sah = d.status === 'SAH';
  const verif = urlPublik() + '/?tt=' + encodeURIComponent(d.no_tt || d.id);
  const R = (a, b, cls) => '<div class="r' + (cls ? ' ' + cls : '') + '"><span class="k">' + a + '</span><span class="x">' + b + '</span></div>';
  const per = items.length ? items.map(p => R(p === 'AWAL' ? 'Tunggakan s.d. ' + bln(addM(c.periode_mulai_tagihan, -1)) : 'IPL ' + bln(p), rp(tarifOf(p)))).join('')
    : R('Cicilan / tunggakan', rp(num(d.nominal_transfer) + num(d.diskon)));
  return '<div class="mtt">' +
    '<div class="hd"><div class="lg">VE</div><div class="o">' + esc((c.nama_paguyuban || 'Paguyuban Warga Vancouver Extension').toUpperCase()) + '</div><div class="t">Bukti Tanda Terima IPL</div>' +
    '<span class="st ' + (sah ? '' : batal ? 'b' : 'w') + '">' + (sah ? '✓ LUNAS &amp; SAH' : batal ? 'DIBATALKAN' : 'MENUNGGU VALIDASI') + '</span></div>' +
    '<div class="amt"><div class="l">Total pembayaran diterima</div><div class="v">' + rp(d.nominal_transfer) + '</div><div class="tb">“' + terbilang(d.nominal_transfer) + '”</div>' +
    (batal && d.alasan_tolak ? '<div class="sm bad" style="margin-top:6px">' + esc(d.alasan_tolak) + '</div>' : '') + '</div>' +
    '<div class="sc"><div class="h">DETAIL TRANSAKSI</div>' +
    R('No. Kuitansi', esc(d.no_tt || '(menunggu)')) + R('ID Transaksi', esc(d.id)) +
    R('Tgl. Bayar', tgl(d.tanggal_bayar)) + (d.waktu_validasi ? R('Disahkan', tgl(d.waktu_validasi, true)) : '') +
    R('Metode', esc(d.metode === 'TRANSFER' ? 'Transfer ' + (d.bank_pengirim || '') : d.metode)) + R('Pengirim', esc(d.nama_pembayar || '-')) + '</div>' +
    '<div class="sc"><div class="h">KAVLING</div>' +
    R('Kode', '<span class="ok">' + esc(k.kode) + '</span>') + R('Unit', 'Blok ' + esc(k.kelompok_blok) + ' No. ' + esc(k.nomor)) + R('Pemilik', esc(k.nama)) +
    R('Tipe', (KONDISI[k.kondisi] || '') + ' · ' + (k.tipe === 'POJOK' ? 'Pojok' : 'Standar')) + '</div>' +
    '<div class="sc"><div class="h">RINCIAN PERIODE</div>' + per +
    (num(d.diskon) ? R('Diskon' + (d.alasan_diskon ? ' <span class="sm">(' + esc(d.alasan_diskon) + ')</span>' : ''), '<span class="ok">−' + rp(d.diskon) + '</span>') : '') +
    R('Total', rp(d.nominal_transfer), 'tot') + '</div>' +
    (sah ? '<div class="sc"><div class="note">' + (d.lunasSampai ? 'Kavling <b>' + esc(d.kode) + '</b> <b class="ok">LUNAS s.d. ' + bln(d.lunasSampai) + '</b>.' : 'Pembayaran telah dicatat di buku kas.') + '<br>Sisa tunggakan: <b>' + (d.tunggakan ? rp(d.tunggakan) : 'Rp 0 (Nihil)') + '</b></div></div>' : '') +
    '<div class="sc" style="text-align:center"><div class="sm">Diterima &amp; disahkan oleh Bendahara</div>' + (sah ? qrTtd(verif, 132) + '<div class="sm ok" style="font-weight:700">TTD digital · pindai untuk cek keaslian</div>' : '<div class="sm">(QR terbit setelah disahkan)</div>') + '<div class="nm">' + esc(c.ttd_bendahara_nama || '') + '</div>' +
    '<div class="sm" style="margin-top:10px">Rekening resmi: ' + esc(c.rekening_bank + ' ' + c.rekening_no) + ' a.n. ' + esc(c.rekening_an) + '</div>' +
    '<div class="sm" style="margin-top:8px">Cek keaslian:</div><div class="lnk">' + esc(verif) + '</div></div>' +
    '</div>';
}
let TT_A4 = false;
function renderTT() {
  const d = TT_CUR;
  const sah = d.status === 'SAH';
  const hp = window.innerWidth < 760 && !TT_A4;
  $('#pg-dokumen').innerHTML = docToolbar({ back: "go('status')", title: esc(d.no_tt || d.id), badge: ' <span class="pill ' + (sah ? 'lunas' : d.status === 'BATAL' ? 'berat' : 'tunggu') + '">' + (sah ? 'LUNAS &amp; SAH' : d.status) + '</span>', sub: sah ? 'Disahkan ' + tgl(d.waktu_validasi, true) + ' • Bendahara (' + esc(S.st.cfg.ttd_bendahara_nama) + ')' : 'Belum disahkan bendahara', print: 'cetakDoc(docTT(TT_CUR))', pdf: "pdfDoc(docTT(TT_CUR),'TT_'+(TT_CUR.no_tt||TT_CUR.id).replace(/\\//g,'-')+'_'+TT_CUR.kode,'TT',false,this)", wa: 'bagikanTT(TT_CUR.id,true)' }) +
    (sah ? '<div class="notice ok mb-3 small" style="padding:10px 14px"><i class="bi bi-shield-check c-lunas"></i> Sertifikat Tanda Terima Sah: salinan digital resmi tersinkronisasi dengan Buku Kas Umum Paguyuban.</div>' : '') +
    (hp ? docTTMobile(d) + '<div class="center mt-3"><button class="btn ghost sm" onclick="TT_A4=true;renderTT()"><i class="bi bi-file-earmark-text"></i> Lihat versi A4 lengkap</button></div>'
        : '<div class="paper-wrap"><div class="paper dc">' + docTT(d) + '</div></div>' + (window.innerWidth < 760 ? '<div class="center mt-3"><button class="btn ghost sm" onclick="TT_A4=false;renderTT()"><i class="bi bi-phone"></i> Kembali ke versi ringkas</button></div>' : ''));
}
async function bagikanTT(id, langsung) {
  let d = TT_CUR && TT_CUR.id === id ? TT_CUR : null;
  try { if (!d) d = await call('tt.get', { q: id }); } catch (e) { return fail(e); }
  const link = urlPublik() + '/?tt=' + encodeURIComponent(d.no_tt || d.id);
  const msg = '✅ *Tanda Terima IPL ' + (S.st.cfg.nama_aplikasi || '') + '*\nNo: ' + (d.no_tt || d.id) + '\nKavling: ' + d.kode + '\nPeriode: ' + (d.periode_list ? String(d.periode_list).split(',').map(p => p === 'AWAL' ? 'Tunggakan' : bln(p, true)).join(', ') : 'Cicilan') + '\nNominal: ' + rp(d.nominal_transfer) + '\nStatus: ' + d.status + (d.lunasSampai ? ' (lunas s/d ' + bln(d.lunasSampai) + ')' : '') + '\n\nCek keaslian: ' + link;
  bukaWA(isPeng() && KV(d.kode) ? KV(d.kode).wa : '', msg);
}

// ════════════════════════════════════════════════════════════
// BAGIAN 12: REKAP & LAPORAN
// ════════════════════════════════════════════════════════════
RENDER.laporan = function () {
  const tab = S.tab.laporan;
  const tabs = [['tahunan', 'bi-grid-3x3', 'A. Rekap IPL Tahunan'], ['kas', 'bi-journal-text', 'B. Laporan Kas Bulanan'], ['penunggak', 'bi-person-exclamation', 'C. Daftar Penunggak'], ['pembayaran', 'bi-list-check', 'D. Daftar Pembayaran'], ['sp', 'bi-envelope-paper', 'E. Arsip Surat Peringatan']];
  const nPen = semuaKav().filter(k => k.t.tb > 0).length;
  let h = '<div class="hero mb-4"><div class="row between" style="align-items:flex-start;gap:16px"><div><span class="pill">Laporan Keuangan · Transparansi Warga</span><h2 class="mt-2">Konsolidasi Kas Lingkungan &amp; Matriks IPL</h2><p>Dokumen transparansi fiskal ' + S.st.kav.length + ' kavling Paguyuban Vancouver Extension — pengganti lembar kerja rekap Excel bulanan.</p></div></div></div>';
  h += '<div class="tabs mb-4">' + tabs.map(t => '<button class="' + (tab === t[0] ? 'active' : '') + '" onclick="S.tab.laporan=\'' + t[0] + '\';RENDER.laporan()"><i class="bi ' + t[1] + '"></i>' + t[2] + (t[0] === 'penunggak' && nPen ? '<span class="cnt">' + nPen + '</span>' : '') + '</button>').join('') + '</div><div id="lapBody"></div>';
  $('#pg-laporan').innerHTML = h;
  ({ tahunan: lapTahunan, kas: lapKas, penunggak: lapPenunggak, pembayaran: lapPembayaran, sp: lapSP })[tab]();
};

// ── A. Matriks tahunan ──
function dataMatriks(year, kel) {
  const months = Array.from({ length: 12 }, (_, i) => year + '-' + pad(i + 1));
  const groups = [];
  kelompokList().forEach(g => {
    if (kel && g !== kel) return;
    const list = semuaKav().filter(k => k.kel === g);
    groups.push({ g: g, list: list });
  });
  return { months, groups };
}
function statsKav(k, months) {
  let tagih = 0, bayar = 0;
  months.forEach(p => { const v = stBulan(k, p); if (v[0] !== 'X' && p <= S.st.periodeNow) { tagih += v[1]; bayar += v[1] - v[2]; } });
  return { tagih, bayar };
}
function docMatriks(year, kel) {
  const { months, groups } = dataMatriks(year, kel);
  const showName = isPeng();
  let totT = 0, totB = 0, totN = 0;
  const perMonth = months.map(() => 0);
  let body = '';
  let no = 0;
  groups.forEach(gr => {
    let gT = 0, gB = 0, gL = 0, gTg = 0;
    let rows = '';
    gr.list.forEach(k => {
      no++;
      const s = statsKav(k, months);
      gT += s.tagih; gB += s.bayar;
      rows += '<tr><td class="c">' + no + '</td><td><b>' + k.kode + '</b></td><td>' + esc(showName ? k.nama : k.nama) + '</td><td class="small">' + (k.tipe === 'POJOK' ? 'Pojok' : 'Std') + ' / ' + (KONDISI[k.kond] || '').replace('Belum Ditempati', 'Blm Huni') + '</td><td class="r">' + (k.t.tarif ? rp(k.t.tarif, true) : '-') + '</td>' +
        months.map((p, i) => { const v = stBulan(k, p); const sym = { L: '✓', M: '⏳', T: '!', P: '½', B: '—', X: '' }[v[0]]; if (v[0] === 'L' || v[0] === 'P') perMonth[i] += v[1] - v[2]; if (v[0] === 'L') gL++; if (v[0] === 'T' || v[0] === 'P') gTg++; return '<td class="mx m' + v[0] + '">' + sym + '</td>'; }).join('') +
        '<td class="r">' + rp(s.bayar, true) + '</td><td class="r ' + (k.t.tn ? 'bad' : '') + '">' + (k.t.tn ? rp(k.t.tn, true) : '0') + '</td></tr>';
      totN += k.t.tn;
    });
    totT += gT; totB += gB;
    const gTn = gr.list.reduce((a, k) => a + k.t.tn, 0);
    body += '<tr class="g"><td colspan="' + (7 + months.length) + '">BLOK ' + gr.g + ' (' + gr.list.length + ' KAVLING) · Kepatuhan ' + (gT ? Math.round(gB / gT * 1000) / 10 : 0) + '%</td></tr>' + rows +
      '<tr class="sub"><td colspan="5">Subtotal Blok ' + gr.g + '</td><td colspan="' + months.length + '" class="c small">' + gL + ' bln terbayar / ' + gTg + ' bln menunggak</td><td class="r">' + rp(gB, true) + '</td><td class="r bad">' + rp(gTn, true) + '</td></tr>';
  });
  const c = S.st.cfg;
  const jl = (S.st.masuk || []).filter(r => r.sumber === 'SUBSIDI_JAYALAND' && r.periode.slice(0, 4) === year);
  return kop('<div class="box" style="text-align:left"><div style="font-weight:800;color:#14532d">REKAP FISKAL TAHUNAN</div><div class="small muted">Tahun buku berakhir 31 Des ' + year + '</div></div>') +
    '<h1>REKAPITULASI MATRIKS PEMBAYARAN IPL — TAHUN ' + year + '</h1><div class="subt">Periode 1 Januari – 31 Desember ' + year + ' · ' + S.st.kav.length + ' kavling' + (kel ? ' · Blok ' + kel : '') + ' · posisi ' + tgl(S.st.now) + '</div>' +
    '<table style="margin-bottom:10px"><tr>' + [['Target Kumulatif s.d. ' + bln(S.st.periodeNow, true), rp(totT), ''], ['Realisasi Penerimaan', rp(totB), 'ok'], ['Tunggakan Berjalan (semua periode)', rp(totN), 'bad'], ['Tingkat Kepatuhan', (totT ? Math.round(totB / totT * 1000) / 10 : 0) + '%', 'ok']].map(x => '<td style="padding:3px"><div class="box"><div class="lbl">' + x[0] + '</div><div class="val ' + x[2] + '" style="font-size:15px">' + x[1] + '</div></div></td>').join('') + '</tr></table>' +
    '<table class="t" style="font-size:10.5px"><tr><th>No</th><th>Kavling</th><th>Nama Warga</th><th>Tipe/Hunian</th><th class="r">Tarif/Bln</th>' + months.map(p => '<th class="c" style="padding:6px 3px">' + BLS[+p.slice(5) - 1] + '</th>').join('') + '<th class="r">Total Bayar</th><th class="r">Tunggakan</th></tr>' + body +
    (jl.length ? '<tr class="g"><td colspan="' + (7 + months.length) + '">SUBSIDI PENGEMBANG ' + esc((c.nama_pengembang || '').toUpperCase()) + ' (KAVLING TANAH KOSONG)</td></tr><tr><td></td><td><b>JL</b></td><td>' + esc(c.nama_pengembang) + '</td><td class="small">Tanah kosong</td><td class="r">' + rp(c.subsidi_jayaland_bulanan, true) + '</td>' + months.map(p => { const r = jl.find(x => x.periode === p); return '<td class="mx ' + (r ? (r.status === 'DITERIMA' ? 'mL' : 'mT') : 'mX') + '">' + (r ? (r.status === 'DITERIMA' ? '✓' : '!') : '') + '</td>'; }).join('') + '<td class="r">' + rp(jl.filter(r => r.status === 'DITERIMA').reduce((a, r) => a + num(r.nominal), 0), true) + '</td><td class="r bad">' + rp(jl.filter(r => r.status === 'PIUTANG').reduce((a, r) => a + num(r.nominal), 0), true) + '</td></tr>' : '') +
    '<tr class="tot"><td colspan="5">GRAND TOTAL TAHUN ' + year + '</td>' + months.map(v => '<td class="c" style="font-size:9px;padding:6px 2px">' + (perMonth.shift() / 1e6).toFixed(1) + 'Jt</td>').join('') + '<td class="r">' + rp(totB, true) + '</td><td class="r">' + rp(totN, true) + '</td></tr></table>' +
    '<table style="margin-top:10px"><tr><td style="width:50%;vertical-align:top;padding-right:6px"><div class="box small"><b>Petunjuk Status:</b> <span class="mx mL">✓</span> Lunas · <span class="mx mM">⏳</span> Validasi bendahara · <span class="mx mT">!</span> Menunggak · <span class="mx mP">½</span> Sebagian · — Belum jatuh tempo</div></td><td class="small" style="vertical-align:top;padding-left:6px"><div class="box"><b>Ketentuan:</b> IPL jatuh tempo tanggal ' + esc(c.jatuh_tempo_hari) + ' setiap bulan. Tarif: standar ' + rp(c.tarif_standar) + ', pojok ' + rp(c.tarif_pojok) + ', belum ditempati −' + rp(c.potongan_belum_ditempati) + '. Pembayaran dialokasikan ke tagihan terlama.</div></td></tr></table>' + ttdStandar();
}
function lapTahunan() {
  const y = S.filters.mxY || S.st.periodeNow.slice(0, 4), kel = S.filters.mxK || '';
  const years = []; for (let yy = +(S.st.cfg.periode_mulai_tagihan || '2026').slice(0, 4); yy <= +S.st.periodeNow.slice(0, 4) + 1; yy++) years.push(String(yy));
  const { months } = dataMatriks(y, kel);
  let h = '<div class="card tight mb-3"><div class="row between"><div class="row"><select class="sel" style="width:auto" onchange="S.filters.mxY=this.value;lapTahunan()">' + years.map(yy => '<option' + (yy === y ? ' selected' : '') + '>' + yy + '</option>').join('') + '</select><select class="sel" style="width:auto" onchange="S.filters.mxK=this.value;lapTahunan()"><option value="">Semua Blok (J10–J18)</option>' + kelompokList().map(g => '<option value="' + g + '"' + (g === kel ? ' selected' : '') + '>Blok ' + g + '</option>').join('') + '</select></div>' +
    '<div class="row"><button class="btn soft sm" onclick="eksporMatriks()"><i class="bi bi-file-earmark-spreadsheet"></i> Ekspor Excel (CSV)</button><button class="btn soft sm" onclick="cetakDoc(docMatriks(S.filters.mxY||S.st.periodeNow.slice(0,4),S.filters.mxK||\'\'),true)"><i class="bi bi-printer"></i> Cetak A4 Landscape</button><button class="btn primary sm" onclick="pdfDoc(docMatriks(S.filters.mxY||S.st.periodeNow.slice(0,4),S.filters.mxK||\'\'),\'Rekap_IPL_\'+(S.filters.mxY||S.st.periodeNow.slice(0,4)),\'LAPORAN\',true,this)"><i class="bi bi-download"></i> Unduh PDF</button></div></div><div class="xs muted mt-2"><i class="bi bi-file-earmark"></i> Pratinjau kertas A4 Landscape · klik baris kavling pada tampilan interaktif di bawah untuk membuka status</div></div>';
  // tampilan interaktif (sticky) + pratinjau kertas
  h += '<div class="card mb-4" style="padding:0;overflow:hidden"><div class="tbl-wrap" style="border:0;border-radius:0;max-height:70vh"><table class="tbl"><thead><tr><th class="sticky">Kavling</th><th>Nama</th><th class="r">Tarif</th>' + months.map(p => '<th class="center" style="padding:11px 4px">' + BLS[+p.slice(5) - 1] + '</th>').join('') + '<th class="r">Bayar</th><th class="r">Tunggakan</th></tr></thead><tbody>' +
    kelompokList().filter(g => !kel || g === kel).map(g => '<tr class="grp"><td colspan="' + (5 + months.length) + '">Blok ' + g + '</td></tr>' + semuaKav().filter(k => k.kel === g).map(k => { const s = statsKav(k, months); return '<tr style="cursor:pointer" onclick="S.kavSel=\'' + k.kode + '\';go(\'status\')"><td class="sticky"><b>' + k.kode + '</b></td><td class="small ellipsis" style="max-width:180px">' + esc(k.nama) + '</td><td class="r small">' + (k.t.tarif ? rp(k.t.tarif, true) : '-') + '</td>' + months.map(p => { const v = stBulan(k, p); return '<td class="center" style="padding:6px 2px"><span class="mx ' + v[0] + '">' + ({ L: '✓', M: '⏳', T: '!', P: '½', B: '—', X: '' }[v[0]]) + '</span></td>'; }).join('') + '<td class="r small">' + rp(s.bayar, true) + '</td><td class="r small ' + (k.t.tn ? 'c-berat bold' : '') + '">' + rp(k.t.tn, true) + '</td></tr>'; }).join('')).join('') + '</tbody></table></div></div>';
  h += '<div class="paper-wrap"><div class="paper land dc">' + docMatriks(y, kel) + '</div></div>';
  $('#lapBody').innerHTML = h;
}
function eksporMatriks() {
  const y = S.filters.mxY || S.st.periodeNow.slice(0, 4);
  const { months } = dataMatriks(y, '');
  const rows = [['Kavling', 'Kelompok', 'Nama', 'Tipe', 'Kondisi', 'Tarif'].concat(months.map(p => bln(p, true))).concat(['Total Bayar', 'Tunggakan', 'Bulan Tunggak'])];
  semuaKav().forEach(k => { const s = statsKav(k, months); rows.push([k.kode, k.kel, k.nama, k.tipe, KONDISI[k.kond], k.t.tarif].concat(months.map(p => STLBL[stBulan(k, p)[0]])).concat([s.bayar, k.t.tn, k.t.tb])); });
  unduhCSV(rows, 'Rekap_IPL_' + y);
}

// ── B. Laporan kas bulanan ──
function dataKas(p) {
  const st = S.st, c = st.cfg, b = kasBulan(p);
  const s1 = saldoAkhir(p), s0 = saldoAkhir(addM(p, -1));
  const sebelum = p <= st.kas.acuan;
  const pays = (st.bayar || []).filter(x => x.status === 'SAH' && x.tanggal_bayar.slice(0, 7) === p);
  const masuk = (st.masuk || []).filter(r => r.status === 'DITERIMA' && (r.tgl_diterima || r.tanggal).slice(0, 7) === p);
  const keluar = (st.keluar || []).filter(r => r.tanggal.slice(0, 7) === p).sort((a, x) => a.kategori < x.kategori ? -1 : 1);
  // Rincian per kavling (urut sesuai urutan kavling), periode digabung dari semua pembayaran bulan ini
  const iplKav = {}; pays.forEach(x => { const o = iplKav[x.kode] = iplKav[x.kode] || { n: 0, per: [], tgl: [] }; o.n += num(x.nominal_transfer); const pl = x.periode_list ? String(x.periode_list) : (x.sumber === 'IMPOR' ? x.tanggal_bayar.slice(0, 7) : ''); pl.split(',').filter(Boolean).forEach(q => { if (!o.per.includes(q)) o.per.push(q); }); o.tgl.push(x.tanggal_bayar); if (!pl) o.bebas = true; });
  const urutKav = S.st.kav.map(k => k[0]).filter(c => iplKav[c]);
  const totIpl = pays.reduce((a, x) => a + num(x.nominal_transfer), 0);
  const totLain = masuk.reduce((a, r) => a + num(r.nominal), 0);
  const totOut = keluar.reduce((a, r) => a + num(r.nominal), 0);
  const totDisk = pays.reduce((a, x) => a + num(x.diskon), 0);
  return { st, c, s0, s1, sebelum, pays, masuk, keluar, iplKav, urutKav, totIpl, totLain, totOut, totDisk };
}
function docKas(p) {
  const { st, c, s0, s1, sebelum, masuk, keluar, iplKav, urutKav, totIpl, totLain, totOut, totDisk } = dataKas(p);
  let iRow = 0, oRow = 0;
  return kop('<div class="box" style="text-align:left"><div class="small muted">No. Registri</div><div style="font-weight:800">LAP-KAS/VE/' + p.replace('-', '/') + '</div></div>') +
    '<h1>LAPORAN REKAPITULASI KAS LINGKUNGAN</h1><div class="subt">Periode 1 ' + bln(p) + ' s.d. ' + new Date(+p.slice(0, 4), +p.slice(5, 7), 0).getDate() + ' ' + bln(p) + '</div>' +
    '<table style="margin-bottom:12px"><tr>' + [['Saldo Awal', s0 === null ? '—' : rp(s0), ''], ['Total Penerimaan (+)', rp(totIpl + totLain), 'ok'], ['Total Pengeluaran (−)', rp(totOut), 'bad'], ['Saldo Akhir', s1 === null ? '—' : rp(s1), '']].map(x => '<td style="padding:3px"><div class="box"><div class="lbl">' + x[0] + '</div><div class="val ' + x[2] + '" style="font-size:15px">' + x[1] + '</div></div></td>').join('') + '</tr></table>' +
    (sebelum ? '<div class="alert small" style="margin-bottom:10px">Buku kas aplikasi dimulai setelah ' + bln(st.kas.acuan) + '. Laporan periode ini hanya memuat penerimaan IPL hasil impor rekap Excel.</div>' : '') +
    '<div class="sec">A. PENERIMAAN KAS</div><table class="t"><tr><th style="width:60px">Kode</th><th>Rincian Sumber Penerimaan</th><th class="c">Tanggal</th><th class="r">Jumlah (Rp)</th></tr><tr class="g"><td colspan="4">A.1 Iuran Pemeliharaan Lingkungan (IPL) Warga</td></tr>' +
    urutKav.map(c => { const o = iplKav[c], kv = KV(c) || { nama: '' }; const per = o.per.sort((a, b) => a === 'AWAL' ? -1 : b === 'AWAL' ? 1 : a < b ? -1 : 1).map(q => q === 'AWAL' ? 'Tunggakan' : bln(q, true)); return '<tr><td>A.1.' + pad(++iRow) + '</td><td><b>' + c + '</b> — ' + esc(kv.nama) + '<div class="small muted">IPL ' + (per.length ? per.join(', ') : (o.bebas ? 'cicilan / nominal bebas' : 'impor rekap')) + '</div></td><td class="c small">' + o.tgl.map(t => tgl(t)).filter((v, i, a) => a.indexOf(v) === i).join(', ') + '</td><td class="r">' + rp(o.n, true) + '</td></tr>'; }).join('') +
    (totIpl ? '' : '<tr><td colspan="4" class="muted c">Belum ada penerimaan IPL</td></tr>') + '<tr class="sub"><td colspan="3" style="text-align:right">Subtotal Penerimaan IPL Warga (A.1) · ' + urutKav.length + ' kavling</td><td class="r">' + rp(totIpl, true) + '</td></tr>' +
    '<tr class="g"><td colspan="4">A.2 Penerimaan Non-IPL &amp; Kompensasi Pengembang</td></tr>' + (masuk.length ? masuk.map((r, i) => '<tr><td>A.2.' + pad(i + 1) + '</td><td>' + esc(SUMBER[r.sumber] || r.sumber) + ' — ' + esc(r.uraian) + (r.ref ? '<div class="small muted">Ref: ' + esc(r.ref) + '</div>' : '') + '</td><td class="c small">' + tgl(r.tgl_diterima || r.tanggal) + '</td><td class="r">' + rp(r.nominal, true) + '</td></tr>').join('') : '<tr><td colspan="4" class="muted c">Tidak ada</td></tr>') +
    '<tr class="sub"><td colspan="3" style="text-align:right">Subtotal Penerimaan Non-IPL (A.2)</td><td class="r">' + rp(totLain, true) + '</td></tr><tr class="tot"><td colspan="3">TOTAL SELURUH PENERIMAAN KAS (A.1 + A.2)</td><td class="r">' + rp(totIpl + totLain, true) + '</td></tr></table>' +
    '<div class="sec">B. PENGELUARAN KAS</div><table class="t"><tr><th style="width:60px">Kode</th><th>Uraian Alokasi Belanja</th><th>Ref Voucher</th><th class="r">Jumlah (Rp)</th></tr>' +
    (keluar.length ? keluar.map(r => '<tr><td>B.' + pad(++oRow) + '</td><td><b>' + esc((KAT_KELUAR[r.kategori] || [r.kategori])[0]) + '</b> — ' + esc(r.uraian) + (r.penerima ? '<div class="small muted">Penerima: ' + esc(r.penerima) + '</div>' : '') + '</td><td class="small">' + r.id + '<br>' + tgl(r.tanggal) + '</td><td class="r">' + rp(r.nominal, true) + '</td></tr>').join('') : '<tr><td colspan="4" class="muted c">Tidak ada pengeluaran</td></tr>') +
    '<tr class="tot" style="background:#7f1d1d"><td colspan="3">TOTAL SELURUH PENGELUARAN KAS</td><td class="r">' + rp(totOut, true) + '</td></tr></table>' +
    '<div class="sec">C. CATATAN AUDIT &amp; REKONSILIASI</div><table><tr><td style="width:33%;padding:3px;vertical-align:top"><div class="box small"><b>Rekening Penampung</b><br>' + esc(c.rekening_bank + ' ' + c.rekening_no) + '<br>Saldo buku akhir: <b>' + (s1 === null ? '—' : rp(s1)) + '</b></div></td><td style="width:33%;padding:3px;vertical-align:top"><div class="box small"><b>Status Piutang Pengembang</b><br>Piutang subsidi ' + esc(c.nama_pengembang) + ' tertunda: <b>' + rp(st.kas.piutang) + '</b> (' + st.kas.piutangN + ' bulan) — belum diakui sebagai kas.</div></td><td style="padding:3px;vertical-align:top"><div class="box small"><b>Keringanan / Diskon</b><br>Potongan diberikan bulan ini: <b>' + rp(totDisk) + '</b> (non-kas, tidak mengurangi saldo).</div></td></tr></table>' + ttdStandar();
}
// Laporan kas versi HP (ringkas, satu kolom) — layar saja; Cetak/PDF tetap A4
function docKasMobile(p) {
  const { st, c, s0, s1, sebelum, masuk, keluar, iplKav, urutKav, totIpl, totLain, totOut, totDisk } = dataKas(p);
  const R = (a, b, sub, cls) => '<div class="r' + (cls ? ' ' + cls : '') + '"><span class="k" style="flex:1 1 auto;min-width:0"><span style="color:#0f172a;font-weight:600">' + a + '</span>' + (sub ? '<div class="sm">' + sub + '</div>' : '') + '</span><span class="x" style="flex:none">' + b + '</span></div>';
  const tot = (a, b, col) => '<div class="r tot"><span class="k" style="color:#0f172a;font-weight:700">' + a + '</span><span class="x"' + (col ? ' style="color:' + col + '"' : '') + '>' + b + '</span></div>';
  const box = (l, v, col) => '<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:10px 12px;min-width:0"><div class="sm">' + l + '</div><div style="font-weight:800;font-size:15.5px;color:' + (col || '#0f172a') + ';word-break:break-word">' + v + '</div></div>';
  const last = new Date(+p.slice(0, 4), +p.slice(5, 7), 0).getDate();
  const ipl = urutKav.map(k => { const o = iplKav[k], kv = KV(k) || { nama: '' }; const per = o.per.sort((a, b) => a === 'AWAL' ? -1 : b === 'AWAL' ? 1 : a < b ? -1 : 1).map(q => q === 'AWAL' ? 'Tunggakan' : bln(q, true)); return R('<span class="ok">' + k + '</span> · ' + esc(kv.nama), rp(o.n), 'IPL ' + (per.length ? per.join(', ') : (o.bebas ? 'cicilan' : 'impor rekap')) + ' · ' + o.tgl.map(t => tgl(t)).filter((v, i, a) => a.indexOf(v) === i).join(', ')); }).join('');
  return '<div class="mtt" style="max-width:560px">' +
    '<div class="hd"><div class="lg">VE</div><div class="o">' + esc((c.nama_paguyuban || '').toUpperCase()) + '</div><div class="t">Laporan Kas Lingkungan</div><div class="o" style="margin-top:4px">1–' + last + ' ' + bln(p) + ' · LAP-KAS/VE/' + p.replace('-', '/') + '</div></div>' +
    '<div class="sc" style="display:grid;grid-template-columns:1fr 1fr;gap:8px">' + box('Saldo awal', s0 === null ? '—' : rp(s0)) + box('Saldo akhir', s1 === null ? '—' : rp(s1), '#14532d') + box('Penerimaan (+)', rp(totIpl + totLain), '#15803d') + box('Pengeluaran (−)', rp(totOut), '#dc2626') + '</div>' +
    (sebelum ? '<div class="sc"><div class="note" style="background:#fef2f2;border-color:#fecaca">Buku kas aplikasi dimulai setelah ' + bln(st.kas.acuan) + '. Periode ini hanya memuat IPL hasil impor rekap Excel.</div></div>' : '') +
    '<div class="sc"><div class="h">A.1 IURAN IPL WARGA · ' + urutKav.length + ' KAVLING</div>' + (ipl || '<div class="sm">Belum ada penerimaan IPL</div>') + tot('Subtotal IPL', rp(totIpl)) + '</div>' +
    '<div class="sc"><div class="h">A.2 PENERIMAAN LAIN</div>' + (masuk.length ? masuk.map(r => R(esc(SUMBER[r.sumber] || r.sumber), rp(r.nominal), esc(r.uraian) + ' · ' + tgl(r.tgl_diterima || r.tanggal))).join('') : '<div class="sm">Tidak ada</div>') + tot('Subtotal lain', rp(totLain)) + tot('TOTAL PENERIMAAN', rp(totIpl + totLain), '#15803d') + '</div>' +
    '<div class="sc"><div class="h">B. PENGELUARAN</div>' + (keluar.length ? keluar.map(r => R(esc((KAT_KELUAR[r.kategori] || [r.kategori])[0]), rp(r.nominal), esc(r.uraian) + (r.penerima ? ' · ' + esc(r.penerima) : '') + ' · ' + tgl(r.tanggal))).join('') : '<div class="sm">Tidak ada pengeluaran</div>') + tot('TOTAL PENGELUARAN', rp(totOut), '#dc2626') + '</div>' +
    '<div class="sc"><div class="h">C. CATATAN</div>' + R('Rekening ' + esc(c.rekening_bank + ' ' + c.rekening_no), s1 === null ? '—' : rp(s1), 'Saldo buku akhir bulan') + R('Piutang ' + esc(c.nama_pengembang || 'pengembang'), rp(st.kas.piutang), st.kas.piutangN + ' bulan, belum diakui kas') + R('Diskon / keringanan', rp(totDisk), 'Non-kas, tidak mengurangi saldo') + '</div>' +
    '<div class="sc"><div class="h">PENANDA TANGAN</div>' + R('Bendahara', esc(c.ttd_bendahara_nama || '-')) + R('Sekretaris', esc(c.ttd_sekretaris_nama || '-')) + R(esc(c.ttd_ketua_jabatan || 'Ketua'), esc(c.ttd_ketua_nama || '-')) + '<div class="sm" style="margin-top:6px">Dokumen bertanda tangan lengkap tersedia di versi A4 / PDF.</div></div>' +
    '</div>';
}
let KAS_A4 = false;
function lapKas() {
  const p = S.filters.kasP || S.periode;
  const months = []; for (let i = 0; i < 18; i++) months.push(addM(S.st.periodeNow, -i));
  let h = '<div class="card tight mb-3"><div class="row between"><div class="row"><select class="sel" style="width:auto" onchange="S.filters.kasP=this.value;lapKas()">' + months.map(m => '<option value="' + m + '"' + (m === p ? ' selected' : '') + '>' + bln(m) + '</option>').join('') + '</select><span class="pill lunas"><i class="bi bi-patch-check"></i>Hanya transaksi SAH &amp; diterima</span></div>' +
    '<div class="row"><button class="btn teal sm" onclick="kirimLapWA()"><i class="bi bi-whatsapp"></i> Kirim ke WA Warga</button><button class="btn soft sm" onclick="cetakDoc(docKas(S.filters.kasP||S.periode))"><i class="bi bi-printer"></i> Cetak A4</button><button class="btn primary sm" onclick="pdfDoc(docKas(S.filters.kasP||S.periode),\'Laporan_Kas_\'+(S.filters.kasP||S.periode),\'LAPORAN\',false,this)"><i class="bi bi-download"></i> Unduh PDF</button></div></div></div>';
  const hp = window.innerWidth < 760;
  h += (hp && !KAS_A4) ? docKasMobile(p) + '<div class="center mt-3"><button class="btn ghost sm" onclick="KAS_A4=true;lapKas()"><i class="bi bi-file-earmark-text"></i> Lihat versi A4 lengkap</button></div>'
    : '<div class="paper-wrap"><div class="paper dc">' + docKas(p) + '</div></div>' + (hp ? '<div class="center mt-3"><button class="btn ghost sm" onclick="KAS_A4=false;lapKas()"><i class="bi bi-phone"></i> Kembali ke versi ringkas</button></div>' : '');
  $('#lapBody').innerHTML = h;
}
function kirimLapWA() {
  const p = S.filters.kasP || S.periode, b = kasBulan(p), s = saldoAkhir(p), kp = kepatuhan(p);
  const msg = '📊 *Laporan Kas IPL ' + bln(p) + '*\n' + (S.st.cfg.nama_paguyuban || '') + '\n\nPenerimaan IPL: ' + rp(b.ipl) + '\nPenerimaan lain: ' + rp(b.lain) + '\nPengeluaran: ' + rp(b.out) + '\nSaldo akhir: ' + (s === null ? '-' : rp(s)) + '\nKepatuhan: ' + kp.lunas + '/' + kp.tot + ' rumah (' + kp.pct + '%)\n\nRincian & cek status kavling: ' + urlPublik();
  bukaWA('', msg);
}

// ── C. Penunggak ──
function dataPenunggak() {
  return semuaKav().filter(k => k.t.tb > 0).map(k => {
    const per = Object.keys(k.t.st).filter(p => ['T', 'P'].includes(k.t.st[p][0])).sort((a, b) => a === 'AWAL' ? -1 : b === 'AWAL' ? 1 : a < b ? -1 : 1);
    const ker = keringananAktif(k.kode);
    const sp = (S.st.sp || []).filter(s => s.kode === k.kode).sort((a, b) => a.tanggal < b.tanggal ? 1 : -1)[0];
    return { k: k, per: per, ker: ker, sp: sp, lvl: k.t.tb > 3 ? 'KRITIS' : k.t.tb >= 2 ? 'SEDANG' : 'RINGAN' };
  });
}
function lapPenunggak() {
  const all = dataPenunggak();
  const f = S.filters.pnF || '', fb = S.filters.pnB || '', q = (S.filters.pnQ || '').toLowerCase(), urut = S.filters.pnU || 'nom';
  let rows = all.filter(r => (!f || r.lvl === f) && (!fb || r.k.kel === fb) && (!q || (r.k.kode + r.k.nama).toLowerCase().includes(q)));
  rows.sort((a, b) => urut === 'nom' ? b.k.t.tn - a.k.t.tn : urut === 'bln' ? b.k.t.tb - a.k.t.tb : a.k.kode < b.k.kode ? -1 : 1);
  const sum = lv => all.filter(r => !lv || r.lvl === lv).reduce((a, r) => a + r.k.t.tn, 0);
  const cnt = lv => all.filter(r => r.lvl === lv).length;
  const tertagih = semuaKav().filter(ditagih).length;
  const sel = S.filters.pnSel && all.find(r => r.k.kode === S.filters.pnSel) ? S.filters.pnSel : (rows[0] ? rows[0].k.kode : '');
  let h = '<div class="row between mb-3"><div><h2 style="font-size:20px;font-weight:800">Daftar Penunggak IPL &amp; Pengingat WhatsApp</h2><p class="small muted">Pemantauan kewajiban warga Blok J10–J18, pengiriman pengingat, dan cetak Surat Peringatan resmi.</p></div>' +
    '<div class="row"><button class="btn soft sm" onclick="cetakDoc(docPenunggak())"><i class="bi bi-printer"></i> Cetak Daftar</button><button class="btn soft sm" onclick="eksporPenunggak()"><i class="bi bi-download"></i> Ekspor (.csv)</button></div></div>';
  h += '<div class="grid g4 mb-4">' + metric({ icon: 'bi-wallet', lbl: 'Total Tunggakan', val: rp(sum()), sub: all.length + ' dari ' + tertagih + ' kavling · ' + (tertagih ? Math.round(all.length / tertagih * 1000) / 10 : 0) + '%' }) +
    metric({ icon: 'bi-exclamation-octagon', lbl: 'Kritis (&gt;3 bulan)', val: rp(sum('KRITIS')), color: 'var(--berat)', accent: '#dc2626', icoBg: 'var(--berat-bg)', sub: cnt('KRITIS') + ' kavling (SP II)', click: "S.filters.pnF='KRITIS';lapPenunggak()" }) +
    metric({ icon: 'bi-clock-history', lbl: 'Sedang (2–3 bulan)', val: rp(sum('SEDANG')), color: 'var(--sedang)', accent: '#ea580c', icoBg: 'var(--sedang-bg)', sub: cnt('SEDANG') + ' kavling (SP I)', click: "S.filters.pnF='SEDANG';lapPenunggak()" }) +
    metric({ icon: 'bi-bell', lbl: 'Ringan (1 bulan)', val: rp(sum('RINGAN')), color: 'var(--tunggu)', accent: '#ca8a04', icoBg: 'var(--tunggu-bg)', sub: cnt('RINGAN') + ' kavling (pesan ramah)', click: "S.filters.pnF='RINGAN';lapPenunggak()" }) + '</div>';
  h += '<div class="notice warn mb-4"><div class="ic"><i class="bi bi-megaphone"></i></div><div class="small"><b style="font-family:var(--font-h);font-size:14px">Pedoman Penegakan Iuran Pengelolaan Lingkungan</b><br>Jatuh tempo IPL setiap tanggal ' + esc(S.st.cfg.jatuh_tempo_hari) + '. Penunggak 2–3 bulan menerima Surat Peringatan I; lebih dari 3 bulan menerima Surat Peringatan II. Warga dengan keringanan/angsuran yang disetujui ditandai khusus dan tidak diprioritaskan sanksi.</div></div>';
  h += '<div class="card tight mb-3"><div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px"><div class="search"><i class="bi bi-search"></i><input class="inp" placeholder="Cari kavling / nama" value="' + esc(S.filters.pnQ || '') + '" oninput="S.filters.pnQ=this.value;clearTimeout(window._pq);window._pq=setTimeout(lapPenunggak,250)"></div>' +
    '<select class="sel" onchange="S.filters.pnF=this.value;lapPenunggak()"><option value="">Semua Kategori (' + all.length + ')</option>' + ['KRITIS', 'SEDANG', 'RINGAN'].map(x => '<option' + (x === f ? ' selected' : '') + '>' + x + '</option>').join('') + '</select>' +
    '<select class="sel" onchange="S.filters.pnB=this.value;lapPenunggak()"><option value="">Semua Blok</option>' + kelompokList().map(g => '<option' + (g === fb ? ' selected' : '') + '>' + g + '</option>').join('') + '</select>' +
    '<select class="sel" onchange="S.filters.pnU=this.value;lapPenunggak()"><option value="nom"' + (urut === 'nom' ? ' selected' : '') + '>Urut: Tunggakan Terbesar</option><option value="bln"' + (urut === 'bln' ? ' selected' : '') + '>Urut: Bulan Terbanyak</option><option value="kode"' + (urut === 'kode' ? ' selected' : '') + '>Urut: Kode Kavling</option></select></div></div>';
  h += '<div class="split"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Kavling</th><th>Nama Pemilik</th><th>Terakhir Lunas</th><th>Durasi &amp; Bulan</th><th class="r">Nominal</th><th>Status</th><th></th></tr></thead><tbody>' +
    (rows.length ? rows.map(r => { const k = r.k; const lvc = r.lvl === 'KRITIS' ? 'berat' : r.lvl === 'SEDANG' ? 'sedang' : 'tunggu'; return '<tr style="cursor:pointer;' + (k.kode === sel ? 'background:var(--lunas-bg)' : '') + '" onclick="S.filters.pnSel=\'' + k.kode + '\';lapPenunggak()"><td><b>' + k.kode + '</b><div class="xs muted">' + (k.tipe === 'POJOK' ? 'Pojok' : 'Standar') + '</div></td><td class="small">' + esc(k.nama) + (k.wa ? '<div class="xs muted"><i class="bi bi-whatsapp"></i> ' + esc(k.wa) + '</div>' : '') + '</td><td class="small">' + (k.t.ll ? bln(k.t.ll, true) : '-') + '</td><td><span class="pill ' + lvc + '">' + k.t.tb + ' Bulan</span><div class="xs muted mt-1">' + r.per.slice(0, 4).map(p => p === 'AWAL' ? 'Tgk' : BLS[+p.slice(5) - 1]).join(', ') + (r.per.length > 4 ? '…' : '') + '</div></td><td class="r bold">' + rp(k.t.tn) + '</td><td>' + (r.ker ? '<span class="pill info">' + OPSI_KER[r.ker.opsi].split(' ')[0] + ' · ' + r.ker.status.slice(0, 8) + '</span>' : '<span class="pill ' + lvc + '">' + r.lvl + '</span>') + (r.sp ? '<div class="xs muted mt-1">' + esc(r.sp.level) + ' · ' + tgl(r.sp.tanggal) + '</div>' : '') + '</td>' +
      '<td class="r" style="white-space:nowrap"><button class="btn xs primary" title="Kirim WA" onclick="event.stopPropagation();kirimPengingat(\'' + k.kode + '\')"><i class="bi bi-whatsapp"></i></button> <button class="btn xs soft" title="Surat Peringatan" onclick="event.stopPropagation();buatSuratSP(\'' + k.kode + '\',this)"><i class="bi bi-envelope-paper"></i></button></td></tr>'; }).join('') : '<tr><td colspan="7">' + emptyBox('bi-emoji-smile', 'Tidak ada penunggak pada filter ini') + '</td></tr>') + '</tbody></table></div>';
  h += '<div class="stack">' + (sel ? templateWA(sel) : '') + '<div class="card"><b style="font-family:var(--font-h)"><i class="bi bi-shield-check c-lunas"></i> Status Rekening Bendahara</b><p class="small muted mt-1">Rekening ' + esc(S.st.cfg.rekening_bank + ' ' + S.st.cfg.rekening_no) + ' a.n. ' + esc(S.st.cfg.rekening_an) + ' terverifikasi resmi. Warga diimbau tidak mentransfer ke rekening lain.</p></div></div></div>';
  $('#lapBody').innerHTML = h;
}
function teksPengingat(kode) {
  const k = KV(kode), c = S.st.cfg;
  const per = Object.keys(k.t.st).filter(p => ['T', 'P'].includes(k.t.st[p][0])).sort((a, b) => a === 'AWAL' ? -1 : b === 'AWAL' ? 1 : a < b ? -1 : 1);
  return 'Yth. Bapak/Ibu ' + k.nama + '\n(Warga Blok ' + k.kode + ' Vancouver Extension)\n\nKami dari Pengurus ' + (c.nama_paguyuban || 'Paguyuban') + ' menyampaikan informasi tagihan Iuran Pengelolaan Lingkungan (IPL) untuk periode ' + per.map(p => p === 'AWAL' ? 'tunggakan sebelumnya' : bln(p)).join(', ') + ' dengan total tunggakan sebesar *' + rp(k.t.tn) + '* (' + k.t.tb + ' bulan).\n\nRekening resmi paguyuban:\n' + c.rekening_bank + ' ' + c.rekening_no + ' a.n. ' + c.rekening_an + '\nBerita transfer: IPL ' + k.kode + '\n\nSetelah transfer, mohon unggah bukti melalui aplikasi: ' + urlPublik() + '/?kav=' + k.kode + '\nBila ada kendala, Bapak/Ibu dapat mengajukan keringanan/cicilan melalui aplikasi.\n\nTerima kasih atas kerja sama dan kepedulian Bapak/Ibu menjaga lingkungan kita tetap aman, bersih, dan asri.\n\nSalam hangat,\nPengurus & Bendahara';
}
function templateWA(kode) {
  const k = KV(kode); if (!k) return '';
  const lvl = k.t.tb > 3 ? 'SP II' : k.t.tb >= 2 ? 'SP I' : 'Pengingat';
  return '<div class="card" style="padding:0;overflow:hidden"><div style="background:var(--header-grad);color:#fff;padding:14px 16px" class="row between"><div><b style="font-family:var(--font-h);color:#fff"><i class="bi bi-chat-left-text"></i> Template Pengingat WA</b><div class="xs" style="color:#bbf7d0">Pratinjau pesan terformat</div></div><span class="pill" style="background:rgba(255,255,255,.15);color:#fff">' + k.kode + '</span></div>' +
    '<div style="padding:16px"><div class="row between"><div><div class="xs muted bold" style="letter-spacing:.06em">TARGET PENERIMA</div><b>' + esc(k.nama) + '</b><div class="small ' + (k.wa ? 'c-lunas' : 'c-berat') + '">' + (k.wa ? '<i class="bi bi-check-circle"></i> ' + esc(k.wa) : 'No. WA belum tercatat — lengkapi di Data Kavling') + '</div></div><span class="pill berat">' + lvl + ' (' + k.t.tb + ' Bulan)</span></div>' +
    '<div class="card flat mt-3" style="background:var(--card-3);white-space:pre-wrap;font-size:12.5px;max-height:300px;overflow:auto">' + esc(teksPengingat(kode)) + '</div>' +
    '<button class="btn primary block mt-3" onclick="kirimPengingat(\'' + kode + '\')"><i class="bi bi-whatsapp"></i> Buka Langsung di WhatsApp</button><div class="grid g2 mt-2" style="gap:8px"><button class="btn soft sm" onclick="salin(teksPengingat(\'' + kode + '\'),\'Teks pesan\')"><i class="bi bi-copy"></i> Salin Teks</button><button class="btn soft sm" onclick="buatSuratSP(\'' + kode + '\',this)"><i class="bi bi-envelope-paper"></i> Buat Surat Peringatan</button></div></div></div>';
}
function kirimPengingat(kode) { const k = KV(kode); bukaWA(k.wa, teksPengingat(kode)); }
function docPenunggak() {
  const all = dataPenunggak().sort((a, b) => b.k.t.tn - a.k.t.tn);
  return kop() + '<h1>DAFTAR PENUNGGAK IPL</h1><div class="subt">Posisi ' + tgl(S.st.now) + ' · ' + all.length + ' kavling · total ' + rp(all.reduce((a, r) => a + r.k.t.tn, 0)) + '</div><table class="t"><tr><th>No</th><th>Kavling</th><th>Nama Pemilik</th><th>No. WA</th><th class="c">Bulan</th><th>Periode</th><th class="r">Tunggakan</th><th>Kategori</th></tr>' +
    all.map((r, i) => '<tr><td class="c">' + (i + 1) + '</td><td><b>' + r.k.kode + '</b></td><td>' + esc(r.k.nama) + '</td><td class="small">' + esc(r.k.wa) + '</td><td class="c">' + r.k.t.tb + '</td><td class="small">' + r.per.map(p => p === 'AWAL' ? 'Tgk' : BLS[+p.slice(5) - 1] + ' ' + p.slice(2, 4)).join(', ') + '</td><td class="r">' + rp(r.k.t.tn, true) + '</td><td class="small ' + (r.lvl === 'KRITIS' ? 'bad' : r.lvl === 'SEDANG' ? 'warn' : '') + '">' + r.lvl + (r.ker ? ' · ' + OPSI_KER[r.ker.opsi] : '') + '</td></tr>').join('') + '</table>' + ttdStandar();
}
function eksporPenunggak() {
  unduhCSV([['Kavling', 'Nama', 'No WA', 'Bulan Tunggak', 'Nominal', 'Kategori', 'Periode', 'Keringanan']].concat(dataPenunggak().map(r => [r.k.kode, r.k.nama, r.k.wa, r.k.t.tb, r.k.t.tn, r.lvl, r.per.join(' '), r.ker ? OPSI_KER[r.ker.opsi] + ' ' + r.ker.status : ''])), 'Penunggak_' + S.st.now);
}

// ── Surat peringatan ──
async function buatSuratSP(kode, btn) {
  const k = KV(kode);
  const lvl = k.t.tb > 3 ? 'SP2' : 'SP1';
  if (!(await konfirmasi('Terbitkan ' + (lvl === 'SP2' ? 'Surat Peringatan II' : 'Surat Peringatan I') + '?', 'Kavling ' + kode + ' · ' + esc(k.nama) + ' · tunggakan ' + rp(k.t.tn) + ' (' + k.t.tb + ' bulan). Nomor surat dibuat otomatis dan tercatat di arsip.', 'Terbitkan Surat'))) return;
  await busy(btn, async () => {
    const sp = await call('sp.buat', { kode: kode, level: lvl });
    S.st.sp = (S.st.sp || []).concat([sp]);
    bukaSP(sp.id);
    refresh().catch(() => { });
  });
}
let SP_CUR = null;
function bukaSP(id, mode) {
  SP_CUR = (S.st.sp || []).find(s => s.id === id); if (!SP_CUR) return;
  TT_CUR = null; go('dokumen');
  renderSP(mode || 'surat');
}
function docSP(sp) {
  const k = KV(sp.kode), c = S.st.cfg;
  const per = Object.keys(k.t.st).filter(p => ['T', 'P'].includes(k.t.st[p][0])).sort((a, b) => a === 'AWAL' ? -1 : b === 'AWAL' ? 1 : a < b ? -1 : 1);
  const sp2 = sp.level === 'SP2';
  return kop('<div class="box" style="text-align:left"><div class="small muted">Verifikasi resmi</div><div style="font-weight:800">' + esc(sp.nomor) + '</div></div>') +
    '<table><tr><td style="width:58%;vertical-align:top"><table class="small"><tr><td style="width:80px">Nomor</td><td>: <b>' + esc(sp.nomor) + '</b></td></tr><tr><td>Sifat</td><td>: <b class="bad">PENTING &amp; ' + (sp2 ? 'MENDESAK (PERINGATAN II)' : 'SEGERA (PERINGATAN I)') + '</b></td></tr><tr><td>Lampiran</td><td>: 1 (satu) rincian tunggakan IPL</td></tr><tr><td>Perihal</td><td>: <b>SURAT PERINGATAN ' + (sp2 ? 'II (KEDUA)' : 'I (PERTAMA)') + ' — KEWAJIBAN IURAN PENGELOLAAN LINGKUNGAN</b></td></tr></table></td>' +
    '<td style="vertical-align:top"><div style="text-align:right" class="small">' + esc(c.kota_ttd || '') + ', ' + tgl(sp.tanggal) + '</div><div class="box small" style="margin-top:6px">Kepada Yth. Bapak/Ibu:<br><b>' + esc(k.nama) + '</b><br>Kavling Blok ' + esc(k.kode) + ' (' + (k.tipe === 'POJOK' ? 'Pojok' : 'Standar') + ')<br>' + esc(c.subjudul || '') + '</div></td></tr></table>' +
    '<p style="margin-top:14px">Dengan hormat,</p><p style="text-align:justify;margin-top:6px">Merujuk pada catatan pembukuan kas IPL ' + esc(c.nama_paguyuban || 'paguyuban') + ' per tanggal <b>' + tgl(sp.tanggal) + '</b>' + (sp2 && (S.st.sp || []).some(x => x.kode === sp.kode && x.id !== sp.id && x.tanggal <= sp.tanggal) ? ', serta menindaklanjuti surat peringatan yang telah kami sampaikan sebelumnya' : '') + ', kami mendapati bahwa kewajiban Iuran Pengelolaan Lingkungan (IPL) untuk unit hunian Bapak/Ibu sampai saat ini <b>belum tercatat penyelesaian pembayarannya</b>.</p>' +
    '<p style="text-align:justify;margin-top:6px">Sebagai wujud tertib administrasi serta menjaga kelangsungan operasional keamanan 24 jam, kebersihan, penerangan jalan umum, dan perawatan lingkungan Blok J10–J18, berikut rincian tunggakan yang tercatat:</p>' +
    '<table class="t" style="margin-top:8px"><tr><th style="width:30px">No</th><th>Uraian Kewajiban</th><th>Periode</th><th class="r">Tarif</th><th class="r">Subtotal (Rp)</th></tr>' + per.map((p, i) => '<tr><td class="c">' + (i + 1) + '</td><td>IPL ' + (k.tipe === 'POJOK' ? 'Kavling Pojok' : 'Reguler') + '<div class="small muted">Keamanan, kebersihan, sampah &amp; PJU</div></td><td>' + (p === 'AWAL' ? 'Tunggakan s.d. ' + bln(addM(c.periode_mulai_tagihan, -1)) : bln(p)) + '</td><td class="r">' + rp(k.t.st[p][1], true) + '</td><td class="r">' + rp(k.t.st[p][2], true) + '</td></tr>').join('') +
    '<tr><td colspan="4" style="text-align:right">Denda / biaya administrasi keterlambatan</td><td class="r ok">Rp 0 (Bebas Denda)</td></tr><tr class="tot"><td colspan="4">TOTAL KEWAJIBAN MENUNGGAK</td><td class="r">' + rp(k.t.tn, true) + '</td></tr></table><div class="small muted" style="margin-top:4px"><i>Terbilang: “' + terbilang(k.t.tn) + '”</i></div>' +
    '<div class="alert" style="margin-top:12px"><b class="bad">Mohon diselesaikan paling lambat ' + tgl(sp.jatuh_tempo) + '</b><div class="small">Apabila Bapak/Ibu mengalami kendala keuangan, pengurus membuka kesempatan keringanan (diskon pelunasan, cicilan tanpa bunga, atau penundaan) melalui menu <b>Keringanan</b> di aplikasi IPL Warga atau musyawarah dengan pengurus.</div></div>' +
    '<table style="margin-top:12px"><tr><td style="width:55%;vertical-align:top;padding-right:6px"><div class="box small"><b>REKENING RESMI PEMBAYARAN IPL</b><br>' + esc(c.rekening_bank) + ' <b style="font-size:15px">' + esc(c.rekening_no) + '</b><br>a.n. ' + esc(c.rekening_an) + ' (Bendahara)</div></td><td style="vertical-align:top"><div class="box small"><b>KONFIRMASI</b><br>Berita transfer: <b>IPL ' + esc(k.kode) + '</b><br>' + (c.wa_bendahara ? 'WhatsApp Bendahara: ' + esc(c.wa_bendahara) : 'Unggah bukti via aplikasi IPL Warga') + '</div></td></tr></table>' +
    '<p style="margin-top:12px;text-align:justify">Demikian surat ini kami sampaikan. Atas perhatian dan kerja sama Bapak/Ibu dalam menjaga ketertiban dan kenyamanan lingkungan bersama, kami ucapkan terima kasih.</p>' +
    ttdBlok([['Bendahara,', '', c.ttd_bendahara_nama], ['Sekretaris,', '', c.ttd_sekretaris_nama], [esc(c.ttd_ketua_jabatan || 'Ketua Paguyuban') + ',', '', c.ttd_ketua_nama]], c.kota_ttd) +
    '<div class="small muted" style="margin-top:10px">Tembusan: 1. Ketua RT/RW setempat · 2. Koordinator Keamanan Pos J12 · 3. Arsip Sekretariat Paguyuban</div>';
}
function docSerah(sp) {
  const k = KV(sp.kode), c = S.st.cfg;
  const box = t => '<span style="display:inline-block;width:13px;height:13px;border:1.5px solid #334155;border-radius:3px;vertical-align:middle;margin-right:6px"></span>' + t;
  return kop('<div style="text-align:right;color:#94a3b8;font-weight:800;font-size:14px">EKSPEDISI RESMI</div>') +
    '<div style="text-align:center"><span class="box small" style="display:inline-block;padding:3px 10px;font-weight:700;color:#14532d">BERITA ACARA SERAH TERIMA LAPANGAN</span></div><h1>LEMBAR BUKTI SERAH TERIMA FISIK SURAT PERINGATAN</h1><div class="subt">Nomor rujukan: <b class="bad">' + esc(sp.nomor) + '</b><br><i>Diisi oleh petugas pengantar dan ditandatangani saat serah terima di lokasi warga</i></div>' +
    '<div class="sec">I. DATA SASARAN &amp; BERKAS</div><table><tr><td style="width:50%;padding:3px"><div class="box"><div class="lbl">Nama Kepala Keluarga / Warga Penerima</div><div class="val">' + esc(k.nama) + '</div></div></td><td style="padding:3px"><div class="box"><div class="lbl">Alamat / Nomor Kavling</div><div class="val ok">Blok ' + esc(k.kode) + ' (' + (k.tipe === 'POJOK' ? 'Pojok' : 'Standar') + ')</div></div></td></tr><tr><td style="padding:3px"><div class="box"><div class="lbl">Jenis Berkas</div><div class="val">Amplop tertutup — ' + (sp.level === 'SP2' ? 'Surat Peringatan II' : 'Surat Peringatan I') + '</div><div class="small bad">Tunggakan ' + sp.tunggakan_bulan + ' bulan • ' + rp(sp.tunggakan_nominal) + '</div></div></td><td style="padding:3px"><div class="box"><div class="lbl">Batas Jatuh Tempo Penyelesaian</div><div class="val bad">' + tgl(sp.jatuh_tempo) + '</div></div></td></tr></table>' +
    '<div class="sec">II. DATA PETUGAS PENGANTAR &amp; KONDISI PENYERAHAN</div><div class="box"><table class="small"><tr><td style="width:50%">Petugas: <b>' + esc(sp.petugas || '.................................') + '</b></td><td>Hari/Tanggal &amp; Jam: ..............................................</td></tr></table><div style="margin-top:8px" class="small"><b>Keterangan penerimaan (beri tanda ✓):</b></div><table class="small" style="margin-top:4px"><tr><td style="padding:3px 0">' + box('Diterima langsung oleh pemilik/penghuni') + '</td><td>' + box('Diterima anggota keluarga serumah') + '</td></tr><tr><td style="padding:3px 0">' + box('Diterima ART / pihak yang diberi kuasa') + '</td><td>' + box('Rumah kosong (diselipkan / difoto)') + '</td></tr><tr><td colspan="2" class="bad" style="padding:3px 0">' + box('Menolak menerima berkas (lampirkan berita acara penolakan)') + '</td></tr></table></div>' +
    '<div class="box small" style="margin-top:10px;background:#eff6ff;border-color:#bfdbfe"><b>Klausul:</b> Dengan menandatangani lembar ini, penerima menyatakan telah menerima 1 (satu) amplop tertutup dari ' + esc(c.nama_paguyuban || 'paguyuban') + ' berisi Surat Peringatan kewajiban IPL beserta rincian tunggakan. Petugas bertindak semata-mata menjalankan tugas administrasi paguyuban.</div>' +
    ttdBlok([['Petugas Pengantar', '', sp.petugas], ['Yang Menerima', 'Pemilik / Kuasa', k.nama], ['Saksi Lapangan', '', ''], ['Mengetahui', 'Sie Keamanan', '']], c.kota_ttd) +
    '<div class="sec">III. DOKUMENTASI FOTO PENYERAHAN</div><div class="box" style="height:120px;text-align:center;color:#94a3b8;line-height:110px">' + (sp.foto_file_id ? 'Foto penyerahan telah diunggah ke arsip digital' : 'Tempel / unggah foto penyerahan di aplikasi') + '</div>' +
    '<div class="small muted" style="margin-top:8px">SOP: lembar asli disimpan di Pos J12 untuk diteruskan ke bendahara; salinan untuk warga.</div>';
}
function renderSP(mode) {
  const sp = SP_CUR, k = KV(sp.kode);
  const isSerah = mode === 'serah';
  const st = { DICETAK: 'tunggu', TERKIRIM: 'info', DITERIMA: 'lunas', SELESAI: 'belum' }[sp.status];
  const waMsg = 'Yth. ' + k.nama + ', bersama ini kami sampaikan ' + (sp.level === 'SP2' ? 'Surat Peringatan II' : 'Surat Peringatan I') + ' No. ' + sp.nomor + ' terkait tunggakan IPL kavling ' + k.kode + ' sebesar ' + rp(sp.tunggakan_nominal) + ' (' + sp.tunggakan_bulan + ' bulan). Mohon diselesaikan paling lambat ' + tgl(sp.jatuh_tempo) + '. Rekening: ' + S.st.cfg.rekening_bank + ' ' + S.st.cfg.rekening_no + ' a.n. ' + S.st.cfg.rekening_an + '. Terima kasih.';
  window._spWa = waMsg;
  $('#pg-dokumen').innerHTML = '<div class="crumbs">Rekap &amp; Laporan <i class="bi bi-chevron-right xs"></i> Daftar Penunggak <i class="bi bi-chevron-right xs"></i><b>' + (isSerah ? 'Lembar Serah Terima Fisik' : 'Surat Peringatan') + '</b></div>' +
    docToolbar({ back: "S.tab.laporan='sp';go('laporan')", title: esc(sp.nomor), badge: ' <span class="pill ' + st + '">' + sp.status + '</span> <span class="pill berat">' + (sp.level === 'SP2' ? 'SP II · KRITIS' : 'SP I') + '</span>', sub: 'Kavling ' + k.kode + ' • ' + esc(k.nama) + ' • jatuh tempo ' + tgl(sp.jatuh_tempo), print: isSerah ? 'cetakDoc(docSerah(SP_CUR))' : 'cetakDoc(docSP(SP_CUR))', pdf: isSerah ? "pdfDoc(docSerah(SP_CUR),'Serah_Terima_'+SP_CUR.nomor.replace(/\\//g,'-'),'SP',false,this)" : "pdfDoc(docSP(SP_CUR),'SP_'+SP_CUR.nomor.replace(/\\//g,'-')+'_'+SP_CUR.kode,'SP',false,this)", wa: 'bukaWA(KV(SP_CUR.kode).wa,window._spWa)',
      extra: '<button class="btn ghost sm" onclick="renderSP(\'' + (isSerah ? 'surat' : 'serah') + '\')"><i class="bi bi-' + (isSerah ? 'envelope-paper' : 'clipboard-check') + '"></i> ' + (isSerah ? 'Lihat Surat' : 'Lembar Serah Terima') + '</button>' + (isSerah ? '<button class="btn soft sm" onclick="unggahFotoSerah()"><i class="bi bi-camera"></i> Unggah Foto Bukti</button>' : '<button class="btn soft sm" onclick="updateStatusSP(\'TERKIRIM\')"><i class="bi bi-send-check"></i> Tandai Terkirim</button>') }) +
    (sp.foto_file_id ? '<div class="notice ok mb-3 small"><i class="bi bi-camera c-lunas"></i> Foto serah terima sudah diunggah. <a href="#" onclick="event.preventDefault();lihatBerkas(\'' + sp.foto_file_id + '\',\'Foto serah terima\')">Lihat foto</a> · Penerima: ' + esc(sp.penerima || '-') + '</div>' : '') +
    '<div class="paper-wrap"><div class="paper dc">' + (isSerah ? docSerah(sp) : docSP(sp)) + '</div></div>' +
    '<div class="grid g3 mt-4"><div class="card"><b style="font-family:var(--font-h)"><i class="bi bi-envelope"></i> 1. Pengiriman Fisik</b><p class="small muted mt-1">Cetak 2 rangkap: satu untuk penerima dalam amplop tertutup, satu sebagai tanda terima bertandatangan satpam/penghuni.</p></div><div class="card"><b style="font-family:var(--font-h)"><i class="bi bi-phone"></i> 2. Pengiriman Digital</b><p class="small muted mt-1">Kirim salinan PDF via WhatsApp ke nomor warga terdaftar.</p></div><div class="card"><b style="font-family:var(--font-h)"><i class="bi bi-hourglass-split"></i> 3. Masa Tenggang</b><p class="small muted mt-1">Batas penyelesaian 7 hari sejak surat diterbitkan. Warga dapat mengajukan keringanan.</p></div></div>';
}
async function updateStatusSP(status) {
  try { const r = await callMsg('sp.update', { id: SP_CUR.id, status: status }); SP_CUR = Object.assign(SP_CUR, r.data); toast(r.message, 'ok'); renderSP('surat'); refresh().catch(() => { }); } catch (e) { fail(e); }
}
async function unggahFotoSerah() {
  const m = modal({
    title: 'Unggah Foto Serah Terima', sub: SP_CUR.nomor, icon: 'bi-camera', size: 'sm',
    body: '<div class="field"><label>Nama Penerima</label><input class="inp" id="usP" value="' + esc(SP_CUR.penerima || '') + '"></div><div class="field mt-3"><label>Petugas Pengantar</label><input class="inp" id="usT" value="' + esc(SP_CUR.petugas || '') + '"></div><div class="field mt-3"><label class="req">Foto</label><div id="usF"><div class="drop" id="usPick"><i class="bi bi-camera big"></i><div class="small">Ambil / pilih foto</div></div></div></div>',
    foot: '<button class="btn ghost" data-close>Batal</button><button class="btn primary" id="usOk">Simpan</button>'
  });
  let file = null;
  $('#usPick', m.el).onclick = async () => { file = await pilihBerkas('image/*'); if (file) $('#usF', m.el).innerHTML = filePrevHtml(file, ''); };
  $('#usOk', m.el).onclick = async e => {
    if (!file) return toast('Pilih foto', 'warn');
    await busy(e.currentTarget, async () => { const r = await callMsg('sp.update', { id: SP_CUR.id, penerima: $('#usP', m.el).value, petugas: $('#usT', m.el).value, file: file }); SP_CUR = Object.assign(SP_CUR, r.data); m.close(); toast(r.message, 'ok'); renderSP('serah'); refresh().catch(() => { }); });
  };
}
function lapSP() {
  const list = (S.st.sp || []).slice().sort((a, b) => a.dibuat < b.dibuat ? 1 : -1);
  let h = '<div class="card"><div class="card-h"><div><h3><i class="bi bi-envelope-paper c-primary"></i>Arsip Surat Peringatan</h3><p>' + list.length + ' surat diterbitkan · buat surat baru dari tab Daftar Penunggak.</p></div><button class="btn soft sm" onclick="S.tab.laporan=\'penunggak\';RENDER.laporan()"><i class="bi bi-person-exclamation"></i> Ke Daftar Penunggak</button></div>';
  h += '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Nomor</th><th>Tanggal</th><th>Kavling</th><th>Level</th><th class="r">Tunggakan</th><th>Jatuh Tempo</th><th>Status</th><th></th></tr></thead><tbody>' +
    (list.length ? list.map(s => { const k = KV(s.kode) || { nama: '' }; return '<tr><td class="mono small">' + esc(s.nomor) + '</td><td class="small">' + tgl(s.tanggal) + '</td><td><b>' + s.kode + '</b><div class="xs muted">' + esc(k.nama) + '</div></td><td><span class="pill ' + (s.level === 'SP2' ? 'berat' : 'sedang') + '">' + (s.level === 'SP2' ? 'SP II' : 'SP I') + '</span></td><td class="r">' + rp(s.tunggakan_nominal) + '<div class="xs muted">' + s.tunggakan_bulan + ' bln</div></td><td class="small">' + tgl(s.jatuh_tempo) + '</td><td><span class="pill ' + ({ DICETAK: 'tunggu', TERKIRIM: 'info', DITERIMA: 'lunas', SELESAI: 'belum' }[s.status]) + '">' + s.status + '</span></td><td class="r" style="white-space:nowrap"><button class="btn xs soft" onclick="bukaSP(\'' + s.id + '\')"><i class="bi bi-envelope-paper"></i> Surat</button> <button class="btn xs ghost" onclick="bukaSP(\'' + s.id + '\',\'serah\')"><i class="bi bi-clipboard-check"></i></button></td></tr>'; }).join('') : '<tr><td colspan="8">' + emptyBox('bi-envelope', 'Belum ada surat peringatan') + '</td></tr>') + '</tbody></table></div></div>';
  $('#lapBody').innerHTML = h;
}

// ── D. Daftar pembayaran ──
function lapPembayaran() {
  const d1 = S.filters.dpA || (S.st.periodeNow + '-01'), d2 = S.filters.dpB || S.st.now;
  const rows = (S.st.bayar || []).filter(b => b.status === 'SAH' && b.tanggal_bayar >= d1 && b.tanggal_bayar <= d2).sort((a, b) => a.tanggal_bayar < b.tanggal_bayar ? -1 : 1);
  const doc = () => kop() + '<h1>DAFTAR PEMBAYARAN IPL (SAH)</h1><div class="subt">Periode ' + tgl(d1) + ' s.d. ' + tgl(d2) + ' · ' + rows.length + ' transaksi · untuk rekonsiliasi dengan rekening koran</div><table class="t"><tr><th>No</th><th>Tanggal</th><th>ID / No. TT</th><th>Kavling</th><th>Pembayar</th><th>Periode</th><th>Metode</th><th class="r">Diterima</th><th class="r">Diskon</th></tr>' +
    rows.map((b, i) => '<tr><td class="c">' + (i + 1) + '</td><td class="small">' + tgl(b.tanggal_bayar) + '</td><td class="small">' + b.id + '<br>' + esc(b.no_tt) + '</td><td><b>' + b.kode + '</b></td><td class="small">' + esc(b.nama_pembayar) + '</td><td class="small">' + (b.periode_list ? String(b.periode_list).split(',').map(p => p === 'AWAL' ? 'Tgk' : bln(p, true)).join(', ') : (b.sumber === 'IMPOR' ? 'Impor rekap' : 'Bebas')) + '</td><td class="small">' + esc(b.metode) + '</td><td class="r">' + rp(b.nominal_transfer, true) + '</td><td class="r">' + (num(b.diskon) ? rp(b.diskon, true) : '-') + '</td></tr>').join('') +
    '<tr class="tot"><td colspan="7">TOTAL</td><td class="r">' + rp(rows.reduce((a, b) => a + num(b.nominal_transfer), 0), true) + '</td><td class="r">' + rp(rows.reduce((a, b) => a + num(b.diskon), 0), true) + '</td></tr></table>' + ttdStandar();
  window._docPay = doc;
  let h = '<div class="card tight mb-3"><div class="row between"><div class="row"><label class="small">Dari</label><input type="date" class="inp" style="width:auto" value="' + d1 + '" onchange="S.filters.dpA=this.value;lapPembayaran()"><label class="small">s.d.</label><input type="date" class="inp" style="width:auto" value="' + d2 + '" onchange="S.filters.dpB=this.value;lapPembayaran()"></div>' +
    '<div class="row"><button class="btn soft sm" onclick="unduhCSV([[\'Tanggal\',\'ID\',\'No TT\',\'Kavling\',\'Pembayar\',\'Periode\',\'Metode\',\'Diterima\',\'Diskon\']].concat((S.st.bayar||[]).filter(b=>b.status===\'SAH\'&&b.tanggal_bayar>=\'' + d1 + '\'&&b.tanggal_bayar<=\'' + d2 + '\').map(b=>[b.tanggal_bayar,b.id,b.no_tt,b.kode,b.nama_pembayar,b.periode_list,b.metode,b.nominal_transfer,b.diskon])),\'Pembayaran_' + d1 + '_' + d2 + '\')"><i class="bi bi-file-earmark-spreadsheet"></i> CSV</button><button class="btn soft sm" onclick="cetakDoc(window._docPay())"><i class="bi bi-printer"></i> Cetak</button><button class="btn primary sm" onclick="pdfDoc(window._docPay(),\'Daftar_Pembayaran_' + d1 + '_' + d2 + '\',\'LAPORAN\',false,this)"><i class="bi bi-download"></i> PDF</button></div></div></div>';
  h += '<div class="paper-wrap"><div class="paper dc">' + doc() + '</div></div>';
  $('#lapBody').innerHTML = h;
}

// ════════════════════════════════════════════════════════════
// BAGIAN 13: DATA KAVLING
// ════════════════════════════════════════════════════════════
RENDER.kavling = function () {
  const q = (S.filters.kvQ || '').toLowerCase(), fk = S.filters.kvK || '', fc = S.filters.kvC || '', fs = S.filters.kvS || '';
  const p = S.st.periodeNow;
  const rows = semuaKav().filter(k => (!fk || k.kel === fk) && (!fc || k.kond === fc) && (!q || (k.kode + k.nama + k.wa).toLowerCase().includes(q)) && (!fs || (fs === 'TUNGGAK' ? k.t.tb > 0 : stBulan(k, p)[0] === fs)));
  let h = pageHead({ crumbs: ['Pengurus', 'Data Kavling'], title: 'Data Kavling &amp; Tarif', sub: S.st.kav.length + ' kavling · tarif dihitung otomatis dari tipe &amp; kondisi, perubahan berlaku mulai bulan berikutnya.', actions: '<button class="btn soft" onclick="segarkan(this)"><i class="bi bi-arrow-clockwise"></i> Segarkan Data</button>' + (isBend() ? '<button class="btn primary" onclick="formKavling()"><i class="bi bi-plus-circle"></i> Tambah Kavling</button>' : '') + '<button class="btn soft" onclick="eksporKavling()"><i class="bi bi-download"></i> Ekspor CSV</button>' });
  h += '<div class="card tight mb-3"><div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px"><div class="search"><i class="bi bi-search"></i><input class="inp" placeholder="Cari kode / nama / WA" value="' + esc(S.filters.kvQ || '') + '" oninput="S.filters.kvQ=this.value;clearTimeout(window._kq);window._kq=setTimeout(RENDER.kavling,250)"></div>' +
    '<select class="sel" onchange="S.filters.kvK=this.value;RENDER.kavling()"><option value="">Semua Blok</option>' + kelompokList().map(g => '<option' + (g === fk ? ' selected' : '') + '>' + g + '</option>').join('') + '</select>' +
    '<select class="sel" onchange="S.filters.kvC=this.value;RENDER.kavling()"><option value="">Semua Kondisi</option>' + Object.keys(KONDISI).map(c => '<option value="' + c + '"' + (c === fc ? ' selected' : '') + '>' + KONDISI[c] + '</option>').join('') + '</select>' +
    '<select class="sel" onchange="S.filters.kvS=this.value;RENDER.kavling()"><option value="">Status ' + bln(p, true) + ': semua</option><option value="L"' + (fs === 'L' ? ' selected' : '') + '>Lunas</option><option value="M"' + (fs === 'M' ? ' selected' : '') + '>Menunggu</option><option value="TUNGGAK"' + (fs === 'TUNGGAK' ? ' selected' : '') + '>Menunggak</option></select></div><div class="xs muted mt-2">' + rows.length + ' kavling ditampilkan</div></div>';
  h += '<div class="tbl-wrap"><table class="tbl"><thead><tr><th class="sticky">Kode</th><th>Pemilik</th><th>No. WA</th><th>Tipe</th><th>Kondisi</th><th class="r">Tarif</th><th>' + bln(p, true) + '</th><th class="r">Tunggakan</th><th>Catatan</th>' + (isBend() ? '<th></th>' : '') + '</tr></thead><tbody>' +
    rows.map(k => '<tr' + (k.aktif === 'N' ? ' style="opacity:.5"' : '') + '><td class="sticky"><b>' + k.kode + '</b></td><td>' + esc(k.nama) + '</td><td class="small">' + (k.wa ? '<a href="' + waLink(k.wa, '') + '" target="_blank">' + esc(k.wa) + '</a>' : '<span class="faint">-</span>') + '</td><td><span class="pill ' + (k.tipe === 'POJOK' ? 'info' : 'belum') + '">' + (k.tipe === 'POJOK' ? 'Pojok' : 'Standar') + '</span></td><td><span class="pill ' + (k.kond === 'DIHUNI' ? 'lunas' : k.kond === 'BELUM_DITEMPATI' ? 'tunggu' : 'belum') + '">' + KONDISI[k.kond] + '</span></td><td class="r">' + rp(k.t.tarif) + '</td><td>' + pillStatus(stBulan(k, p)[0]) + '</td><td class="r ' + (k.t.tn ? 'c-berat bold' : '') + '">' + rp(k.t.tn) + (k.t.tb ? '<div class="xs">' + k.t.tb + ' bln</div>' : '') + '</td><td class="xs muted" style="max-width:180px">' + esc(k.cat) + '</td>' + (isBend() ? '<td class="r"><button class="btn xs ghost" onclick="formKavling(\'' + k.kode + '\')"><i class="bi bi-pencil"></i></button></td>' : '') + '</tr>').join('') + '</tbody></table></div>';
  $('#pg-kavling').innerHTML = h;
};
function eksporKavling() {
  unduhCSV([['Kode', 'Kelompok', 'Nomor', 'Pemilik', 'No WA', 'Tipe', 'Kondisi', 'Tarif Saat Ini', 'Tunggakan Awal', 'Tunggakan Berjalan', 'Bulan Tunggak', 'Aktif', 'Catatan']].concat(semuaKav().map(k => [k.kode, k.kel, k.no, k.nama, k.wa, k.tipe, KONDISI[k.kond], k.t.tarif, k.awal, k.t.tn, k.t.tb, k.aktif, k.cat])), 'Data_Kavling_' + S.st.now);
}
function formKavling(kode) {
  const k = kode ? KV(kode) : null;
  const c = S.st.cfg;
  const riw = (S.st.tarif || []).filter(t => t.kode === kode).sort((a, b) => a.berlaku_mulai < b.berlaku_mulai ? -1 : 1);
  const m = modal({
    title: k ? 'Ubah Kavling ' + kode : 'Tambah Kavling', sub: 'Perubahan tercatat di log audit', icon: 'bi-house-gear', size: 'lg',
    body: '<div class="form-grid two"><div class="field"><label class="req">Kode Kavling</label><input class="inp" id="fkKode" value="' + esc(kode || '') + '" ' + (k ? 'disabled' : '') + ' placeholder="J10-38"></div><div class="field"><label>Kelompok Blok</label><input class="inp" id="fkKel" value="' + esc(k ? k.kel : '') + '" placeholder="J10 A"></div>' +
      '<div class="field"><label class="req">Nama Pemilik</label><input class="inp" id="fkNama" value="' + esc(k ? k.nama : '') + '"></div><div class="field"><label>No. WhatsApp</label><input class="inp" id="fkWa" inputmode="tel" value="' + esc(k ? k.wa : '') + '" placeholder="08xxxxxxxxxx"></div>' +
      '<div class="field"><label>Tipe</label><select class="sel" id="fkTipe"><option value="STANDAR">Standar (' + rp(c.tarif_standar) + ')</option><option value="POJOK"' + (k && k.tipe === 'POJOK' ? ' selected' : '') + '>Pojok (' + rp(c.tarif_pojok) + ')</option></select></div>' +
      '<div class="field"><label>Kondisi</label><select class="sel" id="fkKond">' + Object.keys(KONDISI).map(x => '<option value="' + x + '"' + (k && k.kond === x ? ' selected' : '') + '>' + KONDISI[x] + '</option>').join('') + '</select></div>' +
      '<div class="field"><label>Tarif khusus <span class="hint">kosongkan = aturan otomatis</span></label><div class="inp-group"><span class="pre">Rp</span><input class="inp" id="fkTarif" inputmode="numeric" placeholder="otomatis"></div><span class="help" id="fkInfo"></span></div>' +
      '<div class="field"><label>Tarif berlaku mulai</label><input type="month" class="inp" id="fkBerlaku" value="' + (k ? addM(S.st.periodeNow, 1) : S.st.periodeNow) + '"></div>' +
      '<div class="field"><label>Tunggakan awal <span class="hint">s.d. ' + bln(addM(c.periode_mulai_tagihan, -1), true) + ' · minus = lebih bayar</span></label><div class="inp-group"><span class="pre">Rp</span><input class="inp" id="fkAwal" value="' + (k ? k.awal : 0) + '"></div></div>' +
      '<div class="field"><label>Status</label><select class="sel" id="fkAktif"><option value="Y">Aktif</option><option value="N"' + (k && k.aktif === 'N' ? ' selected' : '') + '>Nonaktif (tidak ditagih)</option></select></div>' +
      '<div class="field span2"><label>Catatan</label><input class="inp" id="fkCat" value="' + esc(k ? k.cat : '') + '"></div></div>' +
      (riw.length ? '<div class="mt-4"><div class="lbl-f mb-2">Riwayat Tarif</div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Berlaku Mulai</th><th class="r">Tarif</th><th>Keterangan</th></tr></thead><tbody>' + riw.map(t => '<tr><td>' + bln(t.berlaku_mulai) + '</td><td class="r">' + rp(t.tarif) + '</td><td class="small">' + esc(t.keterangan) + '</td></tr>').join('') + '</tbody></table></div></div>' : ''),
    foot: '<button class="btn ghost" data-close>Batal</button><button class="btn primary" id="fkOk"><i class="bi bi-save"></i> Simpan</button>'
  });
  const info = () => { const t = $('#fkTipe', m.el).value, kd = $('#fkKond', m.el).value; const v = kd === 'TANAH_KOSONG' ? 0 : (t === 'POJOK' ? num(c.tarif_pojok) : num(c.tarif_standar)) - (kd === 'BELUM_DITEMPATI' ? num(c.potongan_belum_ditempati) : 0); $('#fkInfo', m.el).textContent = 'Tarif aturan: ' + rp(v) + (k ? ' · saat ini ' + rp(k.t.tarif) : ''); };
  $('#fkTipe', m.el).onchange = $('#fkKond', m.el).onchange = info; info();
  $('#fkOk', m.el).onclick = async e => {
    const d = { kode: kode || $('#fkKode', m.el).value.trim().toUpperCase(), kelompok_blok: $('#fkKel', m.el).value, nama_pemilik: $('#fkNama', m.el).value, no_wa: $('#fkWa', m.el).value, tipe: $('#fkTipe', m.el).value, kondisi: $('#fkKond', m.el).value, tarif_manual: $('#fkTarif', m.el).value.trim() === '' ? '' : num($('#fkTarif', m.el).value), tarif_berlaku: $('#fkBerlaku', m.el).value, tunggakan_awal: num($('#fkAwal', m.el).value), aktif: $('#fkAktif', m.el).value, catatan: $('#fkCat', m.el).value };
    if (!d.kode || !d.nama_pemilik) return toast('Kode & nama wajib diisi', 'warn');
    await busy(e.currentTarget, async () => { const r = await callMsg('kavling.simpan', d); m.close(); toast(r.message, 'ok'); refreshBg(); });
  };
}

// ════════════════════════════════════════════════════════════
// BAGIAN 14: PENGATURAN
// ════════════════════════════════════════════════════════════
RENDER.pengaturan = function () {
  const c = S.st.cfg, cf = S.st.cfgFull || {};
  const f = (key, label, type, hint, val) => '<div class="field"><label>' + label + (hint ? ' <span class="hint">' + hint + '</span>' : '') + '</label><input class="inp" data-k="' + key + '" type="' + (type || 'text') + '" value="' + esc(val !== undefined ? val : c[key]) + '"></div>';
  let h = pageHead({ crumbs: ['Pengurus', 'Pengaturan'], title: 'Pengaturan Aplikasi', sub: 'Identitas paguyuban, rekening, tarif, buku kas, penandatangan, keringanan, dan keamanan PIN.' });
  h += '<div class="split s-even"><div class="stack">' +
    '<div class="card"><div class="card-h"><h3><i class="bi bi-building c-primary"></i>Identitas &amp; Kontak</h3></div><div class="form-grid two">' + f('nama_aplikasi', 'Nama Aplikasi') + f('nama_paguyuban', 'Nama Paguyuban') + '<div class="span2">' + f('subjudul', 'Subjudul / Wilayah') + '</div>' + f('alamat_sekretariat', 'Alamat Sekretariat') + f('hotline', 'Hotline') + f('wa_bendahara', 'WhatsApp Bendahara', 'tel', '08…') + f('kota_ttd', 'Kota (tanda tangan)') + '<div class="span2">' + f('fasilitas_ipl', 'Fasilitas yang Dicover IPL') + '</div><div class="span2">' + f('url_publik', 'URL Publik Aplikasi', 'url', 'dipakai di QR tanda terima & tautan WA', c.url_publik) + '</div></div></div>' +
    '<div class="card"><div class="card-h"><h3><i class="bi bi-bank c-primary"></i>Rekening Tujuan</h3></div><div class="form-grid two">' + f('rekening_bank', 'Bank') + f('rekening_no', 'Nomor Rekening') + '<div class="span2">' + f('rekening_an', 'Atas Nama') + '</div></div></div>' +
    '<div class="card"><div class="card-h"><h3><i class="bi bi-pen c-primary"></i>Penandatangan Dokumen</h3></div><div class="form-grid two">' + f('ttd_bendahara_nama', 'Nama Bendahara') + f('ttd_sekretaris_nama', 'Nama Sekretaris') + f('ttd_ketua_nama', 'Nama Ketua') + f('ttd_ketua_jabatan', 'Jabatan Ketua') + '</div></div></div>' +
    '<div class="stack"><div class="card"><div class="card-h"><h3><i class="bi bi-cash-coin c-primary"></i>Tarif &amp; Tagihan</h3></div><div class="form-grid two">' + f('tarif_standar', 'Tarif Standar', 'number') + f('tarif_pojok', 'Tarif Pojok', 'number') + f('potongan_belum_ditempati', 'Potongan Belum Ditempati', 'number') + f('jatuh_tempo_hari', 'Jatuh Tempo (tanggal)', 'number') + f('maks_bulan_per_bayar', 'Maks. Bulan per Bayar', 'number') + f('periode_mulai_tagihan', 'Periode Mulai Tagihan', 'month') + '</div><div class="help mt-2">Perubahan tarif dasar berlaku untuk kavling yang diubah berikutnya. Untuk menerapkan ke kavling tertentu, ubah di Data Kavling.</div></div>' +
    '<div class="card"><div class="card-h"><h3><i class="bi bi-journal-bookmark c-primary"></i>Buku Kas &amp; Pengembang</h3></div><div class="form-grid two">' + f('periode_saldo_acuan', 'Saldo Acuan per Akhir Bulan', 'month') + f('saldo_kas_awal', 'Saldo Kas Acuan (Rp)', 'number', '', cf.saldo_kas_awal) + f('nama_pengembang', 'Nama Pengembang') + f('subsidi_jayaland_bulanan', 'Subsidi Bulanan', 'number') + f('nve_bulanan', 'Default Pendapatan NVE', 'number', '', cf.nve_bulanan) + '</div></div>' +
    '<div class="card"><div class="card-h"><h3><i class="bi bi-hand-thumbs-up c-primary"></i>Aturan Keringanan</h3></div><div class="form-grid two">' + f('diskon_maks_persen', 'Diskon Maks. (%)', 'number') + f('termin_maks', 'Termin Cicilan Maks.', 'number') + f('tunda_maks_hari', 'Penundaan Maks. (hari)', 'number') + f('batas_persetujuan_ketua', 'Wajib Persetujuan Ketua di atas (Rp)', 'number') + '</div></div>' +
    '<button class="btn primary lg" id="btnSaveCfg" onclick="simpanCfg(this)"><i class="bi bi-save"></i> Simpan Semua Pengaturan</button>' +
    '<div class="card"><div class="card-h"><h3><i class="bi bi-key c-primary"></i>Ganti PIN</h3></div><div class="form-grid two"><div class="field"><label>Untuk Peran</label><select class="sel" id="pinR"><option value="BENDAHARA">Bendahara</option><option value="PENGURUS">Pengurus</option></select></div><div class="field"><label>PIN Bendahara Saat Ini</label><input class="inp" id="pinL" type="password" inputmode="numeric" maxlength="6"></div><div class="field"><label>PIN Baru (6 digit)</label><input class="inp" id="pinB" type="password" inputmode="numeric" maxlength="6"></div><div class="field"><label>Ulangi PIN Baru</label><input class="inp" id="pinB2" type="password" inputmode="numeric" maxlength="6"></div></div><button class="btn mt-3" onclick="gantiPinUI(this)"><i class="bi bi-shield-lock"></i> Ganti PIN</button></div>' +
    '<div class="card"><div class="card-h"><h3><i class="bi bi-clock-history c-primary"></i>Log Aktivitas</h3><button class="btn soft sm" onclick="muatLog(this)">Muat 100 terakhir</button></div><div id="logBox" class="small muted">Klik "Muat" untuk menampilkan jejak audit.</div></div></div></div>';
  $('#pg-pengaturan').innerHTML = h;
};
async function simpanCfg(btn) {
  const d = {}; $$('#pg-pengaturan [data-k]').forEach(i => { d[i.dataset.k] = i.value; });
  await busy(btn, async () => { const r = await callMsg('cfg.simpan', d); toast(r.message, 'ok'); refreshBg(); });
}
async function gantiPinUI(btn) {
  const a = $('#pinB').value, b = $('#pinB2').value;
  if (!/^\d{6}$/.test(a)) return toast('PIN baru harus 6 digit angka', 'warn');
  if (a !== b) return toast('Konfirmasi PIN tidak sama', 'warn');
  await busy(btn, async () => { const r = await callMsg('auth.gantiPin', { peran: $('#pinR').value, pinLama: $('#pinL').value, pinBaru: a }); toast(r.message, 'ok'); if (r.data && r.data.token) { S.token = r.data.token; sst.set(KEY_TOKEN, { token: r.data.token, peran: S.peran, exp: r.data.exp - 60000 }); } $$('#pinL,#pinB,#pinB2').forEach(i => i.value = ''); });
}
async function muatLog(btn) {
  await busy(btn, async () => {
    const rows = await call('log.list', { n: 100 });
    $('#logBox').innerHTML = rows.length ? '<div class="tbl-wrap" style="max-height:360px"><table class="tbl"><thead><tr><th>Waktu</th><th>Peran</th><th>Aksi</th><th>Data</th></tr></thead><tbody>' + rows.map(r => '<tr><td class="small" style="white-space:nowrap">' + tgl(r.waktu, true) + '</td><td><span class="pill">' + esc(r.peran) + '</span></td><td class="small bold">' + esc(r.aksi) + '</td><td class="xs muted" style="max-width:260px;word-break:break-all">' + esc(r.id_data) + ' ' + esc(String(r.detail).slice(0, 120)) + '</td></tr>').join('') + '</tbody></table></div>' : 'Belum ada log.';
  });
}

// ════════════════════════════════════════════════════════════
// BAGIAN 15: MENU PENGURUS (HP) & HALAMAN DOKUMEN
// ════════════════════════════════════════════════════════════
RENDER.menu = function () {
  if (!isPeng()) { $('#pg-menu').innerHTML = ''; bukaPin(); return; }
  const st = S.st;
  const tiles = [
    ['validasi', 'antrean', 'bi-clipboard-check', 'Validasi Pembayaran', st.pend + ' menunggu'],
    ['validasi', 'keringanan', 'bi-hand-thumbs-up', 'Keringanan', st.keringPend + ' perlu tindakan'],
    ['validasi', 'pengeluaran', 'bi-journal-text', 'Buku Pengeluaran', ''],
    ['validasi', 'jayaland', 'bi-buildings', 'Pemasukan & Jaya Land', st.kas.piutangN ? st.kas.piutangN + ' bln piutang' : ''],
    ['validasi', 'rekon', 'bi-arrow-left-right', 'Rekonsiliasi BCA', ''],
    ['laporan', 'tahunan', 'bi-grid-3x3', 'Rekap Tahunan', ''],
    ['laporan', 'kas', 'bi-file-earmark-text', 'Laporan Kas', ''],
    ['laporan', 'penunggak', 'bi-person-exclamation', 'Penunggak & SP', semuaKav().filter(k => k.t.tb > 0).length + ' kavling'],
    ['penagihan', 'pipeline', 'bi-whatsapp', 'Penagihan & WA', crmRingkas().janjiHariIni ? crmRingkas().janjiHariIni + ' janji bayar hari ini' : (st.wa && st.wa.aktif ? 'Gateway aktif' : 'Mode manual wa.me')],
    ['kavling', '', 'bi-buildings', 'Data Kavling', st.kav.length + ' kavling'],
    ['pengaturan', '', 'bi-gear', 'Pengaturan', '']
  ].filter(t => t[0] !== 'pengaturan' || isBend());
  let h = '<div class="hero mb-4"><span class="pill"><span class="dot" style="color:#86efac"></span>' + (isBend() ? 'Bendahara' : 'Pengurus') + ' · sesi aktif</span><h2 class="mt-2">Menu Pengurus</h2><p>Saldo kas ' + rp(st.kas.saldo) + ' · ' + bln(st.periodeNow) + '</p></div>';
  if (isBend()) h += '<div class="grid g3 mb-4" style="grid-template-columns:repeat(3,1fr);gap:10px"><button class="svc dark" onclick="formBayarLangsung()" style="align-items:center;text-align:center;padding:12px"><i class="bi bi-cash-stack" style="font-size:22px"></i><b style="font-size:12.5px">Input Bayar</b></button><button class="svc" onclick="formPengeluaran()" style="align-items:center;text-align:center;padding:12px"><i class="bi bi-receipt" style="font-size:22px"></i><b style="font-size:12.5px">Pengeluaran</b></button><button class="svc" onclick="formRutin()" style="align-items:center;text-align:center;padding:12px"><i class="bi bi-list-check" style="font-size:22px"></i><b style="font-size:12.5px">Rutin</b></button></div>';
  h += '<div class="grid g2" style="grid-template-columns:repeat(2,1fr);gap:10px">' + tiles.map(t => '<button class="svc" onclick="' + (t[1] ? 'S.tab.' + t[0] + '=\'' + t[1] + '\';' : '') + 'go(\'' + t[0] + '\')"><span class="si"><i class="bi ' + t[2] + '"></i></span><b>' + t[3] + '</b>' + (t[4] ? '<p>' + t[4] + '</p>' : '') + '</button>').join('') + '</div>' +
    '<button class="btn soft block mt-4" onclick="segarkan(this)"><i class="bi bi-arrow-clockwise"></i> Segarkan Data dari Spreadsheet</button>' +
    '<button class="btn danger block mt-2" onclick="keluarPengurus()"><i class="bi bi-box-arrow-right"></i> Keluar dari Mode Pengurus</button>';
  $('#pg-menu').innerHTML = h;
};
RENDER.dokumen = function () { if (!$('#pg-dokumen').innerHTML.trim()) $('#pg-dokumen').innerHTML = '<div class="card">' + emptyBox('bi-file-earmark', 'Tidak ada dokumen dibuka') + '</div>'; };

// ════════════════════════════════════════════════════════════
// BAGIAN 16: PENAGIHAN (CRM) & NOTIFIKASI WHATSAPP — modul baru versi PRO
// Pipeline penagihan per kavling, catatan follow-up, pengingat WA lewat antrean server
// (gateway) atau tautan wa.me (manual, bila gateway belum diaktifkan).
// ════════════════════════════════════════════════════════════
const CRM_LBL = { BARU: ['Baru', 'belum', 'bi-circle'], DIHUBUNGI: ['Dihubungi', 'info', 'bi-chat-dots'], JANJI_BAYAR: ['Janji Bayar', 'tunggu', 'bi-calendar-check'], SP: ['Surat Peringatan', 'berat', 'bi-envelope-paper'], SULIT: ['Sulit Dihubungi', 'sedang', 'bi-telephone-x'], SELESAI: ['Selesai / Lunas', 'lunas', 'bi-check-circle'] };
const FU_JENIS = { WA: ['WhatsApp', 'bi-whatsapp'], TELEPON: ['Telepon', 'bi-telephone'], KUNJUNGAN: ['Kunjungan', 'bi-house-door'], SURAT: ['Surat', 'bi-envelope-paper'], LAINNYA: ['Lainnya', 'bi-three-dots'] };
const WA_ST = { PENDING: ['Menunggu', 'tunggu'], SENT: ['Terkirim', 'lunas'], FAILED: ['Gagal', 'berat'], BATAL: ['Batal', 'belum'] };
const WA_AUTO = [['wa_auto_bukti', 'Bukti bayar baru → WA bendahara'], ['wa_auto_tt', 'Pembayaran disahkan → WA warga (tautan tanda terima)'], ['wa_auto_tolak', 'Bukti ditolak → WA warga (beserta alasan)'], ['wa_auto_keringanan', 'Keringanan masuk / diputuskan → WA bendahara & pemohon'], ['wa_pengingat_harian', 'Agenda penagihan harian 07.00 → WA bendahara']];
S.crmSel = [];

function crmKontak(kode) { return ((S.st.crm && S.st.crm.kontak) || []).find(r => r.kode === kode) || null; }
function crmFu(kode) { return ((S.st.crm && S.st.crm.fu) || []).filter(r => r.kode === kode).sort((a, b) => (a.dibuat < b.dibuat ? 1 : -1)); }
function crmStatus(k) { if (k.t.tb <= 0) return 'SELESAI'; const c = crmKontak(k.kode); return c && c.status && c.status !== 'SELESAI' ? c.status : 'BARU'; }
function crmDaftar() {
  return semuaKav().filter(k => ditagih(k) && (k.t.tb > 0 || ['JANJI_BAYAR', 'SP', 'SULIT'].includes((crmKontak(k.kode) || {}).status)));
}
function crmRingkas() {
  if (!S.st || !S.st.crm) return { penunggak: 0, total: 0, janjiHariIni: 0, janjiLewat: 0, fuHariIni: 0 };
  const hari = S.st.now, list = crmDaftar().filter(k => k.t.tb > 0);
  const kontak = S.st.crm.kontak || [];
  return {
    penunggak: list.length, total: list.reduce((a, k) => a + k.t.tn, 0),
    janjiHariIni: kontak.filter(c => c.janji_tanggal === hari).length,
    janjiLewat: kontak.filter(c => c.janji_tanggal && c.janji_tanggal < hari && c.status === 'JANJI_BAYAR' && KV(c.kode) && KV(c.kode).t.tb > 0).length,
    fuHariIni: (S.st.crm.fu || []).filter(f => f.jadwal_berikutnya === hari).length
  };
}
function waAktif() { return !!(S.st && S.st.wa && S.st.wa.aktif); }
function noWaKav(k) { const c = crmKontak(k.kode); return (c && c.no_wa_alt) || k.wa || ''; }

RENDER.penagihan = function () {
  if (!isPeng()) { $('#pg-penagihan').innerHTML = ''; bukaPin(); return; }
  const tab = S.tab.penagihan || 'pipeline';
  const R = crmRingkas(), wa = S.st.wa || { ringkas: {} };
  const rk = wa.ringkas || {};
  let h = pageHead({
    crumbs: ['Pengurus', 'Penagihan & WA'], eyebrow: 'CRM Penagihan', title: 'Penagihan & Notifikasi WhatsApp',
    sub: 'Pantau penunggak, catat follow-up, dan kirim pengingat tanpa membuka WhatsApp satu per satu.',
    actions: '<span class="pill ' + (waAktif() ? 'lunas' : 'belum') + '"><i class="bi ' + (waAktif() ? 'bi-broadcast' : 'bi-hand-index') + '"></i>' + (waAktif() ? 'Gateway aktif · ' + esc(wa.provider) : 'Mode manual (wa.me)') + '</span>'
  });
  h += '<div class="grid g4 mb-4">' +
    metric({ icon: 'bi-person-exclamation', lbl: 'Kavling Menunggak', val: R.penunggak, sub: rpj(R.total), accent: 'var(--berat)', icoBg: 'var(--berat-bg)', click: "S.tab.penagihan='pipeline';S.filters.crmSt='';RENDER.penagihan()" }) +
    metric({ icon: 'bi-calendar-check', lbl: 'Janji Bayar Hari Ini', val: R.janjiHariIni, sub: R.janjiLewat ? '<span class="c-berat">' + R.janjiLewat + ' janji terlewat</span>' : 'tidak ada janji terlewat', accent: 'var(--tunggu-dot)', icoBg: 'var(--tunggu-bg)', click: "S.tab.penagihan='pipeline';S.filters.crmSt='JANJI_BAYAR';RENDER.penagihan()" }) +
    metric({ icon: 'bi-alarm', lbl: 'Follow-up Terjadwal Hari Ini', val: R.fuHariIni, sub: 'dari catatan follow-up', accent: 'var(--teal)', icoBg: 'var(--teal-softer)' }) +
    metric({ icon: 'bi-whatsapp', lbl: 'Antrean WA', val: (rk.PENDING || 0), sub: (rk.FAILED ? '<span class="c-berat">' + rk.FAILED + ' gagal</span> · ' : '') + (rk.SENT || 0) + ' terkirim', accent: '#16a34a', icoBg: 'var(--lunas-bg)', click: "S.tab.penagihan='notif';RENDER.penagihan()" }) + '</div>';
  h += '<div class="tabs mb-4">' + [['pipeline', 'bi-kanban', 'Pipeline Penagihan'], ['notif', 'bi-bell', 'Notifikasi WA'], ['template', 'bi-chat-square-text', 'Template Pesan']].map(t => '<button class="' + (tab === t[0] ? 'active' : '') + '" onclick="S.tab.penagihan=\'' + t[0] + '\';RENDER.penagihan()"><i class="bi ' + t[1] + '"></i>' + t[2] + (t[0] === 'notif' && rk.FAILED ? '<span class="cnt">' + rk.FAILED + '</span>' : '') + '</button>').join('') + '</div>' +
    (S.st.crm && S.st.crm.belumSetup ? '<div class="notice warn mb-3"><span class="ic"><i class="bi bi-tools"></i></span><span class="grow small">Sheet CRM/WA belum ada. Pemilik perlu menjalankan <b>setupPRO()</b> sekali di editor Apps Script.</span></div>' : '') +
    '<div id="pgnBody"></div>';
  $('#pg-penagihan').innerHTML = h;
  ({ pipeline: tabPipeline, notif: tabNotifWA, template: tabTemplateWA }[tab] || tabPipeline)();
};

// ── Tab: Pipeline ──
function tabPipeline() {
  const all = crmDaftar();
  const st = S.filters.crmSt || '';
  const cnt = {}; all.forEach(k => { const s = crmStatus(k); cnt[s] = (cnt[s] || 0) + 1; });
  let h = '<div class="card mb-3 tight"><div class="row between" style="gap:10px"><div class="search grow" style="min-width:200px"><i class="bi bi-search"></i><input class="inp" id="crmQ" placeholder="Cari kode / nama…" value="' + esc(S.filters.crmQ || '') + '" oninput="S.filters.crmQ=this.value;crmListDeb()"></div>' +
    '<select class="sel" style="max-width:220px" onchange="S.filters.crmSort=this.value;renderCrmList()">' + [['tn', 'Tunggakan terbesar'], ['tb', 'Bulan terbanyak'], ['lama', 'Paling lama tidak dihubungi'], ['janji', 'Janji bayar terdekat']].map(o => '<option value="' + o[0] + '"' + ((S.filters.crmSort || 'tn') === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select></div>' +
    '<div class="chips mt-3">' + [['', 'Semua', all.length]].concat(Object.keys(CRM_LBL).map(s => [s, CRM_LBL[s][0], cnt[s] || 0])).map(c => '<button class="chip' + (st === c[0] ? ' active' : '') + '" onclick="S.filters.crmSt=\'' + c[0] + '\';tabPipeline()">' + c[1] + ' <b>' + c[2] + '</b></button>').join('') + '</div></div>' +
    '<div class="card tight mb-3 row between" id="crmBulk" style="gap:10px"><label class="check"><input type="checkbox" id="crmAll" onchange="crmPilihSemua(this.checked)"><span>Pilih semua yang tampil</span></label><div class="row"><span class="small muted" id="crmSelN">0 dipilih</span>' +
    '<button class="btn primary sm" onclick="kirimPengingatMassal(S.crmSel, this)"><i class="bi bi-whatsapp"></i> Kirim Pengingat</button></div></div><div id="crmList"></div>';
  $('#pgnBody').innerHTML = h;
  renderCrmList();
}
const crmListDeb = debounce(() => renderCrmList(), 150);
function crmTampil() {
  const st = S.filters.crmSt || '', q = String(S.filters.crmQ || '').toLowerCase().trim(), sort = S.filters.crmSort || 'tn';
  const lastFu = kode => { const f = crmFu(kode)[0]; return f ? f.dibuat : ''; };
  return crmDaftar().filter(k => (!st || crmStatus(k) === st) && (!q || k.kode.toLowerCase().includes(q) || String(k.nama).toLowerCase().includes(q)))
    .sort((a, b) => sort === 'tb' ? b.t.tb - a.t.tb : sort === 'lama' ? (lastFu(a.kode) < lastFu(b.kode) ? -1 : 1) : sort === 'janji' ? (((crmKontak(a.kode) || {}).janji_tanggal || '9') < ((crmKontak(b.kode) || {}).janji_tanggal || '9') ? -1 : 1) : b.t.tn - a.t.tn);
}
function renderCrmList() {
  const box = $('#crmList'); if (!box) return;
  const list = crmTampil();
  S.crmSel = S.crmSel.filter(x => list.some(k => k.kode === x));
  box.innerHTML = list.length ? '<div class="grid g3">' + list.map(crmKartu).join('') + '</div>' : '<div class="card">' + emptyBox('bi-emoji-smile', 'Tidak ada kavling pada filter ini.') + '</div>';
  crmUpdSel();
}
function crmKartu(k) {
  const s = crmStatus(k), c = crmKontak(k.kode) || {}, f = crmFu(k.kode)[0], L = CRM_LBL[s];
  const wa = noWaKav(k);
  const janji = c.janji_tanggal ? '<span class="pill ' + (c.janji_tanggal < S.st.now && k.t.tb > 0 ? 'berat' : 'tunggu') + '"><i class="bi bi-calendar-event"></i>Janji ' + tgl(c.janji_tanggal) + '</span>' : '';
  return '<div class="lcard" style="margin:0" data-k="' + k.kode + '">' +
    '<div class="row nowrap" style="gap:10px"><input type="checkbox" class="cb crmCb" style="width:20px;height:20px;accent-color:var(--primary)" value="' + k.kode + '"' + (S.crmSel.includes(k.kode) ? ' checked' : '') + ' onchange="crmToggle(\'' + k.kode + '\',this.checked)"><span class="code">' + k.kode + '</span><b class="grow ellipsis" style="font-family:var(--font-h)">' + esc(k.nama) + '</b><span class="pill ' + L[1] + '"><i class="bi ' + L[2] + '"></i>' + L[0] + '</span></div>' +
    '<div class="row between"><span class="small muted">Tunggakan</span><b class="' + (k.t.tb ? 'c-berat' : 'c-lunas') + '">' + (k.t.tb ? rp(k.t.tn) + ' · ' + k.t.tb + ' bln' : 'Lunas') + '</b></div>' +
    '<div class="small muted ellipsis">' + (f ? '<i class="bi ' + (FU_JENIS[f.jenis] || FU_JENIS.LAINNYA)[1] + '"></i> ' + tgl(f.tanggal) + ' · ' + esc(f.hasil) : '<i class="bi bi-dash-circle"></i> Belum pernah dihubungi') + '</div>' +
    '<div class="row">' + janji + (c.opt_out === 'Y' ? '<span class="pill belum"><i class="bi bi-bell-slash"></i>Opt-out</span>' : '') + (!wa ? '<span class="pill sedang"><i class="bi bi-telephone-x"></i>Tanpa no. WA</span>' : '') + (k.t.ker ? '<span class="pill teal">' + OPSI_KER[k.t.ker] + '</span>' : '') + '</div>' +
    '<div class="row nowrap" style="gap:6px;margin-top:auto"><button class="btn soft sm grow" onclick="crmWaSatu(\'' + k.kode + '\',this)"' + (wa && c.opt_out !== 'Y' ? '' : ' disabled') + '><i class="bi bi-whatsapp"></i> WA</button><button class="btn soft sm grow" onclick="formFollowUp(\'' + k.kode + '\')"><i class="bi bi-journal-plus"></i> Catat</button><button class="btn primary sm grow" onclick="detailCrm(\'' + k.kode + '\')"><i class="bi bi-person-lines-fill"></i> Detail</button></div></div>';
}
function crmToggle(kode, on) { S.crmSel = S.crmSel.filter(x => x !== kode); if (on) S.crmSel.push(kode); crmUpdSel(); }
function crmPilihSemua(on) { S.crmSel = on ? crmTampil().filter(k => k.t.tb > 0).map(k => k.kode) : []; $$('.crmCb').forEach(c => { c.checked = S.crmSel.includes(c.value); }); crmUpdSel(); }
function crmUpdSel() { const n = $('#crmSelN'); if (n) n.textContent = S.crmSel.length + ' dipilih'; }

/** Terapkan hasil tulis CRM ke state lokal (optimistis), lalu segarkan di latar. */
function crmTerap(kontak, fu) {
  const c = S.st.crm = S.st.crm || { kontak: [], fu: [] };
  if (kontak) { c.kontak = (c.kontak || []).filter(x => x.kode !== kontak.kode).concat([kontak]); }
  if (fu) c.fu = (c.fu || []).concat([fu]);
  if (S.page === 'penagihan') { if ((S.tab.penagihan || 'pipeline') === 'pipeline') renderCrmList(); else RENDER.penagihan(); }
  sst.set(KEY_ADMIN, S.st);
  refreshBg();
}

async function crmWaSatu(kode, btn) {
  const k = KV(kode);
  if (waAktif()) { await kirimPengingatMassal([kode], btn); return; }
  bukaWA(noWaKav(k), teksPengingat(kode));
  catatFuDiam(kode, 'WA', 'Pengingat dikirim manual via wa.me');
}
function catatFuDiam(kode, jenis, hasil) {
  call('crm.followup', { kode: kode, jenis: jenis, hasil: hasil }).then(d => crmTerap(d.kontak, d.fu)).catch(() => { });
}

async function kirimPengingatMassal(kodes, btn) {
  kodes = (kodes || []).slice();
  if (!kodes.length) return toast('Pilih minimal satu kavling', 'warn');
  if (waAktif()) {
    if (!(await konfirmasi('Kirim pengingat ke ' + kodes.length + ' kavling?', 'Pesan memakai template <b>TAGIHAN</b> berisi rincian tunggakan masing-masing, lalu dikirim bertahap oleh server (±5 menit, jeda antar pesan). Kavling tanpa nomor WA atau opt-out dilewati.', 'Masukkan ke Antrean'))) return;
    await busy(btn, async () => {
      const r = await callMsg('wa.kirim', { kodes: kodes, template: 'TAGIHAN' });
      toast(r.message, 'ok');
      S.crmSel = []; crmPilihSemua(false); refreshBg();
    });
    return;
  }
  // Mode manual: buka WhatsApp satu per satu dari daftar
  const list = kodes.map(KV).filter(Boolean);
  const m = modal({
    title: 'Kirim Pengingat Manual', sub: 'Gateway WA belum aktif — ketuk tiap baris untuk membuka WhatsApp', icon: 'bi-whatsapp', iconBg: '#16a34a', size: 'lg',
    body: '<div class="notice small mb-3"><i class="bi bi-info-circle c-teal"></i><span class="grow">Setiap pesan berisi rincian tunggakan kavling tersebut. Status follow-up dicatat otomatis setelah WhatsApp dibuka.</span></div><div class="stack" style="gap:8px">' +
      list.map(k => { const no = noWaKav(k); return '<div class="row between lcard" style="margin:0" id="mw-' + k.kode + '"><div class="grow"><span class="code">' + k.kode + '</span> <b>' + esc(k.nama) + '</b><div class="small muted">' + (no ? esc(no) : '<span class="c-berat">No. WA belum tercatat</span>') + ' · ' + rp(k.t.tn) + '</div></div><button class="btn primary sm" ' + (no ? '' : 'disabled') + ' onclick="crmWaManual(\'' + k.kode + '\')"><i class="bi bi-whatsapp"></i> Buka</button></div>'; }).join('') + '</div>',
    foot: '<button class="btn ghost" data-close>Tutup</button>'
  });
  return m;
}
function crmWaManual(kode) {
  const k = KV(kode);
  bukaWA(noWaKav(k), teksPengingat(kode));
  const el = $('#mw-' + kode); if (el) { el.style.opacity = '.55'; const b = $('button', el); if (b) b.innerHTML = '<i class="bi bi-check2"></i> Dibuka'; }
  catatFuDiam(kode, 'WA', 'Pengingat dikirim manual via wa.me');
}

function formFollowUp(kode) {
  const k = KV(kode); if (!k) return;
  const m = modal({
    title: 'Catat Follow-up ' + kode, sub: esc(k.nama) + ' · tunggakan ' + rp(k.t.tn), icon: 'bi-journal-plus',
    body: '<div class="form-grid two"><div class="field"><label class="req">Jenis</label><select class="sel" id="fuJ">' + Object.keys(FU_JENIS).map(j => '<option value="' + j + '">' + FU_JENIS[j][0] + '</option>').join('') + '</select></div>' +
      '<div class="field"><label>Ubah Status <span class="hint">opsional</span></label><select class="sel" id="fuS"><option value="">Otomatis</option>' + Object.keys(CRM_LBL).map(s => '<option value="' + s + '">' + CRM_LBL[s][0] + '</option>').join('') + '</select></div>' +
      '<div class="field span2"><label class="req">Hasil / Catatan</label><textarea class="ta" id="fuH" placeholder="Contoh: dibalas, janji transfer tanggal 30 setelah gajian"></textarea></div>' +
      '<div class="field"><label>Janji Bayar Tanggal</label><input type="date" class="inp" id="fuJt" min="' + S.st.now + '"></div>' +
      '<div class="field"><label>Jadwal Follow-up Berikutnya</label><input type="date" class="inp" id="fuN" min="' + S.st.now + '"></div></div>' +
      '<div class="chips mt-3">' + ['Tidak diangkat', 'Sudah dibaca, belum dibalas', 'Janji bayar akhir bulan', 'Minta keringanan', 'Nomor tidak aktif'].map(t => '<button class="chip" onclick="$(\'#fuH\').value=\'' + t + '\'">' + t + '</button>').join('') + '</div>',
    foot: '<button class="btn ghost" data-close>Batal</button><button class="btn primary" id="fuOk"><i class="bi bi-save"></i> Simpan Follow-up</button>'
  });
  $('#fuOk', m.el).onclick = e => busy(e.currentTarget, async () => {
    const hasil = $('#fuH', m.el).value.trim();
    if (!hasil) return toast('Isi hasil follow-up', 'warn');
    const r = await callMsg('crm.followup', { kode: kode, jenis: $('#fuJ', m.el).value, hasil: hasil, janji_tanggal: $('#fuJt', m.el).value, jadwal_berikutnya: $('#fuN', m.el).value, status: $('#fuS', m.el).value });
    m.close(); toast(r.message, 'ok'); crmTerap(r.data.kontak, r.data.fu);
  });
}

function detailCrm(kode) {
  const k = KV(kode); if (!k) return;
  const c = crmKontak(kode) || {}, s = crmStatus(k);
  const fu = crmFu(kode);
  const waLog = ((S.st.wa && S.st.wa.antrean) || []).filter(w => w.kode === kode);
  const per = urutBelum(k).filter(p => ['T', 'P'].includes(k.t.st[p][0]));
  const tl = fu.map(f => ({ t: f.dibuat, h: '<div class="it"><span class="n"><i class="bi ' + (FU_JENIS[f.jenis] || FU_JENIS.LAINNYA)[1] + '" style="font-size:12px"></i></span><div><b>' + (FU_JENIS[f.jenis] || FU_JENIS.LAINNYA)[0] + ' · ' + tgl(f.dibuat, true) + '</b><p>' + esc(f.hasil) + (f.janji_tanggal ? ' · <b>janji ' + tgl(f.janji_tanggal) + '</b>' : '') + (f.jadwal_berikutnya ? ' · follow-up ' + tgl(f.jadwal_berikutnya) : '') + ' · ' + esc(f.pic) + '</p></div></div>' }))
    .concat(waLog.map(w => ({ t: w.dibuat, h: '<div class="it"><span class="n" style="background:#16a34a"><i class="bi bi-whatsapp" style="font-size:12px"></i></span><div><b>WA ' + esc(w.template) + ' · ' + tgl(w.dibuat, true) + ' <span class="pill ' + (WA_ST[w.status] || WA_ST.PENDING)[1] + '">' + (WA_ST[w.status] || WA_ST.PENDING)[0] + '</span></b><p>' + esc(String(w.pesan).slice(0, 140)) + '…</p></div></div>' })))
    .sort((a, b) => (a.t < b.t ? 1 : -1));
  const m = modal({
    title: 'Penagihan ' + kode, sub: esc(k.nama) + ' · ' + KONDISI[k.kond] + ' · tarif ' + rp(k.t.tarif), icon: 'bi-person-lines-fill', size: 'lg',
    body: '<div class="grid g3 mb-4" style="gap:10px"><div class="stat-mini bad"><small>Tunggakan</small><b>' + rp(k.t.tn) + '</b><span>' + k.t.tb + ' bulan</span></div><div class="stat-mini"><small>Status</small><b>' + CRM_LBL[s][0] + '</b><span>' + (c.diubah ? 'diubah ' + tgl(c.diubah) : 'belum ada catatan') + '</span></div><div class="stat-mini"><small>Lunas s.d.</small><b>' + (k.t.ll ? bln(k.t.ll) : '-') + '</b><span>' + (k.t.lp ? 'bayar terakhir ' + tgl(k.t.lp) : 'belum ada pembayaran') + '</span></div></div>' +
      (per.length ? '<div class="small muted mb-3"><b>Periode tertunggak:</b> ' + per.map(p => bln(p, true)).join(', ') + '</div>' : '') +
      '<div class="split s-even"><div class="stack"><div class="card flat" style="background:var(--card-3)"><h3 style="font-size:15px" class="mb-3"><i class="bi bi-sliders"></i> Data Penagihan</h3><div class="form-grid two">' +
      '<div class="field"><label>Status Pipeline</label><select class="sel" id="cmS">' + Object.keys(CRM_LBL).map(x => '<option value="' + x + '"' + (x === (c.status || s) ? ' selected' : '') + '>' + CRM_LBL[x][0] + '</option>').join('') + '</select></div>' +
      '<div class="field"><label>PIC</label><input class="inp" id="cmP" value="' + esc(c.pic || '') + '" placeholder="Nama petugas"></div>' +
      '<div class="field"><label>No. WA Alternatif</label><input class="inp" id="cmW" inputmode="tel" value="' + esc(c.no_wa_alt || '') + '" placeholder="' + esc(k.wa || '08…') + '"></div>' +
      '<div class="field"><label>Janji Bayar</label><input type="date" class="inp" id="cmJ" value="' + esc(c.janji_tanggal || '') + '"></div>' +
      '<div class="field span2"><label>Catatan</label><textarea class="ta" id="cmC" style="min-height:70px">' + esc(c.catatan || '') + '</textarea></div>' +
      '<label class="check span2"><input type="checkbox" id="cmO"' + (c.opt_out === 'Y' ? ' checked' : '') + '><span>Opt-out: jangan kirim WA otomatis / broadcast ke kavling ini</span></label></div>' +
      '<button class="btn primary block mt-3" id="cmOk"><i class="bi bi-save"></i> Simpan Data Penagihan</button></div>' +
      '<div class="grid g2" style="gap:8px"><button class="btn soft" onclick="crmWaSatu(\'' + kode + '\',this)"' + (noWaKav(k) && c.opt_out !== 'Y' ? '' : ' disabled') + '><i class="bi bi-whatsapp"></i> ' + (waAktif() ? 'Antre Pengingat' : 'Buka WhatsApp') + '</button><button class="btn soft" onclick="formFollowUp(\'' + kode + '\')"><i class="bi bi-journal-plus"></i> Catat Follow-up</button>' +
      (k.t.tb ? '<button class="btn soft" onclick="buatSuratSP(\'' + kode + '\',this)"><i class="bi bi-envelope-paper"></i> Buat Surat Peringatan</button>' : '') + '<button class="btn soft" onclick="S.kavSel=\'' + kode + '\';go(\'status\');$$(\'.modal-back\').forEach(x=>x.remove())"><i class="bi bi-house-check"></i> Lihat Status Kavling</button></div></div>' +
      '<div class="card flat"><h3 style="font-size:15px" class="mb-3"><i class="bi bi-clock-history"></i> Riwayat Penagihan</h3>' + (tl.length ? '<div class="tl">' + tl.slice(0, 40).map(x => x.h).join('') + '</div>' : emptyBox('bi-chat', 'Belum ada follow-up.')) + '</div></div>',
    foot: '<button class="btn ghost" data-close>Tutup</button>'
  });
  $('#cmOk', m.el).onclick = e => busy(e.currentTarget, async () => {
    const r = await callMsg('crm.simpan', { kode: kode, status: $('#cmS', m.el).value, pic: $('#cmP', m.el).value, no_wa_alt: $('#cmW', m.el).value, janji_tanggal: $('#cmJ', m.el).value, catatan: $('#cmC', m.el).value, opt_out: $('#cmO', m.el).checked ? 'Y' : 'N' });
    m.close(); toast(r.message, 'ok'); crmTerap(r.data, null);
  });
}

// ── Tab: Notifikasi WA (gateway, otomatisasi, antrean) ──
function tabNotifWA() {
  const wa = S.st.wa || {}, cf = S.st.cfgFull || {}, rk = wa.ringkas || {};
  const antre = wa.antrean || [];
  let h = '<div class="split"><div class="stack">' +
    '<div class="card"><div class="card-h"><h3><i class="bi bi-list-check c-primary"></i>Antrean Pesan</h3><div class="row">' +
    (rk.FAILED ? '<button class="btn soft sm" onclick="waUlang(this)"><i class="bi bi-arrow-repeat"></i> Kirim ulang ' + rk.FAILED + ' gagal</button>' : '') +
    (rk.PENDING ? '<button class="btn danger sm" onclick="waBatalPending(this)"><i class="bi bi-x-circle"></i> Batalkan menunggu</button>' : '') + '</div></div>' +
    '<div class="row mb-3">' + Object.keys(WA_ST).map(s => '<span class="pill ' + WA_ST[s][1] + '">' + WA_ST[s][0] + ' ' + (rk[s] || 0) + '</span>').join('') + '</div>' +
    (antre.length ? '<div class="tbl-wrap" style="max-height:480px"><table class="tbl"><thead><tr><th>Waktu</th><th>Kavling</th><th>Template</th><th>Status</th><th>Keterangan</th></tr></thead><tbody>' +
      antre.map(w => '<tr><td class="small" style="white-space:nowrap">' + tgl(w.dibuat, true) + '</td><td><b>' + esc(w.kode || '-') + '</b><div class="xs muted">' + esc(w.no_wa) + '</div></td><td class="small">' + esc(w.template) + '</td><td><span class="pill ' + (WA_ST[w.status] || WA_ST.PENDING)[1] + '">' + (WA_ST[w.status] || WA_ST.PENDING)[0] + '</span>' + (num(w.percobaan) > 1 ? '<div class="xs muted">' + w.percobaan + '× coba</div>' : '') + '</td><td class="xs muted" style="max-width:240px;word-break:break-word">' + esc(w.error || (w.dikirim ? 'terkirim ' + tgl(w.dikirim, true) : '')) + '</td></tr>').join('') + '</tbody></table></div>'
      : emptyBox('bi-inbox', waAktif() ? 'Belum ada pesan di antrean.' : 'Antrean kosong — gateway belum aktif.')) + '</div></div>' +
    '<div class="stack"><div class="card"><div class="card-h"><h3><i class="bi bi-broadcast c-primary"></i>Gateway WhatsApp</h3><span class="pill ' + (waAktif() ? 'lunas' : 'belum') + '">' + (waAktif() ? 'Aktif · ' + esc(wa.provider) : 'Nonaktif') + '</span></div>' +
    (waAktif() ? '<p class="small muted">Pesan otomatis dan pengingat dikirim server lewat antrean tiap ±5 menit (maks. 15 pesan per putaran, jeda antar pesan, 3× percobaan).</p>' + (isBend() ? '<button class="btn soft block mt-3" onclick="waUji(this)"><i class="bi bi-send-check"></i> Kirim Pesan Uji ke WA Bendahara</button>' : '')
      : '<p class="small muted">Saat ini pengingat dikirim manual lewat tautan <b>wa.me</b> (seperti versi lama). Untuk mengaktifkan kirim otomatis, pemilik proyek Apps Script mengisi <b>Script Properties</b>:</p><div class="card flat mt-2" style="background:var(--card-3);font-family:monospace;font-size:12.5px">WA_PROVIDER = fonnte<br>WA_TOKEN = (token perangkat dari dashboard Fonnte)</div><p class="xs muted mt-2">Token tidak pernah dikirim ke browser.</p>') + '</div>' +
    '<div class="card"><div class="card-h"><h3><i class="bi bi-magic c-primary"></i>Notifikasi Otomatis</h3></div><div class="stack" style="gap:10px">' +
    WA_AUTO.map(a => '<label class="check"><input type="checkbox" data-wa="' + a[0] + '"' + (cf[a[0]] !== 'N' ? ' checked' : '') + (isBend() ? '' : ' disabled') + '><span>' + a[1] + '</span></label>').join('') +
    '</div>' + (isBend() ? '<button class="btn primary block mt-3" onclick="simpanWaAuto(this)"><i class="bi bi-save"></i> Simpan</button>' : '<p class="xs muted mt-2">Hanya bendahara yang dapat mengubah.</p>') +
    '<p class="xs muted mt-2">Berlaku hanya bila gateway aktif. Nomor WA bendahara diatur di menu Pengaturan.</p></div></div></div>';
  $('#pgnBody').innerHTML = h;
}
async function simpanWaAuto(btn) {
  const d = {}; $$('[data-wa]').forEach(i => { d[i.dataset.wa] = i.checked ? 'Y' : 'N'; });
  await busy(btn, async () => { const r = await callMsg('cfg.simpan', d); toast(r.message, 'ok'); Object.assign(S.st.cfgFull || (S.st.cfgFull = {}), d); refreshBg(); });
}
async function waUlang(btn) { await busy(btn, async () => { const r = await callMsg('wa.antrean.ulang', {}); toast(r.message, 'ok'); refreshBg(); }); }
async function waBatalPending(btn) {
  const ids = ((S.st.wa && S.st.wa.antrean) || []).filter(w => w.status === 'PENDING').map(w => w.id);
  if (!(await konfirmasi('Batalkan ' + ids.length + ' pesan yang menunggu?', 'Pesan yang belum terkirim tidak akan dikirim.', 'Batalkan', true))) return;
  await busy(btn, async () => { const r = await callMsg('wa.antrean.ulang', { ids: ids, batal: true }); toast(r.message, 'ok'); refreshBg(); });
}
async function waUji(btn) { await busy(btn, async () => { const r = await callMsg('wa.uji', {}); toast(r.message, 'ok'); }); }

// ── Tab: Template pesan ──
function tabTemplateWA() {
  const tpl = (S.st.wa && S.st.wa.tpl) || [];
  const ph = '{{nama}} {{kode}} {{rincian}} {{nominal}} {{bulan}} {{rekening}} {{link}} {{paguyuban}}';
  let h = '<div class="notice small mb-3"><i class="bi bi-braces c-teal"></i><span class="grow">Placeholder yang bisa dipakai: <span class="mono">' + ph + '</span>, serta {{no_tt}} {{link_tt}} {{alasan}} {{nomor}} {{status}} {{catatan}} untuk template peristiwa.</span></div><div class="grid g2">' +
    tpl.map(t => '<div class="card"><div class="card-h"><div><h3 style="font-size:15px">' + esc(t.judul || t.kode) + '</h3><p class="mono">' + esc(t.kode) + '</p></div><span class="pill ' + (t.aktif === 'N' ? 'belum' : 'lunas') + '">' + (t.aktif === 'N' ? 'Nonaktif' : 'Aktif') + '</span></div>' +
      '<div class="card flat" style="background:var(--card-3);white-space:pre-wrap;font-size:12.5px;max-height:180px;overflow:auto">' + esc(t.isi) + '</div>' +
      (isBend() ? '<button class="btn soft sm mt-3" onclick="editTemplateWA(\'' + t.kode + '\')"><i class="bi bi-pencil"></i> Ubah</button>' : '') + '</div>').join('') + '</div>';
  $('#pgnBody').innerHTML = h;
}
function editTemplateWA(kode) {
  const t = ((S.st.wa && S.st.wa.tpl) || []).find(x => x.kode === kode); if (!t) return;
  const contoh = { nama: 'Bapak Budi', kode: 'J10-19', rincian: '• Oktober 2026: Rp 245.000\n• November 2026: Rp 245.000', nominal: 'Rp 490.000', bulan: 2, rekening: 'BCA 3251861704 a.n. Yulius Hamdan', link: urlPublik() + '/?kav=J10-19', paguyuban: S.st.cfg.nama_paguyuban, no_tt: 'TT/IPL/2026/0104', link_tt: urlPublik() + '/?tt=TT-IPL-2026-0104', alasan: 'bukti tidak terbaca', nomor: 'REG-KER/2026/11-001', status: 'DISETUJUI', catatan: '', pembayar: 'Budi', id: 'PAY-2611-0001', link_admin: urlPublik() + '/#/validasi', tanggal: S.st.now, daftar: '• J10-19 janji bayar hari ini', antrean: 3 };
  const render = s => String(s).replace(/{{\s*(\w+)\s*}}/g, (_, k) => contoh[k] !== undefined ? contoh[k] : '');
  const m = modal({
    title: 'Ubah Template ' + kode, sub: esc(t.judul), icon: 'bi-chat-square-text', size: 'lg',
    body: '<div class="split s-even"><div class="stack"><div class="field"><label>Judul</label><input class="inp" id="tpJ" value="' + esc(t.judul) + '"></div><div class="field"><label class="req">Isi Pesan</label><textarea class="ta" id="tpI" style="min-height:240px">' + esc(t.isi) + '</textarea></div><label class="check"><input type="checkbox" id="tpA"' + (t.aktif === 'N' ? '' : ' checked') + '><span>Template aktif</span></label></div>' +
      '<div><div class="xs bold muted mb-2" style="letter-spacing:.06em">PRATINJAU</div><div class="card flat" id="tpP" style="background:#e7fcd9;color:#0f172a;white-space:pre-wrap;font-size:13px;border-radius:14px"></div></div></div>',
    foot: '<button class="btn ghost" data-close>Batal</button><button class="btn primary" id="tpOk"><i class="bi bi-save"></i> Simpan Template</button>'
  });
  const upd = () => { $('#tpP', m.el).textContent = render($('#tpI', m.el).value); };
  $('#tpI', m.el).oninput = upd; upd();
  $('#tpOk', m.el).onclick = e => busy(e.currentTarget, async () => {
    const r = await callMsg('wa.template.simpan', { kode: kode, judul: $('#tpJ', m.el).value, isi: $('#tpI', m.el).value, aktif: $('#tpA', m.el).checked });
    m.close(); toast(r.message, 'ok');
    Object.assign(t, r.data); RENDER.penagihan(); refreshBg();
  });
}

// ════════════════════════════════════════════════════════════
// BAGIAN 17: PWA — service worker, pasang ke layar utama, pembaruan versi
// ════════════════════════════════════════════════════════════
let INSTALL_EVT = null;
function pasangPWA() {
  const bisa = 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1');
  if (bisa) {
    navigator.serviceWorker.register('./sw.js').then(reg => {
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        if (w) w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) tawarkanPembaruan(w); });
      });
    }).catch(() => { /* SW gagal tidak fatal */ });
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded && S.updateDiminta) { reloaded = true; location.reload(); } });
  }
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); INSTALL_EVT = e; const b = $('#btnInstall'); if (b) b.classList.remove('hidden'); });
  window.addEventListener('appinstalled', () => { INSTALL_EVT = null; const b = $('#btnInstall'); if (b) b.classList.add('hidden'); toast('Aplikasi terpasang di layar utama', 'ok'); });
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) && !window.navigator.standalone;
  if (ios && !ls.get('ipl_ios_hint', false)) { const b = $('#btnInstall'); if (b) b.classList.remove('hidden'); }
}
async function pasangAplikasi() {
  if (INSTALL_EVT) {
    INSTALL_EVT.prompt();
    try { await INSTALL_EVT.userChoice; } catch (e) { /* abaikan */ }
    INSTALL_EVT = null; $('#btnInstall').classList.add('hidden');
    return;
  }
  ls.set('ipl_ios_hint', true);
  modal({ title: 'Pasang ke Layar Utama', icon: 'bi-phone', size: 'sm', body: '<ol class="small" style="padding-left:18px;line-height:1.9"><li>Ketuk tombol <b>Bagikan</b> <i class="bi bi-box-arrow-up"></i> di Safari.</li><li>Pilih <b>Tambah ke Layar Utama</b>.</li><li>Ketuk <b>Tambah</b>. Aplikasi IPL muncul seperti aplikasi biasa.</li></ol>', foot: '<button class="btn primary" data-close>Mengerti</button>' });
}
function tawarkanPembaruan(w) {
  const t = document.createElement('div');
  t.className = 'toast info';
  t.innerHTML = '<i class="bi bi-arrow-repeat c-teal"></i><div class="grow"><b>Versi baru tersedia</b>Muat ulang untuk memakai pembaruan aplikasi.</div><button class="btn primary sm">Muat ulang</button>';
  $('button', t).onclick = () => { S.updateDiminta = true; w.postMessage('SKIP_WAITING'); t.remove(); };
  $('#toasts').appendChild(t);
}

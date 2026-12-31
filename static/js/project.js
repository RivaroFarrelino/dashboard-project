const $ = id => document.getElementById(id);
const PANAH = '<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>';
const STATUS_PSI = {
  AKTIF: ['Tagihan', 'b-green'],
  POTONG_DP: ['Potong DP', 'b-amber'],
  VOID: ['Batal', 'b-red'],
  REALISASI_DP: ['Realisasi DP', 'b-gray'],
  TANPA_LEDGER: ['Tanpa ledger', 'b-gray'],
  CEK: ['Perlu cek', 'b-amber']
};
const DIHITUNG = ['AKTIF', 'POTONG_DP'];

const state = { kode: null, so: [], dokumen: null };

function tampilPesan(teksPesan) {
  const el = $('pesan');
  el.textContent = teksPesan;
  el.hidden = !teksPesan;
}

const KUNCI_TERAKHIR = `project_terakhir_${document.body.dataset.brand || ''}`;

function bacaTerakhir() {
  try {
    const v = JSON.parse(localStorage.getItem(KUNCI_TERAKHIR) || '[]');
    return Array.isArray(v) ? v : [];
  } catch (e) {
    return [];
  }
}

function simpanTerakhir(p) {
  try {
    const list = [p, ...bacaTerakhir().filter(x => x.kode !== p.kode)].slice(0, 5);
    localStorage.setItem(KUNCI_TERAKHIR, JSON.stringify(list));
  } catch (e) {
    return;
  }
}

function sorot(teksAsli, q) {
  const t = String(teksAsli ?? '');
  if (!t) return STRIP;
  if (!q) return esc(t);
  const i = t.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return esc(t);
  return `${esc(t.slice(0, i))}<mark>${esc(t.slice(i, i + q.length))}</mark>${esc(t.slice(i + q.length))}`;
}

function setupCari() {
  const input = $('cari-project');
  const list = $('hasil-cari');
  let timer = null;
  let urut = 0;
  let pilihan = [];
  let bagian = [];
  let aktif = -1;
  let q = '';

  const tutup = () => { list.hidden = true; aktif = -1; };

  const render = () => {
    pilihan = bagian.flatMap(b => b.items);
    if (!pilihan.length) {
      list.innerHTML = `<div class="search-kosong">${q ? `Tidak ada project yang cocok dengan “${esc(q)}”` : 'Ketik untuk mencari project'}</div>`;
      list.hidden = false;
      return;
    }
    let i = 0;
    list.innerHTML = bagian.filter(b => b.items.length).map(b => `
      ${b.items.map(p => {
        const idx = i++;
        const soCocok = p.so_cocok ? `<span class="badge b-blue">${sorot(noDok(p.so_cocok), q)}</span>` : '';
        return `
          <div class="search-item ${idx === aktif ? 'aktif' : ''}" data-i="${idx}" role="option">
            <div class="search-utama"><b>${sorot(p.kode, q)}</b><span>${sorot(p.nama, q)}</span>${soCocok}</div>
            <div class="small muted">${sorot(p.customer, q)}${p.jml_so ? ` · ${p.jml_so} SO` : ''}</div>
          </div>`;
      }).join('')}`).join('');
    list.hidden = false;
    const el = list.querySelector('.search-item.aktif');
    if (el) el.scrollIntoView({ block: 'nearest' });
  };

  const cari = async kata => {
    const no = ++urut;
    q = kata;
    try {
      const data = await ambilJson(`/api/projects?q=${encodeURIComponent(kata)}`);
      if (no !== urut) return;
      aktif = kata ? 0 : -1;
      const terakhir = kata ? [] : bacaTerakhir();
      const sudah = new Set(terakhir.map(p => p.kode));
      bagian = [{ items: [...terakhir, ...data.filter(p => !sudah.has(p.kode)).slice(0, kata ? 30 : 8)] }];
      render();
    } catch (e) {
      if (no !== urut) return;
      list.innerHTML = `<div class="search-kosong">${esc(e.message)}</div>`;
      list.hidden = false;
    }
  };

  input.addEventListener('focus', () => cari(input.value.trim()));
  input.addEventListener('click', () => { if (list.hidden) cari(input.value.trim()); });

  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => cari(input.value.trim()), 200);
  });

  input.addEventListener('keydown', e => {
    if (e.key === 'Escape') { tutup(); input.blur(); return; }
    if (list.hidden || !pilihan.length) return;
    if (e.key === 'ArrowDown') { aktif = (aktif + 1) % pilihan.length; render(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { aktif = (aktif - 1 + pilihan.length) % pilihan.length; render(); e.preventDefault(); }
    else if (e.key === 'Enter') { const p = pilihan[aktif < 0 ? 0 : aktif]; if (p) pilih(p); e.preventDefault(); }
  });

  list.addEventListener('mousedown', e => {
    const item = e.target.closest('[data-i]');
    if (item) pilih(pilihan[Number(item.dataset.i)]);
    e.preventDefault();
  });

  input.addEventListener('blur', () => setTimeout(tutup, 120));

  document.addEventListener('keydown', e => {
    const ketik = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName);
    if ((e.key === '/' && !ketik) || (e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey))) {
      e.preventDefault();
      ($('project-view').hidden ? $('f-q') : input).focus();
    }
  });

  function pilih(p) {
    simpanTerakhir({ kode: p.kode, nama: p.nama, customer: p.customer, jml_so: p.jml_so });
    tutup();
    input.value = '';
    input.blur();
    history.pushState({ kode: p.kode }, '', `/project?kode=${encodeURIComponent(p.kode)}`);
    daftar.dariDaftar = false;
    muatProject(p.kode);
  }
}

const KUNCI_POSISI = `project_posisi_${document.body.dataset.brand || ''}`;

function simpanPosisi() {
  try { sessionStorage.setItem(KUNCI_POSISI, location.search); } catch (e) { return; }
}

function pulihkanPosisi() {
  if (location.search) return;
  try {
    const qs = sessionStorage.getItem(KUNCI_POSISI);
    if (qs && qs.startsWith('?')) history.replaceState(null, '', `/project${qs}`);
  } catch (e) { return; }
}

async function muatProject(kode) {
  state.kode = kode;
  simpanPosisi();
  tampilPesan('');
  tampilMode('detail');
  $('tbl-so').innerHTML = '<tbody><tr><td class="loading">Memuat data project…</td></tr></tbody>';
  try {
    const data = await ambilJson(`/api/project/${encodeURIComponent(kode)}`);
    if (state.kode !== kode) return;
    state.so = data.so;
    renderHeader(data.header);
    renderSo(data.so, data.header);
  } catch (e) {
    if (state.kode !== kode) return;
    $('project-view').hidden = true;
    tampilPesan(e.message);
  }
}

function tampilMode(mode) {
  $('daftar-view').hidden = mode !== 'daftar';
  $('project-view').hidden = mode !== 'detail';
  $('cari-wrap').hidden = mode !== 'detail';
  $('btn-kembali').hidden = mode !== 'detail';
}

const FILTER = ['q', 'sales', 'status', 'bayar', 'produksi', 'kirim', 'tahun', 'bulan'];
const PILIHAN = {
  status: { belum: 'Belum', progress: 'Progress', selesai: 'Selesai' },
  bayar: { belum: 'Belum bayar', dp: 'Sudah DP', lunas: 'Lunas' },
  produksi: { belum: 'Belum mulai', sebagian: 'Sebagian', selesai: 'Selesai' },
  kirim: { belum: 'Belum kirim', sebagian: 'Sebagian', selesai: 'Selesai' }
};
const JUDUL_PILIHAN = { status: 'Status', bayar: 'Bayar', produksi: 'Produksi', kirim: 'Kirim' };
const SALES_AWAL = 8;
const STATUS_PROJECT = ['Belum', 'Progress', 'Selesai'];
const statusProject = v => `<span class="st-proj st-${Number(v)}">${STATUS_PROJECT[Number(v)] || '–'}</span>`;
const KOLOM_DAFTAR = [
  ['kode', 'Kode Project'], ['nama', 'Nama Project'], ['customer', 'Customer'], ['sales', 'Sales'], ['status', 'Status'],
  ['jml_so', 'SO', 'num'], ['kontrak', 'Kontrak', 'num'], ['pct_paid', 'Paid', 'num'],
  ['pct_fg', 'FG Finish', 'num'], ['pct_ship', 'Shipment', 'num'], ['sisa_ots', 'Sisa OTS', 'num'],
  ['so_terakhir', 'SO Terakhir', 'num']
];
const daftar = {
  f: {}, draf: {}, urut: [{ k: 'so_terakhir', a: 'desc' }], halaman: 1, total: 0, ukuran: 50, no: 0,
  opsi: null, memuatOpsi: false, qs: '', salesSemua: false, noHitung: 0, timerHitung: null
};

function bacaFilterUrl(p) {
  FILTER.forEach(k => { daftar.f[k] = (p.get(k) || '').trim(); });
  if (!daftar.f.tahun) daftar.f.bulan = '';
  const arah = (p.get('arah') || '').split(',');
  const urut = (p.get('urut') || '').split(',')
    .map((k, i) => ({ k, a: arah[i] === 'asc' ? 'asc' : 'desc' }))
    .filter((u, i, l) => KOLOM_DAFTAR.some(c => c[0] === u.k) && l.findIndex(x => x.k === u.k) === i)
    .slice(0, URUT_MAKS);
  daftar.urut = urut.length ? urut : [{ k: 'so_terakhir', a: 'desc' }];
  daftar.halaman = Math.max(1, parseInt(p.get('halaman'), 10) || 1);
}

function qsFilter(f) {
  const p = new URLSearchParams();
  FILTER.forEach(k => { if (f[k]) p.set(k, f[k]); });
  return p;
}

function qsDaftar() {
  const p = qsFilter(daftar.f);
  if (!urutAwal()) setUrut(p);
  if (daftar.halaman > 1) p.set('halaman', daftar.halaman);
  return p.toString();
}

const URUT_MAKS = 3;
const TEKS_URUT = ['kode', 'nama', 'customer', 'sales', 'status'];
const arahAwal = k => TEKS_URUT.includes(k) ? 'asc' : 'desc';
const urutAwal = () => daftar.urut.length === 1 && daftar.urut[0].k === 'so_terakhir' && daftar.urut[0].a === 'desc';

function setUrut(p) {
  p.set('urut', daftar.urut.map(u => u.k).join(','));
  p.set('arah', daftar.urut.map(u => u.a).join(','));
}

function ubahUrut(k, tambah) {
  const i = daftar.urut.findIndex(u => u.k === k);
  if (tambah) {
    if (i >= 0) daftar.urut[i].a = daftar.urut[i].a === 'asc' ? 'desc' : 'asc';
    else daftar.urut = [...daftar.urut, { k, a: arahAwal(k) }].slice(-URUT_MAKS);
  } else if (daftar.urut.length === 1 && i === 0) {
    daftar.urut[0].a = daftar.urut[0].a === 'asc' ? 'desc' : 'asc';
  } else {
    daftar.urut = [{ k, a: arahAwal(k) }];
  }
}

function labelPeriode(f) {
  if (!f.tahun) return '';
  return f.bulan ? `${NAMA_BULAN[Number(f.bulan) - 1] || f.bulan} ${f.tahun}` : f.tahun;
}

function jumlahFilter(f) {
  return ['sales', 'status', 'bayar', 'produksi', 'kirim', 'tahun'].filter(k => f[k]).length;
}

const IKON_X = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>';

function isiFilterUi() {
  const f = daftar.f;
  if (document.activeElement !== $('f-q')) $('f-q').value = f.q;
  const n = jumlahFilter(f);
  $('f-n').textContent = n;
  $('f-n').hidden = !n;
  $('btn-filter').classList.toggle('ada', n > 0);
  const pil = [];
  if (f.tahun) pil.push(['tahun', labelPeriode(f)]);
  ['status', 'bayar', 'produksi', 'kirim'].forEach(k => {
    if (f[k]) pil.push([k, k === 'bayar' ? (PILIHAN[k][f[k]] || f[k]) : `${JUDUL_PILIHAN[k]}: ${(PILIHAN[k][f[k]] || f[k]).toLowerCase()}`]);
  });
  if (f.sales) pil.push(['sales', f.sales]);
  $('f-aktif').innerHTML = pil.map(([k, label]) =>
    `<button type="button" class="pil-aktif" data-hapus="${k}" aria-label="Hapus filter ${esc(label)}">${esc(label)}${IKON_X}</button>`
  ).join('') + (pil.length ? '<button type="button" class="link-hapus" data-hapus="semua">Hapus semua</button>' : '');
  $('f-aktif').hidden = !pil.length;
}

async function muatOpsi() {
  if (daftar.opsi || daftar.memuatOpsi) return;
  daftar.memuatOpsi = true;
  try {
    daftar.opsi = await ambilJson('/api/projects/opsi');
    if (!$('laci').hidden) renderLaci();
  } catch (e) {
    daftar.opsi = null;
  } finally {
    daftar.memuatOpsi = false;
  }
}

function terapkanFilter(ganti = true) {
  if (ganti) daftar.halaman = 1;
  const qs = qsDaftar();
  history.replaceState({ daftar: true }, '', qs ? `/project?${qs}` : '/project');
  muatDaftar();
}

async function muatDaftar() {
  const no = ++daftar.no;
  state.kode = null;
  simpanPosisi();
  daftar.qs = qsDaftar();
  tampilPesan('');
  tampilMode('daftar');
  isiFilterUi();
  muatOpsi();
  const tbl = $('tbl-daftar');
  if (!tbl.tHead) tbl.innerHTML = '<tbody><tr><td class="loading">Memuat daftar project…</td></tr></tbody>';
  tbl.classList.add('memuat');
  const p = new URLSearchParams(daftar.qs);
  setUrut(p);
  p.delete('halaman');
  $('btn-excel').href = `/api/projects/export?${p}`;
  p.set('halaman', daftar.halaman);
  try {
    const data = await ambilJson(`/api/projects/daftar?${p}`);
    if (no !== daftar.no) return;
    daftar.total = data.total;
    daftar.ukuran = data.ukuran;
    renderDaftar(data.rows);
  } catch (e) {
    if (no !== daftar.no) return;
    tbl.innerHTML = '';
    $('d-info').textContent = '';
    $('d-halaman').textContent = '';
    tampilPesan(e.message);
  } finally {
    if (no === daftar.no) tbl.classList.remove('memuat');
  }
}

function selPersen(v) {
  if (!ada(v)) return STRIP;
  const n = Math.max(0, Math.min(100, Number(v)));
  return `<span class="pct-sel"><span class="mini-bar${n >= 100 ? ' full' : ''}"><i style="width:${n}%"></i></span>${persen(v)}</span>`;
}

function renderDaftar(rows) {
  const head = KOLOM_DAFTAR.map(([k, label, kelas]) => {
    const i = daftar.urut.findIndex(u => u.k === k);
    const aktif = i >= 0;
    const panah = aktif ? (daftar.urut[i].a === 'asc' ? ' ↑' : ' ↓') : '';
    const ke = aktif && daftar.urut.length > 1 ? `<sup class="urut-ke">${i + 1}</sup>` : '';
    return `<th class="sortir${kelas ? ` ${kelas}` : ''}${aktif ? ' aktif' : ''}" data-urut="${k}">${label}${panah}${ke}</th>`;
  }).join('');
  const body = rows.length ? rows.map(r => `
    <tr class="baris-project" data-kode="${esc(r.kode)}" tabindex="0">
      <td><b>${esc(r.kode)}</b></td>
      <td class="wrap">${teks(r.nama)}</td>
      <td class="wrap">${teks(r.customer)}</td>
      <td class="wrap sales">${teks(r.sales)}</td>
      <td>${statusProject(r.status)}</td>
      <td class="num">${r.jml_so}</td>
      <td class="num">${angka(r.kontrak)}</td>
      <td class="num">${selPersen(r.pct_paid)}</td>
      <td class="num">${selPersen(r.pct_fg)}</td>
      <td class="num">${selPersen(r.pct_ship)}</td>
      <td class="num">${angka(r.sisa_ots)}</td>
      <td class="num">${tanggal(r.so_terakhir)}</td>
    </tr>`).join('') : `<tr><td colspan="${KOLOM_DAFTAR.length}" class="loading">Tidak ada project yang cocok</td></tr>`;
  $('tbl-daftar').innerHTML = `<thead><tr>${head}</tr></thead><tbody>${body}</tbody>`;
  const awal = daftar.total ? (daftar.halaman - 1) * daftar.ukuran + 1 : 0;
  const akhir = Math.min(daftar.total, daftar.halaman * daftar.ukuran);
  const nHal = Math.max(1, Math.ceil(daftar.total / daftar.ukuran));
  $('d-info').textContent = `${fmtAngka.format(daftar.total)} project`;
  $('d-halaman').textContent = daftar.total ? `${fmtAngka.format(awal)}–${fmtAngka.format(akhir)} dari ${fmtAngka.format(daftar.total)} · Halaman ${daftar.halaman}/${nHal}` : '';
  $('d-prev').disabled = daftar.halaman <= 1;
  $('d-next').disabled = daftar.halaman >= nHal;
}

function chip(nilai, label, aktif) {
  return `<button type="button" class="chip-f${aktif ? ' aktif' : ''}" data-v="${esc(nilai)}" aria-pressed="${aktif}">${esc(label)}</button>`;
}

function renderLaci() {
  const d = daftar.draf;
  ['status', 'bayar', 'produksi', 'kirim'].forEach(k => {
    $(`c-${k}`).innerHTML = Object.entries(PILIHAN[k]).map(([v, l]) => chip(v, l, d[k] === v)).join('');
  });
  const tahun = (daftar.opsi ? daftar.opsi.tahun.map(String) : []);
  if (d.tahun && !tahun.includes(d.tahun)) tahun.unshift(d.tahun);
  $('c-tahun').innerHTML = tahun.length ? tahun.map(t => chip(t, t, d.tahun === t)).join('') : '<span class="muted small">Memuat…</span>';
  $('c-bulan').hidden = !d.tahun;
  $('c-bulan').innerHTML = NAMA_BULAN.map((b, i) => chip(String(i + 1), b, d.bulan === String(i + 1))).join('');
  const sales = daftar.opsi ? [...daftar.opsi.sales] : [];
  if (d.sales && !sales.includes(d.sales)) sales.unshift(d.sales);
  let tampil = sales;
  if (!daftar.salesSemua && sales.length > SALES_AWAL) {
    tampil = sales.slice(0, SALES_AWAL);
    if (d.sales && !tampil.includes(d.sales)) tampil = [d.sales, ...tampil.slice(0, SALES_AWAL - 1)];
  }
  $('c-sales').innerHTML = sales.length ? tampil.map(s => chip(s, s, d.sales === s)).join('') : '<span class="muted small">Memuat…</span>';
  $('sales-lagi').hidden = sales.length <= SALES_AWAL;
  $('sales-lagi').textContent = daftar.salesSemua ? 'Lebih sedikit' : `Lihat semua (${sales.length})`;
  $('laci-hapus').disabled = !jumlahFilter(d);
}

function hitungDraf() {
  clearTimeout(daftar.timerHitung);
  const no = ++daftar.noHitung;
  $('laci-terap').classList.add('menghitung');
  daftar.timerHitung = setTimeout(async () => {
    const p = qsFilter(daftar.draf);
    p.set('hitung', '1');
    try {
      const data = await ambilJson(`/api/projects/daftar?${p}`);
      if (no !== daftar.noHitung) return;
      const n = data.total;
      $('laci-terap').textContent = n ? `Tampilkan ${fmtAngka.format(n)} project` : 'Tidak ada project';
      $('laci-terap').disabled = !n;
    } catch (e) {
      if (no !== daftar.noHitung) return;
      $('laci-terap').textContent = 'Tampilkan project';
      $('laci-terap').disabled = false;
    } finally {
      if (no === daftar.noHitung) $('laci-terap').classList.remove('menghitung');
    }
  }, 200);
}

function bukaLaci() {
  daftar.draf = { ...daftar.f };
  daftar.salesSemua = false;
  renderLaci();
  $('laci-terap').textContent = `Tampilkan ${fmtAngka.format(daftar.total)} project`;
  $('laci-terap').disabled = !daftar.total;
  const laci = $('laci');
  laci.hidden = false;
  laci.offsetHeight;
  laci.classList.add('buka');
  document.body.style.overflow = 'hidden';
  muatOpsi();
  $('laci-tutup').focus();
}

function tutupLaci() {
  const laci = $('laci');
  if (laci.hidden) return;
  laci.classList.remove('buka');
  document.body.style.overflow = '';
  setTimeout(() => { if (!laci.classList.contains('buka')) laci.hidden = true; }, 220);
  $('btn-filter').focus();
}

function ubahDraf(k, v) {
  const d = daftar.draf;
  d[k] = d[k] === v ? '' : v;
  if (k === 'tahun') d.bulan = '';
  renderLaci();
  hitungDraf();
}

function bukaDariDaftar(kode) {
  daftar.dariDaftar = true;
  history.pushState({ kode }, '', `/project?kode=${encodeURIComponent(kode)}`);
  window.scrollTo(0, 0);
  muatProject(kode);
}

function setupDaftar() {
  let timer = null;
  $('f-q').addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => { daftar.f.q = $('f-q').value.trim(); terapkanFilter(); }, 300);
  });
  $('btn-filter').addEventListener('click', bukaLaci);
  $('f-aktif').addEventListener('click', e => {
    const b = e.target.closest('[data-hapus]');
    if (!b) return;
    const k = b.dataset.hapus;
    if (k === 'semua') ['sales', 'status', 'bayar', 'produksi', 'kirim', 'tahun', 'bulan'].forEach(x => { daftar.f[x] = ''; });
    else { daftar.f[k] = ''; if (k === 'tahun') daftar.f.bulan = ''; }
    terapkanFilter();
  });
  $('laci').addEventListener('click', e => {
    if (e.target.closest('[data-tutup-laci]')) { tutupLaci(); return; }
    const c = e.target.closest('.chip-f');
    if (c) ubahDraf(c.parentElement.dataset.f, c.dataset.v);
  });
  $('sales-lagi').addEventListener('click', () => { daftar.salesSemua = !daftar.salesSemua; renderLaci(); });
  $('laci-hapus').addEventListener('click', () => {
    ['sales', 'status', 'bayar', 'produksi', 'kirim', 'tahun', 'bulan'].forEach(k => { daftar.draf[k] = ''; });
    renderLaci();
    hitungDraf();
  });
  $('laci-terap').addEventListener('click', () => {
    ['sales', 'status', 'bayar', 'produksi', 'kirim', 'tahun', 'bulan'].forEach(k => { daftar.f[k] = daftar.draf[k] || ''; });
    tutupLaci();
    terapkanFilter();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('laci').hidden) tutupLaci(); });
  $('d-prev').addEventListener('click', () => { daftar.halaman--; terapkanFilter(false); window.scrollTo(0, 0); });
  $('d-next').addEventListener('click', () => { daftar.halaman++; terapkanFilter(false); window.scrollTo(0, 0); });
  $('tbl-daftar').addEventListener('click', e => {
    const th = e.target.closest('th[data-urut]');
    if (th) {
      ubahUrut(th.dataset.urut, e.shiftKey);
      terapkanFilter();
      return;
    }
    const tr = e.target.closest('tr[data-kode]');
    if (tr) bukaDariDaftar(tr.dataset.kode);
  });
  $('tbl-daftar').addEventListener('mousedown', e => {
    if (e.shiftKey && e.target.closest('th[data-urut]')) e.preventDefault();
  });
  $('tbl-daftar').addEventListener('keydown', e => {
    const tr = e.target.closest('tr[data-kode]');
    if (tr && e.key === 'Enter') bukaDariDaftar(tr.dataset.kode);
  });
  $('btn-kembali').addEventListener('click', () => {
    if (history.state && history.state.kode && daftar.dariDaftar) { history.back(); return; }
    history.pushState({ daftar: true }, '', daftar.qs ? `/project?${daftar.qs}` : '/project');
    rute();
  });
}

function rute() {
  const p = new URLSearchParams(location.search);
  const kode = p.get('kode');
  if (kode) {
    if (state.kode !== kode) muatProject(kode);
    return;
  }
  bacaFilterUrl(p);
  muatDaftar();
}

const rupiah = v => ada(v) ? `Rp ${angka(v)}` : STRIP;

function renderHeader(h) {
  $('p-kode').textContent = h.kode;
  $('p-nama').textContent = h.nama || STRIP;
  $('p-customer').textContent = h.customer || STRIP;
  $('p-alamat').textContent = h.alamat || STRIP;
  $('p-jml-so').textContent = `${h.jml_so} SO · ${h.jml_closed} closed`;
  $('k-kontrak').innerHTML = rupiah(h.kontrak);
  $('k-kontrak').title = fmtAngka.format(h.kontrak);
  $('k-pi').innerHTML = rupiah(h.pi_created);
  $('k-pi-pct').textContent = `${persen(h.pct_pi)} dari kontrak`;
  $('k-paid').innerHTML = rupiah(h.paid);
  $('k-paid-pct').textContent = `${persen(h.pct_paid)} dari kontrak`;
  $('k-inv').innerHTML = rupiah(h.invoice_created);
  $('k-ots').innerHTML = `Sisa OTS ${rupiah(h.sisa_ots)}`;
  setBar('k-fg', h.pct_fg_finish);
  setBar('k-ship', h.pct_ship);
}

function setBar(id, v) {
  $(id).textContent = persen(v);
  const n = ada(v) ? Math.max(0, Math.min(100, Number(v))) : 0;
  $(`${id}-bar`).style.width = `${n}%`;
  $(`${id}-bar`).parentElement.classList.toggle('full', n >= 100);
}

function badgeSo(r) {
  const b = [];
  if (r.is_closed) b.push('<span class="badge b-green">Closed</span>');
  else if (r.status_bc) b.push(`<span class="badge b-blue">${esc(r.status_bc)}</span>`);
  if (r.hilang_di_bc) b.push('<span class="badge b-red">Hilang di BC</span>');
  return b.join(' ');
}

const desimal = v => ada(v) ? new Intl.NumberFormat('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v)) : STRIP;

function selOmzetSo(o) {
  if (!o) return `<td class="num">${STRIP}</td>`;
  const valas = ada(o.nilai_valas) ? ` title="${desimal(o.nilai_valas)}"` : '';
  return `<td class="num omzet-so"${valas}><div>${angka(o.nilai)}</div><div class="small muted">${bulan(o.bulan)}</div></td>`;
}

function renderSo(rows, h = {}) {
  const valas = h.ada_valas ? (rows.find(r => r.kontrak_valas !== undefined) || {}).currency_code || 'USD' : null;
  const nValas = valas ? 3 : 0;
  const nOmzet = Math.max(1, ...rows.map(r => r.omzet.length));
  const omzetHead = Array.from({ length: nOmzet }, (_, i) => `<th class="num">${labelOmzet(i)}</th>`).join('');
  const residential = $('merk').dataset.grup === 'RSD';
  const lihatKomisi = !residential && !document.body.classList.contains('peran-sales');
  const head = `
    <thead>
      <tr class="grp">
        <th class="g-so sticky" colspan="1"></th>
        <th class="g-so" colspan="${16 + nValas}">Sales Order</th>
        <th class="g-omzet" colspan="${nOmzet + 2}">Omzet</th>
        ${lihatKomisi ? '<th class="g-komisi" colspan="6">Komisi</th>' : ''}
        <th></th>
      </tr>
      <tr>
        <th class="sticky">Sales Order</th>
        <th>Status</th><th>Order Date</th><th>External Doc No</th><th>Company</th><th>TOP</th><th>Sales</th><th>Arsitek</th>
        <th>Kontraktor</th><th>PMSM</th><th>Currency</th>
        ${valas ? `<th class="num">Kurs</th><th class="num">Total Kontrak (${esc(valas)})</th><th class="num">Nilai SO (${esc(valas)})</th>` : ''}
        <th class="num">Total Kontrak</th><th class="num">Nilai SO</th>
        <th>Paid × Kontrak</th><th>FG Finish</th><th>Shipment</th><th>FG Tagih</th>
        <th class="sep">Tanggal</th>${omzetHead}<th class="num">Cash In</th>
        ${lihatKomisi ? `<th class="sep num">% Komisi Sales</th><th class="num">Nilai Komisi</th><th class="num">% Komisi Tim</th>
        <th class="num">Nilai Komisi Tim</th><th>Tanggal Terakhir Pelunasan</th><th>Bulan Komisi</th>` : ''}
        <th class="sep"></th>
      </tr>
    </thead>`;
  const body = rows.map(r => {
    const omzet = Array.from({ length: nOmzet }, (_, i) => selOmzetSo(r.omzet[i])).join('');
    const k = r.komisi || {};
    const kolomValas = !valas ? '' : r.kontrak_valas === undefined
      ? `<td class="num">${STRIP}</td><td class="num">${STRIP}</td><td class="num">${STRIP}</td>`
      : `<td class="num">${ada(r.kurs) ? fmtQty.format(r.kurs) : '<span class="badge b-amber">Kurs kosong</span>'}</td>
        <td class="num">${desimal(r.kontrak_valas)}</td><td class="num">${desimal(r.nilai_so_valas)}</td>`;
    return `
      <tr class="so-row" data-so="${esc(r.so_no)}">
        <td class="sticky"><span class="so-no">${PANAH}${esc(noDok(r.so_no))}</span></td>
        <td>${badgeSo(r)}</td>
        <td>${tanggal(r.order_date)}</td>
        <td>${teks(r.external_document_no)}</td>
        <td>${teks(r.company)}</td>
        <td>${teks(r.top)}</td>
        <td>${teks(r.sales)}</td>
        <td>${teks(r.arsitek)}</td>
        <td>${teks(r.kontraktor)}</td>
        <td>${teks(r.pmsm)}</td>
        <td>${teks(r.currency_code || 'IDR')}</td>
        ${kolomValas}
        <td class="num">${angka(r.kontrak)}</td>
        <td class="num">${angka(r.nilai_so)}</td>
        <td>${barPersen(r.pct_paid)}</td>
        <td>${barPersen(r.pct_fg_finish)}</td>
        <td>${barPersen(r.pct_ship)}</td>
        <td>${barPersen(r.pct_fg_tagih)}</td>
        <td class="sep" title="${r.omzet.length || residential ? '' : 'Belum mencapai DP sesuai TOP'}">${tanggal(r.omzet.length ? r.omzet[0].tanggal : null)}</td>
        ${omzet}
        <td class="num">${angka(r.paid)}</td>
        ${lihatKomisi ? `<td class="sep num">${persenKomisi(k.pct_komisi)}</td>
        <td class="num">${angka(k.nilai_komisi)}</td>
        <td class="num">${persenKomisi(k.pct_tim)}</td>
        <td class="num">${angka(k.nilai_tim)}</td>
        <td>${tanggal(k.tanggal_keluar_komisi)}</td>
        <td>${bulan(k.bulan_komisi)}</td>` : ''}
        <td class="sep"><div class="so-aksi"><button class="btn-sm" data-dokumen="${esc(r.so_no)}">Proforma / Invoice</button><button class="btn-sm" data-koreksi="${esc(r.so_no)}">Ubah Data</button></div></td>
      </tr>`;
  }).join('');
  $('tbl-so').innerHTML = head + `<tbody>${body}</tbody>`;
  const r1 = $('tbl-so').querySelector('thead tr.grp');
  if (r1) $('tbl-so').style.setProperty('--tinggi-grp', `${r1.getBoundingClientRect().height}px`);
}

async function toggleLines(tr) {
  const so = tr.dataset.so;
  const next = tr.nextElementSibling;
  if (next && next.classList.contains('detail-row')) {
    next.remove();
    tr.classList.remove('buka');
    return;
  }
  tr.classList.add('buka');
  const colspan = tr.children.length;
  const detail = document.createElement('tr');
  detail.className = 'detail-row';
  detail.innerHTML = `<td colspan="${colspan}"><div class="detail-box"><div class="loading">Memuat sales lines…</div></div></td>`;
  tr.after(detail);
  aturLebarDetail();
  const box = detail.querySelector('.detail-box');
  try {
    const rows = await ambilJson(`/api/so/${encodeURIComponent(so)}/lines`);
    box.innerHTML = renderLines(so, rows);
    bekukan(box.querySelector('.tbl-lines'));
    const wrap = $('tbl-so').parentElement;
    const tinggiHead = $('tbl-so').tHead ? $('tbl-so').tHead.getBoundingClientRect().height : 0;
    if (wrap.scrollHeight > wrap.clientHeight) wrap.scrollTop = Math.max(0, tr.offsetTop - tinggiHead);
  } catch (e) {
    box.innerHTML = `<div class="alert">${esc(e.message)}</div>`;
  }
}

function bekukan(tbl) {
  if (!tbl) return;
  const head = [...tbl.querySelectorAll('thead th.beku')];
  let kiri = 0;
  const posisi = head.map(th => { const x = kiri; kiri += th.getBoundingClientRect().width; return x; });
  tbl.querySelectorAll('tr').forEach(tr => {
    tr.querySelectorAll('.beku').forEach((sel, i) => { sel.style.left = `${posisi[i] ?? 0}px`; });
  });
}

function aturLebarDetail() {
  const wrap = $('tbl-so').parentElement;
  wrap.style.setProperty('--lebar-wrap', `${wrap.clientWidth}px`);
}

const ukuran = v => ada(v) && Number(v) !== 0 ? qty(v) : STRIP;

function renderLines(so, rows) {
  if (!rows.length) return `<div class="loading">SO ${esc(noDok(so))} belum punya sales lines.</div>`;
  const body = rows.map(r => `
    <tr>
      <td class="beku">${teks(r.item_no)}</td>
      <td class="beku beku-akhir beku-teks" title="${esc(r.nama_item || '')}">${teks(r.nama_item)}</td>
      <td class="num">${ukuran(r.lebar)}</td>
      <td class="num">${ukuran(r.tinggi)}</td>
      <td class="num">${qty(r.qty)}</td>
      <td class="num">${angka(r.harga)}</td>
      <td class="num">${angka(r.nilai)}</td>
      <td>${r.is_fg ? tanggal(r.tgl_output) : STRIP}</td>
      <td class="num">${r.is_fg ? qty(r.qty_output) : STRIP}</td>
      <td>${tanggal(r.tgl_ship)}</td>
      <td class="num">${qty(r.qty_ship)}</td>
      <td>${teks(r.prod_order_no)}</td>
      <td>${tanggal(r.due_finish)}</td>
      <td>${r.is_fg ? barPersen(r.pct_fg_finish) : STRIP}</td>
      <td class="num">${r.is_fg ? qty(r.qty_tagih) : STRIP}</td>
      <td>${barPersen(r.pct_ship)}</td>
    </tr>`).join('');
  return `
    <div class="detail-title">Sales lines ${esc(noDok(so))} · ${rows.length} baris</div>
    <div class="table-wrap lines-wrap">
      <table class="tbl tbl-lines">
        <thead><tr>
          <th class="beku">Item No</th><th class="beku beku-akhir">Nama Item</th><th class="num">Lebar</th><th class="num">Tinggi</th><th class="num">Qty</th>
          <th class="num">Harga</th><th class="num">Nilai</th><th>Tanggal Output</th><th class="num">Qty Output</th>
          <th>Tanggal Shipment</th><th class="num">Qty Shipment</th><th>Prod Order No</th><th>Due Date Finish</th>
          <th>FG Finish</th><th class="num">Qty Tagih</th><th>Shipment</th>
        </tr></thead>
        <tbody>${body}</tbody>
      </table>
    </div>`;
}

async function bukaDokumen(so) {
  const modal = $('modal-dokumen');
  modal.hidden = false;
  document.body.style.overflow = 'hidden';
  $('m-judul').textContent = `SO ${noDok(so)}`;
  $('m-kpi').innerHTML = '<div class="loading">Memuat…</div>';
  $('tbl-pi').innerHTML = '';
  $('tbl-inv').innerHTML = '';
  $('tbl-nopay').innerHTML = '';
  $('m-nopay').dataset.ada = '';
  $('m-nopay').hidden = true;
  pilihTab('proforma');
  try {
    const data = await ambilJson(`/api/so/${encodeURIComponent(so)}/dokumen`);
    state.dokumen = data;
    const s = data.so;
    $('m-judul').textContent = `SO ${noDok(s.so_no)} · ${s.customer || ''} · ${s.project_code || ''}`;
    $('m-kpi').innerHTML = [
      ['Proforma Created', angka(s.pi_created)],
      ['Proforma Paid', angka(s.paid)],
      ...(Number(s.nopay_in) ? [['NO-PAY In', angka(s.nopay_in)]] : []),
      ...(Number(s.nopay_out) ? [['NO-PAY Out', angka(s.nopay_out)]] : []),
      ...(Number(s.paid_minus) ? [['Proforma Minus', angka(s.paid_minus)]] : []),
      ['% Created / Kontrak', persen(s.pct_pi)],
      ['% Paid / Kontrak', persen(s.pct_paid)],
      ['Invoice Created', angka(s.invoice_created)],
      ['Sisa OTS', angka(s.sisa_ots)]
    ].map(([l, v]) => `<div><span>${l}</span><b>${v}</b></div>`).join('');
    renderProforma(data.proforma);
    renderNopay(data.nopay || []);
    renderInvoice();
  } catch (e) {
    $('m-kpi').innerHTML = `<div class="alert">${esc(e.message)}</div>`;
  }
}

function renderProforma(rows) {
  $('m-n-pi').textContent = `(${rows.length})`;
  if (!rows.length) { $('tbl-pi').innerHTML = '<tbody><tr><td class="loading">Belum ada proforma untuk SO ini.</td></tr></tbody>'; return; }
  const body = rows.map(r => `
    <tr class="${r.hilang_di_bc || r.is_batal ? 'redup' : ''}">
      <td>${tanggal(r.posting_date)}</td>
      <td>${teks(r.no)} ${r.hilang_di_bc ? '<span class="badge b-red">Hilang di BC</span>' : ''}${r.is_batal ? ' <span class="badge b-red">Cancel</span>' : ''}</td>
      <td>${teks(r.status_pi)}</td>
      <td>${teks(r.nomor_so)}</td>
      <td>${teks(r.proforma_type)}</td>
      <td>${tanggal(r.due_date)}</td>
      <td>${teks(r.currency_code || 'IDR')}</td>
      <td class="num">${angka(r.amount_ori)}</td>
      <td class="num">${r.currency_code ? (Number(r.kurs) > 0 ? fmtQty.format(r.kurs) : '<span class="badge b-amber">Kurs kosong</span>') : '1'}</td>
      <td class="num">${angka(r.nilai)}</td>
      <td class="num">${r.is_batal && Number(r.dibayar) ? `<s>${angka(r.dibayar)}</s>` : angka(r.dibayar)}</td>
      <td>${teks(r.external_document_no)}</td>
      <td>${teks(r.your_reference)}</td>
      <td>${teks(r.remark)}</td>
      <td>${teks(r.posting_description)}</td>
    </tr>`).join('');
  $('tbl-pi').innerHTML = `
    <thead><tr>
      <th>Tanggal Proforma</th><th>Nomor</th><th>Status PI</th><th>Nomor SO</th><th>Proforma Type</th><th>Due Date PI</th>
      <th>Currency</th><th class="num">Amount Ori</th><th class="num">Kurs</th><th class="num">Nilai</th><th class="num">Dibayar (PCI)</th>
      <th>Ext Doc No</th><th>Your Reference</th><th>Remark</th><th>Posting Description</th>
    </tr></thead>
    <tbody>${body}</tbody>`;
}

function renderNopay(rows) {
  const wadah = $('m-nopay');
  wadah.dataset.ada = rows.length ? '1' : '';
  wadah.hidden = !rows.length || $('tbl-pi').closest('[data-panel]').hidden;
  if (!rows.length) return;
  const body = rows.map(r => {
    const masuk = r.arah === 'IN';
    return `
      <tr>
        <td>${tanggal(r.tgl)}</td>
        <td><span class="badge ${masuk ? 'b-green' : 'b-amber'}">${masuk ? 'Masuk' : 'Keluar'}</span></td>
        <td>${teks(masuk ? r.source_so : r.target_so)}</td>
        <td>${teks(r.target_pi)}</td>
        <td>${teks(r.source_pi)}</td>
        <td>${r.sumber === 'SHEET' ? 'Sheet Payment Allocation' : teks(r.ref)}</td>
        <td class="num">${angka(masuk ? r.amount : -Number(r.amount))}</td>
      </tr>`;
  }).join('');
  $('tbl-nopay').innerHTML = `
    <thead><tr>
      <th>Tanggal</th><th>Arah</th><th>SO Lawan</th><th>PI NO-PAY</th><th>PI Sumber</th><th>Dasar</th><th class="num">Nilai</th>
    </tr></thead>
    <tbody>${body}</tbody>`;
}

function renderInvoice() {
  const semua = $('m-semua').checked;
  const all = (state.dokumen && state.dokumen.invoice) || [];
  const rows = all.filter(r => semua || ['AKTIF', 'POTONG_DP', 'VOID', 'CEK'].includes(r.psi_status));
  const tersembunyi = all.length - rows.length;
  $('m-n-inv').textContent = `(${all.filter(r => DIHITUNG.includes(r.psi_status)).length} tagihan)`;
  $('m-filter-wrap').hidden = !all.some(r => ['REALISASI_DP', 'TANPA_LEDGER'].includes(r.psi_status));
  if (!rows.length) {
    $('tbl-inv').innerHTML = `<tbody><tr><td class="loading">${tersembunyi ? `Ada ${tersembunyi} invoice realisasi DP (nilai 0). Centang “Tampilkan realisasi DP” untuk melihat.` : 'Belum ada invoice untuk SO ini.'}</td></tr></tbody>`;
    return;
  }
  const body = rows.map(r => {
    const [label, kelas] = STATUS_PSI[r.psi_status] || [r.psi_status, 'b-gray'];
    return `
      <tr class="${DIHITUNG.includes(r.psi_status) ? '' : 'redup'}">
        <td>${teks(r.psi_no)}</td>
        <td><span class="badge ${kelas}" title="${esc(r.status_reason || '')}">${label}</span></td>
        <td>${tanggal(r.posting_date)}</td>
        <td>${tanggal(r.tanggal_bayar)}</td>
        <td class="num">${angka(DIHITUNG.includes(r.psi_status) ? r.nilai_bersih : r.nilai_psi)}</td>
        <td>${teks(r.external_document_no)}</td>
        <td>${teks(r.posting_description)}</td>
      </tr>`;
  }).join('');
  $('tbl-inv').innerHTML = `
    <thead><tr>
      <th>PSI No</th><th>Status</th><th>Tanggal PSI</th><th>Tanggal Bayar</th><th class="num">Nominal</th>
      <th>External Document No</th><th>Posting Description</th>
    </tr></thead>
    <tbody>${body}</tbody>`;
}

function pilihTab(nama) {
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === nama));
  document.querySelectorAll('[data-panel]').forEach(p => { p.hidden = p.dataset.panel !== nama || (p.id === 'm-nopay' && !p.dataset.ada); });
}

function tutupModal() {
  $('modal-dokumen').hidden = true;
  document.body.style.overflow = '';
}

document.addEventListener('DOMContentLoaded', () => {
  setupCari();
  window.addEventListener('resize', () => {
    aturLebarDetail();
    document.querySelectorAll('.tbl-lines').forEach(bekukan);
  });

  $('tbl-so').addEventListener('click', e => {
    const btn = e.target.closest('[data-dokumen]');
    if (btn) { e.stopPropagation(); bukaDokumen(btn.dataset.dokumen); return; }
    const kor = e.target.closest('[data-koreksi]');
    if (kor) { e.stopPropagation(); bukaKoreksi(kor.dataset.koreksi); return; }
    const tr = e.target.closest('tr.so-row');
    if (tr) toggleLines(tr);
  });

  document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => pilihTab(t.dataset.tab)));
  $('m-semua').addEventListener('change', renderInvoice);
  $('modal-dokumen').addEventListener('click', e => {
    if (e.target.id === 'modal-dokumen' || e.target.closest('[data-tutup]')) tutupModal();
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (!$('modal-koreksi').hidden) tutupKoreksi();
    else if (!$('modal-dokumen').hidden) tutupModal();
  });
  setupKoreksi();

  setupDaftar();
  pulihkanPosisi();
  window.addEventListener('popstate', () => {
    tutupModal();
    tutupLaci();
    rute();
  });
  rute();
});

const FIELD_KOREKSI = [['sales', 'Sales'], ['arsitek', 'Arsitek'], ['kontraktor', 'Kontraktor'], ['pmsm', 'PMSM'], ['kontrak', 'Total Kontrak']];
const koreksi = { so: null, data: null, ubah: false };
const tglLokal = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

let timerToastK = null;
function toastK(t) {
  const el = $('toast-k');
  el.textContent = t;
  el.hidden = false;
  clearTimeout(timerToastK);
  timerToastK = setTimeout(() => { el.hidden = true; }, 2800);
}

const bacaNominal = v => {
  const s = String(v ?? '').trim();
  if (!/[0-9]/.test(s)) return NaN;
  const neg = s.startsWith('-');
  const n = Number(s.replace(/[^0-9,]/g, '').replace(',', '.'));
  return Number.isFinite(n) ? (neg ? -n : n) : NaN;
};

async function bukaKoreksi(so) {
  koreksi.so = so;
  koreksi.ubah = false;
  $('k-sub').textContent = `SO ${noDok(so)}`;
  $('k-isi').innerHTML = '<div class="loading">Memuat…</div>';
  $('k-foot').hidden = true;
  $('modal-koreksi').hidden = false;
  document.body.style.overflow = 'hidden';
  await muatKoreksi();
}

async function muatKoreksi() {
  try {
    koreksi.data = await ambilJson(`/api/so/${encodeURIComponent(koreksi.so)}/koreksi`);
    renderKoreksi();
  } catch (e) {
    $('k-isi').innerHTML = `<div class="alert">${esc(e.message)}</div>`;
  }
}

function renderKoreksi() {
  const d = koreksi.data;
  $('k-sub').textContent = [`SO ${noDok(d.so.so_no)}`, d.so.project_code, d.so.customer].filter(Boolean).join(' · ');
  const dl = f => `<datalist id="dl-${f}">${(d.opsi[f] || []).map(v => `<option value="${esc(v)}">`).join('')}</datalist>`;
  const field = ([f, label]) => {
    const nilai = d.nilai[f];
    const bc = d.bc[f];
    const beda = f === 'kontrak' ? Number(nilai || 0) !== Number(bc || 0) : (nilai || '') !== (bc || '');
    const opsiPilih = () => {
      const daftar = [...new Set([...(d.opsi[f] || []), nilai, bc].filter(Boolean))].sort();
      return `<option value=""${nilai ? '' : ' selected'}>–</option>` + daftar.map(v => `<option value="${esc(v)}"${v === nilai ? ' selected' : ''}>${esc(v)}</option>`).join('');
    };
    const isi = f === 'kontrak'
      ? `<input id="kr-${f}" class="input-nominal-lebar" inputmode="numeric" value="${fmtAngka.format(Number(nilai || 0))}">`
      : ['sales', 'arsitek', 'kontraktor'].includes(f)
        ? `<select id="kr-${f}">${opsiPilih()}</select>`
        : `<input id="kr-${f}" list="dl-${f}" autocomplete="off" maxlength="20" value="${esc(nilai || '')}">${dl(f)}`;
    return `<label class="field k-field${beda ? ' k-beda' : ''}">
      <span class="field-label">${label}${beda ? '<span class="badge b-blue">Koreksi</span>' : ''}</span>
      <span class="field-input">${isi}</span>
      <span class="k-bc">BC: ${f === 'kontrak' ? angka(bc) : teks(bc)}${beda ? ` · <button type="button" class="km-link" data-pulih="${f}">Pakai BC</button>` : ''}</span>
    </label>`;
  };
  const totalKoreksi = d.bayar.reduce((a, b) => a + Number(b.amount || 0), 0);
  $('k-isi').innerHTML = `
    <div class="pf-form">${FIELD_KOREKSI.map(field).join('')}</div>
    <div class="detail-title pf-sub-judul">Koreksi Cash In <span class="muted small">· Cash in saat ini ${angka(d.cash_in)}${totalKoreksi ? ` · koreksi ${angka(totalKoreksi)}` : ''}</span></div>
    <div class="table-wrap"><table class="tbl">
      <thead><tr><th>Tanggal</th><th class="num">Nominal</th><th>Catatan</th><th>Oleh</th><th></th></tr></thead>
      <tbody>
        ${d.bayar.map(b => `<tr>
          <td>${tanggal(b.tanggal)}</td><td class="num">${angka(b.amount)}</td><td class="wrap">${teks(b.catatan)}</td>
          <td>${teks(b.dibuat_oleh)}</td>
          <td class="num"><button type="button" class="btn-icon" data-hapus-bayar="${b.id}" aria-label="Hapus"><svg viewBox="0 0 24 24"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/></svg></button></td>
        </tr>`).join('')}
        <tr class="k-tambah">
          <td><input type="date" id="kb-tgl" value="${tglLokal()}"></td>
          <td class="num"><input id="kb-nominal" class="input-nominal" inputmode="numeric" placeholder="0"></td>
          <td><input id="kb-catatan" maxlength="200" placeholder="Catatan"></td>
          <td colspan="2" class="num"><button type="button" class="btn-sm" id="kb-tambah">Tambah</button></td>
        </tr>
      </tbody>
    </table></div>`;
  $('k-foot').hidden = false;
  $('k-info').textContent = d.diubah ? `Koreksi terakhir · ${d.diubah.oleh || ''}` : '';
}

function bacaFormKoreksi() {
  const d = koreksi.data;
  const ubah = {};
  for (const [f] of FIELD_KOREKSI) {
    const el = $(`kr-${f}`);
    if (!el) continue;
    if (f === 'kontrak') {
      const n = bacaNominal(el.value);
      if (!Number.isFinite(n) || n < 0) throw new Error('Total kontrak tidak valid.');
      if (Math.round(n) !== Math.round(Number(d.nilai.kontrak || 0))) ubah.kontrak = n;
    } else {
      const v = el.value.trim().toUpperCase();
      if (v !== (d.nilai[f] || '')) ubah[f] = v;
    }
  }
  return ubah;
}

async function simpanKoreksi() {
  let ubah;
  try { ubah = bacaFormKoreksi(); } catch (e) { toastK(e.message); return; }
  if (!Object.keys(ubah).length) { toastK('Tidak ada perubahan.'); return; }
  const b = $('k-simpan');
  b.disabled = true;
  b.textContent = 'Menyimpan…';
  try {
    await kirimJson(`/api/so/${encodeURIComponent(koreksi.so)}/koreksi`, ubah);
    koreksi.ubah = true;
    toastK('Tersimpan');
    await muatKoreksi();
  } catch (e) {
    toastK(e.message);
  } finally {
    b.disabled = false;
    b.textContent = 'Simpan';
  }
}

async function tambahBayar() {
  const n = bacaNominal($('kb-nominal').value);
  if (!Number.isFinite(n) || n === 0) { toastK('Nominal tidak valid.'); return; }
  const b = $('kb-tambah');
  b.disabled = true;
  try {
    await kirimJson(`/api/so/${encodeURIComponent(koreksi.so)}/koreksi-bayar`, { tanggal: $('kb-tgl').value, amount: n, catatan: $('kb-catatan').value.trim() });
    koreksi.ubah = true;
    toastK('Koreksi cash in ditambah · terhitung di sync berikutnya');
    await muatKoreksi();
  } catch (e) {
    toastK(e.message);
    b.disabled = false;
  }
}

async function hapusBayar(id) {
  if (!confirm('Hapus koreksi cash in ini?')) return;
  try {
    await kirimJson(`/api/so/${encodeURIComponent(koreksi.so)}/koreksi-bayar/${id}/hapus`, {});
    koreksi.ubah = true;
    toastK('Koreksi dihapus');
    await muatKoreksi();
  } catch (e) {
    toastK(e.message);
  }
}

function tutupKoreksi() {
  $('modal-koreksi').hidden = true;
  document.body.style.overflow = '';
  if (koreksi.ubah && state.kode) muatProject(state.kode);
  koreksi.ubah = false;
}

function setupKoreksi() {
  const m = $('modal-koreksi');
  m.addEventListener('click', e => {
    if (e.target === m || e.target.closest('[data-tutup-k]')) { tutupKoreksi(); return; }
    const p = e.target.closest('[data-pulih]');
    if (p) {
      e.preventDefault();
      const f = p.dataset.pulih;
      const bc = koreksi.data.bc[f];
      $(`kr-${f}`).value = f === 'kontrak' ? fmtAngka.format(Number(bc || 0)) : (bc || '');
      return;
    }
    const h = e.target.closest('[data-hapus-bayar]');
    if (h) { hapusBayar(h.dataset.hapusBayar); return; }
    if (e.target.id === 'kb-tambah') tambahBayar();
  });
  m.addEventListener('focusout', e => {
    if (e.target.id === 'kr-kontrak' || e.target.id === 'kb-nominal') {
      const n = bacaNominal(e.target.value);
      if (Number.isFinite(n)) e.target.value = fmtAngka.format(n);
    }
  });
  $('k-simpan').addEventListener('click', simpanKoreksi);
}
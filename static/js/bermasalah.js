const $ = id => document.getElementById(id);
const KAT = {
  sales: { kolom: 'Sales' },
  arsitek: { kolom: 'Arsitek' },
  kontraktor: { kolom: 'Kontraktor' }
};
const state = { kat: 'sales', halaman: 1, data: null, urut: 0, buka: new Set(), jumlah: {} };

function tampilPesan(t) {
  $('pesan').textContent = t;
  $('pesan').hidden = !t;
}

let timerToast = null;
function toast(t, batal) {
  $('toast-teks').textContent = t;
  $('toast-batal').hidden = !batal;
  $('toast-batal').onclick = batal || null;
  $('toast').hidden = false;
  clearTimeout(timerToast);
  timerToast = setTimeout(() => { $('toast').hidden = true; }, batal ? 6000 : 2600);
}

const kosong = '<span class="badge b-red">Kosong</span>';
const nilaiAtauKosong = v => (ada(v) ? esc(v) : kosong);
const daftarChip = arr => (arr.length ? arr.map(v => `<span class="cek-chip">${esc(v)}</span>`).join('') : kosong);
const ringkasDaftar = arr => {
  if (!arr.length) return STRIP;
  const lain = arr.length - 1;
  return `${esc(arr[0])}${lain ? ` <span class="muted small">+${lain}</span>` : ''}`;
};

function masalah(r) {
  const nama = KAT[state.kat].kolom.toLowerCase();
  if (state.kat === 'sales') {
    return r.n_isi > 1
      ? `<span class="badge b-amber">${r.n_isi} ${nama}</span>`
      : '<span class="badge b-red">Kosong</span>';
  }
  return [r.n_isi > 1 ? `<span class="badge b-amber">${r.n_isi} ${nama}</span>` : '',
    r.n_kosong > 0 ? `<span class="badge b-red">${r.n_kosong}/${r.n_so} kosong</span>` : ''].filter(Boolean).join(' ');
}

function isiPerSo(r) {
  const k = state.kat;
  const hit = {};
  r.so.forEach(s => { if (ada(s[k])) hit[s[k]] = (hit[s[k]] || 0) + 1; });
  const isi = Object.entries(hit).map(([n, j]) => `<span class="cek-chip">${esc(n)}<i>${j} SO</i></span>`).join('');
  const nol = r.so.filter(s => !ada(s[k])).length;
  return (isi || '') + (nol && isi ? `<span class="cek-chip cek-chip-kosong">Kosong<i>${nol} SO</i></span>` : '') || kosong;
}

function barisDetail(r) {
  const k = state.kat;
  const kolom = ['sales', 'arsitek', 'kontraktor'];
  return `
    <tr class="detail-row" data-detail="${esc(r.project_code)}"><td colspan="9">
      <div class="detail-box">
        <div class="table-wrap"><table class="tbl">
          <thead><tr><th>SO</th><th>Customer</th><th>Ext Doc No</th><th>Order Date</th><th>Status</th><th class="num">Kontrak</th>
            ${kolom.map(c => `<th class="${c === k ? 'cek-fokus' : ''}">${KAT[c].kolom}</th>`).join('')}</tr></thead>
          <tbody>${r.so.map(s => `
            <tr><td><b>${esc(noDok(s.so_no))}</b></td><td class="wrap">${teks(s.customer)}</td><td>${teks(s.ext_doc)}</td><td>${tanggal(s.tanggal)}</td>
            <td>${teks(s.status)}</td><td class="num">${angka(s.kontrak)}</td>
            ${kolom.map(c => `<td class="${c === k ? 'cek-fokus' : ''}">${c === k ? nilaiAtauKosong(s[c]) : teks(s[c])}</td>`).join('')}</tr>`).join('')}
          </tbody>
        </table></div>
      </div>
    </td></tr>`;
}

function barisUtama(r) {
  const buka = state.buka.has(r.project_code);
  const isiKat = state.kat === 'sales' || r.n_isi > 1 ? isiPerSo(r) : daftarChip(r.nilai);
  return `
    <tr class="cek-row${buka ? ' buka' : ''}" data-kode="${esc(r.project_code)}" tabindex="0">
      <td><span class="so-no"><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>${esc(r.project_code)}</span></td>
      <td class="wrap">${teks(r.project_name)}</td>
      <td class="wrap">${ringkasDaftar(r.customer)}</td>
      <td class="wrap">${ringkasDaftar(r.ext_doc)}</td>
      <td class="num">${fmtAngka.format(r.n_so)}</td>
      <td>${masalah(r)}</td>
      <td class="wrap cek-isi">${isiKat}</td>
      <td>${tanggal(r.tgl_akhir)}</td>
      <td class="num"><button type="button" class="btn-sm cek-btn" data-konfirmasi="${esc(r.project_code)}">
        <svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>Konfirmasi</button></td>
    </tr>${buka ? barisDetail(r) : ''}`;
}

function render() {
  const { rows, total, halaman, ukuran } = state.data;
  const awal = total ? (halaman - 1) * ukuran + 1 : 0;
  $('info-halaman').textContent = total ? `${fmtAngka.format(awal)}–${fmtAngka.format(awal + rows.length - 1)} dari ${fmtAngka.format(total)}` : '';
  $('btn-prev').disabled = halaman <= 1;
  $('btn-next').disabled = halaman * ukuran >= total;
  if (!rows.length) {
    $('tbl-cek').innerHTML = `<tbody><tr><td class="cek-kosong">
      <span class="cek-kosong-ikon"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>
      ${$('f-cari').value.trim() ? 'Tidak ditemukan' : 'Semua beres'}</td></tr></tbody>`;
    return;
  }
  $('tbl-cek').innerHTML = `
    <thead><tr>
      <th>Kode Project</th><th>Nama Project</th><th>Customer</th><th>Ext Doc No</th><th class="num">SO</th><th>Isu</th>
      <th>${KAT[state.kat].kolom}</th><th>SO Terakhir</th><th></th>
    </tr></thead>
    <tbody>${rows.map(barisUtama).join('')}</tbody>`;
}

function renderJumlah() {
  document.querySelectorAll('[data-jml]').forEach(el => {
    const n = state.jumlah[el.dataset.jml];
    el.textContent = ada(n) ? fmtAngka.format(n) : '–';
    el.classList.toggle('nol', n === 0);
  });
}

async function muatJumlah() {
  try {
    state.jumlah = await ambilJson('/api/data-bermasalah/jumlah');
    renderJumlah();
  } catch (e) {
    console.warn('jumlah data bermasalah', e);
  }
}

async function muat() {
  const no = ++state.urut;
  const p = new URLSearchParams({ kategori: state.kat, q: $('f-cari').value.trim(), halaman: state.halaman });
  $('btn-unduh').href = `/api/data-bermasalah/export?${new URLSearchParams({ kategori: state.kat, q: $('f-cari').value.trim() })}`;
  tampilPesan('');
  $('tbl-cek').innerHTML = '<tbody><tr><td class="loading">Memuat…</td></tr></tbody>';
  try {
    const data = await ambilJson(`/api/data-bermasalah?${p}`);
    if (no !== state.urut) return;
    if (!data.rows.length && data.total && state.halaman > 1) {
      state.halaman = Math.max(1, Math.ceil(data.total / data.ukuran));
      muat();
      return;
    }
    state.data = data;
    render();
  } catch (e) {
    if (no !== state.urut) return;
    tampilPesan(e.message);
    $('tbl-cek').innerHTML = '';
  }
}

const riwayat = { halaman: 1, no: 0 };
const NAMA_KAT = { sales: 'Sales', arsitek: 'Arsitek', kontraktor: 'Kontraktor' };

function waktu(v) {
  if (!v) return STRIP;
  const d = new Date(String(v).replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return esc(v);
  return `${tanggal(v)} <span class="muted">${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}</span>`;
}

async function muatRiwayat() {
  const no = ++riwayat.no;
  const p = new URLSearchParams({ kategori: $('r-kat').value, q: $('r-cari').value.trim() });
  $('r-unduh').href = `/api/data-bermasalah/riwayat/export?${p}`;
  p.set('halaman', riwayat.halaman);
  tampilPesan('');
  $('tbl-riwayat').innerHTML = '<tbody><tr><td class="loading">Memuat…</td></tr></tbody>';
  try {
    const d = await ambilJson(`/api/data-bermasalah/riwayat?${p}`);
    if (no !== riwayat.no) return;
    const awal = d.total ? (d.halaman - 1) * d.ukuran + 1 : 0;
    $('r-info').textContent = d.total ? `${fmtAngka.format(awal)}–${fmtAngka.format(awal + d.rows.length - 1)} dari ${fmtAngka.format(d.total)}` : '';
    $('r-prev').disabled = d.halaman <= 1;
    $('r-next').disabled = d.halaman * d.ukuran >= d.total;
    if (!d.rows.length) {
      $('tbl-riwayat').innerHTML = `<tbody><tr><td class="loading">${$('r-cari').value.trim() || $('r-kat').value ? 'Tidak ditemukan' : 'Belum ada konfirmasi'}</td></tr></tbody>`;
      return;
    }
    $('tbl-riwayat').innerHTML = `
      <thead><tr><th>Waktu</th><th>Kategori</th><th>Project</th><th>Isi saat dikonfirmasi</th><th>Status</th><th>Oleh</th></tr></thead>
      <tbody>${d.rows.map(r => `<tr class="${r.aksi === 'BATAL' ? 'r-batal' : ''}">
        <td class="nowrap">${waktu(r.pada)}</td>
        <td>${esc(NAMA_KAT[r.kategori] || r.kategori)}</td>
        <td class="wrap"><b>${esc(r.project_code)}</b>${r.project_name ? `<div class="small muted">${esc(r.project_name)}</div>` : ''}</td>
        <td class="wrap r-isi">${r.isi ? esc(r.isi) : kosong}</td>
        <td class="nowrap">${r.aksi === 'BATAL' ? '<span class="r-status batal">Dibatalkan</span>' : '<span class="r-status">Dikonfirmasi</span>'}</td>
        <td>${esc(r.oleh)}</td>
      </tr>`).join('')}</tbody>`;
  } catch (e) {
    if (no !== riwayat.no) return;
    console.warn('riwayat konfirmasi', e);
    $('tbl-riwayat').innerHTML = '';
    tampilPesan(e.message);
  }
}

function tampilRiwayat(aktif, simpan) {
  $('area-cek').hidden = aktif;
  $('area-riwayat').hidden = !aktif;
  $('tab-riwayat').classList.toggle('aktif', aktif);
  document.querySelectorAll('.cek-tab').forEach(b => b.classList.toggle('redup', aktif));
  if (aktif) {
    document.querySelectorAll('.cek-tab').forEach(b => { b.classList.remove('aktif'); b.setAttribute('aria-selected', 'false'); });
    if (simpan) history.replaceState(null, '', '#riwayat');
    riwayat.halaman = 1;
    muatRiwayat();
  }
}

function pilihTab(kat, simpan) {
  if (kat === 'riwayat') { tampilRiwayat(true, simpan); return; }
  tampilRiwayat(false, false);
  if (!KAT[kat]) kat = 'sales';
  state.kat = kat;
  state.halaman = 1;
  state.buka.clear();
  document.querySelectorAll('.cek-tab').forEach(b => {
    const aktif = b.dataset.kat === kat;
    b.classList.toggle('aktif', aktif);
    b.setAttribute('aria-selected', aktif ? 'true' : 'false');
  });
  if (simpan) history.replaceState(null, '', `#${kat}`);
  muat();
}

function ubahJumlah(kat, delta) {
  if (ada(state.jumlah[kat])) {
    state.jumlah[kat] = Math.max(0, state.jumlah[kat] + delta);
    renderJumlah();
  }
}

async function konfirmasi(kode, tombol) {
  const r = state.data.rows.find(x => x.project_code === kode);
  if (!r) return;
  const kat = state.kat;
  tombol.disabled = true;
  tombol.classList.add('proses');
  try {
    const hasil = await kirimJson('/api/data-bermasalah/konfirmasi', { kategori: kat, project_code: kode, sidik: r.sidik });
    const tr = tombol.closest('tr');
    tr.classList.add('cek-hilang');
    const det = document.querySelector(`tr[data-detail="${CSS.escape(kode)}"]`);
    if (det) det.classList.add('cek-hilang');
    ubahJumlah(kat, -1);
    state.buka.delete(kode);
    setTimeout(() => {
      state.data.rows = state.data.rows.filter(x => x.project_code !== kode);
      state.data.total = Math.max(0, state.data.total - 1);
      if (kat === state.kat) {
        if (!state.data.rows.length && state.data.total) muat();
        else render();
      }
    }, 280);
    const batal = hasil.id ? async () => {
      $('toast').hidden = true;
      try {
        await kirimJson('/api/data-bermasalah/batal', { id: hasil.id });
        ubahJumlah(kat, 1);
        if (kat === state.kat) muat();
        toast(`${kode} dibatalkan`);
      } catch (e) {
        toast(e.message);
      }
    } : null;
    toast(hasil.pesan || `${kode} dikonfirmasi`, batal);
  } catch (e) {
    toast(e.message);
    tombol.disabled = false;
    tombol.classList.remove('proses');
    if (/berubah/i.test(e.message)) { muat(); muatJumlah(); }
  }
}

function toggleDetail(kode) {
  if (state.buka.has(kode)) state.buka.delete(kode);
  else state.buka.add(kode);
  render();
}

document.addEventListener('DOMContentLoaded', () => {
  let t = null;
  $('f-cari').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { state.halaman = 1; muat(); }, 350); });
  $('btn-prev').addEventListener('click', () => { state.halaman -= 1; muat(); });
  $('btn-next').addEventListener('click', () => { state.halaman += 1; muat(); });
  document.querySelectorAll('.cek-tab').forEach(b => b.addEventListener('click', () => {
    if (b.dataset.kat !== state.kat || !$('area-riwayat').hidden) { $('f-cari').value = ''; pilihTab(b.dataset.kat, true); }
  }));
  $('tab-riwayat').addEventListener('click', () => { if ($('area-riwayat').hidden) pilihTab('riwayat', true); });
  let tr2 = null;
  $('r-cari').addEventListener('input', () => { clearTimeout(tr2); tr2 = setTimeout(() => { riwayat.halaman = 1; muatRiwayat(); }, 350); });
  $('r-kat').addEventListener('change', () => { riwayat.halaman = 1; muatRiwayat(); });
  $('r-prev').addEventListener('click', () => { riwayat.halaman -= 1; muatRiwayat(); });
  $('r-next').addEventListener('click', () => { riwayat.halaman += 1; muatRiwayat(); });
  $('tbl-cek').addEventListener('click', e => {
    const btn = e.target.closest('[data-konfirmasi]');
    if (btn) { konfirmasi(btn.dataset.konfirmasi, btn); return; }
    const tr = e.target.closest('tr.cek-row');
    if (tr) toggleDetail(tr.dataset.kode);
  });
  $('tbl-cek').addEventListener('keydown', e => {
    const tr = e.target.closest('tr.cek-row');
    if (tr && e.target === tr && e.key === 'Enter') toggleDetail(tr.dataset.kode);
  });
  window.addEventListener('hashchange', () => pilihTab(location.hash.slice(1), false));
  muatJumlah();
  pilihTab(location.hash.slice(1), false);
});
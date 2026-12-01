const $ = id => document.getElementById(id);
const KAT = {
  sales: { judul: 'Project dengan sales tidak tunggal', kolom: 'Sales' },
  arsitek: { judul: 'Project dengan arsitek kosong', kolom: 'Arsitek' },
  kontraktor: { judul: 'Project dengan kontraktor kosong', kolom: 'Kontraktor' }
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
const ringkasCustomer = arr => {
  if (!arr.length) return STRIP;
  const lain = arr.length - 1;
  return `${esc(arr[0])}${lain ? ` <span class="muted small">+${lain}</span>` : ''}`;
};

function masalah(r) {
  if (state.kat === 'sales') {
    return r.n_isi > 1
      ? `<span class="badge b-amber">${r.n_isi} sales</span>`
      : '<span class="badge b-red">Tanpa sales</span>';
  }
  return `<span class="badge b-red">${r.n_kosong} dari ${r.n_so} SO kosong</span>`;
}

function salesPerSo(r) {
  const hit = {};
  r.so.forEach(s => { if (ada(s.sales)) hit[s.sales] = (hit[s.sales] || 0) + 1; });
  const isi = Object.entries(hit).map(([n, j]) => `<span class="cek-chip">${esc(n)}<i>${j} SO</i></span>`).join('');
  const nol = r.so.filter(s => !ada(s.sales)).length;
  return (isi || '') + (nol && isi ? `<span class="cek-chip cek-chip-kosong">Kosong<i>${nol} SO</i></span>` : '') || kosong;
}

function barisDetail(r) {
  const k = state.kat;
  const kolom = ['sales', 'arsitek', 'kontraktor'];
  return `
    <tr class="detail-row" data-detail="${esc(r.project_code)}"><td colspan="8">
      <div class="detail-box">
        <div class="table-wrap"><table class="tbl">
          <thead><tr><th>SO</th><th>Customer</th><th>Order Date</th><th>Status</th><th class="num">Kontrak</th>
            ${kolom.map(c => `<th class="${c === k ? 'cek-fokus' : ''}">${KAT[c].kolom}</th>`).join('')}</tr></thead>
          <tbody>${r.so.map(s => `
            <tr><td><b>${esc(s.so_no)}</b></td><td class="wrap">${teks(s.customer)}</td><td>${tanggal(s.tanggal)}</td>
            <td>${teks(s.status)}</td><td class="num">${angka(s.kontrak)}</td>
            ${kolom.map(c => `<td class="${c === k ? 'cek-fokus' : ''}">${c === k ? nilaiAtauKosong(s[c]) : teks(s[c])}</td>`).join('')}</tr>`).join('')}
          </tbody>
        </table></div>
      </div>
    </td></tr>`;
}

function barisUtama(r) {
  const buka = state.buka.has(r.project_code);
  const isiKat = state.kat === 'sales' ? salesPerSo(r) : daftarChip(r.nilai);
  return `
    <tr class="cek-row${buka ? ' buka' : ''}" data-kode="${esc(r.project_code)}" tabindex="0">
      <td><span class="so-no"><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>${esc(r.project_code)}</span></td>
      <td class="wrap">${teks(r.project_name)}</td>
      <td class="wrap">${ringkasCustomer(r.customer)}</td>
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
  $('judul-tabel').textContent = KAT[state.kat].judul;
  $('info-total').textContent = total ? `${fmtAngka.format(total)} project` : '';
  $('info-halaman').textContent = total ? `${fmtAngka.format(awal)}–${fmtAngka.format(awal + rows.length - 1)} dari ${fmtAngka.format(total)}` : '';
  $('btn-prev').disabled = halaman <= 1;
  $('btn-next').disabled = halaman * ukuran >= total;
  if (!rows.length) {
    $('tbl-cek').innerHTML = `<tbody><tr><td class="cek-kosong">
      <span class="cek-kosong-ikon"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>
      ${$('f-cari').value.trim() ? 'Tidak ada yang cocok.' : 'Semua data sudah beres.'}</td></tr></tbody>`;
    return;
  }
  $('tbl-cek').innerHTML = `
    <thead><tr>
      <th>Kode Project</th><th>Nama Project</th><th>Customer</th><th class="num">SO</th><th>Masalah</th>
      <th>${KAT[state.kat].kolom}</th><th>Order Terakhir</th><th></th>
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
  tampilPesan('');
  $('tbl-cek').innerHTML = '<tbody><tr><td class="loading">Memuat data…</td></tr></tbody>';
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

function pilihTab(kat, simpan) {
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
        toast(`Konfirmasi ${kode} dibatalkan.`);
      } catch (e) {
        toast(e.message);
      }
    } : null;
    toast(hasil.pesan || `${kode} dikonfirmasi.`, batal);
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
    if (b.dataset.kat !== state.kat) { $('f-cari').value = ''; pilihTab(b.dataset.kat, true); }
  }));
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
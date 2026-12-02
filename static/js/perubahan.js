const $ = id => document.getElementById(id);
const NAMA_BULAN_PANJANG = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const fmtPanjang = new Intl.DateTimeFormat('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const keTanggal = s => new Date(`${s}T00:00:00`);
const hariIni = () => iso(new Date());
const bulanDari = s => s.slice(0, 7);
const geserBulan = (b, n) => { const [y, m] = b.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return iso(d).slice(0, 7); };
const state = { bulan: bulanDari(hariIni()), tanggal: hariIni(), field: '', halaman: 1, urut: 0, kal: null };

function tampilPesan(t) {
  $('pesan').textContent = t;
  $('pesan').hidden = !t;
}

async function muatKalender() {
  const bulan = state.bulan;
  const [y, m] = bulan.split('-').map(Number);
  $('kal-judul').textContent = `${NAMA_BULAN_PANJANG[m - 1]} ${y}`;
  $('kal-maju').disabled = bulan >= bulanDari(hariIni());
  try {
    const d = await ambilJson(`/api/perubahan/kalender?bulan=${bulan}`);
    if (bulan !== state.bulan) return;
    state.kal = d;
    renderKalender();
  } catch (e) {
    tampilPesan(e.message);
  }
}

function renderKalender() {
  const today = hariIni();
  $('kal-grid').innerHTML = state.kal.hari.map(h => {
    const d = keTanggal(h.tanggal);
    const nanti = h.tanggal > today;
    const kelas = ['kal-hari', h.bulan_ini ? '' : 'luar', h.tanggal === state.tanggal ? 'aktif' : '', h.tanggal === today ? 'ini' : '', h.n ? 'ada' : '', d.getDay() === 0 ? 'minggu' : ''].filter(Boolean).join(' ');
    return `<button type="button" class="${kelas}" data-tgl="${h.tanggal}" ${nanti ? 'disabled' : ''} aria-pressed="${h.tanggal === state.tanggal}" title="${h.n ? `${fmtAngka.format(h.n)} perubahan` : ''}">${d.getDate()}</button>`;
  }).join('');
}

function renderField(jumlah) {
  const total = Object.values(jumlah).reduce((a, b) => a + b, 0);
  const daftar = Object.keys(LABEL_FIELD).filter(k => jumlah[k]);
  if (state.field && !jumlah[state.field]) daftar.push(state.field);
  $('f-field').innerHTML = [`<button type="button" class="chip-f${state.field ? '' : ' aktif'}" data-field="">Semua <span class="muted">${fmtAngka.format(total)}</span></button>`]
    .concat(daftar.map(k => `<button type="button" class="chip-f${state.field === k ? ' aktif' : ''}" data-field="${k}">${LABEL_FIELD[k]} <span class="muted">${fmtAngka.format(jumlah[k] || 0)}</span></button>`))
    .join('');
}

async function muat() {
  const no = ++state.urut;
  const p = new URLSearchParams({ tanggal: state.tanggal, field: state.field, q: $('f-cari').value.trim(), halaman: state.halaman });
  $('tgl-teks').textContent = fmtPanjang.format(keTanggal(state.tanggal));
  $('hari-maju').disabled = state.tanggal >= hariIni();
  tampilPesan('');
  $('tbl-ubah').innerHTML = '<tbody><tr><td class="loading">Memuat…</td></tr></tbody>';
  try {
    const d = await ambilJson(`/api/perubahan?${p}`);
    if (no !== state.urut) return;
    renderField(d.jumlah);
    render(d);
  } catch (e) {
    if (no !== state.urut) return;
    tampilPesan(e.message);
    $('tbl-ubah').innerHTML = '';
  }
}

function render({ rows, total, halaman, ukuran }) {
  const awal = total ? (halaman - 1) * ukuran + 1 : 0;
  $('info-halaman').textContent = total ? `${fmtAngka.format(awal)}–${fmtAngka.format(awal + rows.length - 1)} dari ${fmtAngka.format(total)}` : '';
  $('btn-prev').disabled = halaman <= 1;
  $('btn-next').disabled = halaman * ukuran >= total;
  if (!rows.length) {
    $('tbl-ubah').innerHTML = '<tbody><tr><td class="loading">Tidak ada perubahan.</td></tr></tbody>';
    return;
  }
  let soSebelum = null;
  $('tbl-ubah').innerHTML = `
    <thead><tr>
      <th>SO</th><th>Kode Project</th><th>Nama Project</th><th>Customer</th><th>Data</th>
      <th>Sebelum</th><th></th><th>Sesudah</th><th>Diubah oleh</th><th>Jam</th>
    </tr></thead>
    <tbody>${rows.map(r => {
      const baru = r.so_no !== soSebelum;
      soSebelum = r.so_no;
      return `
      <tr class="${baru ? 'ubah-awal' : 'ubah-lanjut'}">
        <td>${baru ? `<b>${esc(r.so_no)}</b>` : ''}</td>
        <td>${baru ? teks(r.project_code) : ''}</td>
        <td class="wrap">${baru ? teks(r.project_name) : ''}</td>
        <td class="wrap">${baru ? teks(r.customer) : ''}</td>
        <td><span class="ubah-field">${esc(LABEL_FIELD[r.field] || r.field)}</span></td>
        <td class="ubah-lama">${nilaiField(r.field, r.nilai_lama)}</td>
        <td class="ubah-panah">→</td>
        <td class="ubah-baru">${nilaiField(r.field, r.nilai_baru)}</td>
        <td>${sumberField(r)}</td>
        <td class="muted">${esc(r.jam || '')}</td>
      </tr>`;
    }).join('')}
    </tbody>`;
}

function pilihTanggal(tgl) {
  state.tanggal = tgl;
  state.halaman = 1;
  history.replaceState(null, '', `?tanggal=${tgl}`);
  if (bulanDari(tgl) !== state.bulan) {
    state.bulan = bulanDari(tgl);
    muatKalender();
  } else if (state.kal) {
    renderKalender();
  }
  muat();
}

function bukaKal() {
  if (bulanDari(state.tanggal) !== state.bulan) { state.bulan = bulanDari(state.tanggal); muatKalender(); }
  $('kal').hidden = false;
  $('tgl-btn').setAttribute('aria-expanded', 'true');
}

function tutupKal() {
  if ($('kal').hidden) return;
  $('kal').hidden = true;
  $('tgl-btn').setAttribute('aria-expanded', 'false');
}

function geser(n) {
  const b = geserBulan(state.bulan, n);
  if (b > bulanDari(hariIni())) return;
  state.bulan = b;
  muatKalender();
}

document.addEventListener('DOMContentLoaded', async () => {
  const awal = new URLSearchParams(location.search).get('tanggal');
  if (awal && /^\d{4}-\d{2}-\d{2}$/.test(awal) && awal <= hariIni()) {
    state.tanggal = awal;
    state.bulan = bulanDari(awal);
  }
  $('kal-grid').addEventListener('click', e => { const b = e.target.closest('[data-tgl]'); if (b && !b.disabled) { pilihTanggal(b.dataset.tgl); tutupKal(); } });
  $('tgl-btn').addEventListener('click', () => ($('kal').hidden ? bukaKal() : tutupKal()));
  $('hari-mundur').addEventListener('click', () => { const d = keTanggal(state.tanggal); d.setDate(d.getDate() - 1); pilihTanggal(iso(d)); });
  $('hari-maju').addEventListener('click', () => { const d = keTanggal(state.tanggal); d.setDate(d.getDate() + 1); if (iso(d) <= hariIni()) pilihTanggal(iso(d)); });
  document.addEventListener('click', e => { if (!$('tgl-pilih').contains(e.target)) tutupKal(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') tutupKal(); });
  $('kal-mundur').addEventListener('click', () => geser(-1));
  $('kal-maju').addEventListener('click', () => geser(1));
  $('kal-hari-ini').addEventListener('click', () => { pilihTanggal(hariIni()); tutupKal(); });
  $('f-field').addEventListener('click', e => { const b = e.target.closest('[data-field]'); if (b) { state.field = b.dataset.field; state.halaman = 1; muat(); } });
  let t = null;
  $('f-cari').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { state.halaman = 1; muat(); }, 350); });
  $('btn-prev').addEventListener('click', () => { state.halaman -= 1; muat(); });
  $('btn-next').addEventListener('click', () => { state.halaman += 1; muat(); });
  muatKalender();
  muat();
});
const $ = id => document.getElementById(id);
const state = {
  tab: 'summary', info: null,
  s: { halaman: 1, status: '', data: null, urut: 0, pilih: new Map(), semua: false, filterPilih: null },
  p: { bulan: '', data: null, urut: 0 },
  detail: null
};
const JENIS = { INDIVIDU: 'Sales', TIM: 'Tim' };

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

const namaBulan = p => {
  if (!ada(p)) return STRIP;
  const [y, m] = String(p).split('-');
  const nama = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  return `${nama[Number(m) - 1] || m} ${y}`;
};

const geserBulan = (p, n) => {
  const [y, m] = p.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

const bulanIni = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

const tutup = p => (state.info && state.info.batas_tutup && p <= state.info.batas_tutup);

const pilStatus = r => `<button type="button" class="km-status${Number(r.dibayar) ? ' sudah' : ''}" data-status="${esc(r.so_no)}" title="${r.dibayar_oleh ? `${esc(r.dibayar_oleh)} · ${esc(r.dibayar_pada || '')}` : ''}">${Number(r.dibayar) ? 'Sudah' : 'Belum'}</button>`;

async function muatInfo() {
  try {
    state.info = await ambilJson('/api/komisi/info');
  } catch (e) {
    tampilPesan(e.message);
    return;
  }
  const i = state.info;
  if (!i.aktif) tampilPesan('Brand ini belum punya aturan komisi.');
  const sel = $('s-periode');
  const pilih = sel.value;
  sel.innerHTML = '<option value="">Semua periode</option>' + i.periode.map(p => `<option value="${esc(p)}">${namaBulan(p)}${tutup(p) ? ' · closed' : ''}</option>`).join('');
  sel.value = pilih;
  $('km-closing').hidden = !i.aktif;
  $('btn-closing').textContent = `Closing ${namaBulan(i.periode_closing)}`;
  $('btn-closing').disabled = !i.bisa_closing;
  const t = i.terakhir;
  $('km-closing-info').innerHTML = t
    ? `Terakhir ${namaBulan(t.periode)} · ${esc(t.closed_by)} · <button type="button" class="km-link" id="btn-buka">Buka lagi</button>`
    : '';
  if (!state.p.bulan) state.p.bulan = i.periode_closing || geserBulan(bulanIni(), -1);
}

async function muatSummary() {
  const no = ++state.s.urut;
  const p = new URLSearchParams({
    q: $('s-cari').value.trim(), periode: $('s-periode').value, status: state.s.status,
    halaman: state.s.halaman
  });
  $('tbl-summary').innerHTML = '<tbody><tr><td class="loading">Memuat…</td></tr></tbody>';
  try {
    const d = await ambilJson(`/api/komisi/summary?${p}`);
    if (no !== state.s.urut) return;
    state.s.data = d;
    renderSummary();
  } catch (e) {
    if (no !== state.s.urut) return;
    tampilPesan(e.message);
    $('tbl-summary').innerHTML = '';
  }
}

function renderSummary() {
  const { rows, total, halaman, ukuran, nilai, dibayar } = state.s.data;
  $('s-k-total').textContent = ringkas(nilai);
  $('s-k-sudah').textContent = ringkas(dibayar);
  $('s-k-belum').textContent = ringkas(Number(nilai) - Number(dibayar));
  const awal = total ? (halaman - 1) * ukuran + 1 : 0;
  $('s-info').textContent = total ? `${fmtAngka.format(awal)}–${fmtAngka.format(awal + rows.length - 1)} dari ${fmtAngka.format(total)}` : '';
  $('s-prev').disabled = halaman <= 1;
  $('s-next').disabled = halaman * ukuran >= total;
  if (!rows.length) {
    $('tbl-summary').innerHTML = '<tbody><tr><td class="loading">Belum ada komisi.</td></tr></tbody>';
    renderPilih();
    return;
  }
  $('tbl-summary').innerHTML = `
    <thead>
    <tr><td colspan="11" class="km-ajak" id="s-ajak" hidden></td></tr>
    <tr>
      <th class="cek"><input type="checkbox" id="s-cek-semua" aria-label="Pilih semua di halaman"></th>
      <th>SO</th><th>Kode Project</th><th>Nama Project</th><th>Customer</th><th>Sales</th>
      <th class="num">Kontrak</th><th class="num">DPP</th><th class="num">%</th><th class="num">Komisi</th>
      <th>Tgl Lunas</th><th>Status</th>
    </tr></thead>
    <tbody>${rows.map(r => `
      <tr>
        <td class="cek"><input type="checkbox" data-pilih="${esc(r.so_no)}" data-nilai="${Number(r.nilai || 0)}" aria-label="Pilih ${esc(r.so_no)}"></td>
        <td><b>${esc(r.so_no)}</b></td>
        <td>${teks(r.project_code)}</td>
        <td class="wrap">${teks(r.project_name)}</td>
        <td class="wrap">${teks(r.customer)}</td>
        <td>${teks(r.sales)}</td>
        <td class="num">${angka(r.kontrak)}</td>
        <td class="num">${angka(r.dpp)}</td>
        <td class="num">${persenKomisi(r.pct)}</td>
        <td class="num"><b>${angka(r.nilai)}</b></td>
        <td>${tanggal(r.lunas_date)}</td>
        <td>${pilStatus(r)}</td>
      </tr>`).join('')}
    </tbody>`;
  renderPilih();
}

async function ubahStatus(sasaran, dibayar, ulang) {
  const isi = Array.isArray(sasaran) ? { items: sasaran } : { filter: sasaran };
  try {
    const h = await kirimJson('/api/komisi/status', { ...isi, dibayar });
    await ulang();
    const balik = (h.so || []).map(so_no => ({ so_no }));
    if (!h.jumlah) { toast('Tidak ada yang berubah'); return true; }
    toast(`${fmtAngka.format(h.jumlah)} SO ${dibayar ? 'dibayar' : 'belum dibayar'}`, async () => {
      $('toast').hidden = true;
      try { await kirimJson('/api/komisi/status', { items: balik, dibayar: !dibayar }); await ulang(); } catch (e) { toast(e.message); }
    });
    return true;
  } catch (e) {
    toast(e.message);
    return false;
  }
}

const filterSummary = () => ({ q: $('s-cari').value.trim(), periode: $('s-periode').value, status: state.s.status });

function kosongkanPilih() {
  state.s.pilih.clear();
  state.s.semua = false;
  renderPilih();
}

function renderPilih() {
  const d = state.s.data;
  const n = state.s.semua ? Number(d ? d.total : 0) : state.s.pilih.size;
  const nilai = state.s.semua ? null : [...state.s.pilih.values()].reduce((a, v) => a + Number(v || 0), 0);
  $('s-aksi').hidden = !n;
  document.body.classList.toggle('ada-aksi', n > 0);
  $('s-pilih-info').textContent = `${fmtAngka.format(n)} SO dipilih`;
  $('s-pilih-nilai').textContent = nilai === null ? 'Semua sesuai filter' : `Komisi ${fmtAngka.format(nilai)}`;
  const semuaHal = $('s-cek-semua');
  if (semuaHal && d) {
    const dipilih = d.rows.filter(r => state.s.semua || state.s.pilih.has(r.so_no)).length;
    semuaHal.checked = dipilih > 0 && dipilih === d.rows.length;
    semuaHal.indeterminate = dipilih > 0 && dipilih < d.rows.length;
  }
  document.querySelectorAll('#tbl-summary input[data-pilih]').forEach(c => { c.checked = state.s.semua || state.s.pilih.has(c.dataset.pilih); });
  const ajak = $('s-ajak');
  if (ajak && d) {
    const halPenuh = d.rows.length && d.rows.every(r => state.s.pilih.has(r.so_no));
    ajak.hidden = !(state.s.semua || (halPenuh && d.total > d.rows.length));
    ajak.innerHTML = state.s.semua
      ? `Semua ${fmtAngka.format(d.total)} SO sesuai filter dipilih. <button type="button" class="km-link" data-ajak="batal">Batal</button>`
      : `${fmtAngka.format(d.rows.length)} SO di halaman ini dipilih. <button type="button" class="km-link" data-ajak="semua">Pilih semua ${fmtAngka.format(d.total)} SO</button>`;
  }
}

async function tandaiMassal(dibayar) {
  const sasaran = state.s.semua ? state.s.filterPilih : [...state.s.pilih.keys()].map(so_no => ({ so_no }));
  const tombol = [$('s-tandai-sudah'), $('s-tandai-belum')];
  tombol.forEach(b => { b.disabled = true; });
  const ok = await ubahStatus(sasaran, dibayar, ulangSemua);
  tombol.forEach(b => { b.disabled = false; });
  if (ok) kosongkanPilih();
}

async function muatPayment() {
  const no = ++state.p.urut;
  $('p-bulan').value = state.p.bulan;
  $('p-kunci').innerHTML = tutup(state.p.bulan) ? '<span class="badge b-gray">Closed</span>' : '';
  $('tbl-payment').innerHTML = '<tbody><tr><td class="loading">Memuat…</td></tr></tbody>';
  try {
    const d = await ambilJson(`/api/komisi/payment?periode=${state.p.bulan}`);
    if (no !== state.p.urut) return;
    state.p.data = d;
    renderPayment();
  } catch (e) {
    if (no !== state.p.urut) return;
    tampilPesan(e.message);
    $('tbl-payment').innerHTML = '';
  }
}

function renderPayment() {
  const rows = state.p.data.rows;
  const total = rows.reduce((a, r) => a + Number(r.total || 0), 0);
  const sudah = rows.reduce((a, r) => a + Number(r.nilai_dibayar || 0), 0);
  $('p-k-total').textContent = ringkas(total);
  $('p-k-sudah').textContent = ringkas(sudah);
  $('p-k-orang').textContent = fmtAngka.format(rows.length);
  if (!rows.length) {
    $('tbl-payment').innerHTML = `<tbody><tr><td class="loading">Tidak ada pelunasan di ${namaBulan(state.p.bulan)}.</td></tr></tbody>`;
    return;
  }
  $('tbl-payment').innerHTML = `
    <thead><tr>
      <th>Penerima</th><th class="num">SO</th><th class="num">Komisi Sales</th><th class="num">Komisi Tim</th>
      <th class="num">Total</th><th>Dibayar</th><th></th>
    </tr></thead>
    <tbody>${rows.map(r => {
      const pct = Number(r.n_baris) ? Math.round(Number(r.n_dibayar) / Number(r.n_baris) * 100) : 0;
      return `
      <tr data-penerima="${esc(r.penerima || '')}" tabindex="0">
        <td><b>${teks(r.penerima)}</b></td>
        <td class="num">${fmtAngka.format(r.n_so)}</td>
        <td class="num">${angka(r.individu)}</td>
        <td class="num">${angka(r.tim)}</td>
        <td class="num"><b>${angka(r.total)}</b></td>
        <td><div class="pct-cell"><div class="bar ${pct >= 100 ? 'full' : ''}"><span style="width:${pct}%"></span></div><span class="v">${fmtAngka.format(r.n_dibayar)}/${fmtAngka.format(r.n_baris)}</span></div></td>
        <td>${r.n_perubahan ? `<button type="button" class="badge b-amber km-ubah" data-ubah="${esc(r.penerima)}">${r.n_perubahan} perubahan</button>` : ''}</td>
      </tr>`;
    }).join('')}
    </tbody>`;
}

function bukaModal(id) {
  $(id).hidden = false;
  document.body.style.overflow = 'hidden';
}

function tutupModal(el) {
  el.hidden = true;
  if (![...document.querySelectorAll('.modal')].some(m => !m.hidden)) document.body.style.overflow = '';
}

async function bukaSales(penerima) {
  state.detail = { penerima, rows: [] };
  $('m-sales-judul').textContent = penerima || 'Tanpa nama';
  $('m-sales-sub').textContent = namaBulan(state.p.bulan);
  $('m-sales-isi').innerHTML = '<div class="loading">Memuat…</div>';
  $('m-sales-foot').hidden = true;
  bukaModal('m-sales');
  await muatDetail();
}

async function muatDetail() {
  const { penerima } = state.detail;
  try {
    const d = await ambilJson(`/api/komisi/payment/detail?${new URLSearchParams({ periode: state.p.bulan, penerima })}`);
    state.detail.rows = d.rows;
    renderDetail();
  } catch (e) {
    $('m-sales-isi').innerHTML = `<div class="alert">${esc(e.message)}</div>`;
  }
}

function renderDetail() {
  const rows = state.detail.rows;
  const total = rows.reduce((a, r) => a + Number(r.nilai || 0), 0);
  $('m-sales-isi').innerHTML = `
    <div class="tagih-ringkas small">
      <span>SO <b>${fmtAngka.format(new Set(rows.map(r => r.so_no)).size)}</b></span>
      <span>Total <b>${angka(total)}</b></span>
      <span><button type="button" class="km-link" id="m-lihat-ubah">Perubahan sales</button></span>
    </div>
    <div class="table-wrap"><table class="tbl">
      <thead><tr>
        <th class="cek"><input type="checkbox" id="m-cek-semua" aria-label="Pilih semua"></th>
        <th>SO</th><th>Kode Project</th><th>Nama Project</th><th>Customer</th><th>Jenis</th><th>Sales</th>
        <th class="num">Kontrak</th><th class="num">%</th><th class="num">Komisi</th><th>Tgl Lunas</th><th>Status</th>
      </tr></thead>
      <tbody>${rows.map((r, i) => `
        <tr>
          <td class="cek"><input type="checkbox" data-i="${i}"></td>
          <td><b>${esc(r.so_no)}</b></td>
          <td>${teks(r.project_code)}</td>
          <td class="wrap">${teks(r.project_name)}</td>
          <td class="wrap">${teks(r.customer)}</td>
          <td>${JENIS[r.jenis] || esc(r.jenis)}</td>
          <td>${teks(r.sales)}</td>
          <td class="num">${angka(r.kontrak)}</td>
          <td class="num">${persenKomisi(r.pct)}</td>
          <td class="num"><b>${angka(r.nilai)}</b></td>
          <td>${tanggal(r.lunas_date)}</td>
          <td>${pilStatus(r)}</td>
        </tr>`).join('')}
      </tbody>
    </table></div>`;
  $('m-sales-foot').hidden = false;
  hitungPilih();
}

function terpilih() {
  return [...$('m-sales-isi').querySelectorAll('input[data-i]:checked')].map(c => state.detail.rows[Number(c.dataset.i)]);
}

function hitungPilih() {
  const n = terpilih().length;
  $('m-sales-pilih').textContent = n ? `${fmtAngka.format(n)} dipilih` : 'Pilih SO';
  $('m-sudah').disabled = !n;
  $('m-belum').disabled = !n;
}

async function ulangSemua() {
  const tugas = [state.tab === 'summary' ? muatSummary() : muatPayment()];
  if (!$('m-sales').hidden) tugas.push(muatDetail());
  await Promise.all(tugas);
}

async function bukaUbahSales(sales) {
  $('m-ubah-judul').textContent = 'Perubahan Sales';
  $('m-ubah-sub').textContent = [namaBulan(state.p.bulan), sales].filter(Boolean).join(' · ');
  $('m-ubah-isi').innerHTML = '<div class="loading">Memuat…</div>';
  bukaModal('m-ubah');
  try {
    const d = await ambilJson(`/api/perubahan/sales?${new URLSearchParams({ periode: state.p.bulan, sales: sales || '' })}`);
    if (!d.rows.length) {
      $('m-ubah-isi').innerHTML = '<div class="loading">Tidak ada perubahan sales.</div>';
      return;
    }
    const kom = (nilai, pct) => (ada(nilai) ? `<b>${angka(nilai)}</b><div class="small muted">${persenKomisi(pct)}</div>` : '<span class="muted">–</span>');
    const selisih = k => {
      if (!k) return '<span class="muted">–</span>';
      const n = Number(k.nilai_baru || 0) - Number(k.nilai_lama || 0);
      return n ? `<span class="${n > 0 ? 'ubah-naik' : 'ubah-turun'}">${n > 0 ? '+' : '−'}${fmtAngka.format(Math.abs(n))}</span>` : '<span class="muted">0</span>';
    };
    const total = d.rows.reduce((a, r) => a + (r.komisi ? Number(r.komisi.nilai_baru || 0) - Number(r.komisi.nilai_lama || 0) : 0), 0);
    $('m-ubah-isi').innerHTML = `
      <div class="tagih-ringkas small">
        <span>Perubahan <b>${fmtAngka.format(d.rows.length)}</b></span>
        <span>Selisih komisi <b class="${total > 0 ? 'ubah-naik' : total < 0 ? 'ubah-turun' : ''}">${total > 0 ? '+' : total < 0 ? '−' : ''}${fmtAngka.format(Math.abs(total))}</b></span>
      </div>
      <div class="table-wrap"><table class="tbl">
      <thead><tr><th>Tanggal</th><th>SO</th><th>Nama Project</th><th>Sales</th><th class="num">Komisi Sebelum</th><th class="num">Komisi Sesudah</th><th class="num">Selisih</th><th>Diubah oleh</th></tr></thead>
      <tbody>${d.rows.map(r => `
        <tr>
          <td>${tanggal(r.tanggal)}<div class="small muted">${esc(r.jam || '')}</div></td>
          <td><b>${esc(r.so_no)}</b><div class="small muted">${teks(r.project_code)}</div></td>
          <td class="wrap">${teks(r.project_name)}</td>
          <td><span class="ubah-lama">${nilaiField('sales', r.nilai_lama)}</span> <span class="ubah-panah">→</span> <span class="ubah-baru">${nilaiField('sales', r.nilai_baru)}</span></td>
          <td class="num">${r.komisi ? kom(r.komisi.nilai_lama, r.komisi.pct_lama) : '<span class="muted">–</span>'}</td>
          <td class="num">${r.komisi ? (r.komisi.penerima ? `<b>${angka(r.komisi.nilai_baru)}</b><div class="small muted">tetap ${esc(r.komisi.penerima)}</div>` : kom(r.komisi.nilai_baru, r.komisi.pct_baru)) : '<span class="muted">–</span>'}</td>
          <td class="num">${selisih(r.komisi)}</td>
          <td>${sumberField(r)}</td>
        </tr>`).join('')}
      </tbody></table></div>`;
  } catch (e) {
    $('m-ubah-isi').innerHTML = `<div class="alert">${esc(e.message)}</div>`;
  }
}

async function bukaClosing() {
  const p = state.info.periode_closing;
  $('m-closing-judul').textContent = `Closing ${namaBulan(p)}`;
  $('m-closing-isi').innerHTML = '<div class="loading">Memuat…</div>';
  $('m-closing-ok').disabled = true;
  bukaModal('m-closing');
  try {
    const d = await ambilJson(`/api/komisi/payment?periode=${p}`);
    const total = d.rows.reduce((a, r) => a + Number(r.total || 0), 0);
    const so = d.rows.reduce((a, r) => a + Number(r.n_baris || 0), 0);
    $('m-closing-isi').innerHTML = `
      <div class="km-ringkas">
        <div><span>Komisi</span><b>${fmtAngka.format(so)}</b></div>
        <div><span>Penerima</span><b>${fmtAngka.format(d.rows.length)}</b></div>
        <div><span>Total</span><b>${angka(total)}</b></div>
      </div>
      <p class="muted small km-catatan">Pelunasan setelah ini masuk ${namaBulan(geserBulan(p, 1))}.</p>`;
    $('m-closing-ok').disabled = false;
  } catch (e) {
    $('m-closing-isi').innerHTML = `<div class="alert">${esc(e.message)}</div>`;
  }
}

async function jalankanClosing() {
  const p = state.info.periode_closing;
  const b = $('m-closing-ok');
  b.disabled = true;
  b.textContent = 'Memproses…';
  try {
    await kirimJson('/api/komisi/closing', { periode: p });
    tutupModal($('m-closing'));
    toast(`${namaBulan(p)} closed`);
    await muatInfo();
    await ulangSemua();
  } catch (e) {
    toast(e.message);
  } finally {
    b.disabled = false;
    b.textContent = 'Closing';
  }
}

async function bukaLagi() {
  const t = state.info && state.info.terakhir;
  if (!t) return;
  if (!confirm(`Buka lagi closing ${namaBulan(t.periode)}?`)) return;
  try {
    await kirimJson('/api/komisi/closing/batal', { periode: t.periode });
    toast(`${namaBulan(t.periode)} dibuka lagi`);
    await muatInfo();
    await ulangSemua();
  } catch (e) {
    toast(e.message);
  }
}

function pilihTab(tab, simpan) {
  if (tab !== 'summary') kosongkanPilih();
  if (!['summary', 'payment', 'riwayat'].includes(tab)) tab = 'summary';
  state.tab = tab;
  document.querySelectorAll('.cek-tab').forEach(b => b.classList.toggle('aktif', b.dataset.tab === tab));
  document.querySelectorAll('[data-panel]').forEach(p => { p.hidden = p.dataset.panel !== tab; });
  if (simpan) history.replaceState(null, '', `#${tab}`);
  tampilPesan(state.info && !state.info.aktif ? 'Brand ini belum punya aturan komisi.' : '');
  if (tab === 'summary') muatSummary();
  else if (tab === 'payment') muatPayment();
  else muatRiwayat();
}

const riwayat = { periode: '', halaman: 1, data: null, opsi: [], urut: 0, edit: null };

async function muatRiwayat() {
  $('r-daftar').hidden = false;
  $('r-detail').hidden = true;
  $('tbl-riwayat').innerHTML = '<tbody><tr><td class="loading">Memuat…</td></tr></tbody>';
  try {
    const d = await ambilJson('/api/komisi/riwayat');
    if (!d.rows.length) {
      $('tbl-riwayat').innerHTML = '<tbody><tr><td class="loading">Belum ada closing.</td></tr></tbody>';
      return;
    }
    $('tbl-riwayat').innerHTML = `
      <thead><tr><th>Periode</th><th class="num">SO</th><th class="num">Komisi Sales</th><th class="num">Komisi Tim</th><th class="num">Total</th><th>Closing oleh</th><th>Tanggal Closing</th></tr></thead>
      <tbody>${d.rows.map(r => `
        <tr data-riwayat="${esc(r.periode)}" tabindex="0">
          <td><b>${namaBulan(r.periode)}</b></td>
          <td class="num">${fmtAngka.format(r.n_so)}</td>
          <td class="num">${angka(r.total_sales)}</td>
          <td class="num">${angka(r.total_tim)}</td>
          <td class="num"><b>${angka(r.total)}</b></td>
          <td>${teks(r.closed_by)}</td>
          <td>${r.closed_at ? tanggal(r.closed_at.slice(0, 10)) : STRIP}</td>
        </tr>`).join('')}
      </tbody>`;
  } catch (e) {
    $('tbl-riwayat').innerHTML = `<tbody><tr><td class="loading">${esc(e.message)}</td></tr></tbody>`;
  }
}

function bukaRiwayat(periode) {
  riwayat.periode = periode;
  riwayat.halaman = 1;
  $('r-cari').value = '';
  $('r-judul').textContent = namaBulan(periode);
  $('r-daftar').hidden = true;
  $('r-detail').hidden = false;
  muatRiwayatDetail();
}

async function muatRiwayatDetail() {
  const no = ++riwayat.urut;
  $('tbl-riwayat-detail').innerHTML = '<tbody><tr><td class="loading">Memuat…</td></tr></tbody>';
  try {
    const d = await ambilJson(`/api/komisi/riwayat/detail?${new URLSearchParams({ periode: riwayat.periode, q: $('r-cari').value.trim(), halaman: riwayat.halaman })}`);
    if (no !== riwayat.urut) return;
    riwayat.data = d;
    if (d.opsi) riwayat.opsi = d.opsi;
    renderRiwayatDetail();
  } catch (e) {
    $('tbl-riwayat-detail').innerHTML = `<tbody><tr><td class="loading">${esc(e.message)}</td></tr></tbody>`;
  }
}

function renderRiwayatDetail() {
  const { rows, total, halaman, ukuran } = riwayat.data;
  const awal = total ? (halaman - 1) * ukuran + 1 : 0;
  $('r-info').textContent = total ? `${fmtAngka.format(awal)}–${fmtAngka.format(awal + rows.length - 1)} dari ${fmtAngka.format(total)}` : '';
  $('r-prev').disabled = halaman <= 1;
  $('r-next').disabled = halaman * ukuran >= total;
  if (!rows.length) {
    $('tbl-riwayat-detail').innerHTML = '<tbody><tr><td class="loading">Tidak ditemukan.</td></tr></tbody>';
    return;
  }
  $('tbl-riwayat-detail').innerHTML = `
    <thead><tr>
      <th>SO</th><th>Nama Project</th><th class="num">DPP</th>
      <th>Sales</th><th class="num">%</th><th class="num">Komisi</th>
      <th>Tim Leader</th><th class="num">%</th><th class="num">Komisi Tim</th><th></th>
    </tr></thead>
    <tbody>${rows.map((r, i) => `
      <tr>
        <td><b>${esc(r.so_no)}</b><div class="small muted">${teks(r.project_code)}</div></td>
        <td class="wrap">${teks(r.project_name)}<div class="small muted">${teks(r.customer)}</div></td>
        <td class="num">${angka(r.dpp)}</td>
        <td>${teks(r.sales)}</td>
        <td class="num">${persenKomisi(r.pct_sales)}</td>
        <td class="num"><b>${angka(r.nilai_sales)}</b></td>
        <td>${teks(r.tim)}</td>
        <td class="num">${ada(r.pct_tim) ? persenKomisi(r.pct_tim) : STRIP}</td>
        <td class="num">${ada(r.nilai_tim) ? `<b>${angka(r.nilai_tim)}</b>` : STRIP}</td>
        <td class="num"><button type="button" class="btn-sm" data-edit="${i}" title="${r.diubah_oleh ? `Diubah oleh ${esc(r.diubah_oleh)}` : ''}">Ubah</button></td>
      </tr>`).join('')}
    </tbody>`;
}

const pctInput = v => (ada(v) ? String(Math.round(Number(v) * 100 * 10000) / 10000).replace('.', ',') : '');
const bacaAngka = v => {
  const s = String(v ?? '').trim();
  if (!s) return null;
  const n = Number(s.replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
};

function bukaEdit(i) {
  const r = riwayat.data.rows[i];
  riwayat.edit = r;
  $('m-edit-sub').textContent = [r.so_no, r.project_name].filter(Boolean).join(' · ');
  const opsi = (pilih, kosong) => (kosong ? '<option value="">–</option>' : '') + [...new Set([...riwayat.opsi, pilih].filter(Boolean))].sort()
    .map(v => `<option value="${esc(v)}"${v === pilih ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const blok = (kunci, label, penerima, pct, nilai, kosong) => `
    <div class="detail-title pf-sub-judul">${label}</div>
    <div class="pf-form km-edit">
      <label class="field k-field"><span class="field-label">Nama</span><span class="field-input"><select id="e-${kunci}-nama">${opsi(penerima, kosong)}</select></span></label>
      <label class="field k-field"><span class="field-label">%</span><span class="field-input"><input id="e-${kunci}-pct" inputmode="decimal" value="${pctInput(pct)}" data-pct="${kunci}"></span></label>
      <label class="field k-field km-edit-nilai"><span class="field-label">Komisi</span><span class="field-input"><input id="e-${kunci}-nilai" class="input-nominal-lebar" inputmode="numeric" value="${ada(nilai) ? fmtAngka.format(Number(nilai)) : ''}"></span></label>
    </div>`;
  $('m-edit-isi').innerHTML = `
    <div class="tagih-ringkas small"><span>DPP <b>${angka(r.dpp)}</b></span><span>Kontrak <b>${angka(r.kontrak)}</b></span></div>
    ${blok('sales', 'Sales', r.sales, r.pct_sales, r.nilai_sales, false)}
    ${blok('tim', 'Tim Leader', r.tim, r.pct_tim, r.nilai_tim, true)}`;
  bukaModal('m-edit');
}

async function simpanEdit() {
  const r = riwayat.edit;
  const ambil = k => ({ penerima: $(`e-${k}-nama`).value, pct: bacaAngka($(`e-${k}-pct`).value), nilai: bacaAngka($(`e-${k}-nilai`).value) });
  const isi = { so_no: r.so_no, sales: ambil('sales'), tim: ambil('tim') };
  if ([isi.sales, isi.tim].some(x => Number.isNaN(x.pct) || Number.isNaN(x.nilai))) { toast('Persen atau nilai komisi tidak valid.'); return; }
  const b = $('m-edit-simpan');
  b.disabled = true;
  try {
    await kirimJson('/api/komisi/riwayat/ubah', isi);
    tutupModal($('m-edit'));
    toast(`Komisi ${r.so_no} diubah`);
    await muatRiwayatDetail();
  } catch (e) {
    toast(e.message);
  } finally {
    b.disabled = false;
  }
}

function segmen(id, kunci) {
  $(id).addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    $(id).querySelectorAll('button').forEach(x => x.classList.toggle('aktif', x === b));
    state.s[kunci] = b.dataset.v;
    state.s.halaman = 1;
    kosongkanPilih();
    muatSummary();
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  let t = null;
  $('s-cari').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { state.s.halaman = 1; kosongkanPilih(); muatSummary(); }, 350); });
  $('s-periode').addEventListener('change', () => { state.s.halaman = 1; kosongkanPilih(); muatSummary(); });
  $('tbl-summary').addEventListener('change', e => {
    const d = state.s.data;
    if (e.target.id === 's-cek-semua') {
      state.s.semua = false;
      d.rows.forEach(r => { if (e.target.checked) state.s.pilih.set(r.so_no, r.nilai); else state.s.pilih.delete(r.so_no); });
    } else if (e.target.dataset.pilih) {
      if (state.s.semua) {
        state.s.semua = false;
        d.rows.forEach(r => state.s.pilih.set(r.so_no, r.nilai));
      }
      if (e.target.checked) state.s.pilih.set(e.target.dataset.pilih, Number(e.target.dataset.nilai));
      else state.s.pilih.delete(e.target.dataset.pilih);
    }
    renderPilih();
  });
  $('tbl-summary').addEventListener('click', e => {
    const a = e.target.closest('[data-ajak]');
    if (!a) return;
    if (a.dataset.ajak === 'semua') { state.s.semua = true; state.s.filterPilih = filterSummary(); }
    else kosongkanPilih();
    renderPilih();
  });
  $('s-pilih-batal').addEventListener('click', kosongkanPilih);
  $('s-tandai-sudah').addEventListener('click', () => tandaiMassal(true));
  $('s-tandai-belum').addEventListener('click', () => tandaiMassal(false));
  segmen('s-status', 'status');
  $('s-prev').addEventListener('click', () => { state.s.halaman -= 1; muatSummary(); });
  $('s-next').addEventListener('click', () => { state.s.halaman += 1; muatSummary(); });
  document.querySelectorAll('.cek-tab').forEach(b => b.addEventListener('click', () => { if (b.dataset.tab !== state.tab) pilihTab(b.dataset.tab, true); }));

  $('p-bulan').addEventListener('change', () => { if ($('p-bulan').value) { state.p.bulan = $('p-bulan').value; muatPayment(); } });
  $('p-mundur').addEventListener('click', () => { state.p.bulan = geserBulan(state.p.bulan, -1); muatPayment(); });
  $('p-maju').addEventListener('click', () => { state.p.bulan = geserBulan(state.p.bulan, 1); muatPayment(); });
  $('p-ubah-sales').addEventListener('click', () => bukaUbahSales(''));
  $('tbl-payment').addEventListener('click', e => {
    const u = e.target.closest('[data-ubah]');
    if (u) { e.stopPropagation(); bukaUbahSales(u.dataset.ubah); return; }
    const tr = e.target.closest('tr[data-penerima]');
    if (tr) bukaSales(tr.dataset.penerima);
  });
  $('tbl-payment').addEventListener('keydown', e => {
    const tr = e.target.closest('tr[data-penerima]');
    if (tr && e.key === 'Enter') bukaSales(tr.dataset.penerima);
  });

  document.addEventListener('click', e => {
    const s = e.target.closest('[data-status]');
    if (!s) return;
    const so_no = s.dataset.status;
    s.disabled = true;
    ubahStatus([{ so_no }], !s.classList.contains('sudah'), ulangSemua);
  });
  $('m-sales-isi').addEventListener('change', e => {
    if (e.target.id === 'm-cek-semua') $('m-sales-isi').querySelectorAll('input[data-i]').forEach(c => { c.checked = e.target.checked; });
    hitungPilih();
  });
  $('m-sales-isi').addEventListener('click', e => { if (e.target.id === 'm-lihat-ubah') bukaUbahSales(state.detail.penerima); });
  const soTerpilih = () => [...new Set(terpilih().map(r => r.so_no))].map(so_no => ({ so_no }));
  $('m-sudah').addEventListener('click', () => ubahStatus(soTerpilih(), true, ulangSemua));
  $('m-belum').addEventListener('click', () => ubahStatus(soTerpilih(), false, ulangSemua));

  $('tbl-riwayat').addEventListener('click', e => { const tr = e.target.closest('[data-riwayat]'); if (tr) bukaRiwayat(tr.dataset.riwayat); });
  $('tbl-riwayat').addEventListener('keydown', e => { const tr = e.target.closest('[data-riwayat]'); if (tr && e.key === 'Enter') bukaRiwayat(tr.dataset.riwayat); });
  $('r-kembali').addEventListener('click', muatRiwayat);
  let tr = null;
  $('r-cari').addEventListener('input', () => { clearTimeout(tr); tr = setTimeout(() => { riwayat.halaman = 1; muatRiwayatDetail(); }, 350); });
  $('r-prev').addEventListener('click', () => { riwayat.halaman -= 1; muatRiwayatDetail(); });
  $('r-next').addEventListener('click', () => { riwayat.halaman += 1; muatRiwayatDetail(); });
  $('tbl-riwayat-detail').addEventListener('click', e => { const b = e.target.closest('[data-edit]'); if (b) bukaEdit(Number(b.dataset.edit)); });
  $('m-edit-isi').addEventListener('input', e => {
    const k = e.target.dataset.pct;
    if (!k || !riwayat.edit) return;
    const p = bacaAngka(e.target.value);
    if (Number.isFinite(p)) $(`e-${k}-nilai`).value = fmtAngka.format(Math.round(Number(riwayat.edit.dpp || 0) * p / 100));
  });
  $('m-edit-simpan').addEventListener('click', simpanEdit);
  $('btn-closing').addEventListener('click', bukaClosing);
  $('m-closing-ok').addEventListener('click', jalankanClosing);
  $('km-closing-info').addEventListener('click', e => { if (e.target.id === 'btn-buka') bukaLagi(); });
  document.querySelectorAll('.modal').forEach(m => m.addEventListener('click', e => {
    if (e.target === m || e.target.closest('[data-tutup]')) tutupModal(m);
  }));
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const buka = [...document.querySelectorAll('.modal')].filter(m => !m.hidden).pop();
    if (buka) tutupModal(buka);
  });

  await muatInfo();
  pilihTab(location.hash.slice(1), false);
});
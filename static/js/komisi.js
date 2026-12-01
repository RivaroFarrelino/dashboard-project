const $ = id => document.getElementById(id);
const state = {
  tab: 'summary', info: null,
  s: { halaman: 1, status: '', jenis: '', data: null, urut: 0 },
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

const pilStatus = r => `<button type="button" class="km-status${Number(r.dibayar) ? ' sudah' : ''}" data-status="${esc(r.so_no)}|${esc(r.jenis)}" title="${r.dibayar_oleh ? `${esc(r.dibayar_oleh)} · ${esc(r.dibayar_pada || '')}` : ''}">${Number(r.dibayar) ? 'Sudah' : 'Belum'}</button>`;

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
    jenis: state.s.jenis, halaman: state.s.halaman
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
    return;
  }
  $('tbl-summary').innerHTML = `
    <thead><tr>
      <th>Periode</th><th>SO</th><th>Kode Project</th><th>Nama Project</th><th>Customer</th><th>Penerima</th><th>Jenis</th>
      <th>Grup</th><th class="num">Kontrak</th><th class="num">DPP</th><th class="num">%</th><th class="num">Komisi</th>
      <th>Tgl Lunas</th><th>Status</th>
    </tr></thead>
    <tbody>${rows.map(r => `
      <tr>
        <td>${bulan(r.periode)}${Number(r.terkunci) ? ' <span class="km-gembok" title="Closed">●</span>' : ''}</td>
        <td><b>${esc(r.so_no)}</b></td>
        <td>${teks(r.project_code)}</td>
        <td class="wrap">${teks(r.project_name)}</td>
        <td class="wrap">${teks(r.customer)}</td>
        <td>${teks(r.penerima)}</td>
        <td>${JENIS[r.jenis] || esc(r.jenis)}</td>
        <td>${teks(r.grup)}</td>
        <td class="num">${angka(r.kontrak)}</td>
        <td class="num">${angka(r.dpp)}</td>
        <td class="num">${persenKomisi(r.pct)}</td>
        <td class="num"><b>${angka(r.nilai)}</b></td>
        <td>${tanggal(r.lunas_date)}</td>
        <td>${pilStatus(r)}</td>
      </tr>`).join('')}
    </tbody>`;
}

async function ubahStatus(items, dibayar, ulang) {
  try {
    const h = await kirimJson('/api/komisi/status', { items, dibayar });
    await ulang();
    toast(`${fmtAngka.format(h.jumlah)} komisi ${dibayar ? 'dibayar' : 'belum dibayar'}`, async () => {
      $('toast').hidden = true;
      try { await kirimJson('/api/komisi/status', { items, dibayar: !dibayar }); await ulang(); } catch (e) { toast(e.message); }
    });
  } catch (e) {
    toast(e.message);
  }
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
    $('m-ubah-isi').innerHTML = `<div class="table-wrap"><table class="tbl">
      <thead><tr><th>Tanggal</th><th>SO</th><th>Kode Project</th><th>Nama Project</th><th>Sebelum</th><th></th><th>Sesudah</th><th>Sumber</th></tr></thead>
      <tbody>${d.rows.map(r => `
        <tr>
          <td>${tanggal(r.tanggal)} <span class="muted small">${esc(r.jam || '')}</span></td>
          <td><b>${esc(r.so_no)}</b></td>
          <td>${teks(r.project_code)}</td>
          <td class="wrap">${teks(r.project_name)}</td>
          <td class="ubah-lama">${nilaiField('sales', r.nilai_lama)}</td>
          <td class="ubah-panah">→</td>
          <td class="ubah-baru">${nilaiField('sales', r.nilai_baru)}</td>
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
  if (!['summary', 'payment'].includes(tab)) tab = 'summary';
  state.tab = tab;
  document.querySelectorAll('.cek-tab').forEach(b => b.classList.toggle('aktif', b.dataset.tab === tab));
  document.querySelectorAll('[data-panel]').forEach(p => { p.hidden = p.dataset.panel !== tab; });
  if (simpan) history.replaceState(null, '', `#${tab}`);
  tampilPesan(state.info && !state.info.aktif ? 'Brand ini belum punya aturan komisi.' : '');
  if (tab === 'summary') muatSummary();
  else muatPayment();
}

function segmen(id, kunci) {
  $(id).addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    $(id).querySelectorAll('button').forEach(x => x.classList.toggle('aktif', x === b));
    state.s[kunci] = b.dataset.v;
    state.s.halaman = 1;
    muatSummary();
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  let t = null;
  $('s-cari').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { state.s.halaman = 1; muatSummary(); }, 350); });
  $('s-periode').addEventListener('change', () => { state.s.halaman = 1; muatSummary(); });
  segmen('s-status', 'status');
  segmen('s-jenis', 'jenis');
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
    const [so_no, jenis] = s.dataset.status.split('|');
    s.disabled = true;
    ubahStatus([{ so_no, jenis }], !s.classList.contains('sudah'), ulangSemua);
  });
  $('m-sales-isi').addEventListener('change', e => {
    if (e.target.id === 'm-cek-semua') $('m-sales-isi').querySelectorAll('input[data-i]').forEach(c => { c.checked = e.target.checked; });
    hitungPilih();
  });
  $('m-sales-isi').addEventListener('click', e => { if (e.target.id === 'm-lihat-ubah') bukaUbahSales(state.detail.penerima); });
  $('m-sudah').addEventListener('click', () => ubahStatus(terpilih().map(r => ({ so_no: r.so_no, jenis: r.jenis })), true, ulangSemua));
  $('m-belum').addEventListener('click', () => ubahStatus(terpilih().map(r => ({ so_no: r.so_no, jenis: r.jenis })), false, ulangSemua));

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
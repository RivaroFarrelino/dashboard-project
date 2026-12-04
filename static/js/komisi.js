const $ = id => document.getElementById(id);
const state = {
  tab: 'summary', info: null,
  s: { halaman: 1, status: '', data: null, urut: 0, pilih: new Map(), semua: false, filterPilih: null },
  p: { bulan: '', data: null, urut: 0 },
  detail: null,
  bayar: null
};

function tampilPesan(t) {
  $('pesan').textContent = t;
  $('pesan').hidden = !t;
}

let timerToast = null;
function toast(t) {
  $('toast-teks').textContent = t;
  $('toast').hidden = false;
  clearTimeout(timerToast);
  timerToast = setTimeout(() => { $('toast').hidden = true; }, 2600);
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

const gantiSales = r => ada(r.sales_omzet) && r.sales_omzet !== r.sales;
const salesSel = r => `${teks(r.sales)}${gantiSales(r) ? `<div class="small km-dari">dari ${esc(r.sales_omzet)}</div>` : ''}`;

const pilStatus = r => (Number(r.dibayar)
  ? `<span class="km-status sudah" title="${esc([r.dibayar_oleh, r.dibayar_pada].filter(Boolean).join(' · '))}">Sudah</span>`
  : `<button type="button" class="km-status" data-status="${esc(r.so_no)}">Belum</button>`);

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
  sel.innerHTML = '<option value="">Semua periode</option>' + i.periode.map(p => `<option value="${esc(p)}">${namaBulan(p)}</option>`).join('');
  sel.value = pilih;
  if (!state.p.bulan) state.p.bulan = geserBulan(i.bulan || bulanIni(), -1);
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

const bisaPilih = r => !Number(r.dibayar) && ada(r.sales);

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
    <tr><td colspan="12" class="km-ajak" id="s-ajak" hidden></td></tr>
    <tr>
      <th class="cek"><input type="checkbox" id="s-cek-semua" aria-label="Pilih semua di halaman"></th>
      <th>SO</th><th>Kode Project</th><th>Nama Project</th><th>Customer</th><th>Sales</th>
      <th class="num">Kontrak</th><th class="num">DPP</th><th class="num">%</th><th class="num">Komisi</th>
      <th>Tgl Lunas</th><th>Status</th>
    </tr></thead>
    <tbody>${rows.map(r => `
      <tr>
        <td class="cek">${bisaPilih(r) ? `<input type="checkbox" data-pilih="${esc(r.so_no)}" data-nilai="${Number(r.nilai || 0)}" aria-label="Pilih ${esc(r.so_no)}">` : ''}</td>
        <td><b>${esc(r.so_no)}</b></td>
        <td>${teks(r.project_code)}</td>
        <td class="wrap">${teks(r.project_name)}</td>
        <td class="wrap">${teks(r.customer)}</td>
        <td>${salesSel(r)}</td>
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
  $('s-pilih-info').textContent = state.s.semua ? 'Semua SO belum dibayar' : `${fmtAngka.format(n)} SO dipilih`;
  $('s-pilih-nilai').textContent = nilai === null ? 'Sesuai filter' : `Komisi ${fmtAngka.format(nilai)}`;
  const semuaHal = $('s-cek-semua');
  const bisa = d ? d.rows.filter(bisaPilih) : [];
  if (semuaHal && d) {
    const dipilih = bisa.filter(r => state.s.semua || state.s.pilih.has(r.so_no)).length;
    semuaHal.disabled = !bisa.length;
    semuaHal.checked = dipilih > 0 && dipilih === bisa.length;
    semuaHal.indeterminate = dipilih > 0 && dipilih < bisa.length;
  }
  document.querySelectorAll('#tbl-summary input[data-pilih]').forEach(c => { c.checked = state.s.semua || state.s.pilih.has(c.dataset.pilih); });
  const ajak = $('s-ajak');
  if (ajak && d) {
    const halPenuh = bisa.length && bisa.every(r => state.s.pilih.has(r.so_no));
    ajak.hidden = !(state.s.semua || (halPenuh && d.total > d.rows.length));
    ajak.innerHTML = state.s.semua
      ? `Semua SO belum dibayar sesuai filter dipilih. <button type="button" class="km-link" data-ajak="batal">Batal</button>`
      : `${fmtAngka.format(bisa.length)} SO di halaman ini dipilih. <button type="button" class="km-link" data-ajak="semua">Pilih semua yang belum dibayar</button>`;
  }
}

async function muatPayment() {
  const no = ++state.p.urut;
  $('p-bulan').value = state.p.bulan;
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
          <td class="cek">${Number(r.dibayar) ? '' : `<input type="checkbox" data-i="${i}">`}</td>
          <td><b>${esc(r.so_no)}</b></td>
          <td>${teks(r.project_code)}</td>
          <td class="wrap">${teks(r.project_name)}</td>
          <td class="wrap">${teks(r.customer)}</td>
          <td>${r.jenis === 'TIM' ? 'Tim' : 'Sales'}</td>
          <td>${salesSel(r)}</td>
          <td class="num">${angka(r.kontrak)}</td>
          <td class="num">${persenKomisi(r.pct)}</td>
          <td class="num"><b>${angka(r.nilai)}</b></td>
          <td>${tanggal(r.lunas_date)}</td>
          <td>${pilStatus(r)}</td>
        </tr>`).join('')}
      </tbody>
    </table></div>`;
  $('m-sales-foot').hidden = !rows.some(r => !Number(r.dibayar));
  hitungPilih();
}

function terpilih() {
  return [...$('m-sales-isi').querySelectorAll('input[data-i]:checked')].map(c => state.detail.rows[Number(c.dataset.i)]);
}

function hitungPilih() {
  const n = terpilih().length;
  $('m-sales-pilih').textContent = n ? `${fmtAngka.format(n)} dipilih` : 'Pilih SO';
  $('m-sudah').disabled = !n;
}

async function ulangSemua() {
  const tugas = [state.tab === 'summary' ? muatSummary() : muatPayment()];
  if (!$('m-sales').hidden) tugas.push(muatDetail());
  await Promise.all(tugas);
}

const pctTeks = v => (ada(v) ? String(Math.round(Number(v) * 100 * 10000) / 10000).replace('.', ',') : '');
const bacaPct = v => {
  const s = String(v ?? '').trim().replace(',', '.');
  if (!s) return NaN;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : NaN;
};

async function bukaBayar(sasaran) {
  const isi = Array.isArray(sasaran) ? { items: sasaran } : { filter: sasaran };
  state.bayar = null;
  $('m-bayar-sub').textContent = '';
  $('m-bayar-isi').innerHTML = '<div class="loading">Memuat…</div>';
  $('m-bayar-ok').disabled = true;
  bukaModal('m-bayar');
  try {
    const d = await kirimJson('/api/komisi/konfirmasi', isi);
    state.bayar = d.rows.map(r => ({ ...r, pctInput: pctTeks(r.pct) }));
    renderBayar();
  } catch (e) {
    $('m-bayar-isi').innerHTML = `<div class="alert">${esc(e.message)}</div>`;
  }
}

const nilaiBayar = r => {
  const p = bacaPct(r.pctInput);
  return Number.isNaN(p) ? null : Math.round(Number(r.dpp || 0) * p / 100);
};

function ringkasBayar() {
  const rows = state.bayar;
  const salah = rows.some(r => Number.isNaN(bacaPct(r.pctInput)) || !ada(r.penerima));
  const total = rows.reduce((a, r) => a + (nilaiBayar(r) || 0), 0);
  $('m-bayar-total').textContent = angka(total);
  $('m-bayar-ok').disabled = salah;
}

function renderBayar() {
  const rows = state.bayar;
  const nSo = new Set(rows.map(r => r.so_no)).size;
  const nGanti = new Set(rows.filter(gantiSales).map(r => r.so_no)).size;
  $('m-bayar-sub').textContent = `${fmtAngka.format(nSo)} SO`;
  $('m-bayar-isi').innerHTML = `
    <div class="tagih-ringkas small">
      <span>SO <b>${fmtAngka.format(nSo)}</b></span>
      <span>Total <b id="m-bayar-total"></b></span>
      ${nGanti ? `<span class="km-dari">${fmtAngka.format(nGanti)} SO ganti sales</span>` : ''}
    </div>
    <div class="table-wrap"><table class="tbl km-bayar">
      <thead><tr>
        <th>SO</th><th>Nama Project</th><th>Jenis</th><th>Penerima</th><th class="num">DPP</th><th class="num">%</th><th class="num">Komisi</th>
      </tr></thead>
      <tbody>${rows.map((r, i) => {
        const awal = i === 0 || rows[i - 1].so_no !== r.so_no;
        return `
        <tr class="${awal ? 'ubah-awal' : 'ubah-lanjut'}${gantiSales(r) && r.jenis === 'INDIVIDU' ? ' km-ganti' : ''}">
          <td>${awal ? `<b>${esc(r.so_no)}</b><div class="small muted">${tanggal(r.lunas_date)}</div>` : ''}</td>
          <td class="wrap">${awal ? teks(r.project_name) : ''}</td>
          <td>${r.jenis === 'TIM' ? 'Tim' : 'Sales'}</td>
          <td>${teks(r.penerima)}${r.jenis === 'INDIVIDU' && gantiSales(r) ? `<div class="small km-dari">dari ${esc(r.sales_omzet)}</div>` : ''}</td>
          <td class="num">${angka(r.dpp)}</td>
          <td class="num"><input class="km-pct${pctTeks(r.pct_awal ?? r.pct) !== r.pctInput ? ' diubah' : ''}" data-b="${i}" inputmode="decimal" value="${esc(r.pctInput)}" aria-label="Persen komisi ${esc(r.so_no)}"></td>
          <td class="num"><b data-bn="${i}">${angka(nilaiBayar(r))}</b></td>
        </tr>`;
      }).join('')}
      </tbody>
    </table></div>`;
  ringkasBayar();
}

async function simpanBayar() {
  const b = $('m-bayar-ok');
  b.disabled = true;
  b.textContent = 'Memproses…';
  try {
    const rows = state.bayar.map(r => ({ so_no: r.so_no, jenis: r.jenis, penerima: r.penerima, pct: bacaPct(r.pctInput) }));
    const h = await kirimJson('/api/komisi/bayar', { rows });
    tutupModal($('m-bayar'));
    kosongkanPilih();
    toast(`${fmtAngka.format(h.jumlah)} SO dibayar`);
    await ulangSemua();
  } catch (e) {
    toast(e.message);
    b.disabled = false;
  } finally {
    b.textContent = 'Tandai dibayar';
  }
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
    $('m-ubah-isi').innerHTML = `
      <div class="tagih-ringkas small"><span>Perubahan <b>${fmtAngka.format(d.rows.length)}</b></span></div>
      <div class="table-wrap"><table class="tbl">
      <thead><tr><th>Tanggal</th><th>SO</th><th>Nama Project</th><th>Sales</th><th class="num">Komisi</th><th>Penerima</th><th>Status</th><th>Diubah oleh</th></tr></thead>
      <tbody>${d.rows.map(r => {
        const k = r.komisi;
        return `
        <tr>
          <td>${tanggal(r.tanggal)}<div class="small muted">${esc(r.jam || '')}</div></td>
          <td><b>${esc(r.so_no)}</b><div class="small muted">${teks(r.project_code)}</div></td>
          <td class="wrap">${teks(r.project_name)}</td>
          <td><span class="ubah-lama">${nilaiField('sales', r.nilai_lama)}</span> <span class="ubah-panah">→</span> <span class="ubah-baru">${nilaiField('sales', r.nilai_baru)}</span></td>
          <td class="num">${k ? `<b>${angka(k.nilai)}</b><div class="small muted">${persenKomisi(k.pct)}</div>` : '<span class="muted">–</span>'}</td>
          <td>${k ? `${teks(k.penerima)}${ada(k.sales_omzet) && k.sales_omzet !== k.penerima ? `<div class="small km-dari">dari ${esc(k.sales_omzet)}</div>` : ''}` : '<span class="muted">–</span>'}</td>
          <td>${k ? (Number(k.dibayar) ? 'Sudah' : 'Belum') : '<span class="muted">–</span>'}</td>
          <td>${sumberField(r)}</td>
        </tr>`;
      }).join('')}
      </tbody></table></div>`;
  } catch (e) {
    $('m-ubah-isi').innerHTML = `<div class="alert">${esc(e.message)}</div>`;
  }
}

function pilihTab(tab, simpan) {
  if (tab !== 'summary') kosongkanPilih();
  if (!['summary', 'payment'].includes(tab)) tab = 'summary';
  state.tab = tab;
  document.querySelectorAll('.cek-tab').forEach(b => b.classList.toggle('aktif', b.dataset.tab === tab));
  document.querySelectorAll('[data-panel]').forEach(p => { p.hidden = p.dataset.panel !== tab; });
  const tempat = document.querySelector(`[data-panel="${tab}"] [data-os-tempat]`);
  if (tempat && $('os-komisi').parentNode !== tempat) tempat.appendChild($('os-komisi'));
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
    const bisa = d.rows.filter(bisaPilih);
    if (e.target.id === 's-cek-semua') {
      state.s.semua = false;
      bisa.forEach(r => { if (e.target.checked) state.s.pilih.set(r.so_no, r.nilai); else state.s.pilih.delete(r.so_no); });
    } else if (e.target.dataset.pilih) {
      if (state.s.semua) {
        state.s.semua = false;
        bisa.forEach(r => state.s.pilih.set(r.so_no, r.nilai));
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
  $('s-tandai-sudah').addEventListener('click', () => {
    bukaBayar(state.s.semua ? state.s.filterPilih : [...state.s.pilih.keys()].map(so_no => ({ so_no })));
  });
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
    const s = e.target.closest('button[data-status]');
    if (s) bukaBayar([{ so_no: s.dataset.status }]);
  });
  $('m-sales-isi').addEventListener('change', e => {
    if (e.target.id === 'm-cek-semua') $('m-sales-isi').querySelectorAll('input[data-i]').forEach(c => { c.checked = e.target.checked; });
    hitungPilih();
  });
  $('m-sales-isi').addEventListener('click', e => { if (e.target.id === 'm-lihat-ubah') bukaUbahSales(state.detail.penerima); });
  $('m-sudah').addEventListener('click', () => bukaBayar([...new Set(terpilih().map(r => r.so_no))].map(so_no => ({ so_no }))));

  $('m-bayar-isi').addEventListener('input', e => {
    const i = e.target.dataset.b;
    if (i === undefined || !state.bayar) return;
    const r = state.bayar[Number(i)];
    r.pctInput = e.target.value;
    const n = nilaiBayar(r);
    e.target.classList.toggle('salah', n === null);
    e.target.classList.toggle('diubah', pctTeks(r.pct_awal ?? r.pct) !== r.pctInput);
    const sel = $('m-bayar-isi').querySelector(`[data-bn="${i}"]`);
    if (sel) sel.textContent = n === null ? STRIP : angka(n);
    ringkasBayar();
  });
  $('m-bayar-ok').addEventListener('click', simpanBayar);

  document.querySelectorAll('.modal').forEach(m => m.addEventListener('click', e => {
    if (e.target === m || e.target.closest('[data-tutup]')) tutupModal(m);
  }));
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const buka = [...document.querySelectorAll('.modal')].filter(m => !m.hidden).pop();
    if (buka) tutupModal(buka);
  });

  await muatInfo();
  OmzetSales($('os-komisi'), geserBulan((state.info && state.info.bulan) || bulanIni(), -1)).set();
  pilihTab(location.hash.slice(1), false);
});
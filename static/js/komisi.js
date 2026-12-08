const $ = id => document.getElementById(id);
const state = {
  tab: 'summary', info: null, bulan: '', os: null,
  s: { halaman: 1, status: '', data: null, urut: 0, pilih: new Map(), semua: false, filterPilih: null },
  p: { bulan: '', data: null, urut: 0, pilih: new Map() },
  detail: null,
  bayar: null,
  dt: null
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
  ? `<button type="button" class="km-status sudah" data-batal="${esc(r.so_no)}" data-kode="${esc(r.approval_no || r.kode_bayar || '')}" title="${esc([r.dibayar_oleh, r.dibayar_pada, r.approval_no].filter(Boolean).join(' · '))}">Sudah</button>`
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
}

async function muatSummary() {
  const no = ++state.s.urut;
  const p = new URLSearchParams({
    q: $('s-cari').value.trim(), periode: state.bulan, status: state.s.status,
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

const bisaPilih = r => ada(r.sales);
const isiPilih = r => ({ nilai: Number(r.nilai || 0), dibayar: Number(r.dibayar) ? 1 : 0 });

function renderSummary() {
  const { rows, total, halaman, ukuran } = state.s.data;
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
        <td class="cek">${bisaPilih(r) ? `<input type="checkbox" data-pilih="${esc(r.so_no)}" aria-label="Pilih ${esc(r.so_no)}">` : ''}</td>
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

const filterSummary = () => ({ q: $('s-cari').value.trim(), periode: state.bulan, status: state.s.status });

function kosongkanPilih() {
  state.s.pilih.clear();
  state.s.semua = false;
  renderPilih();
}

function renderPilih() {
  const d = state.s.data;
  const pilih = [...state.s.pilih.values()];
  const nSudah = state.s.semua ? 0 : pilih.filter(v => v.dibayar).length;
  const nBelum = state.s.semua ? Number(d ? d.total : 0) : pilih.length - nSudah;
  const n = nBelum + nSudah;
  const nilai = pilih.reduce((a, v) => a + v.nilai, 0);
  $('s-aksi').hidden = !n;
  document.body.classList.toggle('ada-aksi', n > 0);
  $('s-pilih-info').textContent = state.s.semua ? 'Semua SO belum dibayar' : `${fmtAngka.format(n)} SO dipilih`;
  $('s-pilih-nilai').textContent = state.s.semua ? 'Sesuai filter'
    : [nBelum ? `${fmtAngka.format(nBelum)} belum` : '', nSudah ? `${fmtAngka.format(nSudah)} sudah` : '', `Komisi ${fmtAngka.format(nilai)}`].filter(Boolean).join(' · ');
  $('s-tandai-sudah').hidden = !nBelum;
  $('s-batal-bayar').hidden = !nSudah;
  const semuaHal = $('s-cek-semua');
  const bisa = d ? d.rows.filter(bisaPilih) : [];
  const tercentang = r => (state.s.semua ? !Number(r.dibayar) : state.s.pilih.has(r.so_no));
  if (semuaHal && d) {
    const dipilih = bisa.filter(tercentang).length;
    semuaHal.disabled = !bisa.length;
    semuaHal.checked = dipilih > 0 && dipilih === bisa.length;
    semuaHal.indeterminate = dipilih > 0 && dipilih < bisa.length;
  }
  document.querySelectorAll('#tbl-summary input[data-pilih]').forEach(c => {
    const r = d.rows.find(x => x.so_no === c.dataset.pilih);
    c.checked = Boolean(r) && tercentang(r);
  });
  const ajak = $('s-ajak');
  if (ajak && d) {
    const belumHal = bisa.filter(r => !Number(r.dibayar));
    const halPenuh = belumHal.length && belumHal.every(r => state.s.pilih.has(r.so_no));
    ajak.hidden = !(state.s.semua || (halPenuh && d.total > d.rows.length));
    ajak.innerHTML = state.s.semua
      ? `Semua SO belum dibayar sesuai filter dipilih. <button type="button" class="km-link" data-ajak="batal">Batal</button>`
      : `${fmtAngka.format(belumHal.length)} SO di halaman ini dipilih. <button type="button" class="km-link" data-ajak="semua">Pilih semua yang belum dibayar</button>`;
  }
}

async function batalBayarBanyak() {
  const so = [...state.s.pilih.entries()].filter(([, v]) => v.dibayar).map(([k]) => k);
  if (!so.length) return;
  if (!confirm(`Batalkan status dibayar ${fmtAngka.format(so.length)} SO?\n\nKalau ada yang sudah masuk pengajuan DingTalk, form di DingTalk tidak ikut berubah.`)) return;
  const b = $('s-batal-bayar');
  b.disabled = true;
  try {
    const h = await kirimJson('/api/komisi/batal-bayar', { so });
    kosongkanPilih();
    toast(`${fmtAngka.format(h.jumlah)} SO kembali belum dibayar`);
    await ulangSemua();
  } catch (e) {
    toast(e.message);
  } finally {
    b.disabled = false;
  }
}

async function muatPayment() {
  const no = ++state.p.urut;
  $('tbl-payment').innerHTML = '<tbody><tr><td class="loading">Memuat…</td></tr></tbody>';
  try {
    const d = await ambilJson(`/api/komisi/payment?periode=${state.bulan}`);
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
  const jml = k => rows.reduce((a, r) => a + Number(r[k] || 0), 0);
  const total = jml('total'), sudah = jml('nilai_dibayar'), nBaris = jml('n_baris'), nBayar = jml('n_dibayar');
  $('k-total').textContent = ringkas(total);
  $('k-total-sub').textContent = rows.length ? `Sales ${fmtAngka.format(jml('individu'))} · Tim ${fmtAngka.format(jml('tim'))}` : namaBulan(state.bulan);
  $('k-sudah').textContent = ringkas(sudah);
  $('k-sudah-sub').textContent = `${fmtAngka.format(nBayar)} dari ${fmtAngka.format(nBaris)} komisi`;
  $('k-belum').textContent = ringkas(total - sudah);
  $('k-belum-sub').textContent = `${fmtAngka.format(nBaris - nBayar)} komisi · ${fmtAngka.format(rows.length)} penerima`;
  $('p-judul').textContent = `Payment ${namaBulan(state.bulan)}`;
  renderKomisiSales();
  renderCek();
  renderKirim();
  if (!rows.length) {
    $('tbl-payment').innerHTML = `<tbody><tr><td class="loading">Tidak ada pelunasan di ${namaBulan(state.bulan)}.</td></tr></tbody>`;
    renderPilihP();
    return;
  }
  const nol = v => (Number(v) ? angka(v) : '<span class="muted">–</span>');
  $('tbl-payment').innerHTML = `
    <thead><tr>
      <th class="cek"><label class="cek-area"><input type="checkbox" id="p-cek-semua" aria-label="Pilih semua"></label></th>
      <th>Penerima</th><th class="num">SO</th><th class="num">Komisi Sales</th><th class="num">Komisi Tim</th><th class="num">Adjustment</th>
      <th class="num">Total</th><th>Dibayar</th><th></th>
    </tr></thead>
    <tbody>${rows.map(r => {
      const p = r.penerima || '';
      return `
      <tr class="km-p" data-detail="${esc(p)}">
        <td class="cek">${bisaBayar(r) ? `<label class="cek-area"><input type="checkbox" data-pp="${esc(p)}" aria-label="Pilih ${esc(p)}"></label>` : ''}</td>
        <td><b>${teks(r.penerima)}</b></td>
        <td class="num">${fmtAngka.format(r.n_so)}</td>
        <td class="num">${nol(r.individu)}</td>
        <td class="num">${nol(r.tim)}</td>
        <td class="num">${Number(r.adjust) ? `<span class="${Number(r.adjust) > 0 ? 'km-plus' : 'km-minus'}">${Number(r.adjust) > 0 ? '+' : ''}${angka(r.adjust)}</span>` : '<span class="muted">–</span>'}</td>
        <td class="num"><b>${angka(r.total_akhir)}</b></td>
        <td>${barDibayar(r.n_dibayar, r.n_baris)}</td>
        <td>${r.n_perubahan ? `<button type="button" class="badge b-amber km-ubah" data-ubah="${esc(p)}">${r.n_perubahan} perubahan</button>` : ''}</td>
      </tr>`;
    }).join('')}
    </tbody>`;
  renderPilihP();
}

function renderKomisiSales() {
  const rows = (state.p.data ? state.p.data.rows : []).filter(r => Number(r.total_akhir));
  const total = rows.reduce((a, r) => a + Number(r.total_akhir), 0);
  const maks = Math.max(1, ...rows.map(r => Number(r.total_akhir)));
  const dibayar = rows.filter(r => Number(r.n_baris) && Number(r.n_dibayar) >= Number(r.n_baris)).length;
  $('os-komisi').innerHTML = `
    <div class="card os-card">
      <div class="card-head"><h3>Komisi per sales</h3><span class="muted small">${namaBulan(state.bulan)}</span></div>
      <div class="os-ringkas"><span>Total <b>${fmtAngka.format(total)}</b></span><span>Lunas dibayar <b>${fmtAngka.format(dibayar)}</b> dari ${fmtAngka.format(rows.length)}</span></div>
      <div class="os-list">${rows.length ? rows.map(r => {
        const lunas = Number(r.n_baris) && Number(r.n_dibayar) >= Number(r.n_baris);
        const sub = [Number(r.individu) ? `Sales ${fmtAngka.format(r.individu)}` : '', Number(r.tim) ? `Tim ${fmtAngka.format(r.tim)}` : '',
          Number(r.adjust) ? `Adj ${Number(r.adjust) > 0 ? '+' : ''}${fmtAngka.format(r.adjust)}` : ''].filter(Boolean).join(' · ');
        return `
        <div class="os-row km-os" data-detail="${esc(r.penerima || '')}">
          <div class="os-top"><b>${teks(r.penerima)}</b><b>${fmtAngka.format(r.total_akhir)}</b></div>
          <div class="os-track"><div class="os-isi${lunas ? ' os-penuh' : ''}" style="width:${Math.max(1, Number(r.total_akhir) / maks * 100)}%"></div></div>
          <div class="os-sub">${sub}${lunas ? ' · <span class="os-ok">Dibayar</span>' : ''}</div>
        </div>`;
      }).join('') : '<div class="loading">Belum ada komisi.</div>'}</div>
    </div>`;
}

const bisaBayar = r => ada(r.penerima) && (Number(r.n_dibayar) < Number(r.n_baris) || Math.round(Number(r.adjust_belum || 0)) !== 0);

const barDibayar = (n, dari) => {
  const pct = Number(dari) ? Math.round(Number(n) / Number(dari) * 100) : 0;
  return `<div class="pct-cell"><div class="bar ${pct >= 100 ? 'full' : ''}"><span style="width:${pct}%"></span></div><span class="v">${fmtAngka.format(n)}/${fmtAngka.format(dari)}</span></div>`;
};

function renderCek() {
  const cek = (state.p.data.kirim || []).filter(k => Number(k.perlu_cek));
  $('p-cek').innerHTML = cek.map(k => `
    <div class="alert km-cek">
      <span>Pengajuan <b>${esc(k.kode)}</b> (${angka(k.total)}) belum ada balasan dari DingTalk. Sudah masuk di DingTalk?</span>
      <span class="km-cek-aksi">
        <button type="button" class="btn-sm" data-cek="masuk" data-kode="${esc(k.kode)}">Sudah masuk</button>
        <button type="button" class="btn-sm" data-cek="batal" data-kode="${esc(k.kode)}">Tidak masuk</button>
      </span>
    </div>`).join('');
}

function renderKirim() {
  const kirim = (state.p.data.kirim || []).filter(k => k.status === 'TERKIRIM');
  $('p-kirim').innerHTML = kirim.length ? `
    <div class="km-kirim">
      <div class="km-kirim-baris km-kirim-judul"><span>Approval No</span><span>Penerima</span><span class="num">Total</span><span></span></div>
      ${kirim.map(k => `
        <div class="km-kirim-baris">
          <span><b>${teks(k.approval_no)}</b><div class="small muted">${esc(k.kode)}</div></span>
          <span>${teks(k.penerima)}</span>
          <span class="num"><b>${angka(Number(k.total) - Number(k.pot_pph || 0))}</b></span>
          <span class="muted small">${esc(k.dibuat_oleh)} · ${tanggal(k.pada)} ${esc(String(k.pada || '').slice(11, 16))}</span>
        </div>`).join('')}
    </div>` : '';
}

function kosongkanPilihP() {
  state.p.pilih.clear();
  renderPilihP();
}

function renderPilihP() {
  const d = state.p.data;
  const bisa = d ? d.rows.filter(bisaBayar) : [];
  [...state.p.pilih.keys()].forEach(p => { if (!bisa.some(r => r.penerima === p)) state.p.pilih.delete(p); });
  const n = state.p.pilih.size;
  const nilai = [...state.p.pilih.values()].reduce((a, v) => a + Number(v || 0), 0);
  $('p-aksi').hidden = !n || state.tab !== 'payment';
  document.body.classList.toggle('ada-aksi', !$('p-aksi').hidden || !$('s-aksi').hidden);
  $('p-pilih-info').textContent = `${fmtAngka.format(n)} sales dipilih`;
  $('p-pilih-nilai').textContent = `Belum dibayar ${fmtAngka.format(nilai)}`;
  document.querySelectorAll('#tbl-payment input[data-pp]').forEach(c => { c.checked = state.p.pilih.has(c.dataset.pp); });
  const semua = $('p-cek-semua');
  if (semua) {
    semua.disabled = !bisa.length;
    semua.checked = n > 0 && n === bisa.length;
    semua.indeterminate = n > 0 && n < bisa.length;
  }
}

const belumDibayar = r => Number(r.total || 0) - Number(r.nilai_dibayar || 0) + Number(r.adjust_belum || 0);

const buatToken = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`);
const angkaBulat = v => Number(String(v ?? '').replace(/\D/g, '')) || 0;

async function bukaDingtalk() {
  const penerima = state.p.data.rows.map(r => r.penerima).filter(p => state.p.pilih.has(p));
  if (!penerima.length) return;
  state.dt = null;
  $('m-dt-isi').innerHTML = '<div class="loading">Memuat…</div>';
  $('m-dt-kirim').disabled = true;
  bukaModal('m-dt');
  try {
    const d = await kirimJson('/api/komisi/dingtalk/draf', { periode: state.bulan, penerima });
    state.dt = {
      token: buatToken(), periode: state.bulan, draf: d, kirim: false,
      baris: d.baris.map(b => ({ ...b, asal: b.nilai, grup: b.kunci.split('|')[1] || '' }))
    };
    renderDingtalk();
  } catch (e) {
    $('m-dt-isi').innerHTML = `<div class="alert">${esc(e.message)}</div>`;
  }
}

function opsiDatalist(id, nilai) {
  return `<datalist id="${id}">${[...new Set(nilai.filter(Boolean))].map(v => `<option value="${esc(v)}"></option>`).join('')}</datalist>`;
}

function htmlBarisDt(b, i) {
  const ubah = b.kunci && b.nilai !== b.asal;
  return `
    <tr data-r="${i}">
      <td class="dt-no">${i + 1}</td>
      <td><textarea class="dt-in dt-ta" data-f="proyek" rows="1" maxlength="200" aria-label="Proyek baris ${i + 1}">${esc(b.proyek)}</textarea>${b.kunci ? `<div class="dt-so">${[b.n_so ? `${fmtAngka.format(b.n_so)} SO` : '', b.adj ? `adjustment ${b.adj > 0 ? '+' : ''}${fmtAngka.format(b.adj)}` : ''].filter(Boolean).join(' · ')}</div>` : ''}</td>
      <td><input class="dt-in" data-f="penerima" list="dl-penerima" value="${esc(b.penerima)}" maxlength="100" aria-label="Penerima baris ${i + 1}"></td>
      <td class="num"><input class="dt-in dt-nilai${ubah ? ' diubah' : ''}" data-f="nilai" inputmode="numeric" value="${b.nilai ? fmtAngka.format(b.nilai) : ''}" ${ubah ? `title="Awal ${fmtAngka.format(b.asal)}"` : ''} aria-label="Nilai baris ${i + 1}"></td>
      <td><textarea class="dt-in dt-ta" data-f="ket" rows="1" maxlength="200" aria-label="Ket baris ${i + 1}">${esc(b.ket)}</textarea></td>
      <td class="dt-aksi">
        <button type="button" class="ds-hapus" data-dt="salin" title="Copy" aria-label="Copy baris ${i + 1}"><svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg></button>
        <button type="button" class="ds-hapus" data-dt="hapus" title="Delete" aria-label="Hapus baris ${i + 1}"><svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg></button>
      </td>
    </tr>`;
}

function htmlGrupDt(baris) {
  return baris.map((b, i) => {
    const awal = i === 0 || baris[i - 1].grup !== b.grup;
    return `${awal ? `<tr class="dt-grup"><td colspan="3"><b>${esc(b.grup ? b.penerima : 'Tambahan')}</b></td><td class="num"><b data-sub="${esc(b.grup)}"></b></td><td colspan="2"></td></tr>` : ''}${htmlBarisDt(b, i)}`;
  }).join('');
}

function renderDingtalk(pesan) {
  const { draf, baris } = state.dt;
  $('m-dt-isi').innerHTML = `
    ${pesan ? `<div class="alert">${esc(pesan)}</div>` : ''}
    <div class="dt-form">
      <label class="dt-f"><span><i>*</i>Jenis</span><select class="dt-in" disabled><option>${esc(draf.jenis)}</option></select></label>
      <label class="dt-f"><span><i>*</i>Divisi</span><select class="dt-in" disabled><option>${esc(draf.divisi)}</option></select></label>
      <label class="dt-f"><span>Periode</span><input class="dt-in" id="dt-periode" value="${esc(state.dt.periodeTeks ?? draf.periode_teks)}" maxlength="60"></label>
      <div class="dt-f">
        <span>${esc(draf.jenis)}</span>
        <div class="table-wrap"><table class="tbl dt-tbl">
          <colgroup><col style="width:40px"><col style="width:30%"><col style="width:150px"><col style="width:150px"><col><col style="width:76px"></colgroup>
          <thead><tr><th class="dt-no"></th><th><i>*</i>Proyek</th><th><i>*</i>Penerima</th><th class="num"><i>*</i>Nilai</th><th>Ket.</th><th class="dt-aksi"></th></tr></thead>
          <tbody id="dt-baris">${htmlGrupDt(baris)}</tbody>
          <tfoot><tr><td></td><td colspan="2"><b>Total</b></td><td class="num"><b id="dt-total"></b></td><td colspan="2"></td></tr></tfoot>
        </table></div>
        <button type="button" class="btn-sm dt-tambah" id="dt-tambah">+ Tambah</button>
      </div>
      <label class="dt-f"><span>Pot. PPh</span><input class="dt-in dt-angka" id="dt-pph" inputmode="numeric" value="${state.dt.pph ? fmtAngka.format(state.dt.pph) : ''}"></label>
      <label class="dt-f"><span>Grand Total</span><input class="dt-in" id="dt-grand" readonly tabindex="-1"></label>
      <label class="dt-f"><span>Notes</span><input class="dt-in" id="dt-notes" value="${esc(state.dt.notes || '')}" maxlength="300"></label>
    </div>
    ${opsiDatalist('dl-penerima', draf.baris.map(b => b.penerima))}`;
  $('m-dt-isi').querySelectorAll('.dt-ta').forEach(tinggiOtomatis);
  hitungDingtalk();
}

function tinggiOtomatis(el) {
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight + 2}px`;
}

function hitungDingtalk() {
  const { baris } = state.dt;
  const total = baris.reduce((a, b) => a + (Number(b.nilai) || 0), 0);
  $('dt-total').textContent = fmtAngka.format(total);
  const pph = Number(state.dt.pph) || 0;
  $('dt-grand').value = fmtAngka.format(total - pph);
  $('dt-pph').classList.toggle('salah', pph > total);
  const sub = {};
  baris.forEach(b => { sub[b.grup] = (sub[b.grup] || 0) + (Number(b.nilai) || 0); });
  $('m-dt-isi').querySelectorAll('[data-sub]').forEach(el => { el.textContent = fmtAngka.format(sub[el.dataset.sub] || 0); });
  const lengkap = pph <= total && baris.length > 0 && baris.every(b => b.proyek.trim() && b.penerima.trim() && Number(b.nilai) > 0);
  $('m-dt-kirim').disabled = !lengkap || state.dt.kirim;
}

function ubahBarisDt(aksi, i) {
  const { baris } = state.dt;
  if (aksi === 'hapus') baris.splice(i, 1);
  if (aksi === 'salin') baris.splice(i + 1, 0, { ...baris[i], kunci: '', n_so: 0, asal: 0 });
  if (aksi === 'tambah') baris.push({ grup: '', kunci: '', proyek: state.dt.draf.proyek || '', penerima: '', nilai: 0, ket: state.dt.draf.ket || '', n_so: 0, asal: 0 });
  simpanFormDt();
  renderDingtalk();
}

function simpanFormDt() {
  if (!$('dt-periode')) return;
  state.dt.periodeTeks = $('dt-periode').value;
  state.dt.notes = $('dt-notes').value;
}

async function kirimDingtalk() {
  if (!state.dt || state.dt.kirim) return;
  simpanFormDt();
  const b = $('m-dt-kirim');
  state.dt.kirim = true;
  b.disabled = true;
  b.classList.add('proses');
  $('m-dt-kirim-teks').textContent = 'Mengirim…';
  try {
    const h = await kirimJson('/api/komisi/dingtalk', {
      token: state.dt.token, periode: state.dt.periode, periode_teks: state.dt.periodeTeks.trim(), notes: state.dt.notes.trim(), pot_pph: Number(state.dt.pph) || 0,
      baris: state.dt.baris.map(x => ({ kunci: x.kunci, proyek: x.proyek.trim(), penerima: x.penerima.trim(), nilai: Number(x.nilai), ket: x.ket.trim() }))
    });
    tutupModal($('m-dt'));
    kosongkanPilihP();
    toast(h.cek ? h.pesan : `Terkirim ke DingTalk · ${h.kode}`);
    await ulangSemua();
  } catch (e) {
    state.dt.token = buatToken();
    state.dt.kirim = false;
    renderDingtalk(e.message);
    $('m-dt-isi').scrollTop = 0;
  } finally {
    b.classList.remove('proses');
    $('m-dt-kirim-teks').textContent = 'Kirim ke DingTalk';
  }
}

async function cekKirim(kode, aksi, tombol) {
  if (aksi === 'batal' && !confirm(`Pengajuan ${kode} tidak masuk DingTalk? Komisinya kembali jadi belum dibayar.`)) return;
  tombol.disabled = true;
  try {
    await kirimJson('/api/komisi/dingtalk/cek', { kode, aksi });
    toast(aksi === 'masuk' ? `${kode} ditandai terkirim` : `${kode} dibatalkan`);
    await ulangSemua();
  } catch (e) {
    toast(e.message);
    tombol.disabled = false;
  }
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
  $('m-sales-sub').textContent = namaBulan(state.bulan);
  $('m-sales-isi').innerHTML = '<div class="loading">Memuat…</div>';
  $('m-sales-foot').hidden = true;
  bukaModal('m-sales');
  await muatDetail();
}

async function muatDetail() {
  const { penerima } = state.detail;
  try {
    const d = await ambilJson(`/api/komisi/payment/detail?${new URLSearchParams({ periode: state.bulan, penerima })}`);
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
      <span class="km-unduh-sales"><a class="btn-sm" href="/api/komisi/export?${new URLSearchParams({ periode: state.bulan, penerima: state.detail.penerima || '' })}">
        <svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>Unduh Excel</a></span>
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
  const tugas = [muatPayment()];
  if (state.tab === 'summary') tugas.push(muatSummary());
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

async function batalBayar(tombol) {
  const so = tombol.dataset.batal;
  const kode = tombol.dataset.kode;
  const tanya = kode
    ? `Batalkan status dibayar ${so}?\n\nSO ini sudah masuk pengajuan DingTalk ${kode}. Form di DingTalk tidak ikut berubah.`
    : `Batalkan status dibayar ${so}?`;
  if (!confirm(tanya)) return;
  tombol.disabled = true;
  try {
    await kirimJson('/api/komisi/batal-bayar', { so: [so] });
    toast(`${so} kembali belum dibayar`);
    await ulangSemua();
  } catch (e) {
    toast(e.message);
    tombol.disabled = false;
  }
}

async function bukaAdjust() {
  state.adj = null;
  $('m-adj-sub').textContent = namaBulan(state.bulan);
  $('m-adj-isi').innerHTML = '<div class="loading">Memuat…</div>';
  bukaModal('m-adj');
  await muatAdjust();
}

async function muatAdjust(pesan) {
  try {
    const d = await ambilJson(`/api/komisi/adjust?${new URLSearchParams({ periode: state.bulan })}`);
    state.adj = { ...d, form: state.adj ? state.adj.form : { dari: '', ke: '', nilai: '', catatan: '' } };
    renderAdjust(pesan);
  } catch (e) {
    $('m-adj-isi').innerHTML = `<div class="alert">${esc(e.message)}</div>`;
  }
}

function renderAdjust(pesan) {
  const { rows, penerima, sales, form } = state.adj;
  const totalP = new Map((state.p.data ? state.p.data.rows : []).map(r => [r.penerima, Number(r.total_akhir)]));
  const opsi = (list, pilih, kosong) => `<option value="">${kosong}</option>${list.map(v => `<option value="${esc(v)}"${v === pilih ? ' selected' : ''}>${esc(v)}${totalP.has(v) ? ` · ${fmtAngka.format(totalP.get(v))}` : ''}</option>`).join('')}`;
  const tujuan = [...new Set([...penerima, ...sales])].sort();
  $('m-adj-isi').innerHTML = `
    ${pesan ? `<div class="alert">${esc(pesan)}</div>` : ''}
    <div class="adj-form">
      <label class="dt-f"><span>Dari</span><select class="dt-in" id="adj-dari">${opsi(penerima, form.dari, 'Pilih sales')}</select></label>
      <label class="dt-f"><span>Ke</span><select class="dt-in" id="adj-ke">${opsi(tujuan, form.ke, 'Pilih sales')}</select></label>
      <label class="dt-f"><span>Nilai</span><input class="dt-in dt-angka" id="adj-nilai" inputmode="numeric" value="${form.nilai ? fmtAngka.format(form.nilai) : ''}"></label>
      <label class="dt-f adj-catatan"><span>Catatan</span><input class="dt-in" id="adj-catatan" maxlength="200" value="${esc(form.catatan)}"></label>
      <button type="button" class="btn-utama btn-utama-auto" id="adj-simpan">Simpan</button>
    </div>
    ${rows.length ? `
    <div class="table-wrap"><table class="tbl">
      <thead><tr><th>Dari</th><th>Ke</th><th class="num">Nilai</th><th>Catatan</th><th>Oleh</th><th></th></tr></thead>
      <tbody>${rows.map(r => `
        <tr>
          <td>${teks(r.dari)}</td><td>${teks(r.ke)}</td><td class="num"><b>${angka(r.nilai)}</b></td>
          <td class="wrap">${teks(r.catatan)}</td>
          <td class="muted small">${esc(r.dibuat_oleh)} · ${tanggal(r.pada)}</td>
          <td class="num">${Number(r.terkunci) ? '<span class="muted small">Dibayar</span>' : `<button type="button" class="ds-hapus" data-adj-hapus="${r.id}" title="Hapus" aria-label="Hapus"><svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg></button>`}</td>
        </tr>`).join('')}
      </tbody>
    </table></div>` : ''}`;
}

async function simpanAdjust() {
  const f = state.adj.form;
  f.dari = $('adj-dari').value;
  f.ke = $('adj-ke').value;
  f.nilai = angkaBulat($('adj-nilai').value);
  f.catatan = $('adj-catatan').value.trim();
  if (!f.dari || !f.ke || !f.nilai) { renderAdjust('Isi Dari, Ke, dan Nilai.'); return; }
  $('adj-simpan').disabled = true;
  try {
    await kirimJson('/api/komisi/adjust', { periode: state.bulan, ...f });
    state.adj.form = { dari: '', ke: '', nilai: '', catatan: '' };
    toast('Adjustment tersimpan');
    await Promise.all([muatAdjust(), muatPayment()]);
  } catch (e) {
    renderAdjust(e.message);
  }
}

async function hapusAdjust(id, tombol) {
  if (!confirm('Hapus adjustment ini?')) return;
  tombol.disabled = true;
  try {
    await kirimJson('/api/komisi/adjust/hapus', { id });
    toast('Adjustment dihapus');
    await Promise.all([muatAdjust(), muatPayment()]);
  } catch (e) {
    toast(e.message);
    tombol.disabled = false;
  }
}

async function bukaUbahSales(sales) {
  $('m-ubah-judul').textContent = 'Perubahan Sales';
  $('m-ubah-sub').textContent = [namaBulan(state.bulan), sales].filter(Boolean).join(' · ');
  $('m-ubah-isi').innerHTML = '<div class="loading">Memuat…</div>';
  bukaModal('m-ubah');
  try {
    const d = await ambilJson(`/api/perubahan/sales?${new URLSearchParams({ periode: state.bulan, sales: sales || '' })}`);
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

function linkUnduh() {
  $('k-unduh').href = `/api/komisi/export?periode=${encodeURIComponent(state.bulan)}`;
}

function gantiBulan(b) {
  state.bulan = b;
  linkUnduh();
  try { localStorage.setItem('komisi_bulan', b); } catch (e) {}
  state.s.halaman = 1;
  kosongkanPilih();
  kosongkanPilihP();
  muatPayment();
  if (state.tab === 'summary') muatSummary();
}

function pilihTab(tab, simpan) {
  if (tab !== 'summary') kosongkanPilih();
  if (!['summary', 'payment'].includes(tab)) tab = 'summary';
  state.tab = tab;
  kosongkanPilihP();
  document.querySelectorAll('.cek-tab').forEach(b => b.classList.toggle('aktif', b.dataset.tab === tab));
  document.querySelectorAll('[data-panel]').forEach(p => { p.hidden = p.dataset.panel !== tab; });
  if (simpan) history.replaceState(null, '', `#${tab}`);
  tampilPesan(state.info && !state.info.aktif ? 'Brand ini belum punya aturan komisi.' : '');
  if (tab === 'summary') muatSummary();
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
  $('tbl-summary').addEventListener('change', e => {
    const d = state.s.data;
    const bisa = d.rows.filter(bisaPilih);
    if (e.target.id === 's-cek-semua') {
      state.s.semua = false;
      bisa.forEach(r => { if (e.target.checked) state.s.pilih.set(r.so_no, isiPilih(r)); else state.s.pilih.delete(r.so_no); });
    } else if (e.target.dataset.pilih) {
      if (state.s.semua) {
        state.s.semua = false;
        bisa.filter(r => !Number(r.dibayar)).forEach(r => state.s.pilih.set(r.so_no, isiPilih(r)));
      }
      const r = d.rows.find(x => x.so_no === e.target.dataset.pilih);
      if (e.target.checked && r) state.s.pilih.set(r.so_no, isiPilih(r));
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
    bukaBayar(state.s.semua ? state.s.filterPilih : [...state.s.pilih.entries()].filter(([, v]) => !v.dibayar).map(([so_no]) => ({ so_no })));
  });
  $('s-batal-bayar').addEventListener('click', batalBayarBanyak);
  segmen('s-status', 'status');
  $('s-prev').addEventListener('click', () => { state.s.halaman -= 1; muatSummary(); });
  $('s-next').addEventListener('click', () => { state.s.halaman += 1; muatSummary(); });
  document.querySelectorAll('.cek-tab').forEach(b => b.addEventListener('click', () => { if (b.dataset.tab !== state.tab) pilihTab(b.dataset.tab, true); }));

  $('p-ubah-sales').addEventListener('click', () => bukaUbahSales(''));
  $('p-adjust').addEventListener('click', bukaAdjust);
  $('m-adj-isi').addEventListener('click', e => {
    if (e.target.closest('#adj-simpan')) { simpanAdjust(); return; }
    const h = e.target.closest('[data-adj-hapus]');
    if (h) hapusAdjust(Number(h.dataset.adjHapus), h);
  });
  $('m-adj-isi').addEventListener('focusout', e => {
    if (e.target.id === 'adj-nilai') { const n = angkaBulat(e.target.value); e.target.value = n ? fmtAngka.format(n) : ''; }
  });
  $('os-komisi').addEventListener('click', e => {
    const r = e.target.closest('[data-detail]');
    if (r) bukaSales(r.dataset.detail);
  });
  $('tbl-payment').addEventListener('click', e => {
    const u = e.target.closest('[data-ubah]');
    if (u) { bukaUbahSales(u.dataset.ubah); return; }
    if (e.target.closest('.cek-area')) return;
    const r = e.target.closest('tr[data-detail]');
    if (r) bukaSales(r.dataset.detail);
  });
  $('tbl-payment').addEventListener('change', e => {
    const rows = state.p.data ? state.p.data.rows : [];
    if (e.target.id === 'p-cek-semua') {
      rows.filter(bisaBayar).forEach(r => { if (e.target.checked) state.p.pilih.set(r.penerima, belumDibayar(r)); else state.p.pilih.delete(r.penerima); });
    } else if (e.target.dataset.pp !== undefined) {
      const r = rows.find(x => x.penerima === e.target.dataset.pp);
      if (e.target.checked && r) state.p.pilih.set(r.penerima, belumDibayar(r)); else state.p.pilih.delete(e.target.dataset.pp);
    }
    renderPilihP();
  });
  $('p-pilih-batal').addEventListener('click', kosongkanPilihP);
  $('p-bayar').addEventListener('click', bukaDingtalk);
  $('p-cek').addEventListener('click', e => {
    const b = e.target.closest('button[data-cek]');
    if (b) cekKirim(b.dataset.kode, b.dataset.cek, b);
  });

  $('m-dt-isi').addEventListener('input', e => {
    if (!state.dt) return;
    const tr = e.target.closest('tr[data-r]');
    if (!tr || !e.target.dataset.f) return;
    const b = state.dt.baris[Number(tr.dataset.r)];
    const f = e.target.dataset.f;
    if (f === 'nilai') {
      b.nilai = angkaBulat(e.target.value);
      e.target.classList.toggle('diubah', Boolean(b.kunci) && b.nilai !== b.asal);
      e.target.title = b.kunci && b.nilai !== b.asal ? `Awal ${fmtAngka.format(b.asal)}` : '';
    } else {
      b[f] = e.target.value;
      if (e.target.classList.contains('dt-ta')) tinggiOtomatis(e.target);
    }
    hitungDingtalk();
  });
  $('m-dt-isi').addEventListener('input', e => {
    if (!state.dt || e.target.id !== 'dt-pph') return;
    state.dt.pph = angkaBulat(e.target.value);
    hitungDingtalk();
  });
  $('m-dt-isi').addEventListener('focusout', e => {
    if (e.target.id === 'dt-pph' || (e.target.dataset && e.target.dataset.f === 'nilai')) {
      const n = angkaBulat(e.target.value);
      e.target.value = n ? fmtAngka.format(n) : '';
    }
  });
  $('m-dt-isi').addEventListener('click', e => {
    if (!state.dt || state.dt.kirim) return;
    if (e.target.closest('#dt-tambah')) { ubahBarisDt('tambah'); return; }
    const a = e.target.closest('[data-dt]');
    if (a) ubahBarisDt(a.dataset.dt, Number(a.closest('tr[data-r]').dataset.r));
  });
  $('m-dt-kirim').addEventListener('click', kirimDingtalk);

  document.addEventListener('click', e => {
    const s = e.target.closest('button[data-status]');
    if (s) bukaBayar([{ so_no: s.dataset.status }]);
    const x = e.target.closest('button[data-batal]');
    if (x) batalBayar(x);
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

  let simpan = '';
  try { simpan = localStorage.getItem('komisi_bulan') || ''; } catch (e) {}
  state.bulan = /^\d{4}-\d{2}$/.test(simpan) && simpan <= bulanIni() ? simpan : geserBulan(bulanIni(), -1);
  pilihBulan($('bulan-pilih'), { nilai: state.bulan, maks: bulanIni(), ubah: gantiBulan });
  linkUnduh();
  await muatInfo();
  muatPayment();
  pilihTab(location.hash.slice(1), false);
});
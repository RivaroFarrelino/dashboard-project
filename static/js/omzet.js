const $ = id => document.getElementById(id);
const SVG_NS = 'http://www.w3.org/2000/svg';
const state = { bulan: [], dari: '', sampai: '', sales: '', rows: [], sales_list: [], satuBulan: false, closing: null, noMuat: 0, noSeri: 0 };

function tampilPesan(t) {
  $('pesan').textContent = t;
  $('pesan').hidden = !t;
}

const bulanPanjang = v => {
  const [y, m] = v.split('-');
  return new Date(Number(y), Number(m) - 1, 1).toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
};

const bulanSebelum = v => {
  const [y, m] = v.split('-').map(Number);
  const d = new Date(y, m - 2, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

const deretBulan = (akhir, n) => {
  const out = [akhir];
  while (out.length < n) out.unshift(bulanSebelum(out[0]));
  return out;
};

const isoTgl = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const akhirBulan = b => { const [y, m] = b.split('-').map(Number); return isoTgl(new Date(y, m, 0)); };
const rentangBulan = b => [`${b}-01`, akhirBulan(b)];
const validTgl = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && !Number.isNaN(new Date(`${v}T00:00:00`).getTime());

function rentangCepat(kode) {
  const now = new Date();
  const y = now.getFullYear(), m = now.getMonth();
  if (kode === 'bulan-ini') return [isoTgl(new Date(y, m, 1)), isoTgl(new Date(y, m + 1, 0))];
  if (kode === 'bulan-lalu') return [isoTgl(new Date(y, m - 1, 1)), isoTgl(new Date(y, m, 0))];
  if (kode === 'ytd') return [`${y}-01-01`, isoTgl(now)];
  if (kode === 'tahun-lalu') return [`${y - 1}-01-01`, `${y - 1}-12-31`];
  return null;
}

function bulanTunggal() {
  const { dari, sampai } = state;
  const b = dari.slice(0, 7);
  return dari === `${b}-01` && sampai === akhirBulan(b) ? b : null;
}

function labelPeriode() {
  const b = bulanTunggal();
  if (b) return bulan(b);
  return `${tanggal(state.dari)} – ${tanggal(state.sampai)}`;
}

function isiKontrol() {
  $('f-dari').value = state.dari;
  $('f-sampai').value = state.sampai;
  const sales = $('f-sales');
  if (state.sales && ![...sales.options].some(o => o.value === state.sales)) sales.add(new Option(state.sales, state.sales));
  sales.value = state.sales;
  sales.classList.toggle('ada', Boolean(state.sales));
  document.querySelectorAll('#cepat .chip-f').forEach(c => {
    const r = rentangCepat(c.dataset.v);
    const aktif = r && r[0] === state.dari && r[1] === state.sampai;
    c.classList.toggle('aktif', aktif);
    c.setAttribute('aria-pressed', aktif);
  });
}

function simpanUrl() {
  const p = new URLSearchParams({ dari: state.dari, sampai: state.sampai });
  if (state.sales) p.set('sales', state.sales);
  history.replaceState(null, '', `/omzet?${p}`);
}

async function muatSeri() {
  const no = ++state.noSeri;
  const qs = state.sales ? `?sales=${encodeURIComponent(state.sales)}` : '';
  const data = await ambilJson(`/api/omzet/bulan${qs}`);
  if (no === state.noSeri) state.bulan = data;
}

async function init() {
  const p = new URLSearchParams(location.search);
  state.sales = (p.get('sales') || '').trim();
  try {
    await muatSeri();
  } catch (e) {
    tampilPesan(e.message);
    return;
  }
  const bulanUrl = p.get('bulan');
  if (validTgl(p.get('dari')) && validTgl(p.get('sampai'))) {
    state.dari = p.get('dari');
    state.sampai = p.get('sampai');
  } else if (/^\d{4}-\d{2}$/.test(bulanUrl || '')) {
    [state.dari, state.sampai] = rentangBulan(bulanUrl);
  } else {
    const terakhir = state.bulan.length ? state.bulan[state.bulan.length - 1].bulan : isoTgl(new Date()).slice(0, 7);
    [state.dari, state.sampai] = rentangBulan(terakhir);
  }
  ambilJson('/api/projects/opsi').then(o => {
    const sel = $('f-sales');
    o.sales.forEach(v => { if (![...sel.options].some(x => x.value === v)) sel.add(new Option(v, v)); });
    sel.value = state.sales;
  }).catch(() => {});
  muat();
}

function setRentang(dari, sampai) {
  if (dari > sampai) [dari, sampai] = [sampai, dari];
  state.dari = dari;
  state.sampai = sampai;
  muat();
}

async function muat(seriBaru = false) {
  const no = ++state.noMuat;
  isiKontrol();
  simpanUrl();
  tampilPesan('');
  $('tbl-omzet').classList.add('memuat');
  if (!state.rows.length) $('tbl-omzet').innerHTML = '<tbody><tr><td class="loading">Memuat data omzet…</td></tr></tbody>';
  try {
    if (seriBaru) await muatSeri();
    if (no !== state.noMuat) return;
    const bl = state.sampai.slice(0, 7);
    if (seriBaru || state.osBulan !== bl) { state.osBulan = bl; os.set(bl, state.sales); }
    renderKpiDasar();
    renderChart();
    const p = new URLSearchParams({ dari: state.dari, sampai: state.sampai });
    if (state.sales) p.set('sales', state.sales);
    const data = await ambilJson(`/api/omzet?${p}`);
    if (no !== state.noMuat) return;
    state.rows = data.rows;
    state.sales_list = data.sales;
    state.satuBulan = data.satu_bulan;
    renderKpiDetail();
    renderTabel();
    renderPerubahan();
  } catch (e) {
    if (no !== state.noMuat) return;
    tampilPesan(e.message);
    state.rows = [];
    $('tbl-omzet').innerHTML = '';
    $('tbl-ubah').innerHTML = '';
  } finally {
    if (no === state.noMuat) {
      $('tbl-omzet').classList.remove('memuat');
    }
  }
}

const nilaiBulan = b => {
  const r = state.bulan.find(x => x.bulan === b);
  return r ? Number(r.omzet) : 0;
};

function renderKpiDasar() {
  const b = bulanTunggal();
  const bAkhir = state.sampai.slice(0, 7);
  $('k-label').textContent = b ? 'Omzet bulan' : 'Omzet periode';
  if (b) {
    const ini = nilaiBulan(b);
    const lalu = nilaiBulan(bulanSebelum(b));
    const sekarang = new Date();
    const berjalan = b === `${sekarang.getFullYear()}-${String(sekarang.getMonth() + 1).padStart(2, '0')}`;
    if (berjalan) {
      $('k-delta').textContent = `Bulan berjalan · ${bulan(bulanSebelum(b))}: ${ringkas(lalu)}`;
    } else if (lalu) {
      const d = (ini - lalu) / Math.abs(lalu) * 100;
      $('k-delta').innerHTML = `<span class="${d < 0 ? 'turun' : 'naik'}">${d < 0 ? '▼' : '▲'} ${fmtPersen.format(Math.abs(d))}%</span> vs ${bulan(bulanSebelum(b))}`;
    } else {
      $('k-delta').textContent = `Tidak ada omzet di ${bulan(bulanSebelum(b))}`;
    }
  } else {
    $('k-delta').textContent = labelPeriode();
  }
  const tahun = bAkhir.slice(0, 4);
  const ytd = state.bulan.filter(x => x.bulan.startsWith(tahun) && x.bulan <= bAkhir).reduce((a, x) => a + Number(x.omzet), 0);
  $('k-ytd').innerHTML = ringkas(ytd);
  $('k-ytd').title = fmtAngka.format(ytd);
  $('k-ytd-sub').textContent = `Jan – ${bulan(bAkhir)}`;
}

function renderKpiDetail() {
  const ev = state.rows.flatMap(r => r.omzet.filter(o => o.masuk));
  const total = ev.reduce((a, o) => a + Number(o.nilai), 0);
  $('k-omzet').innerHTML = ringkas(total);
  const diakui = ev.filter(o => Number(o.ke) === 1).reduce((a, o) => a + Number(o.nilai), 0);
  $('k-omzet-sub').textContent = `Diakui ${fmtAngka.format(diakui)} · Perubahan ${fmtAngka.format(total - diakui)}`;
  $('k-omzet').title = fmtAngka.format(total);
  const baru = ev.filter(o => Number(o.ke) === 1).length;
  $('k-jml').textContent = fmtAngka.format(ev.length);
  $('k-jml-sub').textContent = `${baru} omzet diakui · ${ev.length - baru} perubahan · ${state.rows.length} SO`;
  $('k-rata').innerHTML = ev.length ? ringkas(total / ev.length) : STRIP;
  const list = state.sales_list;
  $('k-sales').textContent = fmtAngka.format(list.length);
  if (state.satuBulan) {
    const adaGrup = list.filter(s => s.grup);
    const capai = adaGrup.filter(s => s.achieve).length;
    $('k-sales-sub').textContent = `${capai} dari ${adaGrup.length} sales achieve`;
  } else {
    $('k-sales-sub').textContent = labelPeriode();
  }
}

function renderChart() {
  const el = $('chart-bulan');
  const bDari = state.dari.slice(0, 7), bSampai = state.sampai.slice(0, 7);
  const seri = deretBulan(bSampai, 12).map(b => ({ bulan: b, nilai: nilaiBulan(b) }));
  const W = 640, H = 240, padL = 52, padR = 8, padT = 12, padB = 28;
  const maks = Math.max(...seri.map(s => s.nilai), 1);
  const min = Math.min(...seri.map(s => s.nilai), 0);
  const skala = v => padT + (maks - v) / (maks - min) * (H - padT - padB);
  const y0 = skala(0);
  const lebarSlot = (W - padL - padR) / seri.length;
  const lebarBar = Math.min(28, lebarSlot - 6);
  const langkah = maks / 4;
  let grid = '';
  for (let i = 0; i <= 4; i++) {
    const v = langkah * i;
    const y = skala(v);
    grid += `<line x1="${padL}" x2="${W - padR}" y1="${y}" y2="${y}" class="grid"/>`;
    grid += `<text x="${padL - 8}" y="${y + 4}" class="axis" text-anchor="end">${ringkasSumbu(v).replace('Rp ', '')}</text>`;
  }
  const bars = seri.map((s, i) => {
    const x = padL + i * lebarSlot + (lebarSlot - lebarBar) / 2;
    const y = Math.min(skala(s.nilai), y0);
    const h = Math.max(Math.abs(skala(s.nilai) - y0), s.nilai ? 2 : 0);
    const r = Math.min(4, lebarBar / 2, h);
    const atas = s.nilai >= 0;
    const path = atas
      ? `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + lebarBar - r} Q${x + lebarBar},${y} ${x + lebarBar},${y + r} V${y + h} Z`
      : `M${x},${y} V${y + h - r} Q${x},${y + h} ${x + r},${y + h} H${x + lebarBar - r} Q${x + lebarBar},${y + h} ${x + lebarBar},${y + h - r} V${y} Z`;
    const aktif = s.bulan >= bDari && s.bulan <= bSampai;
    const [th, bl] = s.bulan.split('-');
    const label = `${NAMA_BULAN[Number(bl) - 1]}${bl === '01' || i === 0 ? ` ’${th.slice(2)}` : ''}`;
    return `<g class="bar-g ${aktif ? 'aktif' : ''}" data-bulan="${s.bulan}" data-nilai="${s.nilai}">
      <rect x="${padL + i * lebarSlot}" y="${padT}" width="${lebarSlot}" height="${H - padT - padB}" class="hit"/>
      ${s.nilai ? `<path d="${path}" class="bar ${s.nilai < 0 ? 'neg' : ''}"/>` : ''}
      <text x="${x + lebarBar / 2}" y="${H - 8}" class="axis ${aktif ? 'tebal' : ''}" text-anchor="middle">${label}</text>
    </g>`;
  }).join('');
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Grafik omzet 12 bulan">${grid}<line x1="${padL}" x2="${W - padR}" y1="${y0}" y2="${y0}" class="base"/>${bars}</svg><div class="tip" hidden></div>`;
  const tip = el.querySelector('.tip');
  el.querySelectorAll('.bar-g').forEach(g => {
    g.addEventListener('mousemove', e => {
      const box = el.getBoundingClientRect();
      tip.innerHTML = `<b>${bulanPanjang(g.dataset.bulan)}</b><br>${fmtAngka.format(Number(g.dataset.nilai))}`;
      tip.hidden = false;
      const x = Math.min(e.clientX - box.left + 12, box.width - tip.offsetWidth - 4);
      tip.style.left = `${x}px`;
      tip.style.top = `${e.clientY - box.top - 44}px`;
    });
    g.addEventListener('mouseleave', () => { tip.hidden = true; });
    g.addEventListener('click', () => {
      const [d, s2] = rentangBulan(g.dataset.bulan);
      setRentang(d, s2);
    });
  });
}

let os = null;

async function muatClosing() {
  try {
    const c = await ambilJson('/api/omzet/closing');
    state.closing = c;
    $('om-closing').hidden = !c.aktif;
    $('om-tutup').textContent = `Closing ${bulanPanjang(c.bulan)}`;
    $('om-tutup').disabled = !c.bisa;
    const t = c.terakhir;
    $('om-closing-info').innerHTML = t
      ? `Terakhir ${esc(bulanPanjang(t.bulan))} · ${esc(t.closed_by)} · <button type="button" class="km-link" id="om-buka">Buka lagi</button>`
      : '';
  } catch (e) {
    $('om-closing').hidden = true;
  }
}

async function aksiClosing(buka) {
  const c = state.closing;
  if (!c) return;
  const b = buka ? c.terakhir.bulan : c.bulan;
  const tanya = buka
    ? `Buka lagi closing omzet ${bulanPanjang(b)}? Persen komisi bulan ini kembali ikut akumulasi berjalan.`
    : `Closing omzet ${bulanPanjang(b)}? Achieve dan persen komisi semua SO dengan omzet di bulan ini akan dikunci.`;
  if (!confirm(tanya)) return;
  $('om-tutup').disabled = true;
  try {
    await kirimJson(buka ? '/api/omzet/closing/batal' : '/api/omzet/closing', { bulan: b });
    await muatClosing();
    os.segarkan();
    muat();
  } catch (e) {
    tampilPesan(e.message);
    muatClosing();
  }
}

function barisCocok(r, q) {
  if (!q) return true;
  return [r.so_no, r.customer, r.project_code, r.project_name, r.sales, r.arsitek, r.kontraktor, r.pmsm]
    .some(v => String(v ?? '').toLowerCase().includes(q));
}

const jumlahKolomOmzet = rows => Math.max(1, ...rows.map(r => r.omzet.length));

function selOmzet(o) {
  if (!o) return `<td class="num muted">${STRIP}</td>`;
  const ini = o.masuk;
  return `<td class="num omzet-sel ${ini ? 'ini' : 'lain'}">
    <div>${angka(o.nilai)}</div><div class="small">${Number(o.ke) === 1 ? tanggal(o.tanggal) : bulan(o.bulan)}</div></td>`;
}

const nilaiDiakui = r => r.omzet.filter(o => o.masuk && Number(o.ke) === 1).reduce((a, o) => a + Number(o.nilai), 0);

const barisBaru = q => state.rows.filter(r => r.status !== 'PERUBAHAN' && barisCocok(r, q));

function renderTabel() {
  const q = $('cari-omzet').value.trim().toLowerCase();
  const rows = barisBaru(q);
  const total = rows.reduce((a, r) => a + nilaiDiakui(r), 0);
  $('judul-tabel').textContent = `Omzet baru ${labelPeriode()} · ${rows.length} SO`;
  if (!rows.length) {
    $('tbl-omzet').innerHTML = `<tbody><tr><td class="loading">${state.rows.some(r => r.status !== 'PERUBAHAN') ? 'Tidak ada yang cocok dengan pencarian.' : 'Tidak ada omzet baru di periode ini.'}</td></tr></tbody>`;
    return;
  }
  const n = jumlahKolomOmzet(rows);
  const headOmzet = Array.from({ length: n }, (_, i) => `<th class="num">${labelOmzet(i)}</th>`).join('');
  const body = rows.map(r => {
    const ubah = r.status === 'PERUBAHAN';
    return `
    <tr>
      <td class="beku"><b>${esc(r.so_no)}</b></td>
      <td class="beku beku-teks" title="${esc(r.customer || '')}">${teks(r.customer)}</td>
      <td class="beku">${r.project_code ? `<a href="/project?kode=${encodeURIComponent(r.project_code)}">${esc(r.project_code)}</a>` : STRIP}</td>
      <td class="beku beku-akhir beku-teks" title="${esc(r.project_name || '')}">${teks(r.project_name)}</td>
      <td>${ubah ? '<span class="status-omzet ubah">Perubahan</span>' : '<span class="status-omzet baru">Baru</span>'}</td>
      <td class="num">${angka(r.kontrak)}</td>
      <td>${ubah ? '' : teks(r.top)}</td>
      <td class="num">${ubah ? '' : angka(r.cash_in)}</td>
      <td class="num">${ubah ? '' : angka(r.ots)}</td>
      ${Array.from({ length: n }, (_, i) => selOmzet(r.omzet[i])).join('')}
      <td class="num sep"><b>${angka(nilaiDiakui(r))}</b></td>
      <td>${teks(r.sales)}</td>
      <td>${teks(r.arsitek)}</td>
      <td>${teks(r.kontraktor)}</td>
      <td>${teks(r.pmsm)}</td>
    </tr>`;
  }).join('');
  $('tbl-omzet').innerHTML = `
    <thead><tr>
      <th class="beku">No SO</th><th class="beku">Customer</th><th class="beku">Kode Project</th><th class="beku beku-akhir">Nama Project</th><th>Status</th><th class="num">Kontrak</th>
      <th>TOP</th><th class="num">Cash In</th><th class="num">OTS</th>
      ${headOmzet}<th class="num sep">Omzet Diakui ${esc(labelPeriode())}</th><th>Sales</th><th>Arsitek</th><th>Kontraktor</th><th>PMSM</th>
    </tr></thead>
    <tbody>${body}</tbody>
    <tfoot><tr><td class="beku beku-akhir" colspan="4"><b>Total</b></td><td colspan="5"></td><td colspan="${n}"></td><td class="num sep"><b>${angka(total)}</b></td><td colspan="4"></td></tr></tfoot>`;
  bekukanKolom($('tbl-omzet'));
}

function urlBulan(b) {
  const [d, s] = rentangBulan(b);
  const p = new URLSearchParams({ dari: d, sampai: s });
  if (state.sales) p.set('sales', state.sales);
  return `/omzet?${p}`;
}

function renderPerubahan() {
  const q = $('cari-omzet').value.trim().toLowerCase();
  const ev = state.rows.filter(r => barisCocok(r, q)).flatMap(r =>
    r.omzet.filter(o => o.masuk && Number(o.ke) > 1).map(o => ({ r, o })));
  ev.sort((a, b) => (a.o.bulan < b.o.bulan ? -1 : a.o.bulan > b.o.bulan ? 1 : a.r.so_no.localeCompare(b.r.so_no)));
  const total = ev.reduce((a, x) => a + Number(x.o.nilai), 0);
  $('judul-ubah').textContent = `Perubahan nilai kontrak ${labelPeriode()} · ${ev.length} perubahan`;
  if (!ev.length) {
    $('tbl-ubah').innerHTML = '<tbody><tr><td class="loading">Tidak ada perubahan nilai kontrak di periode ini.</td></tr></tbody>';
    return;
  }
  const body = ev.map(({ r, o }) => {
    const asal = r.omzet[0] ? r.omzet[0].bulan : null;
    return `
    <tr>
      <td class="beku"><b>${esc(r.so_no)}</b></td>
      <td class="beku beku-teks" title="${esc(r.customer || '')}">${teks(r.customer)}</td>
      <td class="beku">${r.project_code ? `<a href="/project?kode=${encodeURIComponent(r.project_code)}">${esc(r.project_code)}</a>` : STRIP}</td>
      <td class="beku beku-akhir beku-teks" title="${esc(r.project_name || '')}">${teks(r.project_name)}</td>
      <td>${labelOmzet(Number(o.ke) - 1)}</td>
      <td>${bulan(o.bulan)}</td>
      <td class="num"><b>${angka(o.nilai)}</b></td>
      <td>${asal ? `<a class="link-bulan" href="${urlBulan(asal)}">${bulan(asal)}</a>` : STRIP}</td>
      <td class="num">${angka(r.kontrak)}</td>
      <td>${teks(r.sales)}</td>
    </tr>`;
  }).join('');
  $('tbl-ubah').innerHTML = `
    <thead><tr>
      <th class="beku">No SO</th><th class="beku">Customer</th><th class="beku">Kode Project</th><th class="beku beku-akhir">Nama Project</th>
      <th>Omzet</th><th>Bulan Perubahan</th><th class="num">Nilai Perubahan</th><th>Asal Bulan</th><th class="num">Kontrak Sekarang</th><th>Sales</th>
    </tr></thead>
    <tbody>${body}</tbody>
    <tfoot><tr><td class="beku beku-akhir" colspan="4"><b>Total</b></td><td colspan="2"></td><td class="num"><b>${angka(total)}</b></td><td colspan="3"></td></tr></tfoot>`;
  bekukanKolom($('tbl-ubah'));
}

function bekukanKolom(tbl) {
  (tbl ? [tbl] : [$('tbl-omzet'), $('tbl-ubah')]).forEach(t => {
    const head = [...t.querySelectorAll('thead th.beku')];
    if (!head.length) return;
    let kiri = 0;
    const posisi = head.map(th => { const x = kiri; kiri += th.getBoundingClientRect().width; return x; });
    t.querySelectorAll('tr').forEach(tr => {
      tr.querySelectorAll('.beku').forEach((sel, i) => { sel.style.left = `${posisi[i] ?? 0}px`; });
    });
  });
}

async function unduhExcel() {
  const q = $('cari-omzet').value.trim().toLowerCase();
  const rows = barisBaru(q);
  const n = jumlahKolomOmzet(rows);
  const angkaX = v => (ada(v) && v !== '' ? Number(v) : '');
  const kolom = [
    ['No SO', r => r.so_no], ['Customer', r => r.customer], ['Kode Project', r => r.project_code],
    ['Nama Project', r => r.project_name], ['Kontrak', r => angkaX(r.kontrak)], ['TOP', r => r.top],
    ['Cash In', r => angkaX(r.cash_in)], ['OTS', r => angkaX(r.ots)]
  ];
  for (let i = 0; i < n; i++) {
    kolom.push([labelOmzet(i), r => (r.omzet[i] ? Number(r.omzet[i].nilai) : '')]);
    kolom.push([`Bulan ${labelOmzet(i)}`, r => (r.omzet[i] ? bulan(r.omzet[i].bulan) : '')]);
  }
  kolom.push([`Omzet Diakui ${labelPeriode()}`, r => nilaiDiakui(r)], ['Sales', r => r.sales], ['Arsitek', r => r.arsitek],
    ['Kontraktor', r => r.kontraktor], ['PMSM', r => r.pmsm]);
  const totalBaru = kolom.map((k, i) => (i === 0 ? 'Total' : k[0].startsWith('Omzet Diakui') ? rows.reduce((a, r) => a + nilaiDiakui(r), 0) : ''));
  const ev = state.rows.filter(r => barisCocok(r, q)).flatMap(r =>
    r.omzet.filter(o => o.masuk && Number(o.ke) > 1).map(o => ({ r, o })));
  ev.sort((a, b) => (a.o.bulan < b.o.bulan ? -1 : a.o.bulan > b.o.bulan ? 1 : a.r.so_no.localeCompare(b.r.so_no)));
  const sheets = [
    { nama: `Omzet baru ${labelPeriode()}`, kolom: kolom.map(k => k[0]), baris: rows.map(r => kolom.map(k => k[1](r) ?? '')), total: rows.length ? totalBaru : null },
    {
      nama: `Perubahan kontrak ${labelPeriode()}`,
      kolom: ['No SO', 'Customer', 'Kode Project', 'Nama Project', 'Omzet', 'Bulan Perubahan', 'Nilai Perubahan', 'Asal Bulan', 'Kontrak Sekarang', 'Sales'],
      baris: ev.map(({ r, o }) => [r.so_no, r.customer ?? '', r.project_code ?? '', r.project_name ?? '', labelOmzet(Number(o.ke) - 1), bulan(o.bulan),
        Number(o.nilai), r.omzet[0] ? bulan(r.omzet[0].bulan) : '', angkaX(r.kontrak), r.sales ?? '']),
      total: ev.length ? ['Total', '', '', '', '', '', ev.reduce((a, x) => a + Number(x.o.nilai), 0), '', '', ''] : null
    }
  ];
  const b = $('unduh-xlsx');
  b.disabled = true;
  try {
    await unduhXlsx(`omzet-astral-${bulanTunggal() || `${state.dari}_${state.sampai}`}${state.sales ? `-${state.sales.replace(/[^A-Za-z0-9]+/g, '_')}` : ''}`, sheets);
  } catch (e) {
    tampilPesan(e.message);
  } finally {
    b.disabled = false;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  window.addEventListener('resize', () => bekukanKolom());
  let t = null;
  $('cari-omzet').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { renderTabel(); renderPerubahan(); }, 150); });
  $('unduh-xlsx').addEventListener('click', unduhExcel);
  $('cepat').addEventListener('click', e => {
    const c = e.target.closest('.chip-f');
    if (!c) return;
    const r = rentangCepat(c.dataset.v);
    if (r) setRentang(r[0], r[1]);
  });
  ['f-dari', 'f-sampai'].forEach(id => $(id).addEventListener('change', () => {
    const d = $('f-dari').value, s2 = $('f-sampai').value;
    if (validTgl(d) && validTgl(s2)) setRentang(d, s2);
    else isiKontrol();
  }));
  $('om-tutup').addEventListener('click', () => aksiClosing(false));
  $('om-closing-info').addEventListener('click', e => { if (e.target.id === 'om-buka') aksiClosing(true); });
  $('f-sales').addEventListener('change', e => {
    state.sales = e.target.value;
    muat(true);
  });
  os = OmzetSales($('os-omzet'));
  muatClosing();
  init();
});
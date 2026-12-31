const $ = id => document.getElementById(id);
const SVG_NS = 'http://www.w3.org/2000/svg';
const state = { bulan: [], dari: '', sampai: '', sales: '', brand: [], rows: [], sales_list: [], satuBulan: false, closing: null, noMuat: 0, noSeri: 0 };

const modeCo = document.getElementById('merk').dataset.grup === 'RSD';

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
  if (state.bp) state.bp.set(state.dari.slice(0, 7));
  const sales = $('f-sales');
  if (state.sales && ![...sales.options].some(o => o.value === state.sales)) sales.add(new Option(state.sales, state.sales));
  sales.value = state.sales;
  sales.classList.toggle('ada', Boolean(state.sales));
}

function simpanUrl() {
  const p = new URLSearchParams({ bulan: state.dari.slice(0, 7) });
  if (state.sales) p.set('sales', state.sales);
  history.replaceState(null, '', `/omzet?${p}`);
}

async function muatSeri() {
  const no = ++state.noSeri;
  const p = new URLSearchParams();
  if (state.sales) p.set('sales', state.sales);
  const data = await ambilJson(`/api/omzet/bulan?${p}`);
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
  const bulanUrl = p.get('bulan') || (validTgl(p.get('dari')) ? p.get('dari').slice(0, 7) : '');
  const terakhir = state.bulan.length ? String(state.bulan[state.bulan.length - 1].bulan).slice(0, 7) : isoTgl(new Date()).slice(0, 7);
  if (/^\d{4}-\d{2}$/.test(bulanUrl || '') && bulanUrl <= terakhir) {
    [state.dari, state.sampai] = rentangBulan(bulanUrl);
  } else {
    [state.dari, state.sampai] = rentangBulan(terakhir);
  }
  state.bp = pilihBulan($('bulan-pilih'), {
    nilai: state.dari.slice(0, 7), maks: isoTgl(new Date()).slice(0, 7),
    ubah: b => { const [d, s] = rentangBulan(b); setRentang(d, s); }
  });
  ambilJson('/api/projects/opsi?untuk=omzet').then(o => {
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
    state.brand = data.brand || [];
    state.sales_list = data.sales;
    const pil = $('f-sales');
    data.sales.forEach(s => { if (s.sales && ![...pil.options].some(o => o.value === s.sales)) pil.add(new Option(s.sales, s.sales)); });
    state.satuBulan = data.satu_bulan;
    renderKpiDetail();
    renderKota();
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
  const kunciBrand = adaBrand() ? 'brand' : 'brand_bc';
  const daftarBrand = adaBrand() ? state.brand : [...new Set(state.rows.map(r => r.brand_bc).filter(Boolean))].sort();
  const perBrand = b => state.rows.filter(r => r[kunciBrand] === b).flatMap(r => r.omzet.filter(o => o.masuk)).reduce((a, o) => a + Number(o.nilai), 0);
  $('k-omzet-sub').textContent = daftarBrand.length > 1
    ? daftarBrand.map(b => [b, perBrand(b)]).filter(x => x[1]).map(([b, v]) => `${b} ${fmtAngka.format(v)}`).join(' · ')
    : `Diakui ${fmtAngka.format(diakui)} · Perubahan ${fmtAngka.format(total - diakui)}`;
  $('k-omzet').title = fmtAngka.format(total);
  const baru = ev.filter(o => Number(o.ke) === 1).length;
  $('k-jml').textContent = fmtAngka.format(ev.length);
  $('k-jml-sub').textContent = modeCo ? `${fmtAngka.format(new Set(state.rows.map(r => r.project_code).filter(Boolean)).size)} project`
    : `${baru} omzet diakui · ${ev.length - baru} perubahan · ${state.rows.length} SO`;
  const list = state.sales_list;
  $('k-sales').textContent = fmtAngka.format(list.length);
  if (modeCo) {
    $('k-sales-sub').textContent = list.length && list[0].sales ? `Tertinggi ${list[0].sales}` : '';
  } else if (state.satuBulan) {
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
  const W = Math.max(el.clientWidth, 320), H = Math.max(el.clientHeight, 240), padL = 56, padR = 8, padT = 14, padB = 30;
  const maks = Math.max(...seri.map(s => s.nilai), 1);
  const min = Math.min(...seri.map(s => s.nilai), 0);
  const skala = v => padT + (maks - v) / (maks - min) * (H - padT - padB);
  const y0 = skala(0);
  const lebarSlot = (W - padL - padR) / seri.length;
  const lebarBar = Math.max(6, Math.min(40, lebarSlot * 0.58));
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
    const label = `${NAMA_BULAN[Number(bl) - 1]}${lebarSlot >= 40 && (bl === '01' || i === 0) ? ` ’${th.slice(2)}` : ''}`;
    return `<g class="bar-g ${aktif ? 'aktif' : ''}" data-bulan="${s.bulan}" data-nilai="${s.nilai}">
      <rect x="${padL + i * lebarSlot}" y="${padT}" width="${lebarSlot}" height="${H - padT - padB}" class="hit"/>
      ${s.nilai ? `<path d="${path}" class="bar ${s.nilai < 0 ? 'neg' : ''}"/>` : ''}
      <text x="${x + lebarBar / 2}" y="${H - 8}" class="axis ${aktif ? 'tebal' : ''}" text-anchor="middle">${label}</text>
    </g>`;
  }).join('');
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Grafik omzet 12 bulan">${grid}<line x1="${padL}" x2="${W - padR}" y1="${y0}" y2="${y0}" class="base"/>${bars}</svg><div class="tip" hidden></div>`;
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

function renderKota() {
  const el = $('chart-kota');
  const per = new Map();
  barisBaru('').forEach(r => {
    const nilai = nilaiDiakui(r);
    if (!nilai) return;
    const kota = String(r.kota || '').trim().toUpperCase() || 'TANPA KOTA';
    const x = per.get(kota) || { kota, nilai: 0, so: 0 };
    x.nilai += nilai;
    x.so += 1;
    per.set(kota, x);
  });
  const semua = [...per.values()].sort((a, b) => b.nilai - a.nilai);
  const seri = semua.slice(0, 10);
  const total = semua.reduce((a, s) => a + s.nilai, 0);
  $('kota-sub').textContent = semua.length > 10 ? `10 dari ${semua.length} kota` : '';
  if (!seri.length) {
    el.innerHTML = `<div class="loading">Belum ada omzet di ${esc(labelPeriode())}.</div>`;
    return;
  }
  const W = Math.max(el.clientWidth, 320), H = Math.max(el.clientHeight, 260), padL = 64, padR = 6, padT = 14, padB = 78;
  const maks = Math.max(...seri.map(s => s.nilai), 1);
  const skala = v => padT + (maks - v) / maks * (H - padT - padB);
  const y0 = skala(0);
  const lebarSlot = (W - padL - padR) / Math.max(seri.length, 5);
  const lebarBar = Math.max(6, Math.min(36, lebarSlot * 0.6));
  let grid = '';
  for (let i = 0; i <= 4; i++) {
    const v = maks / 4 * i;
    const y = skala(v);
    grid += `<line x1="${padL}" x2="${W - padR}" y1="${y}" y2="${y}" class="grid"/>`;
    grid += `<text x="${padL - 6}" y="${y + 4}" class="axis" text-anchor="end">${ringkasSumbu(v).replace('Rp ', '')}</text>`;
  }
  const potong = t => (t.length > 13 ? `${t.slice(0, 12)}…` : t);
  const bars = seri.map((s, i) => {
    const x = padL + i * lebarSlot + (lebarSlot - lebarBar) / 2;
    const y = skala(s.nilai);
    const h = Math.max(y0 - y, 2);
    const r = Math.min(4, lebarBar / 2, h);
    const path = `M${x},${y0} V${y0 - h + r} Q${x},${y0 - h} ${x + r},${y0 - h} H${x + lebarBar - r} Q${x + lebarBar},${y0 - h} ${x + lebarBar},${y0 - h + r} V${y0} Z`;
    const cx = x + lebarBar / 2;
    return `<g class="bar-g aktif" data-i="${i}">
      <rect x="${padL + i * lebarSlot}" y="${padT}" width="${lebarSlot}" height="${H - padT - padB}" class="hit"/>
      <path d="${path}" class="bar"/>
      <text x="${cx}" y="${y0 + 12}" class="axis" text-anchor="end" transform="rotate(-40 ${cx} ${y0 + 12})">${esc(potong(s.kota))}</text>
    </g>`;
  }).join('');
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Grafik kota penjualan">${grid}<line x1="${padL}" x2="${W - padR}" y1="${y0}" y2="${y0}" class="base"/>${bars}</svg><div class="tip" hidden></div>`;
  const tip = el.querySelector('.tip');
  el.querySelectorAll('.bar-g').forEach(g => {
    const s = seri[Number(g.dataset.i)];
    g.addEventListener('mousemove', e => {
      const box = el.getBoundingClientRect();
      const pct = total ? (s.nilai / total * 100).toFixed(1).replace('.', ',') : '0';
      tip.innerHTML = `<b>${esc(s.kota)}</b><br>${fmtAngka.format(s.nilai)} · ${pct}%<br>${s.so} SO`;
      tip.hidden = false;
      const x = Math.min(e.clientX - box.left + 12, box.width - tip.offsetWidth - 4);
      tip.style.left = `${Math.max(4, x)}px`;
      tip.style.top = `${e.clientY - box.top - 60}px`;
    });
    g.addEventListener('mouseleave', () => { tip.hidden = true; });
  });
}

let os = null;

async function muatClosing() {
  try {
    const c = await ambilJson('/api/omzet/closing');
    state.closing = c;
    $('om-closing').hidden = !c.aktif;
    $('om-tutup').textContent = `Closing ${bulanPanjang(c.bulan)}`;
    $('om-tutup').hidden = !c.bisa;
    const t = c.terakhir;
    $('om-closing-info').hidden = !t;
    $('om-closing-info').innerHTML = t
      ? `<span class="kc-status"><svg viewBox="0 0 24 24"><path d="M20 6L9 17l-5-5"/></svg><b>${esc(bulanPanjang(t.bulan))}</b><span class="muted">closing · ${esc(t.closed_by)}</span></span>
        <button type="button" class="kc-buka" id="om-buka" title="Buka lagi closing ${esc(bulanPanjang(t.bulan))}"><svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>Buka lagi</button>`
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
    ? `Buka lagi closing omzet ${bulanPanjang(b)}? Perubahan kontrak yang belum dikunci kembali masuk ke bulan ini.`
    : `Closing omzet ${bulanPanjang(b)}? Nilai omzet bulan ini dikunci. Perubahan kontrak setelah closing masuk ke bulan berikutnya, dan omzet bulan berikutnya mulai tampil.`;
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
  return [r.so_no, r.customer, r.project_code, r.project_name, labelBrand(r), r.sales, r.arsitek, r.kontraktor, r.pmsm, r.co_no, r.quo_no, r.penjual]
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

const adaBrand = () => state.brand.length > 1;
const labelBrand = r => [r.brand, r.brand_bc].filter(Boolean).join(' ');

const selProject = r => (!r.project_code ? STRIP
  : `<a href="/project?kode=${encodeURIComponent(r.project_code)}">${esc(r.project_code)}</a>`);

const barisBaru = q => state.rows.filter(r => r.status !== 'PERUBAHAN' && barisCocok(r, q));

function renderTabelCo(rows) {
  const total = k => rows.reduce((a, r) => a + Number(r[k] || 0), 0);
  $('judul-tabel').textContent = `Omzet ${labelPeriode()} · ${rows.length} SO`;
  if (!rows.length) {
    $('tbl-omzet').innerHTML = `<tbody><tr><td class="loading">${state.rows.length ? 'Tidak ada yang cocok dengan pencarian.' : 'Tidak ada omzet di periode ini.'}</td></tr></tbody>`;
    return;
  }
  $('tbl-omzet').innerHTML = `
    <thead><tr>
      <th class="beku">No SO</th><th class="beku">Customer</th><th class="beku beku-akhir">Kode Project</th><th>Project</th><th>Brand</th><th>Tanggal</th>
      <th class="num">Omzet</th><th class="num">FG Allure</th><th class="num">FG Aluplus</th><th>Sales</th><th>Arsitek</th><th>Kontraktor</th>
      <th>Kota</th><th>CO No</th><th>QUO No</th><th>Penjual</th>
    </tr></thead>
    <tbody>${rows.map(r => `
    <tr>
      <td class="beku"><b>${teks(noDok(r.so_no))}</b></td>
      <td class="beku beku-teks" title="${esc(r.customer || '')}">${teks(r.customer)}</td>
      <td class="beku beku-akhir">${r.ada_project ? selProject(r) : teks(r.project_code)}</td>
      <td class="beku-teks" title="${esc(r.project_name || '')}">${teks(r.project_name)}</td>
      <td>${teks(labelBrand(r))}</td>
      <td>${tanggal(r.tanggal)}</td>
      <td class="num"><b>${angka(r.nilai)}</b>${Number(r.omzet_ke) > 1 ? '<div class="small muted">Perubahan kontrak</div>' : ''}</td>
      <td class="num">${Number(r.fg_allure) ? angka(r.fg_allure) : STRIP}</td>
      <td class="num">${Number(r.fg_aluplus) ? angka(r.fg_aluplus) : STRIP}</td>
      <td>${teks(r.sales)}</td>
      <td>${teks(r.arsitek)}</td>
      <td>${teks(r.kontraktor)}</td>
      <td>${teks(r.kota)}</td>
      <td>${teks(r.co_no)}</td>
      <td>${teks(r.quo_no)}</td>
      <td>${teks(r.penjual)}</td>
    </tr>`).join('')}</tbody>
    <tfoot><tr><td class="beku beku-akhir" colspan="3"><b>Total</b></td><td colspan="3"></td><td class="num"><b>${angka(total('nilai'))}</b></td><td class="num"><b>${angka(total('fg_allure'))}</b></td><td class="num"><b>${angka(total('fg_aluplus'))}</b></td><td colspan="7"></td></tr></tfoot>`;
  bekukanKolom($('tbl-omzet'));
}

function renderTabel() {
  const q = $('cari-omzet').value.trim().toLowerCase();
  const rows = barisBaru(q);
  if (modeCo) { renderTabelCo(rows); return; }
  const total = rows.reduce((a, r) => a + nilaiDiakui(r), 0);
  $('judul-tabel').textContent = `Omzet baru ${labelPeriode()} · ${rows.length} SO`;
  if (!rows.length) {
    $('tbl-omzet').innerHTML = `<tbody><tr><td class="loading">${state.rows.some(r => r.status !== 'PERUBAHAN') ? 'Tidak ada yang cocok dengan pencarian.' : 'Tidak ada omzet baru di periode ini.'}</td></tr></tbody>`;
    return;
  }
  const n = jumlahKolomOmzet(rows);
  const brand = adaBrand();
  const headOmzet = Array.from({ length: n }, (_, i) => `<th class="num">${labelOmzet(i)}</th>`).join('');
  const body = rows.map(r => {
    const ubah = r.status === 'PERUBAHAN';
    return `
    <tr>
      <td class="beku"><b>${esc(r.so_no)}</b></td>
      <td class="beku beku-teks" title="${esc(r.customer || '')}">${teks(r.customer)}</td>
      <td class="beku">${selProject(r)}</td>
      <td class="beku beku-akhir beku-teks" title="${esc(r.project_name || '')}">${teks(r.project_name)}</td>
      <td>${ubah ? '<span class="status-omzet ubah">Perubahan</span>' : '<span class="status-omzet baru">Baru</span>'}</td>
      ${brand ? `<td>${teks(r.brand)}</td>` : ''}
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
      <th class="beku">No SO</th><th class="beku">Customer</th><th class="beku">Kode Project</th><th class="beku beku-akhir">Nama Project</th><th>Status</th>${brand ? '<th>Brand</th>' : ''}<th class="num">Kontrak</th>
      <th>TOP</th><th class="num">Cash In</th><th class="num">OTS</th>
      ${headOmzet}<th class="num sep">Omzet Diakui ${esc(labelPeriode())}</th><th>Sales</th><th>Arsitek</th><th>Kontraktor</th><th>PMSM</th>
    </tr></thead>
    <tbody>${body}</tbody>
    <tfoot><tr><td class="beku beku-akhir" colspan="4"><b>Total</b></td><td colspan="${brand ? 6 : 5}"></td><td colspan="${n}"></td><td class="num sep"><b>${angka(total)}</b></td><td colspan="4"></td></tr></tfoot>`;
  bekukanKolom($('tbl-omzet'));
}

const urutTerbaru = (a, b) => String(b.o.tanggal).localeCompare(String(a.o.tanggal)) || b.r.so_no.localeCompare(a.r.so_no);

function urlBulan(b) {
  const p = new URLSearchParams({ bulan: b });
  if (state.sales) p.set('sales', state.sales);
  return `/omzet?${p}`;
}

function renderPerubahan() {
  if (modeCo) return;
  const q = $('cari-omzet').value.trim().toLowerCase();
  const ev = state.rows.filter(r => barisCocok(r, q)).flatMap(r =>
    r.omzet.filter(o => o.masuk && Number(o.ke) > 1).map(o => ({ r, o })));
  ev.sort(urutTerbaru);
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
      <td class="beku">${selProject(r)}</td>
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
  const angkaX = v => (ada(v) && v !== '' ? Number(v) : '');
  const kirim = async sheets => {
    const b = $('unduh-xlsx');
    b.disabled = true;
    try {
      const grup = { MAX: 'alphamax', RSD: 'residential' }[$('merk').dataset.grup] || 'astral';
      await unduhXlsx(`omzet-${grup}-${bulanTunggal() || `${state.dari}_${state.sampai}`}${state.sales ? `-${state.sales.replace(/[^A-Za-z0-9]+/g, '_')}` : ''}`, sheets);
    } catch (e) {
      tampilPesan(e.message);
    } finally {
      b.disabled = false;
    }
  };
  if (modeCo) {
    const co = barisBaru(q);
    const jumlah = k => co.reduce((a, r) => a + Number(r[k] || 0), 0);
    await kirim([{
      nama: `Omzet ${labelPeriode()}`,
      kolom: ['No SO', 'Customer', 'Kode Project', 'Project', 'Brand', 'Tanggal', 'Omzet', 'FG Allure', 'FG Aluplus', 'Keterangan', 'Sales', 'Arsitek', 'Kontraktor', 'Kota', 'CO No', 'QUO No', 'Penjual'],
      baris: co.map(r => [noDok(r.so_no), r.customer ?? '', r.project_code ?? '', r.project_name ?? '', labelBrand(r), String(r.tanggal).slice(0, 10),
        Number(r.nilai), Number(r.fg_allure), Number(r.fg_aluplus), Number(r.omzet_ke) > 1 ? 'Perubahan kontrak' : 'Omzet baru', r.sales ?? '', r.arsitek ?? '', r.kontraktor ?? '', r.kota ?? '', r.co_no ?? '', r.quo_no ?? '', r.penjual ?? '']),
      total: co.length ? ['Total', '', '', '', '', '', jumlah('nilai'), jumlah('fg_allure'), jumlah('fg_aluplus'), '', '', '', '', '', '', '', ''] : null
    }]);
    return;
  }
  const umum = r => [r.so_no, r.customer ?? '', r.project_code ?? '', r.project_name ?? '', angkaX(r.kontrak), r.top ?? '',
    angkaX(r.cash_in), angkaX(r.ots)];
  const brand = adaBrand();
  const akhir = r => [r.sales ?? '', r.arsitek ?? '', r.kontraktor ?? '', r.pmsm ?? '', ...(brand ? [r.brand ?? ''] : [])];
  const baru = barisBaru(q).map(r => ['Omzet Baru', ...umum(r), 'Omzet Diakui', r.omzet[0] ? bulan(r.omzet[0].bulan) : '', nilaiDiakui(r), ...akhir(r)]);
  const ev = state.rows.filter(r => barisCocok(r, q)).flatMap(r =>
    r.omzet.filter(o => o.masuk && Number(o.ke) > 1).map(o => ({ r, o })));
  ev.sort(urutTerbaru);
  const ubah = ev.map(({ r, o }) => ['Perubahan Omzet', ...umum(r), labelOmzet(Number(o.ke) - 1), bulan(o.bulan), Number(o.nilai), ...akhir(r)]);
  const baris = [...baru, ...ubah];
  const kolom = ['Status', 'No SO', 'Customer', 'Kode Project', 'Nama Project', 'Kontrak', 'TOP', 'Cash In', 'OTS', 'Omzet', 'Bulan',
    'Nilai Omzet', 'Sales', 'Arsitek', 'Kontraktor', 'PMSM', ...(brand ? ['Brand'] : [])];
  const total = kolom.map((k, i) => (i === 0 ? 'Total' : k === 'Nilai Omzet' ? baris.reduce((a, x) => a + Number(x[11] || 0), 0) : ''));
  const sheets = [{ nama: `Omzet ${labelPeriode()}`, kolom, baris, total: baris.length ? total : null }];
  await kirim(sheets);
}

document.addEventListener('DOMContentLoaded', () => {
  let tunda = null;
  window.addEventListener('resize', () => {
    bekukanKolom();
    clearTimeout(tunda);
    tunda = setTimeout(() => { if (state.rows) { renderChart(); renderKota(); } }, 150);
  });
  let t = null;
  $('cari-omzet').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { renderTabel(); renderPerubahan(); }, 150); });
  $('unduh-xlsx').addEventListener('click', unduhExcel);
  $('om-tutup').addEventListener('click', () => aksiClosing(false));
  $('om-closing-info').addEventListener('click', e => { if (e.target.closest('#om-buka')) aksiClosing(true); });
  $('f-sales').addEventListener('change', e => {
    state.sales = e.target.value;
    muat(true);
  });
  os = OmzetSales($('os-omzet'), '', { polos: modeCo });
  muatClosing();
  init();
});
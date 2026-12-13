const $ = id => document.getElementById(id);
const state = { by: 'customer', urut: 'ots', arah: 'desc', halaman: 1, data: null, no: 0, buka: new Map() };
const WARNA_AGING = { belum: '#c9c9f3', '1_30': '#a3a3eb', '31_60': '#7d7de0', '61_90': '#5b5bd6', '90': '#3a3a9e' };
const KOLOM = {
  customer: 'Customer',
  so: 'Nomor SO',
  project: 'Project'
};
const LAIN = { customer: 'SO', so: 'project', project: 'SO' };

function tampilPesan(t) {
  $('pesan').textContent = t;
  $('pesan').hidden = !t;
}

const rp = v => `Rp ${fmtAngka.format(Math.round(Number(v || 0)))}`;
const pct1 = v => `${fmtPersen.format(Math.round(Number(v || 0) * 10) / 10)}%`;

function renderKpi(r) {
  const cair = r.nilai ? r.cash / r.nilai * 100 : 0;
  $('k-ots').textContent = rp(r.ots);
  $('k-ots-bar').style.width = `${Math.min(100, cair)}%`;
  $('k-cash').innerHTML = `Cash in <b>${rp(r.cash)}</b> · ${pct1(cair)}`;
  $('k-nilai').innerHTML = `Proforma <b>${rp(r.nilai)}</b>`;
  $('k-pi').textContent = fmtAngka.format(r.n_pi);
  $('k-pi-sub').textContent = `${fmtAngka.format(r.n_customer)} customer · ${fmtAngka.format(r.n_so)} SO · ${fmtAngka.format(r.n_project)} project`;
  $('k-telat').textContent = rp(r.telat);
  $('k-telat-sub').textContent = `${fmtAngka.format(r.n_telat)} proforma · ${pct1(r.ots ? r.telat / r.ots * 100 : 0)} dari outstanding`;
}

function renderAging(list) {
  const total = list.reduce((a, x) => a + x.ots, 0);
  const isi = list.filter(x => x.ots > 0);
  const batang = isi.map(x => `<span class="ots-seg" style="flex:${x.ots};background:${WARNA_AGING[x.kode]}" title="${esc(x.label)}: ${rp(x.ots)}"></span>`).join('');
  $('aging').innerHTML = `
    <div class="ots-stack">${batang || '<span class="ots-seg kosong"></span>'}</div>
    <div class="ots-aging-list">${list.map(x => `
      <div class="ots-aging-row">
        <span class="ots-titik" style="background:${WARNA_AGING[x.kode]}"></span>
        <span class="ots-aging-label">${esc(x.label)}</span>
        <span class="muted small">${fmtAngka.format(x.n)} PI</span>
        <b>${rp(x.ots)}</b>
        <span class="muted small ots-aging-pct">${pct1(total ? x.ots / total * 100 : 0)}</span>
      </div>`).join('')}
    </div>`;
}

function renderTren(list, lama) {
  const el = $('chart-tren');
  $('tren-sub').textContent = lama.n ? `${rp(lama.ots)} sebelum ${bulan(list[0].bulan)}` : '';
  const W = 560, H = 240, padL = 64, padR = 8, padT = 12, padB = 28;
  const maks = Math.max(...list.map(x => x.ots), 1);
  const skala = v => padT + (maks - v) / maks * (H - padT - padB);
  const y0 = skala(0);
  const slot = (W - padL - padR) / list.length;
  const lebar = Math.min(26, slot - 8);
  let grid = '';
  for (let i = 0; i <= 4; i++) {
    const v = maks / 4 * i;
    const y = skala(v);
    grid += `<line x1="${padL}" x2="${W - padR}" y1="${y}" y2="${y}" class="grid"/>`;
    grid += `<text x="${padL - 6}" y="${y + 4}" class="axis" text-anchor="end">${ringkasSumbu(v).replace('Rp ', '')}</text>`;
  }
  const bars = list.map((x, i) => {
    const bx = padL + i * slot + (slot - lebar) / 2;
    const h = x.ots > 0 ? Math.max(y0 - skala(x.ots), 2) : 0;
    const r = Math.min(4, lebar / 2, h);
    const path = h ? `M${bx},${y0} V${y0 - h + r} Q${bx},${y0 - h} ${bx + r},${y0 - h} H${bx + lebar - r} Q${bx + lebar},${y0 - h} ${bx + lebar},${y0 - h + r} V${y0} Z` : '';
    const [y, m] = x.bulan.split('-');
    return `<g class="bar-g aktif" data-i="${i}">
      <rect x="${padL + i * slot}" y="${padT}" width="${slot}" height="${H - padT - padB}" class="hit"/>
      ${path ? `<path d="${path}" class="bar"/>` : ''}
      <text x="${bx + lebar / 2}" y="${y0 + 16}" class="axis" text-anchor="middle">${NAMA_BULAN[Number(m) - 1]}${m === '01' || i === 0 ? ` ${y.slice(2)}` : ''}</text>
    </g>`;
  }).join('');
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Outstanding per bulan proforma">${grid}<line x1="${padL}" x2="${W - padR}" y1="${y0}" y2="${y0}" class="base"/>${bars}</svg><div class="tip" hidden></div>`;
  const tip = el.querySelector('.tip');
  el.querySelectorAll('.bar-g').forEach(g => {
    const x = list[Number(g.dataset.i)];
    g.addEventListener('mousemove', e => {
      const box = el.getBoundingClientRect();
      tip.innerHTML = `<b>${esc(bulan(x.bulan))}</b><br>${rp(x.ots)}<br>${fmtAngka.format(x.n)} proforma`;
      tip.hidden = false;
      tip.style.left = `${Math.max(4, Math.min(e.clientX - box.left + 12, box.width - tip.offsetWidth - 4))}px`;
      tip.style.top = `${e.clientY - box.top - 64}px`;
    });
    g.addEventListener('mouseleave', () => { tip.hidden = true; });
  });
}

function th(k, label, cls = '') {
  const aktif = state.urut === k;
  return `<th class="${cls} urut${aktif ? ' aktif' : ''}" data-urut="${k}">${label}${aktif ? `<span class="urut-panah">${state.arah === 'asc' ? '↑' : '↓'}</span>` : ''}</th>`;
}

function barCair(p) {
  const v = Math.max(0, Math.min(100, Number(p)));
  return `<div class="ots-cair"><div class="ots-cair-bar"><span style="width:${v}%"></span></div><span>${pct1(p)}</span></div>`;
}

function telat(n) {
  if (!n) return '<span class="muted">–</span>';
  return `<span class="ots-telat${n > 90 ? ' berat' : n > 30 ? ' sedang' : ''}">${fmtAngka.format(n)} hari</span>`;
}

function htmlDetail(k) {
  const d = state.buka.get(k);
  if (!d) return '';
  if (d === 'muat') return `<tr class="detail-row"><td colspan="8"><div class="loading">Memuat…</div></td></tr>`;
  return `<tr class="detail-row"><td colspan="8"><div class="detail-box"><div class="table-wrap"><table class="tbl">
    <thead><tr><th>Proforma</th><th>SO</th>${state.by !== 'customer' ? '' : '<th>Project</th>'}<th>Tipe</th><th>Posting</th><th>Due date</th>
      <th class="num">Proforma</th><th class="num">Cash in</th><th class="num">Outstanding</th><th>Telat</th></tr></thead>
    <tbody>${d.map(r => `<tr>
      <td><b>${esc(r.no)}</b></td><td>${teks(r.so_no)}</td>${state.by !== 'customer' ? '' : `<td>${teks(r.project_code)}</td>`}
      <td>${teks(r.tipe)}</td><td>${tanggal(r.posting_date)}</td><td>${tanggal(r.due_date)}</td>
      <td class="num">${angka(r.nilai)}</td><td class="num">${angka(r.cash)}</td><td class="num"><b>${angka(r.ots)}</b></td><td>${telat(r.telat)}</td>
    </tr>`).join('')}</tbody></table></div></div></td></tr>`;
}

function renderTabel() {
  const d = state.data;
  const awal = d.total ? (d.halaman - 1) * d.ukuran + 1 : 0;
  $('info-halaman').textContent = d.total ? `${fmtAngka.format(awal)}–${fmtAngka.format(awal + d.rows.length - 1)} dari ${fmtAngka.format(d.total)} · ${rp(d.total_ots)}` : '';
  $('btn-prev').disabled = d.halaman <= 1;
  $('btn-next').disabled = d.halaman * d.ukuran >= d.total;
  if (!d.rows.length) {
    $('tbl-ots').innerHTML = `<tbody><tr><td class="loading">${$('f-cari').value.trim() ? 'Tidak ditemukan' : 'Tidak ada outstanding'}</td></tr></tbody>`;
    return;
  }
  const maks = Math.max(...d.rows.map(r => r.ots), 1);
  $('tbl-ots').innerHTML = `
    <thead><tr>
      ${th('nama', KOLOM[d.by])}${th('n_pi', 'Proforma', 'num')}${th('nilai', 'Nilai proforma', 'num')}<th class="num">Cash in</th>
      ${th('pct', 'Terbayar')}${th('ots', 'Outstanding', 'num')}<th class="num">Lewat tempo</th>${th('telat', 'Telat terlama')}
    </tr></thead>
    <tbody>${d.rows.map(r => `
      <tr class="ots-row${state.buka.has(r.kunci) ? ' buka' : ''}" data-kunci="${esc(r.kunci)}" tabindex="0">
        <td class="wrap"><span class="so-no"><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg><b>${esc(r.nama)}</b></span>
          <div class="small muted">${[r.sub, r.n_lain ? `${fmtAngka.format(r.n_lain)} ${LAIN[d.by]}` : ''].filter(Boolean).map(esc).join(' · ')}</div></td>
        <td class="num">${fmtAngka.format(r.n_pi)}</td>
        <td class="num">${angka(r.nilai)}</td>
        <td class="num">${angka(r.cash)}</td>
        <td>${barCair(r.pct)}</td>
        <td class="num"><div class="ots-nilai"><b>${angka(r.ots)}</b><span class="ots-mini"><span style="width:${r.ots / maks * 100}%"></span></span></div></td>
        <td class="num">${r.telat > 0 ? `<span class="ots-merah">${angka(r.telat)}</span>` : '<span class="muted">–</span>'}</td>
        <td>${telat(r.maks_telat)}</td>
      </tr>${htmlDetail(r.kunci)}`).join('')}
    </tbody>`;
}

async function muat() {
  const no = ++state.no;
  const p = new URLSearchParams({ by: state.by, urut: state.urut, arah: state.arah, halaman: state.halaman, q: $('f-cari').value.trim() });
  tampilPesan('');
  if (!state.data) $('tbl-ots').innerHTML = '<tbody><tr><td class="loading">Memuat…</td></tr></tbody>';
  else $('tbl-ots').classList.add('memuat');
  try {
    const d = await ambilJson(`/api/ots-piutang?${p}`);
    if (no !== state.no) return;
    const pertama = !state.data;
    state.data = d;
    if (pertama) {
      renderKpi(d.ringkas);
      renderAging(d.aging);
    }
    renderTabel();
  } catch (e) {
    if (no !== state.no) return;
    console.warn('ots piutang', e);
    tampilPesan(e.message);
  } finally {
    if (no === state.no) $('tbl-ots').classList.remove('memuat');
  }
}

async function muatTren() {
  const t = $('f-tahun').value;
  $('chart-tren').classList.add('memuat');
  try {
    const d = await ambilJson(`/api/ots-piutang/tren?${new URLSearchParams({ tahun: t })}`);
    if ($('f-tahun').value !== t) return;
    const pilih = $('f-tahun');
    if (pilih.options.length <= 1) {
      pilih.insertAdjacentHTML('beforeend', d.daftar_tahun.map(y => `<option value="${y}">${y}</option>`).join(''));
      pilih.value = t;
    }
    renderTren(d.tren, d.tren_lama);
  } catch (e) {
    console.warn('ots tren', e);
    tampilPesan(e.message);
  } finally {
    $('chart-tren').classList.remove('memuat');
  }
}

async function toggle(k) {
  if (state.buka.has(k)) {
    state.buka.delete(k);
    renderTabel();
    return;
  }
  state.buka.set(k, 'muat');
  renderTabel();
  try {
    const d = await ambilJson(`/api/ots-piutang/detail?${new URLSearchParams({ by: state.by, kunci: k, q: $('f-cari').value.trim() })}`);
    if (!state.buka.has(k)) return;
    state.buka.set(k, d.rows);
  } catch (e) {
    console.warn('ots detail', e);
    state.buka.delete(k);
    tampilPesan(e.message);
  }
  renderTabel();
}

function ulang() {
  state.halaman = 1;
  state.buka.clear();
  muat();
}

document.addEventListener('DOMContentLoaded', () => {
  let t = null;
  $('f-cari').addEventListener('input', () => { clearTimeout(t); t = setTimeout(ulang, 350); });
  $('f-by').addEventListener('click', e => {
    const b = e.target.closest('button[data-v]');
    if (!b || b.dataset.v === state.by) return;
    document.querySelectorAll('#f-by button').forEach(x => x.classList.toggle('aktif', x === b));
    state.by = b.dataset.v;
    ulang();
  });
  $('tbl-ots').addEventListener('click', e => {
    const h = e.target.closest('th[data-urut]');
    if (h) {
      const k = h.dataset.urut;
      if (state.urut === k) state.arah = state.arah === 'asc' ? 'desc' : 'asc';
      else { state.urut = k; state.arah = k === 'nama' ? 'asc' : 'desc'; }
      ulang();
      return;
    }
    const tr = e.target.closest('tr.ots-row');
    if (tr) toggle(tr.dataset.kunci);
  });
  $('tbl-ots').addEventListener('keydown', e => {
    const tr = e.target.closest('tr.ots-row');
    if (tr && e.target === tr && e.key === 'Enter') toggle(tr.dataset.kunci);
  });
  $('btn-prev').addEventListener('click', () => { state.halaman -= 1; state.buka.clear(); muat(); });
  $('btn-next').addEventListener('click', () => { state.halaman += 1; state.buka.clear(); muat(); });
  $('f-tahun').addEventListener('change', muatTren);
  muat();
  muatTren();
});
const fmtAngka = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 });
const fmtQty = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
const fmtPersen = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const fmtTanggal = new Intl.DateTimeFormat('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
const NAMA_BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const STRIP = '–';

const ada = v => v !== null && v !== undefined && v !== '';

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const teks = v => ada(v) ? esc(v) : STRIP;

const angka = v => {
  if (!ada(v)) return STRIP;
  const n = Number(v);
  const s = fmtAngka.format(n);
  return n < 0 ? `<span class="neg">${s}</span>` : s;
};

const qty = v => ada(v) ? fmtQty.format(Number(v)) : STRIP;

const persen = v => ada(v) ? `${fmtPersen.format(Number(v))}%` : STRIP;

const persenKomisi = v => ada(v) ? `${fmtPersen.format(Number(v) * 100)}%` : STRIP;

const ringkas = v => (ada(v) ? `Rp ${fmtAngka.format(Number(v))}` : STRIP);

const ringkasSumbu = v => {
  if (!ada(v)) return STRIP;
  const n = Number(v);
  const a = Math.abs(n);
  if (a >= 1e9) return `Rp ${fmtPersen.format(n / 1e9)} M`;
  if (a >= 1e6) return `Rp ${fmtPersen.format(n / 1e6)} jt`;
  return `Rp ${fmtAngka.format(n)}`;
};

const tanggal = v => {
  if (!ada(v)) return STRIP;
  const d = new Date(String(v).slice(0, 10) + 'T00:00:00');
  return Number.isNaN(d.getTime()) ? esc(v) : fmtTanggal.format(d);
};

const labelOmzet = i => (i === 0 ? 'Omzet Diakui' : `Omzet ${i}`);

const bulan = v => {
  if (!ada(v)) return STRIP;
  const [y, m] = String(v).split('-');
  return `${NAMA_BULAN[Number(m) - 1] || m} ${y}`;
};

const barPersen = v => {
  if (!ada(v)) return STRIP;
  const n = Math.max(0, Math.min(100, Number(v)));
  return `<div class="pct-cell"><div class="bar ${n >= 100 ? 'full' : ''}"><span style="width:${n}%"></span></div><span class="v">${persen(v)}</span></div>`;
};

const CSRF = (document.querySelector('meta[name="csrf-token"]') || {}).content || '';

const noDok = v => String(v ?? '').replace(/~[A-Z]+$/, '');

function keLogin() {
  const tujuan = location.pathname + location.search;
  location.href = `/login?next=${encodeURIComponent(tujuan)}`;
}

async function mintaJson(url, opsi, pesanPutus, pesanGagal) {
  let res;
  try {
    res = await fetch(url, opsi);
  } catch (e) {
    throw new Error(pesanPutus);
  }
  let data = null;
  try {
    data = await res.json();
  } catch (e) {
    data = null;
  }
  if (res.status === 401) {
    keLogin();
    throw new Error((data && data.pesan) || 'Sesi berakhir. Silakan login lagi.');
  }
  if (!res.ok) throw Object.assign(new Error((data && data.pesan) || pesanGagal), { status: res.status });
  return data;
}

function ambilJson(url) {
  return mintaJson(url, { headers: { Accept: 'application/json' } },
    'Koneksi ke server terputus. Periksa internet lalu coba lagi.',
    'Data belum bisa dimuat. Coba lagi beberapa saat lagi.');
}

async function unduhXlsx(nama, sheets) {
  let res;
  try {
    res = await fetch('/api/export/xlsx', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': CSRF },
      body: JSON.stringify({ nama, sheets })
    });
  } catch (e) {
    throw new Error('Koneksi ke server terputus. Coba lagi.');
  }
  if (res.status === 401) { keLogin(); throw new Error('Sesi berakhir. Silakan login lagi.'); }
  if (!res.ok) {
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    throw new Error((data && data.pesan) || 'File Excel belum bisa dibuat. Coba lagi.');
  }
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${nama}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function kirimJson(url, body) {
  return mintaJson(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-CSRF-Token': CSRF },
    body: JSON.stringify(body || {})
  }, 'Koneksi ke server terputus. Perubahan belum tersimpan.', 'Perubahan belum tersimpan. Coba lagi.');
}

(async () => {
  const el = document.getElementById('sync-info');
  if (!el) return;
  try {
    const info = await ambilJson('/api/info');
    const t = info.sync_terakhir;
    el.textContent = t ? `Data BC per ${tanggal(t)}, ${t.slice(11, 16)} WIB` : 'Belum ada sync';
  } catch (e) {
    el.textContent = '';
  }
})();

(() => {
  const nav = document.querySelector('.nav');
  const aktif = nav && nav.querySelector('.nav-item.active');
  if (aktif && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = aktif.offsetLeft - nav.offsetLeft - (nav.clientWidth - aktif.offsetWidth) / 2;
})();

(() => {
  const wadah = document.getElementById('merk');
  if (!wadah) return;
  const btn = document.getElementById('merk-btn');
  const menu = document.getElementById('merk-menu');
  const terap = document.getElementById('merk-terap');
  const awal = { grup: wadah.dataset.grup, pilih: (wadah.dataset.pilih || '').split(',').filter(Boolean).sort().join(',') };
  const fokusan = () => [...menu.querySelectorAll('.merk-opsi, .merk-cb input, .merk-rinci input, .merk-terap:not([hidden])')];
  const bacaRinci = () => Object.fromEntries([...menu.querySelectorAll('.merk-rinci')]
    .map(w => [w.dataset.brand, [...w.querySelectorAll('input:checked')].map(x => x.value)]).filter(([, isi]) => isi.length));
  const rinciAwal = JSON.stringify(bacaRinci());
  const pilihan = () => {
    const cek = [...menu.querySelectorAll('.merk-cb input:checked')];
    const grup = cek.length ? cek[0].closest('.merk-anak').dataset.grup : null;
    return { grup, brand: cek.map(c => c.value) };
  };
  const segarTerap = () => {
    const p = pilihan();
    terap.hidden = !p.grup || (p.grup === awal.grup && [...p.brand].sort().join(',') === awal.pilih && JSON.stringify(bacaRinci()) === rinciAwal);
  };
  const buka = fokus => {
    menu.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    if (fokus) (menu.querySelector('.merk-opsi.aktif') || fokusan()[0]).focus();
  };
  const tutup = kembali => {
    if (menu.hidden) return;
    menu.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    if (kembali) btn.focus();
  };
  const simpan = async (grup, brand, rinci = {}) => {
    tutup(false);
    wadah.classList.add('memuat');
    try {
      await kirimJson('/api/brand', { grup, brand, rinci });
      location.href = location.pathname;
    } catch (err) {
      wadah.classList.remove('memuat');
      if (typeof toast === 'function') toast(err.message);
    }
  };
  btn.addEventListener('click', () => (menu.hidden ? buka(false) : tutup(false)));
  btn.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); buka(true); }
  });
  menu.addEventListener('keydown', e => {
    const list = fokusan();
    const i = list.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); list[(i + 1) % list.length].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); list[(i - 1 + list.length) % list.length].focus(); }
    else if (e.key === 'Escape' || e.key === 'Tab') tutup(e.key === 'Escape');
  });
  document.addEventListener('click', e => { if (!wadah.contains(e.target)) tutup(false); });
  menu.addEventListener('change', e => {
    const cb = e.target.closest('.merk-cb input, .merk-rinci input');
    if (!cb) return;
    const grup = cb.closest('.merk-anak').dataset.grup;
    const rinci = cb.closest('.merk-rinci');
    if (rinci && cb.checked) menu.querySelector(`.merk-anak[data-grup="${grup}"] .merk-cb input[value="${rinci.dataset.brand}"]`).checked = true;
    if (!rinci && !cb.checked) menu.querySelectorAll(`.merk-rinci[data-brand="${cb.value}"] input`).forEach(x => { x.checked = false; });
    menu.querySelectorAll('.merk-anak').forEach(a => {
      if (a.dataset.grup !== grup) a.querySelectorAll('input').forEach(x => { x.checked = false; });
    });
    segarTerap();
    cb.closest('label').scrollIntoView({ block: 'nearest' });
  });
  menu.addEventListener('click', e => {
    if (e.target.closest('.merk-terap')) {
      const p = pilihan();
      if (p.grup) simpan(p.grup, p.brand, bacaRinci());
      return;
    }
    const o = e.target.closest('.merk-opsi');
    if (!o) return;
    const grup = o.dataset.grup;
    const anak = menu.querySelector(`.merk-anak[data-grup="${grup}"]`);
    const semua = anak ? [...anak.querySelectorAll('.merk-cb input')].map(x => x.value) : [];
    if (grup === awal.grup && (!anak || (awal.pilih === [...semua].sort().join(',') && rinciAwal === '{}'))) { tutup(true); return; }
    simpan(grup, semua);
  });
})();

const LABEL_FIELD = {
  sales: 'Sales', arsitek: 'Arsitek', kontraktor: 'Kontraktor', pmsm: 'PMSM', kontrak: 'Kontrak',
  cash_in: 'Cash In', project: 'Project', customer: 'Customer', top: 'TOP',
  so_dihapus: 'SO Dihapus'
};

const nilaiField = (field, v) => {
  if (!ada(v)) return `<span class="muted">${STRIP}</span>`;
  if (field === 'kontrak') return angka(v);
  if (field === 'cash_in') {
    const m = String(v).match(/^(-?[0-9.]+) \((\d{4}-\d{2}-\d{2})\)$/);
    if (m) return `${angka(m[1])} <span class="muted small">${tanggal(m[2])}</span>`;
  }
  return esc(v);
};

const sumberField = r => (r.sumber === 'BC' ? 'BC' : esc(r.oleh || '–'));
function pilihBulan(el, opsi) {
  const NAMA = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  const PANJANG = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  const st = { nilai: opsi.nilai, tahun: Number(opsi.nilai.slice(0, 4)) };
  el.classList.add('bp');
  el.innerHTML = `
    <button type="button" class="bp-tombol" aria-haspopup="dialog" aria-expanded="false">
      <span class="bp-teks"></span>
      <svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>
    </button>
    <div class="bp-pop" role="dialog" aria-label="Pilih bulan" hidden>
      <div class="bp-head">
        <button type="button" class="btn-icon" data-bp-th="-1" aria-label="Tahun sebelumnya"><svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg></button>
        <b class="bp-tahun"></b>
        <button type="button" class="btn-icon" data-bp-th="1" aria-label="Tahun berikutnya"><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></button>
      </div>
      <div class="bp-grid"></div>
    </div>`;
  const tombol = el.querySelector('.bp-tombol');
  const pop = el.querySelector('.bp-pop');
  const maks = () => opsi.maks || '9999-12';
  function render() {
    el.querySelector('.bp-teks').textContent = `${PANJANG[Number(st.nilai.slice(5)) - 1]} ${st.nilai.slice(0, 4)}`;
    el.querySelector('.bp-tahun').textContent = st.tahun;
    el.querySelector('[data-bp-th="1"]').disabled = `${st.tahun + 1}-01` > maks();
    el.querySelector('.bp-grid').innerHTML = NAMA.map((n, i) => {
      const b = `${st.tahun}-${String(i + 1).padStart(2, '0')}`;
      return `<button type="button" data-bp="${b}" class="${b === st.nilai ? 'aktif' : ''}"${b > maks() ? ' disabled' : ''}>${n}</button>`;
    }).join('');
  }
  function buka(ya) {
    pop.hidden = !ya;
    tombol.setAttribute('aria-expanded', ya ? 'true' : 'false');
    if (!ya) return;
    st.tahun = Number(st.nilai.slice(0, 4));
    render();
    pop.classList.remove('kiri');
    pop.classList.toggle('kiri', pop.getBoundingClientRect().left < 8);
  }
  tombol.addEventListener('click', () => buka(pop.hidden));
  el.addEventListener('click', e => {
    const th = e.target.closest('[data-bp-th]');
    if (th) { st.tahun += Number(th.dataset.bpTh); render(); return; }
    const b = e.target.closest('[data-bp]');
    if (b && !b.disabled) {
      buka(false);
      if (b.dataset.bp !== st.nilai) { st.nilai = b.dataset.bp; render(); opsi.ubah(st.nilai); }
    }
  });
  document.addEventListener('click', e => { if (!el.contains(e.target)) buka(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !pop.hidden) buka(false); });
  render();
  return { set(v) { st.nilai = v; render(); } };
}
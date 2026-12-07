const $ = id => document.getElementById(id);
const state = { tahun: new Date().getFullYear(), data: null };

let timerToast = null;
function toast(t) {
  $('toast-teks').textContent = t;
  $('toast').hidden = false;
  clearTimeout(timerToast);
  timerToast = setTimeout(() => { $('toast').hidden = true; }, 2200);
}

function tampilPesan(t) {
  $('pesan').textContent = t;
  $('pesan').hidden = !t;
}

const pctTeks = v => (ada(v) ? String(Math.round(Number(v) * 100 * 10000) / 10000).replace('.', ',') : '');
const rpTeks = v => (ada(v) ? fmtAngka.format(Math.round(Number(v))) : '');
const bacaRp = v => String(v || '').replace(/[^\d]/g, '');

async function muat() {
  tampilPesan('');
  try {
    const d = await ambilJson(`/api/data-sales?tahun=${state.tahun}`);
    state.data = d;
    $('ds-tahun').innerHTML = d.tahun_list.map(t => `<option value="${t}"${t === d.tahun ? ' selected' : ''}>${t}</option>`).join('');
    if (!d.aktif) tampilPesan('Brand ini belum punya aturan komisi.');
    renderGrup();
    renderSales();
  } catch (e) {
    tampilPesan(e.message);
  }
}

function kartuGrup(g) {
  const tim = g.tipe === 'TIM';
  return `
    <form class="ds-kartu${tim ? ' tim' : ''}" data-kode="${esc(g.kode)}">
      <div class="ds-kartu-head">
        <b>${esc(g.kode)}</b>
        <span class="muted small">${tim ? 'Sales manager' : `${fmtAngka.format(g.jumlah || 0)} sales`}</span>
        <button type="button" class="ds-hapus" data-hapus="${esc(g.kode)}" aria-label="Hapus grup ${esc(g.kode)}" title="Hapus grup"><svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg></button>
      </div>
      <label class="ds-field"><span>${tim ? 'Batas omzet tim' : 'Batas omzet'}</span>
        <span class="ds-input rp"><i>Rp</i><input name="batas" inputmode="numeric" value="${rpTeks(g.batas_omzet)}"></span></label>
      <div class="ds-dua">
        <label class="ds-field"><span>Di bawah batas</span>
          <span class="ds-input pct"><input name="bawah" inputmode="decimal" value="${pctTeks(g.persen_bawah)}"><i>%</i></span></label>
        <label class="ds-field"><span>Achieve</span>
          <span class="ds-input pct"><input name="atas" inputmode="decimal" value="${pctTeks(g.persen_atas)}"><i>%</i></span></label>
      </div>
      <button type="submit" class="btn-utama btn-utama-auto ds-simpan" hidden>Simpan</button>
    </form>`;
}

function renderGrup() {
  const d = state.data;
  $('ds-salin').hidden = d.grup.length > 0;
  $('ds-salin').textContent = `Salin dari ${d.tahun - 1}`;
  $('ds-grup').innerHTML = d.grup.map(kartuGrup).join('') + `
    <form class="ds-kartu baru" data-baru="1">
      <div class="ds-kartu-head"><input name="kode" class="ds-kode" placeholder="Grup baru" maxlength="20"></div>
      <label class="ds-field"><span>Batas omzet</span>
        <span class="ds-input rp"><i>Rp</i><input name="batas" inputmode="numeric"></span></label>
      <div class="ds-dua">
        <label class="ds-field"><span>Di bawah batas</span>
          <span class="ds-input pct"><input name="bawah" inputmode="decimal"><i>%</i></span></label>
        <label class="ds-field"><span>Achieve</span>
          <span class="ds-input pct"><input name="atas" inputmode="decimal"><i>%</i></span></label>
      </div>
      <button type="submit" class="btn-utama btn-utama-auto ds-simpan" hidden>Tambah</button>
    </form>`;
}

function opsiGrup(pilih) {
  const g = state.data.grup;
  return `<option value="">Tanpa grup</option>${g.filter(x => x.tipe !== 'TIM').map(x => `<option value="${esc(x.kode)}"${x.kode === pilih ? ' selected' : ''}>${esc(x.kode)}</option>`).join('')}
    ${g.filter(x => x.tipe === 'TIM').map(x => `<option value="${esc(x.kode)}"${x.kode === pilih ? ' selected' : ''}>Sales manager (${esc(x.kode)})</option>`).join('')}`;
}

function renderSales() {
  const d = state.data;
  const q = $('ds-cari').value.trim().toLowerCase();
  const tim = new Set(d.grup.filter(x => x.tipe === 'TIM').map(x => x.kode));
  const rows = d.sales.filter(s => !q || s.sales.toLowerCase().includes(q));
  if (!rows.length) {
    $('ds-sales').innerHTML = '<tbody><tr><td class="loading">Tidak ada sales.</td></tr></tbody>';
    return;
  }
  $('ds-sales').innerHTML = `
    <thead><tr><th>Sales</th><th>Grup</th><th>Sales manager</th><th>Status</th></tr></thead>
    <tbody>${rows.map(s => {
      const manager = tim.has(s.grup);
      return `
      <tr data-sales="${esc(s.sales)}">
        <td><b>${esc(s.sales)}</b></td>
        <td><select class="km-select" data-ubah="grup">${opsiGrup(s.grup)}</select></td>
        <td>${manager ? '<span class="muted">–</span>' : `<select class="km-select" data-ubah="manager"><option value="">Tidak ada</option>${d.manager.filter(m => m !== s.sales).map(m => `<option value="${esc(m)}"${m === s.manager ? ' selected' : ''}>${esc(m)}</option>`).join('')}</select>`}</td>
        <td><label class="ds-toggle"><input type="checkbox" data-ubah="aktif"${s.aktif ? ' checked' : ''}><span></span><b>${s.aktif ? 'Aktif' : 'Tidak aktif'}</b></label></td>
      </tr>`;
    }).join('')}</tbody>`;
}

async function simpanSales(sel) {
  const tr = sel.closest('tr');
  const isi = { tahun: state.tahun, sales: tr.dataset.sales, [sel.dataset.ubah]: sel.type === 'checkbox' ? sel.checked : sel.value };
  sel.disabled = true;
  try {
    await kirimJson('/api/data-sales/sales', isi);
    const s = state.data.sales.find(x => x.sales === tr.dataset.sales);
    toast('Tersimpan');
    await muat();
  } catch (e) {
    toast(e.message);
    renderSales();
  }
}

async function simpanGrup(f) {
  const val = n => f.querySelector(`[name="${n}"]`).value;
  const isi = {
    tahun: state.tahun, baru: !!f.dataset.baru,
    kode: f.dataset.baru ? val('kode') : f.dataset.kode,
    batas: bacaRp(val('batas')), bawah: val('bawah'), atas: val('atas')
  };
  if (!isi.kode || !isi.batas || !isi.bawah || !isi.atas) { toast('Lengkapi semua isian'); return; }
  const b = f.querySelector('.ds-simpan');
  b.disabled = true;
  try {
    await kirimJson('/api/data-sales/grup', isi);
    toast('Tersimpan');
    await muat();
  } catch (e) {
    toast(e.message);
    b.disabled = false;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  $('ds-tahun').addEventListener('change', e => { state.tahun = Number(e.target.value); muat(); });
  $('ds-cari').addEventListener('input', renderSales);
  $('ds-sales').addEventListener('change', e => { if (e.target.dataset.ubah) simpanSales(e.target); });
  $('ds-grup').addEventListener('input', e => {
    const f = e.target.closest('form');
    if (!f) return;
    if (e.target.name === 'batas') {
      const angkaSaja = bacaRp(e.target.value);
      e.target.value = angkaSaja ? fmtAngka.format(Number(angkaSaja)) : '';
    }
    f.querySelector('.ds-simpan').hidden = false;
    f.classList.add('diubah');
  });
  $('ds-grup').addEventListener('submit', e => { e.preventDefault(); simpanGrup(e.target); });
  $('ds-grup').addEventListener('click', async e => {
    const h = e.target.closest('[data-hapus]');
    if (!h) return;
    const g = state.data.grup.find(x => x.kode === h.dataset.hapus);
    const n = state.data.sales.filter(x => x.grup === h.dataset.hapus).length;
    if (!confirm(`Hapus grup ${h.dataset.hapus} tahun ${state.tahun}?${n ? ` ${n} sales jadi tanpa grup.` : ''}`)) return;
    h.disabled = true;
    try {
      await kirimJson('/api/data-sales/grup/hapus', { tahun: state.tahun, kode: g.kode });
      toast('Grup dihapus');
      muat();
    } catch (err) {
      toast(err.message);
      h.disabled = false;
    }
  });
  $('ds-salin').addEventListener('click', async () => {
    if (!confirm(`Salin grup dan anggota dari ${state.tahun - 1} ke ${state.tahun}?`)) return;
    try {
      await kirimJson('/api/data-sales/salin', { tahun: state.tahun });
      toast('Tersalin');
      muat();
    } catch (e) {
      toast(e.message);
    }
  });
  muat();
});
function OmzetSales(el, awal, opsi = {}) {
  const st = { bulan: awal || '', sales: '', kanal: '', cache: {}, no: 0 };
  const NAMA = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  const KUNCI = '<svg class="os-kunci" viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
  const CEK = '<svg class="os-cek" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  const geser = (b, n) => {
    const [y, m] = b.split('-').map(Number);
    const d = new Date(y, m - 1 + n, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  };
  const label = b => `${NAMA[Number(b.slice(5)) - 1]} ${b.slice(0, 4)}`;
  if (!st.bulan) st.bulan = geser(new Date().toISOString().slice(0, 7), -1);

  el.classList.add('card', 'os-card');
  el.innerHTML = `
    <div class="card-head">
      <h3>Omzet per sales</h3>
      <div class="os-nav">
        ${opsi.tanpaNavigasi ? '' : '<button type="button" class="btn-icon" data-os="-1" aria-label="Bulan sebelumnya"><svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg></button>'}
        <b class="os-bulan${opsi.tanpaNavigasi ? ' polos' : ''}"></b>
        ${opsi.tanpaNavigasi ? '' : '<button type="button" class="btn-icon" data-os="1" aria-label="Bulan berikutnya"><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></button>'}
      </div>
    </div>
    <div class="os-ringkas"></div>
    <div class="os-list"></div>`;
  const $b = el.querySelector('.os-bulan');
  const $r = el.querySelector('.os-ringkas');
  const $l = el.querySelector('.os-list');

  async function ambil(tahun) {
    const kunci = `${tahun}|${st.sales}|${st.kanal}`;
    if (!st.cache[kunci]) {
      const p = new URLSearchParams({ tahun });
      if (st.sales) p.set('sales', st.sales);
      if (st.kanal) p.set('kanal', st.kanal);
      st.cache[kunci] = ambilJson(`/api/omzet/akumulasi?${p}`).catch(e => { delete st.cache[kunci]; throw e; });
    }
    return st.cache[kunci];
  }

  function render(d) {
    const b = st.bulan;
    $b.innerHTML = `${label(b)}${d.tutup[b] ? KUNCI : ''}`;
    $b.title = d.tutup[b] ? `Closed · ${d.tutup[b].oleh || ''}` : '';
    const list = d.rows.map(r => ({ r, x: r.bulan.find(y => y.bulan === b) })).filter(o => o.x)
      .sort((a, c) => Number(c.x.omzet) - Number(a.x.omzet));
    if (!list.length) {
      $r.innerHTML = '';
      $l.innerHTML = `<div class="loading">Tidak ada omzet di ${esc(label(b))}.</div>`;
      return;
    }
    const total = list.reduce((a, o) => a + Number(o.x.omzet), 0);
    const grup = list.filter(o => o.r.grup);
    $r.innerHTML = `<span>Total <b>${angka(total)}</b></span><span>Achieve <b>${fmtAngka.format(grup.filter(o => o.x.achieve).length)}</b> dari ${fmtAngka.format(grup.length)}</span>`;
    const maks = Math.max(...list.map(o => Math.max(Number(o.x.omzet), Number(o.r.batas_omzet || 0))), 1);
    $l.innerHTML = list.map(({ r, x }) => {
      const om = Number(x.omzet);
      const batas = Number(r.batas_omzet || 0);
      const info = r.manager ? '<span class="os-mgr">Sales manager</span>' : !r.grup ? 'Tanpa grup'
        : x.achieve ? `${esc(r.grup)} · <span class="os-ok">${CEK}Achieve</span>`
          : `${esc(r.grup)} · ${fmtPersen.format(batas ? om / batas * 100 : 0)}% dari ${angka(batas)}`;
      return `
      <div class="os-row${x.achieve ? ' ach' : ''}">
        <div class="os-top"><b title="${esc(r.sales || '')}">${teks(r.sales)}</b><span class="${om < 0 ? 'neg' : ''}">${angka(om)}</span></div>
        <div class="os-track"><span class="os-isi" style="width:${Math.max(0, om) / maks * 100}%"></span>${batas ? `<span class="os-batas" style="left:${batas / maks * 100}%"></span>` : ''}</div>
        <div class="os-sub">${info}</div>
      </div>`;
    }).join('');
  }

  async function muat() {
    const no = ++st.no;
    $b.textContent = label(st.bulan);
    el.classList.add('memuat');
    try {
      const d = await ambil(st.bulan.slice(0, 4));
      if (no === st.no) render(d);
    } catch (e) {
      if (no === st.no) { $r.innerHTML = ''; $l.innerHTML = `<div class="loading">${esc(e.message)}</div>`; }
    } finally {
      if (no === st.no) el.classList.remove('memuat');
    }
  }

  el.addEventListener('click', e => {
    const t = e.target.closest('[data-os]');
    if (!t) return;
    st.bulan = geser(st.bulan, Number(t.dataset.os));
    muat();
  });

  return {
    set(bulan, sales, kanal) {
      if (bulan) st.bulan = bulan;
      if (sales !== undefined) st.sales = sales;
      if (kanal !== undefined) st.kanal = kanal;
      muat();
    },
    segarkan() { st.cache = {}; muat(); }
  };
}
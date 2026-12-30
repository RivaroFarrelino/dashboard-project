(() => {
  const $ = id => document.getElementById(id);
  const IKON = {
    v: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    x: '<svg viewBox="0 0 24 24"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>',
    c: '<svg viewBox="0 0 24 24"><path d="M12 5.5v13M5.5 12h13"/></svg>'
  };
  const LABEL = { semua: 'Semua', belum: 'Belum', ada: 'Ada', tidak: 'Tidak ada', temuan: 'Temuan' };
  const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  const GARIS = 48;
  const GESER = 92;
  const PER_LAYAR = 60;
  const JEDA_CEK = 15000;
  const JEDA_MUAT = 600000;
  const antri = new Map();
  const st = { batas: PER_LAYAR, item: new Map(), sejak: '', muatPada: 0, rows: [], temuan: [], brand: [], periode: null, daftar: [], luar: [], urutCari: 0, jeda: 0, tab: 'semua', q: '', buka: new Set(), kunci: -1000, toast: 0 };
  const diam = matchMedia('(prefers-reduced-motion: reduce)');

  const kata = () => st.q.toLowerCase().split(/[\s/]+/).filter(Boolean);
  const nomorCari = k => (/^\d{1,3}$/.test(k[0] || '') ? k[0] : '');
  const kunci = r => `${r.brand}|${r.kode}`;
  const brandTeks = () => st.brand.map(b => b.kode).join(',');
  const cocok = r => {
    if (!st.q) return true;
    const k = kata();
    const isi = `${r.no} ${r.kode || ''} ${r.so || ''} ${r.project || ''} ${r.project_code || ''} ${r.customer || ''} ${r.aplikator || ''} ${r.catatan || ''}`.toLowerCase();
    const no = nomorCari(k);
    if (!no) return k.every(x => isi.includes(x));
    const urutNo = r.no.split('/')[0];
    return (urutNo.startsWith(no) || urutNo.replace(/^0+/, '').startsWith(no)) && k.slice(1).every(x => (/^\d+$/.test(x) ? r.no.split('/').slice(1).some(b => b === x || (b.length === 4 && b.endsWith(x))) : isi.includes(x)));
  };
  const urutPas = (a, b) => {
    const n = Number(nomorCari(kata()));
    return n ? (parseInt(b.no, 10) === n) - (parseInt(a.no, 10) === n) : 0;
  };
  const urutBaru = (a, b) => (b.waktu || '').localeCompare(a.waktu || '');
  const pilihan = {
    belum: () => st.rows.filter(r => r.status === 'belum' && cocok(r)).sort((a, b) => urutPas(a, b) || a.urutan - b.urutan),
    ada: () => st.rows.filter(r => r.status === 'ada' && cocok(r)).sort((a, b) => urutPas(a, b) || urutBaru(a, b)),
    tidak: () => st.rows.filter(r => r.status === 'tidak' && cocok(r)).sort((a, b) => urutPas(a, b) || urutBaru(a, b)),
    temuan: () => st.temuan.filter(cocok).sort(urutBaru)
  };
  const tampil = () => {
    if (st.tab === 'temuan') return [...(aktif() ? [{ jenis: 'catat' }] : []), ...pilihan.temuan()];
    if (st.tab !== 'semua') return pilihan[st.tab]();
    return ['ada', 'tidak', 'temuan'].reduce((isi, k) => {
      const bagian = pilihan[k]();
      return bagian.length ? [...isi, { jenis: k, n: bagian.length }, ...bagian] : isi;
    }, pilihan.belum());
  };
  const kunciBaris = x => (x.jenis ? `j|${x.jenis}` : x.status ? `k|${kunci(x)}` : `t|${x.id}`);
  const aktif = () => !!(st.periode && st.periode.aktif);
  const namaBulan = b => `${BULAN[Number(b.slice(5, 7)) - 1]} ${b.slice(0, 4)}`;
  const rentang = p => `${tgl(p.mulai)} – ${tgl(p.selesai)}`;
  const tgl = w => `${Number(w.slice(8, 10))} ${NAMA_BULAN[Number(w.slice(5, 7)) - 1]} ${w.slice(0, 4)}`;
  const nomor = no => { const i = no.indexOf('/'); return i > 0 ? `<b>${esc(no.slice(0, i))}</b><span>${esc(no.slice(i))}</span>` : `<b>${esc(no)}</b>`; };
  const pendek = r => esc(r.no.split('/')[0]);
  const meta = (...isi) => `<span class="sg-meta">${isi.filter(Boolean).map(t => `<span${t.length > 30 ? ' class="panjang"' : ''}>${esc(t)}</span>`).join(' · ')}</span>`;
  const kirimUrut = (kunci, fn) => {
    const p = (antri.get(kunci) || Promise.resolve()).catch(() => {}).then(fn);
    antri.set(kunci, p);
    const lepasAntri = () => { if (antri.get(kunci) === p) antri.delete(kunci); };
    p.then(lepasAntri, lepasAntri);
    return p;
  };
  const sekarang = () => { const w = new Date(); const p = v => String(v).padStart(2, '0'); return `${w.getFullYear()}-${p(w.getMonth() + 1)}-${p(w.getDate())} ${p(w.getHours())}:${p(w.getMinutes())}:${p(w.getSeconds())}`; };

  const jam = w => `${Number(w.slice(8, 10))} ${NAMA_BULAN[Number(w.slice(5, 7)) - 1]} ${w.slice(11, 16)}`;

  function baris(r) {
    const buka = st.buka.has(kunci(r));
    const jml = r.n_siap === r.n_total ? `${r.n_siap} item` : `${r.n_siap} dari ${r.n_total} item`;
    const tombol = (ke, kelas, teks_) => `<button type="button" class="${kelas}" data-ke="${ke}" aria-pressed="${r.status === ke}" aria-label="${esc(r.no)} ${teks_}">${IKON[kelas]}</button>`;
    const tanda = r.status === 'belum' ? '' : `<span class="sg-tanda ${r.status}" role="img" aria-label="${LABEL[r.status]}">${r.status === 'ada' ? IKON.v : IKON.x}</span>`;
    return `<li class="sg-baris st-${r.status}" data-k="${esc(kunci(r))}"><div class="sg-kartu"><div class="sg-inti">
      <button type="button" class="sg-info" aria-expanded="${buka}">
        <span class="sg-no">${nomor(r.no)}</span>
        <span class="sg-nama">${esc(r.project)}</span>
        ${r.status === 'belum' ? meta(jml, r.so) : meta(r.oleh, jam(r.waktu))}
      </button>
      ${aktif() ? `<div class="sg-aksi">${tombol('tidak', 'x', 'tidak ada')}${tombol('ada', 'v', 'ada')}</div>` : tanda}
    </div>${buka ? rinci(r) : ''}</div></li>`;
  }

  const barisTemuan = r => `<li class="sg-baris" data-t="${esc(r.id)}"><div class="sg-kartu"><div class="sg-inti">
      <button type="button" class="sg-info" data-ubah>
        <span class="sg-no">${nomor(r.no)}</span>
        ${r.project ? `<span class="sg-nama">${esc(r.project)}</span>` : ''}
        ${r.aplikator ? meta(r.aplikator) : ''}
        ${meta(r.alasan || 'Dicatat manual', r.so)}
        ${meta(r.oleh, jam(r.waktu))}
        ${r.catatan ? `<span class="sg-catatan">${esc(r.catatan)}</span>` : aktif() ? '<span class="sg-catatan isi">Tambah catatan</span>' : ''}
      </button>
      ${aktif() ? `<div class="sg-aksi"><button type="button" class="u" data-buang aria-label="Hapus temuan ${esc(r.no)}">${IKON.x}</button></div>` : ''}
    </div></div></li>`;

  const barisLuar = r => `<li class="sg-baris"><div class="sg-kartu"><div class="sg-inti">
      <div class="sg-info"><span class="sg-no">${nomor(r.no)}</span><span class="sg-nama">${esc(r.project)}</span>${meta(r.alasan)}</div>
      <div class="sg-aksi"><button type="button" class="c" data-catat="${esc(kunci(r))}" aria-label="Catat ${esc(r.no)} sebagai temuan">${IKON.c}</button></div>
    </div></div></li>`;

  function gambarLuar() {
    const el = $('sg-luar');
    const buka = aktif() && (st.tab === 'semua' || st.tab === 'belum') && !!st.q;
    el.hidden = !buka;
    $('sg-list').classList.toggle('isi-luar', buka);
    if (!buka) return;
    const ada_ = new Set(st.temuan.map(kunci));
    const isi = st.luar.filter(r => !ada_.has(kunci(r)));
    el.innerHTML = `${isi.length ? `<h2>Di luar list</h2><ul class="sg-list">${isi.map(barisLuar).join('')}</ul>` : ''}<button type="button" class="sg-manual" data-manual>Catat temuan manual</button>`;
  }

  function cariLuar() {
    clearTimeout(st.jeda);
    const no = ++st.urutCari;
    st.luar = [];
    if (!st.q || !aktif()) return;
    st.jeda = setTimeout(async () => {
      try {
        const d = await ambilJson(`/api/so-fg/cari?${new URLSearchParams({ q: st.q, brand: brandTeks() })}`);
        if (no !== st.urutCari) return;
        st.luar = d.rows;
        gambarLuar();
        kosong(hitung());
      } catch (e) { console.debug('so-fg cari', e.message); }
    }, 180);
  }

  const rinci = r => {
    const isi = st.item.get(kunci(r));
    const kepala = `<li class="kepala">${[r.so, r.customer].filter(Boolean).map(esc).join(' · ')}</li>`;
    if (!isi) return `<ul class="sg-rinci" aria-busy="true">${kepala}</ul>`;
    return `<ul class="sg-rinci">${kepala}${isi.map(i => {
      const uk = i.lebar && i.tinggi ? `${qty(i.lebar)} x ${qty(i.tinggi)}` : '';
      return `<li><div>${esc(i.nama || i.item)}<span>${[i.opening, i.unit, uk].filter(Boolean).map(esc).join(' · ')}</span></div><em>${i.qty === i.pesan ? qty(i.qty) : `${qty(i.qty)} / ${qty(i.pesan)}`}</em></li>`;
    }).join('')}</ul>`;
  };

  const cariLi = r => $('sg-list').querySelector(`[data-k="${CSS.escape(kunci(r))}"]`);

  async function muatItem(r) {
    if (st.item.has(kunci(r))) return;
    try {
      const d = await ambilJson(`/api/so-fg/item?${new URLSearchParams({ periode: st.periode.id, brand: r.brand, kode: r.kode })}`);
      st.item.set(kunci(r), d.rows);
    } catch (e) {
      st.buka.delete(kunci(r));
      pesan('tidak', esc(e.message), 'Coba lagi', () => bukaTutup(r));
    }
    const li = cariLi(r);
    if (li && li.style.position !== 'absolute') li.outerHTML = baris(r);
  }

  function bukaTutup(r) {
    const k = kunci(r);
    if (st.buka.has(k)) st.buka.delete(k); else st.buka.add(k);
    const li = cariLi(r);
    if (li) li.outerHTML = baris(r);
    if (st.buka.has(k)) muatItem(r);
  }

  function hitung(naik) {
    const n = { belum: 0, ada: 0, tidak: 0 };
    const c = { semua: 0, belum: 0, ada: 0, tidak: 0, temuan: st.temuan.filter(cocok).length };
    st.rows.forEach(r => { n[r.status] += 1; if (cocok(r)) { c[r.status] += 1; c.semua += 1; } });
    const total = st.rows.length;
    const selesai = n.ada + n.tidak;
    $('sg-selesai').textContent = fmtAngka.format(selesai);
    $('sg-total').textContent = `/ ${fmtAngka.format(total)}`;
    const g = v => (v ? Math.max(1, Math.round(v / total * GARIS)) : 0);
    const a = total ? Math.min(g(n.ada), GARIS) : 0;
    const t = total ? Math.min(g(n.tidak), GARIS - a) : 0;
    [...$('sg-ukur').children].forEach((el, i) => { el.className = i < a ? 'ada' : i < a + t ? 'tidak' : ''; });
    $('sg-ukur').setAttribute('aria-label', `${selesai} dari ${total} FPPP sudah dicek`);
    $('sg-tabs').dataset.tab = st.tab;
    $('sg-tabs').querySelectorAll('button').forEach(b => {
      b.setAttribute('aria-pressed', b.dataset.v === st.tab);
      const angka_ = b.querySelector('b');
      angka_.textContent = fmtAngka.format(c[b.dataset.v]);
      if (b.dataset.v === naik) { angka_.classList.remove('naik'); void angka_.offsetWidth; angka_.classList.add('naik'); }
    });
    return c;
  }

  function kosong(c) {
    const el = $('sg-kosong');
    el.hidden = $('sg-list').children.length > 0 || (st.q && !$('sg-luar').hidden && st.luar.length > 0);
    if (el.hidden) return;
    const pesan_ = st.q ? 'Tidak ketemu' : !st.rows.length ? 'Belum ada FPPP untuk dicek' : st.tab === 'belum' ? 'Semua FPPP sudah dicek' : 'Belum ada FPPP di sini';
    el.innerHTML = `<b>${pesan_}</b>${st.q && st.tab !== 'semua' && c.semua + c.temuan ? '<button type="button" data-ke-tab="semua">Cari di semua</button>' : ''}`;
  }

  const isiBaris = x => {
    if (x.jenis === 'catat') return '<li class="sg-penuh" data-j="catat"><button type="button" class="sg-manual" data-tambah>Catat temuan</button></li>';
    if (x.jenis) return `<li class="sg-judul-bagian" data-j="${x.jenis}">${LABEL[x.jenis]}<span>${fmtAngka.format(x.n)}</span></li>`;
    return x.status ? baris(x) : barisTemuan(x);
  };

  function gambar() {
    const c = hitung();
    $('sg-list').innerHTML = tampil().slice(0, st.batas).map(isiBaris).join('');
    gambarLuar();
    kosong(c);
  }

  function tambah() {
    if (!st.periode) return;
    const list = $('sg-list');
    if (list.getBoundingClientRect().bottom > innerHeight + 900) return;
    const n = [...list.children].filter(x => x.style.position !== 'absolute').length;
    const sisa = tampil().slice(n, n + PER_LAYAR);
    st.batas = Math.max(PER_LAYAR, n + sisa.length);
    if (sisa.length) list.insertAdjacentHTML('beforeend', sisa.map(isiBaris).join(''));
  }

  function gambarPeriode() {
    ['sg-excel', 'sg-periode', 'sg-hitung', 'sg-ukur', 'sg-bar'].forEach(i => { $(i).hidden = false; });
    const b = $('sg-lanjut');
    b.hidden = true;
    $('sg-periode').disabled = st.daftar.length < 2;
    $('sg-periode').querySelector('span').textContent = namaBulan(st.periode.bulan);
    $('sg-excel').href = `/api/so-fg/export?${new URLSearchParams({ periode: st.periode.id, brand: brandTeks() })}`;
    const kini = st.daftar.find(p => p.aktif);
    if (!st.periode.aktif && kini) {
      b.hidden = false;
      b.dataset.ke = kini.id;
      b.textContent = `Kembali ke ${namaBulan(kini.bulan)}`;
    }
    gambar();
  }

  const lembar = $('sg-lembar');
  const bukaLembar = (html, kirim) => {
    lembar.innerHTML = `<form method="dialog">${html}</form>`;
    lembar.firstChild.onsubmit = e => { e.preventDefault(); if (kirim) kirim(); };
    if (!lembar.open) lembar.showModal();
    lembar.scrollTop = 0;
  };
  lembar.addEventListener('click', e => {
    const k = lembar.getBoundingClientRect();
    const luar = e.target === lembar && (e.clientX < k.left || e.clientX > k.right || e.clientY < k.top || e.clientY > k.bottom);
    if (luar || e.target.closest('[data-tutup]')) lembar.close();
  });
  if (window.visualViewport) {
    const atur = () => document.documentElement.style.setProperty('--kb', `${Math.max(0, Math.round(innerHeight - visualViewport.height - visualViewport.offsetTop))}px`);
    visualViewport.addEventListener('resize', atur);
    visualViewport.addEventListener('scroll', atur);
  }

  function lembarPeriode() {
    bukaLembar(`<h2>Periode SO</h2>
      <div class="sg-pilih">${st.daftar.map(p => {
        const kini = p.id === st.periode.id;
        const n = kini ? st.rows.filter(r => r.status !== 'belum').length : p.dicek;
        return `<button type="button" data-p="${esc(p.id)}" aria-current="${kini}"><b>${namaBulan(p.bulan)}</b><span>${rentang(p)}</span><em>${fmtAngka.format(n)} / ${fmtAngka.format(p.total)}</em></button>`;
      }).join('')}</div>`);
    lembar.querySelector('.sg-pilih').onclick = e => { const b = e.target.closest('[data-p]'); if (b) { lembar.close(); muat(b.dataset.p); } };
  }

  function lembarTemuan(r) {
    const manual = !r.kode;
    const pilih = manual && !r.id && st.brand.length > 1;
    const tebak = no => (st.brand.find(b => `/${no}/`.toUpperCase().includes(`/${b.kode === 'FOR' ? 'POL' : b.kode}/`)) || {}).kode;
    let brand = r.brand || tebak(r.no) || st.brand[0].kode;
    bukaLembar(`${manual ? '<h2>Catat temuan</h2>' : `<h2>${esc(r.no)}</h2><p>${[r.project, r.alasan].filter(Boolean).map(esc).join(' · ')}</p>`}
      ${manual ? `<label>No. FPPP<input type="text" id="sg-t-no" value="${esc(r.no)}" autocomplete="off" maxlength="60" required></label>` : ''}
      ${pilih ? `<div class="sg-mode penuh" role="group" aria-label="Brand">${st.brand.map(b => `<button type="button" data-b="${esc(b.kode)}" aria-pressed="${b.kode === brand}">${esc(b.nama)}</button>`).join('')}</div>` : ''}
      ${manual ? `<label>Project<input type="text" id="sg-t-project" value="${esc(r.project || '')}" autocomplete="off" maxlength="100"></label>
      <label>Aplikator<input type="text" id="sg-t-aplikator" value="${esc(r.aplikator || '')}" autocomplete="off" maxlength="100"></label>` : ''}
      <label>Catatan<textarea id="sg-t-cat" rows="3" maxlength="300" placeholder="Lokasi, jumlah, kondisi">${esc(r.catatan || '')}</textarea></label>
      <button type="submit" class="sg-utama">Simpan</button>
      <button type="button" class="sg-batal" data-tutup>Batal</button>`, async () => {
      const no = manual ? $('sg-t-no').value.trim() : r.no;
      if (!no) { $('sg-t-no').focus(); return; }
      const baru = { ...r, brand, no, ...(manual ? { project: $('sg-t-project').value.trim(), aplikator: $('sg-t-aplikator').value.trim() } : {}), catatan: $('sg-t-cat').value.trim(), oleh: r.oleh || 'Anda', waktu: r.waktu || sekarang() };
      lembar.querySelector('.sg-utama').disabled = true;
      try {
        const d = await kirimJson('/api/so-fg/temuan', { periode: st.periode.id, brand, id: r.id || null, kode: r.kode || null, no, project: baru.project, aplikator: baru.aplikator, catatan: baru.catatan });
        lembar.close();
        if (r.id) { Object.assign(st.temuan.find(t => t.id === r.id), baru); gambar(); return; }
        baru.id = d.id;
        st.temuan = st.temuan.filter(t => t.id !== d.id);
        st.temuan.push(baru);
        bersihkan();
        hitung('temuan');
        cekUbah();
        pesan('temuan', `<b>${pendek(baru)}</b> Temuan`, 'Lihat', () => keTab('temuan'));
      } catch (e) { lembar.close(); pesan('tidak', esc(e.message), 'Coba lagi', () => lembarTemuan(baru)); }
    });
    if (!pilih) return;
    const setBrand = kode => {
      brand = kode;
      lembar.querySelectorAll('[data-b]').forEach(x => x.setAttribute('aria-pressed', x.dataset.b === kode));
    };
    lembar.querySelector('.sg-mode').onclick = e => { const b = e.target.closest('[data-b]'); if (b) setBrand(b.dataset.b); };
    $('sg-t-no').oninput = e => { const k = tebak(e.target.value.trim()); if (k) setBrand(k); };
  }

  async function buangTemuan(r) {
    st.temuan = st.temuan.filter(t => t !== r);
    gambar();
    const balik = () => { st.temuan.push(r); gambar(); };
    try {
      await kirimJson('/api/so-fg/temuan/hapus', { periode: st.periode.id, brand: r.brand, id: r.id });
      pesan('belum', `<b>${pendek(r)}</b> dihapus`, 'Urungkan', async () => {
        try {
          const d = await kirimJson('/api/so-fg/temuan', { periode: st.periode.id, brand: r.brand, id: null, kode: r.kode || null, no: r.no, project: r.project, aplikator: r.aplikator, catatan: r.catatan });
          r.id = d.id;
          balik();
        } catch (e) { pesan('tidak', esc(e.message), 'Muat ulang', () => muat('')); }
      });
    } catch (e) { balik(); pesan('tidak', esc(e.message), 'Coba lagi', () => buangTemuan(r)); }
  }

  const bersihkan = () => { st.q = ''; $('sg-q').value = ''; $('sg-hapus').hidden = true; cariLuar(); gambar(); };

  function selaras() {
    const list = $('sg-list');
    const ada = new Map([...list.children].filter(x => x.style.position !== 'absolute').map(x => [x.dataset.k ? `k|${x.dataset.k}` : x.dataset.t ? `t|${x.dataset.t}` : `j|${x.dataset.j}`, x]));
    const wadah = document.createElement('ul');
    let acuan = list.firstElementChild;
    const lewati = () => { while (acuan && acuan.style.position === 'absolute') acuan = acuan.nextElementSibling; };
    tampil().slice(0, st.batas).forEach(x => {
      const k = kunciBaris(x);
      let el = ada.get(k);
      if (el && x.jenis && x.jenis !== 'catat') el.querySelector('span').textContent = fmtAngka.format(x.n);
      if (!el) { wadah.innerHTML = isiBaris(x); el = wadah.firstElementChild; }
      ada.delete(k);
      lewati();
      if (el === acuan) acuan = acuan.nextElementSibling; else list.insertBefore(el, acuan);
    });
    ada.forEach(el => el.remove());
  }

  function lepas(li, ke) {
    const list = $('sg-list');
    li.removeAttribute('data-k');
    if (diam.matches || !li.animate) { li.remove(); selaras(); return; }
    const awal = new Map([...list.children].filter(x => x !== li && x.style.position !== 'absolute').map(x => [x, x.getBoundingClientRect()]));
    const r = li.getBoundingClientRect();
    const kotak = list.getBoundingClientRect();
    const geser = new DOMMatrix(getComputedStyle(li.querySelector('.sg-kartu')).transform).m41;
    li.classList.add(ke === 'ada' ? 'geser-ada' : ke === 'tidak' ? 'geser-tidak' : 'x');
    Object.assign(li.style, { position: 'absolute', left: `${r.left - kotak.left}px`, top: `${r.top - kotak.top}px`, width: `${r.width}px`, zIndex: 0, pointerEvents: 'none' });
    list.style.position = 'relative';
    selaras();
    const arah = ke === 'ada' ? 1 : -1;
    li.querySelector('.sg-kartu').animate([{ transform: `translateX(${geser}px)` }, { transform: `translateX(${arah * (r.width + 20)}px)` }], { duration: 190, easing: 'cubic-bezier(.5,0,.8,.6)', fill: 'forwards' });
    li.animate([{ opacity: 1 }, { opacity: 1, offset: .55 }, { opacity: 0 }], { duration: 240, fill: 'forwards' }).onfinish = () => li.remove();
    [...list.children].forEach(x => {
      if (x === li || x.style.position === 'absolute') return;
      const b = x.getBoundingClientRect();
      if (b.top > innerHeight + 200 || b.bottom < -200) return;
      const a = awal.get(x);
      if (!a) { x.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 230 }); return; }
      const dx = a.left - b.left;
      const dy = a.top - b.top;
      if (dx || dy) x.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 230, easing: 'cubic-bezier(.2,.8,.2,1)' });
    });
  }

  function pesan(warna, isi, tombol, aksi) {
    const el = $('sg-toast');
    clearTimeout(st.toast);
    el.hidden = true;
    void el.offsetWidth;
    el.innerHTML = `<i class="${warna}"></i><span>${isi}</span><button type="button">${tombol}</button>`;
    el.hidden = false;
    el.querySelector('button').onclick = () => { el.hidden = true; aksi(); };
    st.toast = setTimeout(() => { el.hidden = true; }, 5000);
  }

  async function pindah(r, ke, batal) {
    const dari = r.status;
    if (dari === ke) return;
    const lama = { status: dari, oleh: r.oleh, waktu: r.waktu };
    const li = cariLi(r);
    r.status = ke;
    r.oleh = ke === 'belum' ? '' : 'Anda';
    r.waktu = sekarang();
    if (navigator.vibrate) navigator.vibrate(ke === 'tidak' ? [12, 40, 12] : 12);
    if (li && !batal) {
      lepas(li, ke);
      if (st.q && !tampil().length) setTimeout(bersihkan, 240);
      const c = hitung(ke);
      setTimeout(() => { kosong(c); tambah(); }, 250);
      pesan(ke, `<b>${pendek(r)}</b> ${LABEL[ke]}`, 'Urungkan', () => pindah(r, dari, true));
    } else {
      gambar();
      const baru = cariLi(r);
      if (baru) { baru.classList.add('baru'); baru.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
    }
    try {
      const d = await kirimUrut(kunci(r), () => kirimJson('/api/so-fg/tandai', { periode: st.periode.id, brand: r.brand, kode: r.kode, status: ke }));
      if (r.status === ke) Object.assign(r, { oleh: d.oleh, waktu: d.waktu });
    } catch (e) {
      if (r.status !== ke) return;
      Object.assign(r, lama);
      gambar();
      if (e.status === 409) pesan('tidak', esc(e.message), 'Muat ulang', () => muat(''));
      else pesan('tidak', `<b>${pendek(r)}</b> belum tersimpan`, 'Coba lagi', () => pindah(r, ke));
    }
  }

  async function cekUbah() {
    if (document.hidden || !aktif() || antri.size || g || lembar.open) return;
    if (Date.now() - st.muatPada > JEDA_MUAT) { muat(st.periode.id, true); return; }
    const id = st.periode.id;
    try {
      const d = await ambilJson(`/api/so-fg/ubah?${new URLSearchParams({ periode: id, brand: brandTeks(), sejak: st.sejak })}`);
      if (!aktif() || st.periode.id !== id || antri.size || g || lembar.open) return;
      if (d.tutup) { muat(''); return; }
      let beda = JSON.stringify(d.temuan) !== JSON.stringify(st.temuan);
      if (beda) st.temuan = d.temuan;
      const peta = new Map(st.rows.map(r => [kunci(r), r]));
      d.rows.forEach(b => {
        const r = peta.get(kunci(b));
        if (r) {
          if (r.status !== b.status || r.oleh !== b.oleh) beda = true;
          Object.assign(r, { status: b.status, oleh: b.oleh, waktu: b.waktu });
        } else if (b.status !== 'belum') {
          st.rows.push({ ...b, urutan: st.rows.length });
          beda = true;
        }
      });
      st.sejak = d.kini;
      if (beda) gambar();
    } catch (e) { console.debug('so-fg ubah', e.message); }
  }

  const punya = li => st.rows.find(r => kunci(r) === li.dataset.k);
  const boleh = () => { const t = performance.now(); if (t - st.kunci < 260) return false; st.kunci = t; return true; };

  $('sg-list').addEventListener('click', e => {
    if (e.target.closest('[data-tambah]')) { lembarTemuan({ no: '' }); return; }
    const li = e.target.closest('.sg-baris');
    if (!li || li.style.position === 'absolute') return;
    if (li.dataset.t) {
      const t = st.temuan.find(x => String(x.id) === li.dataset.t);
      if (!aktif()) return;
      if (e.target.closest('[data-buang]')) buangTemuan(t); else if (e.target.closest('[data-ubah]')) lembarTemuan(t);
      return;
    }
    const r = punya(li);
    const aksi = e.target.closest('[data-ke]');
    if (aksi) { if (boleh()) pindah(r, aksi.dataset.ke === r.status ? 'belum' : aksi.dataset.ke); return; }
    if (li.dataset.geser) { delete li.dataset.geser; return; }
    if (!e.target.closest('.sg-info')) return;
    bukaTutup(r);
  });

  let g = null;
  $('sg-list').addEventListener('pointerdown', e => {
    if (!aktif() || e.pointerType === 'mouse' || e.target.closest('[data-ke]')) return;
    const li = e.target.closest('.sg-baris');
    if (li && li.dataset.k && li.style.position !== 'absolute') g = { li, kartu: li.querySelector('.sg-kartu'), x: e.clientX, y: e.clientY, dx: 0, on: false, id: e.pointerId };
  });
  $('sg-list').addEventListener('pointermove', e => {
    if (!g || e.pointerId !== g.id) return;
    g.dx = e.clientX - g.x;
    if (!g.on) {
      if (Math.abs(g.dx) < 10) return;
      if (Math.abs(g.dx) < Math.abs(e.clientY - g.y) * 1.3) { g = null; return; }
      g.on = true;
      g.li.setPointerCapture(e.pointerId);
    }
    g.kartu.style.transform = `translateX(${g.dx}px)`;
    g.li.classList.toggle('geser-ada', g.dx > 0);
    g.li.classList.toggle('geser-tidak', g.dx < 0);
  });
  const usai = batal => {
    if (!g) return;
    const { li, kartu, dx, on } = g;
    g = null;
    if (!on) return;
    li.dataset.geser = '1';
    setTimeout(() => { delete li.dataset.geser; }, 60);
    const r = punya(li);
    const ke = dx > 0 ? 'ada' : 'tidak';
    if (!batal && Math.abs(dx) >= GESER && r.status !== ke && boleh()) { pindah(r, ke); return; }
    kartu.animate([{ transform: `translateX(${dx}px)` }, { transform: 'none' }], { duration: 200, easing: 'cubic-bezier(.2,1.2,.4,1)' }).onfinish = () => li.classList.remove('geser-ada', 'geser-tidak');
    kartu.style.transform = '';
  };
  $('sg-list').addEventListener('pointerup', () => usai(false));
  $('sg-list').addEventListener('pointercancel', () => usai(true));

  const keTab = v => {
    st.tab = v;
    st.batas = PER_LAYAR;
    const bar = document.querySelector('.sg-bar');
    if (bar.getBoundingClientRect().top <= 0) scrollTo({ top: scrollY + $('sg-list').getBoundingClientRect().top - bar.offsetHeight });
    gambar();
  };
  $('sg-tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b && b.dataset.v !== st.tab) keTab(b.dataset.v); });
  $('sg-kosong').addEventListener('click', e => { if (e.target.closest('[data-ulang]')) { $('sg-kosong').hidden = true; muat(''); return; } const b = e.target.closest('[data-ke-tab]'); if (b) keTab(b.dataset.keTab); });
  $('sg-q').addEventListener('input', () => { st.q = $('sg-q').value.trim(); st.batas = PER_LAYAR; if (st.q) st.tab = 'semua'; $('sg-hapus').hidden = !$('sg-q').value; cariLuar(); gambar(); });
  $('sg-q').addEventListener('keydown', e => { if (e.key === 'Enter') $('sg-q').blur(); });
  $('sg-q').addEventListener('focus', () => setTimeout(() => $('sg-q').select(), 0));
  $('sg-hapus').addEventListener('click', () => { bersihkan(); $('sg-q').focus(); });

  $('sg-ukur').innerHTML = '<i></i>'.repeat(GARIS);
  $('sg-periode').addEventListener('click', lembarPeriode);
  $('sg-lanjut').addEventListener('click', e => muat(e.currentTarget.dataset.ke));
  $('sg-luar').addEventListener('click', e => {
    const c = e.target.closest('[data-catat]');
    if (c) lembarTemuan(st.luar.find(r => kunci(r) === c.dataset.catat));
    else if (e.target.closest('[data-manual]')) lembarTemuan({ no: st.q });
  });

  async function muat(id, diam_) {
    try {
      const d = await ambilJson(`/api/so-fg?${new URLSearchParams({ periode: id, brand: brandTeks() })}`);
      if (diam_ && (antri.size || g || lembar.open)) return;
      Object.assign(st, { brand: d.brand, periode: d.periode, daftar: d.daftar, temuan: d.temuan, sejak: d.kini, muatPada: Date.now(), rows: d.rows.map((r, i) => ({ ...r, urutan: i })) });
      st.item.clear();
      if (!diam_) {
        Object.assign(st, { q: '', luar: [], batas: PER_LAYAR });
        st.tab = 'semua';
        st.buka.clear();
        $('sg-q').value = '';
        $('sg-hapus').hidden = true;
      }
      $('sg-kosong').hidden = true;
      gambarPeriode();
      st.rows.filter(r => st.buka.has(kunci(r))).forEach(muatItem);
    } catch (e) {
      if (diam_) return;
      if (st.periode) { pesan('tidak', esc(e.message), 'Coba lagi', () => muat(id)); return; }
      $('sg-kosong').hidden = false;
      $('sg-kosong').innerHTML = `<b>${esc(e.message)}</b><button type="button" data-ulang>Coba lagi</button>`;
    }
  }

  let bingkai = 0;
  addEventListener('scroll', () => { if (!bingkai) bingkai = requestAnimationFrame(() => { bingkai = 0; tambah(); }); }, { passive: true });
  document.addEventListener('visibilitychange', cekUbah);
  setInterval(cekUbah, JEDA_CEK);
  muat('');
})();
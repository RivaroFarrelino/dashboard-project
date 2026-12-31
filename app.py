import json
import logging
import math
import os
import re
import secrets
import time
import zipfile
from io import BytesIO
from xml.sax.saxutils import escape as xml_esc
from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from functools import wraps
from urllib import error as urlerror, request as urlrequest

from flask import Flask, Response, g, jsonify, redirect, render_template, request, session
from flask.json.provider import DefaultJSONProvider
from werkzeug.exceptions import HTTPException

import auth
import db

BRANDS = {
    "AST": {"nama": "Astral FG", "pi_item": "SALES-AST-PL", "pi_lokasi": "FG-AST", "pi_series": "PI-AST"},
    "ASTA": {"nama": "Asta"},
    "CAR": {"nama": "Carra"},
    "FOR": {"nama": "Forise"},
    "MAX": {"nama": "Allure Alluminio", "kode": "AA", "pi_item": "SALES-ALPHAMAX-PL", "pi_lokasi": "FG-MAX", "pi_series": "PI-MAX"},
    "OBA": {"nama": "Omnia Barak Amarisa"},
    "AKS": {"nama": "Alpha Kencana Sejahtera"},
    "QARAH": {"nama": "Qarah Elsali Karitu"},
    "RSD": {"nama": "Allure Alluminio", "kode": "AA"},
    "JBV": {"nama": "Jaira Bracha Victorino"},
}
for _k, _v in BRANDS.items():
    _v.setdefault("kode", _k)
GRUP_BRAND = {
    "AST": {"nama": "Astral", "logo": "ASTRAL", "brand": ("AST", "ASTA", "CAR", "FOR")},
    "MAX": {"nama": "Alphamax", "logo": "MAX", "brand": ("MAX", "OBA", "AKS", "QARAH")},
    "RSD": {"nama": "Residential", "logo": "RSD", "brand": ("RSD", "JBV"),
            "rinci": ("RSD", "RAE", "RAS", "ADE", "ADS"), "tanpa": ("komisi", "data-sales", "so-fg", "proforma-fg")},
}
RESIDENTIAL = GRUP_BRAND["RSD"]["brand"]
BRAND_AWAL = "AST"
PESAN_GAGAL = "Data belum bisa dimuat. Coba lagi beberapa saat lagi."
ASET_VERSI = str(int(max(
    (os.path.getmtime(os.path.join(d, f)) for d, _, fs in os.walk(os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")) for f in fs),
    default=0,
)))


def _json_default(o):
    if isinstance(o, Decimal):
        return float(o)
    if isinstance(o, (date, datetime)):
        return o.isoformat()
    return DefaultJSONProvider.default(o)


class JsonProvider(DefaultJSONProvider):
    default = staticmethod(_json_default)
    ensure_ascii = False


app = Flask(__name__)
app.json = JsonProvider(app)
app.teardown_appcontext(db.close_db)
auth.init_app(app)
app.config["BRAND_KODE"] = list(BRANDS)
logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO"), format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("dashboard")
N8N_PROFORMA_URL = os.environ.get("N8N_PROFORMA_URL", "").strip()
N8N_PROFORMA_TOKEN = os.environ.get("N8N_PROFORMA_TOKEN", "").strip()
N8N_KOMISI_URL = os.environ.get("N8N_KOMISI_URL", "").strip()
N8N_KOMISI_TOKEN = os.environ.get("N8N_KOMISI_TOKEN", "").strip() or N8N_PROFORMA_TOKEN
PI_JATUH_TEMPO = 30
PI_PER_PERMINTAAN = 3
PI_TIPE = ("Phase", "Final")


@app.errorhandler(Exception)
def handle_error(err):
    if isinstance(err, HTTPException):
        if request.path.startswith("/api/"):
            return jsonify(pesan="Data tidak ditemukan." if err.code == 404 else PESAN_GAGAL), err.code
        return err
    log.exception("Gagal memproses %s", request.path)
    if request.path.startswith("/api/"):
        return jsonify(pesan=PESAN_GAGAL), 500
    return render_template("error.html", pesan=PESAN_GAGAL), 500


def akses_brand():
    u = g.get("user") or {}
    simpan = str(u.get("brand_akses") or "")
    if u.get("peran") == "SALES" or (u.get("peran") == "FINANCE" and simpan):
        boleh = [b for b in simpan.split(",") if b in BRANDS]
        return tuple(boleh) or (BRAND_AWAL,)
    return tuple(BRANDS)


def grup_akses():
    boleh = akses_brand()
    hasil = {}
    for k, v in GRUP_BRAND.items():
        isi = tuple(b for b in v["brand"] if b in boleh)
        if isi:
            hasil[k] = {**v, "brand": isi}
    return hasil


def _brand_awal(isi):
    if isi[0] in RESIDENTIAL:
        return tuple(isi)
    return (BRAND_AWAL,) if BRAND_AWAL in isi else isi[:1]


def grup_merk():
    gk = g.get("grup")
    if gk:
        return gk
    grup = grup_akses()
    gk = session.get("grup")
    if gk not in grup:
        lama = session.get("brand")
        gk = next((k for k, v in grup.items() if lama in v["brand"]), None)
        gk = gk or (BRAND_AWAL if BRAND_AWAL in grup else next(iter(grup)))
    g.grup = gk
    return gk


def merk_in():
    pilih = g.get("brand_in")
    if pilih:
        return pilih
    isi = grup_akses()[grup_merk()]["brand"]
    simpan = session.get("brand_pilih")
    if not isinstance(simpan, list) or session.get("grup") != grup_merk():
        lama = session.get("brand")
        simpan = [lama] if lama in isi else list(_brand_awal(isi))
    pilih = tuple(b for b in isi if b in simpan) or _brand_awal(isi)
    g.brand_in = pilih
    return pilih


def _rinci_bersih(minta, brand):
    pilihan = GRUP_BRAND[grup_merk()].get("rinci", ())
    if not pilihan or not isinstance(minta, dict):
        return {}
    hasil = {}
    for b in brand:
        isi = minta.get(b)
        pilih = tuple(x for x in pilihan if isinstance(isi, list) and x in isi)
        if pilih and len(pilih) < len(pilihan):
            hasil[b] = pilih
    return hasil


def rinci_in():
    if "rinci_in" not in g:
        g.rinci_in = _rinci_bersih(session.get("brand_rinci"), merk_in())
    return g.rinci_in


def kunci_merk():
    return merk_in() + tuple(f"{b}.{x}" for b, isi in rinci_in().items() for x in isi)


def _saring(alias, kolom=None):
    rinci = rinci_in()
    if not rinci:
        return ""
    kolom = kolom or f"{alias}.brand_bc"
    bagian = []
    for b in merk_in():
        syarat = f"{alias}.brand = '{b}'"
        if b in rinci:
            syarat = f"({syarat} AND {kolom} IN (" + ", ".join(f"'{x}'" for x in rinci[b]) + "))"
        bagian.append(syarat)
    return " AND (" + " OR ".join(bagian) + ") "


def _saring_so(kolom):
    syarat = _saring("rb")
    return f" AND {kolom} IN (SELECT rb.no FROM bc_sales_header rb WHERE rb.brand IS NOT NULL{syarat}) " if syarat else ""


def merk():
    b = g.get("brand")
    if b:
        return b
    g.brand = merk_in()[0]
    return g.brand


def merk_cfg():
    return BRANDS[merk()]


@app.before_request
def _halaman_grup():
    if request.method != "GET" or g.get("user") is None:
        return None
    jalur = request.path.strip("/").split("/")[0]
    if jalur and jalur in GRUP_BRAND[grup_merk()].get("tanpa", ()):
        return redirect("/project")
    return None


def so_boleh(so_no):
    boleh = akses_brand()
    return len(boleh) == len(BRANDS) or bool(db.query_one(
        "SELECT 1 AS ada FROM bc_sales_header WHERE no = %s AND brand IN %s", (so_no, boleh)))


def brand_so(so_no):
    r = db.query_one("SELECT brand FROM bc_sales_header WHERE no = %s", (so_no,))
    return r["brand"] if r and r["brand"] in BRANDS else merk()


def _teks_merk():
    rinci = rinci_in()
    return ", ".join(" ".join([BRANDS[b]["kode"], "/".join(rinci.get(b, ()))]).strip() for b in merk_in())


@app.context_processor
def inject_globals():
    grup = grup_akses()
    gk = grup_merk()
    pilih = merk_in()
    return {"brand_kode": merk(), "grup_kode": gk, "grup_nama": grup[gk]["nama"], "tanpa_halaman": GRUP_BRAND[gk].get("tanpa", ()),
            "brand_pilih": pilih, "brand_teks": _teks_merk(), "brand_semua": len(pilih) == len(GRUP_BRAND[gk]["brand"]) and not rinci_in(),
            "brand_rinci": rinci_in(), "brand_kunci": "+".join(kunci_merk()) if GRUP_BRAND[gk].get("rinci") else merk(), "daftar_grup": grup,
            "semua_grup": GRUP_BRAND, "daftar_brand": BRANDS, "user": g.get("user"), "aset_v": ASET_VERSI,
            "notif_sales": _notif_sales()}


SQL_NOTIF_SALES = (
    "FROM app_perubahan p WHERE p.brand = %s AND p.field = 'sales' AND p.tanggal >= CURDATE() - INTERVAL 30 DAY "
    "AND p.id > COALESCE((SELECT last_id FROM app_notif_baca WHERE username = %s AND brand = p.brand AND jenis = 'sales'), 0) "
    "AND COALESCE(p.oleh, '') <> %s"
)


def _notif_sales():
    u = g.get("user")
    if not u or "notif_sales" in g:
        return g.get("notif_sales", 0)
    try:
        g.notif_sales = int(db.query_one("SELECT COUNT(*) AS n " + SQL_NOTIF_SALES,
                                         (merk(), u["username"], u["username"]))["n"])
    except Exception:
        log.exception("Gagal hitung notif sales")
        g.notif_sales = 0
    return g.notif_sales


@app.post("/api/brand")
def api_brand():
    data = request.get_json(silent=True) or {}
    gk = str(data.get("grup", "")).upper()
    grup = grup_akses()
    if gk not in grup:
        return jsonify(pesan="Brand tidak dikenal."), 400
    isi = grup[gk]["brand"]
    minta = data.get("brand")
    pilih = [b for b in isi if isinstance(minta, list) and b in [str(x).upper() for x in minta]] or list(isi)
    session["grup"] = gk
    session["brand_pilih"] = pilih
    session["brand"] = pilih[0]
    g.grup = gk
    rinci = {b: list(x) for b, x in _rinci_bersih(data.get("rinci"), pilih).items()}
    session["brand_rinci"] = rinci
    return jsonify(grup=gk, brand=pilih, rinci=rinci)


@app.get("/")
def index():
    return redirect("/project")


@app.get("/project")
def page_project():
    return render_template("project.html", active="project")


@app.get("/omzet")
def page_omzet():
    return render_template("omzet.html", active="omzet")


@app.get("/healthz")
def healthz():
    db.query_one("SELECT 1 AS ok")
    return jsonify(status="ok")


@app.get("/api/info")
def api_info():
    row = db.query_one(
        "SELECT DATE_FORMAT(MAX(finished_at), '%%Y-%%m-%%d %%H:%%i') AS sync_terakhir "
        "FROM app_sync_log WHERE brand IN %s AND status = 'OK'",
        (merk_in(),),
    )
    return jsonify(sync_terakhir=row["sync_terakhir"] if row else None)


@app.get("/api/projects")
def api_projects():
    q = request.args.get("q", "").strip()
    like = f"%{q}%"
    rows = db.query(
        "SELECT project_code AS kode, MAX(project_name) AS nama, MAX(sell_to_customer_name) AS customer, "
        "COUNT(*) AS jml_so, MAX(posting_date) AS so_terakhir, "
        "IF(%s = '', NULL, MAX(CASE WHEN no LIKE %s THEN no END)) AS so_cocok "
        "FROM bc_sales_header "
        "WHERE brand IN %s AND project_code IS NOT NULL " + _saring("bc_sales_header") +
        "AND (project_code LIKE %s OR project_name LIKE %s OR sell_to_customer_name LIKE %s OR no LIKE %s) "
        "GROUP BY project_code ORDER BY so_terakhir DESC LIMIT 30",
        (q, like, merk_in(), like, like, like, like),
    )
    return jsonify(rows)


UKURAN_DAFTAR = 50
URUT_DAFTAR = {
    "kode": "kode", "nama": "nama", "customer": "customer", "sales": "sales", "jml_so": "jml_so",
    "kontrak": "kontrak", "pct_paid": "pct_paid", "pct_fg": "pct_fg", "pct_ship": "pct_ship",
    "sisa_ots": "sisa_ots", "so_terakhir": "so_terakhir", "status": "status",
}
TGL_SO = "COALESCE(h.order_date, h.posting_date)"
SQL_DAFTAR = (
    "SELECT h.project_code AS kode, MAX(h.project_name) AS nama, MAX(h.sell_to_customer_name) AS customer, "
    "GROUP_CONCAT(DISTINCT h.sales_dim5 ORDER BY h.sales_dim5 SEPARATOR ', ') AS sales, "
    "COUNT(*) AS jml_so, SUM(h.contract_amount) AS kontrak, SUM(COALESCE(c.paid, 0)) AS paid, "
    "IF(SUM(h.contract_amount) > 0, SUM(COALESCE(c.paid, 0)) / SUM(h.contract_amount) * 100, NULL) AS pct_paid, "
    "IF(SUM(COALESCE(c.qty_fg, 0)) > 0, SUM(IF(COALESCE(c.qty_item, 0) > 0 AND COALESCE(c.qty_ship, 0) >= c.qty_item, COALESCE(c.qty_fg, 0), COALESCE(c.qty_fg_finish, 0))) / SUM(c.qty_fg) * 100, NULL) AS pct_fg, "
    "IF(SUM(COALESCE(c.qty_item, 0)) > 0, SUM(COALESCE(c.qty_ship, 0)) / SUM(c.qty_item) * 100, NULL) AS pct_ship, "
    "SUM(h.contract_amount) - SUM(COALESCE(i.inv, 0)) AS sisa_ots, "
    "MAX(" + TGL_SO + ") AS so_terakhir, "
    "CASE WHEN SUM(COALESCE(c.paid, 0)) <= 0 THEN 0 "
    "WHEN SUM(h.contract_amount > 0) > 0 AND SUM(h.contract_amount > 0 AND c.lunas_date IS NULL) = 0 AND SUM(IF(COALESCE(c.qty_item, 0) > 0 AND COALESCE(c.qty_ship, 0) >= c.qty_item, COALESCE(c.qty_fg, 0), COALESCE(c.qty_fg_finish, 0))) > 0 AND SUM(IF(COALESCE(c.qty_item, 0) > 0 AND COALESCE(c.qty_ship, 0) >= c.qty_item, COALESCE(c.qty_fg, 0), COALESCE(c.qty_fg_finish, 0))) >= SUM(COALESCE(c.qty_fg, 0)) AND SUM(COALESCE(c.qty_ship, 0)) >= SUM(COALESCE(c.qty_item, 0)) AND SUM(h.contract_amount) - SUM(COALESCE(i.inv, 0)) < 1 THEN 2 ELSE 1 END AS status "
    "FROM bc_sales_header h "
    "LEFT JOIN app_calc_so c ON c.so_no = h.no "
    "LEFT JOIN (SELECT so_no, SUM(nilai_bersih) AS inv FROM app_psi_link "
    "WHERE psi_status IN ('AKTIF', 'POTONG_DP') AND so_no IS NOT NULL GROUP BY so_no) i ON i.so_no = h.no "
    "WHERE h.brand IN %s AND h.project_code IS NOT NULL "
)
HAVING_STATUS = {
    "status": {
        "belum": "SUM(COALESCE(c.paid, 0)) <= 0",
        "progress": "SUM(COALESCE(c.paid, 0)) > 0 AND NOT (SUM(h.contract_amount > 0) > 0 AND SUM(h.contract_amount > 0 AND c.lunas_date IS NULL) = 0 AND SUM(IF(COALESCE(c.qty_item, 0) > 0 AND COALESCE(c.qty_ship, 0) >= c.qty_item, COALESCE(c.qty_fg, 0), COALESCE(c.qty_fg_finish, 0))) > 0 AND SUM(IF(COALESCE(c.qty_item, 0) > 0 AND COALESCE(c.qty_ship, 0) >= c.qty_item, COALESCE(c.qty_fg, 0), COALESCE(c.qty_fg_finish, 0))) >= SUM(COALESCE(c.qty_fg, 0)) AND SUM(COALESCE(c.qty_ship, 0)) >= SUM(COALESCE(c.qty_item, 0)) AND SUM(h.contract_amount) - SUM(COALESCE(i.inv, 0)) < 1)",
        "selesai": "SUM(COALESCE(c.paid, 0)) > 0 AND SUM(h.contract_amount > 0) > 0 AND SUM(h.contract_amount > 0 AND c.lunas_date IS NULL) = 0 AND SUM(IF(COALESCE(c.qty_item, 0) > 0 AND COALESCE(c.qty_ship, 0) >= c.qty_item, COALESCE(c.qty_fg, 0), COALESCE(c.qty_fg_finish, 0))) > 0 AND SUM(IF(COALESCE(c.qty_item, 0) > 0 AND COALESCE(c.qty_ship, 0) >= c.qty_item, COALESCE(c.qty_fg, 0), COALESCE(c.qty_fg_finish, 0))) >= SUM(COALESCE(c.qty_fg, 0)) AND SUM(COALESCE(c.qty_ship, 0)) >= SUM(COALESCE(c.qty_item, 0)) AND SUM(h.contract_amount) - SUM(COALESCE(i.inv, 0)) < 1",
    },
    "bayar": {
        "belum": "SUM(COALESCE(c.paid, 0)) <= 0",
        "dp": "SUM(COALESCE(c.paid, 0)) > 0 AND SUM(h.contract_amount > 0 AND c.lunas_date IS NULL) > 0",
        "lunas": "SUM(h.contract_amount > 0) > 0 AND SUM(h.contract_amount > 0 AND c.lunas_date IS NULL) = 0",
    },
    "produksi": {
        "belum": "SUM(COALESCE(c.qty_fg, 0)) > 0 AND SUM(IF(COALESCE(c.qty_item, 0) > 0 AND COALESCE(c.qty_ship, 0) >= c.qty_item, COALESCE(c.qty_fg, 0), COALESCE(c.qty_fg_finish, 0))) = 0",
        "sebagian": "SUM(IF(COALESCE(c.qty_item, 0) > 0 AND COALESCE(c.qty_ship, 0) >= c.qty_item, COALESCE(c.qty_fg, 0), COALESCE(c.qty_fg_finish, 0))) > 0 AND SUM(IF(COALESCE(c.qty_item, 0) > 0 AND COALESCE(c.qty_ship, 0) >= c.qty_item, COALESCE(c.qty_fg, 0), COALESCE(c.qty_fg_finish, 0))) < SUM(COALESCE(c.qty_fg, 0))",
        "selesai": "SUM(COALESCE(c.qty_fg, 0)) > 0 AND SUM(IF(COALESCE(c.qty_item, 0) > 0 AND COALESCE(c.qty_ship, 0) >= c.qty_item, COALESCE(c.qty_fg, 0), COALESCE(c.qty_fg_finish, 0))) >= SUM(COALESCE(c.qty_fg, 0))",
    },
    "kirim": {
        "belum": "SUM(COALESCE(c.qty_item, 0)) > 0 AND SUM(COALESCE(c.qty_ship, 0)) = 0",
        "sebagian": "SUM(COALESCE(c.qty_ship, 0)) > 0 AND SUM(COALESCE(c.qty_ship, 0)) < SUM(COALESCE(c.qty_item, 0))",
        "selesai": "SUM(COALESCE(c.qty_item, 0)) > 0 AND SUM(COALESCE(c.qty_ship, 0)) >= SUM(COALESCE(c.qty_item, 0))",
    },
}


OMZET_RSD = "v_omzet_residential o LEFT JOIN bc_sales_header rb ON rb.no = o.so_no "
BRAND_OMZET = "COALESCE(rb.brand_bc, 'RSD')"


@app.get("/api/projects/opsi")
def api_projects_opsi():
    if request.args.get("untuk") == "omzet" and grup_merk() == "RSD":
        sales = db.query("SELECT DISTINCT o.sales FROM " + OMZET_RSD + "WHERE o.brand IN %s AND o.sales IS NOT NULL " + _saring("o", BRAND_OMZET) + "ORDER BY o.sales",
                         (merk_in(),))
    else:
        sales = db.query(
            "SELECT DISTINCT sales_dim5 AS sales FROM bc_sales_header "
            "WHERE brand IN %s AND sales_dim5 IS NOT NULL AND sales_dim5 <> '' " + _saring("bc_sales_header") + "ORDER BY sales_dim5",
            (merk_in(),),
        )
    tgl = TGL_SO.replace("h.", "")
    tahun = db.query(
        "SELECT DISTINCT YEAR(" + tgl + ") AS tahun FROM bc_sales_header "
        "WHERE brand IN %s AND project_code IS NOT NULL AND " + tgl + " IS NOT NULL " + _saring("bc_sales_header") + "ORDER BY tahun DESC",
        (merk_in(),),
    )
    return jsonify(sales=[r["sales"] for r in sales], tahun=[r["tahun"] for r in tahun])


def _sql_daftar(a):
    having, params = [], [merk_in()]
    q = a.get("q", "").strip()[:100]
    if q:
        like = f"%{q}%"
        having.append("SUM(h.project_code LIKE %s OR h.project_name LIKE %s OR h.sell_to_customer_name LIKE %s OR h.no LIKE %s) > 0")
        params += [like] * 4
    sales = a.get("sales", "").strip()[:50]
    if sales:
        having.append("SUM(h.sales_dim5 = %s) > 0")
        params.append(sales)
    for kunci, pilihan in HAVING_STATUS.items():
        nilai = a.get(kunci, "")
        if nilai in pilihan:
            having.append(pilihan[nilai])
    tahun, bulan = a.get("tahun", ""), a.get("bulan", "")
    if re.fullmatch(r"\d{4}", tahun):
        if re.fullmatch(r"\d{1,2}", bulan) and 1 <= int(bulan) <= 12:
            having.append("SUM(YEAR(" + TGL_SO + ") = %s AND MONTH(" + TGL_SO + ") = %s) > 0")
            params += [int(tahun), int(bulan)]
        else:
            having.append("SUM(YEAR(" + TGL_SO + ") = %s) > 0")
            params.append(int(tahun))
    return SQL_DAFTAR + _saring("h") + "GROUP BY h.project_code " + ("HAVING " + " AND ".join(having) + " " if having else ""), params


def _urut_daftar(a):
    kolom = [k for k in a.get("urut", "").split(",") if k in URUT_DAFTAR][:3] or ["so_terakhir"]
    arah = a.get("arah", "").split(",")
    return ", ".join(
        f"{URUT_DAFTAR[k]} {'ASC' if i < len(arah) and arah[i] == 'asc' else 'DESC'}" for i, k in enumerate(kolom))


@app.get("/api/projects/daftar")
def api_projects_daftar():
    a = request.args
    sql, params = _sql_daftar(a)
    if a.get("hitung") == "1":
        return jsonify(total=db.query_one("SELECT COUNT(*) AS n FROM (" + sql + ") x", params)["n"])
    urut = _urut_daftar(a)
    try:
        halaman = max(1, int(a.get("halaman", "1")))
    except ValueError:
        halaman = 1
    rows = db.query(
        "SELECT x.*, COUNT(*) OVER () AS total FROM (" + sql + ") x "
        f"ORDER BY {urut}, kode LIMIT %s OFFSET %s",
        params + [UKURAN_DAFTAR, (halaman - 1) * UKURAN_DAFTAR],
    )
    if rows:
        total = rows[0]["total"]
    elif halaman > 1:
        total = db.query_one("SELECT COUNT(*) AS n FROM (" + sql + ") x", params)["n"]
    else:
        total = 0
    for r in rows:
        r.pop("total", None)
    return jsonify(rows=rows, total=total, halaman=halaman, ukuran=UKURAN_DAFTAR)


@app.get("/api/projects/export")
def api_projects_export():
    sql, params = _sql_daftar(request.args)
    rows = db.query("SELECT x.* FROM (" + sql + ") x ORDER BY " + _urut_daftar(request.args) + ", kode LIMIT %s",
                    params + [MAKS_BARIS_XLSX])
    kolom = ["Kode Project", "Nama Project", "Customer", "Sales", "Jumlah SO", "Kontrak", "Paid", "% Paid",
             "% FG Finish", "% Shipment", "Sisa OTS", "SO Terakhir"]
    pct = lambda v: round(float(v), 2) if v is not None else None
    tab = {0: [], 1: [], 2: []}
    for r in rows:
        tab.get(int(r["status"] or 0), tab[1]).append([
            r["kode"], r["nama"], r["customer"], r["sales"], r["jml_so"], r["kontrak"], r["paid"], pct(r["pct_paid"]),
            pct(r["pct_fg"]), pct(r["pct_ship"]), r["sisa_ots"],
            r["so_terakhir"].isoformat() if r["so_terakhir"] else "",
        ])
    log.info("Export project %s: belum %s, progress %s, selesai %s oleh %s", merk_in(), len(tab[0]), len(tab[1]),
             len(tab[2]), g.user["username"] if g.user else "-")
    return _kirim_xlsx(
        [{"nama": "Belum", "kolom": kolom, "baris": tab[0]},
         {"nama": "Progress", "kolom": kolom, "baris": tab[1]},
         {"nama": "Selesai", "kolom": kolom, "baris": tab[2]}],
        f"Project {GRUP_BRAND.get(grup_merk(), {}).get('nama', merk())} {date.today().isoformat()}",
    )


def _is_valas(kode):
    return bool(kode) and str(kode).upper() not in ("IDR", "RP")


def _kurs_so(so_list):
    if not so_list:
        return {}
    tanda = ", ".join(["%s"] * len(so_list))
    rows = db.query(
        "SELECT nomor_so AS so_no, kurs FROM ("
        "SELECT nomor_so, kurs, ROW_NUMBER() OVER (PARTITION BY nomor_so ORDER BY posting_date DESC, no DESC) AS rn "
        "FROM bc_proforma_header WHERE nomor_so IN (" + tanda + ") AND kurs > 0 AND missing_in_bc_since IS NULL"
        ") x WHERE rn = 1",
        so_list,
    )
    return {r["so_no"]: float(r["kurs"]) for r in rows}


def _valas_residential(so_rows):
    if grup_merk() != "RSD" or not so_rows:
        return False
    asli = {r["no"]: r for r in db.query(
        "SELECT h.no, h.brand_bc, h.mata_uang, d.kurs, h.contract_amount_asli AS kontrak, h.amount_including_vat_asli AS nilai_so "
        "FROM bc_sales_header h LEFT JOIN app_kurs_dok d ON d.no = h.no WHERE h.no IN %s",
        (tuple(r["so_no"] for r in so_rows),),
    )}
    for r in so_rows:
        if r["brand"] == "JBV":
            r["company"] = "JBV"
        a = asli.get(r["so_no"]) or {}
        if a.get("brand_bc"):
            r["company"] = f'{r["company"]} · {a["brand_bc"]}'
        if a.get("mata_uang"):
            r.update(currency_code=a["mata_uang"], kurs=a["kurs"], kontrak_valas=a["kontrak"], nilai_so_valas=a["nilai_so"])
    return any(a["mata_uang"] for a in asli.values())


def _ke_rupiah(r, kurs):
    def kali(v):
        return round(float(v or 0) * kurs, 2) if kurs else None

    r["kurs"] = kurs
    r["kontrak_valas"] = r["kontrak"]
    r["nilai_so_valas"] = r["nilai_so"]
    r["kontrak"] = kali(r["kontrak"])
    r["nilai_so"] = kali(r["nilai_so"])
    r["pi_created"] = kali(r["pi_created"])
    kontrak = float(r["kontrak"] or 0)
    r["pct_pi"] = round(float(r["pi_created"] or 0) / kontrak * 100, 2) if kontrak > 0 else None
    r["pct_paid"] = round(float(r["paid"] or 0) / kontrak * 100, 2) if kontrak > 0 else None
    r["sisa_ots"] = kontrak - float(r["invoice_created"] or 0) if kurs else None
    for o in r["omzet"]:
        o["nilai_valas"] = o["nilai"]
        o["nilai"] = kali(o["nilai"])
    for key in ("nilai_komisi", "nilai_tim"):
        if r["komisi"].get(key) is not None:
            r["komisi"][key] = round(float(r["komisi"][key]) * kurs) if kurs else None


@app.get("/api/project/<kode>")
def api_project(kode):
    so_rows = db.query(
        "SELECT * FROM v_project_so WHERE project_code = %s AND brand IN %s " + _saring_so("so_no") + "ORDER BY tanggal_so DESC, so_no DESC",
        (kode, merk_in()),
    )
    if not so_rows:
        return jsonify(pesan="Project tidak ditemukan."), 404

    komisi = {
        r["so_no"]: {"grup": r["grup"], "pct_komisi": r["pct"], "nilai_komisi": r["nilai"], "grup_tim": r["grup_tim"],
                     "pct_tim": r["pct_tim"], "nilai_tim": r["nilai_tim"], "tanggal_keluar_komisi": r["lunas"],
                     "bulan_komisi": r["bulan_omzet"]}
        for r in _hitung_komisi("AND p.project_code = %s", (kode,))
    } if merk() in KOMISI_BRAND else {}
    for r in db.query(
        "SELECT so_no, jenis, pct, nilai FROM app_komisi WHERE brand IN %s AND project_code = %s",
        (merk_in(), kode),
    ):
        k = komisi.setdefault(r["so_no"], {})
        if r["jenis"] == "INDIVIDU":
            k["pct_komisi"], k["nilai_komisi"] = r["pct"], r["nilai"]
        else:
            k["pct_tim"], k["nilai_tim"] = r["pct"], r["nilai"]
    omzet = {}
    for r in db.query(
        "SELECT o.so_no, ROW_NUMBER() OVER (PARTITION BY o.so_no ORDER BY o.omzet_ke, o.tanggal, o.urut) AS omzet_ke, o.tanggal, "
        "DATE_FORMAT(o.tanggal, '%%Y-%%m') AS bulan, o.nilai FROM v_omzet_residential o "
        "JOIN bc_sales_header h ON h.no = o.so_no WHERE h.brand IN %s AND h.project_code = %s "
        + _saring("h") + "ORDER BY o.so_no, omzet_ke" if grup_merk() == "RSD" else
        "SELECT o.so_no, o.omzet_ke, o.tanggal, o.bulan, o.nilai FROM v_omzet o "
        "JOIN bc_sales_header h ON h.no = o.so_no WHERE h.brand IN %s AND h.project_code = %s "
        "ORDER BY o.so_no, o.omzet_ke",
        (merk_in(), kode),
    ):
        omzet.setdefault(r["so_no"], []).append(
            {"ke": r["omzet_ke"], "tanggal": r["tanggal"], "bulan": r["bulan"], "nilai": r["nilai"]})

    valas = [r["so_no"] for r in so_rows if _is_valas(r.get("currency_code"))]
    kurs = _kurs_so(valas)

    qty = db.query_one(
        "SELECT SUM(c.qty_fg) AS qty_fg, SUM(IF(COALESCE(c.qty_item, 0) > 0 AND COALESCE(c.qty_ship, 0) >= c.qty_item, COALESCE(c.qty_fg, 0), COALESCE(c.qty_fg_finish, 0))) AS qty_fg_finish, "
        "SUM(c.qty_item) AS qty_item, SUM(c.qty_ship) AS qty_ship "
        "FROM app_calc_so c JOIN bc_sales_header h ON h.no = c.so_no "
        "WHERE h.brand IN %s AND h.project_code = %s" + _saring("h"),
        (merk_in(), kode),
    ) or {}

    lihat_komisi = not (g.user and g.user["peran"] == "SALES")
    for r in so_rows:
        k = komisi.get(r["so_no"], {}) if lihat_komisi else {}
        r["komisi"] = {key: k.get(key) for key in (
            "grup", "pct_komisi", "nilai_komisi", "grup_tim", "pct_tim", "nilai_tim",
            "tanggal_keluar_komisi", "bulan_komisi")}
        r["omzet"] = omzet.get(r["so_no"], [])
        if r.get("pct_ship") is not None and float(r["pct_ship"]) >= 100 and r.get("pct_fg_finish") is not None:
            r["pct_fg_finish"] = 100
        if r["so_no"] in valas:
            _ke_rupiah(r, kurs.get(r["so_no"]))

    kontrak = sum(float(r["kontrak"] or 0) for r in so_rows)
    pi_created = sum(float(r["pi_created"] or 0) for r in so_rows)
    paid = sum(float(r["paid"] or 0) for r in so_rows)
    invoice = sum(float(r["invoice_created"] or 0) for r in so_rows)

    def pct(a, b):
        a, b = float(a or 0), float(b or 0)
        return round(a / b * 100, 2) if b > 0 else None

    utama = so_rows[0]
    header = {
        "kode": kode,
        "nama": utama["project_name"],
        "customer": utama["customer"],
        "alamat": ((db.query_one("SELECT alamat FROM app_project_alamat WHERE project_code = %s", (kode,)) or {}).get("alamat") or "-").upper(),
        "jml_so": len(so_rows),
        "jml_closed": sum(1 for r in so_rows if r["is_closed"]),
        "kontrak": kontrak,
        "pi_created": pi_created,
        "pct_pi": pct(pi_created, kontrak),
        "paid": paid,
        "pct_paid": pct(paid, kontrak),
        "invoice_created": invoice,
        "sisa_ots": kontrak - invoice,
        "pct_fg_finish": pct(qty.get("qty_fg_finish"), qty.get("qty_fg")),
        "pct_ship": pct(qty.get("qty_ship"), qty.get("qty_item")),
    }
    header["ada_valas"] = _valas_residential(so_rows) or bool(valas)
    return jsonify(header=header, so=so_rows)


@app.get("/api/so/<so_no>/lines")
def api_so_lines(so_no):
    if not so_boleh(so_no):
        return jsonify(pesan="SO tidak ditemukan."), 404
    rows = db.query(
        "SELECT line_no, item_no, nama_item, lebar, tinggi, qty, harga, nilai, is_fg, tgl_output, qty_output, "
        "prod_order_no, due_finish, tgl_ship, qty_ship, qty_tagih, pct_fg_finish, pct_ship "
        "FROM v_so_line WHERE so_no = %s ORDER BY line_no",
        (so_no,),
    )
    for r in rows:
        if r.get("is_fg") and r.get("pct_ship") is not None and float(r["pct_ship"]) >= 100:
            r["pct_fg_finish"] = 100
    return jsonify(rows)


@app.get("/api/so/<so_no>/dokumen")
def api_so_dokumen(so_no):
    so = db.query_one(
        "SELECT so_no, project_code, customer, currency_code, kontrak, pi_created, pct_pi, paid, pct_paid, "
        "invoice_created, sisa_ots FROM v_project_so WHERE so_no = %s",
        (so_no,),
    )
    if not so or not so_boleh(so_no):
        return jsonify(pesan="SO tidak ditemukan."), 404

    proforma = db.query(
        "SELECT h.no, h.posting_date, h.status_pi, h.doc_status, h.nomor_so, h.proforma_type, h.due_date, "
        "h.currency_code, h.kurs, h.external_document_no, h.remark, h.posting_description, "
        "(h.missing_in_bc_since IS NOT NULL) AS hilang_di_bc, (h.is_batal = 1 AND COALESCE((SELECT SUM(pl.line_amount) FROM bc_proforma_line pl WHERE pl.document_no = h.no), 0) >= 0) AS is_batal, "
        "COALESCE(NULLIF(h.your_reference_txt, ''), h.your_reference) AS your_reference, "
        "COALESCE((SELECT SUM(pl.amount_ori) FROM bc_proforma_line pl WHERE pl.document_no = h.no), 0) AS amount_ori, "
        "COALESCE((SELECT SUM(ci.amount) FROM bc_cashier_in_line ci WHERE ci.document_no = h.no AND ci.brand IN %s), 0) AS dibayar "
        "FROM bc_proforma_header h WHERE h.nomor_so = %s ORDER BY h.posting_date, h.no",
        (merk_in(), so_no),
    )
    for p in proforma:
        kurs = float(p["kurs"] or 0)
        p["nilai"] = float(p["amount_ori"] or 0) * kurs if kurs > 0 else None
    if proforma and brand_so(so_no) in RESIDENTIAL:
        asli = {r["no"]: r for r in db.query(
            "SELECT h.no, h.mata_uang, d.kurs, COALESCE(SUM(l.line_amount_asli), 0) AS amount_ori FROM bc_proforma_header h "
            "LEFT JOIN app_kurs_dok d ON d.no = h.no LEFT JOIN bc_proforma_line l ON l.document_no = h.no "
            "WHERE h.nomor_so = %s AND h.mata_uang IS NOT NULL GROUP BY h.no, h.mata_uang, d.kurs", (so_no,))}
        for p in proforma:
            a = asli.get(p["no"])
            if a:
                p.update(currency_code=a["mata_uang"], kurs=a["kurs"], amount_ori=a["amount_ori"])

    invoice = db.query(
        "SELECT l.psi_no, l.posting_date, l.psi_status, l.status_reason, l.link_method, l.nilai_psi, l.nilai_bersih, "
        "p.external_document_no, p.posting_description, "
        "(SELECT MAX(c.closed_at_date) FROM bc_cust_ledger_entry c WHERE c.document_no = l.psi_no "
        "AND c.document_type = 'Invoice' AND c.is_open = 0) AS tanggal_bayar "
        "FROM app_psi_link l LEFT JOIN bc_psi_header p ON p.no = l.psi_no "
        "WHERE l.so_no = %s ORDER BY l.posting_date, l.psi_no",
        (so_no,),
    )
    nopay = db.query_one("SELECT nopay_in, nopay_out, paid_minus FROM app_calc_so WHERE so_no = %s", (so_no,)) or {}
    so["nopay_in"] = nopay.get("nopay_in") or 0
    so["nopay_out"] = nopay.get("nopay_out") or 0
    so["paid_minus"] = nopay.get("paid_minus") or 0
    alokasi = db.query(
        "SELECT target_pi, target_so, source_pi, source_so, ref, amount, tgl, sumber, "
        "IF(target_so = %s, 'IN', 'OUT') AS arah "
        "FROM app_nopay_alloc WHERE amount > 0 AND (target_so = %s OR source_so = %s) "
        "ORDER BY tgl, target_pi, ref",
        (so_no, so_no, so_no),
    )
    return jsonify(so=so, proforma=proforma, invoice=invoice, nopay=alokasi)


def _tanggal_arg(nilai):
    try:
        return date.fromisoformat(str(nilai)[:10])
    except ValueError:
        return None


def _sales_arg(args):
    return args.get("sales", "").strip()[:50]


def _bulan_buka_brand():
    buka = {r["brand"]: _bulan_geser(r["bulan"], 1) for r in db.query(
        "SELECT brand, MAX(bulan) AS bulan FROM app_omzet_closing WHERE brand IN %s GROUP BY brand", (merk_in(),))}
    lalu = _bulan_geser(date.today().strftime("%Y-%m"), -1)
    for b in merk_in():
        if b in KOMISI_BRAND and b not in buka:
            buka[b] = lalu
    return buka


def _tampil_omzet(brand, bln, buka):
    b = buka.get(brand)
    return not b or str(bln)[:7] <= b


def _omzet_residential(dari, sampai, sales):
    rows = db.query(
        "SELECT o.so_no, o.no_so, o.omzet_ke, o.customer, o.project_code, o.project_name, o.kota, o.co_no, o.quo_no, o.penjual, "
        "o.sales, o.arsitek, o.kontraktor, o.tanggal, o.nilai, o.fg_allure, o.fg_aluplus, o.brand, " + BRAND_OMZET + " AS brand_bc "
        "FROM " + OMZET_RSD + "WHERE o.brand IN %s AND o.tanggal BETWEEN %s AND %s" + _saring("o", BRAND_OMZET)
        + (" AND o.sales = %s" if sales else "") + " ORDER BY o.tanggal DESC, o.no_so DESC, o.urut DESC",
        [merk_in(), dari, sampai] + ([sales] if sales else []),
    )
    per_sales = {}
    for r in rows:
        r["ada_project"] = r["so_no"] is not None
        r["so_no"] = r["no_so"] or r["co_no"] or ""
        r["status"] = "BARU"
        r["brand"] = BRANDS[r["brand"]]["kode"]
        r["omzet"] = [{"ke": r["omzet_ke"], "tanggal": r["tanggal"], "bulan": r["tanggal"].strftime("%Y-%m"), "nilai": r["nilai"], "masuk": True}]
        x = per_sales.setdefault(r["sales"], {"sales": r["sales"], "omzet": 0.0, "jml": 0, "grup": None, "aturan": None,
                                              "batas_omzet": None, "achieve": False})
        x["omzet"] += float(r["nilai"] or 0)
        x["jml"] += 1
    return jsonify(dari=dari, sampai=sampai, satu_bulan=(dari.year, dari.month) == (sampai.year, sampai.month), rows=rows,
                   sales=sorted(per_sales.values(), key=lambda x: -x["omzet"]), brand=[BRANDS[b]["kode"] for b in merk_in()])


@app.get("/api/omzet/bulan")
def api_omzet_bulan():
    sales = _sales_arg(request.args)
    if grup_merk() == "RSD":
        return jsonify(db.query(
            "SELECT DATE_FORMAT(o.tanggal, '%%Y-%%m') AS bulan, SUM(o.nilai) AS omzet, COUNT(*) AS jml FROM " + OMZET_RSD +
            "WHERE o.brand IN %s" + _saring("o", BRAND_OMZET) + (" AND o.sales = %s" if sales else "") + " GROUP BY bulan ORDER BY bulan",
            [merk_in()] + ([sales] if sales else [])))
    rows = db.query(
        "SELECT h.brand, o.bulan, SUM(o.nilai) AS omzet, COUNT(*) AS jml "
        "FROM v_omzet o JOIN bc_sales_header h ON h.no = o.so_no LEFT JOIN app_so_sales_omzet m ON m.so_no = o.so_no "
        "WHERE h.brand IN %s" + (" AND COALESCE(m.sales, h.sales_dim5) = %s" if sales else "") + " GROUP BY h.brand, o.bulan",
        (merk_in(), sales) if sales else (merk_in(),),
    )
    buka = _bulan_buka_brand()
    hasil = {}
    for r in rows:
        if not _tampil_omzet(r["brand"], r["bulan"], buka):
            continue
        x = hasil.setdefault(r["bulan"], {"bulan": r["bulan"], "omzet": 0, "jml": 0})
        x["omzet"] += r["omzet"] or 0
        x["jml"] += r["jml"] or 0
    return jsonify(sorted(hasil.values(), key=lambda x: str(x["bulan"])))


@app.get("/api/omzet")
def api_omzet():
    a = request.args
    bulan = a.get("bulan", "")
    if re.fullmatch(r"\d{4}-\d{2}", bulan):
        dari = date(int(bulan[:4]), int(bulan[5:]), 1)
        sampai = (dari.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)
    else:
        dari, sampai = _tanggal_arg(a.get("dari", "")), _tanggal_arg(a.get("sampai", ""))
    if not dari or not sampai:
        return jsonify(pesan="Pilih periode terlebih dahulu."), 400
    if dari > sampai:
        dari, sampai = sampai, dari
    if (sampai - dari).days > 366 * 3:
        return jsonify(pesan="Periode maksimal 3 tahun."), 400
    sales = _sales_arg(a)
    if grup_merk() == "RSD":
        return _omzet_residential(dari, sampai, sales)
    filter_sales = " AND COALESCE(m.sales, h.sales_dim5) = %s" if sales else ""
    p_sales = [sales] if sales else []
    events = db.query(
        "SELECT o.so_no, o.omzet_ke, o.tanggal, o.bulan, o.nilai, h.brand, h.sell_to_customer_name AS customer, h.project_code, "
        "h.project_name, h.contract_amount AS kontrak, COALESCE(m.sales, h.sales_dim5) AS sales, h.arsitek_dim7 AS arsitek, "
        "h.kontraktor_dim8 AS kontraktor, h.pmsm_dim6 AS pmsm, h.sell_to_city AS kota "
        "FROM v_omzet o JOIN bc_sales_header h ON h.no = o.so_no LEFT JOIN app_so_sales_omzet m ON m.so_no = o.so_no "
        "WHERE h.brand IN %s" + filter_sales + " AND o.so_no IN (SELECT x.so_no FROM v_omzet x WHERE x.tanggal BETWEEN %s AND %s) "
        "ORDER BY o.so_no, o.omzet_ke",
        [merk_in()] + p_sales + [dari, sampai],
    )
    buka = _bulan_buka_brand()
    events = [e for e in events if _tampil_omzet(e["brand"], e["bulan"], buka)]
    per_brand = grup_merk() == "MAX" and len(merk_in()) > 1
    per_so = {}
    for e in events:
        so = per_so.setdefault(e["so_no"], {
            key: e[key] for key in (
                "so_no", "customer", "project_code", "project_name", "kontrak",
                "sales", "arsitek", "kontraktor", "pmsm", "kota")
        } | ({"brand": BRANDS[e["brand"]]["kode"]} if per_brand else {}))
        so.setdefault("omzet", []).append(
            {"ke": e["omzet_ke"], "tanggal": e["tanggal"], "bulan": e["bulan"], "nilai": e["nilai"],
             "masuk": dari <= e["tanggal"] <= sampai})
    rows = [r for r in per_so.values() if any(o["masuk"] for o in r["omzet"])]
    for r in rows:
        periode = [o for o in r["omzet"] if o["masuk"]]
        r["omzet_periode"] = sum(float(o["nilai"] or 0) for o in periode)
        r["tanggal_periode"] = min(o["tanggal"] for o in periode)
    rows.sort(key=lambda r: (r["tanggal_periode"], r["so_no"]), reverse=True)
    if rows:
        so_list = [r["so_no"] for r in rows]
        info = {}
        for i in range(0, len(so_list), 500):
            bagian = so_list[i:i + 500]
            for x in db.query(
                "SELECT so_no, top, paid, sisa_ots FROM v_project_so WHERE so_no IN ("
                + ", ".join(["%s"] * len(bagian)) + ")",
                bagian,
            ):
                info[x["so_no"]] = x
        for r in rows:
            x = info.get(r["so_no"]) or {}
            r["top"], r["cash_in"], r["ots"] = x.get("top"), x.get("paid"), x.get("sisa_ots")
            r["status"] = "BARU" if any(o["masuk"] and int(o["ke"]) == 1 for o in r["omzet"]) else "PERUBAHAN"
    satu_bulan = (dari.year, dari.month) == (sampai.year, sampai.month)
    per_sales = {}
    for r in rows:
        x = per_sales.setdefault(r["sales"], {"sales": r["sales"], "omzet": 0.0, "jml": 0})
        x["omzet"] += r["omzet_periode"]
        x["jml"] += sum(1 for o in r["omzet"] if o["masuk"])
    grup = {}
    if satu_bulan and per_sales:
        nama = [k for k in per_sales if k]
        if nama:
            grup = {g["sales_dim5"]: g for g in db.query(
                "SELECT sales_dim5, kode, aturan, batas_omzet FROM v_sales_grup WHERE tahun = %s AND sales_dim5 IN ("
                + ", ".join(["%s"] * len(nama)) + ")",
                [dari.year] + nama,
            )}
    kunci = {}
    if satu_bulan:
        bulan_ini = dari.strftime("%Y-%m")
        if merk() in KOMISI_BRAND and _closing_omzet(bulan_ini):
            kunci = {r["nama"]: r for r in db.query(
                "SELECT nama, achieve FROM app_omzet_kunci WHERE brand = %s AND bulan = %s AND jenis = 'SALES'",
                (merk(), bulan_ini))}
    daftar_sales = []
    for x in per_sales.values():
        g_ = grup.get(x["sales"]) or {}
        x.update(grup=g_.get("kode"), aturan=g_.get("aturan"), batas_omzet=g_.get("batas_omzet"))
        if satu_bulan:
            k = kunci.get(x["sales"])
            x["achieve"] = bool(k["achieve"]) if k else (
                bool(g_) and g_.get("aturan") != "FLAT" and x["omzet"] >= float(g_.get("batas_omzet") or 0))
        daftar_sales.append(x)
    daftar_sales.sort(key=lambda x: -x["omzet"])
    return jsonify(dari=dari, sampai=sampai, satu_bulan=satu_bulan, rows=rows, sales=daftar_sales,
                   brand=[BRANDS[b]["kode"] for b in merk_in()] if per_brand else [])


PERIODE_HARI = {"30": 30, "90": 90, "180": 180}
MAKS_ITEM_TAGIH = 500
PPN = 0.11
FPPP_BRAND = {
    "A": "ASTA", "B": "AST", "C": "RSD", "D": "AST", "E": "RSD", "F": "ABX", "G": "MAX", "H": "ASTA",
    "I": "POL", "J": "MAX", "K": "POL", "L": "MAX", "M": "RAE", "N": "RAS", "O": "MAX", "P": "CAR",
    "Q": "CAR", "R": "POL", "S": "RSD", "T": "POL", "U": "MAX", "V": "ADE", "W": "ASTB", "X": "MAX", "Y": "ADS",
}
FPPP_KODE = "COALESCE(l.fppp_no, LEFT(SUBSTRING_INDEX(l.item_no, '~', 1), 8))"
_FPPP_HURUF = "FIELD(UPPER(LEFT(" + FPPP_KODE + ", 1)), " + ", ".join(f"'{k}'" for k in FPPP_BRAND) + ")"
FPPP_NO = (
    f"IF({FPPP_KODE} REGEXP '^[A-Za-z][0-9]{{7}}$' AND {_FPPP_HURUF} > 0, "
    f"CONCAT(SUBSTRING({FPPP_KODE}, 6, 3), '/FPPP/', ELT({_FPPP_HURUF}, "
    + ", ".join(f"'{v}'" for v in FPPP_BRAND.values())
    + f"), '/', SUBSTRING({FPPP_KODE}, 4, 2), '/20', SUBSTRING({FPPP_KODE}, 2, 2)), {FPPP_KODE})"
)
UKURAN_HALAMAN_SO = 25
FG_COND = (
    "l.brand IN %s AND l.type = 'Item' AND l.item_no NOT LIKE 'SO-%%' "
    "AND COALESCE(l.parent_item_no, l.item_no) = l.item_no AND l.line_amount <> 0"
)


def _fppp_stat(sisip=""):
    return (
        "(SELECT l.document_no AS so_no, " + FPPP_KODE + " AS fk, COUNT(*) AS n, "
        "SUM(COALESCE(g.qty_fg, 0) >= l.quantity) AS n_ok, MAX(g.tgl_fg) AS tgl "
        "FROM bc_sales_line l LEFT JOIN app_calc_item_fg g ON g.item_no = l.item_no "
        "WHERE " + FG_COND + sisip + " GROUP BY l.document_no, fk) f"
    )


def _from_penagihan(sisip=""):
    return (
        "FROM bc_sales_line l "
        "JOIN bc_sales_header h ON h.no = l.document_no "
        "LEFT JOIN app_calc_item_output o ON o.item_no = l.item_no "
        "LEFT JOIN app_calc_item_fg g ON g.item_no = l.item_no "
        "LEFT JOIN app_fg_tagih t ON t.so_no = l.document_no AND t.line_no = l.line_no "
        "LEFT JOIN bc_item i ON i.no = l.item_no "
        "LEFT JOIN app_fg_tarik tr ON tr.so_no = l.document_no AND tr.line_no = l.line_no "
        "JOIN " + _fppp_stat(sisip) + " ON f.so_no = l.document_no AND f.fk = " + FPPP_KODE + " "
    )


FROM_PENAGIHAN = _from_penagihan()
MAKS_SO_CARI = 2000
_CACHE_CARI = {}


def _so_cari(q):
    kunci = (kunci_merk(), q.lower())
    simpan = _CACHE_CARI.get(kunci)
    if simpan and time.monotonic() - simpan[0] < 60:
        return simpan[1]
    like = f"%{q}%"
    kond = (
        "h.no LIKE %s OR h.project_code LIKE %s OR h.project_name LIKE %s OR h.sell_to_customer_name LIKE %s "
        "OR h.external_document_no LIKE %s OR l.item_no LIKE %s OR l.fppp_no LIKE %s OR o.prod_order_no LIKE %s "
        "OR i.kode_opening LIKE %s OR i.kode_unit LIKE %s"
    )
    n = 10
    if "/" in q or "fppp" in q.lower():
        kond += " OR " + FPPP_NO + " LIKE %s"
        n += 1
    mulai = time.monotonic()
    rows = db.query(
        "SELECT DISTINCT l.document_no AS so FROM bc_sales_line l "
        "JOIN bc_sales_header h ON h.no = l.document_no "
        "LEFT JOIN bc_item i ON i.no = l.item_no "
        "LEFT JOIN app_calc_item_output o ON o.item_no = l.item_no "
        "WHERE " + FG_COND + _saring("h") + " AND (" + kond + ") LIMIT %s",
        [merk_in()] + [like] * n + [MAKS_SO_CARI + 1],
    )
    hasil = None if len(rows) > MAKS_SO_CARI else [r["so"] for r in rows]
    log.info("cari fg %s q=%r so=%s %.0fms", merk_in(), q, "banyak" if hasil is None else len(hasil), (time.monotonic() - mulai) * 1000)
    if len(_CACHE_CARI) > 200:
        _CACHE_CARI.clear()
    _CACHE_CARI[kunci] = (time.monotonic(), hasil)
    return hasil
PI_PENUH = "(h.contract_amount > 0 AND COALESCE(h.proforma_amount_created, 0) >= h.contract_amount - 1)"
ITEM_SIAP = "COALESCE(g.qty_fg, 0) >= l.quantity"
FILTER_STATUS = {
    "belum": "AND COALESCE(t.is_ticked, 0) = 0 AND NOT " + PI_PENUH + " AND " + ITEM_SIAP + " ",
    "sudah": "AND (t.is_ticked = 1 OR " + PI_PENUH + ") ",
    "semua": "AND (t.is_ticked = 1 OR " + PI_PENUH + " OR " + ITEM_SIAP + ") ",
}
FILTER_SIAP = "AND (t.is_ticked = 1 OR " + PI_PENUH + " OR " + ITEM_SIAP + ") "
OUTPUT_FPPP = {
    "0": "f.n_ok = 0",
    "0_30": "(f.n_ok > 0 AND f.n_ok * 100 < f.n * 30)",
    "30_50": "(f.n_ok * 100 >= f.n * 30 AND f.n_ok * 100 < f.n * 50)",
    "50_70": "(f.n_ok * 100 >= f.n * 50 AND f.n_ok * 100 < f.n * 70)",
    "70_100": "(f.n_ok * 100 >= f.n * 70 AND f.n_ok < f.n)",
    "100": "f.n_ok = f.n",
}
KELAS_OUTPUT = (
    "CASE WHEN f.n_ok = 0 THEN '0' WHEN f.n_ok * 100 < f.n * 30 THEN '0_30' WHEN f.n_ok * 100 < f.n * 50 THEN '30_50' "
    "WHEN f.n_ok * 100 < f.n * 70 THEN '50_70' WHEN f.n_ok < f.n THEN '70_100' ELSE '100' END"
)


def _filter_penagihan(args):
    periode = args.get("periode", "semua")
    q = args.get("q", "").strip()[:100]
    so_cari = _so_cari(q) if q else None
    frm = FROM_PENAGIHAN
    where = "WHERE " + FG_COND + " " + _saring("h")
    params = [merk_in(), merk_in()]
    if so_cari is not None:
        if not so_cari:
            return frm, where + "AND 1 = 0 ", params
        tanda = " AND l.document_no IN (" + ", ".join(["%s"] * len(so_cari)) + ")"
        frm = _from_penagihan(tanda)
        where += tanda[1:] + " "
        params = [merk_in()] + so_cari + [merk_in()] + so_cari
    sejak = None
    if periode in PERIODE_HARI:
        sejak = date.today() - timedelta(days=PERIODE_HARI[periode])
    elif periode == "bulan":
        sejak = date.today().replace(day=1)
    elif periode == "tahun":
        sejak = date(date.today().year, 1, 1)
    if sejak:
        where += "AND " + TGL_SO + " >= %s "
        params.append(sejak)
    if q:
        like = f"%{q}%"
        where += (
            "AND (l.document_no LIKE %s OR h.project_code LIKE %s OR h.project_name LIKE %s "
            "OR h.sell_to_customer_name LIKE %s OR l.item_no LIKE %s OR h.external_document_no LIKE %s "
            "OR o.prod_order_no LIKE %s OR " + FPPP_KODE + " LIKE %s OR " + FPPP_NO + " LIKE %s "
            "OR i.kode_opening LIKE %s OR i.kode_unit LIKE %s) "
        )
        params += [like] * 11
    progres = [p for p in str(args.get("progres", "")).split(",") if p in PROGRES]
    if progres:
        where += (
            "AND l.document_no IN (SELECT pg.so_no FROM (" + SQL_PROGRES + ") pg WHERE "
            + " OR ".join(PROGRES[p] for p in progres) + ") "
        )
        params.append(merk_in())
    kontrak = [p for p in str(args.get("kontrak", "")).split(",") if p in PERSEN]
    if kontrak:
        where += (
            "AND l.document_no IN (SELECT pg.so_no FROM (" + SQL_PROGRES_KONTRAK + ") pg WHERE "
            + " OR ".join(PERSEN[p] for p in kontrak) + ") "
        )
        params.append(merk_in())
    return frm, where, params


@app.get("/penagihan-fg")
def page_penagihan():
    return render_template("penagihan.html", active="penagihan")


@app.get("/api/penagihan")
def api_penagihan():
    mulai = time.monotonic()
    _rapikan_pi_aman()
    frm, where, params = _filter_penagihan(request.args)
    status = request.args.get("status", "belum")
    if status not in FILTER_STATUS:
        status = "belum"
    filter_status = FILTER_STATUS[status]
    jml_output = None
    ringan = request.args.get("ringan") == "1"
    if status == "belum" and request.args.get("hitung") != "1" and not ringan:
        jml_output = {r["k"] or "": int(r["n"]) for r in db.query(
            "SELECT " + KELAS_OUTPUT + " AS k, COUNT(DISTINCT l.document_no) AS n "
            + frm + where + filter_status + "GROUP BY k WITH ROLLUP",
            params,
        )}
    output = request.args.get("output", "")
    if status == "belum" and output in OUTPUT_FPPP:
        filter_status += "AND " + OUTPUT_FPPP[output] + " "
    if request.args.get("hitung") == "1":
        n = db.query_one("SELECT COUNT(DISTINCT l.document_no) AS n " + frm + where + filter_status, params)["n"]
        return jsonify(total=n)
    try:
        halaman = max(1, int(request.args.get("halaman", "1")))
    except ValueError:
        halaman = 1
    ringkas = None if ringan else db.query_one(
        "SELECT COUNT(*) AS jml, COALESCE(SUM(l.line_amount), 0) AS nilai, "
        "COALESCE(SUM(t.is_ticked = 1 OR " + PI_PENUH + "), 0) AS jml_tagih, "
        "COALESCE(SUM(IF(t.is_ticked = 1 OR " + PI_PENUH + ", l.line_amount, 0)), 0) AS nilai_tagih, "
        "COALESCE(SUM(IF(t.is_ticked = 1, t.nilai_tagih, 0)), 0) AS nominal_tagih "
        + frm + where + FILTER_SIAP,
        params,
    )
    so_page = db.query(
        "SELECT l.document_no AS so_no, MAX(f.tgl) AS tgl, COUNT(*) OVER () AS total "
        + frm + where + filter_status
        + "GROUP BY l.document_no ORDER BY tgl DESC, so_no DESC LIMIT %s OFFSET %s",
        params + [UKURAN_HALAMAN_SO, (halaman - 1) * UKURAN_HALAMAN_SO],
    )
    total = so_page[0]["total"] if so_page else 0
    so_list = [r["so_no"] for r in so_page]
    rows = []
    if so_list:
        rows = db.query(
            "SELECT l.document_no AS so_no, l.line_no, l.item_no, l.description AS nama_item, l.quantity AS qty, "
            "l.line_amount AS nilai, " + FPPP_NO + " AS fppp_no, " + FPPP_KODE + " AS fppp_kode, o.prod_order_no, "
            "g.qty_fg AS qty_output, g.tgl_fg AS tgl_output, f.tgl AS tgl_fppp, tr.tgl_tarik, i.kode_opening, i.kode_unit, "
            "h.external_document_no AS quo, h.project_code, h.project_name, "
            "h.contract_amount AS kontrak, COALESCE(h.proforma_amount_created, 0) AS pi_total, "
            "h.sell_to_customer_name AS customer, h.payment_terms_code AS top, "
            "COALESCE(t.is_ticked, 0) AS is_ticked, " + PI_PENUH + " AS pi_penuh, f.n AS fppp_n, f.n_ok AS fppp_ok, "
            "t.nilai_tagih, t.updated_by, "
            "DATE_FORMAT(t.updated_at, '%%Y-%%m-%%d %%H:%%i') AS updated_at "
            + frm + where + filter_status
            + "AND l.document_no IN (" + ", ".join(["%s"] * len(so_list)) + ") "
            "ORDER BY l.document_no, f.tgl DESC, fppp_kode, COALESCE(i.kode_opening, 'zzz'), i.kode_unit, l.line_no",
            params + so_list,
        )
    proforma = _proforma_so(so_list)
    urutan = {x: i for i, x in enumerate(so_list)}
    rows.sort(key=lambda r: urutan.get(r["so_no"], 0))
    for r in rows:
        r["proforma"] = proforma.get(r["so_no"], [])
    log.info("penagihan %s status=%s q=%r hal=%s so=%s baris=%s %.0fms", merk_in(), status, request.args.get("q", ""),
             halaman, total, len(rows), (time.monotonic() - mulai) * 1000)
    return jsonify(ringkas=ringkas, total=total, halaman=halaman, ukuran=UKURAN_HALAMAN_SO, rows=rows, jml_output=jml_output)


SQL_FP3 = (
    "SELECT l.document_no AS so_no, SUM(l.line_amount) AS nilai FROM bc_sales_line l "
    "JOIN bc_item i ON i.no = l.item_no AND i.item_type = 'Inventory' "
    "WHERE l.brand IN %s AND l.type = 'Item' GROUP BY l.document_no"
)
SQL_PROGRES = (
    "SELECT fg.so_no, IF(ABS(COALESCE(h.proforma_amount_created, 0) - fg.nilai) <= 1, 100, "
    "COALESCE(h.proforma_amount_created, 0) / fg.nilai * 100) AS pct "
    "FROM (" + SQL_FP3 + " HAVING nilai > 0) fg "
    "JOIN bc_sales_header h ON h.no = fg.so_no"
)
SQL_PROGRES_KONTRAK = (
    "SELECT h.no AS so_no, IF(ABS(COALESCE(h.proforma_amount_created, 0) - h.contract_amount) <= 1, 100, "
    "COALESCE(h.proforma_amount_created, 0) / h.contract_amount * 100) AS pct "
    "FROM bc_sales_header h WHERE h.brand IN %s AND h.contract_amount > 0"
)
PROGRES = {
    "100": "pg.pct >= 100",
    "lt50": "pg.pct < 50",
    "50_85": "(pg.pct >= 50 AND pg.pct < 85)",
    "85_99": "(pg.pct >= 85 AND pg.pct < 100)",
}
PERSEN = {
    "0": "pg.pct < 1",
    "30": "(pg.pct >= 1 AND pg.pct < 50)",
    "50": "(pg.pct >= 50 AND pg.pct < 70)",
    "70": "(pg.pct >= 70 AND pg.pct < 100)",
    "100": "pg.pct = 100",
    "lebih": "pg.pct > 100",
}


@app.get("/api/penagihan/banding")
def api_penagihan_banding():
    frm, where, params = _filter_penagihan(request.args)
    r = db.query_one(
        "SELECT COUNT(*) AS jml_so, COALESCE(SUM(x.jml), 0) AS jml, COALESCE(SUM(x.jml_tagih), 0) AS jml_tagih, "
        "COALESCE(SUM(x.n_fppp), 0) AS jml_fppp, COALESCE(SUM(fp.nilai), 0) AS nilai, "
        "COALESCE(SUM(COALESCE(h.proforma_amount_created, 0)), 0) AS nilai_pi, "
        "COALESCE(SUM(GREATEST(0, fp.nilai - COALESCE(h.proforma_amount_created, 0))), 0) AS nilai_belum, "
        "COALESCE(SUM(h.contract_amount), 0) AS kontrak, "
        "COALESCE(SUM(GREATEST(0, h.contract_amount - COALESCE(h.proforma_amount_created, 0))), 0) AS kontrak_belum "
        "FROM (SELECT l.document_no AS so_no, COUNT(*) AS jml, SUM(t.is_ticked = 1) AS jml_tagih, "
        "COUNT(DISTINCT " + FPPP_KODE + ") AS n_fppp "
        + frm + where + FILTER_SIAP + "GROUP BY l.document_no) x "
        "JOIN (" + SQL_FP3 + ") fp ON fp.so_no = x.so_no "
        "JOIN bc_sales_header h ON h.no = x.so_no",
        params + [merk_in()],
    )
    return jsonify(r)


FP3_MULAI = date(2026, 12, 1)


@app.get("/api/penagihan/fp3")
def api_penagihan_fp3():
    cutoff = request.args.get("cutoff", "")
    ini = date.today().replace(day=1)
    try:
        awal = date(int(cutoff[:4]), int(cutoff[5:7]), 1) if re.fullmatch(r"\d{4}-\d{2}", cutoff) else ini
    except ValueError:
        awal = ini
    awal = max(awal, FP3_MULAI)
    akhir = (awal + timedelta(days=32)).replace(day=1)
    frm, where, params = _filter_penagihan(request.args)
    tagih = "(t.is_ticked = 1 OR " + PI_PENUH + ")"
    tgl_tagih = (
        "IF(" + tagih + ", COALESCE(IF(t.is_ticked = 1, DATE(t.updated_at), NULL), "
        "(SELECT MAX(p.posting_date) FROM bc_proforma_header p WHERE p.nomor_so = l.document_no "
        "AND p.missing_in_bc_since IS NULL), CURDATE()), NULL)"
    )
    r = db.query_one(
        "SELECT COUNT(DISTINCT x.so_no) AS jml_so, COUNT(DISTINCT x.so_no, x.fk) AS jml_fppp, COUNT(*) AS jml, "
        "COALESCE(SUM(x.tt < %s), 0) AS jml_tagih, COALESCE(SUM(x.tgl_fg < %s), 0) AS jml_bawaan, "
        "COALESCE(SUM(x.nilai), 0) AS nilai, COALESCE(SUM(IF(x.tt < %s, x.nilai, 0)), 0) AS nilai_pi "
        "FROM (SELECT l.document_no AS so_no, " + FPPP_KODE + " AS fk, l.line_amount AS nilai, g.tgl_fg, "
        + tgl_tagih + " AS tt "
        + frm + where
        + "AND i.item_type = 'Inventory' AND " + ITEM_SIAP + " AND g.tgl_fg >= %s AND g.tgl_fg < %s) x "
        "WHERE x.tt IS NULL OR x.tt >= %s",
        [akhir, awal, akhir] + params + [FP3_MULAI, akhir, awal],
    )
    r["nilai_belum"] = (r["nilai"] or 0) - (r["nilai_pi"] or 0)
    r["cutoff"] = awal.strftime("%Y-%m")
    app.logger.info("fp3 %s cutoff=%s so=%s item=%s tagih=%s bawaan=%s", merk_in(), r["cutoff"], r["jml_so"], r["jml"],
                    r["jml_tagih"], r["jml_bawaan"])
    return jsonify(r)


def _proforma_so(so_list):
    if not so_list:
        return {}
    tanda = ", ".join(["%s"] * len(so_list))
    hasil = {}
    for r in db.query(
        "SELECT nomor_so AS so_no, no, proforma_type AS tipe FROM bc_proforma_header "
        "WHERE nomor_so IN (" + tanda + ") AND missing_in_bc_since IS NULL ORDER BY nomor_so, posting_date, no",
        so_list,
    ):
        hasil.setdefault(r["so_no"], []).append({"no": r["no"], "tipe": r["tipe"]})
    return hasil


def _usul_proforma(so_list, baris_dipilih):
    tanda = ", ".join(["%s"] * len(so_list))
    info = {r["so_no"]: r for r in db.query(
        "SELECT no AS so_no, sell_to_customer_no AS customer_no, external_document_no AS quo, project_code, "
        "dim3_code, dim4_code, sales_dim5, pmsm_dim6, arsitek_dim7, kontraktor_dim8, payment_terms_code AS top "
        "FROM bc_sales_header WHERE no IN (" + tanda + ")",
        so_list,
    )}
    sisa_fg = {r["so_no"]: int(r["n"] or 0) for r in db.query(
        "SELECT l.document_no AS so_no, COUNT(*) AS n FROM bc_sales_line l "
        "LEFT JOIN app_fg_tagih t ON t.so_no = l.document_no AND t.line_no = l.line_no AND t.is_ticked = 1 "
        "WHERE l.document_no IN (" + tanda + ") AND " + FG_COND + " AND t.so_no IS NULL GROUP BY l.document_no",
        so_list + [merk_in()],
    )}
    jml_pl = {r["so_no"]: int(r["n"] or 0) for r in db.query(
        "SELECT x.so_no, COUNT(*) AS n FROM ("
        "SELECT nomor_so AS so_no, no FROM bc_proforma_header WHERE nomor_so IN (" + tanda + ") "
        "AND missing_in_bc_since IS NULL AND external_document_no LIKE %s "
        "UNION SELECT so_no, pi_no FROM app_proforma WHERE so_no IN (" + tanda + ") AND status = 'DIBUAT' "
        "AND pi_no NOT IN (SELECT no FROM bc_proforma_header WHERE missing_in_bc_since IS NOT NULL)"
        ") x GROUP BY x.so_no",
        so_list + ["%-PL%"] + so_list,
    )}
    dipilih = {}
    for b in baris_dipilih:
        dipilih[b["so_no"]] = dipilih.get(b["so_no"], 0) + 1
    hasil = {}
    for so_no in so_list:
        i = info.get(so_no) or {}
        ke = jml_pl.get(so_no, 0) + 1
        dasar = (i.get("quo") or so_no).strip()
        tipe = "Final" if sisa_fg.get(so_no, 0) - dipilih.get(so_no, 0) <= 0 else "Phase"
        hasil[so_no] = {**i, "ke": ke, "dasar": dasar, "tipe": tipe, "ext_doc": _ext_doc_pi(dasar, ke, tipe)}
    return hasil


BULAN_ID = ["JANUARI", "FEBRUARI", "MARET", "APRIL", "MEI", "JUNI", "JULI", "AGUSTUS", "SEPTEMBER", "OKTOBER", "NOVEMBER", "DESEMBER"]


def _ext_doc_pi(dasar, ke, tipe):
    akhir = "-PL" if tipe == "Final" and ke == 1 else f"-PL.{ke}"
    return f"{dasar[:35 - len(akhir)]}{akhir}"


def _work_desc_pi(ke, tipe, top, jatuh, sudah_kirim):
    judul = "PELUNASAN" if tipe == "Final" and ke == 1 else f"PELUNASAN KE {ke}"
    if "BD" in str(top or "").upper() and not sudah_kirim:
        batas = "SEBELUM BARANG DISERAHTERIMAKAN"
    else:
        batas = f"{jatuh.day} {BULAN_ID[jatuh.month - 1]} {jatuh.year}"
    return f"{judul}\nDUE DATE : {batas}"


def _panggil_n8n(isi):
    if not N8N_PROFORMA_URL or not N8N_PROFORMA_TOKEN:
        return {"ok": False, "pesan": "Pembuatan proforma belum diaktifkan."}
    req = urlrequest.Request(
        N8N_PROFORMA_URL,
        data=json.dumps(isi, default=str).encode(),
        headers={"Content-Type": "application/json", "Accept": "application/json", "User-Agent": "DashboardProject/1.0", "X-Dashboard-Token": N8N_PROFORMA_TOKEN},
        method="POST",
    )
    try:
        with urlrequest.urlopen(req, timeout=50) as r:
            data = json.loads(r.read() or b"{}")
    except urlerror.HTTPError as e:
        mentah = e.read() or b""
        try:
            data = json.loads(mentah or b"{}")
        except ValueError:
            data = {}
        log.warning("n8n proforma HTTP %s server=%s: %s", e.code, e.headers.get("Server", "-"), mentah[:200].decode(errors="replace"))
        pesan = data.get("pesan") if isinstance(data, dict) else None
        if not pesan:
            pesan = {
                401: "Token n8n tidak cocok. Cek credential Dashboard Proforma Token dan env N8N_PROFORMA_TOKEN.",
                403: "Token n8n tidak cocok. Cek credential Dashboard Proforma Token dan env N8N_PROFORMA_TOKEN.",
                404: "Webhook n8n tidak ditemukan. Pastikan workflow Buat Proforma Dashboard aktif dan URL production benar.",
            }.get(e.code, f"Workflow n8n error ({e.code}). Cek Executions di n8n.")
        return {"ok": False, "pesan": pesan}
    except Exception as e:
        log.warning("n8n proforma gagal: %s", e)
        return {"ok": False, "pesan": "Server n8n tidak merespons. Coba lagi."}
    if not isinstance(data, dict):
        return {"ok": False, "pesan": "Balasan n8n tidak dikenal."}
    return data


def _buat_proforma(so_no, usul, amount, tipe, batch, oleh, line_no=()):
    brand = brand_so(so_no)
    cfg = BRANDS[brand]
    if not cfg.get("pi_item"):
        return {"ok": False, "pesan": f"Proforma {cfg['nama']} belum bisa dibuat dari dashboard."}
    posting = date.today()
    jatuh = posting + timedelta(days=PI_JATUH_TEMPO)
    sudah_kirim = False
    if line_no:
        r = db.query_one(
            "SELECT MIN(quantity_shipped >= quantity) AS ok FROM bc_sales_line WHERE document_no = %s AND line_no IN ("
            + ", ".join(["%s"] * len(line_no)) + ")",
            [so_no] + list(line_no),
        ) or {}
        sudah_kirim = bool(r.get("ok"))
    usul = {**usul, "ext_doc": _ext_doc_pi(usul["dasar"], usul["ke"], tipe)}
    work = _work_desc_pi(usul["ke"], tipe, usul.get("top"), jatuh, sudah_kirim)
    key = f"{batch}|{so_no}"
    db.query(
        "INSERT INTO app_proforma (batch, so_no, proforma_type, ext_doc, work_desc, posting_date, due_date, amount, status, created_by) "
        "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, 'PROSES', %s)",
        (key, so_no, tipe, usul["ext_doc"], work, posting, jatuh, amount, oleh),
    )
    pf = db.query_one("SELECT id FROM app_proforma WHERE batch = %s", (key,))
    hasil = _panggil_n8n({
        "aksi": "buat",
        "kunci": key,
        "brand": brand,
        "series": cfg["pi_series"],
        "lanjut": {"External_Document_No": usul["ext_doc"], "WorkDescription": work},
        "dimensi": {f"dim{n}": v or "" for n, v in (
            (3, usul.get("dim3_code")), (4, usul.get("dim4_code")), (5, usul.get("sales_dim5")),
            (6, usul.get("pmsm_dim6")), (7, usul.get("arsitek_dim7")), (8, usul.get("kontraktor_dim8")),
        )},
        "header": {
            "Sell_to_Customer_No": usul.get("customer_no"),
            "Nomor_SO": so_no,
            "Proforma_Type": tipe,
            "External_Document_No": usul["ext_doc"],
            "Posting_Date": posting.isoformat(),
            "Due_Date": jatuh.isoformat(),
            "Location_Code": cfg["pi_lokasi"],
            "Shortcut_Dimension_1_Code": brand,
            "Shortcut_Dimension_2_Code": usul.get("project_code") or "",
        },
        "baris": {
            "No": cfg["pi_item"],
            "Description": f"ALUMINIUM DOOR & WINDOW {usul['ext_doc']}"[:100],
            "Description_2": "PELUNASAN " + brand,
            "Location_Code": cfg["pi_lokasi"],
            "Quantity": 1,
            "Unit_Price": amount,
            "Shortcut_Dimension_2_Code": usul.get("project_code") or "",
            "ShortcutDimCode3": usul.get("dim3_code") or "",
            "ShortcutDimCode4": usul.get("dim4_code") or "",
            "ShortcutDimCode5": usul.get("sales_dim5") or "",
            "ShortcutDimCode6": usul.get("pmsm_dim6") or "",
            "ShortcutDimCode7": usul.get("arsitek_dim7") or "",
            "ShortcutDimCode8": usul.get("kontraktor_dim8") or "",
        },
    })
    pi_no = str(hasil.get("pi_no") or "").strip()[:30]
    if hasil.get("ok") and pi_no:
        db.query("UPDATE app_proforma SET status = 'DIBUAT', pi_no = %s, pesan = NULL WHERE id = %s", (pi_no, pf["id"]))
        db.query("INSERT INTO app_proforma_log (proforma_id, aksi, isi, oleh) VALUES (%s, 'BUAT', %s, %s)",
                 (pf["id"], json.dumps({"amount": amount, "tipe": tipe}), oleh))
        log.info("Proforma %s dibuat untuk %s oleh %s (%s)", pi_no, so_no, oleh, amount)
        return {"ok": True, "pi_no": pi_no}
    pesan = str(hasil.get("pesan") or "Proforma gagal dibuat di BC.")[:500]
    db.query("UPDATE app_proforma SET status = 'GAGAL', pesan = %s WHERE id = %s", (pesan, pf["id"]))
    return {"ok": False, "pesan": pesan}


def _kunci_item(items):
    kunci, lihat = [], set()
    for it in (items or [])[:MAKS_ITEM_TAGIH]:
        try:
            k = (str(it["so_no"])[:20], int(it["line_no"]))
        except (KeyError, TypeError, ValueError):
            continue
        if k not in lihat:
            lihat.add(k)
            kunci.append(k)
    return kunci


def _baris_tagih(kunci):
    kondisi = " OR ".join(["(l.document_no = %s AND l.line_no = %s)"] * len(kunci))
    rows = db.query(
        "SELECT l.document_no AS so_no, l.line_no, l.item_no, l.description AS nama_item, l.quantity AS qty, "
        "l.line_amount, COALESCE(t.is_ticked, 0) AS is_ticked, t.nilai_tagih, i.kode_opening, i.kode_unit "
        "FROM bc_sales_line l LEFT JOIN app_fg_tagih t ON t.so_no = l.document_no AND t.line_no = l.line_no "
        "LEFT JOIN bc_item i ON i.no = l.item_no "
        "WHERE l.brand IN %s AND (" + kondisi + ")",
        [merk_in()] + [v for k in kunci for v in k],
    )
    urut = {k: i for i, k in enumerate(kunci)}
    return sorted(rows, key=lambda r: urut.get((r["so_no"], r["line_no"]), 0))


def _nilai_item(line_amount):
    return float(math.floor(float(line_amount or 0) + 0.5))


def _dpp(nilai):
    return float(math.floor(float(nilai or 0) / (1 + PPN) + 0.5))


_RAPI_PI = {}


def _rapikan_pi_hapus():
    brand = merk_in()
    sekarang = time.monotonic()
    if sekarang - _RAPI_PI.get(brand, -999) < 60:
        return
    _RAPI_PI[brand] = sekarang
    hapus = db.query(
        "SELECT p.id, p.so_no, p.pi_no, SUBSTRING_INDEX(p.batch, '|', 1) AS batch FROM app_proforma p "
        "JOIN bc_sales_header s ON s.no = p.so_no "
        "LEFT JOIN bc_proforma_header b ON b.no = p.pi_no "
        "WHERE p.status = 'DIBUAT' AND p.pi_no IS NOT NULL AND s.brand IN %s AND (b.missing_in_bc_since IS NOT NULL OR "
        "(b.no IS NULL AND p.created_at < (SELECT MAX(g.started_at) - INTERVAL 5 MINUTE FROM app_sync_log g "
        "WHERE g.entity = 'pi_header' AND g.brand = s.brand AND g.status = 'OK')))",
        (brand,),
    )
    for p in hapus:
        baris = db.query(
            "SELECT t.so_no, t.line_no, t.item_no, t.qty_tagih, t.nilai_tagih FROM app_fg_tagih t "
            "JOIN app_fg_tagih_log l ON l.so_no = t.so_no AND l.line_no = t.line_no AND l.batch = %s AND l.action = 'TICK' "
            "WHERE t.so_no = %s AND t.is_ticked = 1 AND NOT EXISTS (SELECT 1 FROM app_fg_tagih_log x "
            "WHERE x.so_no = t.so_no AND x.line_no = t.line_no AND x.id > l.id)",
            (p["batch"], p["so_no"]),
        )
        perintah = [
            ("UPDATE app_proforma SET status = 'GAGAL', pesan = 'Dihapus di BC' WHERE id = %s AND status = 'DIBUAT'", (p["id"],)),
            ("INSERT INTO app_proforma_log (proforma_id, aksi, isi, oleh) VALUES (%s, 'HAPUS_BC', %s, 'sistem')",
             (p["id"], json.dumps({"pi_no": p["pi_no"], "item_dibuka": len(baris)}))),
        ]
        for b in baris:
            perintah.append((
                "UPDATE app_fg_tagih SET is_ticked = 0, qty_tagih = 0, nilai_tagih = NULL, updated_by = 'sistem' "
                "WHERE so_no = %s AND line_no = %s AND is_ticked = 1",
                (b["so_no"], b["line_no"]),
            ))
            perintah.append((
                "INSERT INTO app_fg_tagih_log (so_no, line_no, item_no, action, qty, nilai, done_by, batch) "
                "VALUES (%s, %s, %s, 'UNTICK', %s, %s, 'sistem', %s)",
                (b["so_no"], b["line_no"], b["item_no"], b["qty_tagih"], b["nilai_tagih"], p["batch"]),
            ))
        db.transaksi(perintah)
        log.info("Proforma %s (%s) dihapus di BC: status dilepas, %s item dibuka lagi", p["pi_no"], p["so_no"], len(baris))


def _rapikan_pi_aman():
    try:
        _rapikan_pi_hapus()
    except Exception as e:
        log.warning("rapikan proforma terhapus gagal: %s", e)


def _posisi_kontrak(so_list):
    if not so_list:
        return {}
    tanda = ", ".join(["%s"] * len(so_list))
    header = {r["so_no"]: r for r in db.query(
        "SELECT no AS so_no, contract_amount AS kontrak, currency_code FROM bc_sales_header WHERE no IN (" + tanda + ")",
        so_list,
    )}
    kurs = _kurs_so([k for k, v in header.items() if _is_valas(v.get("currency_code"))])
    dp = {r["so_no"]: float(r["dp"] or 0) for r in db.query(
        "SELECT pi.nomor_so AS so_no, SUM(x.amount) AS dp FROM ("
        "SELECT document_no AS pi_no, amount FROM bc_cashier_in_line WHERE brand IN %s "
        "UNION ALL SELECT target_pi, amount FROM app_nopay_alloc WHERE amount > 0 "
        "UNION ALL SELECT source_pi, -amount FROM app_nopay_alloc WHERE amount > 0 AND source_pi IS NOT NULL"
        ") x JOIN bc_proforma_header pi ON pi.no = x.pi_no "
        "WHERE pi.nomor_so IN (" + tanda + ") AND NOT (pi.is_batal = 1 AND COALESCE((SELECT SUM(pl.line_amount) FROM bc_proforma_line pl WHERE pl.document_no = pi.no), 0) >= 0) "
        "AND (pi.proforma_type = %s OR (pi.proforma_type IS NULL AND pi.external_document_no LIKE %s)) "
        "GROUP BY pi.nomor_so",
        [merk_in()] + so_list + ["Down Payment", "%-DP%"],
    )}
    sudah = {r["so_no"]: float(r["nominal"] or 0) for r in db.query(
        "SELECT t.so_no, SUM(COALESCE(t.nilai_tagih, ROUND(l.line_amount))) AS nominal "
        "FROM app_fg_tagih t JOIN bc_sales_line l ON l.document_no = t.so_no AND l.line_no = t.line_no "
        "WHERE t.is_ticked = 1 AND t.so_no IN (" + tanda + ") GROUP BY t.so_no",
        so_list,
    )}
    pi = {}
    for r in db.query(
        "SELECT h.nomor_so AS so_no, h.is_batal, COALESCE(SUM(l.line_amount), 0) AS amt FROM bc_proforma_header h "
        "LEFT JOIN bc_proforma_line l ON l.document_no = h.no "
        "WHERE h.nomor_so IN (" + tanda + ") AND h.missing_in_bc_since IS NULL GROUP BY h.no, h.nomor_so, h.is_batal",
        so_list,
    ):
        amt = float(r["amt"] or 0)
        if r["is_batal"] and amt >= 0:
            continue
        pi[r["so_no"]] = pi.get(r["so_no"], 0) + amt
    for r in db.query(
        "SELECT so_no, SUM(amount) AS amt FROM app_proforma WHERE so_no IN (" + tanda + ") AND status = 'DIBUAT' "
        "AND pi_no NOT IN (SELECT no FROM bc_proforma_header) GROUP BY so_no",
        so_list,
    ):
        pi[r["so_no"]] = pi.get(r["so_no"], 0) + float(r["amt"] or 0)
    calc = {r["so_no"]: r for r in db.query(
        "SELECT so_no, paid, persen_dp FROM app_calc_so WHERE so_no IN (" + tanda + ")", so_list,
    )}
    hasil = {}
    for so_no in so_list:
        k = kurs.get(so_no, 1)
        kontrak = float((header.get(so_no) or {}).get("kontrak") or 0) * k
        c = calc.get(so_no) or {}
        cash = float(c.get("paid") or 0)
        terpakai = max(cash, pi.get(so_no, 0) * k)
        hasil[so_no] = {"kontrak": kontrak, "cash": cash, "persen_dp": float(c.get("persen_dp") or 0),
                        "dp": dp.get(so_no, 0), "sudah": sudah.get(so_no, 0), "pi": pi.get(so_no, 0) * k,
                        "sisa": float(max(0, round(kontrak - terpakai)))}
    return hasil


@app.post("/api/penagihan/hitung")
def api_penagihan_hitung():
    _rapikan_pi_aman()
    kunci = _kunci_item((request.get_json(silent=True) or {}).get("items"))
    if not kunci:
        return jsonify(pesan="Tidak ada item yang dipilih."), 400
    baris = [b for b in _baris_tagih(kunci) if not b["is_ticked"]]
    if not baris:
        return jsonify(pesan="Semua item terpilih sudah ditandai ditagih."), 400
    so_list = list(dict.fromkeys(b["so_no"] for b in baris))
    tanda = ", ".join(["%s"] * len(so_list))
    header = {r["so_no"]: r for r in db.query(
        "SELECT no AS so_no, sell_to_customer_name AS customer, project_code, payment_terms_code AS top "
        "FROM bc_sales_header WHERE no IN (" + tanda + ")",
        so_list,
    )}
    posisi = _posisi_kontrak(so_list)
    proforma = _proforma_so(so_list)
    usul = _usul_proforma(so_list, baris)
    hasil = []
    for so_no in so_list:
        h = header.get(so_no) or {}
        p = posisi.get(so_no) or {}
        kontrak, dp_so, sudah_so, cash_so = p.get("kontrak", 0), p.get("dp", 0), p.get("sudah", 0), p.get("cash", 0)
        pdp, sisa = p.get("persen_dp", 0), p.get("sisa", 0)
        items = [{"so_no": so_no, "line_no": b["line_no"], "item_no": b["item_no"], "nama_item": b["nama_item"],
                  "kode_opening": b.get("kode_opening"), "kode_unit": b.get("kode_unit"),
                  "qty": b["qty"], "nilai": _nilai_item(b["line_amount"])}
                 for b in baris if b["so_no"] == so_no]
        subtotal = sum(it["nilai"] for it in items)
        potong = max(round(cash_so * pdp / 100), round(subtotal - sisa))
        dpp = _dpp(subtotal)
        hasil.append({"so_no": so_no, "customer": h.get("customer"), "project_code": h.get("project_code"),
                      "top": h.get("top"), "proforma": proforma.get(so_no, []), "kontrak": kontrak, "dp": dp_so,
                      "cash_in": cash_so, "persen_dp": pdp, "potong": potong, "sudah_ditagih": sudah_so, "total_pi": p.get("pi", 0),
                      "sisa": sisa, "items": items, "subtotal": subtotal,
                      "tipe_usul": usul[so_no]["tipe"], "ext_doc_usul": usul[so_no]["ext_doc"], "dpp": dpp, "ppn": subtotal - dpp,
                      "total": float(max(0, subtotal - potong))})
    return jsonify(so=hasil, ppn=PPN)


@app.post("/api/penagihan/tandai")
def api_penagihan_tandai():
    _rapikan_pi_aman()
    data = request.get_json(silent=True) or {}
    items = data.get("items") or []
    tagih = bool(data.get("tagih"))
    kunci = _kunci_item(items)
    if not kunci:
        return jsonify(pesan="Tidak ada item yang dipilih."), 400
    baris = _baris_tagih(kunci)
    ubah = [b for b in baris if bool(b["is_ticked"]) != tagih]
    oleh = g.user["username"]
    batch = datetime.now().strftime("%Y%m%d%H%M%S") + "-" + secrets.token_hex(3)
    buat_pi = tagih and bool(data.get("buat_pi"))
    proforma, gagal = [], []
    posisi = _posisi_kontrak(list(dict.fromkeys(b["so_no"] for b in ubah))) if tagih else {}
    if buat_pi and ubah:
        so_pi = list(dict.fromkeys(b["so_no"] for b in ubah))
        if len(so_pi) > PI_PER_PERMINTAAN:
            return jsonify(pesan=f"Buat proforma maksimal {PI_PER_PERMINTAAN} SO per permintaan. Muat ulang halaman lalu coba lagi."), 400
        total_so = data.get("total") if isinstance(data.get("total"), dict) else {}
        usul = _usul_proforma(so_pi, ubah)
        for so_no in so_pi:
            try:
                amount = float(math.floor(float(total_so[so_no]) + 0.5))
            except (KeyError, TypeError, ValueError):
                return jsonify(pesan="Total tagihan belum terkirim. Muat ulang halaman lalu coba lagi."), 400
            if amount <= 0:
                continue
            if amount > posisi.get(so_no, {}).get("sisa", 0) + 1:
                return jsonify(pesan=f"Tagihan {db.TANDA.sub('', so_no)} melebihi sisa kontrak."), 400
            lunas_kontrak = amount >= posisi.get(so_no, {}).get("sisa", 0) - 1
            tipe = "Final" if usul[so_no]["tipe"] == "Final" and lunas_kontrak else "Phase"
            hasil = _buat_proforma(so_no, usul[so_no], amount, tipe, batch, oleh,
                                   tuple(b["line_no"] for b in ubah if b["so_no"] == so_no))
            if hasil["ok"]:
                proforma.append({"so_no": so_no, "pi_no": hasil["pi_no"]})
            else:
                gagal.append({"so_no": so_no, "pesan": hasil["pesan"]})
        if gagal:
            batal = {x["so_no"] for x in gagal}
            ubah = [b for b in ubah if b["so_no"] not in batal]
    nominal = {}
    if tagih:
        total_so = data.get("total") if isinstance(data.get("total"), dict) else {}
        for so_no in dict.fromkeys(b["so_no"] for b in ubah):
            try:
                total = float(math.floor(float(total_so[so_no]) + 0.5))
            except (KeyError, TypeError, ValueError):
                return jsonify(pesan="Total tagihan belum terkirim. Muat ulang halaman (Ctrl+Shift+R) lalu coba lagi."), 400
            if total < 0 or total > 1e13:
                return jsonify(pesan="Total tagihan tidak boleh minus."), 400
            if total > posisi.get(so_no, {}).get("sisa", 0) + 1:
                return jsonify(pesan=f"Tagihan {db.TANDA.sub('', so_no)} melebihi sisa kontrak."), 400
            item_so = [b for b in ubah if b["so_no"] == so_no]
            dpp = [max(0.0, float(b["line_amount"] or 0)) for b in item_so]
            jumlah = sum(dpp)
            sisa = total
            for i, b in enumerate(item_so):
                bagian = sisa if i == len(item_so) - 1 else float(math.floor(total * (dpp[i] / jumlah if jumlah else 1 / len(item_so))))
                nominal[(b["so_no"], b["line_no"])] = bagian
                sisa -= bagian
    if ubah:
        perintah = []
        for b in ubah:
            k = (b["so_no"], b["line_no"])
            nilai = nominal.get(k) if tagih else None
            perintah.append((
                "INSERT INTO app_fg_tagih (so_no, line_no, item_no, qty_tagih, nilai_tagih, is_ticked, updated_by) "
                "VALUES (%s, %s, %s, %s, %s, %s, %s) ON DUPLICATE KEY UPDATE item_no = VALUES(item_no), "
                "qty_tagih = VALUES(qty_tagih), nilai_tagih = VALUES(nilai_tagih), is_ticked = VALUES(is_ticked), "
                "updated_by = VALUES(updated_by)",
                (b["so_no"], b["line_no"], b["item_no"], b["qty"] if tagih else 0, nilai, 1 if tagih else 0, oleh),
            ))
            perintah.append((
                "INSERT INTO app_fg_tagih_log (so_no, line_no, item_no, action, qty, nilai, done_by, batch) "
                "VALUES (%s, %s, %s, %s, %s, %s, %s, %s)",
                (b["so_no"], b["line_no"], b["item_no"], "TICK" if tagih else "UNTICK", b["qty"],
                 nilai if tagih else b.get("nilai_tagih"), oleh, batch),
            ))
        db.transaksi(perintah)
        log.info("Penagihan FG: %s item di%s oleh %s", len(ubah), "tandai" if tagih else "batalkan", oleh)
    return jsonify(diubah=len(ubah), oleh=oleh, nominal={f"{k[0]}|{k[1]}": v for k, v in nominal.items()},
                   diubah_kunci=[f'{b["so_no"]}|{b["line_no"]}' for b in ubah], proforma=proforma, gagal=gagal)

@app.get("/api/penagihan/riwayat/<so_no>")
def api_penagihan_riwayat(so_no):
    so_no = so_no[:20]
    h = db.query_one(
        "SELECT h.no AS so_no, h.sell_to_customer_name AS customer, h.project_code, h.payment_terms_code AS top, "
        "h.contract_amount AS kontrak, COALESCE(c.paid, 0) AS cash_in "
        "FROM bc_sales_header h LEFT JOIN app_calc_so c ON c.so_no = h.no WHERE h.no = %s AND h.brand IN %s",
        (so_no, merk_in()),
    )
    if not h:
        return jsonify(pesan="SO tidak ditemukan."), 404
    aktif = db.query_one(
        "SELECT COUNT(*) AS jml, COALESCE(SUM(l.line_amount), 0) AS nilai_item, "
        "COALESCE(SUM(COALESCE(t.nilai_tagih, ROUND(l.line_amount))), 0) AS nominal "
        "FROM app_fg_tagih t JOIN bc_sales_line l ON l.document_no = t.so_no AND l.line_no = t.line_no "
        "WHERE t.so_no = %s AND t.is_ticked = 1",
        (so_no,),
    ) or {}
    log_rows = db.query(
        "SELECT g.id, g.line_no, g.item_no, g.action, g.qty, g.nilai, g.done_by, g.batch, "
        "DATE_FORMAT(g.done_at, '%%Y-%%m-%%d %%H:%%i') AS waktu, l.description AS nama_item, l.line_amount, "
        "i.kode_opening, i.kode_unit "
        "FROM app_fg_tagih_log g "
        "LEFT JOIN bc_sales_line l ON l.document_no = g.so_no AND l.line_no = g.line_no "
        "LEFT JOIN bc_item i ON i.no = g.item_no "
        "WHERE g.so_no = %s ORDER BY g.done_at DESC, g.id DESC LIMIT 2000",
        (so_no,),
    )
    grup = {}
    for r in log_rows:
        k = r["batch"] or f'{r["action"]}|{r["done_by"]}|{r["waktu"]}'
        e = grup.setdefault(k, {"waktu": r["waktu"], "oleh": r["done_by"], "aksi": r["action"],
                                "nilai_item": 0.0, "nominal": 0.0, "items": []})
        e["nilai_item"] += float(r["line_amount"] or 0)
        e["nominal"] += float(r["nilai"] or 0)
        e["items"].append({k2: r[k2] for k2 in ("line_no", "item_no", "nama_item", "kode_opening", "kode_unit", "qty", "line_amount", "nilai")})
    dp = db.query_one(
        "SELECT COALESCE(SUM(x.amount), 0) AS dp FROM ("
        "SELECT document_no AS pi_no, amount FROM bc_cashier_in_line WHERE brand IN %s "
        "UNION ALL SELECT target_pi, amount FROM app_nopay_alloc WHERE amount > 0 "
        "UNION ALL SELECT source_pi, -amount FROM app_nopay_alloc WHERE amount > 0 AND source_pi IS NOT NULL"
        ") x JOIN bc_proforma_header pi ON pi.no = x.pi_no "
        "WHERE pi.nomor_so = %s AND NOT (pi.is_batal = 1 AND COALESCE((SELECT SUM(pl.line_amount) FROM bc_proforma_line pl WHERE pl.document_no = pi.no), 0) >= 0) "
        "AND (pi.proforma_type = %s OR (pi.proforma_type IS NULL AND pi.external_document_no LIKE %s))",
        (merk_in(), so_no, "Down Payment", "%-DP%"),
    ) or {}
    kontrak = float(h["kontrak"] or 0)
    dp_so = float(dp.get("dp") or 0)
    nominal = float(aktif.get("nominal") or 0)
    tertutup = dp_so + nominal
    ringkas = {**h, "dp": dp_so, "jml_item": aktif.get("jml") or 0, "nilai_item": aktif.get("nilai_item") or 0,
               "nominal": nominal, "tertutup": tertutup, "sisa": max(0.0, kontrak - tertutup)}
    return jsonify(ringkas=ringkas, riwayat=list(grup.values()))


@app.get("/proforma-fg")
def page_proforma():
    return render_template("proforma.html", active="proforma")


SQL_PROFORMA = (
    "SELECT p.id, p.so_no, p.pi_no, p.proforma_type, p.ext_doc, p.work_desc, p.remarks, p.your_ref, "
    "p.posting_date, p.due_date, p.amount, p.status, p.pesan, p.created_by, "
    "DATE_FORMAT(p.created_at, '%%Y-%%m-%%d %%H:%%i') AS created_at, p.updated_by, "
    "DATE_FORMAT(p.updated_at, '%%Y-%%m-%%d %%H:%%i') AS updated_at, "
    "s.sell_to_customer_name AS customer, s.project_code, h.status_pi, h.doc_status, "
    "COALESCE((SELECT SUM(c.amount) FROM bc_cashier_in_line c WHERE c.document_no = p.pi_no), 0) AS dibayar "
    "FROM app_proforma p "
    "LEFT JOIN bc_sales_header s ON s.no = p.so_no "
    "LEFT JOIN bc_proforma_header h ON h.no = p.pi_no "
)


@app.get("/api/proforma")
def api_proforma():
    _rapikan_pi_aman()
    a = request.args
    where, params = "WHERE p.status = 'DIBUAT' AND p.pi_no IS NOT NULL AND s.brand IN %s ", [merk_in()]
    q = a.get("q", "").strip()[:100]
    if q:
        like = f"%{q}%"
        where += "AND (p.pi_no LIKE %s OR p.so_no LIKE %s OR p.ext_doc LIKE %s OR s.sell_to_customer_name LIKE %s OR s.project_code LIKE %s) "
        params += [like] * 5
    try:
        halaman = max(1, int(a.get("halaman", "1")))
    except ValueError:
        halaman = 1
    ukuran = 50
    total = db.query_one(
        "SELECT COUNT(*) AS n FROM app_proforma p LEFT JOIN bc_sales_header s ON s.no = p.so_no " + where, params,
    )["n"]
    rows = db.query(
        SQL_PROFORMA + where + "ORDER BY p.created_at DESC, p.id DESC LIMIT %s OFFSET %s",
        params + [ukuran, (halaman - 1) * ukuran],
    )
    return jsonify(rows=rows, total=total, halaman=halaman, ukuran=ukuran)


@app.get("/api/proforma/<int:pid>")
def api_proforma_detail(pid):
    row = db.query_one(SQL_PROFORMA + "WHERE p.id = %s", (pid,))
    if not row or not so_boleh(row["so_no"]):
        return jsonify(pesan="Proforma tidak ditemukan."), 404
    batch_tagih = (db.query_one("SELECT batch FROM app_proforma WHERE id = %s", (pid,)) or {}).get("batch", "").split("|")[0]
    items = db.query(
        "SELECT g.item_no, l.description AS nama_item, g.qty, l.line_amount, g.nilai, i.kode_opening, i.kode_unit "
        "FROM app_fg_tagih_log g "
        "LEFT JOIN bc_sales_line l ON l.document_no = g.so_no AND l.line_no = g.line_no "
        "LEFT JOIN bc_item i ON i.no = g.item_no "
        "WHERE g.batch = %s AND g.so_no = %s AND g.action = 'TICK' ORDER BY g.id",
        (batch_tagih, row["so_no"]),
    )
    riwayat = db.query(
        "SELECT aksi, isi, oleh, DATE_FORMAT(waktu, '%%Y-%%m-%%d %%H:%%i') AS waktu FROM app_proforma_log "
        "WHERE proforma_id = %s ORDER BY id DESC LIMIT 50",
        (pid,),
    )
    return jsonify(proforma=row, items=items, riwayat=riwayat)


EDIT_PROFORMA = {
    "work_desc": ("WorkDescription", 2000),
    "remarks": ("RemarksTxt", 2000),
    "your_ref": ("Your_Reference", 35),
    "ext_doc": ("External_Document_No", 35),
}


@app.post("/api/proforma/<int:pid>/ubah")
def api_proforma_ubah(pid):
    row = db.query_one("SELECT * FROM app_proforma WHERE id = %s", (pid,))
    if row and not so_boleh(row["so_no"]):
        return jsonify(pesan="Proforma tidak ditemukan."), 404
    if not row or row["status"] != "DIBUAT" or not row["pi_no"]:
        return jsonify(pesan="Proforma tidak bisa diubah."), 400
    data = request.get_json(silent=True) or {}
    header, kolom = {}, {}
    for k, (bc, panjang) in EDIT_PROFORMA.items():
        if k in data:
            v = str(data.get(k) or "").strip()[:panjang]
            header[bc] = v
            kolom[k] = v
    if "proforma_type" in data:
        if data["proforma_type"] not in PI_TIPE:
            return jsonify(pesan="Tipe proforma tidak dikenal."), 400
        header["Proforma_Type"] = kolom["proforma_type"] = data["proforma_type"]
    for k, bc in (("posting_date", "Posting_Date"), ("due_date", "Due_Date")):
        if k in data:
            try:
                d = date.fromisoformat(str(data[k])[:10])
            except ValueError:
                return jsonify(pesan="Format tanggal tidak valid."), 400
            header[bc] = d.isoformat()
            kolom[k] = d
    baris = {}
    if "amount" in data:
        try:
            amount = float(math.floor(float(data["amount"]) + 0.5))
        except (TypeError, ValueError):
            return jsonify(pesan="Amount tidak valid."), 400
        if amount <= 0 or amount > 1e13:
            return jsonify(pesan="Amount harus lebih dari 0."), 400
        baris["Unit_Price"] = amount
        kolom["amount"] = amount
    if not kolom:
        return jsonify(pesan="Tidak ada perubahan."), 400
    if "posting_date" in kolom or "due_date" in kolom:
        ke_tgl = lambda v: v if isinstance(v, date) or v is None else date.fromisoformat(str(v)[:10])
        pd_ = kolom.get("posting_date", ke_tgl(row["posting_date"]))
        dd_ = kolom.get("due_date", ke_tgl(row["due_date"]))
        if pd_ and dd_ and dd_ < pd_:
            return jsonify(pesan="Due Date tidak boleh sebelum Posting Date."), 400
    hasil = _panggil_n8n({"aksi": "ubah", "pi_no": row["pi_no"], "header": header, "baris": baris})
    if not hasil.get("ok"):
        return jsonify(pesan=str(hasil.get("pesan") or "Proforma gagal diubah di BC.")[:300]), 400
    oleh = g.user["username"]
    set_sql = ", ".join(f"{k} = %s" for k in kolom)
    db.transaksi([
        ("UPDATE app_proforma SET " + set_sql + ", updated_by = %s, updated_at = NOW() WHERE id = %s",
         list(kolom.values()) + [oleh, pid]),
        ("INSERT INTO app_proforma_log (proforma_id, aksi, isi, oleh) VALUES (%s, 'UBAH', %s, %s)",
         (pid, json.dumps(kolom, default=str), oleh)),
    ])
    log.info("Proforma %s diubah oleh %s: %s", row["pi_no"], oleh, ", ".join(kolom))
    return jsonify(ok=True)


CEK_KATEGORI = {
    "sales": ("sales_dim5", "x.n_isi <> 1"),
    "arsitek": ("arsitek_dim7", "x.n_kosong > 0 OR x.n_isi > 1"),
    "kontraktor": ("kontraktor_dim8", "x.n_kosong > 0 OR x.n_isi > 1"),
}
UKURAN_CEK = 50


def _isi(kolom):
    return f"NULLIF(TRIM(h.{kolom}), '')"


def _sql_cek(kategori, satu_project=False):
    kolom, kondisi = CEK_KATEGORI[kategori]
    v = _isi(kolom)
    cust = "NULLIF(TRIM(h.sell_to_customer_name), '')"
    sidik = ("MD5(COALESCE(x.nilai, ''))" if kategori == "sales" else
             "IF(x.n_isi > 1, MD5(CONCAT_WS('|', x.nilai, x.so_kosong)), MD5(COALESCE(x.so_kosong, '')))")
    saring = _saring("h")
    milik = "1 = 1" + saring
    dalam = (
        "SELECT h.project_code, MAX(h.project_name) AS project_name, COUNT(*) AS n_so, "
        "MAX(COALESCE(h.order_date, h.posting_date)) AS tgl_akhir, "
        f"GROUP_CONCAT(DISTINCT {cust} ORDER BY {cust} SEPARATOR '\n') AS customer, "
        "GROUP_CONCAT(DISTINCT NULLIF(TRIM(h.external_document_no), '') ORDER BY h.external_document_no SEPARATOR '\n') AS ext_doc, "
        f"COUNT(DISTINCT {v}) AS n_isi, SUM({v} IS NULL) AS n_kosong, "
        f"GROUP_CONCAT(DISTINCT {v} ORDER BY {v} SEPARATOR '\n') AS nilai, "
        f"GROUP_CONCAT(IF({v} IS NULL, h.no, NULL) ORDER BY h.no SEPARATOR ',') AS so_kosong "
        + (f", SUM({milik}) AS n_rinci, SUM({v} IS NULL AND {milik}) AS n_rinci_kosong " if saring else "") +
        "FROM bc_sales_header h "
        "WHERE h.brand IN %s AND h.missing_in_bc_since IS NULL AND TRIM(COALESCE(h.project_code, '')) <> '' "
        + ("AND h.project_code = %s " if satu_project else "")
        + "GROUP BY h.project_code"
    )
    return (
        f"SELECT x.*, {sidik} AS sidik FROM ({dalam}) x "
        f"LEFT JOIN app_cek_data c ON c.brand IN %s AND c.kategori = %s AND c.project_code = x.project_code AND c.sidik = {sidik} "
        f"WHERE c.id IS NULL AND ({kondisi}) "
        + ("AND (x.n_rinci_kosong > 0 OR (x.n_isi > 1 AND x.n_rinci > 0)) " if saring else "")
    )


def _siapkan_concat():
    db.query("SET SESSION group_concat_max_len = 1000000")


@app.get("/ots-piutang")
def page_ots_piutang():
    return render_template("ots_piutang.html", active="ots_piutang")


OTS_MULAI = date(2025, 1, 1)
OTS_KECUALI = (
    "PI/AA/AST/23/10/131", "PI/AA/AST/23/10/133", "PI/AA/AST/23/10/135", "PI/AA/AST/24/01/445", "PI/AA/AST/24/03/084",
)
SQL_OTS = (
    "SELECT b.*, b.nilai - b.cash AS ots FROM ("
    "SELECT h.no, h.nomor_so AS so_no, h.posting_date, h.due_date, h.proforma_type AS tipe, h.brand, "
    "COALESCE(NULLIF(TRIM(h.sell_to_customer_name), ''), s.sell_to_customer_name) AS customer, "
    "s.project_code, s.project_name, s.sales_dim5 AS sales, "
    "pl.nilai, COALESCE(h.proforma_amount_paid_bc, 0) AS cash "
    "FROM bc_proforma_header h "
    "JOIN (SELECT document_no, SUM(line_amount) AS nilai, "
    "MAX(item_no REGEXP '^SALES-(.+-(PL|THP)|RSD-T[123])$') AS tahap FROM bc_proforma_line GROUP BY document_no) pl "
    "ON pl.document_no = h.no "
    "LEFT JOIN bc_sales_header s ON s.no = h.nomor_so "
    "WHERE h.brand IN %s AND h.missing_in_bc_since IS NULL AND pl.tahap = 1 AND h.posting_date >= %s "
    "AND h.no NOT IN %s"
)
SQL_OTS_TUTUP = ") b WHERE b.nilai - b.cash > 0"
OTS_TTL = 60
OTS_AGING = (("belum", "Not due"), ("1_7", "1–7 hari"), ("8_30", "8–30 hari"),
             ("31_60", "31–60 hari"), ("60", "> 60 hari"))
OTS_BY = {
    "customer": lambda r: r["customer"] or "(tanpa customer)",
    "so": lambda r: r["so_no"] or "(tanpa SO)",
    "project": lambda r: r["project_code"] or "(tanpa project)",
}
OTS_URUT = {"ots", "nilai", "pct", "telat", "nama", "n_pi"}
_cache_ots = {}


def _data_ots():
    kunci = kunci_merk()
    ada_ = _cache_ots.get(kunci)
    if ada_ and time.monotonic() - ada_[0] < OTS_TTL:
        return ada_[1]
    mulai = time.monotonic()
    rows = db.query(SQL_OTS + _saring("h", "COALESCE(s.brand_bc, h.brand_bc)") + SQL_OTS_TUTUP, (merk_in(), OTS_MULAI, OTS_KECUALI))
    for r in rows:
        r["nilai"], r["cash"], r["ots"] = float(r["nilai"] or 0), float(r["cash"] or 0), float(r["ots"] or 0)
    hari_ini = date.today()
    for r in rows:
        telat = (hari_ini - r["due_date"]).days if r["due_date"] else 0
        r["telat"] = max(0, telat)
        r["aging"] = ("belum" if telat <= 0 else "1_7" if telat <= 7 else "8_30" if telat <= 30
                      else "31_60" if telat <= 60 else "60")
    if len(_cache_ots) > 20:
        _cache_ots.clear()
    _cache_ots[kunci] = (time.monotonic(), rows)
    log.info("ots piutang %s: %s proforma %.0fms", kunci, len(rows), (time.monotonic() - mulai) * 1000)
    return rows


def _cocok_ots(r, q):
    q = q.lower()
    return any(q in str(r.get(k) or "").lower() for k in ("no", "so_no", "customer", "project_code", "project_name", "sales"))


@app.get("/api/ots-piutang")
def api_ots_piutang():
    a = request.args
    by = a.get("by", "customer") if a.get("by") in OTS_BY else "customer"
    urut = a.get("urut", "ots") if a.get("urut") in OTS_URUT else "ots"
    naik = a.get("arah") == "asc"
    try:
        halaman = max(1, int(a.get("halaman", "1")))
    except ValueError:
        halaman = 1
    semua = _data_ots()
    total_ots = sum(r["ots"] for r in semua)
    total_nilai = sum(r["nilai"] for r in semua)
    ringkas = {
        "ots": total_ots, "nilai": total_nilai, "cash": sum(r["cash"] for r in semua), "n_pi": len(semua),
        "n_customer": len({OTS_BY["customer"](r) for r in semua}), "n_so": len({r["so_no"] for r in semua}),
        "n_project": len({r["project_code"] for r in semua if r["project_code"]}),
        "telat": sum(r["ots"] for r in semua if r["telat"] > 0), "n_telat": sum(1 for r in semua if r["telat"] > 0),
    }
    aging = []
    for k, label in OTS_AGING:
        isi = [r for r in semua if r["aging"] == k]
        aging.append({"kode": k, "label": label, "ots": sum(r["ots"] for r in isi), "n": len(isi)})
    tren, lama = _tren_ots(semua, None)
    q = a.get("q", "").strip()[:100]
    dipakai = [r for r in semua if _cocok_ots(r, q)] if q else semua
    grup = {}
    for r in dipakai:
        k = OTS_BY[by](r)
        x = grup.get(k)
        if x is None:
            x = grup[k] = {"kunci": k, "nama": k, "sub": "", "n_pi": 0, "nilai": 0.0, "cash": 0.0, "ots": 0.0,
                           "telat": 0.0, "maks_telat": 0, "_set": set()}
            if by == "so":
                x["sub"] = " · ".join(v for v in (r["customer"], r["project_code"]) if v)
            elif by == "project":
                x["sub"] = " · ".join(v for v in (r["project_name"], r["customer"]) if v)
        x["n_pi"] += 1
        x["nilai"] += r["nilai"]
        x["cash"] += r["cash"]
        x["ots"] += r["ots"]
        if r["telat"] > 0:
            x["telat"] += r["ots"]
        x["maks_telat"] = max(x["maks_telat"], r["telat"])
        x["_set"].add(r["so_no"] if by != "so" else r["project_code"])
    rows = list(grup.values())
    for x in rows:
        x["n_lain"] = len({v for v in x.pop("_set") if v})
        x["pct"] = round(x["cash"] / x["nilai"] * 100, 2) if x["nilai"] else 0
    kunci_urut = {
        "ots": lambda x: x["ots"], "nilai": lambda x: x["nilai"], "pct": lambda x: x["pct"],
        "telat": lambda x: x["maks_telat"], "nama": lambda x: x["nama"].lower(), "n_pi": lambda x: x["n_pi"],
    }[urut]
    rows.sort(key=kunci_urut, reverse=not naik)
    ukuran = 50
    total = len(rows)
    return jsonify(ringkas=ringkas, aging=aging, tren=tren, tren_lama=lama, by=by, total=total,
                   total_ots=sum(x["ots"] for x in rows), halaman=halaman, ukuran=ukuran,
                   rows=rows[(halaman - 1) * ukuran: halaman * ukuran])


def _tren_ots(semua, tahun):
    if tahun:
        bulan = [f"{tahun}-{m:02d}" for m in range(1, 13)]
    else:
        awal = date.today().replace(day=1)
        bulan = []
        for i in range(11, -1, -1):
            y, m = awal.year, awal.month - i
            while m <= 0:
                y, m = y - 1, m + 12
            bulan.append(f"{y}-{m:02d}")
    tren = {b: {"bulan": b, "ots": 0.0, "n": 0} for b in bulan}
    lama = {"ots": 0.0, "n": 0}
    for r in semua:
        b = r["posting_date"].strftime("%Y-%m") if r["posting_date"] else None
        x = tren.get(b) if b else None
        if x is None and (not b or b < bulan[0]):
            x = lama
        if x is not None:
            x["ots"] += r["ots"]
            x["n"] += 1
    return list(tren.values()), lama


@app.get("/api/ots-piutang/tren")
def api_ots_piutang_tren():
    semua = _data_ots()
    tahun_ada = sorted({r["posting_date"].year for r in semua if r["posting_date"]}, reverse=True)
    t = request.args.get("tahun", "")
    tahun = int(t) if t.isdigit() and int(t) in tahun_ada else None
    tren, lama = _tren_ots(semua, tahun)
    return jsonify(tren=tren, tren_lama=lama, tahun=tahun, daftar_tahun=tahun_ada)


@app.get("/api/ots-piutang/detail")
def api_ots_piutang_detail():
    a = request.args
    by = a.get("by", "customer") if a.get("by") in OTS_BY else "customer"
    k = a.get("kunci", "")
    q = a.get("q", "").strip()[:100]
    rows = [r for r in _data_ots() if OTS_BY[by](r) == k and (not q or _cocok_ots(r, q))]
    rows.sort(key=lambda r: (r["due_date"] or date.max, r["no"]))
    kolom = ("no", "so_no", "posting_date", "due_date", "tipe", "customer", "project_code", "project_name",
             "nilai", "cash", "ots", "telat")
    return jsonify(rows=[{c: r[c] for c in kolom} for r in rows[:500]])


@app.get("/data-bermasalah")
def page_bermasalah():
    return render_template("bermasalah.html", active="bermasalah")


@app.get("/api/data-bermasalah/jumlah")
def api_bermasalah_jumlah():
    _siapkan_concat()
    hasil = {}
    for k in CEK_KATEGORI:
        hasil[k] = db.query_one(
            "SELECT COUNT(*) AS n FROM (" + _sql_cek(k) + ") t", (merk_in(), merk_in(), k),
        )["n"]
    return jsonify(hasil)


@app.get("/api/data-bermasalah")
def api_bermasalah():
    a = request.args
    kategori = a.get("kategori", "sales")
    if kategori not in CEK_KATEGORI:
        return jsonify(pesan="Kategori tidak dikenal."), 400
    try:
        halaman = max(1, int(a.get("halaman", "1")))
    except ValueError:
        halaman = 1
    sql, params = _sql_cek(kategori), [merk_in(), merk_in(), kategori]
    q = a.get("q", "").strip()[:100]
    if q:
        sql += "AND (x.project_code LIKE %s OR x.project_name LIKE %s OR x.customer LIKE %s OR x.ext_doc LIKE %s OR x.nilai LIKE %s) "
        params += [f"%{q}%"] * 5
    _siapkan_concat()
    total = db.query_one("SELECT COUNT(*) AS n FROM (" + sql + ") t", params)["n"]
    rows = db.query(
        sql + "ORDER BY x.tgl_akhir DESC, x.project_code LIMIT %s OFFSET %s",
        params + [UKURAN_CEK, (halaman - 1) * UKURAN_CEK],
    )
    kode = [r["project_code"] for r in rows]
    so = {}
    if kode:
        for s in db.query(
            "SELECT h.project_code, h.no AS so_no, h.sell_to_customer_name AS customer, "
            "h.external_document_no AS ext_doc, "
            "COALESCE(h.order_date, h.posting_date) AS tanggal, h.status, h.contract_amount AS kontrak, "
            + ", ".join(f"{_isi(c)} AS {k}" for k, (c, _) in CEK_KATEGORI.items())
            + " FROM bc_sales_header h WHERE h.brand IN %s AND h.missing_in_bc_since IS NULL "
            "AND h.project_code IN (" + ", ".join(["%s"] * len(kode)) + ") "
            "ORDER BY h.project_code, tanggal DESC, h.no",
            [merk_in()] + kode,
        ):
            so.setdefault(s.pop("project_code"), []).append(s)
    for r in rows:
        r["so"] = so.get(r["project_code"], [])
        r["customer"] = [c for c in (r.get("customer") or "").split("\n") if c]
        r["ext_doc"] = [c for c in (r.get("ext_doc") or "").split("\n") if c]
        r["nilai"] = [c for c in (r.get("nilai") or "").split("\n") if c]
        r.pop("so_kosong", None)
    return jsonify(rows=rows, total=total, halaman=halaman, ukuran=UKURAN_CEK)


@app.get("/api/data-bermasalah/export")
def api_bermasalah_export():
    a = request.args
    kategori = a.get("kategori", "sales")
    if kategori not in CEK_KATEGORI:
        return jsonify(pesan="Kategori tidak dikenal."), 400
    kolom_kat = CEK_KATEGORI[kategori][0]
    sql, params = _sql_cek(kategori), [merk_in(), merk_in(), kategori]
    q = a.get("q", "").strip()[:100]
    if q:
        sql += "AND (x.project_code LIKE %s OR x.project_name LIKE %s OR x.customer LIKE %s OR x.ext_doc LIKE %s OR x.nilai LIKE %s) "
        params += [f"%{q}%"] * 5
    _siapkan_concat()
    proj = {r["project_code"]: r for r in db.query(sql + "ORDER BY x.tgl_akhir DESC, x.project_code LIMIT 10000", params)}
    baris = []
    kode = list(proj)
    for i in range(0, len(kode), 500):
        potong = kode[i:i + 500]
        for s in db.query(
            "SELECT h.project_code, h.no, h.sell_to_customer_name, h.external_document_no, "
            "COALESCE(h.order_date, h.posting_date) AS tanggal, h.status, h.contract_amount, "
            f"{_isi('sales_dim5')} AS sales, {_isi('arsitek_dim7')} AS arsitek, {_isi('kontraktor_dim8')} AS kontraktor, "
            f"{_isi(kolom_kat)} AS isi "
            "FROM bc_sales_header h WHERE h.brand IN %s AND h.missing_in_bc_since IS NULL "
            "AND h.project_code IN (" + ", ".join(["%s"] * len(potong)) + ") "
            "ORDER BY h.project_code, tanggal DESC, h.no",
            [merk_in()] + potong,
        ):
            p = proj[s["project_code"]]
            if s["isi"] is None:
                isu = "Kosong"
            elif p["n_isi"] > 1:
                isu = f"{p['n_isi']} {kategori}"
            else:
                continue
            baris.append([s["project_code"], p["project_name"], s["no"], s["sell_to_customer_name"], s["external_document_no"],
                          s["tanggal"].isoformat() if s["tanggal"] else "", s["status"], s["contract_amount"],
                          s["sales"], s["arsitek"], s["kontraktor"], isu])
    pink, ke, akhir = [], 0, None
    for b in baris:
        if b[0] != akhir:
            ke, akhir = ke + 1, b[0]
        pink.append(ke % 2 == 0)
    nama = {"sales": "Sales", "arsitek": "Arsitek", "kontraktor": "Kontraktor"}[kategori]
    kolom = ["Kode Project", "Nama Project", "SO", "Customer", "Ext Doc No", "Order Date", "Status", "Kontrak",
             "Sales", "Arsitek", "Kontraktor", "Isu"]
    log.info("Export data bermasalah %s %s baris oleh %s", kategori, len(baris), g.user["username"])
    return _kirim_xlsx([{"nama": f"Bermasalah {nama}", "kolom": kolom, "baris": baris, "pink": pink}],
                       f"Data Bermasalah {nama} {date.today().isoformat()}")


def _log_cek(cek_id, brand, kategori, kode, isi, aksi, oleh):
    try:
        db.query(
            "INSERT INTO app_cek_data_log (cek_id, brand, kategori, project_code, isi, aksi, oleh) "
            "VALUES (%s, %s, %s, %s, %s, %s, %s)",
            (cek_id, brand, kategori, kode, (isi or "").replace("\n", ", ")[:1000] or None, aksi, oleh),
        )
    except Exception as e:
        log.warning("Log konfirmasi gagal %s %s: %s", kode, aksi, e)


def _sql_riwayat_cek(a):
    sql = (
        "FROM app_cek_data_log l LEFT JOIN (SELECT project_code, MAX(project_name) AS project_name "
        "FROM bc_sales_header WHERE brand IN %s AND project_code IS NOT NULL GROUP BY project_code) p "
        "ON p.project_code = l.project_code WHERE l.brand IN %s "
        + (f"AND l.project_code IN (SELECT rb.project_code FROM bc_sales_header rb WHERE rb.project_code IS NOT NULL {_saring('rb')}) " if rinci_in() else "")
    )
    params = [merk_in(), merk_in()]
    kat = a.get("kategori", "")
    if kat in CEK_KATEGORI:
        sql += "AND l.kategori = %s "
        params.append(kat)
    q = a.get("q", "").strip()[:100]
    if q:
        sql += "AND (l.project_code LIKE %s OR p.project_name LIKE %s OR l.isi LIKE %s OR l.oleh LIKE %s) "
        params += [f"%{q}%"] * 4
    return sql, params


@app.get("/api/data-bermasalah/riwayat")
def api_bermasalah_riwayat():
    try:
        halaman = max(1, int(request.args.get("halaman", "1")))
    except ValueError:
        halaman = 1
    ukuran = 50
    sql, params = _sql_riwayat_cek(request.args)
    total = db.query_one("SELECT COUNT(*) AS n " + sql, params)["n"]
    rows = db.query(
        "SELECT l.id, l.pada, l.kategori, l.project_code, p.project_name, l.isi, l.aksi, l.oleh " + sql
        + "ORDER BY l.pada DESC, l.id DESC LIMIT %s OFFSET %s",
        params + [ukuran, (halaman - 1) * ukuran],
    )
    return jsonify(rows=rows, total=total, halaman=halaman, ukuran=ukuran)


@app.get("/api/data-bermasalah/riwayat/export")
def api_bermasalah_riwayat_export():
    sql, params = _sql_riwayat_cek(request.args)
    rows = db.query(
        "SELECT l.pada, l.kategori, l.project_code, p.project_name, l.isi, l.aksi, l.oleh " + sql
        + "ORDER BY l.pada DESC, l.id DESC LIMIT %s",
        params + [MAKS_BARIS_XLSX],
    )
    nama_kat = {"sales": "Sales", "arsitek": "Arsitek", "kontraktor": "Kontraktor"}
    baris = [[r["pada"].strftime("%Y-%m-%d %H:%M") if r["pada"] else "", nama_kat.get(r["kategori"], r["kategori"]),
              r["project_code"], r["project_name"], r["isi"], "Dibatalkan" if r["aksi"] == "BATAL" else "Dikonfirmasi",
              r["oleh"]] for r in rows]
    log.info("Export riwayat konfirmasi %s baris oleh %s", len(baris), g.user["username"])
    return _kirim_xlsx([{"nama": "Riwayat Konfirmasi", "kolom": ["Waktu", "Kategori", "Kode Project", "Nama Project",
                                                                  "Isi", "Status", "Oleh"], "baris": baris}],
                       f"Riwayat Konfirmasi {date.today().isoformat()}")


@app.post("/api/data-bermasalah/konfirmasi")
def api_bermasalah_konfirmasi():
    data = request.get_json(silent=True) or {}
    kategori = str(data.get("kategori", ""))
    kode = str(data.get("project_code", "")).strip()[:20]
    sidik = str(data.get("sidik", "")).strip().lower()
    if kategori not in CEK_KATEGORI or not kode or not re.fullmatch(r"[0-9a-f]{32}", sidik):
        return jsonify(pesan="Data tidak valid."), 400
    _siapkan_concat()
    row = db.query_one(_sql_cek(kategori, True), (merk_in(), kode, merk_in(), kategori))
    if not row:
        return jsonify(ok=True, pesan=f"{kode} sudah beres")
    if row["sidik"] != sidik:
        return jsonify(pesan=f"Data {kode} berubah, dimuat ulang"), 409
    isi = (row.get("nilai") if kategori == "sales" or row["n_isi"] > 1 else row.get("so_kosong")) or ""
    oleh = g.user["username"]
    brand = (db.query_one("SELECT brand FROM bc_sales_header WHERE project_code = %s AND brand IN %s LIMIT 1",
                          (kode, merk_in())) or {}).get("brand") or merk()
    db.query(
        "INSERT IGNORE INTO app_cek_data (brand, kategori, project_code, sidik, isi, dikonfirmasi_oleh) "
        "VALUES (%s, %s, %s, %s, %s, %s)",
        (brand, kategori, kode, sidik, isi.replace("\n", ", ")[:1000], oleh),
    )
    baru = db.query_one(
        "SELECT id FROM app_cek_data WHERE brand = %s AND kategori = %s AND project_code = %s AND sidik = %s",
        (brand, kategori, kode, sidik),
    )
    _log_cek(baru["id"] if baru else None, brand, kategori, kode, isi, "KONFIRMASI", oleh)
    log.info("Data bermasalah %s %s %s dikonfirmasi oleh %s", brand, kategori, kode, oleh)
    return jsonify(ok=True, id=baru["id"] if baru else None)


@app.post("/api/data-bermasalah/batal")
def api_bermasalah_batal():
    try:
        cid = int((request.get_json(silent=True) or {}).get("id"))
    except (TypeError, ValueError):
        return jsonify(pesan="Data tidak valid."), 400
    oleh = g.user["username"]
    row = db.query_one(
        "SELECT brand, project_code, kategori, isi FROM app_cek_data WHERE id = %s AND brand IN %s AND dikonfirmasi_oleh = %s "
        "AND dikonfirmasi_pada >= NOW() - INTERVAL 10 MINUTE",
        (cid, merk_in(), oleh),
    )
    if not row:
        return jsonify(pesan="Tidak bisa dibatalkan"), 400
    db.query("DELETE FROM app_cek_data WHERE id = %s", (cid,))
    _log_cek(cid, row["brand"], row["kategori"], row["project_code"], row["isi"], "BATAL", oleh)
    log.info("Konfirmasi data bermasalah %s %s dibatalkan oleh %s", row["kategori"], row["project_code"], oleh)
    return jsonify(ok=True)


KOREKSI_FIELD = {
    "sales": ("sales_dim5", "sales"),
    "arsitek": ("arsitek_dim7", "arsitek"),
    "kontraktor": ("kontraktor_dim8", "kontraktor"),
    "pmsm": ("pmsm_dim6", "pmsm"),
    "kontrak": ("contract_amount", "kontrak"),
}
KOMISI_BRAND = {"AST"}
UKURAN_KOMISI = 50
UKURAN_PERUBAHAN = 100
POLA_PERIODE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")


def _teks_nilai(v):
    if v is None:
        return None
    if isinstance(v, (Decimal, float)):
        return f"{Decimal(str(v)).quantize(Decimal('0.01'))}"
    return str(v)


def _catat_perubahan(brand, so_no, field, lama, baru, oleh):
    return (
        "INSERT INTO app_perubahan (brand, so_no, tanggal, field, nilai_lama, nilai_baru, sumber, oleh) "
        "VALUES (%s, %s, CURDATE(), %s, %s, %s, 'KOREKSI', %s)",
        (brand, so_no, field, (_teks_nilai(lama) or "")[:200] or None, (_teks_nilai(baru) or "")[:200] or None, oleh),
    )


def _so_milik_brand(so_no):
    return db.query_one(
        "SELECT no AS so_no, brand, project_code, project_name, sell_to_customer_name AS customer, "
        "sales_dim5, arsitek_dim7, kontraktor_dim8, pmsm_dim6, contract_amount "
        "FROM bc_sales_header WHERE no = %s AND brand IN %s",
        (so_no, merk_in()),
    )


def _tandai_komisi_basi():
    db.query("DELETE FROM app_sync_cursor WHERE entity = 'komisi_segar' AND brand = %s", (merk(),))


@app.get("/api/so/<so_no>/koreksi")
def api_koreksi(so_no):
    h = _so_milik_brand(so_no[:20])
    if not h:
        return jsonify(pesan="SO tidak ditemukan."), 404
    k = db.query_one("SELECT * FROM app_koreksi_so WHERE so_no = %s", (h["so_no"],)) or {}
    nilai, bc = {}, {}
    for f, (kol, _) in KOREKSI_FIELD.items():
        nilai[f] = h[kol]
        bc[f] = k.get("bc_" + kol) if k.get(kol) is not None else h[kol]
    bayar = db.query(
        "SELECT id, tanggal, amount, catatan, dibuat_oleh, DATE_FORMAT(dibuat_pada, '%%Y-%%m-%%d %%H:%%i') AS dibuat_pada "
        "FROM app_koreksi_bayar WHERE so_no = %s ORDER BY tanggal, id",
        (h["so_no"],),
    )
    paid = db.query_one("SELECT paid FROM app_calc_so WHERE so_no = %s", (h["so_no"],)) or {}
    opsi = {}
    for f in ("sales", "arsitek", "kontraktor", "pmsm"):
        kol = KOREKSI_FIELD[f][0]
        opsi[f] = [r["v"] for r in db.query(
            f"SELECT DISTINCT {kol} AS v FROM bc_sales_header WHERE brand IN %s AND {kol} IS NOT NULL AND {kol} <> '' "
            f"ORDER BY v LIMIT 3000",
            (merk_in(),),
        )]
    return jsonify(
        so={k_: h[k_] for k_ in ("so_no", "project_code", "project_name", "customer")},
        nilai=nilai, bc=bc, bayar=bayar, cash_in=paid.get("paid") or 0, opsi=opsi,
        diubah=({"oleh": k.get("updated_by"), "pada": k.get("updated_at")} if k else None),
    )


@app.post("/api/so/<so_no>/koreksi")
def api_koreksi_simpan(so_no):
    h = _so_milik_brand(so_no[:20])
    if not h:
        return jsonify(pesan="SO tidak ditemukan."), 404
    data = request.get_json(silent=True) or {}
    k = db.query_one("SELECT * FROM app_koreksi_so WHERE so_no = %s", (h["so_no"],)) or {}
    oleh = g.user["username"]
    override, baru_efektif, perintah = {}, {}, []
    for f, (kol, _) in KOREKSI_FIELD.items():
        bc_val = k.get("bc_" + kol) if k.get(kol) is not None else h[kol]
        sekarang = h[kol]
        if f not in data:
            override[kol] = k.get(kol)
            continue
        v = data.get(f)
        if f == "kontrak":
            try:
                v = Decimal(str(v)).quantize(Decimal("0.01"))
            except (ArithmeticError, ValueError, TypeError):
                return jsonify(pesan="Nilai kontrak tidak valid."), 400
            if v < 0 or v > Decimal("1e13"):
                return jsonify(pesan="Nilai kontrak tidak valid."), 400
            sama = bc_val is not None and Decimal(str(bc_val)) == v
        else:
            v = " ".join(str(v or "").split()).upper()[:20]
            sama = (bc_val or "") == v
        if f == "sales" and v and not sama and not db.query_one(
            "SELECT 1 AS ada FROM bc_sales_header WHERE sales_dim5 = %s UNION SELECT 1 FROM komisi_anggota WHERE sales_dim5 = %s LIMIT 1",
            (v, v),
        ):
            return jsonify(pesan=f"Nama sales {v} tidak dikenal."), 400
        override[kol] = None if sama else v
        efektif = bc_val if sama else (v if f == "kontrak" else (v or None))
        baru_efektif[kol] = efektif
        beda = (Decimal(str(sekarang or 0)) != Decimal(str(efektif or 0))) if f == "kontrak" else (sekarang or None) != (efektif or None)
        if beda:
            perintah.append(_catat_perubahan(h["brand"], h["so_no"], f, sekarang, efektif, oleh))
    if not perintah:
        return jsonify(pesan="Tidak ada perubahan."), 400
    if all(v is None for v in override.values()):
        perintah.append(("DELETE FROM app_koreksi_so WHERE so_no = %s", (h["so_no"],)))
    else:
        bc_cols = {kol: (k.get("bc_" + kol) if k.get(kol) is not None else h[kol]) for kol, _ in KOREKSI_FIELD.values()}
        kolom = list(override) + ["bc_" + c for c in bc_cols]
        nilai = list(override.values()) + list(bc_cols.values())
        perintah.append((
            "INSERT INTO app_koreksi_so (so_no, brand, " + ", ".join(kolom) + ", updated_by) VALUES (%s, %s, "
            + ", ".join(["%s"] * len(kolom)) + ", %s) ON DUPLICATE KEY UPDATE "
            + ", ".join(f"{c} = VALUES({c})" for c in kolom) + ", updated_by = VALUES(updated_by), updated_at = NOW()",
            [h["so_no"], h["brand"]] + nilai + [oleh],
        ))
    perintah.append((
        "UPDATE bc_sales_header SET " + ", ".join(f"{c} = %s" for c in baru_efektif) + " WHERE no = %s",
        list(baru_efektif.values()) + [h["so_no"]],
    ))
    perintah.append(("DELETE FROM app_sync_cursor WHERE entity = 'komisi_segar' AND brand = %s", (h["brand"],)))
    db.transaksi(perintah)
    log.info("Koreksi SO %s oleh %s: %s", h["so_no"], oleh, ", ".join(baru_efektif))
    return jsonify(ok=True)


@app.post("/api/so/<so_no>/koreksi-bayar")
def api_koreksi_bayar(so_no):
    h = _so_milik_brand(so_no[:20])
    if not h:
        return jsonify(pesan="SO tidak ditemukan."), 404
    data = request.get_json(silent=True) or {}
    tgl = _tanggal_arg(data.get("tanggal", ""))
    if not tgl:
        return jsonify(pesan="Tanggal tidak valid."), 400
    try:
        amount = Decimal(str(data.get("amount"))).quantize(Decimal("0.01"))
    except (ArithmeticError, ValueError, TypeError):
        return jsonify(pesan="Nominal tidak valid."), 400
    if amount == 0 or abs(amount) > Decimal("1e13"):
        return jsonify(pesan="Nominal tidak valid."), 400
    catatan = " ".join(str(data.get("catatan") or "").split())[:200] or None
    oleh = g.user["username"]
    db.transaksi([
        ("INSERT INTO app_koreksi_bayar (so_no, brand, tanggal, amount, catatan, dibuat_oleh) VALUES (%s, %s, %s, %s, %s, %s)",
         (h["so_no"], h["brand"], tgl, amount, catatan, oleh)),
        _catat_perubahan(h["brand"], h["so_no"], "cash_in", None, f"{amount} ({tgl.isoformat()})", oleh),
    ])
    log.info("Koreksi cash in %s %s %s oleh %s", h["so_no"], tgl, amount, oleh)
    return jsonify(ok=True)


@app.post("/api/so/<so_no>/koreksi-bayar/<int:kid>/hapus")
def api_koreksi_bayar_hapus(so_no, kid):
    h = _so_milik_brand(so_no[:20])
    if not h:
        return jsonify(pesan="SO tidak ditemukan."), 404
    row = db.query_one("SELECT tanggal, amount FROM app_koreksi_bayar WHERE id = %s AND so_no = %s", (kid, h["so_no"]))
    if not row:
        return jsonify(pesan="Koreksi tidak ditemukan."), 404
    oleh = g.user["username"]
    db.transaksi([
        ("DELETE FROM app_koreksi_bayar WHERE id = %s", (kid,)),
        _catat_perubahan(h["brand"], h["so_no"], "cash_in", f"{row['amount']} ({row['tanggal']})", None, oleh),
    ])
    log.info("Koreksi cash in %s id %s dihapus oleh %s", h["so_no"], kid, oleh)
    return jsonify(ok=True)


@app.get("/perubahan-data")
def page_perubahan():
    _baca_notif_sales()
    return render_template("perubahan.html", active="perubahan")


def _baca_notif_sales():
    try:
        db.query(
            "INSERT INTO app_notif_baca (username, brand, jenis, last_id) "
            "SELECT %s, %s, 'sales', COALESCE(MAX(id), 0) FROM app_perubahan WHERE brand = %s AND field = 'sales' "
            "ON DUPLICATE KEY UPDATE last_id = GREATEST(last_id, VALUES(last_id))",
            (g.user["username"], merk(), merk()),
        )
        g.notif_sales = 0
    except Exception:
        log.exception("Gagal tandai notif sales")


@app.get("/api/perubahan/kalender")
def api_perubahan_kalender():
    bulan = request.args.get("bulan", "")
    if not POLA_PERIODE.match(bulan):
        bulan = date.today().strftime("%Y-%m")
    pertama = date(int(bulan[:4]), int(bulan[5:]), 1)
    awal = pertama - timedelta(days=(pertama.weekday() + 1) % 7)
    akhir = awal + timedelta(days=41)
    rows = db.query(
        "SELECT tanggal, COUNT(*) AS n FROM app_perubahan WHERE brand IN %s AND tanggal BETWEEN %s AND %s "
        "AND field NOT LIKE 'komisi%%' AND field NOT IN ('status', 'so_baru') " + _saring_so("so_no") + "GROUP BY tanggal",
        (merk_in(), awal, akhir),
    )
    hitung = {r["tanggal"].isoformat(): int(r["n"]) for r in rows}
    hari = []
    for i in range(42):
        d = awal + timedelta(days=i)
        hari.append({"tanggal": d.isoformat(), "n": hitung.get(d.isoformat(), 0), "bulan_ini": d.month == pertama.month})
    return jsonify(bulan=bulan, hari=hari)


def _sql_perubahan(where):
    return (
        "SELECT p.id, p.so_no, p.tanggal, p.field, p.nilai_lama, p.nilai_baru, p.sumber, p.oleh, "
        "DATE_FORMAT(p.dicatat_pada, '%%H:%%i') AS jam, h.project_code, h.project_name, h.sell_to_customer_name AS customer "
        "FROM app_perubahan p LEFT JOIN bc_sales_header h ON h.no = p.so_no " + where
    )


@app.get("/api/perubahan")
def api_perubahan():
    a = request.args
    tgl = _tanggal_arg(a.get("tanggal", "")) or date.today()
    where, params = "WHERE p.brand IN %s AND p.tanggal = %s AND p.field NOT LIKE 'komisi%%' AND p.field NOT IN ('status', 'so_baru') " + _saring_so("p.so_no"), [merk_in(), tgl]
    jumlah = {r["field"]: int(r["n"]) for r in db.query(
        "SELECT field, COUNT(*) AS n FROM app_perubahan p " + where + "GROUP BY field", params)}
    field = a.get("field", "").strip()[:30]
    if field:
        where += "AND p.field = %s "
        params.append(field)
    q = a.get("q", "").strip()[:100]
    if q:
        like = f"%{q}%"
        where += "AND (p.so_no LIKE %s OR h.project_code LIKE %s OR h.project_name LIKE %s OR h.sell_to_customer_name LIKE %s OR p.nilai_lama LIKE %s OR p.nilai_baru LIKE %s) "
        params += [like] * 6
    try:
        halaman = max(1, int(a.get("halaman", "1")))
    except ValueError:
        halaman = 1
    total = db.query_one(
        "SELECT COUNT(*) AS n FROM app_perubahan p LEFT JOIN bc_sales_header h ON h.no = p.so_no " + where, params)["n"]
    rows = db.query(
        _sql_perubahan(where) + "ORDER BY p.so_no, p.id LIMIT %s OFFSET %s",
        params + [UKURAN_PERUBAHAN, (halaman - 1) * UKURAN_PERUBAHAN],
    )
    return jsonify(tanggal=tgl, rows=rows, total=total, halaman=halaman, ukuran=UKURAN_PERUBAHAN, jumlah=jumlah)


@app.get("/api/perubahan/sales")
def api_perubahan_sales():
    a = request.args
    periode = a.get("periode", "")
    if not POLA_PERIODE.match(periode):
        return jsonify(pesan="Periode tidak valid."), 400
    dari = date(int(periode[:4]), int(periode[5:]), 1)
    sampai = (dari.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)
    where, params = "WHERE p.brand = %s AND p.field = 'sales' AND p.tanggal BETWEEN %s AND %s ", [merk(), dari, sampai]
    sales = _sales_arg(a)
    if sales:
        where += "AND (p.nilai_lama = %s OR p.nilai_baru = %s) "
        params += [sales, sales]
    _segarkan_komisi()
    rows = db.query(
        _sql_perubahan(where).replace("SELECT p.id,", "SELECT p.dicatat_pada AS waktu, p.id,", 1)
        + "ORDER BY p.tanggal DESC, p.id DESC LIMIT 500",
        params,
    )
    so = list({r["so_no"] for r in rows})
    komisi = {}
    for i in range(0, len(so), 500):
        bagian = so[i:i + 500]
        for k in db.query(
            "SELECT so_no, penerima, sales_omzet, pct, nilai, terkunci AS dibayar, dibayar_oleh FROM app_komisi "
            "WHERE brand = %s AND jenis = 'INDIVIDU' AND so_no IN (" + ", ".join(["%s"] * len(bagian)) + ")",
            [merk()] + bagian,
        ):
            komisi[k["so_no"]] = k
    for r in rows:
        r["komisi"] = komisi.get(r["so_no"])
        r.pop("waktu", None)
    return jsonify(rows=rows, dari=dari, sampai=sampai)


def _bulan_geser(periode, n):
    y, m = int(periode[:4]), int(periode[5:]) + n
    while m > 12:
        y, m = y + 1, m - 12
    while m < 1:
        y, m = y - 1, m + 12
    return f"{y:04d}-{m:02d}"


def _bulan_lalu_saja(bulan):
    return bool(POLA_PERIODE.match(bulan or "")) and bulan < date.today().strftime("%Y-%m")


def _bulat(v):
    return Decimal(v).quantize(Decimal("1"), rounding=ROUND_HALF_UP)


class _AturanKomisi:
    def __init__(self, bulan_list):
        b = merk()
        self.grup = {(r["tahun"], r["sales_dim5"]): r for r in db.query(
            "SELECT tahun, sales_dim5, kode, aturan, batas_omzet, persen_bawah, persen_atas, persen_flat FROM v_sales_grup")}
        self.omzet = {}
        bulan_list = sorted({x for x in bulan_list if x})
        for i in range(0, len(bulan_list), 200):
            bagian = bulan_list[i:i + 200]
            for r in db.query(
                "SELECT sales, bulan, omzet FROM v_omzet_sales WHERE brand = %s AND bulan IN ("
                + ", ".join(["%s"] * len(bagian)) + ")",
                [b] + bagian,
            ):
                self.omzet[(r["sales"], r["bulan"])] = Decimal(r["omzet"] or 0)
        self.grup_tim = {(r["tahun"], r["manager"]): r for r in db.query(
            "SELECT am.tahun, am.sales_dim5 AS manager, gt.kode, gt.batas_omzet, gt.persen_bawah, gt.persen_atas "
            "FROM komisi_anggota am JOIN komisi_grup gt ON gt.tahun = am.tahun AND gt.kode = am.kode_grup "
            "AND gt.tipe = 'TIM' AND gt.brand = %s AND gt.aktif = 1 WHERE am.sales_dim5 IS NOT NULL",
            (b,),
        )}
        self.manager = {}
        self.anggota = {}
        self.nonaktif = {r["sales"] for r in db.query(
            "SELECT sales FROM app_sales_status WHERE brand = %s AND aktif = 0", (b,))}
        for r in db.query("SELECT manager_dim5, sales_dim5 FROM komisi_tim_anggota ORDER BY id"):
            self.manager.setdefault(r["sales_dim5"], r["manager_dim5"])
            self.anggota.setdefault(r["manager_dim5"], []).append(r["sales_dim5"])
        for m in {m for (_, m) in self.grup_tim} | set(self.anggota):
            self.manager[m] = m
            if m not in self.anggota.setdefault(m, []):
                self.anggota[m].append(m)
        self.kunci = {(r["bulan"], r["jenis"], r["nama"]): r for r in db.query(
            "SELECT bulan, jenis, nama, grup, pct, achieve FROM app_omzet_kunci WHERE brand = %s", (b,))}

    def omzet_tim(self, manager, bulan):
        return sum((self.omzet.get((s, bulan), Decimal(0)) for s in self.anggota.get(manager, [])), Decimal(0))

    def sales(self, nama, bulan):
        if not nama or not bulan:
            return None, None
        k = self.kunci.get((bulan, "SALES", nama))
        if k:
            return k["grup"], k["pct"]
        g_ = self.grup.get((int(bulan[:4]), nama))
        if not g_:
            return None, None
        if g_["aturan"] == "FLAT":
            return g_["kode"], g_["persen_flat"]
        om = self.omzet.get((nama, bulan), Decimal(0))
        return g_["kode"], g_["persen_atas"] if om >= g_["batas_omzet"] else g_["persen_bawah"]

    def tim(self, manager, bulan):
        if not manager or not bulan:
            return None, None
        k = self.kunci.get((bulan, "TIM", manager))
        if k:
            return k["grup"], k["pct"]
        g_ = self.grup_tim.get((int(bulan[:4]), manager))
        if not g_:
            return None, None
        return g_["kode"], g_["persen_atas"] if self.omzet_tim(manager, bulan) >= g_["batas_omzet"] else g_["persen_bawah"]


def _hitung_komisi(where_sql="", params=()):
    rows = db.query(
        "SELECT p.so_no, p.sales AS sales_now, COALESCE(NULLIF(m.sales, ''), p.sales) AS sales_omzet, p.kontrak, "
        "ROUND(p.kontrak / 1.11, 2) AS dpp, p.lunas_date AS lunas, p.is_closed, "
        "DATE_FORMAT(COALESCE(om.tgl_omzet, p.omzet_date), '%%Y-%%m') AS bulan_omzet, "
        "p.project_code, p.project_name, p.customer "
        "FROM v_project_so p "
        "LEFT JOIN (SELECT so_no, MIN(tanggal) AS tgl_omzet FROM v_omzet GROUP BY so_no) om ON om.so_no = p.so_no "
        "LEFT JOIN app_so_sales_omzet m ON m.so_no = p.so_no "
        "WHERE p.brand = %s AND COALESCE(p.external_document_no, '') NOT REGEXP '/C(/|$)' " + where_sql,
        [merk()] + list(params),
    )
    aturan = _AturanKomisi([r["bulan_omzet"] for r in rows])
    for r in rows:
        bulan = r["bulan_omzet"]
        grup, pct = aturan.sales(r["sales_omzet"], bulan)
        if pct is None and r["sales_now"] != r["sales_omzet"]:
            grup, pct = aturan.sales(r["sales_now"], bulan)
        manager = aturan.manager.get(r["sales_now"])
        grup_tim, pct_tim = aturan.tim(manager, bulan)
        if manager and manager == r["sales_now"]:
            grup, pct = grup_tim, pct_tim
            grup_tim, pct_tim = None, None
        if r["sales_now"] in aturan.nonaktif:
            grup, pct = None, None
        dpp = Decimal(r["dpp"] or 0)
        r.update(
            grup=grup, pct=pct, nilai=_bulat(dpp * pct) if pct is not None else None,
            manager=manager if pct_tim is not None else None, grup_tim=grup_tim, pct_tim=pct_tim,
            nilai_tim=_bulat(dpp * pct_tim) if pct_tim is not None else None,
        )
    return rows


def _segarkan_komisi(paksa=False):
    if merk() not in KOMISI_BRAND:
        return
    sync = db.query_one(
        "SELECT DATE_FORMAT(MAX(finished_at), '%%Y-%%m-%%d %%H:%%i:%%s') AS t FROM app_sync_log WHERE brand = %s AND status = 'OK'",
        (merk(),),
    ) or {}
    tanda = f"{sync.get('t') or '-'}|p7"

    def masih_segar():
        stamp = db.query_one(
            "SELECT last_value FROM app_sync_cursor WHERE entity = 'komisi_segar' AND brand = %s", (merk(),)) or {}
        return stamp.get("last_value") == tanda

    if not paksa and masih_segar():
        return
    kunci = f"komisi_{merk()}"
    if not (db.query_one("SELECT GET_LOCK(%s, 20) AS ok", (kunci,)) or {}).get("ok"):
        return
    try:
        if not paksa and masih_segar():
            return
        mulai = time.monotonic()
        rows = _hitung_komisi("AND p.is_closed = 1 AND p.lunas_date IS NOT NULL")
        isi = []
        for r in rows:
            dasar = (merk(), r["lunas"].strftime("%Y-%m"), r["project_code"], r["project_name"], r["customer"],
                     r["sales_now"], r["sales_omzet"], r["kontrak"], r["dpp"])
            akhir = (r["bulan_omzet"], r["lunas"])
            if r["pct"] is not None:
                isi.append((r["so_no"], "INDIVIDU", r["sales_now"]) + dasar + (r["grup"], r["pct"], r["pct"], r["nilai"]) + akhir)
            if r["pct_tim"] is not None:
                isi.append((r["so_no"], "TIM", r["manager"]) + dasar + (r["grup_tim"], r["pct_tim"], r["pct_tim"], r["nilai_tim"]) + akhir)
        conn = db.get_db()
        conn.begin()
        try:
            with conn.cursor() as cur:
                cur.execute("DELETE FROM app_komisi WHERE brand = %s AND terkunci = 0", (merk(),))
                sql = (
                    "INSERT IGNORE INTO app_komisi (so_no, jenis, penerima, brand, periode, project_code, project_name, customer, "
                    "sales, sales_omzet, kontrak, dpp, grup, pct, pct_awal, nilai, bulan_omzet, lunas_date) VALUES "
                    "(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)"
                )
                for i in range(0, len(isi), 500):
                    cur.executemany(sql, isi[i:i + 500])
                cur.execute(
                    "INSERT INTO app_sync_cursor (entity, brand, last_value) VALUES ('komisi_segar', %s, %s) "
                    "ON DUPLICATE KEY UPDATE last_value = VALUES(last_value)",
                    (merk(), tanda),
                )
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        log.info("Komisi %s disegarkan: %s SO, %s baris, %.0fms", merk(), len(rows), len(isi), (time.monotonic() - mulai) * 1000)
    finally:
        db.query("SELECT RELEASE_LOCK(%s)", (kunci,))


def _reset_komisi():
    db.query("DELETE FROM app_sync_cursor WHERE entity = 'komisi_segar' AND brand = %s", (merk(),))


POLA_XML_BURUK = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")
MAKS_BARIS_XLSX = 50000


def _kol_xlsx(i):
    n = ""
    i += 1
    while i:
        i, r = divmod(i - 1, 26)
        n = chr(65 + r) + n
    return n


def _gaya_attr(gaya):
    return f' s="{gaya}"' if gaya else ""


def _sel_xlsx(ref, v, gaya=0):
    if isinstance(v, dict):
        gaya, isi = v.get("gaya", gaya), v.get("v")
        if isi is None or isi == "":
            return f'<c r="{ref}"{_gaya_attr(gaya)}/>'
        angka_ = isinstance(isi, (int, float, Decimal))
        if not angka_:
            isi = xml_esc(POLA_XML_BURUK.sub("", db.TANDA.sub("", str(isi)))[:32000])
        if v.get("f"):
            return f'<c r="{ref}"{"" if angka_ else chr(32) + "t=" + chr(34) + "str" + chr(34)}{_gaya_attr(gaya)}><f>{xml_esc(v["f"])}</f><v>{isi}</v></c>'
        return (f'<c r="{ref}"{_gaya_attr(gaya)}><v>{isi}</v></c>' if angka_
                else f'<c r="{ref}" t="inlineStr"{_gaya_attr(gaya)}><is><t xml:space="preserve">{isi}</t></is></c>')
    if v is None or v == "":
        return f'<c r="{ref}"{_gaya_attr(gaya)}/>'
    if isinstance(v, bool):
        v = int(v)
    if isinstance(v, (int, float, Decimal)) and not isinstance(v, bool):
        angka_ = float(v)
        if math.isfinite(angka_):
            bulat = angka_.is_integer()
            gaya_n = 3 if gaya == 1 else (6 if gaya == 5 and bulat else 7 if gaya == 5 else 2 if bulat else 4)
            return f'<c r="{ref}" s="{gaya_n}"><v>{int(angka_) if bulat else repr(angka_)}</v></c>'
    teks_ = POLA_XML_BURUK.sub("", db.TANDA.sub("", str(v)))[:32000]
    return f'<c r="{ref}" t="inlineStr"{_gaya_attr(gaya)}><is><t xml:space="preserve">{xml_esc(teks_)}</t></is></c>'


def _xlsx(sheets):
    buf = BytesIO()
    nama_pakai = set()
    lembar = []
    for i, sh in enumerate(sheets, 1):
        nama = re.sub(r"[\[\]:*?/\\]", " ", str(sh.get("nama") or f"Sheet{i}")).strip()[:31] or f"Sheet{i}"
        while nama.lower() in nama_pakai:
            nama = (nama[:28] + f" {i}")[:31]
        nama_pakai.add(nama.lower())
        kolom = [str(k) for k in sh.get("kolom") or []]
        baris = list(sh.get("baris") or [])[:MAKS_BARIS_XLSX]
        total = sh.get("total")
        lebar = [min(60, max(10, len(k) + 2)) for k in kolom]
        for b in baris[:500]:
            for j, v in enumerate(b[:len(kolom)]):
                v = v.get("v") if isinstance(v, dict) else v
                panjang = len(f"{v:,.0f}") if isinstance(v, (int, float, Decimal)) and not isinstance(v, bool) else len(str(v or ""))
                lebar[j] = min(60, max(lebar[j], panjang + 2))
        xml = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
               '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
               '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>']
        if lebar:
            xml.append("<cols>" + "".join(f'<col min="{j + 1}" max="{j + 1}" width="{w}" customWidth="1"/>' for j, w in enumerate(lebar)) + "</cols>")
        xml.append("<sheetData>")
        xml.append('<row r="1">' + "".join(_sel_xlsx(f"{_kol_xlsx(j)}1", k, sh.get("gaya_kepala", 1)) for j, k in enumerate(kolom)) + "</row>")
        r = 1
        pink = sh.get("pink") or []
        for n, b in enumerate(baris):
            r += 1
            gy = 5 if n < len(pink) and pink[n] else 0
            xml.append(f'<row r="{r}">' + "".join(_sel_xlsx(f"{_kol_xlsx(j)}{r}", v, gy) for j, v in enumerate(list(b)[:len(kolom)])) + "</row>")
        if total:
            r += 1
            xml.append(f'<row r="{r}">' + "".join(_sel_xlsx(f"{_kol_xlsx(j)}{r}", v, 1) for j, v in enumerate(list(total)[:len(kolom)])) + "</row>")
        xml.append("</sheetData>")
        if kolom and baris and not sh.get("tanpa_filter"):
            xml.append(f'<autoFilter ref="A1:{_kol_xlsx(len(kolom) - 1)}{len(baris) + 1}"/>')
        xml.append("</worksheet>")
        lembar.append((nama, "".join(xml)))
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml",
                   '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                   '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                   '<Default Extension="xml" ContentType="application/xml"/>'
                   '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
                   '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
                   + "".join(f'<Override PartName="/xl/worksheets/sheet{i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
                             for i in range(1, len(lembar) + 1)) + "</Types>")
        z.writestr("_rels/.rels",
                   '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                   '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>')
        z.writestr("xl/workbook.xml",
                   '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
                   'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'
                   + "".join(f'<sheet name="{xml_esc(n, {chr(34): "&quot;"})}" sheetId="{i}" r:id="rId{i}"/>' for i, (n, _) in enumerate(lembar, 1))
                   + "</sheets></workbook>")
        z.writestr("xl/_rels/workbook.xml.rels",
                   '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                   + "".join(f'<Relationship Id="rId{i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet{i}.xml"/>'
                             for i in range(1, len(lembar) + 1))
                   + f'<Relationship Id="rId{len(lembar) + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>')
        z.writestr("xl/styles.xml",
                   '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                   '<numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.##"/><numFmt numFmtId="165" formatCode="#,##0;-#,##0;&quot;-&quot;"/></numFmts>'
                   '<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font>'
                   '<font><b/><sz val="11"/><color rgb="FFFF0000"/><name val="Calibri"/></font></fonts>'
                   '<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
                   '<fill><patternFill patternType="solid"><fgColor rgb="FFEEF0F4"/><bgColor indexed="64"/></patternFill></fill>'
                   '<fill><patternFill patternType="solid"><fgColor rgb="FFFDE2E7"/><bgColor indexed="64"/></patternFill></fill></fills>'
                   '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>'
                   '<border><left style="thin"/><right style="thin"/><top style="thin"/><bottom style="thin"/><diagonal/></border></borders>'
                   '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
                   '<cellXfs count="18"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
                   '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>'
                   '<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
                   '<xf numFmtId="3" fontId="1" fillId="2" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/>'
                   '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
                   '<xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1"/>'
                   '<xf numFmtId="3" fontId="0" fillId="3" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1"/>'
                   '<xf numFmtId="164" fontId="0" fillId="3" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1"/>'
                   '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>'
                   + "".join(f'<xf numFmtId="{n}" fontId="{f}" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>'
                             for f in (0, 1, 2) for n in (0, 165, 10)) +
                   '</cellXfs>'
                   '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>')
        for i, (_, xml) in enumerate(lembar, 1):
            z.writestr(f"xl/worksheets/sheet{i}.xml", xml)
    return buf.getvalue()


def _kirim_xlsx(sheets, nama_file):
    aman = re.sub(r"[^A-Za-z0-9._-]+", "_", nama_file).strip("_")[:120] or "export"
    return Response(_xlsx(sheets), mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="{aman}.xlsx"'})


@app.post("/api/export/xlsx")
def api_export_xlsx():
    data = request.get_json(silent=True) or {}
    sheets = data.get("sheets")
    if not isinstance(sheets, list) or not sheets or len(sheets) > 10:
        return jsonify(pesan="Data export tidak valid."), 400
    bersih = []
    for sh in sheets:
        if not isinstance(sh, dict) or not isinstance(sh.get("kolom"), list) or not isinstance(sh.get("baris"), list):
            return jsonify(pesan="Data export tidak valid."), 400
        if len(sh["baris"]) > MAKS_BARIS_XLSX:
            return jsonify(pesan=f"Maksimal {MAKS_BARIS_XLSX} baris per sheet."), 400
        bersih.append({"nama": sh.get("nama"), "kolom": sh["kolom"][:200],
                       "baris": [[str(v) if isinstance(v, dict) else v for v in b] for b in sh["baris"] if isinstance(b, list)],
                       "total": sh.get("total") if isinstance(sh.get("total"), list) else None})
    log.info("Export xlsx %s: %s sheet, %s baris, oleh %s", data.get("nama"), len(bersih),
             sum(len(s["baris"]) for s in bersih), g.user["username"] if g.user else "-")
    return _kirim_xlsx(bersih, str(data.get("nama") or "export"))


@app.get("/api/komisi/export")
def api_komisi_export():
    periode = request.args.get("periode", "")
    if not POLA_PERIODE.match(periode):
        return jsonify(pesan="Pilih bulan terlebih dahulu."), 400
    _segarkan_komisi()
    label = _periode_label(periode)
    penerima = request.args.get("penerima", "").strip()[:30]
    rows = db.query(SQL_KOMISI + "WHERE k.brand = %s AND k.periode = %s" + (" AND k.penerima = %s" if penerima else "")
                    + " ORDER BY k.lunas_date, k.so_no, k.jenis",
                    (merk(), periode, penerima) if penerima else (merk(), periode))
    adj_rows = db.query(
        "SELECT dari, ke, nilai, catatan, dibuat_oleh, DATE_FORMAT(dibuat_pada, '%%Y-%%m-%%d') AS pada FROM app_komisi_adjust "
        "WHERE brand = %s AND periode = %s" + (" AND (dari = %s OR ke = %s)" if penerima else "") + " ORDER BY id",
        (merk(), periode, penerima, penerima) if penerima else (merk(), periode))
    pct = lambda v: f"{float(v) * 100:g}%" if v is not None else ""
    detail = [[r["so_no"], r["project_code"], r["project_name"], r["customer"], "Tim" if r["jenis"] == "TIM" else "Sales",
               r["penerima"], r["sales"], r["sales_omzet"], r["kontrak"], r["dpp"], r["grup"], pct(r["pct"]), r["nilai"],
               r["bulan_omzet"], r["lunas_date"].isoformat() if r["lunas_date"] else "",
               "Sudah" if int(r["dibayar"] or 0) else "Belum", r["approval_no"] or "", r["dibayar_oleh"] or "", r["dibayar_pada"] or ""]
              for r in rows]
    for a in adj_rows:
        for p_, tanda in ((a["dari"], -1), (a["ke"], 1)):
            if penerima and p_ != penerima:
                continue
            detail.append(["", "", f"Adjustment {'ke ' + a['ke'] if tanda < 0 else 'dari ' + a['dari']}", a["catatan"] or "",
                           "Adjustment", p_, "", "", "", "", "", "", tanda * float(a["nilai"]), "", a["pada"], "", "", a["dibuat_oleh"], ""])
    per = {}
    for a in adj_rows:
        for p_, tanda in ((a["dari"], -1), (a["ke"], 1)):
            if not penerima or p_ == penerima:
                per.setdefault(p_, {"so": set(), "sales": 0, "tim": 0, "dibayar": 0, "adj": 0})["adj"] += tanda * float(a["nilai"])
    for r in rows:
        x = per.setdefault(r["penerima"] or "", {"so": set(), "sales": 0, "tim": 0, "dibayar": 0, "adj": 0})
        x["so"].add(r["so_no"])
        x["tim" if r["jenis"] == "TIM" else "sales"] += float(r["nilai"] or 0)
        if int(r["dibayar"] or 0):
            x["dibayar"] += float(r["nilai"] or 0)
    payment = sorted(([p, len(x["so"]), x["sales"], x["tim"], x["adj"], x["sales"] + x["tim"] + x["adj"], x["dibayar"],
                       x["sales"] + x["tim"] + x["adj"] - x["dibayar"]]
                      for p, x in per.items()), key=lambda b: -b[5])
    jml = lambda i: sum(b[i] for b in payment)
    if penerima:
        so_sales = [[r["so_no"], r["project_code"], r["project_name"], r["customer"], "Tim" if r["jenis"] == "TIM" else "Sales",
                     r["sales"], r["kontrak"], pct(r["pct"]), r["nilai"],
                     r["lunas_date"].isoformat() if r["lunas_date"] else ""]
                    for r in rows]
        for a in adj_rows:
            tanda = -1 if a["dari"] == penerima else 1
            so_sales.append(["", "", f"Adjustment {'ke ' + a['ke'] if tanda < 0 else 'dari ' + a['dari']}", a["catatan"] or "",
                             "Adjustment", "", "", "", tanda * float(a["nilai"]), a["pada"]])
        return _kirim_xlsx([
            {"nama": f"{penerima[:20]} {label}", "kolom": ["SO", "Kode Project", "Nama Project", "Customer", "Jenis", "Sales",
                                                         "Kontrak", "%", "Komisi", "Tgl Lunas"],
             "baris": so_sales, "total": ["Total", len(rows)] + [""] * 6 + [sum(float(b[8] or 0) for b in so_sales)]},
            {"nama": f"Ringkasan {label}", "kolom": ["Penerima", "SO", "Komisi Sales", "Komisi Tim", "Adjustment", "Total",
                                                    "Sudah Dibayar", "Belum Dibayar"],
             "baris": payment, "total": None},
        ], f"komisi-{merk().lower()}-{periode}-{penerima.lower()}")
    return _kirim_xlsx([
        {"nama": f"Payment {label}", "kolom": ["Penerima", "SO", "Komisi Sales", "Komisi Tim", "Adjustment", "Total", "Sudah Dibayar",
                                                "Belum Dibayar"],
         "baris": payment, "total": ["Total", "", jml(2), jml(3), jml(4), jml(5), jml(6), jml(7)]},
        {"nama": f"Detail {label}", "kolom": ["SO", "Kode Project", "Nama Project", "Customer", "Jenis", "Penerima", "Sales", "Sales Omzet",
                                               "Kontrak", "DPP", "Grup", "%", "Komisi", "Bulan Omzet", "Tgl Lunas", "Status",
                                               "Approval No", "Dibayar Oleh", "Dibayar Pada"],
         "baris": detail, "total": ["Total"] + [""] * 11 + [sum(float(b[12] or 0) for b in detail)]},
    ], f"komisi-{merk().lower()}-{periode}" + (f"-{penerima.lower()}" if penerima else ""))


def _periode_label(periode):
    return f"{BULAN_ID[int(periode[5:]) - 1][:3].title()} {periode[:4]}"


@app.get("/komisi")
def page_komisi():
    return render_template("komisi.html", active="komisi")


@app.get("/api/komisi/info")
def api_komisi_info():
    aktif = merk() in KOMISI_BRAND
    if aktif:
        _segarkan_komisi()
    periode = [r["periode"] for r in db.query(
        "SELECT DISTINCT periode FROM app_komisi WHERE brand = %s ORDER BY periode DESC", (merk(),))]
    return jsonify(aktif=aktif, periode=periode, bulan=date.today().strftime("%Y-%m"))


SQL_KOMISI = (
    "SELECT k.so_no, k.jenis, k.penerima, k.periode, k.project_code, k.project_name, k.customer, k.sales, k.sales_omzet, "
    "k.kontrak, k.dpp, k.grup, k.pct, k.pct_awal, k.nilai, k.bulan_omzet, k.lunas_date, k.terkunci AS dibayar, "
    "k.dibayar_oleh, DATE_FORMAT(k.dibayar_pada, '%%Y-%%m-%%d %%H:%%i') AS dibayar_pada, kb.kode AS kode_bayar, "
    "kb.approval_no "
    "FROM app_komisi k LEFT JOIN app_komisi_bayar kb ON kb.id = k.bayar_id "
)


def _filter_komisi(a, hanya_sales=False):
    where, params = "WHERE k.brand = %s ", [merk()]
    if hanya_sales:
        where += "AND k.jenis = 'INDIVIDU' "
    periode = a.get("periode", "")
    if POLA_PERIODE.match(periode):
        where += "AND k.periode = %s "
        params.append(periode)
    status = a.get("status", "")
    if status in ("0", "1"):
        where += "AND k.terkunci = %s "
        params.append(int(status))
    jenis = a.get("jenis", "")
    if jenis in ("INDIVIDU", "TIM"):
        where += "AND k.jenis = %s "
        params.append(jenis)
    penerima = a.get("penerima", "").strip()[:30]
    if penerima:
        where += "AND k.penerima = %s "
        params.append(penerima)
    q = a.get("q", "").strip()[:100]
    if q:
        like = f"%{q}%"
        where += ("AND (k.so_no LIKE %s OR k.project_code LIKE %s OR k.project_name LIKE %s OR k.customer LIKE %s "
                  "OR k.penerima LIKE %s OR k.sales LIKE %s OR k.sales_omzet LIKE %s) ")
        params += [like] * 7
    return where, params


@app.get("/api/komisi/summary")
def api_komisi_summary():
    a = request.args
    _segarkan_komisi()
    where, params = _filter_komisi(a, hanya_sales=True)
    try:
        halaman = max(1, int(a.get("halaman", "1")))
    except ValueError:
        halaman = 1
    agg = db.query_one(
        "SELECT COUNT(*) AS n, COALESCE(SUM(k.nilai), 0) AS total, COALESCE(SUM(IF(k.terkunci = 1, k.nilai, 0)), 0) AS dibayar "
        "FROM app_komisi k " + where, params)
    rows = db.query(
        SQL_KOMISI + where + "ORDER BY k.periode DESC, k.lunas_date DESC, k.so_no, k.jenis LIMIT %s OFFSET %s",
        params + [UKURAN_KOMISI, (halaman - 1) * UKURAN_KOMISI],
    )
    return jsonify(rows=rows, total=agg["n"], nilai=agg["total"], dibayar=agg["dibayar"], halaman=halaman, ukuran=UKURAN_KOMISI)


@app.get("/api/komisi/payment")
def api_komisi_payment():
    periode = request.args.get("periode", "")
    if not POLA_PERIODE.match(periode):
        return jsonify(pesan="Pilih bulan terlebih dahulu."), 400
    _segarkan_komisi()
    rows = db.query(
        "SELECT k.penerima, COUNT(DISTINCT k.so_no) AS n_so, "
        "SUM(IF(k.jenis = 'INDIVIDU', k.nilai, 0)) AS individu, SUM(IF(k.jenis = 'TIM', k.nilai, 0)) AS tim, "
        "SUM(k.nilai) AS total, SUM(k.terkunci) AS n_dibayar, COUNT(*) AS n_baris, "
        "SUM(IF(k.terkunci = 1, k.nilai, 0)) AS nilai_dibayar, "
        "SUM(k.jenis = 'INDIVIDU' AND k.sales_omzet IS NOT NULL AND k.sales_omzet <> COALESCE(k.sales, '')) AS n_ganti "
        "FROM app_komisi k WHERE k.brand = %s AND k.periode = %s GROUP BY k.penerima ORDER BY total DESC",
        (merk(), periode),
    )
    sales = [r["penerima"] for r in rows if r["penerima"]]
    ubah = {}
    if sales:
        dari = date(int(periode[:4]), int(periode[5:]), 1)
        sampai = (dari.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)
        for r in db.query(
            "SELECT x.s, COUNT(*) AS n FROM (SELECT nilai_lama AS s FROM app_perubahan WHERE brand = %s AND field = 'sales' "
            "AND tanggal BETWEEN %s AND %s UNION ALL SELECT nilai_baru FROM app_perubahan WHERE brand = %s AND field = 'sales' "
            "AND tanggal BETWEEN %s AND %s) x GROUP BY x.s",
            (merk(), dari, sampai, merk(), dari, sampai),
        ):
            ubah[r["s"]] = int(r["n"])
    adj = _adjust_periode(periode)
    ada = {r["penerima"] for r in rows}
    for p_ in adj:
        if p_ not in ada:
            rows.append({"penerima": p_, "n_so": 0, "individu": 0, "tim": 0, "total": 0, "n_dibayar": 0, "n_baris": 0,
                         "nilai_dibayar": 0, "n_ganti": 0})
    for r in rows:
        r["n_perubahan"] = ubah.get(r["penerima"], 0)
        a = adj.get(r["penerima"], {})
        r["adjust"] = a.get("net", 0)
        r["adjust_belum"] = a.get("belum", 0)
        r["total_akhir"] = float(r["total"] or 0) + r["adjust"]
    rows.sort(key=lambda r: -r["total_akhir"])
    kirim = db.query(
        "SELECT b.kode, b.approval_no, b.status, b.total, b.pot_pph, b.jml_penerima, b.dibuat_oleh, "
        "DATE_FORMAT(b.dibuat_pada, '%%Y-%%m-%%d %%H:%%i') AS pada, "
        "(SELECT GROUP_CONCAT(DISTINCT k.penerima ORDER BY k.penerima SEPARATOR ', ') FROM app_komisi k WHERE k.bayar_id = b.id) AS penerima, "
        "(b.status = 'CEK' OR (b.status = 'PROSES' AND b.dibuat_pada < NOW() - INTERVAL 3 MINUTE)) AS perlu_cek "
        "FROM app_komisi_bayar b WHERE b.brand = %s AND b.periode = %s AND b.status IN ('PROSES', 'CEK', 'TERKIRIM') ORDER BY b.id DESC",
        (merk(), periode),
    )
    return jsonify(periode=periode, rows=rows, kirim=kirim, dingtalk=bool(N8N_KOMISI_URL) and merk() in DINGTALK_BRAND)


@app.get("/api/komisi/payment/detail")
def api_komisi_payment_detail():
    a = request.args
    if not POLA_PERIODE.match(a.get("periode", "")) or not a.get("penerima", "").strip():
        return jsonify(pesan="Data tidak valid."), 400
    where, params = _filter_komisi({"periode": a["periode"], "penerima": a["penerima"]})
    rows = db.query(SQL_KOMISI + where + "ORDER BY k.lunas_date, k.so_no, k.jenis LIMIT 2000", params)
    return jsonify(rows=rows)


KOMISI_MAKS_BAYAR = 500


def _so_pilihan(data):
    if isinstance(data.get("filter"), dict):
        f = {k: str(v) for k, v in data["filter"].items()}
        f["status"] = "0"
        where, params = _filter_komisi(f, hanya_sales=True)
        return [r["so_no"] for r in db.query(
            "SELECT DISTINCT k.so_no FROM app_komisi k " + where + "LIMIT %s", params + [KOMISI_MAKS_BAYAR + 1])]
    return list(dict.fromkeys(
        str(it.get("so_no", ""))[:20] for it in (data.get("items") or [])[:KOMISI_MAKS_BAYAR + 1] if it.get("so_no")))


@app.post("/api/komisi/konfirmasi")
def api_komisi_konfirmasi():
    data = request.get_json(silent=True) or {}
    _segarkan_komisi()
    so = _so_pilihan(data)
    if not so:
        return jsonify(pesan="Tidak ada SO yang belum dibayar."), 400
    if len(so) > KOMISI_MAKS_BAYAR:
        return jsonify(pesan=f"Maksimal {KOMISI_MAKS_BAYAR} SO sekali bayar. Persempit filter."), 400
    rows = db.query(
        SQL_KOMISI + "WHERE k.brand = %s AND k.terkunci = 0 AND k.so_no IN (" + ", ".join(["%s"] * len(so)) + ") "
        "ORDER BY k.lunas_date, k.so_no, k.jenis",
        [merk()] + so,
    )
    if not rows:
        return jsonify(pesan="Semua SO yang dipilih sudah dibayar."), 400
    return jsonify(rows=rows)


def _pct_input(v):
    n = Decimal(str(v).replace(",", "."))
    if not n.is_finite() or n < 0 or n > 100:
        raise ValueError
    return (n / 100).quantize(Decimal("0.000001"))


@app.post("/api/komisi/bayar")
def api_komisi_bayar():
    data = request.get_json(silent=True) or {}
    masuk = data.get("rows") or []
    if not masuk:
        return jsonify(pesan="Tidak ada komisi dipilih."), 400
    if len(masuk) > KOMISI_MAKS_BAYAR * 2:
        return jsonify(pesan=f"Maksimal {KOMISI_MAKS_BAYAR} SO sekali bayar."), 400
    try:
        minta = {(str(x["so_no"])[:20], str(x["jenis"])[:10]): (x.get("penerima"), _pct_input(x["pct"])) for x in masuk}
    except (KeyError, TypeError, ValueError, ArithmeticError):
        return jsonify(pesan="Persen komisi tidak valid."), 400
    oleh = g.user["username"]
    kunci = f"komisi_{merk()}"
    if not (db.query_one("SELECT GET_LOCK(%s, 20) AS ok", (kunci,)) or {}).get("ok"):
        return jsonify(pesan="Sedang diproses, coba lagi sebentar."), 409
    try:
        so = sorted({k[0] for k in minta})
        ada_rows = {(r["so_no"], r["jenis"]): r for r in db.query(
            "SELECT so_no, jenis, penerima, dpp, pct FROM app_komisi WHERE brand = %s AND terkunci = 0 AND so_no IN ("
            + ", ".join(["%s"] * len(so)) + ")",
            [merk()] + so,
        )}
        if set(minta) - set(ada_rows):
            return jsonify(pesan="Sebagian komisi sudah dibayar atau berubah. Buka ulang."), 409
        perintah, ubah = [], []
        total = Decimal(0)
        for k, (penerima, pct) in minta.items():
            r = ada_rows[k]
            if (penerima or None) != r["penerima"] or not r["penerima"]:
                return jsonify(pesan=f"Penerima {k[0]} berubah. Buka ulang."), 409
            nilai = _bulat(Decimal(r["dpp"] or 0) * pct)
            total += nilai
            perintah.append((
                "UPDATE app_komisi SET pct = %s, nilai = %s, terkunci = 1, dibayar_oleh = %s, dibayar_pada = NOW() "
                "WHERE so_no = %s AND jenis = %s AND terkunci = 0",
                (pct, nilai, oleh, k[0], k[1]),
            ))
            perintah.append((
                "INSERT INTO app_komisi_status (so_no, jenis, penerima, dibayar, updated_by) VALUES (%s, %s, %s, 1, %s) "
                "ON DUPLICATE KEY UPDATE dibayar = 1, updated_by = VALUES(updated_by), updated_at = NOW()",
                (k[0], k[1], r["penerima"], oleh),
            ))
            if pct != r["pct"]:
                ubah.append(k)
                perintah.append((
                    "INSERT INTO app_komisi_ubah (brand, so_no, jenis, penerima_lama, pct_lama, nilai_lama, penerima_baru, "
                    "pct_baru, nilai_baru, sumber, oleh) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, 'BAYAR', %s)",
                    (merk(), k[0], k[1], r["penerima"], r["pct"], _bulat(Decimal(r["dpp"] or 0) * Decimal(r["pct"] or 0)),
                     r["penerima"], pct, nilai, oleh),
                ))
        db.transaksi(perintah)
    finally:
        db.query("SELECT RELEASE_LOCK(%s)", (kunci,))
    log.info("Bayar komisi %s: %s SO, %s baris, total %s, %s persen diubah, oleh %s",
             merk(), len(so), len(minta), total, len(ubah), oleh)
    return jsonify(ok=True, jumlah=len(so), total=total)


@app.post("/api/komisi/batal-bayar")
def api_komisi_batal_bayar():
    data = request.get_json(silent=True) or {}
    so = list(dict.fromkeys(str(x)[:20] for x in (data.get("so") or [])[:KOMISI_MAKS_BAYAR] if str(x or "").strip()))
    if not so:
        return jsonify(pesan="Pilih SO terlebih dahulu."), 400
    oleh = g.user["username"]
    kunci = f"komisi_{merk()}"
    if not (db.query_one("SELECT GET_LOCK(%s, 20) AS ok", (kunci,)) or {}).get("ok"):
        return jsonify(pesan="Sedang diproses, coba lagi sebentar."), 409
    try:
        isi = ", ".join(["%s"] * len(so))
        rows = db.query(
            "SELECT so_no, jenis, penerima, bayar_id FROM app_komisi WHERE brand = %s AND terkunci = 1 AND so_no IN (" + isi + ")",
            [merk()] + so)
        if not rows:
            return jsonify(pesan="SO yang dipilih belum dibayar."), 409
        bayar = sorted({r["bayar_id"] for r in rows if r["bayar_id"]})
        perintah = [
            ("UPDATE app_komisi_status s JOIN app_komisi k ON k.so_no = s.so_no AND k.jenis = s.jenis AND k.penerima = s.penerima "
             "SET s.dibayar = 0, s.updated_by = %s WHERE k.brand = %s AND k.terkunci = 1 AND k.so_no IN (" + isi + ")",
             [oleh, merk()] + so),
            ("UPDATE app_komisi SET terkunci = 0, dibayar_oleh = NULL, dibayar_pada = NULL, bayar_id = NULL "
             "WHERE brand = %s AND terkunci = 1 AND so_no IN (" + isi + ")", [merk()] + so),
        ]
        for b in bayar:
            perintah.append((
                "UPDATE app_komisi_bayar SET status = 'BATAL', pesan = %s, selesai_pada = NOW() "
                "WHERE id = %s AND NOT EXISTS (SELECT 1 FROM app_komisi WHERE bayar_id = %s)",
                (f"Semua SO dibatalkan oleh {oleh}", b, b)))
            for kolom_b in ("bayar_dari_id", "bayar_ke_id"):
                perintah.append((
                    f"UPDATE app_komisi_adjust SET {kolom_b} = NULL WHERE {kolom_b} = %s "
                    "AND EXISTS (SELECT 1 FROM app_komisi_bayar WHERE id = %s AND status = 'BATAL')",
                    (b, b)))
        db.transaksi(perintah)
    finally:
        db.query("SELECT RELEASE_LOCK(%s)", (kunci,))
    log.info("Batal bayar komisi %s: %s SO, %s baris, pengajuan %s, oleh %s", merk(), len({r['so_no'] for r in rows}), len(rows), bayar, oleh)
    return jsonify(ok=True, jumlah=len({r["so_no"] for r in rows}))


def _adjust_periode(periode):
    hasil = {}
    for a in db.query(
        "SELECT dari, ke, nilai, bayar_dari_id, bayar_ke_id FROM app_komisi_adjust WHERE brand = %s AND periode = %s",
        (merk(), periode),
    ):
        n = float(a["nilai"] or 0)
        for p_, tanda, lunas in ((a["dari"], -1, a["bayar_dari_id"]), (a["ke"], 1, a["bayar_ke_id"])):
            x = hasil.setdefault(p_, {"net": 0.0, "belum": 0.0})
            x["net"] += tanda * n
            if not lunas:
                x["belum"] += tanda * n
    return hasil


@app.get("/api/komisi/adjust")
def api_komisi_adjust():
    periode = request.args.get("periode", "")
    if not POLA_PERIODE.match(periode):
        return jsonify(pesan="Pilih bulan terlebih dahulu."), 400
    rows = db.query(
        "SELECT id, dari, ke, nilai, catatan, dibuat_oleh, DATE_FORMAT(dibuat_pada, '%%Y-%%m-%%d %%H:%%i') AS pada, "
        "(bayar_dari_id IS NOT NULL OR bayar_ke_id IS NOT NULL) AS terkunci "
        "FROM app_komisi_adjust WHERE brand = %s AND periode = %s ORDER BY id DESC",
        (merk(), periode),
    )
    penerima = [r["penerima"] for r in db.query(
        "SELECT DISTINCT penerima FROM app_komisi WHERE brand = %s AND periode = %s AND penerima IS NOT NULL ORDER BY penerima",
        (merk(), periode))]
    sales = [r["s"] for r in db.query(
        "SELECT DISTINCT sales_dim5 AS s FROM bc_sales_header WHERE brand = %s AND sales_dim5 IS NOT NULL AND sales_dim5 <> '' "
        "ORDER BY sales_dim5", (merk(),))]
    return jsonify(rows=rows, penerima=penerima, sales=sales)


@app.post("/api/komisi/adjust")
def api_komisi_adjust_simpan():
    data = request.get_json(silent=True) or {}
    periode = str(data.get("periode", ""))
    dari = str(data.get("dari") or "").strip()[:30]
    ke = str(data.get("ke") or "").strip()[:30]
    catatan = str(data.get("catatan") or "").strip()[:200]
    if not POLA_PERIODE.match(periode) or not dari or not ke:
        return jsonify(pesan="Pilih sales asal dan tujuan."), 400
    if dari == ke:
        return jsonify(pesan="Sales asal dan tujuan harus berbeda."), 400
    try:
        nilai = Decimal(str(data.get("nilai")))
    except (ArithmeticError, ValueError):
        return jsonify(pesan="Nilai tidak valid."), 400
    if not nilai.is_finite() or nilai <= 0 or nilai != nilai.to_integral_value() or nilai >= Decimal("1e12"):
        return jsonify(pesan="Nilai harus angka bulat lebih dari 0."), 400
    punya = db.query_one(
        "SELECT SUM(nilai) AS n FROM app_komisi WHERE brand = %s AND periode = %s AND penerima = %s", (merk(), periode, dari))
    if not punya or punya["n"] is None:
        return jsonify(pesan=f"{dari} tidak punya komisi di bulan ini."), 400
    sisa = float(punya["n"]) + _adjust_periode(periode).get(dari, {}).get("net", 0)
    if float(nilai) > sisa:
        return jsonify(pesan=f"Nilai melebihi komisi {dari} ({sisa:,.0f}).".replace(",", ".")), 400
    ada_ke = db.query_one(
        "SELECT 1 AS ada FROM bc_sales_header WHERE brand = %s AND sales_dim5 = %s LIMIT 1", (merk(), ke)
    ) or db.query_one("SELECT 1 AS ada FROM app_komisi WHERE brand = %s AND penerima = %s LIMIT 1", (merk(), ke))
    if not ada_ke:
        return jsonify(pesan="Sales tujuan tidak dikenal."), 400
    db.query(
        "INSERT INTO app_komisi_adjust (brand, periode, dari, ke, nilai, catatan, dibuat_oleh) VALUES (%s, %s, %s, %s, %s, %s, %s)",
        (merk(), periode, dari, ke, int(nilai), catatan or None, g.user["username"]),
    )
    log.info("Adjustment komisi %s %s: %s -> %s %s oleh %s", merk(), periode, dari, ke, int(nilai), g.user["username"])
    return jsonify(ok=True)


@app.post("/api/komisi/adjust/hapus")
def api_komisi_adjust_hapus():
    data = request.get_json(silent=True) or {}
    try:
        aid = int(data.get("id"))
    except (TypeError, ValueError):
        return jsonify(pesan="Data tidak valid."), 400
    a = db.query_one(
        "SELECT id, dari, ke, nilai, bayar_dari_id, bayar_ke_id FROM app_komisi_adjust WHERE id = %s AND brand = %s", (aid, merk()))
    if not a:
        return jsonify(pesan="Adjustment tidak ditemukan."), 404
    if a["bayar_dari_id"] or a["bayar_ke_id"]:
        return jsonify(pesan="Adjustment sudah ikut dibayar, tidak bisa dihapus."), 409
    db.query("DELETE FROM app_komisi_adjust WHERE id = %s AND bayar_dari_id IS NULL AND bayar_ke_id IS NULL", (aid,))
    log.info("Adjustment komisi %s dihapus (%s -> %s %s) oleh %s", aid, a["dari"], a["ke"], a["nilai"], g.user["username"])
    return jsonify(ok=True)


DINGTALK_BRAND = {"AST": {"divisi": "Astral", "proyek": "Astral Finish Good"}}
DINGTALK_JENIS = "Jaspen"
DINGTALK_MAKS_BARIS = 100
POLA_KUNCI_DT = re.compile(r"^(INDIVIDU|TIM|ADJ)\|[^|]{1,30}\|[^|]{0,30}$")
POLA_TOKEN_DT = re.compile(r"^[A-Za-z0-9-]{8,40}$")


def _periode_teks(periode):
    y, m = int(periode[:4]), int(periode[5:])
    akhir = (date(y, m, 28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)
    bulan = BULAN_ID[m - 1].title()
    return f"01 {bulan} {y} sd {akhir.day:02d} {bulan} {y}"


def _nama_dt(nama, panggil):
    n = str(panggil.get(nama) or nama or "").strip()
    return n.title() if n.isupper() else n


def _draf_dingtalk(periode, penerima):
    cfg = DINGTALK_BRAND[merk()]
    grup = db.query(
        "SELECT penerima, jenis, COALESCE(sales, '') AS sales, COUNT(*) AS n_so, SUM(nilai) AS nilai FROM app_komisi "
        "WHERE brand = %s AND periode = %s AND terkunci = 0 AND penerima IN (" + ", ".join(["%s"] * len(penerima)) + ") "
        "GROUP BY penerima, jenis, sales",
        [merk(), periode] + penerima,
    )
    panggil = {r["sales_dim5"]: r["nama_panggilan"] for r in db.query(
        "SELECT sales_dim5, nama_panggilan FROM komisi_anggota WHERE tahun = %s AND sales_dim5 IS NOT NULL ORDER BY id DESC",
        (int(periode[:4]),))}
    manager = {r["m"] for r in db.query("SELECT DISTINCT manager_dim5 AS m FROM komisi_tim_anggota")}
    teks_periode = _periode_teks(periode)
    ket = f"Komisi {cfg['proyek']} Periode {teks_periode}"
    urut = {p: i for i, p in enumerate(penerima)}
    baris = []
    for r in sorted(grup, key=lambda x: (urut.get(x["penerima"], len(urut)), x["jenis"] == "INDIVIDU", x["sales"])):
        nama = _nama_dt(r["penerima"], panggil)
        if r["jenis"] == "TIM":
            proyek = f"{cfg['proyek']} Komisi Tim ({_nama_dt(r['sales'], panggil)})"
        elif r["penerima"] in manager:
            proyek = f"{cfg['proyek']} Komisi Tim ({nama}) Pribadi"
        else:
            proyek = cfg["proyek"]
        baris.append({
            "kunci": f"{r['jenis']}|{r['penerima']}|{r['sales']}", "proyek": proyek, "penerima": nama,
            "nilai": int(r["nilai"] or 0), "ket": ket, "n_so": int(r["n_so"]),
        })
    adj = _adjust_periode(periode)
    for p_ in penerima:
        d = round(adj.get(p_, {}).get("belum", 0))
        if not d:
            continue
        idx = [i for i, b in enumerate(baris) if b["kunci"].split("|")[1] == p_]
        pilih = next((i for i in idx if baris[i]["kunci"].startswith("INDIVIDU|")), idx[-1] if idx else None)
        if pilih is not None:
            baris[pilih]["nilai"] += d
            baris[pilih]["adj"] = d
            baris[pilih]["kunci_adj"] = p_
        else:
            posisi = max([i for i, b in enumerate(baris) if urut.get(b["kunci"].split("|")[1], 0) <= urut.get(p_, 0)], default=-1) + 1
            baris.insert(posisi, {"kunci": f"ADJ|{p_}|", "proyek": f"{cfg['proyek']} Adjustment Komisi",
                                  "penerima": _nama_dt(p_, panggil), "nilai": d, "ket": ket, "n_so": 0, "adj": d})
    return {"jenis": DINGTALK_JENIS, "divisi": cfg["divisi"], "periode_teks": teks_periode, "proyek": cfg["proyek"], "ket": ket,
            "baris": baris}


def _penerima_arg(data):
    masuk = data.get("penerima")
    if not isinstance(masuk, list):
        return []
    return list(dict.fromkeys(str(p).strip()[:30] for p in masuk[:200] if str(p or "").strip()))


@app.post("/api/komisi/dingtalk/draf")
def api_komisi_dingtalk_draf():
    data = request.get_json(silent=True) or {}
    periode = str(data.get("periode", ""))
    penerima = _penerima_arg(data)
    if merk() not in DINGTALK_BRAND:
        return jsonify(pesan="Brand ini belum bisa kirim ke DingTalk."), 400
    if not N8N_KOMISI_URL:
        return jsonify(pesan="Kirim ke DingTalk belum diaktifkan."), 400
    if not POLA_PERIODE.match(periode) or not penerima:
        return jsonify(pesan="Pilih sales terlebih dahulu."), 400
    draf = _draf_dingtalk(periode, penerima)
    if not draf["baris"]:
        return jsonify(pesan="Semua komisi sales yang dipilih sudah dibayar."), 400
    return jsonify(draf)


def _baris_dingtalk(masuk):
    if not isinstance(masuk, list) or not masuk:
        raise ValueError("Isi minimal satu baris.")
    if len(masuk) > DINGTALK_MAKS_BARIS:
        raise ValueError(f"Maksimal {DINGTALK_MAKS_BARIS} baris.")
    hasil = []
    for x in masuk:
        if not isinstance(x, dict):
            raise ValueError("Data tidak valid.")
        proyek = str(x.get("proyek") or "").strip()[:200]
        penerima = str(x.get("penerima") or "").strip()[:100]
        if not proyek or not penerima:
            raise ValueError("Proyek dan Penerima wajib diisi.")
        try:
            nilai = Decimal(str(x.get("nilai")))
        except (ArithmeticError, ValueError):
            raise ValueError("Nilai tidak valid.")
        if not nilai.is_finite() or nilai <= 0 or nilai != nilai.to_integral_value() or nilai >= Decimal("1e13"):
            raise ValueError("Nilai harus angka bulat lebih dari 0.")
        kunci = str(x.get("kunci") or "")[:80]
        if kunci and not POLA_KUNCI_DT.match(kunci):
            raise ValueError("Data tidak valid.")
        hasil.append({"kunci": kunci, "proyek": proyek, "penerima": penerima, "nilai": int(nilai),
                      "ket": str(x.get("ket") or "").strip()[:200]})
    return hasil


def _kirim_dingtalk(isi):
    req = urlrequest.Request(
        N8N_KOMISI_URL,
        data=json.dumps(isi, default=str).encode(),
        headers={"Content-Type": "application/json", "Accept": "application/json", "User-Agent": "DashboardProject/1.0",
                 "X-Dashboard-Token": N8N_KOMISI_TOKEN},
        method="POST",
    )
    try:
        with urlrequest.urlopen(req, timeout=60) as r:
            data = json.loads(r.read() or b"{}")
    except urlerror.HTTPError as e:
        mentah = e.read() or b""
        log.warning("n8n komisi HTTP %s: %s", e.code, mentah[:300].decode(errors="replace"))
        if e.code in (502, 503, 504, 524):
            return "CEK", None
        try:
            data = json.loads(mentah or b"{}")
        except ValueError:
            data = {}
        pesan = data.get("pesan") if isinstance(data, dict) else None
        return "GAGAL", pesan or {
            401: "Token n8n tidak cocok.", 403: "Token n8n tidak cocok.",
            404: "Workflow n8n Komisi ke DingTalk belum aktif.",
        }.get(e.code, "Form DingTalk gagal dibuat. Coba lagi.")
    except urlerror.URLError as e:
        log.warning("n8n komisi gagal: %s", e.reason)
        if isinstance(e.reason, TimeoutError):
            return "CEK", None
        return "GAGAL", "Server n8n tidak merespons. Coba lagi."
    except TimeoutError:
        log.warning("n8n komisi timeout")
        return "CEK", None
    except Exception as e:
        log.warning("n8n komisi balasan tidak dikenal: %s", e)
        return "CEK", None
    if isinstance(data, dict) and data.get("ok") and data.get("instance_id"):
        return "OK", data
    log.warning("n8n komisi menolak: %s", str(data)[:300])
    pesan = data.get("pesan") if isinstance(data, dict) else None
    return "GAGAL", pesan or "Form DingTalk gagal dibuat. Coba lagi."


def _lepas_bayar(kode, oleh, status, pesan):
    db.transaksi([
        ("UPDATE app_komisi_status s JOIN app_komisi k ON k.so_no = s.so_no AND k.jenis = s.jenis AND k.penerima = s.penerima "
         "JOIN app_komisi_bayar b ON b.id = k.bayar_id SET s.dibayar = 0, s.updated_by = %s WHERE b.kode = %s",
         (oleh, kode)),
        ("UPDATE app_komisi k JOIN app_komisi_bayar b ON b.id = k.bayar_id "
         "SET k.terkunci = 0, k.dibayar_oleh = NULL, k.dibayar_pada = NULL, k.bayar_id = NULL WHERE b.kode = %s",
         (kode,)),
        ("UPDATE app_komisi_adjust a JOIN app_komisi_bayar b ON b.id = a.bayar_dari_id SET a.bayar_dari_id = NULL WHERE b.kode = %s",
         (kode,)),
        ("UPDATE app_komisi_adjust a JOIN app_komisi_bayar b ON b.id = a.bayar_ke_id SET a.bayar_ke_id = NULL WHERE b.kode = %s",
         (kode,)),
        ("UPDATE app_komisi_bayar SET status = %s, pesan = %s, selesai_pada = NOW() WHERE kode = %s",
         (status, (pesan or "")[:300], kode)),
    ])


@app.post("/api/komisi/dingtalk")
def api_komisi_dingtalk():
    data = request.get_json(silent=True) or {}
    periode = str(data.get("periode", ""))
    token = str(data.get("token", ""))
    if merk() not in DINGTALK_BRAND:
        return jsonify(pesan="Brand ini belum bisa kirim ke DingTalk."), 400
    if not N8N_KOMISI_URL:
        return jsonify(pesan="Kirim ke DingTalk belum diaktifkan."), 400
    if not POLA_PERIODE.match(periode) or not POLA_TOKEN_DT.match(token):
        return jsonify(pesan="Data tidak valid. Buka ulang."), 400
    try:
        baris = _baris_dingtalk(data.get("baris"))
    except ValueError as e:
        return jsonify(pesan=str(e)), 400
    teks_periode = str(data.get("periode_teks") or "").strip()[:60] or _periode_teks(periode)
    notes = str(data.get("notes") or "").strip()[:300]
    try:
        pot_pph = Decimal(str(data.get("pot_pph") or 0))
    except (ArithmeticError, ValueError):
        return jsonify(pesan="Pot. PPh tidak valid."), 400
    if not pot_pph.is_finite() or pot_pph < 0 or pot_pph != pot_pph.to_integral_value():
        return jsonify(pesan="Pot. PPh harus angka bulat."), 400
    pot_pph = int(pot_pph)
    cfg = DINGTALK_BRAND[merk()]
    oleh = g.user["username"]
    kunci_semua = [b["kunci"] for b in baris if b["kunci"]]
    kunci = [k for k in kunci_semua if not k.startswith("ADJ|")]
    if len(set(kunci_semua)) != len(kunci_semua):
        return jsonify(pesan="Ada baris komisi yang dobel."), 400
    total = sum(b["nilai"] for b in baris)
    if pot_pph > total:
        return jsonify(pesan="Pot. PPh lebih besar dari total."), 400
    kunci_lock = f"komisi_{merk()}"
    if not (db.query_one("SELECT GET_LOCK(%s, 20) AS ok", (kunci_lock,)) or {}).get("ok"):
        return jsonify(pesan="Sedang diproses, coba lagi sebentar."), 409
    try:
        if db.query_one("SELECT 1 AS ada FROM app_komisi_bayar WHERE token = %s", (token,)):
            return jsonify(pesan="Pengajuan ini sudah diproses. Muat ulang halaman."), 409
        grup = {}
        if kunci:
            pen = sorted({k.split("|", 2)[1] for k in kunci})
            grup = {f"{r['jenis']}|{r['penerima']}|{r['sales']}": r for r in db.query(
                "SELECT jenis, penerima, COALESCE(sales, '') AS sales, COUNT(*) AS n FROM app_komisi "
                "WHERE brand = %s AND periode = %s AND terkunci = 0 AND penerima IN (" + ", ".join(["%s"] * len(pen)) + ") "
                "GROUP BY jenis, penerima, sales",
                [merk(), periode] + pen,
            )}
            if any(k not in grup for k in kunci):
                return jsonify(pesan="Sebagian komisi sudah dibayar atau berubah. Buka ulang."), 409
        n_komisi = sum(int(grup[k]["n"]) for k in kunci)
        pen_adj = sorted({k.split("|", 2)[1] for k in kunci_semua})
        jml_penerima = len(pen_adj) or len({b["penerima"] for b in baris})
        urutan = int((db.query_one(
            "SELECT COUNT(*) AS n FROM app_komisi_bayar WHERE brand = %s AND periode = %s", (merk(), periode)) or {}).get("n") or 0) + 1
        kode = f"KOMISI-{merk()}-{periode}-{urutan:03d}"
        perintah = [(
            "INSERT INTO app_komisi_bayar (kode, token, brand, periode, jenis, divisi, periode_teks, baris, notes, total, "
            "pot_pph, n_komisi, jml_penerima, status, dibuat_oleh) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 'PROSES', %s)",
            (kode, token, merk(), periode, DINGTALK_JENIS, cfg["divisi"], teks_periode, json.dumps(baris), notes, total, pot_pph,
             n_komisi, jml_penerima, oleh),
        )]
        for k in kunci:
            jenis, penerima, sales = k.split("|", 2)
            perintah.append((
                "UPDATE app_komisi SET terkunci = 1, dibayar_oleh = %s, dibayar_pada = NOW(), "
                "bayar_id = (SELECT id FROM app_komisi_bayar WHERE kode = %s) "
                "WHERE brand = %s AND periode = %s AND terkunci = 0 AND jenis = %s AND penerima = %s AND COALESCE(sales, '') = %s",
                (oleh, kode, merk(), periode, jenis, penerima, sales),
            ))
        if pen_adj:
            isi_pen = ", ".join(["%s"] * len(pen_adj))
            for kolom_p, kolom_b in (("dari", "bayar_dari_id"), ("ke", "bayar_ke_id")):
                perintah.append((
                    f"UPDATE app_komisi_adjust SET {kolom_b} = (SELECT id FROM app_komisi_bayar WHERE kode = %s) "
                    f"WHERE brand = %s AND periode = %s AND {kolom_b} IS NULL AND {kolom_p} IN (" + isi_pen + ")",
                    [kode, merk(), periode] + pen_adj,
                ))
        if kunci:
            perintah.append((
                "INSERT INTO app_komisi_status (so_no, jenis, penerima, dibayar, updated_by) "
                "SELECT k.so_no, k.jenis, k.penerima, 1, %s FROM app_komisi k JOIN app_komisi_bayar b ON b.id = k.bayar_id "
                "WHERE b.kode = %s ON DUPLICATE KEY UPDATE dibayar = 1, updated_by = VALUES(updated_by), updated_at = NOW()",
                (oleh, kode),
            ))
        db.transaksi(perintah)
    finally:
        db.query("SELECT RELEASE_LOCK(%s)", (kunci_lock,))
    manager = {r["m"] for r in db.query("SELECT DISTINCT manager_dim5 AS m FROM komisi_tim_anggota")}
    ada_manager = any(k.split("|", 2)[1] in manager for k in kunci_semua)
    log.info("Komisi DingTalk %s dibuat: %s baris form, %s komisi, total %s, oleh %s", kode, len(baris), n_komisi, total, oleh)
    hasil, balas = _kirim_dingtalk({
        "kode": kode, "brand": merk(), "jenis": DINGTALK_JENIS, "divisi": cfg["divisi"], "periode": teks_periode,
        "baris": [{k: b[k] for k in ("proyek", "penerima", "nilai", "ket")} for b in baris],
        "total": total, "pot_pph": pot_pph, "ada_manager": ada_manager, "grand_total": total - pot_pph, "notes": notes, "oleh": g.user.get("nama") or oleh,
    })
    if hasil == "OK":
        db.query(
            "UPDATE app_komisi_bayar SET status = 'TERKIRIM', instance_id = %s, approval_no = %s, selesai_pada = NOW() WHERE kode = %s",
            (str(balas.get("instance_id"))[:80], str(balas.get("approval_no") or "")[:40] or None, kode))
        log.info("Komisi DingTalk %s terkirim: %s", kode, balas.get("instance_id"))
        return jsonify(ok=True, kode=kode, total=total)
    if hasil == "GAGAL":
        _lepas_bayar(kode, oleh, "GAGAL", balas)
        log.warning("Komisi DingTalk %s gagal: %s", kode, balas)
        return jsonify(pesan=balas), 422
    db.query("UPDATE app_komisi_bayar SET status = 'CEK' WHERE kode = %s", (kode,))
    log.warning("Komisi DingTalk %s belum ada balasan, status CEK", kode)
    return jsonify(ok=False, cek=True, kode=kode,
                   pesan="Belum ada balasan dari DingTalk. Cek DingTalk dulu, lalu konfirmasi di halaman Payment."), 202


@app.post("/api/komisi/dingtalk/cek")
def api_komisi_dingtalk_cek():
    data = request.get_json(silent=True) or {}
    kode = str(data.get("kode", ""))[:30]
    aksi = data.get("aksi")
    if aksi not in ("masuk", "batal"):
        return jsonify(pesan="Data tidak valid."), 400
    b = db.query_one(
        "SELECT kode FROM app_komisi_bayar WHERE kode = %s AND brand = %s "
        "AND (status = 'CEK' OR (status = 'PROSES' AND dibuat_pada < NOW() - INTERVAL 3 MINUTE))",
        (kode, merk()))
    if not b:
        return jsonify(pesan="Pengajuan sudah tidak perlu dicek. Muat ulang halaman."), 409
    oleh = g.user["username"]
    if aksi == "masuk":
        db.query(
            "UPDATE app_komisi_bayar SET status = 'TERKIRIM', pesan = %s, selesai_pada = NOW() WHERE kode = %s",
            (f"Dikonfirmasi manual oleh {oleh}", kode))
    else:
        _lepas_bayar(kode, oleh, "BATAL", f"Dibatalkan oleh {oleh}")
    log.info("Komisi DingTalk %s dicek: %s oleh %s", kode, aksi, oleh)
    return jsonify(ok=True)


def _closing_omzet(bulan):
    return db.query_one(
        "SELECT bulan, jumlah_sales, total, closed_by, DATE_FORMAT(closed_at, '%%Y-%%m-%%d %%H:%%i') AS closed_at "
        "FROM app_omzet_closing WHERE brand = %s AND bulan = %s",
        (merk(), bulan),
    )


def _achieve(aturan, nama, bulan, omzet):
    k = aturan.kunci.get((bulan, "SALES", nama))
    if k is not None:
        return bool(k["achieve"])
    g_ = aturan.grup.get((int(bulan[:4]), nama))
    return bool(g_) and g_["aturan"] != "FLAT" and omzet >= g_["batas_omzet"]


@app.get("/api/omzet/akumulasi")
def api_omzet_akumulasi():
    try:
        tahun = int(request.args.get("tahun", date.today().year))
    except ValueError:
        tahun = date.today().year
    if not 2000 <= tahun <= 2100:
        return jsonify(pesan="Tahun tidak valid."), 400
    sales = _sales_arg(request.args)
    if grup_merk() == "RSD":
        per = {}
        for r in db.query(
            "SELECT o.sales, DATE_FORMAT(o.tanggal, '%%Y-%%m') AS bulan, SUM(o.nilai) AS omzet FROM " + OMZET_RSD +
            "WHERE o.brand IN %s AND o.tanggal BETWEEN %s AND %s" + _saring("o", BRAND_OMZET)
            + (" AND o.sales = %s" if sales else "") + " GROUP BY o.sales, bulan ORDER BY bulan",
            [merk_in(), date(tahun, 1, 1), date(tahun, 12, 31)] + ([sales] if sales else []),
        ):
            per.setdefault(r["sales"], []).append({"bulan": r["bulan"], "omzet": r["omzet"], "achieve": False})
        rows = [{"sales": s, "grup": None, "batas_omzet": None, "manager": False, "total": sum(x["omzet"] for x in b), "bulan": b}
                for s, b in per.items()]
        rows.sort(key=lambda r: -r["total"])
        return jsonify(tahun=tahun, rows=rows, tutup={}, aktif=False, bulan_ini=date.today().strftime("%Y-%m"))
    aturan = _AturanKomisi([f"{tahun}-{m:02d}" for m in range(1, 13)])
    tutup = {r["bulan"]: {"oleh": r["closed_by"], "pada": r["pada"]} for r in db.query(
        "SELECT bulan, closed_by, DATE_FORMAT(closed_at, '%%Y-%%m-%%d') AS pada FROM app_omzet_closing "
        "WHERE brand = %s AND bulan LIKE %s ORDER BY bulan", (merk(), f"{tahun}-%"))}
    omzet_sales = dict(aturan.omzet)
    lain = merk_in()[1:] if grup_merk() == "MAX" else ()
    if lain:
        for r in db.query(
            "SELECT sales, bulan, SUM(omzet) AS omzet FROM v_omzet_sales WHERE brand IN %s AND bulan LIKE %s GROUP BY sales, bulan",
            (lain, f"{tahun}-%"),
        ):
            kunci = (r["sales"], r["bulan"])
            omzet_sales[kunci] = omzet_sales.get(kunci, Decimal(0)) + Decimal(r["omzet"] or 0)
    data = {}
    for (nama, bulan), omzet in omzet_sales.items():
        if sales and nama != sales:
            continue
        data.setdefault(nama, {})[bulan] = omzet
    rows = []
    for nama, per_bulan in data.items():
        g_ = aturan.grup.get((tahun, nama)) or {}
        bulan_isi = []
        for m in range(1, 13):
            b = f"{tahun}-{m:02d}"
            om = per_bulan.get(b)
            if om is not None:
                bulan_isi.append({"bulan": b, "omzet": om, "achieve": _achieve(aturan, nama, b, om)})
        rows.append({"sales": nama, "grup": g_.get("kode"), "batas_omzet": g_.get("batas_omzet"),
                     "manager": (tahun, nama) in aturan.grup_tim or nama in aturan.anggota,
                     "total": sum((x["omzet"] for x in bulan_isi), Decimal(0)), "bulan": bulan_isi})
    rows.sort(key=lambda r: -r["total"])
    return jsonify(tahun=tahun, rows=rows, tutup=tutup, aktif=merk() in KOMISI_BRAND, bulan_ini=date.today().strftime("%Y-%m"))


def _closing_omzet_terakhir():
    return db.query_one(
        "SELECT bulan, closed_by, DATE_FORMAT(closed_at, '%%Y-%%m-%%d %%H:%%i') AS closed_at FROM app_omzet_closing "
        "WHERE brand = %s ORDER BY bulan DESC LIMIT 1",
        (merk(),),
    )


def _bulan_buka_omzet():
    t = _closing_omzet_terakhir()
    return (_bulan_geser(t["bulan"], 1) if t else _bulan_geser(date.today().strftime("%Y-%m"), -1)), t


@app.get("/api/omzet/closing")
def api_omzet_closing_info():
    aktif = merk() in KOMISI_BRAND
    buka, t = _bulan_buka_omzet()
    return jsonify(aktif=aktif, bulan=buka, bisa=aktif and _bulan_lalu_saja(buka), terakhir=t)


@app.post("/api/omzet/closing")
def api_omzet_closing():
    if merk() not in KOMISI_BRAND:
        return jsonify(pesan="Brand ini belum punya aturan komisi."), 400
    bulan = str((request.get_json(silent=True) or {}).get("bulan", ""))
    buka, _ = _bulan_buka_omzet()
    if bulan != buka or not _bulan_lalu_saja(bulan):
        return jsonify(pesan="Bulan closing tidak sesuai. Muat ulang halaman."), 409
    if _closing_omzet(bulan):
        return jsonify(pesan="Bulan ini sudah closing."), 409
    aturan = _AturanKomisi([bulan])
    tahun = int(bulan[:4])
    isi = []
    for (nama, b), omzet in aturan.omzet.items():
        if b != bulan:
            continue
        g_ = aturan.grup.get((tahun, nama))
        if not g_:
            continue
        flat = g_["aturan"] == "FLAT"
        capai = not flat and omzet >= g_["batas_omzet"]
        pct = g_["persen_flat"] if flat else (g_["persen_atas"] if capai else g_["persen_bawah"])
        isi.append((merk(), bulan, "SALES", nama, g_["kode"], g_["aturan"], g_["batas_omzet"], omzet, pct, int(capai)))
    for (th, manager), g_ in aturan.grup_tim.items():
        if th != tahun:
            continue
        omzet = aturan.omzet_tim(manager, bulan)
        capai = omzet >= g_["batas_omzet"]
        isi.append((merk(), bulan, "TIM", manager, g_["kode"], "TIM", g_["batas_omzet"], omzet,
                    g_["persen_atas"] if capai else g_["persen_bawah"], int(capai)))
    total = sum((om for (nama, b), om in aturan.omzet.items() if b == bulan), Decimal(0))
    oleh = g.user["username"]
    perintah = [(
        "INSERT INTO app_omzet_kunci (brand, bulan, jenis, nama, grup, aturan, batas, omzet, pct, achieve) "
        "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)", x) for x in isi]
    perintah.append((
        "INSERT INTO app_omzet_closing (brand, bulan, jumlah_sales, total, closed_by) VALUES (%s, %s, %s, %s, %s)",
        (merk(), bulan, sum(1 for x in isi if x[2] == "SALES"), total, oleh),
    ))
    perintah.append(("DELETE FROM app_sync_cursor WHERE entity = 'komisi_segar' AND brand = %s", (merk(),)))
    db.transaksi(perintah)
    log.info("Closing omzet %s %s oleh %s: %s sales, %s tim, total %s", merk(), bulan, oleh,
             sum(1 for x in isi if x[2] == "SALES"), sum(1 for x in isi if x[2] == "TIM"), total)
    return jsonify(ok=True)


@app.post("/api/omzet/closing/batal")
def api_omzet_closing_batal():
    bulan = str((request.get_json(silent=True) or {}).get("bulan", ""))
    t = _closing_omzet_terakhir()
    if not t or t["bulan"] != bulan:
        return jsonify(pesan="Hanya closing terakhir yang bisa dibuka."), 400
    oleh = g.user["username"]
    db.transaksi([
        ("DELETE FROM app_omzet_kunci WHERE brand = %s AND bulan = %s", (merk(), bulan)),
        ("DELETE FROM app_omzet_closing WHERE brand = %s AND bulan = %s", (merk(), bulan)),
        ("DELETE FROM app_sync_cursor WHERE entity = 'komisi_segar' AND brand = %s", (merk(),)),
    ])
    log.info("Closing omzet %s %s dibuka lagi oleh %s", merk(), bulan, oleh)
    return jsonify(ok=True)



SOFG_BRAND = ("AST", "ASTA", "CAR", "FOR")
SOFG_TTL = 60
SOFG_TGL_GANTI = 21
WIB = timezone(timedelta(hours=7))
SOFG_STATUS = {"belum": "BELUM", "ada": "ADA", "tidak": "TIDAK"}
SOFG_LABEL = {"BELUM": "Belum dicek", "ADA": "Ada", "TIDAK": "Tidak ada"}
POLA_FPPP = re.compile(r"^[A-Za-z][0-9]{7}$")
BATAS_QTY = 0.0001
_CACHE_SOFG = {}
SOFG_STATUS_FPPP = (("Lunas", "BU Astral"), ("Belum Bayar", "Finance AR"), ("Sudah Ditagih", "BU Astral"))
SOFG_LUNAS, SOFG_BELUM_BAYAR, SOFG_DITAGIH = (k for k, _ in SOFG_STATUS_FPPP)
SOFG_URUT_STATUS = (SOFG_BELUM_BAYAR, SOFG_DITAGIH, SOFG_LUNAS)
SOFG_TOLERANSI = 1000
SOFG_KOLOM = "periode_id, kode, status, so, project_code, project_name, customer, n_siap, n_total, qty, username, oleh, waktu"


def _fppp_teks(kode):
    k = str(kode or "").upper()
    merek = FPPP_BRAND.get(k[:1])
    return f"{k[5:8]}/FPPP/{merek}/{k[3:5]}/20{k[1:3]}" if merek and POLA_FPPP.match(k) else str(kode or "")


def _sofg_urut(r):
    return r["kode"][1:], r["kode"][:1], r["brand"]


def _sofg_item(saring=""):
    return (
        "(SELECT l.brand, l.document_no AS so_no, l.item_no AS item, MAX(" + FPPP_KODE + ") AS kode, MAX(l.description) AS nama, "
        "SUM(l.line_amount) AS nilai, MAX(g.tgl_fg) AS tgl_jadi, MAX(l.lebar) AS lebar, MAX(l.tinggi) AS tinggi, MIN(l.line_no) AS urut, SUM(l.quantity) AS pesan, "
        "LEAST(SUM(l.quantity), GREATEST(0, MAX(COALESCE(g.qty_fg, 0)))) AS jadi, "
        "GREATEST(SUM(l.quantity_shipped), MAX(COALESCE(s.qty_ship, 0))) AS kirim, MAX(s.tgl_ship) AS tgl_kirim "
        "FROM bc_sales_line l "
        "LEFT JOIN app_calc_item_fg g ON g.item_no = l.item_no "
        "LEFT JOIN app_calc_ship s ON s.order_no = l.document_no AND s.item_no = l.item_no "
        "WHERE " + FG_COND + " AND " + FPPP_KODE + " REGEXP '^[A-Za-z][0-9]{7}$' AND l.line_amount > 0 " + saring
        + "GROUP BY l.brand, l.document_no, l.item_no) x "
    )


SQL_SOFG_KODE = "AND (l.fppp_no = %s OR (l.fppp_no IS NULL AND l.item_no LIKE %s)) "


def _sofg_rekap(brand, saring="", params=(), akhir=""):
    return db.query(
        "SELECT x.brand, UPPER(x.kode) AS kode, GROUP_CONCAT(DISTINCT x.so_no ORDER BY x.so_no SEPARATOR ', ') AS so, "
        "MAX(h.project_code) AS project_code, MAX(h.project_name) AS project_name, MAX(h.sell_to_customer_name) AS customer, "
        "SUM(h.missing_in_bc_since IS NULL) AS n_total, "
        "SUM(h.missing_in_bc_since IS NULL AND x.jadi - x.kirim > %s) AS n_siap, "
        "SUM(IF(h.missing_in_bc_since IS NULL, GREATEST(0, x.jadi - x.kirim), 0)) AS qty, "
        "SUM(x.pesan) AS pesan, SUM(LEAST(x.kirim, x.pesan)) AS kirim, SUM(x.jadi) AS jadi, MAX(x.tgl_kirim) AS tgl_kirim "
        "FROM " + _sofg_item(saring) + "JOIN bc_sales_header h ON h.no = x.so_no AND h.amount_including_vat <> 0 GROUP BY x.brand, x.kode " + akhir,
        [BATAS_QTY, tuple(brand), *params],
    )


def _sofg_live(brand, segar=False):
    kini = time.monotonic()
    basi = [b for b in brand if segar or b not in _CACHE_SOFG or kini - _CACHE_SOFG[b][0] >= SOFG_TTL]
    if basi:
        data = {b: {} for b in basi}
        for r in _sofg_rekap(basi, akhir="HAVING n_siap > 0"):
            data[r["brand"]][r["kode"]] = r
        for b in basi:
            _CACHE_SOFG[b] = (time.monotonic(), data[b])
        log.info("so fg %s fppp=%s %.0fms", ",".join(basi), sum(len(x) for x in data.values()), (time.monotonic() - kini) * 1000)
    return {b: _CACHE_SOFG[b][1] for b in brand}


def _sofg_rinci(brand, kode=None):
    saring, params = (SQL_SOFG_KODE, [kode, f"{kode}%"]) if kode else ("", [])
    hasil = {}
    for r in db.query(
        "SELECT x.brand, UPPER(x.kode) AS kode, x.so_no, x.item, x.nama, x.pesan, x.jadi - x.kirim AS qty, i.kode_unit, i.kode_opening, "
        "COALESCE(NULLIF(i.lebar, 0), x.lebar) AS lebar, COALESCE(NULLIF(i.tinggi, 0), x.tinggi) AS tinggi "
        "FROM " + _sofg_item(saring) + "JOIN bc_sales_header h ON h.no = x.so_no AND h.amount_including_vat <> 0 AND h.missing_in_bc_since IS NULL "
        "LEFT JOIN bc_item i ON i.no = x.item WHERE x.jadi - x.kirim > %s "
        "ORDER BY x.brand, x.kode, x.so_no, COALESCE(i.kode_opening, 'zzz'), i.kode_unit, x.urut",
        [tuple(brand), *params, BATAS_QTY],
    ):
        hasil.setdefault((r["brand"], r["kode"]), []).append({
            "so": r["so_no"], "item": r["item"], "nama": r["nama"], "unit": r["kode_unit"], "opening": r["kode_opening"],
            "lebar": float(r["lebar"] or 0), "tinggi": float(r["tinggi"] or 0), "qty": float(r["qty"]), "pesan": float(r["pesan"]),
        })
    return hasil


def _sofg_kini():
    return db.query_one("SELECT DATE_FORMAT(NOW(), '%%Y-%%m-%%d %%H:%%i:%%s') AS w", ())["w"]


def _sofg_periode(brand, bulan=None):
    where = "bulan = %s" if bulan else "aktif = %s"
    return {r["brand"]: r for r in db.query(
        "SELECT id, brand, bulan, mulai, selesai, COALESCE(aktif, 0) AS aktif FROM app_so_fg_periode WHERE brand IN %s AND " + where,
        (tuple(brand), bulan or 1))}


def _sofg_baris(r, status="BELUM"):
    status = r.get("status") or status
    dicek = status != "BELUM"
    return {
        "brand": r["brand"], "kode": r["kode"], "no": _fppp_teks(r["kode"]), "so": r["so"], "project_code": r["project_code"],
        "project": r["project_name"] or r["project_code"] or r["customer"] or "", "customer": r["customer"],
        "n_siap": int(r["n_siap"] or 0), "n_total": int(r["n_total"] or 0), "status": status.lower(),
        "oleh": _sofg_oleh(r) if dicek else "", "waktu": r["waktu"].strftime("%Y-%m-%d %H:%M:%S") if dicek else "",
    }


def _sofg_oleh(r):
    return "Anda" if r["username"] == g.user["username"] else r["oleh"] or r["username"]


def _sofg_cek(ps, sejak=None):
    pid = {p["id"]: b for b, p in ps.items()}
    rows = db.query("SELECT " + SOFG_KOLOM + " FROM app_so_fg_hasil WHERE periode_id IN %s"
                    + (" AND waktu >= %s - INTERVAL 5 SECOND" if sejak else ""), (tuple(pid), *([sejak] if sejak else [])))
    for r in rows:
        r["brand"] = pid[r["periode_id"]]
    return rows


def _sofg_hasil(ps, segar=False):
    aktif = [b for b, p in ps.items() if p["aktif"]]
    hasil = {(r["brand"], r["kode"]): r for r in _sofg_cek(ps) if r["status"] != "BELUM" or r["brand"] not in aktif}
    for b, data in _sofg_live(aktif, segar).items():
        for k, r in data.items():
            hasil.setdefault((b, k), r)
    return sorted(hasil.values(), key=_sofg_urut)


def _sofg_temuan(ps):
    pid = {p["id"]: b for b, p in ps.items()}
    return [{
        "id": r["id"], "brand": pid[r["periode_id"]], "kode": r["kode"], "no": r["no_fppp"], "so": r["so"], "project": r["project_name"],
        "aplikator": r["aplikator"], "alasan": r["alasan"], "catatan": r["catatan"] or "", "oleh": _sofg_oleh(r), "waktu": r["waktu"].strftime("%Y-%m-%d %H:%M:%S"),
    } for r in db.query("SELECT * FROM app_so_fg_temuan WHERE periode_id IN %s ORDER BY waktu DESC, id DESC", (tuple(pid),))]


def _sofg_dp(top):
    k = str(top or "").upper().replace(" ", "")
    angka_ = [int(x) for x in re.findall(r"\d+", k)]
    if "DAY" in k:
        return 0.0
    if "FULL" in k or k in ("CBD", "COD"):
        return 1.0
    if len(angka_) > 1 and sum(angka_) == 100:
        return sum(angka_[:-1]) / 100
    return min(100, angka_[0]) / 100 if angka_ else 0.5


def _sofg_nilai_status(nilai, sebelum, so, dp):
    kontrak, bayar = so["kontrak"], so["cash"]
    batas_awal = min(kontrak, sebelum + dp * max(0, kontrak - sebelum))
    batas = min(kontrak, sebelum + nilai + dp * max(0, kontrak - sebelum - nilai))
    if bayar >= batas - SOFG_TOLERANSI:
        return SOFG_LUNAS, 0
    kurang_dp = max(0, dp * kontrak - bayar) * min(1, nilai / kontrak)
    sisa = round(max(0, batas - max(bayar, batas_awal)) + kurang_dp)
    return SOFG_DITAGIH if so["pi"] >= batas - SOFG_TOLERANSI else SOFG_BELUM_BAYAR, sisa


def _sofg_status_fppp(rows):
    kode_so = {(r["brand"], r["kode"]) for r in rows}
    so_list = sorted({x.strip() for r in rows for x in (r["so"] or "").split(",") if x.strip()})
    if not so_list:
        return {}
    posisi = _posisi_kontrak(so_list)
    dp = {}
    for r in db.query("SELECT no, payment_terms_code, amount_including_vat AS nilai FROM bc_sales_header "
                      "WHERE no IN %s AND missing_in_bc_since IS NULL AND amount_including_vat <> 0", (tuple(so_list),)):
        dp[r["no"]] = _sofg_dp(r["payment_terms_code"])
        if posisi[r["no"]]["kontrak"] <= 0:
            posisi[r["no"]]["kontrak"] = float(r["nilai"])
    per_so = {}
    for r in db.query(
        "SELECT x.brand, x.so_no, UPPER(x.kode) AS kode, SUM(x.nilai) AS nilai, MIN(x.jadi >= x.pesan - %s) AS selesai, "
        "MIN(x.kirim >= x.pesan - %s) AS terkirim, MAX(x.tgl_jadi) AS tgl FROM " + _sofg_item("AND l.document_no IN %s ")
        + "GROUP BY x.brand, x.so_no, x.kode",
        [BATAS_QTY, BATAS_QTY, SOFG_BRAND, tuple(so_list)],
    ):
        per_so.setdefault(r["so_no"], []).append({**r, "nilai": float(r["nilai"] or 0), "selesai": bool(r["selesai"])})
    hasil = {}
    for so_no, isi in per_so.items():
        if so_no not in dp:
            continue
        isi.sort(key=lambda f: (not f["selesai"], not f["terkirim"], f["tgl"] or date.max, f["kode"]))
        sebelum = 0
        for f in isi:
            k = (f["brand"], f["kode"])
            if k in kode_so:
                status, nilai = _sofg_nilai_status(f["nilai"], sebelum, posisi[so_no], dp[so_no])
                lama = hasil.get(k)
                if lama:
                    status, nilai = min(status, lama[0], key=SOFG_URUT_STATUS.index), nilai + lama[1]
                hasil[k] = (status, nilai)
            sebelum += f["nilai"]
    return hasil


def _sofg_bulan_kini():
    kini = datetime.now(WIB).date()
    return _bulan_geser(kini.strftime("%Y-%m"), 0 if kini.day >= SOFG_TGL_GANTI else -1)


def _sofg_ganti(brand, lama, bulan):
    perintah = []
    if lama:
        semua = _sofg_hasil({brand: lama}, True)
        status_fppp = _sofg_status_fppp(semua)
        sisa = [r for r in semua if "status" not in r]
        rinci = _sofg_rinci((brand,)) if sisa else {}
        perintah.append(("DELETE FROM app_so_fg_hasil WHERE periode_id = %s AND status = 'BELUM'", (lama["id"],)))
        for i in range(0, len(sisa), 200):
            isi = [_sofg_isi(lama["id"], "BELUM", r, rinci.get((brand, r["kode"]), []), None, None) for r in sisa[i:i + 200]]
            perintah.append((SQL_SOFG_MASUK + ", ".join([NILAI_SOFG] * len(isi)), [v for b in isi for v in b]))
        for status, _ in SOFG_STATUS_FPPP:
            kode = [k for (_, k), v in status_fppp.items() if v[0] == status]
            if kode:
                perintah.append(("UPDATE app_so_fg_hasil SET status_fppp = %s, nilai_tagihan = 0 WHERE periode_id = %s AND kode IN %s",
                                 (status, lama["id"], tuple(kode))))
        perintah += [("UPDATE app_so_fg_hasil SET nilai_tagihan = %s WHERE periode_id = %s AND kode = %s", (v[1], lama["id"], k))
                     for (_, k), v in status_fppp.items() if v[1]]
        perintah.append(("UPDATE app_so_fg_periode SET aktif = NULL, ditutup_oleh = 'otomatis', ditutup_pada = NOW() WHERE id = %s",
                         (lama["id"],)))
    perintah.append((
        "INSERT INTO app_so_fg_periode (brand, bulan, mulai, selesai, aktif, dibuat_oleh) VALUES (%s, %s, %s, %s, 1, 'otomatis') "
        "ON DUPLICATE KEY UPDATE aktif = 1, ditutup_oleh = NULL, ditutup_pada = NULL",
        (brand, bulan, f"{bulan}-{SOFG_TGL_GANTI:02d}", f"{_bulan_geser(bulan, 1)}-{SOFG_TGL_GANTI - 1:02d}"),
    ))
    db.transaksi(perintah)
    log.info("so fg %s ganti periode %s ke %s", brand, lama["bulan"] if lama else "-", bulan)


def _sofg_periode_kini():
    bulan = _sofg_bulan_kini()
    ps = _sofg_periode(SOFG_BRAND)
    if all(b in ps and ps[b]["bulan"] >= bulan for b in SOFG_BRAND):
        return ps
    if db.query_one("SELECT GET_LOCK('so_fg_periode', 30) AS k")["k"] != 1:
        raise RuntimeError("so fg: kunci periode tidak didapat")
    try:
        ps = _sofg_periode(SOFG_BRAND)
        for b in SOFG_BRAND:
            if b not in ps or ps[b]["bulan"] < bulan:
                _sofg_ganti(b, ps.get(b), bulan)
    finally:
        db.query("SELECT RELEASE_LOCK('so_fg_periode')")
    return _sofg_periode(SOFG_BRAND)


def _sofg_alasan(r):
    if not int(r["n_total"] or 0):
        return "SO dihapus di BC"
    pesan, kirim, jadi = float(r["pesan"] or 0), float(r["kirim"] or 0), float(r["jadi"] or 0)
    if kirim >= pesan - BATAS_QTY:
        t = r["tgl_kirim"]
        return f"Sudah terkirim {t.day} {BULAN_ID[t.month - 1].title()[:3]} {t.year}" if t else "Sudah terkirim"
    if kirim > BATAS_QTY:
        return f"Terkirim {kirim:g} dari {pesan:g}, sisanya belum finish"
    return "Belum finish" if jadi <= BATAS_QTY else "Ada di list"


def _sofg_boleh():
    return () if g.user["peran"] == "SALES" else tuple(b for b in SOFG_BRAND if b in akses_brand())


def _sofg_brand():
    boleh = _sofg_boleh()
    minta = request.args.get("brand", "")
    minta = minta.split(",") if minta else merk_in()
    return tuple(b for b in boleh if b in minta) or boleh[:1]


def _sofg_api(f):
    @wraps(f)
    def jalan(*a, **k):
        if not _sofg_boleh():
            return jsonify(pesan="Anda tidak punya akses untuk halaman ini."), 403
        return f(*a, **k)
    return jalan


def _sofg_aktif(data):
    if data.get("brand") not in _sofg_boleh():
        return None, (jsonify(pesan="Anda tidak punya akses ke brand ini."), 403)
    p = _sofg_periode_kini()[data["brand"]]
    if str(data.get("periode")) != p["bulan"]:
        return None, (jsonify(pesan="Periode SO sudah berganti."), 409)
    return p, None


@app.get("/so-fg")
def page_so_fg():
    if not _sofg_boleh() or grup_merk() != "AST":
        return redirect("/")
    return render_template("so_fg.html", active="so_fg")


@app.get("/api/so-fg")
@_sofg_api
def api_so_fg():
    aktif = _sofg_periode_kini()
    brand = _sofg_brand()
    aktif = {b: aktif[b] for b in brand}
    kini = _sofg_kini()
    ps = _sofg_periode(brand, request.args["periode"]) if request.args.get("periode") else {}
    ps = ps or aktif
    rows = _sofg_hasil(ps)
    daftar = {}
    for d in db.query(
        "SELECT p.bulan, p.mulai, p.selesai, COALESCE(p.aktif, 0) AS aktif, COUNT(h.kode) AS total, "
        "COALESCE(SUM(h.status <> 'BELUM'), 0) AS dicek FROM app_so_fg_periode p LEFT JOIN app_so_fg_hasil h ON h.periode_id = p.id "
        "WHERE p.brand IN %s GROUP BY p.id ORDER BY p.bulan DESC", (brand,)):
        x = daftar.setdefault(d["bulan"], {"id": d["bulan"], "bulan": d["bulan"], "mulai": d["mulai"], "selesai": d["selesai"],
                                           "aktif": bool(d["aktif"]), "total": 0, "dicek": 0})
        x["total"] += d["total"]
        x["dicek"] += int(d["dicek"])
    periode = daftar[next(iter(ps.values()))["bulan"]]
    for x in daftar.values():
        if x["aktif"]:
            x["total"] = len(rows) if x is periode else len(_sofg_hasil(aktif))
    return jsonify(periode=periode, daftar=list(daftar.values()), kini=kini, brand=[{"kode": b, "nama": BRANDS[b]["nama"]} for b in brand],
                   rows=[_sofg_baris(r) for r in rows], temuan=_sofg_temuan(ps))


@app.get("/api/so-fg/ubah")
@_sofg_api
def api_so_fg_ubah():
    aktif = _sofg_periode_kini()
    ps = {b: aktif[b] for b in _sofg_brand()}
    if any(p["bulan"] != request.args.get("periode") for p in ps.values()):
        return jsonify(tutup=True)
    sejak = request.args.get("sejak", "")
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}", sejak):
        return jsonify(pesan="Data tidak valid."), 400
    kini = _sofg_kini()
    return jsonify(kini=kini, rows=[_sofg_baris(r) for r in _sofg_cek(ps, sejak)], temuan=_sofg_temuan(ps))


@app.get("/api/so-fg/item")
@_sofg_api
def api_so_fg_item():
    kode = request.args.get("kode", "").strip().upper()
    brand = request.args.get("brand", "")
    if brand not in _sofg_boleh():
        return jsonify(pesan="Anda tidak punya akses ke brand ini."), 403
    p = _sofg_periode((brand,), request.args.get("periode") or "-").get(brand)
    if not p or not POLA_FPPP.match(kode):
        return jsonify(pesan="FPPP tidak ditemukan."), 404
    r = db.query_one("SELECT status, item FROM app_so_fg_hasil WHERE periode_id = %s AND kode = %s", (p["id"], kode))
    if r and (r["status"] != "BELUM" or not p["aktif"]):
        return jsonify(rows=json.loads(r["item"] or "[]"))
    return jsonify(rows=_sofg_rinci((brand,), kode).get((brand, kode), []))


NILAI_SOFG = "(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, NOW())"
SQL_SOFG_MASUK = (
    "INSERT INTO app_so_fg_hasil (periode_id, kode, status, so, project_code, project_name, customer, n_siap, n_total, qty, item, "
    "username, oleh, waktu) VALUES "
)
SQL_SOFG_SIMPAN = (
    SQL_SOFG_MASUK + NILAI_SOFG + " ON DUPLICATE KEY UPDATE status = VALUES(status), so = VALUES(so), project_code = VALUES(project_code), "
    "project_name = VALUES(project_name), customer = VALUES(customer), n_siap = VALUES(n_siap), n_total = VALUES(n_total), "
    "qty = VALUES(qty), item = VALUES(item), username = VALUES(username), oleh = VALUES(oleh), waktu = VALUES(waktu)"
)


def _sofg_isi(pid, status, r, item, username, oleh):
    return (pid, r["kode"], status, (r["so"] or "")[:200], r["project_code"], r["project_name"], r["customer"],
            int(r["n_siap"] or 0), int(r["n_total"] or 0), r["qty"] or 0, json.dumps(item, ensure_ascii=False), username, oleh)


@app.post("/api/so-fg/tandai")
@_sofg_api
def api_so_fg_tandai():
    data = request.get_json(silent=True) or {}
    kode = str(data.get("kode", "")).strip().upper()
    status = SOFG_STATUS.get(data.get("status"))
    if not status or not POLA_FPPP.match(kode):
        return jsonify(pesan="Data tidak valid."), 400
    p, tolak = _sofg_aktif(data)
    if tolak:
        return tolak
    u = g.user
    lama = db.query_one("SELECT status FROM app_so_fg_hasil WHERE periode_id = %s AND kode = %s", (p["id"], kode))
    if status == "BELUM" or (lama and lama["status"] != "BELUM"):
        db.query("UPDATE app_so_fg_hasil SET status = %s, username = %s, oleh = %s, waktu = NOW() WHERE periode_id = %s AND kode = %s",
                 (status, u["username"], u["nama"], p["id"], kode))
    else:
        r = next(iter(_sofg_rekap((p["brand"],), SQL_SOFG_KODE, [kode, f"{kode}%"])), None)
        if not r:
            return jsonify(pesan="FPPP tidak ditemukan."), 404
        db.query(SQL_SOFG_SIMPAN, _sofg_isi(p["id"], status, r, _sofg_rinci((p["brand"],), kode).get((p["brand"], kode), []), u["username"], u["nama"]))
    log.info("so fg %s %s %s %s oleh %s", p["brand"], p["bulan"], kode, status, u["username"])
    return jsonify(ok=True, oleh="" if status == "BELUM" else "Anda", waktu="" if status == "BELUM" else _sofg_kini())


def _sofg_cari(brand, q):
    bagian = [b for b in re.split(r"[\s/]+", q.upper()) if b and b != "FPPP"][:6]
    if not bagian:
        return []
    if re.fullmatch(r"\d{1,3}", bagian[0]):
        saring, params = "AND RIGHT(" + FPPP_KODE + ", 3) = %s ", [bagian[0].zfill(3)]
        sisa = bagian[1:]
    elif POLA_FPPP.match(bagian[0]):
        saring, params, sisa = SQL_SOFG_KODE, [bagian[0], f"{bagian[0]}%"], []
    elif len(q) < 3:
        return []
    else:
        like = f"%{q}%"
        saring = (
            "AND (" + FPPP_KODE + " LIKE %s OR l.document_no IN (SELECT hc.no FROM bc_sales_header hc WHERE hc.brand IN %s "
            "AND (hc.no LIKE %s OR hc.project_code LIKE %s OR hc.project_name LIKE %s OR hc.sell_to_customer_name LIKE %s))) "
        )
        params, sisa = [f"{bagian[0]}%", brand, like, like, like, like], []
    rows = _sofg_rekap(brand, saring, params, "HAVING n_siap = 0")
    for r in rows:
        r["no"] = _fppp_teks(r["kode"])
    rows = [r for r in rows if all(
        any(b == x or (len(x) == 4 and x.endswith(b)) for x in r["no"].split("/")[1:]) if b.isdigit()
        else b in f"{r['no']} {r['so']} {r['project_name']}".upper() for b in sisa)]
    return sorted(rows, key=_sofg_urut, reverse=True)[:6]


@app.get("/api/so-fg/cari")
@_sofg_api
def api_so_fg_cari():
    rows = _sofg_cari(_sofg_brand(), request.args.get("q", "").strip()[:60])
    return jsonify(rows=[{"brand": r["brand"], "kode": r["kode"], "no": r["no"], "so": r["so"], "project": r["project_name"] or r["project_code"] or "",
                          "alasan": _sofg_alasan(r)} for r in rows])


@app.post("/api/so-fg/temuan")
@_sofg_api
def api_so_fg_temuan():
    data = request.get_json(silent=True) or {}
    p, tolak = _sofg_aktif(data)
    if tolak:
        return tolak
    def isi(nama, batas):
        return str(data.get(nama) or "").strip()[:batas] or None

    catatan, project, aplikator, no = isi("catatan", 300), isi("project", 100), isi("aplikator", 100), isi("no", 60)
    if data.get("id"):
        try:
            tid = int(data["id"])
        except (TypeError, ValueError):
            return jsonify(pesan="Data tidak valid."), 400
        lama = db.query_one("SELECT kode FROM app_so_fg_temuan WHERE id = %s AND periode_id = %s", (tid, p["id"]))
        if not lama:
            return jsonify(pesan="Temuan sudah dihapus."), 404
        if lama["kode"]:
            db.query("UPDATE app_so_fg_temuan SET catatan = %s WHERE id = %s", (catatan, tid))
        elif not no:
            return jsonify(pesan="Isi nomor FPPP."), 400
        else:
            db.query("UPDATE app_so_fg_temuan SET no_fppp = %s, project_name = %s, aplikator = %s, catatan = %s WHERE id = %s",
                     (no, project, aplikator, catatan, tid))
        return jsonify(ok=True, id=tid)
    kode = str(data.get("kode") or no or "").strip().upper()
    r = next(iter(_sofg_rekap((p["brand"],), SQL_SOFG_KODE, [kode, f"{kode}%"])), None) if POLA_FPPP.match(kode) else None
    if r and int(r["n_siap"] or 0):
        return jsonify(pesan=f"{_fppp_teks(kode)} ada di list."), 409
    no = _fppp_teks(kode) if r else no
    if not no:
        return jsonify(pesan="Isi nomor FPPP."), 400
    db.query(
        "INSERT INTO app_so_fg_temuan (periode_id, kode, no_fppp, so, project_name, aplikator, alasan, catatan, username, oleh, waktu) "
        "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, NOW()) "
        "ON DUPLICATE KEY UPDATE catatan = COALESCE(VALUES(catatan), catatan), alasan = VALUES(alasan)",
        (p["id"], r["kode"] if r else None, no, (r["so"] or "")[:200] if r else None, r["project_name"] if r else project,
         aplikator, _sofg_alasan(r) if r else None, catatan, g.user["username"], g.user["nama"]),
    )
    tid = (db.query_one("SELECT id FROM app_so_fg_temuan WHERE periode_id = %s AND kode = %s", (p["id"], r["kode"])) if r
           else db.query_one("SELECT LAST_INSERT_ID() AS id"))["id"]
    log.info("so fg %s %s temuan %s oleh %s", p["brand"], p["bulan"], no, g.user["username"])
    return jsonify(ok=True, id=tid)


@app.post("/api/so-fg/temuan/hapus")
@_sofg_api
def api_so_fg_temuan_hapus():
    data = request.get_json(silent=True) or {}
    p, tolak = _sofg_aktif(data)
    if tolak:
        return tolak
    try:
        tid = int(data.get("id"))
    except (TypeError, ValueError):
        return jsonify(pesan="Data tidak valid."), 400
    db.query("DELETE FROM app_so_fg_temuan WHERE id = %s AND periode_id = %s", (tid, p["id"]))
    log.info("so fg %s %s temuan %s dihapus oleh %s", p["brand"], p["bulan"], tid, g.user["username"])
    return jsonify(ok=True)


def _sofg_summary(utama):
    akhir, hasil = max(2, len(utama) + 1), list(SOFG_LABEL.values())[1:] + [SOFG_LABEL["BELUM"]]
    baris_total = len(SOFG_STATUS_FPPP) + 2

    def kolom(huruf):
        return f"'Hasil SO'!${huruf}$2:${huruf}${akhir}"

    baris = []
    for n, (status, pj) in enumerate(SOFG_STATUS_FPPP, 2):
        isi = [r for r in utama if r[9] == status]
        dasar = 15 if status == SOFG_BELUM_BAYAR else 9
        baris.append([
            {"v": status, "gaya": dasar if dasar == 15 else 12},
            {"f": f"COUNTIF({kolom('J')},A{n})", "v": len(isi), "gaya": dasar + 1},
            {"f": f"IF(B${baris_total}=0,0,B{n}/B${baris_total})", "v": len(isi) / len(utama) if utama else 0, "gaya": dasar + 2},
            {"f": f"SUMIF({kolom('J')},A{n},{kolom('K')})", "v": sum(r[10] or 0 for r in isi), "gaya": dasar + 1},
            {"v": pj, "gaya": dasar},
        ] + [{"f": f'COUNTIFS({kolom("J")},$A{n},{kolom("M")},{huruf}$1)', "v": sum(r[12] == h for r in isi), "gaya": dasar + 1}
             for huruf, h in zip("FGH", hasil)])
    angka_ = [{"f": f"SUM({huruf}2:{huruf}{baris_total - 1})", "v": sum(b[j]["v"] for b in baris), "gaya": 14 if huruf == "C" else 13}
              for j, huruf in ((1, "B"), (2, "C"), (3, "D"), (5, "F"), (6, "G"), (7, "H"))]
    baris.append([{"v": "Total", "gaya": 12}, *angka_[:3], {"v": "-", "gaya": 12}, *angka_[3:]])
    return {"nama": "Summary", "tanpa_filter": True, "gaya_kepala": 8, "baris": baris,
            "kolom": ["Status FPPP", "Jumlah FPPP", "Persentase", "Total Nilai Tagihan (IDR)", "Penanggung Jawab (Pendingan)", *hasil]}


@app.get("/api/so-fg/export")
@_sofg_api
def api_so_fg_export():
    brand = _sofg_brand()
    ps = _sofg_periode(brand, request.args.get("periode") or "-")
    if not ps:
        return jsonify(pesan="Periode tidak ditemukan."), 404
    rows = _sofg_hasil(ps)
    pid = {p["id"]: b for b, p in ps.items()}
    simpan, status_fppp = {}, {}
    for r in db.query("SELECT periode_id, kode, item, status_fppp, nilai_tagihan FROM app_so_fg_hasil WHERE periode_id IN %s", (tuple(pid),)):
        k = (pid[r["periode_id"]], r["kode"])
        simpan[k] = json.loads(r["item"] or "[]")
        if r["status_fppp"] and not ps[k[0]]["aktif"]:
            status_fppp[k] = (r["status_fppp"], float(r["nilai_tagihan"] or 0))
    status_fppp = {**_sofg_status_fppp([r for r in rows if (r["brand"], r["kode"]) not in status_fppp]), **status_fppp}
    aktif = [b for b, p in ps.items() if p["aktif"]]
    live = _sofg_rinci(aktif) if aktif else {}
    utama, rinci, pj = [], [], dict(SOFG_STATUS_FPPP)
    for r in rows:
        status = r.get("status") or "BELUM"
        label, no, dicek = SOFG_LABEL[status], _fppp_teks(r["kode"]), status != "BELUM"
        status_, nilai = status_fppp.get((r["brand"], r["kode"]), ("", 0))
        utama.append([r["brand"], no, r["so"], r["project_code"], r["project_name"], r["customer"], int(r["n_siap"] or 0),
                      int(r["n_total"] or 0), r["qty"], status_, nilai or None,
                      {"f": f'IFERROR(VLOOKUP(J{len(utama) + 2},Summary!$A$2:$E${len(SOFG_STATUS_FPPP) + 1},5,FALSE),"")', "v": pj.get(status_, "")},
                      label, (r["oleh"] or r["username"]) if dicek else "",
                      r["waktu"].strftime("%Y-%m-%d %H:%M") if dicek else ""])
        for i in (simpan if dicek or r["brand"] not in aktif else live).get((r["brand"], r["kode"]), []):
            rinci.append([r["brand"], no, i["so"], i["item"], i["nama"], i["opening"], i["unit"], i["lebar"] or None, i["tinggi"] or None,
                          i["pesan"], i["qty"], label])
    temuan = [[pid[t["periode_id"]], t["no_fppp"], t["so"], t["project_name"], t["aplikator"], t["alasan"] or "Dicatat manual", t["catatan"], t["oleh"] or t["username"],
               t["waktu"].strftime("%Y-%m-%d %H:%M")] for t in db.query(
        "SELECT * FROM app_so_fg_temuan WHERE periode_id IN %s ORDER BY waktu, id", (tuple(pid),))]
    bulan = request.args["periode"]
    nama = f"{BULAN_ID[int(bulan[5:]) - 1].title()} {bulan[:4]}"
    log.info("Export so fg %s %s fppp=%s item=%s temuan=%s oleh %s", ",".join(brand), bulan, len(utama), len(rinci), len(temuan), g.user["username"])
    return _kirim_xlsx([
        {"nama": "Hasil SO", "kolom": ["Brand", "No FPPP", "SO", "Kode Project", "Nama Project", "Customer", "Item Siap", "Total Item",
                                       "Qty di Gudang", "Status FPPP", "Nilai Tagihan (IDR)", "Penanggung Jawab", "Hasil", "Dicek Oleh", "Waktu"], "baris": utama},
        {"nama": "Detail Item", "kolom": ["Brand", "No FPPP", "SO", "Item No", "Nama Item", "Opening", "Unit", "Lebar", "Tinggi",
                                          "Qty Order", "Qty di Gudang", "Hasil"], "baris": rinci},
        {"nama": "Temuan", "kolom": ["Brand", "No FPPP", "SO", "Nama Project", "Aplikator", "Keterangan", "Catatan", "Dicatat Oleh", "Waktu"],
         "baris": temuan},
        _sofg_summary(utama),
    ], f"SO FG {' '.join(brand)} {nama}")



def _hanya_admin():
    if g.user is None or g.user["peran"] != "ADMIN":
        return jsonify(pesan="Anda tidak punya akses untuk halaman ini."), 403
    return None


def _tahun_arg(v):
    try:
        t = int(v)
    except (TypeError, ValueError):
        return date.today().year
    return t if 2020 <= t <= 2100 else date.today().year


def _grup_brand(tahun):
    return db.query(
        "SELECT kode, nama, tipe, batas_omzet, persen_bawah, persen_atas FROM komisi_grup "
        "WHERE tahun = %s AND brand = %s AND aktif = 1 ORDER BY tipe = 'TIM', kode",
        (tahun, merk()),
    )


@app.get("/data-sales")
def page_data_sales():
    if g.user is None or g.user["peran"] != "ADMIN":
        return redirect("/")
    return render_template("data_sales.html", active="data_sales")


@app.get("/api/data-sales")
def api_data_sales():
    tolak = _hanya_admin()
    if tolak:
        return tolak
    tahun = _tahun_arg(request.args.get("tahun"))
    grup = _grup_brand(tahun)
    kode = {x["kode"]: x for x in grup}
    anggota = db.query(
        "SELECT a.sales_dim5, a.kode_grup, g.brand FROM komisi_anggota a "
        "JOIN komisi_grup g ON g.tahun = a.tahun AND g.kode = a.kode_grup WHERE a.tahun = %s AND a.sales_dim5 IS NOT NULL",
        (tahun,),
    )
    manager = sorted({a["sales_dim5"] for a in anggota if a["kode_grup"] in kode and kode[a["kode_grup"]]["tipe"] == "TIM"})
    tim = {r["sales_dim5"]: r["manager_dim5"] for r in db.query(
        "SELECT manager_dim5, sales_dim5 FROM komisi_tim_anggota WHERE manager_dim5 <> sales_dim5 ORDER BY id DESC")}
    nonaktif = {r["sales"] for r in db.query(
        "SELECT sales FROM app_sales_status WHERE brand = %s AND aktif = 0", (merk(),))}
    nama = {r["s"] for r in db.query(
        "SELECT DISTINCT sales_dim5 AS s FROM bc_sales_header WHERE brand = %s AND sales_dim5 IS NOT NULL AND sales_dim5 <> '' "
        "AND missing_in_bc_since IS NULL", (merk(),))}
    nama |= {a["sales_dim5"] for a in anggota if a["kode_grup"] in kode}
    sales = []
    for n in nama:
        milik = [a for a in anggota if a["sales_dim5"] == n]
        sendiri = next((a["kode_grup"] for a in milik if a["kode_grup"] in kode), None)
        if not sendiri and any(a["brand"] != merk() for a in milik):
            continue
        m = tim.get(n)
        sales.append({"sales": n, "grup": sendiri, "manager": m if m in manager else None, "aktif": n not in nonaktif})
    sales.sort(key=lambda x: (x["sales"] not in manager, x["grup"] is None, x["sales"]))
    tahun_list = sorted({r["tahun"] for r in db.query(
        "SELECT DISTINCT tahun FROM komisi_grup WHERE brand = %s", (merk(),))} | {date.today().year})
    for x in grup:
        x["jumlah"] = sum(1 for s_ in sales if s_["grup"] == x["kode"])
    return jsonify(tahun=tahun, tahun_list=tahun_list, aktif=merk() in KOMISI_BRAND, grup=grup, sales=sales, manager=manager)


def _persen_simpan(v):
    n = _pct_input(v)
    if n > Decimal("0.2"):
        raise ValueError
    return n


@app.post("/api/data-sales/grup")
def api_data_sales_grup():
    tolak = _hanya_admin()
    if tolak:
        return tolak
    d = request.get_json(silent=True) or {}
    tahun = _tahun_arg(d.get("tahun"))
    kode = str(d.get("kode", "")).strip().upper()[:20]
    if not re.fullmatch(r"[A-Z0-9][A-Z0-9-]{0,19}", kode or ""):
        return jsonify(pesan="Kode grup tidak valid."), 400
    try:
        batas = Decimal(str(d.get("batas", "")).replace(".", "").replace(",", "."))
        bawah = _persen_simpan(d.get("bawah"))
        atas = _persen_simpan(d.get("atas"))
        if not batas.is_finite() or batas < 0:
            raise ValueError
    except (ValueError, ArithmeticError):
        return jsonify(pesan="Batas atau persen tidak valid."), 400
    ada_ = db.query_one("SELECT brand, tipe FROM komisi_grup WHERE tahun = %s AND kode = %s", (tahun, kode))
    if d.get("baru"):
        if ada_:
            return jsonify(pesan="Kode grup sudah dipakai."), 409
        db.query(
            "INSERT INTO komisi_grup (tahun, kode, brand, tipe, is_counter, nama, batas_omzet, persen_bawah, persen_atas, aktif) "
            "VALUES (%s, %s, %s, 'INDIVIDU', 0, %s, %s, %s, %s, 1)",
            (tahun, kode, merk(), kode, batas, bawah, atas),
        )
    else:
        if not ada_ or ada_["brand"] != merk():
            return jsonify(pesan="Grup tidak ditemukan."), 404
        db.query(
            "UPDATE komisi_grup SET batas_omzet = %s, persen_bawah = %s, persen_atas = %s WHERE tahun = %s AND kode = %s",
            (batas, bawah, atas, tahun, kode),
        )
    _reset_komisi()
    log.info("Data sales grup %s %s %s batas=%s bawah=%s atas=%s oleh %s", merk(), tahun, kode, batas, bawah, atas, g.user["username"])
    return jsonify(ok=True)


@app.post("/api/data-sales/grup/hapus")
def api_data_sales_grup_hapus():
    tolak = _hanya_admin()
    if tolak:
        return tolak
    d = request.get_json(silent=True) or {}
    tahun = _tahun_arg(d.get("tahun"))
    kode = str(d.get("kode", "")).strip()[:20]
    ada_ = db.query_one("SELECT brand FROM komisi_grup WHERE tahun = %s AND kode = %s", (tahun, kode))
    if not ada_ or ada_["brand"] != merk():
        return jsonify(pesan="Grup tidak ditemukan."), 404
    db.transaksi([
        ("DELETE FROM komisi_anggota WHERE tahun = %s AND kode_grup = %s", (tahun, kode)),
        ("DELETE FROM komisi_grup WHERE tahun = %s AND kode = %s", (tahun, kode)),
    ])
    _reset_komisi()
    log.info("Data sales %s hapus grup %s %s oleh %s", merk(), tahun, kode, g.user["username"])
    return jsonify(ok=True)


@app.post("/api/data-sales/sales")
def api_data_sales_sales():
    tolak = _hanya_admin()
    if tolak:
        return tolak
    d = request.get_json(silent=True) or {}
    tahun = _tahun_arg(d.get("tahun"))
    nama = str(d.get("sales", "")).strip()[:20]
    if not nama:
        return jsonify(pesan="Nama sales kosong."), 400
    grup = {x["kode"]: x for x in _grup_brand(tahun)}
    perintah = []
    if "grup" in d:
        kode = d.get("grup") or None
        if kode and kode not in grup:
            return jsonify(pesan="Grup tidak ditemukan."), 400
        lama = db.query_one(
            "SELECT nama_panggilan FROM komisi_anggota WHERE tahun = %s AND sales_dim5 = %s ORDER BY id LIMIT 1", (tahun, nama))
        if grup:
            perintah.append((
                "DELETE FROM komisi_anggota WHERE tahun = %s AND sales_dim5 = %s AND kode_grup IN ("
                + ", ".join(["%s"] * len(grup)) + ")",
                [tahun, nama] + list(grup),
            ))
        if kode:
            perintah.append((
                "INSERT INTO komisi_anggota (tahun, kode_grup, nama_panggilan, sales_dim5) VALUES (%s, %s, %s, %s)",
                (tahun, kode, (lama or {}).get("nama_panggilan") or nama, nama),
            ))
            if grup[kode]["tipe"] == "TIM":
                perintah.append(("DELETE FROM komisi_tim_anggota WHERE sales_dim5 = %s AND manager_dim5 <> %s", (nama, nama)))
    if "manager" in d:
        manager = d.get("manager") or None
        semua_manager = [r["sales_dim5"] for r in db.query(
            "SELECT DISTINCT a.sales_dim5 FROM komisi_anggota a JOIN komisi_grup g ON g.tahun = a.tahun AND g.kode = a.kode_grup "
            "WHERE g.brand = %s AND g.tipe = 'TIM' AND a.sales_dim5 IS NOT NULL", (merk(),))]
        if manager and (manager not in semua_manager or manager == nama):
            return jsonify(pesan="Sales manager tidak valid."), 400
        if semua_manager:
            perintah.append((
                "DELETE FROM komisi_tim_anggota WHERE sales_dim5 = %s AND manager_dim5 IN ("
                + ", ".join(["%s"] * len(semua_manager)) + ")",
                [nama] + semua_manager,
            ))
        if manager:
            perintah.append((
                "INSERT INTO komisi_tim_anggota (manager_dim5, sales_dim5, aktif) VALUES (%s, %s, 1) "
                "ON DUPLICATE KEY UPDATE aktif = 1",
                (manager, nama),
            ))
    if "aktif" in d:
        perintah.append((
            "INSERT INTO app_sales_status (brand, sales, aktif, updated_by) VALUES (%s, %s, %s, %s) "
            "ON DUPLICATE KEY UPDATE aktif = VALUES(aktif), updated_by = VALUES(updated_by)",
            (merk(), nama, 1 if d.get("aktif") else 0, g.user["username"]),
        ))
    if not perintah:
        return jsonify(pesan="Tidak ada perubahan."), 400
    db.transaksi(perintah)
    _reset_komisi()
    log.info("Data sales %s %s %s grup=%s manager=%s aktif=%s oleh %s", merk(), tahun, nama, d.get("grup", "-"),
             d.get("manager", "-"), d.get("aktif", "-"), g.user["username"])
    return jsonify(ok=True)


@app.post("/api/data-sales/salin")
def api_data_sales_salin():
    tolak = _hanya_admin()
    if tolak:
        return tolak
    d = request.get_json(silent=True) or {}
    ke = _tahun_arg(d.get("tahun"))
    dari = ke - 1
    if _grup_brand(ke):
        return jsonify(pesan="Tahun ini sudah punya grup."), 409
    if not _grup_brand(dari):
        return jsonify(pesan=f"Tahun {dari} belum punya grup."), 400
    db.transaksi([
        ("INSERT INTO komisi_grup (tahun, kode, brand, tipe, is_counter, nama, batas_omzet, persen_bawah, persen_atas, aktif) "
         "SELECT %s, kode, brand, tipe, is_counter, nama, batas_omzet, persen_bawah, persen_atas, aktif FROM komisi_grup "
         "WHERE tahun = %s AND brand = %s", (ke, dari, merk())),
        ("INSERT IGNORE INTO komisi_anggota (tahun, kode_grup, nama_panggilan, sales_dim5) "
         "SELECT %s, a.kode_grup, a.nama_panggilan, a.sales_dim5 FROM komisi_anggota a "
         "JOIN komisi_grup g ON g.tahun = a.tahun AND g.kode = a.kode_grup WHERE a.tahun = %s AND g.brand = %s", (ke, dari, merk())),
        ("INSERT IGNORE INTO komisi_lintas (tahun, brand_dijual, brand_asal_penjual, tipe_penjual, aturan, persen) "
         "SELECT %s, brand_dijual, brand_asal_penjual, tipe_penjual, aturan, persen FROM komisi_lintas "
         "WHERE tahun = %s AND brand_dijual = %s", (ke, dari, merk())),
    ])
    _reset_komisi()
    log.info("Data sales %s salin grup %s ke %s oleh %s", merk(), dari, ke, g.user["username"])
    return jsonify(ok=True)

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", "8000")), debug=False)
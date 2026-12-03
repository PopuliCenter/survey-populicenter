"""report_sheets.py — berkas Excel & peringatan basis alokasi untuk layanan sampling.

Dipisah dari main.py agar bisa diuji tanpa FastAPI. Tidak menyentuh perhitungan:
hasil sampling tetap sepenuhnya dari sampling_engine.py.
"""
from __future__ import annotations

import io

import pandas as pd
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

import sampling_engine as E

# Arti kolom di berkas hasil. Nama kolomnya sendiri TIDAK diubah (dipakai SPSS).
COLUMN_GUIDE = {
    "ID": "Nomor urut desa di kerangka MFD yang diunggah.",
    "No": "Nomor urut baris.",
    "NMPROP": "Nama provinsi.",
    "NMKAB": "Nama kabupaten/kota.",
    "NMKEC": "Nama kecamatan.",
    "NMDESA": "Nama desa/kelurahan terpilih (titik sampel).",
    "UR": "Klasifikasi wilayah: 1 = Perkotaan, 2 = Perdesaan.",
    "URLABEL": "Arti kolom UR.",
    "KODEPROP": "Kode provinsi BPS (dari MFD).",
    "KAB": "Kode kabupaten/kota BPS (dari MFD).",
    "KEC": "Kode kecamatan BPS (dari MFD).",
    "DESA": "Kode desa/kelurahan BPS (dari MFD).",
    "DPT_DESA": "DPT desa ini. Kosong bila MFD tidak memuatnya.",
    "PENDUDUK_DESA": "Penduduk desa ini. Kosong bila MFD tidak memuatnya.",
    "DPT": "DPT PROVINSI dari data referensi (bukan per desa).",
    "PENDUDUK": "Penduduk PROVINSI dari data referensi (bukan per desa).",
    "N_DESA": "Jumlah desa/kelurahan di kabupaten/kota ini.",
    "TITIK": "Berapa kali desa ini terpilih (hanya PPS sistematik).",
    "RESPONDEN": "Jumlah responden yang diwawancarai di titik ini.",
    "BOBOT_DESAIN": "Bobot desain. Pakai sebagai weight di SPSS saat mengolah data.",
    "Bobot_Desain": "Bobot desain wilayah ini.",
    "Provinsi": "Nama provinsi.",
    "Kabupaten/Kota": "Nama kabupaten/kota.",
    "Kecamatan": "Nama kecamatan.",
    "Strata": "Kelompok Perkotaan/Perdesaan.",
    "Target_Titik": "Jumlah titik yang dialokasikan.",
    "Terpilih": "Jumlah yang benar-benar terpilih. Bila kurang dari target, desa yang tersedia tidak cukup.",
    "Target_Kab": "Jumlah kabupaten/kota yang dialokasikan.",
    "Kab_Tersedia": "Jumlah kabupaten/kota di MFD.",
    "Kab_Terpilih": "Jumlah kabupaten/kota terpilih.",
    "Penduduk": "Penduduk provinsi dari data referensi.",
    "%_DPT": "Persen DPT terhadap total.",
    "%_Penduduk": "Persen penduduk terhadap total.",
    "Kota_MFD": "Jumlah kelurahan/desa perkotaan di MFD.",
    "Desa_MFD": "Jumlah desa perdesaan di MFD.",
    "Total_MFD": "Jumlah seluruh desa/kelurahan di MFD.",
    "Titik_Kota": "Jumlah titik di perkotaan.",
    "Titik_Desa": "Jumlah titik di perdesaan.",
    "Total_Titik": "Jumlah seluruh titik.",
    "Resp_Kota": "Jumlah responden di perkotaan.",
    "Resp_Desa": "Jumlah responden di perdesaan.",
    "Total_Responden": "Jumlah seluruh responden.",
    "TPD": "Kebutuhan TPD, satu TPD per titik.",
    "Keterangan": "Nama parameter.",
    "Nilai": "Isi parameter.",
}
WRAPPED_SHEETS = ("Petunjuk", "Keterangan", "Ringkasan")


def guide_sheet(sheets: dict) -> pd.DataFrame:
    """Sheet "Keterangan": arti setiap kolom yang ada di berkas."""
    rows = [
        {"Sheet": name, "Kolom": col, "Arti": COLUMN_GUIDE.get(str(col), "")}
        for name, df in sheets.items() if name != "Ringkasan"
        for col in df.columns
    ]
    return pd.DataFrame(rows, columns=["Sheet", "Kolom", "Arti"])


def sheets_to_excel(sheets: dict) -> bytes:
    """{nama: DataFrame} → .xlsx rapi: judul tebal & dibekukan, lebar kolom pas."""
    buf = io.BytesIO()
    with pd.ExcelWriter(buf, engine="openpyxl") as xw:
        for name, df in sheets.items():
            df.to_excel(xw, sheet_name=name[:31], index=False)
            ws = xw.sheets[name[:31]]
            ws.freeze_panes = "A2"
            for cell in ws[1]:
                cell.font = Font(bold=True)
                cell.fill = PatternFill("solid", fgColor="F3F4F6")
                cell.alignment = Alignment(horizontal="left", vertical="top")
            wrapped = name in WRAPPED_SHEETS
            for i, col in enumerate(df.columns, start=1):
                longest = max([len(str(col)), *(len(str(v)) for v in df.iloc[:500, i - 1].dropna())])
                ws.column_dimensions[get_column_letter(i)].width = min(max(longest + 2, 8), 90 if wrapped else 40)
            if wrapped:
                for row in ws.iter_rows(min_row=2):
                    for cell in row:
                        cell.alignment = Alignment(wrap_text=True, vertical="top")
            elif len(df):
                ws.auto_filter.ref = ws.dimensions
    return buf.getvalue()


def _names(values: list, limit: int = 8) -> str:
    more = f", dan {len(values) - limit} lainnya" if len(values) > limit else ""
    return ", ".join(map(str, values[:limit])) + more


def basis_warnings(df: pd.DataFrame, cfg: "E.SamplingConfig") -> list[str]:
    """Peringatan bila basis Penduduk/DPT tidak bekerja seperti yang dikira.

    Angka referensi adalah angka PROVINSI. Dua akibat yang tadinya diam-diam:
      * provinsi tanpa angka (nama tak cocok) hanya kebagian jatah minimum;
      * di dalam satu provinsi angkanya sama untuk semua kab/kec, sehingga
        jatahnya jadi sama besar, bukan sebanding penduduk.
    """
    data = E.apply_scope(df, cfg)
    if data.empty:
        return []
    by_desa = cfg.unit == "DESA" and cfg.method == "pps_systematic"
    if by_desa and E._pps_size_column(data, cfg.weights) is not None:
        return []  # memakai ukuran per desa, bukan angka provinsi

    out: list[str] = []
    used = [b for b in ("PENDUDUK", "DPT") if cfg.weights.get(b, 0) > 0]
    level = "NMPROP" if cfg.unit == "KABUPATEN" else E.LEVEL_COL[cfg.scope]
    for basis in used:
        label = "Penduduk" if basis == "PENDUDUK" else "DPT"
        by_prov = data.groupby("NMPROP")[basis].first() if basis in data.columns else pd.Series(dtype=float)
        missing = sorted(set(data["NMPROP"].dropna().unique()) - set(by_prov.dropna().index))
        if missing and len(missing) == data["NMPROP"].nunique():
            out.append(f"Basis {label} dipilih, tetapi angkanya tidak ada di data referensi. Basis ini diabaikan.")
        elif missing:
            out.append(
                f"Angka {label} tidak ditemukan untuk: {_names(missing)}. Wilayah itu bisa hanya mendapat jatah "
                "minimum. Samakan ejaan nama provinsi di MFD dan di berkas referensi."
            )
    if used and level != "NMPROP" and data[level].nunique() > 1:
        label = E.LEVEL_LABEL.get(level, level)
        out.append(
            f"Angka Penduduk/DPT referensi adalah angka provinsi, sehingga setiap {label} di provinsi yang sama "
            f"dianggap sama besar. Agar sebanding ukuran wilayah, pakai basis MFD (jumlah desa), atau metode "
            "PPS Sistematik dengan kolom DPT/PENDUDUK per desa di MFD."
        )
    return out

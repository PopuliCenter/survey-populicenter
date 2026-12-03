"""Tes berkas hasil & peringatan basis alokasi.

Jalankan langsung:  python tests/test_report_sheets.py   (atau pytest)
"""
from __future__ import annotations

import io
import os
import sys

import openpyxl
import pandas as pd

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import report_sheets as R  # noqa: E402
import sampling_engine as E  # noqa: E402


def kerangka() -> pd.DataFrame:
    rows = [[p, f"{p} KAB{i % 3}", f"{p} KEC{i % 6}", f"{p} DESA{i}", 1 + i % 2]
            for p in ("PROV A", "PROV B", "PROV C") for i in range(60)]
    mfd = pd.DataFrame(rows, columns=["NMPROP", "NMKAB", "NMKEC", "NMDESA", "UR"])
    df, _ = E.load_mfd(io.BytesIO(R.sheets_to_excel({"MFD": mfd})))
    return df


def dengan_referensi(*names: str) -> pd.DataFrame:
    ref = pd.DataFrame({"NMPROP": names, "PENDUDUK": [1e6] * len(names), "DPT": [7e5] * len(names)})
    return E.attach_reference(kerangka(), ref)[0]


def cfg(**over) -> "E.SamplingConfig":
    base = dict(n_total=600, cluster_size=10, weights={"PENDUDUK": 1.0, "DPT": 0.0, "MFD": 0.0})
    return E.SamplingConfig(**{**base, **over})


def test_provinsi_tak_cocok_diperingatkan():
    assert R.basis_warnings(dengan_referensi("PROV A", "PROV B", "PROV C"), cfg()) == []
    warns = R.basis_warnings(dengan_referensi("PROV A", "PROV B", "PROVINSI C"), cfg())
    assert len(warns) == 1 and "PROV C" in warns[0] and "PROV A" not in warns[0]
    # Basis MFD tidak memakai angka referensi; provinsi di luar cakupan diabaikan.
    df = dengan_referensi("PROV A", "PROV B")
    assert R.basis_warnings(df, cfg(weights={"PENDUDUK": 0, "DPT": 0, "MFD": 1.0})) == []
    assert not any("PROV C" in w for w in R.basis_warnings(df, cfg(scope="PROVINSI", scope_filter=["PROV A"])))


def test_tanpa_referensi_sama_sekali():
    warns = R.basis_warnings(kerangka(), cfg())
    assert len(warns) == 1 and "diabaikan" in warns[0]


def test_angka_provinsi_di_dalam_satu_provinsi():
    df = dengan_referensi("PROV A", "PROV B", "PROV C")
    satu = cfg(scope="PROVINSI", scope_filter=["PROV A"])
    assert any("sama besar" in w and "Kabupaten/Kota" in w for w in R.basis_warnings(df, satu))
    assert R.basis_warnings(df, cfg(scope="PROVINSI", scope_filter=["PROV A"], unit="KABUPATEN")) == []
    # PPS dengan ukuran per desa tidak memakai angka provinsi.
    df["PENDUDUK_DESA"] = 1000
    assert R.basis_warnings(df, cfg(scope="PROVINSI", scope_filter=["PROV A"], method="pps_systematic")) == []


def test_berkas_hasil_punya_keterangan_dan_rapi():
    df = dengan_referensi("PROV A", "PROV B", "PROV C")
    for c in (cfg(), cfg(method="pps_systematic"), cfg(scope="PROVINSI", scope_filter=["PROV A"]),
              cfg(scope="KABUPATEN", scope_filter=["PROV A KAB0"]), cfg(unit="KABUPATEN", n_total=5)):
        res = E.run_sampling(df, c)
        sheets = {"Ringkasan": res.ringkasan, "Sampel": res.sample, "Alokasi": res.alokasi,
                  "Kerangka": E.build_kerangka_recap(df, res, c)}
        guide = R.guide_sheet(sheets)
        kosong = guide[guide["Arti"] == ""]["Kolom"].tolist()
        assert kosong == [], f"kolom tanpa arti: {kosong}"
        wb = openpyxl.load_workbook(io.BytesIO(R.sheets_to_excel({**sheets, "Keterangan": guide})))
        assert wb.sheetnames == ["Ringkasan", "Sampel", "Alokasi", "Kerangka", "Keterangan"]
        ws = wb["Sampel"]
        assert ws.freeze_panes == "A2" and ws["A1"].font.bold
        assert [x.value for x in ws[1]] == list(res.sample.columns)
        assert ws.max_row == len(res.sample) + 1


def test_template_terbaca_ulang():
    tpl = E.build_template()
    df, info = E.load_mfd(io.BytesIO(R.sheets_to_excel(tpl)))
    assert len(df) == len(tpl["MFD"]) and info["n_provinsi"] == 2
    ref = E.build_reference_template(pd.DataFrame({"NMPROP": ["ACEH"], "DPT": [1], "PENDUDUK": [2]}))
    again = E.read_reference(R.sheets_to_excel(ref), "ref.xlsx")
    assert again.to_dict("records") == [{"NMPROP": "ACEH", "DPT": 1, "PENDUDUK": 2}]


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok  ", name)

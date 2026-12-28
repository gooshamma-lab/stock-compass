"""과거 모든 종목의 차트에서 최근 60일과 모양이 가장 비슷한 구간을 찾는다. 참고용이며 점수에는 넣지 않는다."""
from __future__ import annotations

import numpy as np

from .model import Dataset

WIN, FWD, PTS = 60, 60, 30


def shapes(logc: np.ndarray, t: np.ndarray, s: np.ndarray) -> np.ndarray:
    off = np.linspace(-(WIN - 1), 0, PTS).round().astype(int)
    x = logc[t[:, None] + off[None, :], s[:, None]]
    x = x - x.mean(1, keepdims=True)
    n = np.linalg.norm(x, axis=1, keepdims=True)
    return np.where(n > 1e-4, x / n, np.nan).astype("float32")


def find(ds: Dataset, today_s: np.ndarray, k: int = 40, show: int = 3) -> dict[int, dict]:
    logc = np.log(ds.C)
    lib = (ds.t + FWD < len(ds.dates)) & (ds.t >= WIN)
    t, s = ds.t[lib], ds.si[lib]
    M = shapes(logc, t, s)
    good = np.isfinite(M).all(1)
    t, s, M = t[good], s[good], M[good]
    amp = np.nan_to_num(ds.sigma[lib][good])
    T = len(ds.dates) - 1
    Q = shapes(logc, np.full(len(today_s), T), today_s)
    out = {}
    for i in range(0, len(today_s), 64):
        sim = Q[i:i + 64] @ M.T
        for j, row in enumerate(sim):
            code = int(today_s[i + j])
            if not np.isfinite(Q[i + j]).all():
                continue
            top = np.argpartition(-row, 600)[:600]
            top = top[np.argsort(-row[top])]
            used, sel = {}, []
            for m in top:                       # 같은 종목의 겹치는 구간은 한 번만
                if all(abs(int(t[m]) - u) > 40 for u in used.get(int(s[m]), [])):
                    used.setdefault(int(s[m]), []).append(int(t[m]))
                    sel.append(m)
                if len(sel) == k:
                    break
            sel = np.array(sel)
            f = ds.C[t[sel][:, None] + np.arange(0, FWD + 1)[None, :], s[sel][:, None]] / ds.C[t[sel], s[sel]][:, None] - 1
            off = np.arange(-(WIN - 1), FWD + 1, 3)
            cases = []
            for m in sel[:show]:
                path = ds.C[t[m] + off, s[m]] / ds.C[t[m], s[m]]
                cases.append({"code": str(ds.codes[s[m]]), "date": str(ds.dates[t[m]].date()), "sim": round(float(row[m]), 3),
                              "r20": round(float(ds.C[t[m] + 20, s[m]] / ds.C[t[m], s[m]] - 1), 4),
                              "r60": round(float(ds.C[t[m] + 60, s[m]] / ds.C[t[m], s[m]] - 1), 4),
                              "path": [round(float(x), 3) for x in path]})
            out[code] = {"n": len(sel), "up20": round(float((f[:, 20] > 0).mean()), 3), "up60": round(float((f[:, 60] > 0).mean()), 3),
                         "med20": round(float(np.median(f[:, 20])), 4), "med60": round(float(np.median(f[:, 60])), 4),
                         "cases": cases}
    return out

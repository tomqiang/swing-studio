#!/usr/bin/env python3
"""Clubhead tracking feasibility spike — RESEARCH ONLY, not production code.

Question: can a simple classical method (background-plate silhouette +
extremity heuristic, plus frame-difference streak measurement) locate the
clubhead well enough, on the user's real 30 fps down-the-line clips, to
support semi-automatic Stage 1 waist-height clubface checks?

Method per frame in the swing window:
  plate     = median of the first 5 window frames (address, near-static)
  silhouette= |frame - plate| > 28, closed, components >= 800 px kept
  body core = largest silhouette component eroded by 9x9 (the thin shaft
              erodes away; arms/body survive)
  club cand.= silhouette minus body core dilated by 25 px (hands stay
              attached to the core; the shaft/head stick out)
  clubhead  = centroid of candidate pixels within 15 px of the candidate
              point farthest from the body-core centroid ("extremity")
  tracking  = a candidate is accepted only within 120 px of the linear
              prediction from the last two accepted points; otherwise the
              frame is reported lost (no fabricated position).

Also measures, on ground-truth frames, the frame-difference component near
the true clubhead: its PCA major-axis length is the visible motion streak,
compared with the static clubhead width (~41 px at this working scale).

Frames are the 540x960 half-resolution extracts; coordinates in the report
are pixels at that scale unless marked per-mille.

Usage:
  python3 club-tracking-spike.py --frames-a DIR --frames-b DIR \
      --gt club-tracking-gt.json --out club-tracking-results.json \
      [--overlay-dir DIR]
Requires: opencv-python-headless, numpy (throwaway venv is fine).
"""
import argparse, json, math, os
import cv2
import numpy as np

WORK_W, WORK_H = 540, 960
ACCEPT_RADIUS = 120.0     # px at working scale
MIN_COMPONENT = 800       # px


def load_gray(frames_dir, idx):
    img = cv2.imread(os.path.join(frames_dir, f"f{idx:03d}.jpg"), cv2.IMREAD_GRAYSCALE)
    if img is None:
        raise FileNotFoundError(idx)
    return img


def track_clip(frames_dir, meta):
    lo, hi = meta["windowFiles"]
    idxs = list(range(lo, hi + 1))
    frames = {i: load_gray(frames_dir, i) for i in idxs}
    plate = np.median(np.stack([frames[i] for i in idxs[:5]]), axis=0).astype(np.uint8)
    close_k = np.ones((5, 5), np.uint8)
    erode_k = np.ones((9, 9), np.uint8)

    accepted = {}   # file idx -> (x, y)
    history = []    # last accepted points [(idx, x, y), ...]
    lost = []
    for i in idxs:
        diff = cv2.absdiff(frames[i], plate)
        _, sil = cv2.threshold(diff, 28, 255, cv2.THRESH_BINARY)
        sil = cv2.morphologyEx(sil, cv2.MORPH_CLOSE, close_k)
        n, labels, stats, _ = cv2.connectedComponentsWithStats(sil, 8)
        keep = np.zeros_like(sil)
        for c in range(1, n):
            if stats[c, cv2.CC_STAT_AREA] >= MIN_COMPONENT:
                keep[labels == c] = 255
        eroded = cv2.erode(keep, erode_k)
        n2, lab2, stats2, cents2 = cv2.connectedComponentsWithStats(eroded, 8)
        if n2 <= 1:
            lost.append(i); continue
        body = 1 + int(np.argmax(stats2[1:, cv2.CC_STAT_AREA]))
        core = (lab2 == body).astype(np.uint8) * 255
        bcx, bcy = cents2[body]
        core_dil = cv2.dilate(core, np.ones((51, 51), np.uint8))
        cand = cv2.bitwise_and(keep, cv2.bitwise_not(core_dil))
        ys, xs = np.nonzero(cand)
        if len(xs) < 30:
            lost.append(i); continue
        d2 = (xs - bcx) ** 2 + (ys - bcy) ** 2
        far = int(np.argmax(d2))
        fx, fy = xs[far], ys[far]
        near = (np.abs(xs - fx) <= 15) & (np.abs(ys - fy) <= 15)
        px, py = float(xs[near].mean()), float(ys[near].mean())
        if history:
            li, lx, ly = history[-1]
            if len(history) >= 2:
                pi, qx, qy = history[-2]
                vx, vy = (lx - qx) / (li - pi), (ly - qy) / (li - pi)
            else:
                vx = vy = 0.0
            pred = (lx + vx * (i - li), ly + vy * (i - li))
            if math.hypot(px - pred[0], py - pred[1]) > ACCEPT_RADIUS:
                lost.append(i); continue
        accepted[i] = (px, py)
        history.append((i, px, py))

    # Frame-difference streak near GT on annotated frames.
    streaks = {}
    for fstr, g in meta["gt"].items():
        i = int(fstr)
        if i - 1 not in frames or i not in frames:
            continue
        gx, gy = g["x"] / 1000 * WORK_W, g["y"] / 1000 * WORK_H
        d = cv2.absdiff(frames[i], frames[i - 1])
        _, mask = cv2.threshold(d, 22, 255, cv2.THRESH_BINARY)
        mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
        n, labels, stats, cents = cv2.connectedComponentsWithStats(mask, 8)
        best, bestd = None, 1e9
        for c in range(1, n):
            if stats[c, cv2.CC_STAT_AREA] < 20:
                continue
            dd = math.hypot(cents[c][0] - gx, cents[c][1] - gy)
            if dd < bestd:
                best, bestd = c, dd
        if best is None or bestd > 80:
            streaks[fstr] = {"phase": g["phase"], "component": None,
                             "note": "no motion component within 80px of GT clubhead"}
            continue
        ys, xs = np.nonzero(labels == best)
        pts = np.stack([xs, ys], 1).astype(np.float64)
        cov = np.cov((pts - pts.mean(0)).T)
        evals = np.linalg.eigvalsh(cov)
        major = 2 * 2 * math.sqrt(max(evals[-1], 0.0))  # ~full extent (2 sigma each side)
        streaks[fstr] = {"phase": g["phase"], "componentDistPx": round(bestd, 1),
                         "areaPx": int(stats[best, cv2.CC_STAT_AREA]),
                         "majorAxisPx": round(major, 1)}

    # GT errors.
    errors = {}
    for fstr, g in meta["gt"].items():
        i = int(fstr)
        if i in accepted:
            gx, gy = g["x"] / 1000 * WORK_W, g["y"] / 1000 * WORK_H
            px, py = accepted[i]
            errors[fstr] = {"phase": g["phase"],
                            "errPx": round(math.hypot(px - gx, py - gy), 1),
                            "errPerMilleDiag": round(math.hypot(px - gx, py - gy) / math.hypot(WORK_W, WORK_H) * 1000, 1)}
        else:
            errors[fstr] = {"phase": g["phase"], "errPx": None, "note": "tracker lost on this frame"}

    # Physical displacement between consecutive GT annotations (px/frame at
    # working scale) — the association radius any tracker must survive.
    gt_keys = sorted(int(k) for k in meta["gt"])
    gt_disp = []
    for a, b in zip(gt_keys, gt_keys[1:]):
        ga, gb = meta["gt"][str(a)], meta["gt"][str(b)]
        d = math.hypot((gb["x"] - ga["x"]) / 1000 * WORK_W, (gb["y"] - ga["y"]) / 1000 * WORK_H)
        gt_disp.append({"from": a, "to": b, "frames": b - a, "pxPerFrame": round(d / (b - a), 1)})

    total = len(idxs)
    got = len(accepted)
    # Longest consecutive run.
    longest, run = 0, 0
    for i in idxs:
        run = run + 1 if i in accepted else 0
        longest = max(longest, run)
    return {
        "windowFiles": meta["windowFiles"], "fps": meta["fps"],
        "framesInWindow": total, "framesTracked": got,
        "coverage": round(got / total, 3),
        "longestRunFrames": longest, "longestRunSec": round(longest / meta["fps"], 3),
        "lostFrames": lost, "gtErrors": errors, "streaks": streaks, "gtDisplacement": gt_disp,
        "tracked": {str(k): [round(v[0], 1), round(v[1], 1)] for k, v in sorted(accepted.items())},
    }


def template_track(frames_dir, meta, seed_file, span, refresh=True):
    """NCC template tracking seeded at the GT clubhead point of seed_file.

    Patch 61x61 around the seed point; search radius 90 px around the
    linear prediction; accept peak >= 0.45; template refreshes from the
    accepted patch when peak >= 0.6. Tracks both directions over +/- span
    frames and reports lock fraction + per-frame displacement.
    """
    frames = {}
    def gray(i):
        if i not in frames:
            frames[i] = load_gray(frames_dir, i)
        return frames[i]
    g = meta["gt"][str(seed_file)]
    sx, sy = g["x"] / 1000 * WORK_W, g["y"] / 1000 * WORK_H
    half = 30
    def patch(img, cx, cy):
        cx, cy = int(round(cx)), int(round(cy))
        x0, y0 = max(cx - half, 0), max(cy - half, 0)
        return img[y0:cy + half + 1, x0:cx + half + 1], (cx - x0, cy - y0)
    tmpl, _ = patch(gray(seed_file), sx, sy)
    results = {seed_file: (sx, sy, 1.0)}
    for direction in (1, -1):
        tmpl_d, _ = patch(gray(seed_file), sx, sy)
        pos = [(seed_file, sx, sy), (seed_file, sx, sy)]  # (idx, x, y) x2 for velocity
        for step in range(1, span + 1):
            i = seed_file + direction * step
            if i < meta["windowFiles"][0] or i > meta["windowFiles"][1] + 30:
                break
            try:
                img = gray(i)
            except FileNotFoundError:
                break
            (li, lx, ly), (_, qx, qy) = pos[-1], pos[-2]
            vx, vy = lx - qx, ly - qy
            px, py = lx + vx, ly + vy
            R = 90
            x0, y0 = max(int(px) - R, 0), max(int(py) - R, 0)
            x1, y1 = min(int(px) + R, WORK_W), min(int(py) + R, WORK_H)
            region = img[y0:y1, x0:x1]
            if region.shape[0] < tmpl_d.shape[0] or region.shape[1] < tmpl_d.shape[1]:
                break
            res = cv2.matchTemplate(region, tmpl_d, cv2.TM_CCOEFF_NORMED)
            _, peak, _, loc = cv2.minMaxLoc(res)
            if peak < 0.45:
                break
            cx, cy = x0 + loc[0] + half, y0 + loc[1] + half
            results[i] = (float(cx), float(cy), float(peak))
            pos.append((i, float(cx), float(cy)))
            if refresh and peak >= 0.6:
                tmpl_d, _ = patch(img, cx, cy)
    return results


def template_summary(frames_dir, meta, seed_file, span, refresh=True):
    res = template_track(frames_dir, meta, seed_file, span, refresh=refresh)
    lo, hi = seed_file - span, seed_file + span
    in_span = [i for i in range(lo, hi + 1)]
    locked = [i for i in in_span if i in res]
    disps = []
    ks = sorted(res)
    for a, b in zip(ks, ks[1:]):
        if b - a == 1:
            disps.append(round(math.hypot(res[b][0] - res[a][0], res[b][1] - res[a][1]), 1))
    errs = {}
    for fstr, g in meta["gt"].items():
        i = int(fstr)
        if i in res:
            gx, gy = g["x"] / 1000 * WORK_W, g["y"] / 1000 * WORK_H
            errs[fstr] = round(math.hypot(res[i][0] - gx, res[i][1] - gy), 1)
    return {"seedFile": seed_file, "span": span, "lockedOfSpan": f"{len(locked)}/{len(in_span)}",
            "lockedFrames": locked, "perFrameDisplacementPx": disps, "gtErrPx": errs}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--frames-a", required=True)
    ap.add_argument("--frames-b", required=True)
    ap.add_argument("--gt", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    gt = json.load(open(args.gt))
    results = {}
    for name, fdir in (("A", args.frames_a), ("B", args.frames_b)):
        results[name] = track_clip(fdir, gt["clips"][name])
        print(name, "coverage", results[name]["coverage"],
              "longest run", results[name]["longestRunFrames"],
              "GT errors", {k: v.get("errPx") for k, v in results[name]["gtErrors"].items()})
    # Template tracking from operationally relevant seeds: address,
    # takeaway-waist (the Stage 1 keyframe) and a downswing frame — each in
    # a refreshing-template variant and a fixed-template variant.
    seeds = {"A": [(12, 12), (15, 12), (36, 6)], "B": [(15, 12), (19, 12), (55, 6)]}
    for name, fdir in (("A", args.frames_a), ("B", args.frames_b)):
        runs = []
        for s, span in seeds[name]:
            runs.append({**template_summary(fdir, gt["clips"][name], s, span, refresh=True), "refresh": True})
            runs.append({**template_summary(fdir, gt["clips"][name], s, span, refresh=False), "refresh": False})
        results[name]["template"] = runs
        for t in runs:
            print(name, "template seed", t["seedFile"], "refresh" if t["refresh"] else "fixed  ",
                  "locked", t["lockedOfSpan"], "gtErr", t["gtErrPx"])
    json.dump(results, open(args.out, "w"), indent=1)
    print("wrote", args.out)


if __name__ == "__main__":
    main()

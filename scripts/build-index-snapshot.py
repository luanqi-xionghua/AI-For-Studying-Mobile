#!/usr/bin/env python3
"""预构建手机端加速资料索引快照 materials-index.v2.json.gz（仅依赖 Python 标准库）。

与桌面端 backend/services/material_index.py 保持完全一致的过滤、课程提取、网盘表解析与白名单校验；
支持读取上一次的快照作为单源容错兜底，确保任一上游偶发抖动时不会清空该来源的目录。
"""

from __future__ import annotations

import argparse
import base64
import gzip
import hashlib
import io
import json
import os
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import quote, urlsplit

GITHUB_REPOS = {
    "openise": ("changyicheng1234/OpenISE", "main"),
    "sysu": ("sysuexam/SYSU-Exam", "master"),
    "sysu-docs": ("luanqi-xionghua/AI-For-Studying-resourse-index", "main"),
}
GITHUB_PREFIX = {"openise": "oi", "sysu": "sy", "sysu-docs": "sd"}
SOURCE_ORDER = ("openise", "sysu", "arxiv", "arxiv-pkg", "sysu-docs")
ARXIV_ORIGIN = "https://arxiv.jaison.ink"
OPEN_HOSTS = frozenset({"github.com", "arxiv.jaison.ink", "pan.baidu.com"})
DOC_EXT = frozenset("pdf doc docx ppt pptx xls xlsx md txt html htm caj zip rar 7z".split())
IMG_EXT = frozenset("jpg jpeg png bmp webp heic".split())
BINARY_EXT = frozenset("pdf doc docx ppt pptx xls xlsx caj zip rar 7z".split())
SKIP_NAMES = frozenset({"readme.md", "license", "license.md", ".gitkeep"})
SYSU_DOCS_SKIP_NAMES = frozenset({"说明.txt", "文件清单.csv"})
SYSU_DOCS_XLSX_DIR = "SYSU-DOCS-Original"
ARXIV_CATEGORY = {"study_material": "学习资料", "past_exam": "往年试题", "experience": "经验分享"}
ARXIV_SUBCATEGORY = {
    "lecture": "课件讲义", "summary": "复习总结", "notes": "笔记",
    "past_exam": "往年试题", "mock_exam": "模拟题",
    "exam_answer": "试题答案", "textbook_answer": "课后答案",
}
GRADE_DIR = re.compile(r"^大[一二三四五][上下]$")
BAIDU_PAN_URL_RE = re.compile(r"https://pan\.baidu\.com/s/[A-Za-z0-9_-]{8,64}(?:\?pwd=[A-Za-z0-9]{4,8})?")
BAIDU_PWD_RE = re.compile(r"提取码\s*[:：]\s*([A-Za-z0-9]{4,8})")
BAIDU_SHARE_NAME_RE = re.compile(r"通过网盘分享的文件\s*[:：]\s*([^\r\n]+)")
CELL_COL_RE = re.compile(r"^([A-Z]+)")
XLSX_NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
USER_AGENT = "YueqianXingqiong-SnapshotBuilder/1.0"


def nfkc(text):
    if not isinstance(text, str):
        return ""
    raw = unicodedata.normalize("NFKC", text)
    kept = "".join(ch for ch in raw if unicodedata.category(ch) not in ("Cc", "Cf"))
    return " ".join(kept.split())


def stem(name):
    t = nfkc(name)
    dot = t.rfind(".")
    return t[:dot] if dot > 0 else t


def clip(text, limit):
    return nfkc(text)[:limit]


def encode_path(path):
    return "/".join(quote(seg, safe="") for seg in path.split("/"))


def valid_open_url(url):
    if not isinstance(url, str) or not url:
        return ""
    parts = urlsplit(url)
    if (parts.scheme != "https" or parts.hostname not in OPEN_HOSTS
            or parts.username or parts.password or parts.port not in (None, 443)
            or parts.fragment):
        return ""
    return url


def course_index(path, source):
    parts = path.split("/")
    if source == "sysu":
        return 0 if len(parts) >= 2 else -1
    if source == "sysu-docs":
        if len(parts) >= 3:
            return 1
        return 0 if len(parts) == 2 else -1
    for i, seg in enumerate(parts[:-1]):
        if seg == "往届课程" and i + 2 <= len(parts) - 1:
            return i + 1
    for i, seg in enumerate(parts[:-1]):
        if GRADE_DIR.match(seg) and i + 2 <= len(parts) - 1:
            return i + 1
    return -1


def github_course(path, source):
    idx = course_index(path, source)
    return clip(path.split("/")[idx], 60) if idx >= 0 else ""


def github_category(path, source):
    idx = course_index(path, source)
    if idx < 0:
        return ""
    parts = path.split("/")
    if source == "sysu-docs":
        extras = []
        if idx >= 1:
            extras.append("网上打印店资料" if parts[0] == "SYSU-DOCS-Kang" else parts[0])
        extras.extend(parts[idx + 1:-1])
        return clip(" / ".join(extras), 120)
    return clip(" / ".join(parts[idx + 1:-1]), 120)


def is_junk(rec):
    if rec[7] == "pan":
        return not rec[2] or not rec[11]
    if rec[8] < 256:
        return True
    if rec[7] in BINARY_EXT and rec[8] < 1024:
        return True
    if not rec[2]:
        return True
    return stem(rec[6]).lower() in ("readme", "license")


def make_tuple(ident, source, title, course, category, path, file_name, ext, size, count, year, url):
    safe_url = valid_open_url(url)
    if not safe_url:
        return None
    row = [
        ident, source, clip(title, 200), clip(course, 60), clip(category, 120),
        clip(path, 500), clip(file_name, 200), ext[:10], max(0, int(size or 0)),
        max(1, int(count or 1)), year, safe_url,
    ]
    return None if is_junk(row) else row


def http_get(url, headers=None, timeout=25):
    req_headers = {"User-Agent": USER_AGENT}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, headers=req_headers)
    last_err = None
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.status, resp.read()
        except urllib.error.HTTPError as exc:
            if exc.code in (500, 502, 503, 504) and attempt < 2:
                time.sleep(1.0 * (attempt + 1))
                last_err = exc
                continue
            raise
        except Exception as exc:
            last_err = exc
            if attempt < 2:
                time.sleep(1.0 * (attempt + 1))
                continue
            raise
    raise last_err


def parse_baidu_xlsx(raw_bytes):
    with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
        names = set(zf.namelist())
        shared = []
        if "xl/sharedStrings.xml" in names:
            root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in root.findall("m:si", XLSX_NS):
                shared.append("".join(t.text or "" for t in si.findall(".//m:t", XLSX_NS)))
        rows = []
        seen = set()
        for name in sorted(n for n in names if n.startswith("xl/worksheets/sheet") and n.endswith(".xml")):
            root = ET.fromstring(zf.read(name))
            for row in root.findall(".//m:sheetData/m:row", XLSX_NS):
                cols = {}
                for cell in row.findall("m:c", XLSX_NS):
                    m = CELL_COL_RE.match(cell.attrib.get("r", ""))
                    if not m:
                        continue
                    t = cell.attrib.get("t", "")
                    if t == "inlineStr":
                        cols[m.group(1)] = "".join(n.text or "" for n in cell.findall(".//m:t", XLSX_NS))
                    else:
                        v = cell.find("m:v", XLSX_NS)
                        if v is not None and v.text is not None:
                            cols[m.group(1)] = shared[int(v.text)] if t == "s" else v.text
                course = nfkc(cols.get("A", ""))
                share_text = cols.get("B", "")
                if not course or not share_text:
                    continue
                um = BAIDU_PAN_URL_RE.search(share_text)
                if not um:
                    continue
                url = um.group(0)
                pm = BAIDU_PWD_RE.search(share_text)
                pwd = pm.group(1) if pm else (url.split("?pwd=", 1)[1] if "?pwd=" in url else "")
                if pwd and "?pwd=" not in url:
                    url = f"{url}?pwd={pwd}"
                if not valid_open_url(url):
                    continue
                key = (course.lower(), url)
                if key in seen:
                    continue
                seen.add(key)
                sm = BAIDU_SHARE_NAME_RE.search(share_text)
                share_name = nfkc(sm.group(1)) if sm else ""
                category = f"SYSU-DOCS · 百度网盘 · 提取码 {pwd}" if pwd else "SYSU-DOCS · 百度网盘"
                ident = "sdp:" + hashlib.sha1(f"{course}|{url}".encode("utf-8")).hexdigest()[:15]
                rec = make_tuple(
                    ident, "sysu-docs", f"{course}（百度网盘资料）", course, category,
                    share_name, f"{course}.pan", "pan", 0, 1, None, url,
                )
                if rec:
                    rows.append(rec)
    return rows


def fetch_github(source, token):
    repo, branch = GITHUB_REPOS[source]
    headers = {"Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    url = f"https://api.github.com/repos/{repo}/git/trees/{branch}?recursive=1"
    _, raw = http_get(url, headers=headers)
    data = json.loads(raw.decode("utf-8"))
    tree = data.get("tree") or []
    prefix = GITHUB_PREFIX[source]

    skip_paths = set()
    extra_rows = []
    if source == "sysu-docs":
        for node in tree:
            p = node.get("path", "")
            if node.get("type") == "blob" and p.startswith(SYSU_DOCS_XLSX_DIR + "/") and p.lower().endswith(".xlsx"):
                raw_url = f"https://raw.githubusercontent.com/{repo}/{branch}/{encode_path(p)}"
                try:
                    _, xbytes = http_get(raw_url)
                except Exception:
                    sha = node.get("sha", "")
                    _, bjson = http_get(f"https://api.github.com/repos/{repo}/git/blobs/{sha}", headers=headers)
                    xbytes = base64.b64decode(json.loads(bjson.decode("utf-8"))["content"])
                extra_rows.extend(parse_baidu_xlsx(xbytes))
                skip_paths.add(p)

    rows = []
    images = {}
    for node in tree:
        if node.get("type") != "blob":
            continue
        path = node.get("path", "")
        size = int(node.get("size") or 0)
        parts = path.split("/")
        if (len(parts) < 2 or any(s.startswith(".") for s in parts)
                or parts[0] == "scripts" or parts[-1].lower() in SKIP_NAMES or size <= 0):
            continue
        if path in skip_paths:
            continue
        if source == "sysu-docs" and parts[-1].lower() in SYSU_DOCS_SKIP_NAMES:
            continue
        file_name = parts[-1]
        dot = file_name.rfind(".")
        ext = file_name[dot + 1:].lower() if dot > 0 else ""
        if ext in DOC_EXT:
            ident = f"{prefix}:{hashlib.sha1(path.encode('utf-8')).hexdigest()[:16]}"
            rec = make_tuple(
                ident, source, stem(file_name), github_course(path, source),
                github_category(path, source), "", file_name, ext, size, 1, None,
                f"https://github.com/{repo}/blob/{branch}/{encode_path(path)}",
            )
            if rec:
                rows.append(rec)
        elif ext in IMG_EXT and source == "sysu":
            images.setdefault("/".join(parts[:-1]), []).append((path, file_name, ext, size))

    for directory, group in images.items():
        if len(group) == 1:
            path, file_name, ext, size = group[0]
            ident = f"{prefix}:{hashlib.sha1(path.encode('utf-8')).hexdigest()[:16]}"
            rec = make_tuple(
                ident, source, stem(file_name), github_course(path, source),
                github_category(path, source), "", file_name, ext, size, 1, None,
                f"https://github.com/{repo}/blob/{branch}/{encode_path(path)}",
            )
        else:
            name = directory.rsplit("/", 1)[-1]
            ident = f"{prefix}:d{hashlib.sha1(directory.encode('utf-8')).hexdigest()[:15]}"
            rec = make_tuple(
                ident, source, f"{name}（{len(group)} 张图片）", github_course(directory, source),
                github_category(directory, source), "", directory, "images",
                sum(x[3] for x in group), len(group), None,
                f"https://github.com/{repo}/tree/{branch}/{encode_path(directory)}",
            )
        if rec:
            rows.append(rec)

    rows.extend(extra_rows)
    return rows


def fetch_arxiv(kind):
    path = "materials" if kind == "material" else "packages"
    source = "arxiv" if kind == "material" else "arxiv-pkg"

    def get_page(num):
        url = f"{ARXIV_ORIGIN}/api/{path}?page={num}&page_size=100"
        _, raw = http_get(url)
        return json.loads(raw.decode("utf-8"))

    first = get_page(1)
    total_pages = min(200, max(1, int(first.get("total_pages") or 1)))
    batches = [first]
    if total_pages > 1:
        with ThreadPoolExecutor(max_workers=3) as pool:
            batches.extend(list(pool.map(get_page, range(2, total_pages + 1))))

    items = []
    seen = set()
    for batch in batches:
        for item in batch.get("items") or []:
            ident = item.get("id") if isinstance(item, dict) else None
            if ident in seen:
                continue
            seen.add(ident)
            items.append(item)

    rows = []
    for item in items:
        try:
            ident = int(item.get("id"))
        except (TypeError, ValueError):
            continue
        file_name = nfkc(item.get("file_name") or "")
        title = nfkc(item.get("title") or "") or stem(file_name)
        if ident <= 0 or not title:
            continue
        dot = file_name.rfind(".")
        ext = file_name[dot + 1:].lower() if dot > 0 else ""
        year = item.get("year")
        if not isinstance(year, int) or not 1950 <= year <= 2100:
            year = None
        if kind == "package":
            rec = make_tuple(
                f"axp:{ident}", source, title, nfkc(item.get("course_name") or ""),
                "课程资料包", nfkc(item.get("description") or ""), file_name,
                ext or "zip", item.get("file_size") or 0, 1, None,
                f"{ARXIV_ORIGIN}/package/{ident}",
            )
        else:
            cat = nfkc(item.get("category") or "")
            sub = nfkc(item.get("sub_category") or "")
            label = " ".join(p for p in (ARXIV_CATEGORY.get(cat, ""), ARXIV_SUBCATEGORY.get(sub, "")) if p)
            if not (ext in DOC_EXT or (ext in IMG_EXT and cat == "past_exam")):
                continue
            rec = make_tuple(
                f"axm:{ident}", source, title, nfkc(item.get("course_name") or ""),
                label, nfkc(item.get("description") or ""), file_name, ext,
                item.get("file_size") or 0, 1, year, f"{ARXIV_ORIGIN}/material/{ident}",
            )
        if rec:
            rows.append(rec)
    return rows


def load_previous(path):
    if not path or not Path(path).is_file():
        return {}
    try:
        raw = gzip.decompress(Path(path).read_bytes())
        data = json.loads(raw.decode("utf-8"))
        by_src = {k: [] for k in SOURCE_ORDER}
        for row in data.get("records") or []:
            if isinstance(row, list) and len(row) >= 12 and row[1] in by_src:
                by_src[row[1]].append(row)
        return by_src
    except Exception:
        return {}


def main():
    parser = argparse.ArgumentParser(description="Build compressed materials snapshot")
    parser.add_argument("--out", default="snapshot-out", help="Output directory")
    parser.add_argument("--previous", default="", help="Optional previous .json.gz for fault tolerance")
    args = parser.parse_args()

    token = os.environ.get("GITHUB_TOKEN", "").strip()
    prev = load_previous(args.previous)
    now_ms = int(time.time() * 1000)

    tasks = [
        ("openise", lambda: fetch_github("openise", token)),
        ("sysu", lambda: fetch_github("sysu", token)),
        ("arxiv", lambda: fetch_arxiv("material")),
        ("arxiv-pkg", lambda: fetch_arxiv("package")),
        ("sysu-docs", lambda: fetch_github("sysu-docs", token)),
    ]

    all_rows = []
    sources_meta = {}
    ok_count = 0

    for key, fn in tasks:
        try:
            rows = fn()
            ok_count += 1
            all_rows.extend(rows)
            sources_meta[key] = {"count": len(rows), "syncedAt": now_ms, "ok": True, "error": "", "warning": ""}
            print(f"[ok] {key}: {len(rows)} records")
        except Exception as exc:
            fallback = prev.get(key) or []
            all_rows.extend(fallback)
            sources_meta[key] = {"count": len(fallback), "syncedAt": 0, "ok": False, "error": str(exc)[:120], "warning": ""}
            print(f"[warn] {key} failed ({exc}), kept {len(fallback)} previous records", file=sys.stderr)

    if ok_count == 0:
        print("All sources failed, aborting snapshot update.", file=sys.stderr)
        sys.exit(1)

    payload = {
        "schemaVersion": 2,
        "generatedAt": now_ms,
        "sources": sources_meta,
        "records": all_rows,
    }
    raw_json = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    gz_bytes = gzip.compress(raw_json, compresslevel=9)

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "materials-index.v2.json.gz").write_bytes(gz_bytes)
    (out_dir / "materials-index.meta.json").write_text(
        json.dumps({"schemaVersion": 2, "generatedAt": now_ms, "totalRaw": len(all_rows), "gzBytes": len(gz_bytes), "sources": sources_meta}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    (out_dir / "index.html").write_text(
        f"<!doctype html><meta charset='utf-8'><title>阅迁星穹 资料索引快照</title>"
        f"<p>Snapshot v2 · {len(all_rows)} records · {len(gz_bytes)} bytes gzip</p>",
        encoding="utf-8",
    )
    print(f"Wrote {out_dir / 'materials-index.v2.json.gz'} ({len(gz_bytes):,} bytes, {len(all_rows)} raw records)")


if __name__ == "__main__":
    main()

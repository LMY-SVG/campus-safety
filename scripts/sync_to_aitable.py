#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
校区安全隐患排查 —— 小程序云端数据 → 钉钉 AI 表格 增量同步

配置：
    所有敏感项（publishableKey、钉钉 Base ID、5 张表 ID）一律从环境变量读取，
    仓库里不留明文。首次使用请复制 .env.example 为 .env 并填写，脚本会自动加载。
    .env 已被 .gitignore 排除，不会提交。

用法：
    python scripts/sync_to_aitable.py                          # HTTP 模式，需 WB_ACCESS_TOKEN
    python scripts/sync_to_aitable.py --dry-run                # 只统计差异，不写钉钉
    python scripts/sync_to_aitable.py --full                   # 忽略本地状态，全量重建（会重复建记录，慎用）
    python scripts/sync_to_aitable.py --dump-dir <目录>        # 离线模式，从本地 JSON 读数据

两种数据来源：
    HTTP 模式   直连 PostgREST。匿名读权限已关闭，必须提供 WB_ACCESS_TOKEN（登录态，约 1 小时过期）。
    离线模式    从 --dump-dir 下的 <表名>.json 读取，不需要任何登录态。自动化任务用这种方式：
                由 Agent 通过云数据库管理通道先行导出，再交给本脚本写钉钉。

图片说明：
    隐患图片 / 维修前后图片 存在 WorkBuddy 云存储的私有桶里，取临时访问链接需要登录态。
    设置 WB_ACCESS_TOKEN 后，脚本会自动签名并把图片写入钉钉附件列；
    未设置时只同步文字，图片记入「待补图片」计数。
"""

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

# ---------- 基础配置（敏感项一律走环境变量，仓库里不留明文） ----------
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def load_dotenv(path):
    """极简 .env 解析：KEY=VALUE，忽略注释与空行，已存在的环境变量优先。"""
    if not os.path.isfile(path):
        return
    try:
        with open(path, "r", encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, value = line.split("=", 1)
                key = key.strip()
                value = value.strip().strip('"').strip("'")
                if key and key not in os.environ:
                    os.environ[key] = value
    except OSError:
        pass


load_dotenv(os.path.join(ROOT, ".env"))


def _env(name, default=""):
    return (os.environ.get(name) or "").strip() or default


ENDPOINT = _env("WB_ENDPOINT", "https://mp-api.app.workbuddy.host")
PUBLISHABLE_KEY = _env("WB_PUBLISHABLE_KEY")
BASE_ID = _env("DT_BASE_ID")

STATE_PATH = os.path.join(ROOT, ".workbuddy", "sync", "state.json")
LOG_PATH = os.path.join(ROOT, ".workbuddy", "sync", "sync.log")

DT_TABLES = {
    "campus": _env("DT_TABLE_CAMPUS"),
    "hazard": _env("DT_TABLE_HAZARD"),
    "idle": _env("DT_TABLE_IDLE"),
    "repair": _env("DT_TABLE_REPAIR"),
    "urge": _env("DT_TABLE_URGE"),
}

# 必填项：缺失时直接退出，避免拿着空 ID 去调钉钉
REQUIRED_ENV = [
    ("WB_PUBLISHABLE_KEY", "WorkBuddy 云服务 publishableKey"),
    ("DT_BASE_ID", "钉钉 AI 表格 Base ID"),
    ("DT_TABLE_CAMPUS", "钉钉「校区清单」表 ID"),
    ("DT_TABLE_HAZARD", "钉钉「隐患排查明细」表 ID"),
    ("DT_TABLE_IDLE", "钉钉「闲置物品」表 ID"),
    ("DT_TABLE_REPAIR", "钉钉「已帮助维修」表 ID"),
    ("DT_TABLE_URGE", "钉钉「催办记录」表 ID"),
]

# 设置后 cloud_scan 改从本地 JSON 目录读数据，不走 HTTP（无需登录态）
DUMP_DIR = ""

# 校区清单字段
CAMPUS_F = {
    "id": "kNl6BLr",
    "status": "7n32ut5",
    "inspector": "x9wiejS",
    "date": "rnGMUgA",
    "hazard": "r8lBdlz",
    "pending": "8IEG2Mj",
    "idle": "ViG3gGo",
    "repair": "SMtPMcG",
    "updated": "ilYnjVZ",
}

# 隐患排查明细字段
HAZARD_F = {
    "code": "xEb6e3D",
    "campus_id": "pv6nDgH",
    "region": "ZKf1bNt",
    "area": "xAbrs73",
    "campus_name": "dUdFzwc",
    "category": "fCYIUgL",
    "checkpoint": "nXOMgMf",
    "description": "6a1whFm",
    "images": "o58YkDN",
    "suggestion": "bl23Lle",
    "inspector": "CnMEb2p",
    "date": "iQ9d6HV",
    "track": "NW2vYuj",
    "report_date": "YhbE3xn",
    "finish_date": "QLUbpJF",
    "cost": "fpYY2Kz",
    "remark": "7dRwOXH",
}

# 闲置物品字段
IDLE_F = {
    "code": "AOHxL8n",
    "campus_id": "EJfNSmt",
    "campus_name": "n6cSBi9",
    "has_item": "vndpyEy",
    "item_name": "pDZ0r0G",
    "model": "urmLZlL",
    "qty": "6SRHjFu",
    "inspector": "OTtwo59",
    "date": "S57ojlo",
}

# 已帮助维修字段
REPAIR_F = {
    "code": "GzX4pgc",
    "campus_id": "g1B3l8h",
    "campus_name": "miv522E",
    "location": "tXAqYYt",
    "content": "gf6Rls0",
    "qty": "Onstiep",
    "before": "HYqFB9o",
    "after": "OmkoLf0",
    "inspector": "pTnjlGC",
    "date": "MZrgMTV",
}

# 催办记录字段
URGE_F = {
    "code": "U86BttJ",
    "campus_id": "s78khVr",
    "campus_name": "oa1omPJ",
    "leader": "xWST8WB",
    "pending": "KYZdLaZ",
    "method": "c0Btxy0",
    "time": "X37xe9B",
    "urgier": "5dk22PY",
    "note": "KeIHJMh",
}

SUGGEST_REPAIR = ("申请维修", "申请紧急维修")


# ---------- 通用小工具 ----------
def log(msg):
    line = str(msg)
    print(line)
    try:
        os.makedirs(os.path.dirname(LOG_PATH), exist_ok=True)
        with open(LOG_PATH, "a", encoding="utf-8") as fh:
            fh.write(line + "\n")
    except OSError:
        pass


def load_state():
    if not os.path.exists(STATE_PATH):
        return {"counters": {}, "records": {}}
    try:
        with open(STATE_PATH, encoding="utf-8") as fh:
            data = json.load(fh)
    except (OSError, ValueError):
        return {"counters": {}, "records": {}}
    data.setdefault("counters", {})
    data.setdefault("records", {})
    return data


def save_state(state):
    os.makedirs(os.path.dirname(STATE_PATH), exist_ok=True)
    tmp = STATE_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(state, fh, ensure_ascii=False, indent=1)
    os.replace(tmp, STATE_PATH)


def next_code(state, prefix):
    seq = int(state["counters"].get(prefix, 0)) + 1
    state["counters"][prefix] = seq
    return "%s%04d" % (prefix, seq)


def digest(cells):
    raw = json.dumps(cells, ensure_ascii=False, sort_keys=True)
    return hashlib.md5(raw.encode("utf-8")).hexdigest()


def norm(value):
    """把日期 / 时间统一成 2026-01-02 或 2026-01-02 15:04 文本，空值返回空串。"""
    if value is None:
        return ""
    text = str(value)
    if len(text) >= 16 and text[4] == "-" and text[10] in ("T", " "):
        return text[:16].replace("T", " ")
    if len(text) >= 10 and text[4] == "-":
        return text[:10]
    return text


def fmt_money(value):
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


# ---------- 读数据（本地 dump 优先，否则走 HTTP） ----------
def load_dump(table):
    path = os.path.join(DUMP_DIR, table + ".json")
    if not os.path.isfile(path):
        # 文件缺失绝不等于「空表」——否则一次导出失败就会把钉钉记录全删光
        raise SystemExit(
            "缺少 dump 文件：%s\n"
            "离线模式下每张表都必须有对应 JSON 文件；确属空表请写 []。" % path
        )
    with open(path, "r", encoding="utf-8") as fh:
        data = json.load(fh)
    if isinstance(data, dict):
        data = data.get("rows") or data.get("data") or []
    return data if isinstance(data, list) else []


def cloud_get(table, params):
    query = urllib.parse.urlencode(params, safe="*.,()")
    url = "%s/.cloud/database/rest/%s?%s" % (ENDPOINT, table, query)
    req = urllib.request.Request(url, method="GET")
    req.add_header("x-wb-webapp-access-key", PUBLISHABLE_KEY)
    token = os.environ.get("WB_ACCESS_TOKEN", "").strip()
    if token:
        # 匿名读权限已关闭，HTTP 方式必须带登录态
        req.add_header("Authorization", "Bearer " + token)
    req.add_header("Accept", "application/json")
    with urllib.request.urlopen(req, timeout=30) as resp:
        body = resp.read().decode("utf-8")
    data = json.loads(body) if body else []
    if isinstance(data, dict):
        if data.get("message"):
            raise RuntimeError("云端读取失败 %s: %s" % (table, data.get("message")))
        data = []
    return data


def cloud_scan(table, order="created_at.asc"):
    if DUMP_DIR:
        return load_dump(table)
    rows, offset, page = [], 0, 500
    while True:
        batch = cloud_get(table, {"select": "*", "order": order, "limit": page, "offset": offset})
        rows.extend(batch)
        if len(batch) < page:
            break
        offset += page
    return rows


# ---------- 图片签名 ----------
def sign_image(path):
    token = os.environ.get("WB_ACCESS_TOKEN", "").strip()
    if not token or not path:
        return ""
    url = "%s/.cloud/storage/object/sign/%s" % (ENDPOINT, urllib.parse.quote(path))
    body = json.dumps({"expiresIn": 3600}).encode("utf-8")
    req = urllib.request.Request(url, data=body, method="POST")
    req.add_header("x-wb-webapp-access-key", PUBLISHABLE_KEY)
    req.add_header("Authorization", "Bearer " + token)
    req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        signed = data.get("signedUrl") or data.get("signedURL") or ""
        if not signed:
            return ""
        if signed.startswith("/"):
            return ENDPOINT + "/.cloud/storage" + signed
        return signed
    except (urllib.error.URLError, ValueError) as err:
        log("  图片签名失败 %s: %s" % (path, err))
        return ""


def attachments(paths, counter):
    paths = [p for p in (paths or []) if p]
    if not paths:
        return None
    urls = []
    for path in paths:
        signed = sign_image(path)
        if signed:
            urls.append({"url": signed})
        else:
            counter["images_pending"] += 1
    return urls or None


# ---------- 钉钉 AI 表格 ----------
def dws_runner():
    """Git Bash 里的 dws 是 sh 脚本，Python 直接调用会静默失败，这里改成 node + dws.js。"""
    node = os.environ.get("DWS_NODE") or shutil.which("node")
    candidates = [
        os.environ.get("DWS_JS", ""),
        os.path.join(
            os.path.expanduser("~"),
            ".workbuddy", "binaries", "node", "cli-connector-packages",
            "node_modules", "dingtalk-workspace-cli", "bin", "dws.js",
        ),
    ]
    for path in candidates:
        if path and os.path.exists(path) and node:
            return [node, path]
    found = shutil.which("dws")
    return [found] if found else []


DWS_BASE = None


def dws(args, records=None):
    global DWS_BASE
    if not DWS_BASE:
        DWS_BASE = dws_runner()
    if not DWS_BASE:
        raise RuntimeError("找不到 dws 命令，请确认已安装钉钉连接器")

    cmd = DWS_BASE + ["aitable"] + args + ["--format", "json"]
    tmp_path = None
    if records is not None:
        sync_dir = os.path.join(ROOT, ".workbuddy", "sync")
        os.makedirs(sync_dir, exist_ok=True)
        fd, tmp_path = tempfile.mkstemp(suffix=".json", prefix="dt_", dir=sync_dir)
        os.close(fd)
        with open(tmp_path, "w", encoding="utf-8") as fh:
            json.dump(records, fh, ensure_ascii=False)
        cmd += ["--records-file", tmp_path]
    try:
        proc = subprocess.run(
            cmd,
            shell=False,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
    finally:
        if tmp_path and os.path.exists(tmp_path):
            os.remove(tmp_path)
    out = (proc.stdout or "").strip()
    if proc.returncode != 0:
        raise RuntimeError(
            "dws %s 失败: %s %s" % (" ".join(args[:2]), out[:400], (proc.stderr or "")[:300])
        )
    if not out:
        return {}
    try:
        return json.loads(out)
    except ValueError:
        return {"raw": out}


def dws_retry(args, attempts=3, delay=1.5):
    """只用于只读查询：钉钉接口偶发失败时重试，避免整轮同步白跑。

    写操作（create/update/delete）不要用它，重放没有意义。
    """
    last = None
    for index in range(attempts):
        try:
            return dws(args)
        except RuntimeError as err:
            last = err
            if index + 1 < attempts:
                time.sleep(delay * (index + 1))
    raise last


def dt_create(table_key, records):
    if not records:
        return []
    res = dws(
        ["record", "create", "--base-id", BASE_ID, "--table-id", DT_TABLES[table_key]],
        records,
    )
    data = res.get("data", res)
    ids = (
        data.get("createdRecordIds")
        or data.get("newRecordIds")
        or data.get("recordIds")
        or []
    )
    if not ids:
        ids = [r.get("recordId") for r in (data.get("records") or []) if isinstance(r, dict)]
    return list(ids)


def dt_update(table_key, records):
    if not records:
        return
    dws(
        ["record", "update", "--base-id", BASE_ID, "--table-id", DT_TABLES[table_key]],
        records,
    )


def dt_delete(table_key, record_ids):
    record_ids = [rid for rid in record_ids if rid]
    if not record_ids:
        return
    dws(
        [
            "record",
            "delete",
            "--base-id",
            BASE_ID,
            "--table-id",
            DT_TABLES[table_key],
            "--record-ids",
            ",".join(record_ids),
            "--yes",
        ]
    )


def dt_query_all(table_key, field_ids):
    rows, cursor = [], None
    while True:
        args = [
            "record",
            "query",
            "--base-id",
            BASE_ID,
            "--table-id",
            DT_TABLES[table_key],
            "--field-ids",
            ",".join(field_ids),
            "--limit",
            "100",
        ]
        if cursor:
            args += ["--cursor", cursor]
        res = dws_retry(args)
        data = res.get("data", res)
        rows.extend(data.get("records") or [])
        cursor = data.get("nextCursor")
        if not cursor:
            break
    return rows


def cell_text(record, field_id):
    value = (record.get("cells") or {}).get(field_id)
    if isinstance(value, dict):
        return value.get("text") or value.get("name") or ""
    if isinstance(value, list):
        first = value[0] if value else None
        if isinstance(first, dict):
            return first.get("text") or first.get("name") or ""
        return str(first or "")
    return "" if value is None else str(value)


# ---------- 各实体的单元格映射 ----------
def cells_hazard(row, state):
    track = row.get("track_status")
    if track not in ("已提报流程", "不提报流程"):
        track = "待处理"
    cells = {
        HAZARD_F["campus_id"]: row.get("campus_id") or "",
        HAZARD_F["region"]: row.get("region") or "",
        HAZARD_F["area"]: row.get("area") or "",
        HAZARD_F["campus_name"]: row.get("campus_name") or "",
        HAZARD_F["category"]: row.get("category") or "",
        HAZARD_F["checkpoint"]: row.get("checkpoint") or "",
        HAZARD_F["description"]: row.get("description") or "",
        HAZARD_F["suggestion"]: row.get("suggestion") or "无",
        HAZARD_F["inspector"]: row.get("inspector") or "",
        HAZARD_F["date"]: norm(row.get("inspect_date")),
        HAZARD_F["track"]: track,
        HAZARD_F["report_date"]: norm(row.get("report_date")),
        HAZARD_F["finish_date"]: norm(row.get("finish_date")),
        HAZARD_F["remark"]: row.get("remark") or "",
    }
    cost = fmt_money(row.get("cost"))
    if cost is not None:
        cells[HAZARD_F["cost"]] = cost
    return cells


def cells_idle(row, state):
    return {
        IDLE_F["campus_id"]: row.get("campus_id") or "",
        IDLE_F["campus_name"]: row.get("campus_name") or "",
        IDLE_F["has_item"]: "有" if row.get("has_item") else "无",
        IDLE_F["item_name"]: row.get("item_name") or "",
        IDLE_F["model"]: row.get("model") or "",
        IDLE_F["qty"]: row.get("qty") or 0,
        IDLE_F["inspector"]: row.get("inspector") or "",
        IDLE_F["date"]: norm(row.get("inspect_date")),
    }


def cells_repair(row, state):
    return {
        REPAIR_F["campus_id"]: row.get("campus_id") or "",
        REPAIR_F["campus_name"]: row.get("campus_name") or "",
        REPAIR_F["location"]: row.get("location") or "",
        REPAIR_F["content"]: row.get("content") or "",
        REPAIR_F["qty"]: row.get("qty") or 0,
        REPAIR_F["inspector"]: row.get("inspector") or "",
        REPAIR_F["date"]: norm(row.get("repair_date")),
    }


def cells_urge(row, state):
    return {
        URGE_F["campus_id"]: row.get("campus_id") or "",
        URGE_F["campus_name"]: row.get("campus_name") or "",
        URGE_F["leader"]: row.get("leader") or "",
        URGE_F["pending"]: row.get("pending_count") or 0,
        URGE_F["method"]: row.get("method") or "钉钉消息",
        URGE_F["time"]: norm(row.get("created_at")),
        URGE_F["urgier"]: row.get("urgier") or "",
        URGE_F["note"]: row.get("note") or "",
    }


ENTITY_SPECS = [
    # key, 云端表, 编号前缀, 排序字段, 单元格函数, 编号字段, 附件字段与图片函数
    ("hazard", "hazards", "YH", "created_at.asc", cells_hazard, HAZARD_F["code"], (HAZARD_F["images"], lambda row: row.get("images"))),
    ("idle", "idle_items", "XZ", "created_at.asc", cells_idle, IDLE_F["code"], None),
    ("repair", "repairs", "WX", "created_at.asc", cells_repair, REPAIR_F["code"], None),
    ("urge", "urges", "CB", "created_at.asc", cells_urge, URGE_F["code"], None),
]

COUNTER = {"images_pending": 0}


def sync_entity(key, cloud_table, prefix, order, cell_fn, code_field, attach_spec, state, dry_run):
    rows = cloud_scan(cloud_table, order)
    bucket = state["records"].setdefault(key, {})
    stats = {"new": 0, "upd": 0, "same": 0, "del": 0, "cloud": len(rows)}
    creates, updates = [], []

    for row in rows:
        rid = str(row.get("id") or "")
        if not rid:
            continue

        local = bucket.get(rid)
        code = local.get("code") if local else next_code(state, prefix)

        cells = cell_fn(row, state)
        cells[code_field] = code
        stamp = digest(cells)  # 只算文字部分，图片每次签名的 URL 不同，不参与比较

        paths = []
        if attach_spec:
            field_id, getter = attach_spec
            paths = [p for p in (getter(row) or []) if p]
        paths_sig = digest(paths)

        if not local:
            if attach_spec and paths:
                urls = attachments(paths, COUNTER)
                if urls:
                    cells[attach_spec[0]] = urls
            creates.append({"cells": cells, "_rid": rid, "_code": code, "_stamp": stamp, "_paths": paths_sig})
            continue

        text_changed = local.get("stamp") != stamp
        image_changed = local.get("paths", "") != paths_sig

        if not text_changed and not image_changed:
            stats["same"] += 1
            continue

        if image_changed and attach_spec:
            urls = attachments(paths, COUNTER) if paths else []
            cells[attach_spec[0]] = urls or []

        updates.append(
            {
                "recordId": local["record"],
                "cells": cells,
                "_rid": rid,
                "_stamp": stamp,
                "_code": code,
                "_paths": paths_sig,
            }
        )

    cloud_ids = {str(r.get("id")) for r in rows if r.get("id")}
    removed = [rid for rid in bucket if rid not in cloud_ids]

    if dry_run:
        stats["new"], stats["upd"], stats["del"] = len(creates), len(updates), len(removed)
        log(
            "[dry] %-7s 云端 %d 行，新增 %d，更新 %d，删除 %d"
            % (key, stats["cloud"], stats["new"], stats["upd"], stats["del"])
        )
        return stats

    for start in range(0, len(creates), 100):
        chunk = creates[start:start + 100]
        ids = dt_create(key, [{"cells": c["cells"]} for c in chunk])
        for idx, item in enumerate(chunk):
            record_id = ids[idx] if idx < len(ids) else ""
            bucket[item["_rid"]] = {
                "record": record_id,
                "code": item["_code"],
                "stamp": item["_stamp"],
                "paths": item["_paths"],
            }
        stats["new"] += len(chunk)

    for start in range(0, len(updates), 100):
        chunk = updates[start:start + 100]
        dt_update(key, [{"recordId": c["recordId"], "cells": c["cells"]} for c in chunk])
        for item in chunk:
            bucket[item["_rid"]] = {
                "record": item["recordId"],
                "code": item["_code"],
                "stamp": item["_stamp"],
                "paths": item["_paths"],
            }
        stats["upd"] += len(chunk)

    for start in range(0, len(removed), 100):
        chunk = removed[start:start + 100]
        dt_delete(key, [bucket[rid].get("record") for rid in chunk if bucket[rid].get("record")])
        for rid in chunk:
            bucket.pop(rid, None)
        stats["del"] += len(chunk)

    log(
        "[sync] %-7s 云端 %d 行，新增 %d，更新 %d，未变 %d，删除 %d"
        % (key, stats["cloud"], stats["new"], stats["upd"], stats["same"], stats["del"])
    )
    return stats


# ---------- 校区清单聚合回写 ----------
def sync_campus(dry_run):
    inspections = cloud_scan("inspections")
    hazards = cloud_scan("hazards")
    idle_items = cloud_scan("idle_items")
    repairs = cloud_scan("repairs")

    inspected = {}
    for row in inspections:
        cid = row.get("campus_id")
        if not cid:
            continue
        cur = inspected.get(cid)
        day = norm(row.get("inspect_date"))
        if not cur or day >= cur["date"]:
            inspected[cid] = {"date": day, "inspector": row.get("inspector") or ""}

    agg = {}

    def slot(cid):
        return agg.setdefault(
            cid, {"hazard": 0, "pending": 0, "idle": 0, "repair": 0, "updated": ""}
        )

    for row in hazards:
        cid = row.get("campus_id")
        if not cid:
            continue
        item = slot(cid)
        item["hazard"] += 1
        if (row.get("suggestion") in SUGGEST_REPAIR) and not row.get("finish_date"):
            item["pending"] += 1
        item["updated"] = max(item["updated"], norm(row.get("updated_at")))

    for row in idle_items:
        cid = row.get("campus_id")
        if cid and row.get("has_item"):
            slot(cid)["idle"] += 1

    for row in repairs:
        cid = row.get("campus_id")
        if cid:
            slot(cid)["repair"] += 1

    field_ids = [CAMPUS_F["id"], CAMPUS_F["status"], CAMPUS_F["inspector"], CAMPUS_F["date"],
                 CAMPUS_F["hazard"], CAMPUS_F["pending"], CAMPUS_F["idle"], CAMPUS_F["repair"]]
    records = dt_query_all("campus", field_ids)
    log("[campus] 钉钉校区清单 %d 条（含历史重复）" % len(records))

    # 早期分批导入曾出现同一校区多条的重复行，这里保留第一条、其余清掉
    uniq, dupes = {}, []
    for rec in records:
        cid = cell_text(rec, CAMPUS_F["id"])
        if not cid:
            continue
        if cid in uniq:
            dupes.append(rec.get("recordId") or rec.get("id"))
        else:
            uniq[cid] = rec
    if dupes:
        log("[campus] 发现重复校区记录 %d 条，%s" % (len(dupes), "试运行不删除" if dry_run else "开始去重"))
        if not dry_run:
            for start in range(0, len(dupes), 100):
                dt_delete("campus", dupes[start:start + 100])

    updates = []
    for cid, rec in uniq.items():
        info = inspected.get(cid)
        item = agg.get(cid) or {"hazard": 0, "pending": 0, "idle": 0, "repair": 0, "updated": ""}
        want = {
            CAMPUS_F["status"]: "已巡查" if info else "未巡查",
            CAMPUS_F["inspector"]: (info or {}).get("inspector", ""),
            CAMPUS_F["date"]: (info or {}).get("date", ""),
            CAMPUS_F["hazard"]: item["hazard"],
            CAMPUS_F["pending"]: item["pending"],
            CAMPUS_F["idle"]: item["idle"],
            CAMPUS_F["repair"]: item["repair"],
        }
        diff = {}
        for fid, value in want.items():
            current = (rec.get("cells") or {}).get(fid)
            if isinstance(current, dict):
                current = current.get("name") or current.get("text") or ""
            current = "" if current is None else str(current)
            if isinstance(value, str):
                if current != value:
                    diff[fid] = value
            else:
                try:
                    if int(float(current or 0)) != int(value):
                        diff[fid] = value
                except (TypeError, ValueError):
                    if int(value) != 0:
                        diff[fid] = value
        if diff:
            if item["updated"]:
                diff[CAMPUS_F["updated"]] = item["updated"]
            updates.append({"recordId": rec.get("recordId") or rec.get("id"), "cells": diff})

    if dry_run:
        log("[dry] campus 需要更新 %d 条" % len(updates))
        return
    for start in range(0, len(updates), 100):
        dt_update("campus", updates[start:start + 100])
    log("[sync] campus  更新 %d 条" % len(updates))


def main():
    global DUMP_DIR
    parser = argparse.ArgumentParser(description="小程序数据同步到钉钉 AI 表格")
    parser.add_argument("--dry-run", action="store_true", help="只统计差异，不写钉钉")
    parser.add_argument("--full", action="store_true", help="忽略本地状态，全量重建记录")
    parser.add_argument(
        "--dump-dir",
        default="",
        help="从本地 JSON 目录读取表数据（离线模式，不需要登录态）",
    )
    args = parser.parse_args()

    DUMP_DIR = os.path.abspath(args.dump_dir) if args.dump_dir else ""

    missing = ["%s（%s）" % (name, desc) for name, desc in REQUIRED_ENV if not _env(name)]
    if missing:
        log("[error] 缺少环境变量，请复制 .env.example 为 .env 并填写：")
        for item in missing:
            log("        - " + item)
        return 2

    if DUMP_DIR:
        log("[mode] 离线模式，数据来源 %s" % DUMP_DIR)
    elif not os.environ.get("WB_ACCESS_TOKEN"):
        log("[error] 未设置 WB_ACCESS_TOKEN。匿名读权限已关闭，")
        log("        请提供登录态 accessToken，或改用 --dump-dir 从本地 JSON 读取。")
        return 2

    state = load_state()
    if args.full:
        state = {"counters": {}, "records": {}}

    total = {"new": 0, "upd": 0, "del": 0}
    for spec in ENTITY_SPECS:
        stats = sync_entity(*spec, state=state, dry_run=args.dry_run)
        for key in ("new", "upd", "del"):
            total[key] += stats[key]
    sync_campus(args.dry_run)

    if not args.dry_run:
        save_state(state)

    log(
        "[done] 新增 %d 条，更新 %d 条，删除 %d 条；待补图片 %d 张"
        % (total["new"], total["upd"], total["del"], COUNTER["images_pending"])
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())

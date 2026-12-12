"""抓包记录插件：把 QQ 经典餐厅相关流量写到 JSONL，便于之后筛登录令牌。

启动：mitmdump -p 8888 --listen-host 0.0.0.0 -s app/capture/mitm_addon.py
文件：app/capture/flows.jsonl（每条一行 JSON，含时间、host、路径、状态码、请求/响应片段）
"""

import base64
import json
import os
import time
from datetime import datetime, timezone

from mitmproxy import http, websocket

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
LOG_PATH = os.path.join(BASE_DIR, "flows.jsonl")
BODY_LIMIT = 8192

# 与登录/令牌相关的关键词，命中会在控制台高亮打印，便于当场看
TOKEN_HINTS = (
    "token", "access_token", "refresh_token", "code", "ticket", "auth",
    "login", "sign", "session", "openid", "open_id", "uuid", "passport",
    "key", "secret", "msdk", "qq", "wechat", "oauth",
)


def now_iso() -> str:
    return datetime.now(timezone.utc).astimezone().isoformat(timespec="milliseconds")


def clip(value) -> str:
    if value is None:
        return ""
    if isinstance(value, bytes):
        try:
            value = value.decode("utf-8", "replace")
        except Exception:
            return f"<{len(value)} bytes>"
    text = str(value)
    return text if len(text) <= BODY_LIMIT else text[:BODY_LIMIT] + f"...<cut {len(text)}>"


def headers_dict(headers) -> dict:
    out = {}
    for key, value in headers.items():
        out[key] = value
    return out


def looks_interesting(url: str, body: str) -> bool:
    haystack = f"{url} {body}".lower()
    return any(hint in haystack for hint in TOKEN_HINTS)


def write_record(record: dict) -> None:
    line = json.dumps(record, ensure_ascii=False)
    with open(LOG_PATH, "a", encoding="utf-8") as fh:
        fh.write(line + "\n")

    if record.get("kind") == "http" and looks_interesting(record.get("url", ""), record.get("response_body", "") + record.get("request_body", "")):
        preview = (record.get("request_body") or record.get("response_body") or "").replace("\n", " ")[:220]
        print(f"[HIT] {record['method']} {record['url']} -> {record.get('status')} | {preview}", flush=True)


def request(flow: http.HTTPFlow) -> None:
    flow.metadata["req_at"] = time.time()


def response(flow: http.HTTPFlow) -> None:
    record = {
        "kind": "http",
        "at": now_iso(),
        "method": flow.request.method,
        "url": flow.request.pretty_url,
        "host": flow.request.pretty_host,
        "path": flow.request.path,
        "status": flow.response.status_code if flow.response else None,
        "request_headers": headers_dict(flow.request.headers),
        "request_body": clip(flow.request.get_text(strict=False)),
        "response_headers": headers_dict(flow.response.headers) if flow.response else {},
        "response_body": clip(flow.response.get_text(strict=False)) if flow.response else "",
        "duration_ms": int((time.time() - flow.metadata.get("req_at", time.time())) * 1000),
    }
    write_record(record)


def websocket_message(flow: http.HTTPFlow) -> None:
    # mitmproxy 12 起 WebSocket 帧挂在 HTTPFlow.websocket 上
    socket = getattr(flow, "websocket", None)
    if not socket or not socket.messages:
        return
    message = socket.messages[-1]
    raw = message.content or b""
    if isinstance(raw, str):
        raw = raw.encode("utf-8", "replace")
    write_record({
        "kind": "ws",
        "at": now_iso(),
        "url": flow.request.pretty_url,
        "from_client": message.from_client,
        "content": clip(raw),
        # 二进制帧必须留原始字节，否则 protobuf 无法还原
        "content_b64": base64.b64encode(raw).decode(),
        "size": len(raw),
    })
    preview = raw[:120].decode("utf-8", "replace")
    print(f"[WS {'C->S' if message.from_client else 'S->C'}] {flow.request.pretty_host} {preview!r}", flush=True)


def error(flow: http.HTTPFlow) -> None:
    write_record({
        "kind": "error",
        "at": now_iso(),
        "url": flow.request.pretty_url if flow.request else "",
        "error": str(flow.error),
    })


def done() -> None:
    print(f"[capture] 记录写入 {LOG_PATH}", flush=True)

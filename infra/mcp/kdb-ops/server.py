#!/usr/bin/env python3
"""kdb-ops MCP server: read-only operational views of the kdb+ estate (stdlib only, streamable-http, JSON replies).

Each tool is one GET against a fixed /ops/<view> endpoint that the q process itself registered (kdb/q/common.q).
There is no q evaluation, no arbitrary query and no write path, so the agent can look but not touch.
"""
import json, os, urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# component -> host:port (q IPC port, which also serves HTTP)
PROCS = {k: v for k, v in (p.split("=") for p in os.environ.get(
    "KDB_PROCS", "tp=tp:5010,rdb=rdb:5011,hdb=hdb:5012,gw=gw:5013,feed=feed:5014").split(","))}
COMP = {"type": "string", "enum": list(PROCS), "description": "kdb process: tp, rdb, hdb, gw or feed"}

def get(comp, view):
    try:
        with urllib.request.urlopen(f"http://{PROCS[comp]}/ops/{view}", timeout=5) as r:
            return json.loads(r.read())
    except Exception as e:
        return {"error": f"{comp} unreachable or view unavailable: {e}"}

def t_list_processes(_):
    return {c: ("up" if "error" not in get(c, "status") else "DOWN") for c in PROCS}
def t_process_status(a):
    return get(a["component"], "status")
def t_tp_subscribers(_):
    return get("tp", "subscribers")
def t_tp_journal(_):
    return get("tp", "tplog")
def t_table_freshness(a):
    return get(a.get("component", "rdb"), "tables")
def t_feed_status(_):
    return get("feed", "feed")

TOOLS = {
 "list_processes": (t_list_processes, "Which kdb processes answer (tp, rdb, hdb, gw, feed).", {}),
 "process_status": (t_process_status, "Uptime, memory (.Q.w) and open handle count of one kdb process.", {"component": COMP}),
 "tp_subscribers": (t_tp_subscribers, "Tickerplant subscribers per table with queued output bytes per handle (growing queue = slow consumer).", {}),
 "tp_journal": (t_tp_journal, "Tickerplant journal (tplog) file and size in bytes.", {}),
 "table_freshness": (t_table_freshness, "In-memory tables of rdb (default) or tp: row count and age in seconds of the newest row.",
                     {"component": {**COMP, "enum": ["rdb", "tp"]}}),
 "feed_status": (t_feed_status, "Feed handler: on/off, configured rate, rows sent, last publish time.", {}),
}

def tools_list():
    out = []
    for n, (_, d, props) in TOOLS.items():
        req = [k for k in props if k == "component" and n == "process_status"]
        out.append({"name": n, "description": d,
                    "inputSchema": {"type": "object", "properties": props, "required": req},
                    "annotations": {"readOnlyHint": True}})
    return out

def rpc(m):
    meth, mid, p = m.get("method"), m.get("id"), m.get("params") or {}
    if mid is None:
        return None
    if meth == "initialize":
        res = {"protocolVersion": p.get("protocolVersion", "2025-03-26"), "capabilities": {"tools": {}},
               "serverInfo": {"name": "kdb-ops", "version": "1.0"}}
    elif meth == "tools/list":
        res = {"tools": tools_list()}
    elif meth == "tools/call":
        name = p.get("name")
        if name not in TOOLS:
            return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32602, "message": f"unknown tool {name}"}}
        try:
            data = TOOLS[name][0](p.get("arguments") or {})
            res = {"content": [{"type": "text", "text": json.dumps(data, indent=1)}], "isError": "error" in data if isinstance(data, dict) else False}
        except Exception as e:
            res = {"content": [{"type": "text", "text": str(e)}], "isError": True}
    elif meth == "ping":
        res = {}
    else:
        return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32601, "message": "method not found"}}
    return {"jsonrpc": "2.0", "id": mid, "result": res}

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        reply = rpc(body)
        if reply is None:
            self.send_response(202); self.end_headers(); return
        b = json.dumps(reply, separators=(",", ":")).encode()
        self.send_response(200); self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_GET(self):
        self.send_response(405); self.end_headers()

if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("PORT", "8080"))), H).serve_forever()

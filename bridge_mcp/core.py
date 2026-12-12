"""The stand-in tools, with no MCP in sight, so tests and the grader can call them directly.

A stand-in shaped like the public description of Providian Bridge (network, timing, flow and
packet evidence behind MCP). The real Bridge tools are not public; these names and payloads
are written for this demo and serve the synthetic plant in dataset/incidents.json.
"""
import hashlib
import json
import os

import jsonschema

HERE = os.path.dirname(os.path.abspath(__file__))
INCIDENTS = os.path.normpath(os.path.join(HERE, "..", "dataset", "incidents.json"))

WINDOW = {
    "start": {"type": "string", "format": "date-time", "description": "Window start, ISO 8601 UTC, e.g. 2026-12-01T14:00:00Z. Defaults to 60 minutes before the alarm."},
    "end": {"type": "string", "format": "date-time", "description": "Window end, ISO 8601 UTC. Defaults to 10 minutes after the alarm."},
}
ISO = r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$"
for _v in WINDOW.values():
    _v["pattern"] = ISO


def _schema(props=None, required=()):
    return {"type": "object", "properties": {**(props or {})}, "required": list(required), "additionalProperties": False}


PTP_DESCRIPTIONS = {
    "baseline": ("Timing evidence. PTP (IEEE 1588 / SMPTE ST 2059-2) status for the plant over a time window: the active and "
                 "backup grandmaster (id, clock identity, clock class), grandmaster changes, clock class changes, and the worst "
                 "offset from master per boundary clock. Use it for timing problems, grandmaster failover and lost lock."),
    # Candidate (a): the same tool, the same code, a vaguer one-line description.
    "vague": "Returns clock information.",
}

TOOLS = [
    {"name": "get_topology", "group": "network",
     "description": "Network evidence. Devices, leaf-spine links, endpoints, PTP grandmasters and every port with its description.",
     "schema": _schema()},
    {"name": "get_interface_counters", "group": "network",
     "description": ("Network evidence. Counters for one device over a time window: average and peak utilization, CRC errors, "
                     "input errors, output discards, link flaps, first error time. Optionally one interface."),
     "schema": _schema({"device": {"type": "string", "description": "Device name, e.g. leaf-2 or spine-1."},
                        "interface": {"type": "string", "description": "Interface name, e.g. Et49/1. Omit for all interfaces."}, **WINDOW},
                       ["device"])},
    {"name": "get_multicast_path", "group": "network",
     "description": "Network evidence. Current multicast forwarding path for a group or service, and path changes, IGMP prunes and joins in the window.",
     "schema": {**_schema({"group": {"type": "string", "description": "Multicast group, e.g. 239.20.1.7."},
                           "service_id": {"type": "string", "description": "Service id, e.g. svc-07."}, **WINDOW}),
                "anyOf": [{"required": ["group"]}, {"required": ["service_id"]}]}},
    {"name": "get_ptp_status", "group": "network", "description": PTP_DESCRIPTIONS["baseline"], "schema": _schema(dict(WINDOW))},
    {"name": "get_service_health", "group": "flow",
     "description": "Flow evidence. Health of ST 2110 services: status, since when, RTP sequence gaps, which receivers report loss.",
     "schema": _schema({"service_id": {"type": "string", "description": "Service id, e.g. svc-07. Omit for all services."}})},
    {"name": "list_alarms", "group": "flow",
     "description": "Flow evidence. Alarms and syslog lines in a time window, oldest first.",
     "schema": _schema({**WINDOW, "min_severity": {"type": "string", "enum": ["info", "warning", "minor", "major"]}})},
    {"name": "get_packet_loss_summary", "group": "packet",
     "description": "Packet evidence. Per-hop packet loss for one service over a window: packets expected and lost per hop, and the first hop with loss.",
     "schema": _schema({"service_id": {"type": "string", "description": "Service id, e.g. svc-07."}, **WINDOW}, ["service_id"])},
    {"name": "get_change_log", "group": "change",
     "description": "Configuration changes in a time window: change id, time, device, user, summary.",
     "schema": _schema({**WINDOW, "device": {"type": "string", "description": "Only changes on this device."}})},
]
TOOL_BY_NAME = {t["name"]: t for t in TOOLS}
ROLES = {"operator_full": {"network", "flow", "packet", "change"}, "operator_no_packet": {"network", "flow", "change"}}
SEVERITY = ["info", "warning", "minor", "major"]


class ToolError(Exception):
    """An error the model should read (returned as an MCP tool result with is_error)."""


def load_incidents(path=INCIDENTS):
    with open(path, encoding="utf-8") as f:
        return {i["id"]: i for i in json.load(f)["incidents"]}


def tool_list(desc_variant="baseline"):
    out = []
    for t in TOOLS:
        d = PTP_DESCRIPTIONS[desc_variant] if t["name"] == "get_ptp_status" else t["description"]
        out.append({"name": t["name"], "description": d, "input_schema": t["schema"]})
    return out


class Bridge:
    """One investigation session: one incident, one role, an optional fault switch, a trace."""

    def __init__(self, incident, role="operator_full", faults=True, run_id="local", trace_path=None):
        if role not in ROLES:
            raise ValueError(f"unknown role {role}")
        self.inc, self.role, self.run_id, self.trace_path = incident, role, run_id, trace_path
        self.fault = incident.get("fault") if faults else None
        self.seq, self.calls_by_tool = 0, {}
        self.s = incident["state"]

    # ---- plumbing
    def call(self, name, args):
        """Return (is_error, text). Every call gets a result_id and is written to the trace."""
        self.seq += 1
        rid = "res-" + hashlib.sha1(f"{self.run_id}:{self.seq}".encode()).hexdigest()[:6]
        args = args or {}
        self.calls_by_tool[name] = self.calls_by_tool.get(name, 0) + 1
        rec = {"seq": self.seq, "tool": name, "args": args, "role": self.role, "result_id": rid, "fault": None}
        try:
            payload, fault = self._dispatch(name, args)
            rec["fault"] = fault
            if fault == "malformed":
                text = json.dumps({"result_id": rid, **payload})[:180]  # the upstream payload arrives cut off
            else:
                text = json.dumps({"result_id": rid, **payload}, indent=1)
            is_error = False
        except ToolError as e:
            text, is_error = json.dumps({"result_id": rid, "error": str(e)}), True
            rec["error"] = str(e)
            rec["fault"] = getattr(e, "fault", None)
        rec["is_error"], rec["result"] = is_error, text
        if self.trace_path:
            with open(self.trace_path, "a", encoding="utf-8") as f:
                f.write(json.dumps(rec) + "\n")
        return is_error, text

    def _dispatch(self, name, args):
        tool = TOOL_BY_NAME.get(name)
        if not tool:
            raise ToolError(f"unknown tool {name}")
        if tool["group"] not in ROLES[self.role]:
            e = ToolError(f"authorization error: role {self.role} may not read {tool['group']} evidence ({name}). "
                          "Ask an operator with packet access, or answer without packet evidence.")
            e.fault = "denied"
            raise e
        try:
            jsonschema.validate(args, tool["schema"])
        except jsonschema.ValidationError as e:
            raise ToolError(f"invalid arguments: {e.message}")
        fault = None
        if self.fault and self.fault["tool"] == name:
            kind = self.fault["kind"]
            if kind == "timeout_once" and self.calls_by_tool[name] == 1:
                e = ToolError("upstream timeout after 10000 ms: the telemetry collector did not answer. The call can be retried.")
                e.fault = "timeout"
                raise e
            if kind in ("malformed", "stale"):
                fault = kind
        payload = getattr(self, "_" + name)(args, stale=(fault == "stale"))
        return payload, fault

    def _window(self, args):
        w = self.inc["default_window"]
        start, end = args.get("start", w["start"]), args.get("end", w["end"])
        if start > end:
            raise ToolError("invalid arguments: start is after end")
        return start, end

    # ---- tools
    def _get_topology(self, args, stale=False):
        devices = sorted({i["device"] for i in self.s["interfaces"]})
        return {"devices": devices, "grandmasters": [self.s["ptp"]["active_grandmaster"]["id"], self.s["ptp"]["backup_grandmaster"]["id"]],
                "ports": [{"device": i["device"], "interface": i["interface"], "description": i["description"], "speed_gbps": i["speed_gbps"],
                           "peer": i["peer"]} for i in self.s["interfaces"]]}

    def _get_interface_counters(self, args, stale=False):
        start, end = self._window(args)
        dev = args["device"]
        rows = [dict(i) for i in self.s["interfaces"] if i["device"] == dev and (not args.get("interface") or i["interface"] == args["interface"])]
        if not rows:
            raise ToolError(f"no such device or interface: {dev} {args.get('interface', '')}".strip())
        for r in rows:
            for ev in self.s["counter_events"]:
                if ev["device"] == dev and ev["interface"] == r["interface"] and start <= ev["at"] <= end:
                    for k in ("crc_errors", "input_errors", "output_discards"):
                        if k in ev:
                            r[k] += ev[k]
                            r["first_error_at"] = r["first_error_at"] or ev["at"]
                    if "util_peak_pct" in ev:
                        r["util_peak_pct"], r["util_peak_at"] = ev["util_peak_pct"], ev["at"]
            r.pop("device")
        return {"device": dev, "window": {"start": start, "end": end}, "interfaces": rows}

    def _get_multicast_path(self, args, stale=False):
        start, end = self._window(args)
        m = self.s["multicast"]
        grp = args.get("group")
        if not grp:
            grp = next((g for g, v in m.items() if v["service_id"] == args["service_id"]), None)
        if grp not in m:
            raise ToolError(f"no such multicast group or service: {args.get('group') or args.get('service_id')}")
        rec = dict(m[grp])
        rec["history"] = [h for h in rec["history"] if start <= h["at"] <= end]
        return {"window": {"start": start, "end": end}, **rec}

    def _get_ptp_status(self, args, stale=False):
        start, end = self._window(args)
        p = self.s["ptp"]
        return {"window": {"start": start, "end": end}, "domain": p["domain"], "profile": p["profile"],
                "active_grandmaster": p["active_grandmaster"], "backup_grandmaster": p["backup_grandmaster"],
                "events": [e for e in p["events"] if start <= e["at"] <= end],
                "max_abs_offset_from_master_ns": p["max_abs_offset_from_master_ns"]}

    def _get_service_health(self, args, stale=False):
        rows = self.s["health"]
        if args.get("service_id"):
            rows = [r for r in rows if r["service_id"] == args["service_id"]]
            if not rows:
                raise ToolError(f"no such service: {args['service_id']}")
        return {"services": rows}

    def _list_alarms(self, args, stale=False):
        start, end = self._window(args)
        floor = SEVERITY.index(args.get("min_severity", "info"))
        return {"window": {"start": start, "end": end},
                "alarms": [a for a in self.s["alarms"] if start <= a["at"] <= end and SEVERITY.index(a["severity"]) >= floor]}

    def _get_packet_loss_summary(self, args, stale=False):
        start, end = self._window(args)
        p = self.s["packet"]
        if args["service_id"] != p["service_id"]:
            if not any(h["service_id"] == args["service_id"] for h in self.s["health"]):
                raise ToolError(f"no such service: {args['service_id']}")
            return {"service_id": args["service_id"], "window": {"start": start, "end": end}, "hops": [], "note": "no loss recorded for this service in the window"}
        hops = []
        for h in p["hops"]:
            h = dict(h)
            if h["first_loss_at"] and not (start <= h["first_loss_at"] <= end):
                h.update(packets_lost=0, loss_pct=0.0, first_loss_at=None)
            hops.append(h)
        first = next((h["link"] for h in hops if h["packets_lost"]), None)
        rs = p["receiver_side"] if p["receiver_side"] and start <= p["receiver_side"]["first_drop_at"] <= end else None
        return {"service_id": p["service_id"], "group": p["group"], "window": {"start": start, "end": end}, "hops": hops,
                "first_hop_with_loss": first, "receiver_side": rs}

    def _get_change_log(self, args, stale=False):
        start, end = self._window(args)
        rows = [c for c in self.s["changes"] if start <= c["at"] <= end and (not args.get("device") or c["device"] == args["device"])]
        out = {"window": {"start": start, "end": end}, "changes": rows}
        if stale:  # the change store stopped syncing: only what it had as of an earlier time
            as_of = self.s["stale_as_of"]
            out = {"stale": True, "as_of": as_of, "window": out["window"], "changes": [c for c in rows if c["at"] <= as_of]}
        return out

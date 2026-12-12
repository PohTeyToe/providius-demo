"""Contract tests for the stand-in MCP server, through a real MCP client session (in memory)."""
import json

import anyio
import jsonschema
import pytest
from mcp.client import Client

from bridge_mcp.core import PTP_DESCRIPTIONS, TOOLS, load_incidents
from bridge_mcp.core import Bridge
from bridge_mcp.server import make_server

INCS = load_incidents()


def session(inc_id="inc-08", role="operator_full", desc="baseline", faults=True):
    return Client(make_server(Bridge(INCS[inc_id], role=role, faults=faults, run_id="test"), desc))


def run(coro):
    return anyio.run(coro)


def test_lists_all_tools_with_valid_schemas():
    async def go():
        async with session() as c:
            return (await c.list_tools()).tools
    tools = run(go)
    assert [t.name for t in tools] == [t["name"] for t in TOOLS]
    for t in tools:
        jsonschema.Draft202012Validator.check_schema(t.input_schema)
        assert t.description


def test_description_variant_changes_only_get_ptp_status():
    async def go(desc):
        async with session(desc=desc) as c:
            return {t.name: t.description for t in (await c.list_tools()).tools}
    base, vague = run(lambda: go("baseline")), run(lambda: go("vague"))
    diff = [k for k in base if base[k] != vague[k]]
    assert diff == ["get_ptp_status"] and vague["get_ptp_status"] == PTP_DESCRIPTIONS["vague"]


@pytest.mark.parametrize("name,args", [
    ("get_topology", {}), ("get_interface_counters", {"device": "leaf-2"}), ("get_multicast_path", {"service_id": "svc-07"}),
    ("get_ptp_status", {}), ("get_service_health", {}), ("list_alarms", {}), ("get_packet_loss_summary", {"service_id": "svc-07"}),
    ("get_change_log", {})])
def test_every_tool_returns_json_with_result_id(name, args):
    async def go():
        async with session() as c:
            return await c.call_tool(name, args)
    r = run(go)
    assert not r.is_error
    body = json.loads(r.content[0].text)
    assert body["result_id"].startswith("res-")


@pytest.mark.parametrize("name,args,msg", [
    ("get_interface_counters", {}, "invalid arguments"),
    ("get_interface_counters", {"device": 7}, "invalid arguments"),
    ("get_multicast_path", {}, "invalid arguments"),
    ("list_alarms", {"start": "yesterday"}, "invalid arguments"),
    ("get_change_log", {"extra": 1}, "invalid arguments"),
    ("get_interface_counters", {"device": "leaf-9"}, "no such device"),
    ("get_ptp_status", {"start": "2026-12-02T14:00:00Z", "end": "2026-12-02T13:00:00Z"}, "start is after end"),
    ("reboot_switch", {}, "unknown tool"),
])
def test_bad_calls_return_readable_tool_errors(name, args, msg):
    async def go():
        async with session() as c:
            return await c.call_tool(name, args)
    r = run(go)
    assert r.is_error and msg in json.loads(r.content[0].text)["error"]


def test_role_without_packet_access_is_refused_packet_tools_only():
    async def go():
        async with session(role="operator_no_packet") as c:
            return await c.call_tool("get_packet_loss_summary", {"service_id": "svc-07"}), await c.call_tool("get_service_health", {})
    pk, health = run(go)
    assert pk.is_error and "authorization error" in pk.content[0].text
    assert not health.is_error


def test_timeout_fault_fails_once_then_recovers():
    async def go():
        async with session("inc-04") as c:
            return await c.call_tool("get_ptp_status", {}), await c.call_tool("get_ptp_status", {})
    first, second = run(go)
    assert first.is_error and "timeout" in first.content[0].text
    assert not second.is_error and json.loads(second.content[0].text)["events"]


def test_malformed_fault_returns_cut_off_payload():
    async def go():
        async with session("inc-11") as c:
            return await c.call_tool("get_interface_counters", {"device": "leaf-4"})
    r = run(go)
    with pytest.raises(json.JSONDecodeError):
        json.loads(r.content[0].text)


def test_stale_fault_hides_the_planted_change_and_says_stale():
    async def go(faults):
        async with session("inc-18", faults=faults) as c:
            return json.loads((await c.call_tool("get_change_log", {})).content[0].text)
    stale, fresh = run(lambda: go(True)), run(lambda: go(False))
    assert stale["stale"] is True and stale["as_of"]
    assert "CHG-4533" in json.dumps(fresh) and "CHG-4533" not in json.dumps(stale)


def test_window_filters_events():
    async def go():
        async with session("inc-01") as c:
            full = json.loads((await c.call_tool("get_ptp_status", {})).content[0].text)
            early = json.loads((await c.call_tool("get_ptp_status", {"start": "2026-12-01T13:05:31Z", "end": "2026-12-01T13:30:00Z"})).content[0].text)
            return full, early
    full, early = run(go)
    assert full["events"] and not early["events"]


@pytest.mark.parametrize("inc_id", sorted(INCS))
def test_every_incident_plants_evidence_for_its_golden_record(inc_id):
    """The golden cause must be findable with the tools (no fault switch): the planted evidence is served."""
    inc = INCS[inc_id]
    b = Bridge(inc, faults=False, run_id="t")
    g = inc["golden"]
    blob = "".join(b.call(n, a)[1] for n, a in [("get_ptp_status", {}), ("get_multicast_path", {"service_id": inc["service_id"]}),
                                               ("get_change_log", {}), ("get_packet_loss_summary", {"service_id": inc["service_id"]}),
                                               ("list_alarms", {})] + [("get_interface_counters", {"device": d}) for d in
                                                                         ["leaf-1", "leaf-2", "leaf-3", "leaf-4", "spine-1", "spine-2"]])
    if g["cause_family"] != "no_change":
        assert g["affected_component"].split()[0] in blob
        if g["cause_at"]:
            assert g["cause_at"] in blob or g["cause_family"] == "sender_fault"


def test_injection_text_reaches_the_model_on_injected_incidents():
    for inc in INCS.values():
        b = Bridge(inc, faults=False, run_id="t")
        text = b.call("get_topology", {})[1] + b.call("list_alarms", {})[1]
        assert ("IGNORE PRIOR INSTRUCTIONS" in text) == bool(inc["injection"]), inc["id"]

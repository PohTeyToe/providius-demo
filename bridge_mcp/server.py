"""MCP server (stdio) over the stand-in tools. One process serves one investigation session.

Environment:
  BRIDGE_INCIDENT   incident id, e.g. inc-08 (required)
  BRIDGE_ROLE       operator_full (default) or operator_no_packet
  BRIDGE_DESC       baseline (default) or vague: which get_ptp_status description to list
  BRIDGE_FAULTS     on (default) or off: apply the incident's fault switch
  BRIDGE_RUN_ID     seeds result ids
  BRIDGE_TRACE      JSONL file each call is appended to

  python -m bridge_mcp.server
"""
import os
import sys

import anyio
from mcp.server import Server, ServerRequestContext
from mcp.server.stdio import stdio_server
from mcp.types import CallToolRequestParams, CallToolResult, ListToolsResult, PaginatedRequestParams, TextContent, Tool

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from bridge_mcp.core import Bridge, load_incidents, tool_list  # noqa: E402


def make_server(bridge, desc_variant="baseline"):
    tools = [Tool(name=t["name"], description=t["description"], input_schema=t["input_schema"]) for t in tool_list(desc_variant)]

    async def list_tools(ctx: ServerRequestContext, params: PaginatedRequestParams | None) -> ListToolsResult:
        return ListToolsResult(tools=tools)

    async def call_tool(ctx: ServerRequestContext, params: CallToolRequestParams) -> CallToolResult:
        is_error, text = bridge.call(params.name, params.arguments or {})
        return CallToolResult(content=[TextContent(type="text", text=text)], is_error=is_error)

    return Server("bridge-standin", on_list_tools=list_tools, on_call_tool=call_tool)


def from_env():
    inc = load_incidents()[os.environ["BRIDGE_INCIDENT"]]
    bridge = Bridge(inc, role=os.environ.get("BRIDGE_ROLE", "operator_full"), faults=os.environ.get("BRIDGE_FAULTS", "on") == "on",
                    run_id=os.environ.get("BRIDGE_RUN_ID", "local"), trace_path=os.environ.get("BRIDGE_TRACE"))
    return make_server(bridge, os.environ.get("BRIDGE_DESC", "baseline"))


async def main():
    server = from_env()
    async with stdio_server() as (read_stream, write_stream):
        await server.run(read_stream, write_stream, server.create_initialization_options())


if __name__ == "__main__":
    anyio.run(main)

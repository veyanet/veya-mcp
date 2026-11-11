import assert from "node:assert/strict";
import { describe, it, before, after } from "node:test";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { loadConfig, MCP_SERVICE_VERSION } from "./config.js";
import { createHttpApp } from "./http.js";

const FIG = (value: unknown, source: string) => ({ value, source, network: "testnet", asOf: "2026-11-10T05:00:00.000Z" });
const STATS = {
  schema: "veya.stats.v1",
  network: { name: "testnet", label: "Robinhood Chain Testnet", chainId: 46630, testnet: true },
  totals: { permissions: { granted: FIG(2, "recorded_by_veya"), revokedOnChain: FIG(2, "on_chain") }, payments: { volumeEth: FIG("0.000001882", "on_chain") } },
};

describe("veya_progress_stats", () => {
  let api: http.Server, mcp: http.Server, base = "";
  const seen: Array<{ path: string; auth: string; client: string }> = [];

  before(async () => {
    api = http.createServer((req, res) => {
      seen.push({ path: req.url ?? "", auth: String(req.headers.authorization ?? ""), client: String(req.headers["x-veya-client"] ?? "") });
      res.setHeader("content-type", "application/json");
      if ((req.url ?? "").startsWith("/v1/stats")) return res.end(JSON.stringify(STATS));
      res.statusCode = 404;
      res.end(JSON.stringify({ error: "Not found" }));
    });
    await new Promise<void>((r) => api.listen(0, "127.0.0.1", () => r()));
    process.env.ROBINHOOD_NETWORK = "testnet";
    process.env.VEYA_API_URL = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
    mcp = createHttpApp(loadConfig()).listen(0, "127.0.0.1");
    await new Promise((r) => mcp.once("listening", r));
    base = `http://127.0.0.1:${(mcp.address() as AddressInfo).port}`;
  });
  after(() => { api.close(); mcp.close(); });

  async function client() {
    const c = new Client({ name: "stats-test", version: "1.0.0" });
    await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
    return c;
  }

  it("is listed, needs no key, and tells agents how to quote sources", async () => {
    const c = await client();
    const t = (await c.listTools()).tools.find((x) => x.name === "veya_progress_stats");
    await c.close();
    assert.ok(t);
    assert.match(t!.description ?? "", /recorded_by_veya/);
    assert.deepEqual(Object.keys((t!.inputSchema as { properties: object }).properties), ["network"]);
  });

  it("reads GET /v1/stats with the network query, no credential, and the MCP client header", async () => {
    seen.length = 0;
    const c = await client();
    const r = (await c.callTool({ name: "veya_progress_stats", arguments: { network: "testnet" } })) as { content: Array<{ text: string }>; isError?: boolean };
    await c.close();
    assert.ok(!r.isError);
    const json = JSON.parse(r.content[0].text);
    assert.equal(json.httpStatus, 200);
    assert.equal(json.body.totals.permissions.revokedOnChain.source, "on_chain");
    assert.equal(json.body.network.name, "testnet");
    assert.equal(seen[0].path, "/v1/stats?network=testnet");
    assert.equal(seen[0].auth, "");
    assert.equal(seen[0].client, `mcp/${MCP_SERVICE_VERSION}`);
  });
});

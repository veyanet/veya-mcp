import assert from "node:assert/strict";
import { describe, it, before, after } from "node:test";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { loadConfig } from "./config.js";
import { createHttpApp } from "./http.js";

const KEY = "veya_dev_abc_secret";
const G = "3f1c2a7e-1111-4222-8333-944455556666";
const T = "86a43732-972d-484a-94ee-b38a4a0034c7";
const REQ7715 = { chainId: "0x1237", from: "0x" + "ee".repeat(20), to: "0x" + "dd".repeat(20), permission: { type: "native-token-periodic", data: { periodAmount: "0xb5e620f48000", periodDuration: 86400, startTime: 1 }, isAdjustmentAllowed: false }, rules: [] };
const ATX = { from: "0x" + "ee".repeat(20), to: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", data: "0x095ea7b3", value: "0x0", chainId: 4663 };
const TD = { domain: { name: "DelegationManager", version: "1", chainId: 46630, verifyingContract: "0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3" }, types: { Delegation: [] }, primaryType: "Delegation", message: {} };

describe("agent control tools (permissions, tasks, activity)", () => {
  let api: http.Server, mcp: http.Server, base = "";
  const seen: Array<{ method: string; path: string; auth: string; idem: string; body: unknown }> = [];

  before(async () => {
    api = http.createServer(async (req, res) => {
      let raw = "";
      for await (const c of req) raw += c;
      seen.push({ method: req.method ?? "", path: req.url ?? "", auth: String(req.headers.authorization ?? ""), idem: String(req.headers["idempotency-key"] ?? ""), body: raw ? JSON.parse(raw) : undefined });
      res.setHeader("content-type", "application/json");
      const k = `${req.method} ${req.url}`;
      const ok = (b: unknown) => res.end(JSON.stringify(b));
      if (k === "POST /v1/permissions/grants") { res.statusCode = 410; return ok({ error: "off", code: "LEGACY_GRANT_OFF" }); }
      if (k === "POST /v1/permissions/erc7715/prepare") return ok({ grant: { id: G, status: "requested", chainId: 4663 }, method: "wallet_requestExecutionPermissions", params: [REQ7715], enforcement: { dailyLimit: "onchain" }, receiptId: "r1" });
      if (k === `POST /v1/permissions/grants/${G}/erc7715`) return ok({ grant: { id: G, status: "active" }, replay: false });
      if (k === "POST /v1/permissions/allowance") return ok({ grant: { id: G, status: "requested", chainId: 4663 }, token: { address: ATX.to, symbol: "USDG", decimals: 6 }, tx: ATX, tradeoffs: [], receiptId: "r5" });
      if (k === `POST /v1/permissions/grants/${G}/allowance/confirm`) return ok({ grant: { id: G, status: "active" }, replay: false });
      if (k === `POST /v1/permissions/grants/${G}/spend`) { res.statusCode = 402; return ok({ error: "Over the limit for this period", code: "OVER_CAP", receiptId: "r2" }); }
      if (k === "POST /v1/permissions/emergency-stop") return ok({ scope: "all_agents", paused: [G], declinedTasks: 0, txKind: "batch", tx: { to: "0x" + "aa".repeat(20), data: "0x12", value: "0", chainId: 46630 }, perPermission: [], receiptId: "r3", note: "" });
      if (k === `POST /v1/tasks/${T}/run`) return ok({ quote: { id: T, status: "settled" }, result: null, replay: false });
      if (k === "GET /v1/activity/receipts?limit=5&kind=permission") return ok({ receipts: [{ id: "r1", action: "permission_spend", evidence: "on_chain", onChain: [{ label: "Payment from your wallet", txHash: "0x" + "11".repeat(32), explorerUrl: "https://explorer.testnet.chain.robinhood.com/tx/0x" + "11".repeat(32) }] }], nextBefore: null });
      res.statusCode = 404;
      ok({ error: "Not found" });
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
    const c = new Client({ name: "agent-control-test", version: "1.0.0" });
    await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
    return c;
  }
  async function callTool(name: string, args: Record<string, unknown>) {
    const c = await client();
    const r = (await c.callTool({ name, arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
    await c.close();
    let json: unknown = null;
    try { json = JSON.parse(r.content[0].text); } catch { json = r.content[0].text; }
    return { isError: !!r.isError, json: json as Record<string, unknown> };
  }

  it("lists every tool and none of them accepts a private key", async () => {
    const c = await client();
    const tools = (await c.listTools()).tools;
    await c.close();
    const names = ["veya_permissions_config", "veya_permissions_account", "veya_wallet_upgrade_confirm", "veya_permissions_list", "veya_permission_get", "veya_permission_request", "veya_permission_confirm", "veya_permission_spend", "veya_permission_pause", "veya_permission_resume", "veya_permission_revoke", "veya_permission_confirm_revoke", "veya_emergency_stop", "veya_revoke_confirm_many", "veya_tasks_config", "veya_tasks_list", "veya_task_quote", "veya_task_get", "veya_task_approve", "veya_task_run", "veya_task_cancel", "veya_activity_receipts"];
    for (const n of names) {
      const t = tools.find((x) => x.name === n);
      assert.ok(t, `${n} listed`);
      const props = Object.keys((t!.inputSchema as { properties?: object }).properties ?? {});
      assert.ok(!props.some((p) => /private|secret|mnemonic|seed/i.test(p)), `${n} must not take a key: ${props.join(",")}`);
    }
    for (const n of ["veya_permission_request", "veya_permission_revoke", "veya_emergency_stop", "veya_task_approve"]) {
      assert.match(tools.find((x) => x.name === n)!.description ?? "", /never asks for or accepts a private key/);
    }
  });

  it("permission request (metamask) returns the wallet_requestExecutionPermissions request with its chainId and never hits the legacy 410 route", async () => {
    seen.length = 0;
    const r = await callTool("veya_permission_request", { apiKey: KEY, agentId: "bot", periodAmountWei: "200000000000000", periodSec: 86400, targets: ["0x" + "cf".repeat(20)], expiresAt: 2_000_000_000, maxUses: 3 });
    assert.equal(r.isError, false);
    const body = r.json.body as { method: string; params: unknown[]; grant: object };
    assert.equal(body.method, "wallet_requestExecutionPermissions");
    assert.deepEqual(body.params, [REQ7715], "the wallet request keeps chainId");
    assert.equal("chainId" in body.grant, false, "chain ids stay hidden elsewhere");
    assert.equal(seen[0].auth, `Bearer ${KEY}`);
    assert.equal(seen[0].path, "/v1/permissions/erc7715/prepare");
    assert.deepEqual(seen[0].body, { agentId: "bot", asset: "native", periodAmount: "200000000000000", periodSec: 86400, targets: ["0x" + "cf".repeat(20)], expiresAt: 2_000_000_000, maxUses: 3 });
    seen.length = 0;
    const c = await callTool("veya_permission_confirm", { apiKey: KEY, grantId: G, response: [{ context: "0x1234567890ab", chainId: "0x1237" }] });
    assert.equal(c.isError, false);
    assert.equal(seen[0].path, `/v1/permissions/grants/${G}/erc7715`);
    assert.deepEqual(seen[0].body, { response: [{ context: "0x1234567890ab", chainId: "0x1237" }] });
  });

  it("permission request (allowance) returns one approve tx and confirm reads it by txHash", async () => {
    seen.length = 0;
    const missing = await callTool("veya_permission_request", { apiKey: KEY, mode: "allowance", agentId: "bot", periodAmountWei: "1000000", targets: ["0x" + "cf".repeat(20)], expiresAt: 2_000_000_000 });
    assert.equal(missing.isError, true, "totalCap is required");
    assert.equal(seen.length, 0, "nothing sent without totalCap");
    const r = await callTool("veya_permission_request", { apiKey: KEY, mode: "allowance", agentId: "bot", periodAmountWei: "1000000", totalCap: "5000000", targets: ["0x" + "cf".repeat(20)], expiresAt: 2_000_000_000 });
    assert.equal(r.isError, false);
    assert.equal((r.json.body as { tx: { chainId: number } }).tx.chainId, 4663, "the wallet needs the tx chainId");
    assert.equal(seen[0].path, "/v1/permissions/allowance");
    assert.deepEqual(seen[0].body, { agentId: "bot", dailyAmount: "1000000", totalCap: "5000000", targets: ["0x" + "cf".repeat(20)], expiresAt: 2_000_000_000 });
    seen.length = 0;
    const tx = "0x" + "ab".repeat(32);
    const c = await callTool("veya_permission_confirm", { apiKey: KEY, grantId: G, txHash: tx });
    assert.equal(c.isError, false);
    assert.equal(seen[0].path, `/v1/permissions/grants/${G}/allowance/confirm`);
    assert.deepEqual(seen[0].body, { txHash: tx });
    const both = await callTool("veya_permission_confirm", { apiKey: KEY, grantId: G, txHash: tx, response: { context: "0x12" } });
    assert.equal(both.isError, true);
  });

  it("spend sends an Idempotency-Key and surfaces the refusal receipt", async () => {
    seen.length = 0;
    const r = await callTool("veya_permission_spend", { apiKey: KEY, grantId: G, target: "0x" + "cf".repeat(20), amountWei: "999" });
    assert.equal(r.isError, true);
    assert.equal(r.json.httpStatus, 402);
    assert.match(JSON.stringify(r.json), /OVER_CAP/);
    assert.match(JSON.stringify(r.json), /r2/);
    assert.match(seen[0].idem, /^mcp-spend-/);
  });

  it("emergency stop returns one batch transaction for the wallet; run is idempotent", async () => {
    const s = await callTool("veya_emergency_stop", { apiKey: KEY });
    assert.equal((s.json.body as { txKind: string }).txKind, "batch");
    assert.equal((s.json.body as { tx: { chainId: number } }).tx.chainId, 46630, "the wallet needs the tx chainId");
    seen.length = 0;
    await callTool("veya_task_run", { apiKey: KEY, taskId: T, idempotencyKey: "retry-key-0001" });
    assert.equal(seen[0].idem, "retry-key-0001");
  });

  it("activity receipts pass filters and keep the evidence field", async () => {
    const r = await callTool("veya_activity_receipts", { apiKey: KEY, limit: 5, kind: "permission" });
    assert.equal(r.isError, false);
    assert.equal((r.json.body as { receipts: Array<{ evidence: string }> }).receipts[0].evidence, "on_chain");
  });

  it("refuses path-injection ids and missing credentials without calling the API", async () => {
    seen.length = 0;
    const bad = await callTool("veya_permission_get", { apiKey: KEY, grantId: "../admin" });
    assert.equal(bad.isError, true);
    const none = await callTool("veya_permissions_list", {});
    assert.equal(none.isError, true);
    assert.equal(seen.length, 0);
  });
});

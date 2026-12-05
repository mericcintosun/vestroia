// Drives the page's wallet flows end to end on the Monad testnet deployment, through the real
// page in a headless browser: connect, close an existing position, faucet, approve, open,
// rebalance, lock gains, deposit, withdraw, withdraw in kind. A scripted injected provider stands
// in for a browser wallet; it signs with one of the project's single-use testnet keys, read from
// .env inside this process and never printed. MetaMask or Rabby themselves are not driven.
//
//   pnpm dev:web                                    # the page must be running
//   PLAYWRIGHT_CORE=/path/to/playwright-core/index.mjs CHROME_BIN=/path/to/chromium \
//     node scripts/e2e-wallet.mjs [KEY_ENV]         # KEY_ENV defaults to USER3_PRIVATE_KEY
//
// playwright-core is not a dependency of this project, so it is loaded from PLAYWRIGHT_CORE (or
// from node_modules if it happens to be there). Not part of `pnpm check`: every run sends about
// ten transactions, costs test MON, and moves the pool price with the operator key (the pool is
// set to the scenario's first price so that the position has a gain to lock). Do not run it
// during a replay. The key's account ends without a position.
// Settings (environment): E2E_URL (default http://localhost:3000), E2E_OUT (default logs/e2e-wallet).
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, defineChain, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
let chromium;
try {
  ({ chromium } = await import(process.env.PLAYWRIGHT_CORE ?? "playwright-core"));
} catch {
  console.error("playwright-core was not found: set PLAYWRIGHT_CORE to the path of its index.mjs (it is not a dependency of this project).");
  process.exit(2);
}
process.loadEnvFile(`${REPO}.env`);

const keyEnv = process.argv[2] ?? "USER3_PRIVATE_KEY";
const pageUrl = process.env.E2E_URL ?? "http://localhost:3000";
const outDir = process.env.E2E_OUT ?? `${REPO}logs/e2e-wallet`;
/** Ankr's endpoint: its rate limit is separate from the one the keeper uses (scripts/demo-testnet.sh). */
const RPC = "https://rpc.ankr.com/monad_testnet";
const CHAIN_ID = 10_143;
const key = process.env[keyEnv];
if (!key) {
  console.error(`${keyEnv} is not set in .env`);
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });

const chain = defineChain({ id: CHAIN_ID, name: "Monad Testnet", nativeCurrency: { name: "MON", symbol: "MON", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const account = privateKeyToAccount(key);
const wallet = createWalletClient({ account, chain, transport: http(RPC) });
const reader = createPublicClient({ chain, transport: http(RPC) });
const short = `${account.address.slice(0, 6)}…${account.address.slice(-4)}`;

// --- what the injected provider answers --------------------------------------------------------
const sent = [];
const walletCalls = {};
async function signer(payload) {
  const { method, params } = JSON.parse(payload);
  walletCalls[method] = (walletCalls[method] ?? 0) + 1;
  try {
    switch (method) {
      case "eth_requestAccounts":
      case "eth_accounts":
        return JSON.stringify({ result: [account.address] });
      case "eth_chainId":
        return JSON.stringify({ result: `0x${CHAIN_ID.toString(16)}` });
      case "net_version":
        return JSON.stringify({ result: String(CHAIN_ID) });
      case "wallet_switchEthereumChain":
      case "wallet_addEthereumChain":
        return JSON.stringify({ result: null });
      case "wallet_requestPermissions":
      case "wallet_getPermissions":
        return JSON.stringify({ result: [{ parentCapability: "eth_accounts", caveats: [{ type: "restrictReturnedAccounts", value: [account.address] }] }] });
      case "eth_sendTransaction": {
        const t = params[0];
        if (t.from && t.from.toLowerCase() !== account.address.toLowerCase()) return JSON.stringify({ error: { code: -32602, message: "unknown account" } });
        // The gas limit is the page's (estimate plus 10%); nonce and fees are the wallet's business.
        const hash = await wallet.sendTransaction({ to: t.to, data: t.data, ...(t.value ? { value: BigInt(t.value) } : {}), ...(t.gas ? { gas: BigInt(t.gas) } : {}) });
        sent.push({ to: t.to, selector: (t.data ?? "0x").slice(0, 10), gasLimit: t.gas ? Number(BigInt(t.gas)) : null, hash });
        return JSON.stringify({ result: hash });
      }
      default: {
        if (/^(wallet_|personal_|eth_sign)/.test(method)) return JSON.stringify({ error: { code: 4200, message: `the test signer does not support ${method}` } });
        const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
        const j = await r.json();
        return JSON.stringify(j.error ? { error: j.error } : { result: j.result });
      }
    }
  } catch (e) {
    return JSON.stringify({ error: { code: -32000, message: String(e?.shortMessage ?? e?.message ?? e).slice(0, 300) } });
  }
}

const SHIM = `(() => {
  const listeners = {};
  const provider = {
    request: async ({ method, params }) => {
      const j = JSON.parse(await window.__e2eSigner(JSON.stringify({ method, params: params ?? [] })));
      if (j.error) { const e = new Error(j.error.message); e.code = j.error.code; if (j.error.data !== undefined) e.data = j.error.data; throw e; }
      return j.result;
    },
    on: (ev, fn) => { (listeners[ev] ??= []).push(fn); return provider; },
    removeListener: (ev, fn) => { listeners[ev] = (listeners[ev] ?? []).filter((f) => f !== fn); return provider; },
  };
  Object.defineProperty(window, "ethereum", { value: provider, configurable: true });
})();`;

// --- the page --------------------------------------------------------------------------------
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : {}) });
const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, locale: "tr-TR", colorScheme: "dark" });
await context.exposeFunction("__e2eSigner", signer);
await context.addInitScript(SHIM);
const page = await context.newPage();
page.setDefaultTimeout(30_000);
const problems = [];
page.on("console", (m) => {
  if (m.type() === "error") problems.push(`console: ${m.text().slice(0, 240)}`);
});
page.on("pageerror", (e) => problems.push(`page: ${String(e).slice(0, 240)}`));

const panel = page.locator("#pozisyon");
const steps = [];
const text = async () => (await panel.innerText()).replace(/\s+/g, " ");
const heading = async (name) => (await panel.getByRole("heading", { name, exact: true }).count()) > 0;
const button = (name) => panel.getByRole("button", { name, exact: true });
/** What the panel shows: the position's value and floor, and the wallet's test dollars. */
const numbers = (t) => ({
  value: t.match(/Değer \(TWAP ile\) ([\d.,]+)/)?.[1],
  floor: t.match(/Taban ([\d.,]+)/)?.[1],
  wallet: t.match(/Cüzdan: ([\d.,]+) /)?.[1],
});
const fromTr = (s) => (s === undefined ? undefined : Number(s.replace(/\./g, "").replace(",", ".")));

async function waitFor(desc, predicate, timeoutMs = 60_000) {
  const start = Date.now();
  for (;;) {
    const t = await text();
    const failed = t.match(/[^.:]{0,60}: Başarısız\.[^·]{0,220}/);
    if (failed) throw new Error(`${desc}: the page says "${failed[0].trim()}"`);
    if (await predicate(t)) return t;
    if (Date.now() - start > timeoutMs) throw new Error(`${desc}: timed out after ${timeoutMs / 1000} s; panel: ${t.slice(0, 260)}`);
    await page.waitForTimeout(250);
  }
}

async function step(name, action, done, timeoutMs) {
  const first = sent.length;
  const t0 = Date.now();
  const before = numbers(await text());
  await action();
  await waitFor(name, done, timeoutMs);
  await page.waitForTimeout(1200); // one poll of the page, so the numbers below are the refreshed ones
  const after = numbers(await text());
  steps.push({ step: name, ok: true, seconds: Number(((Date.now() - t0) / 1000).toFixed(1)), tx: sent.slice(first).map((s) => s.hash), before, after });
  await panel.screenshot({ path: `${outDir}/${String(steps.length).padStart(2, "0")}-${name.replace(/[^a-z0-9]+/gi, "-")}.png` });
}

let failure;
try {
  await page.goto(pageUrl, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Cüzdanı bağla" }).first().waitFor();
  await page.waitForTimeout(1500);

  await step(
    "connect",
    () => page.getByRole("button", { name: "Cüzdanı bağla" }).first().click(),
    async () => ((await heading("Pozisyonum")) || (await heading("Pozisyon aç"))) && (await page.getByText(short).count()) > 0,
    30_000,
  );

  if (await heading("Pozisyonum")) {
    await step(
      "withdraw 100% (close the existing position)",
      async () => {
        await button("Çek").click();
        await panel.getByRole("button", { name: /^%\s?100$/ }).click();
        await panel.getByRole("button", { name: /^%\s?100 çek$/ }).click();
      },
      () => heading("Pozisyon aç"),
    );
  }

  const faucet = panel.getByRole("button", { name: /^Test \S+ al/ });
  if (await faucet.isEnabled()) {
    await step("faucet", () => faucet.click(), (t) => /Musluk: [\d.]+ \S+: Tamamlandı\./.test(t));
  } else {
    steps.push({ step: "faucet", ok: null, skipped: (await text()).match(/Musluk \d+ dk \d+ sn sonra tekrar açılır/)?.[0] ?? "the button is disabled" });
  }

  const balance = fromTr(numbers(await text()).wallet) ?? 0;
  if (balance < 100) await panel.locator('input[inputmode="decimal"]').first().fill(balance >= 50 ? "50" : "10");
  if ((await button("1 · Onaylandı").count()) === 0) {
    await step("approve (open)", () => button("1 · Tutarı onayla").click(), async () => (await button("1 · Onaylandı").count()) > 0);
  }
  await step("open", () => button("2 · Pozisyonu aç").click(), () => heading("Pozisyonum"));

  // The market moves: the operator sets the pool to the scenario's first price. After a crash
  // replay that is a rise of about 37%, which leaves the new position due and with a gain.
  const prices = async () => (await page.locator("body").innerText()).match(/TWAP ([\d,]+) · spot ([\d,]+)/);
  const priceBefore = (await prices())?.[1];
  execFileSync("node", ["services/replayer/src/main.ts", "--scenario", "analysis/scenarios/unlock-crash-8h.json", "--reset-only"], {
    cwd: REPO,
    env: { ...process.env, CHAIN_ID: String(CHAIN_ID), RPC_URL: RPC },
    stdio: ["ignore", "ignore", "pipe"],
  });
  const moved = Date.now();
  for (;;) {
    const m = await prices();
    if (m && m[1] === m[2] && m[1] !== priceBefore) break;
    if (Date.now() - moved > 60_000) throw new Error(`price move: TWAP and spot did not meet at a new price in 60 s (${m?.[1]} / ${m?.[2]}, before ${priceBefore})`);
    await page.waitForTimeout(300);
  }
  steps.push({ step: "price moved by the operator", ok: true, from: priceBefore, to: (await prices())?.[1] });

  await button("Şimdi dengele").waitFor({ timeout: 30_000 });
  await step("rebalance now", () => button("Şimdi dengele").click(), (t) => t.includes("Şimdi dengele: Tamamlandı."));

  await step(
    "lock gains",
    async () => {
      await button("Kazancı kilitle").first().click(); // the tab
      await button("Kazancı kilitle").last().click(); // the action
    },
    (t) => t.includes("Kazancı kilitle: Tamamlandı."),
  );

  await button("Yatır").click();
  if ((fromTr(numbers(await text()).wallet) ?? 0) < 50) await panel.locator('input[inputmode="decimal"]').first().fill("10");
  if ((await button("1 · Onaylandı").count()) === 0) {
    await step("approve (deposit)", () => button("1 · Tutarı onayla").click(), async () => (await button("1 · Onaylandı").count()) > 0);
  }
  await step("deposit", () => button("2 · Yatır").click(), (t) => t.includes("Yatır: Tamamlandı."));

  await step(
    "withdraw 50%",
    async () => {
      await button("Çek").click();
      await panel.getByRole("button", { name: /^%\s?50$/ }).click();
      await panel.getByRole("button", { name: /^%\s?50 çek$/ }).click();
    },
    (t) => /Çek \(%\s?50\): Tamamlandı\./.test(t),
  );

  await step(
    "withdraw in kind 100% (close)",
    async () => {
      await button("Varlık olarak çek").click();
      await panel.getByRole("button", { name: /^%\s?100$/ }).click();
      await panel.getByRole("button", { name: /^%\s?100 varlık olarak çek$/ }).click();
    },
    () => heading("Pozisyon aç"),
  );
} catch (e) {
  failure = String(e?.message ?? e).slice(0, 600);
  steps.push({ step: "FAILED", ok: false, error: failure });
  await page.screenshot({ path: `${outDir}/failure.png` }).catch(() => {});
}

// Every transaction the page asked the wallet for, with its receipt.
for (const s of sent) {
  try {
    const r = await reader.waitForTransactionReceipt({ hash: s.hash, timeout: 30_000, pollingInterval: 500 });
    s.status = r.status;
    s.block = Number(r.blockNumber);
  } catch (e) {
    s.status = `no receipt: ${String(e?.shortMessage ?? e).slice(0, 80)}`;
  }
}
await browser.close();

const summary = { account: account.address, steps, transactions: sent, walletCalls, pageProblems: problems.slice(0, 10), failure: failure ?? null };
writeFileSync(`${outDir}/summary.json`, `${JSON.stringify(summary, null, 2)}\n`);
for (const s of steps) {
  const mark = s.ok === true ? "ok  " : s.ok === null ? "skip" : "FAIL";
  const shown = s.after ? `value ${s.before?.value ?? "-"} -> ${s.after.value ?? "-"}, floor ${s.before?.floor ?? "-"} -> ${s.after.floor ?? "-"}, wallet ${s.before?.wallet ?? "-"} -> ${s.after.wallet ?? "-"}` : (s.skipped ?? s.error ?? `${s.from} -> ${s.to}`);
  console.log(`${mark} ${s.step}: ${shown}${s.tx?.length ? ` (${s.tx.length} tx)` : ""}`);
}
const blocks = sent.map((s) => s.block).filter((b) => typeof b === "number");
const succeeded = sent.filter((s) => s.status === "success").length;
console.log(`${account.address}: ${succeeded} of ${sent.length} transactions succeeded${blocks.length > 0 ? `, blocks ${Math.min(...blocks)} to ${Math.max(...blocks)}` : ""}; page errors: ${problems.length}`);
console.log(`summary: ${outDir}/summary.json`);
process.exit(failure || succeeded !== sent.length ? 1 : 0);

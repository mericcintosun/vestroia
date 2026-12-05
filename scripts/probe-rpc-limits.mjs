#!/usr/bin/env node
// Read-only probe of the public Monad testnet RPC endpoints: which of them share a rate limit for
// one caller, and how each takes a burst. It sends a few hundred eth_chainId requests and no
// transaction. Run it while no service of this project is running: it makes the endpoints refuse
// this machine's requests for a few seconds.
//
//   node scripts/probe-rpc-limits.mjs
const ENDPOINTS = {
  "monad.xyz": "https://testnet-rpc.monad.xyz",
  monadinfra: "https://rpc-testnet.monadinfra.com",
  ankr: "https://rpc.ankr.com/monad_testnet",
};
const BURST = 40;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** One request; resolves to the HTTP status (or "error" when the request itself failed). */
async function ask(name) {
  try {
    const response = await fetch(ENDPOINTS[name], {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
    });
    await response.text();
    return response.status;
  } catch {
    return "error";
  }
}

const burst = (name) => Promise.all(Array.from({ length: BURST }, () => ask(name)));

/** `count` requests started `gapMs` apart, whether or not the earlier ones were answered. */
async function paced(name, count, gapMs) {
  const pending = [];
  for (let i = 0; i < count; i++) {
    pending.push(ask(name));
    await sleep(gapMs);
  }
  return Promise.all(pending);
}

const refused = (statuses) => statuses.filter((status) => status === 429).length;
const tally = (statuses) => `${statuses.filter((status) => status === 200).length} accepted, ${refused(statuses)} refused of ${statuses.length}`;

console.log("idle: 10 requests to each endpoint, 150 ms apart");
for (const name of Object.keys(ENDPOINTS)) console.log(`  ${name}: ${tally(await paced(name, 10, 150))}`);

for (const [loaded, other] of [
  ["monadinfra", "monad.xyz"],
  ["monad.xyz", "monadinfra"],
]) {
  await sleep(5000);
  const [hit, bystander, control] = await Promise.all([burst(loaded), paced(other, 10, 100), paced("ankr", 10, 100)]);
  console.log(`${BURST} requests at once to ${loaded}: ${tally(hit)}`);
  console.log(`  during that burst, 10 requests 100 ms apart to ${other}: ${tally(bystander)}`);
  console.log(`  during that burst, 10 requests 100 ms apart to ankr: ${tally(control)}`);
}

await sleep(5000);
const [first, kept] = await Promise.all([burst("monadinfra"), paced("monadinfra", 40, 50)]);
console.log(`${BURST} requests at once to monadinfra (${tally(first)}), and 40 more at 20 per second over the next two seconds: ${tally(kept)}`);

await sleep(5000);
const [ankrBurst, monadMeanwhile] = await Promise.all([burst("ankr"), paced("monad.xyz", 10, 100)]);
console.log(`${BURST} requests at once to ankr: ${tally(ankrBurst)}`);
console.log(`  during that burst, 10 requests 100 ms apart to monad.xyz: ${tally(monadMeanwhile)}`);

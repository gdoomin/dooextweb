import { execFileSync } from "node:child_process";
import { env } from "node:process";

async function lookup(path) {
  const response = await fetch("https://api.cloudflare.com/client/v4/" + path, {
    headers: { Authorization: "Bearer " + env.CLOUDFLARE_API_TOKEN },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) return null;
  const data = await response.json();
  return data.success ? data.result : null;
}

async function productionAccount() {
  const zones = await lookup("zones?name=dooheetv.com&status=active");
  let id = zones?.length === 1 ? zones[0].account?.id : null;
  if (!id) {
    // Existing deployment: dooext-dooheetv-frontend.gdoomin.workers.dev
    const accounts = await lookup("accounts?per_page=50");
    const matches = [];
    for (const account of accounts ?? []) {
      const sub = await lookup("accounts/" + account.id + "/workers/subdomain");
      if (sub?.subdomain === "gdoomin") matches.push(account.id);
    }
    if (matches.length === 1) id = matches[0];
  }
  if (!/^[a-f0-9]{32}$/.test(id ?? "")) {
    throw new Error("Cannot identify production account. Configure CLOUDFLARE_ACCOUNT_ID.");
  }
  return id;
}

if (!env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_API_TOKEN) {
  env.CLOUDFLARE_ACCOUNT_ID = await productionAccount();
}
execFileSync("opennextjs-cloudflare", ["deploy"], {
  stdio: "inherit",
  shell: process.platform === "win32",
});

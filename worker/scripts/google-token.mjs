// One-time helper: gets a Google refresh token for the table talk invites.
//
//   node scripts/google-token.mjs <client.json> <out-token-file>
//
// client.json holds { "client_id", "client_secret" } of the Desktop OAuth client in the
// aminrb-table-talks Google Cloud project. The script prints a consent URL, waits for Google to
// redirect back to a local port, and writes the refresh token to <out-token-file> without
// printing it. Store it with:
//
//   npx wrangler secret put GOOGLE_REFRESH_TOKEN < <out-token-file>

import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { randomBytes, createHash } from "node:crypto";

const [clientFile, outFile] = process.argv.slice(2);
if (!clientFile || !outFile) {
  console.error("usage: node scripts/google-token.mjs <client.json> <out-token-file>");
  process.exit(1);
}
const { client_id, client_secret } = JSON.parse(readFileSync(clientFile, "utf8"));
const verifier = randomBytes(32).toString("base64url");
const challenge = createHash("sha256").update(verifier).digest("base64url");
const state = randomBytes(16).toString("hex");

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  if (url.pathname !== "/") return res.writeHead(404).end();
  const code = url.searchParams.get("code");
  if (url.searchParams.get("state") !== state || !code) {
    res.writeHead(400).end(`No code: ${url.searchParams.get("error") ?? "state mismatch"}`);
    return;
  }
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      code,
      client_id,
      client_secret,
      code_verifier: verifier,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });
  const token = await response.json();
  if (!token.refresh_token) {
    res.writeHead(500).end("No refresh token in Google's response.");
    console.error("token exchange failed:", token.error, token.error_description);
    process.exit(1);
  }
  writeFileSync(outFile, token.refresh_token, { mode: 0o600 });
  res.writeHead(200, { "Content-Type": "text/plain" }).end("Done. You can close this tab.");
  console.log(`refresh token written to ${outFile} (scope: ${token.scope})`);
  server.close();
});

let redirectUri;
server.listen(0, "127.0.0.1", () => {
  redirectUri = `http://127.0.0.1:${server.address().port}/`;
  const consent = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  consent.search = new URLSearchParams({
    client_id,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "https://www.googleapis.com/auth/calendar.events",
    access_type: "offline",
    prompt: "consent",
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
  }).toString();
  console.log(consent.toString());
});

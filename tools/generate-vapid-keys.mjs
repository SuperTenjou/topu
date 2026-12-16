// Generates your VAPID key pair for push notifications.
// Run once, from the topu folder:  node tools/generate-vapid-keys.mjs
// Works on Node 16 or newer. Keep the output private.
import { webcrypto } from "node:crypto";
import { writeFileSync } from "node:fs";

const { subtle } = webcrypto;
const keys = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const publicKey = await subtle.exportKey("jwk", keys.publicKey);
const privateKey = await subtle.exportKey("jwk", keys.privateKey);
const raw = new Uint8Array(await subtle.exportKey("raw", keys.publicKey));
const applicationServerKey = Buffer.from(raw).toString("base64url");
const secretJson = JSON.stringify({ publicKey, privateKey });

writeFileSync(
  "vapid-keys.txt",
  `VAPID_PUBLIC_KEY (goes in shared/config.js):\n${applicationServerKey}\n\n` +
    `VAPID_KEYS_JSON (goes in supabase/.env.secrets, inside the single quotes):\n${secretJson}\n`,
);

console.log("\n1) VAPID_PUBLIC_KEY  ->  shared/config.js\n");
console.log(applicationServerKey);
console.log("\n2) VAPID_KEYS_JSON  ->  supabase/.env.secrets (one line)\n");
console.log(secretJson);
console.log("\nBoth are also saved in vapid-keys.txt in this folder.");
console.log("Run this script only once. If you run it again, you get different keys.\n");

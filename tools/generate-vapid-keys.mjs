// Generates your VAPID key pair for push notifications.
// Run once:  node tools/generate-vapid-keys.mjs
// Keep the output private. Never commit the private key to GitHub.
const { subtle } = globalThis.crypto;

const keys = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const publicKey = await subtle.exportKey("jwk", keys.publicKey);
const privateKey = await subtle.exportKey("jwk", keys.privateKey);
const raw = new Uint8Array(await subtle.exportKey("raw", keys.publicKey));
const applicationServerKey = Buffer.from(raw).toString("base64url");

console.log("\n1) Put this in shared/config.js as VAPID_PUBLIC_KEY:\n");
console.log(applicationServerKey);
console.log("\n2) Save this as a Supabase secret named VAPID_KEYS_JSON (it is ONE line):\n");
console.log(JSON.stringify({ publicKey, privateKey }));
console.log("");

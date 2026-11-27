// LexeBot: this file is new, not part of OpenMausBot.
// LexeBot: cryptographic Ed25519 verification for generic update feeds (`latest.yml` + `latest.yml.sig`).
// Even if the update host or DNS is compromised, an unsigned or tampered installer is never executed.
import { createHash, verify as cryptoVerify } from "node:crypto";
import { createReadStream, lstatSync } from "node:fs";
import { basename } from "node:path";

/** Pinned offline Ed25519 release signing public key (private key stays offline on the operator's release machine). */
export const UPDATE_PUBLIC_KEY_PEM = [
  "-----BEGIN PUBLIC KEY-----",
  "MCowBQYDK2VwAyEAv6E6lcImOT9WaQkRh8N6nO+hK5kr0cmXbdPXxZ4GS2Y=",
  "-----END PUBLIC KEY-----",
  "",
].join("\n");

const MAX_FEED_BYTES = 64 * 1024;
const MAX_SIG_BYTES = 1024;

/** Verify a base64 Ed25519 signature over the exact raw bytes of an update manifest. */
export function verifyFeedSignature(feedBytes, signatureText, publicKeyPem = UPDATE_PUBLIC_KEY_PEM) {
  if (!Buffer.isBuffer(feedBytes) || feedBytes.length === 0 || feedBytes.length > MAX_FEED_BYTES) return false;
  if (typeof signatureText !== "string") return false;
  const cleaned = signatureText.trim();
  if (!cleaned || cleaned.length > MAX_SIG_BYTES || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) return false;
  let signature;
  try {
    signature = Buffer.from(cleaned, "base64");
  } catch {
    return false;
  }
  if (signature.length !== 64) return false;
  try {
    return cryptoVerify(null, feedBytes, publicKeyPem, signature);
  } catch {
    return false;
  }
}

const unquoteYaml = (raw) => {
  const trimmed = String(raw ?? "").trim();
  if ((trimmed.startsWith("'") && trimmed.endsWith("'")) || (trimmed.startsWith('"') && trimmed.endsWith('"'))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
};

/** Minimal parser for electron-builder's `latest.yml` (version, path, sha512, and files[].{url, sha512}). */
export function parseFeedYaml(feedText) {
  const lines = String(feedText ?? "").split(/\r?\n/);
  let version = null;
  let path = null;
  let sha512 = null;
  const files = [];
  let inFiles = false;
  let current = null;

  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    if (/^version\s*:\s*(.+)$/.test(line)) {
      inFiles = false;
      version = unquoteYaml(line.slice(line.indexOf(":") + 1));
    } else if (/^path\s*:\s*(.+)$/.test(line)) {
      inFiles = false;
      path = unquoteYaml(line.slice(line.indexOf(":") + 1));
    } else if (/^sha512\s*:\s*(.+)$/.test(line)) {
      inFiles = false;
      sha512 = unquoteYaml(line.slice(line.indexOf(":") + 1));
    } else if (/^files\s*:\s*$/.test(line)) {
      inFiles = true;
      current = null;
    } else if (!/^\s/.test(line)) {
      inFiles = false;
      current = null;
    } else if (inFiles) {
      const item = /^\s+-\s+(\w+)\s*:\s*(.+)$/.exec(line);
      if (item) {
        current = { [item[1]]: unquoteYaml(item[2]) };
        files.push(current);
      } else if (current) {
        const field = /^\s+(\w+)\s*:\s*(.+)$/.exec(line);
        if (field) current[field[1]] = unquoteYaml(field[2]);
      }
    }
  }
  return { version, path, sha512, files };
}

/** Stream SHA-512 of a regular file on disk and return base64 (matching electron-builder's `latest.yml`). */
export function sha512FileBase64(filePath) {
  return new Promise((resolve, reject) => {
    try {
      const stat = lstatSync(filePath);
      if (stat.isSymbolicLink() || !stat.isFile()) {
        reject(new Error("Downloaded update is not a regular file"));
        return;
      }
    } catch (error) {
      reject(error);
      return;
    }
    const hash = createHash("sha512");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("base64")));
  });
}

async function fetchBoundedBytes(fetchImpl, url, maxBytes) {
  const response = await fetchImpl(url, {
    method: "GET",
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} fetching ${url}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length === 0 || buffer.length > maxBytes) {
    throw new Error(`Unexpected response size (${buffer.length} bytes) from ${url}`);
  }
  return buffer;
}

/**
 * Verifies a downloaded generic-feed update against the pinned Ed25519 release key:
 * 1. Fetches `latest.yml` and `latest.yml.sig` directly (no redirects, no cookies).
 * 2. Verifies the Ed25519 signature over the exact raw `latest.yml` bytes.
 * 3. Confirms the signed manifest's version matches `info.version`.
 * 4. Confirms every downloaded installer file matches a SHA-512 digest inside the signed manifest.
 */
export async function verifyDownloadedUpdate({
  feedUrl,
  manifestName = "latest.yml",
  files,
  info,
  fetchImpl = fetch,
  publicKeyPem = UPDATE_PUBLIC_KEY_PEM,
}) {
  const base = String(feedUrl ?? "").replace(/\/+$/, "");
  if (!base) throw new Error("Update signature verification failed: missing feed URL");
  const list = Array.isArray(files) ? files.filter((file) => typeof file === "string" && file) : [];
  if (list.length === 0) throw new Error("Update signature verification failed: no downloaded installer file");

  const [feedBytes, sigBytes] = await Promise.all([
    fetchBoundedBytes(fetchImpl, `${base}/${manifestName}`, MAX_FEED_BYTES),
    fetchBoundedBytes(fetchImpl, `${base}/${manifestName}.sig`, MAX_SIG_BYTES),
  ]);

  if (!verifyFeedSignature(feedBytes, sigBytes.toString("utf8"), publicKeyPem)) {
    throw new Error("Update signature verification failed: invalid Ed25519 signature on release manifest");
  }

  const manifest = parseFeedYaml(feedBytes.toString("utf8"));
  if (!manifest.version) {
    throw new Error("Update signature verification failed: signed manifest has no version");
  }
  if (info?.version && manifest.version !== info.version) {
    throw new Error(`Update signature verification failed: version mismatch (downloaded ${info.version}, signed ${manifest.version})`);
  }

  const allowedHashes = new Map();
  if (manifest.path && manifest.sha512) allowedHashes.set(basename(manifest.path), manifest.sha512);
  for (const entry of manifest.files) {
    if (entry.url && entry.sha512) allowedHashes.set(basename(entry.url), entry.sha512);
  }
  const allValidSha512 = new Set(allowedHashes.values());
  if (allValidSha512.size === 0) {
    throw new Error("Update signature verification failed: signed manifest carries no SHA-512 checksum");
  }

  for (const filePath of list) {
    const actual = await sha512FileBase64(filePath);
    const byName = allowedHashes.get(basename(filePath));
    const matches = byName ? actual === byName : allValidSha512.has(actual);
    if (!matches) {
      throw new Error(`Update signature verification failed: SHA-512 mismatch for ${basename(filePath)}`);
    }
  }

  return { ok: true, version: manifest.version };
}

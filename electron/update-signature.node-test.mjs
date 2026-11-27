// LexeBot: this file is new, not part of OpenMausBot.
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { parseFeedYaml, verifyDownloadedUpdate, verifyFeedSignature } from "./update-signature.mjs";

function makeFixture(dir, installerBytes = Buffer.from("fake-installer-binary-v1.10.7")) {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  const sha512 = createHash("sha512").update(installerBytes).digest("base64");
  const installerFile = path.join(dir, "LexeBot-1.10.7-setup.exe");
  writeFileSync(installerFile, installerBytes);
  const feedText = [
    "version: 1.10.7",
    "files:",
    "  - url: LexeBot-1.10.7-setup.exe",
    `    sha512: ${sha512}`,
    `    size: ${installerBytes.length}`,
    "path: LexeBot-1.10.7-setup.exe",
    `sha512: ${sha512}`,
    "releaseDate: '2026-11-26T20:00:00.000Z'",
    "",
  ].join("\n");
  const feedBytes = Buffer.from(feedText, "utf8");
  const signature = cryptoSign(null, feedBytes, privateKey).toString("base64");
  return { privateKey, publicKeyPem, installerFile, feedBytes, feedText, signature, sha512 };
}

function mockFetch(routes) {
  return async (url) => {
    const body = routes[url];
    if (!body) return { ok: false, status: 404, async arrayBuffer() { return new ArrayBuffer(0); } };
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(body, "utf8");
    return {
      ok: true,
      status: 200,
      async arrayBuffer() {
        return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      },
    };
  };
}

test("parseFeedYaml extracts version, path, sha512, and file list", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "lexebot-sig-test-"));
  try {
    const f = makeFixture(dir);
    const parsed = parseFeedYaml(f.feedText);
    assert.equal(parsed.version, "1.10.7");
    assert.equal(parsed.path, "LexeBot-1.10.7-setup.exe");
    assert.equal(parsed.sha512, f.sha512);
    assert.equal(parsed.files.length, 1);
    assert.equal(parsed.files[0].url, "LexeBot-1.10.7-setup.exe");
    assert.equal(parsed.files[0].sha512, f.sha512);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("verifyDownloadedUpdate accepts a validly signed manifest and matching installer", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "lexebot-sig-test-"));
  try {
    const f = makeFixture(dir);
    assert.equal(verifyFeedSignature(f.feedBytes, f.signature, f.publicKeyPem), true);
    const res = await verifyDownloadedUpdate({
      feedUrl: "https://updates.example.test/download/",
      files: [f.installerFile],
      info: { version: "1.10.7" },
      publicKeyPem: f.publicKeyPem,
      fetchImpl: mockFetch({
        "https://updates.example.test/download/latest.yml": f.feedBytes,
        "https://updates.example.test/download/latest.yml.sig": `${f.signature}\n`,
      }),
    });
    assert.deepEqual(res, { ok: true, version: "1.10.7" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("verifyDownloadedUpdate rejects tampered manifest, wrong key, missing signature, version mismatch, and altered installer", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "lexebot-sig-test-"));
  try {
    const f = makeFixture(dir);
    const { publicKey: otherPublicKey } = generateKeyPairSync("ed25519");
    const otherPublicKeyPem = otherPublicKey.export({ type: "spki", format: "pem" }).toString();

    // Tampered manifest
    await assert.rejects(
      () => verifyDownloadedUpdate({
        feedUrl: "https://updates.example.test/download",
        files: [f.installerFile],
        info: { version: "1.10.7" },
        publicKeyPem: f.publicKeyPem,
        fetchImpl: mockFetch({
          "https://updates.example.test/download/latest.yml": `${f.feedText}\n# tampered`,
          "https://updates.example.test/download/latest.yml.sig": f.signature,
        }),
      }),
      /invalid Ed25519 signature/,
    );

    // Wrong public key
    await assert.rejects(
      () => verifyDownloadedUpdate({
        feedUrl: "https://updates.example.test/download",
        files: [f.installerFile],
        info: { version: "1.10.7" },
        publicKeyPem: otherPublicKeyPem,
        fetchImpl: mockFetch({
          "https://updates.example.test/download/latest.yml": f.feedBytes,
          "https://updates.example.test/download/latest.yml.sig": f.signature,
        }),
      }),
      /invalid Ed25519 signature/,
    );

    // Missing .sig
    await assert.rejects(
      () => verifyDownloadedUpdate({
        feedUrl: "https://updates.example.test/download",
        files: [f.installerFile],
        info: { version: "1.10.7" },
        publicKeyPem: f.publicKeyPem,
        fetchImpl: mockFetch({
          "https://updates.example.test/download/latest.yml": f.feedBytes,
        }),
      }),
      /HTTP 404/,
    );

    // Version mismatch
    await assert.rejects(
      () => verifyDownloadedUpdate({
        feedUrl: "https://updates.example.test/download",
        files: [f.installerFile],
        info: { version: "1.10.8" },
        publicKeyPem: f.publicKeyPem,
        fetchImpl: mockFetch({
          "https://updates.example.test/download/latest.yml": f.feedBytes,
          "https://updates.example.test/download/latest.yml.sig": f.signature,
        }),
      }),
      /version mismatch/,
    );

    // Altered installer file on disk
    writeFileSync(f.installerFile, Buffer.from("trojanized-installer"));
    await assert.rejects(
      () => verifyDownloadedUpdate({
        feedUrl: "https://updates.example.test/download",
        files: [f.installerFile],
        info: { version: "1.10.7" },
        publicKeyPem: f.publicKeyPem,
        fetchImpl: mockFetch({
          "https://updates.example.test/download/latest.yml": f.feedBytes,
          "https://updates.example.test/download/latest.yml.sig": f.signature,
        }),
      }),
      /SHA-512 mismatch/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

#!/usr/bin/env node
// LexeBot: this file is new, not part of OpenMausBot.
// LexeBot: signs a release manifest (`release/latest.yml` -> `release/latest.yml.sig`) using the offline Ed25519
// release private key (`LEXEBOT_UPDATE_SIGNING_KEY` or `~/.lexebot-release/update-signing.pem`) and verifies it
// against the pinned public key in `electron/update-signature.mjs`.
import { sign as cryptoSign } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { UPDATE_PUBLIC_KEY_PEM, verifyFeedSignature } from "../electron/update-signature.mjs";

const manifestPath = path.resolve(process.argv[2] ?? path.join("release", "latest.yml"));
const keyPath = path.resolve(
  process.env.LEXEBOT_UPDATE_SIGNING_KEY || path.join(os.homedir(), ".lexebot-release", "update-signing.pem"),
);

const feedBytes = readFileSync(manifestPath);
const privateKeyPem = readFileSync(keyPath, "utf8");
const signature = cryptoSign(null, feedBytes, privateKeyPem).toString("base64");

if (!verifyFeedSignature(feedBytes, signature, UPDATE_PUBLIC_KEY_PEM)) {
  console.error("Signed manifest failed self-verification against pinned UPDATE_PUBLIC_KEY_PEM!");
  process.exit(1);
}

const sigPath = `${manifestPath}.sig`;
writeFileSync(sigPath, `${signature}\n`, { mode: 0o644 });
console.log(`Signed ${manifestPath} -> ${sigPath} (verified against pinned Ed25519 public key)`);

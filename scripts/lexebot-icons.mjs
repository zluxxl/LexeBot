// LexeBot: this file is new, not part of OpenMausBot.
//
// Draws LexeBot's app icon, the yellow glass Dot on a dark tile, and writes every size the desktop app, the installer
// and the web page ask for:  node scripts/lexebot-icons.mjs
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { Resvg } from "@resvg/resvg-js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

// The Dot's outline in its own 200-unit space, as in scripts/mascot-bodies/lexe-dots.ts.
const DOT = "M100 34C147.12 34 176 79 176 121C176 163 144.08 184 100 184C55.92 184 24 163 24 121C24 79 52.88 34 100 34Z";

export const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" role="img" aria-labelledby="title desc">
  <title id="title">LexeBot</title>
  <desc id="desc">A yellow glass Dot with two dark eyes and a small smile on a dark, rounded app tile.</desc>
  <defs>
    <clipPath id="tile"><rect width="1024" height="1024" rx="230"/></clipPath>
    <linearGradient id="night" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#26262D"/><stop offset="1" stop-color="#0C0C10"/></linearGradient>
    <radialGradient id="halo" cx="0.5" cy="0.56" r="0.5"><stop offset="0" stop-color="#F0B429" stop-opacity="0.42"/><stop offset="1" stop-color="#F0B429" stop-opacity="0"/></radialGradient>
    <linearGradient id="body" x1="0.75" y1="0" x2="0.25" y2="1"><stop offset="0" stop-color="#FFE9A6"/><stop offset="0.55" stop-color="#F0B429"/><stop offset="1" stop-color="#C98A12"/></linearGradient>
    <clipPath id="in"><path d="${DOT}"/></clipPath>
    <filter id="soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="7"/></filter>
    <filter id="ground" x="-50%" y="-200%" width="200%" height="500%"><feGaussianBlur stdDeviation="16"/></filter>
    <radialGradient id="glow" gradientUnits="userSpaceOnUse" cx="106" cy="148" r="70"><stop offset="0" stop-color="#fff" stop-opacity="0.55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
    <linearGradient id="cap" gradientUnits="userSpaceOnUse" x1="0" y1="31" x2="0" y2="109"><stop offset="0" stop-color="#fff" stop-opacity="0.5"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
    <linearGradient id="rim" gradientUnits="userSpaceOnUse" x1="36" y1="40" x2="118" y2="130"><stop offset="0" stop-color="#fff" stop-opacity="0.9"/><stop offset="0.8" stop-color="#fff" stop-opacity="0"/></linearGradient>
    <linearGradient id="bounce" gradientUnits="userSpaceOnUse" x1="170" y1="181" x2="94" y2="103"><stop offset="0" stop-color="#fff" stop-opacity="0.6"/><stop offset="0.72" stop-color="#fff" stop-opacity="0"/></linearGradient>
  </defs>
  <g clip-path="url(#tile)">
    <rect width="1024" height="1024" fill="url(#night)"/>
    <rect width="1024" height="1024" fill="url(#halo)"/>
    <ellipse cx="512" cy="858" rx="250" ry="26" fill="#000" opacity="0.5" filter="url(#ground)"/>
    <g transform="translate(512 528) scale(4.5) translate(-100 -109)">
      <path d="${DOT}" fill="url(#body)"/>
      <g clip-path="url(#in)">
        <path d="${DOT}" fill="none" stroke="#000" stroke-opacity="0.17" stroke-width="22" filter="url(#soft)"/>
        <rect x="24" y="34" width="152" height="150" fill="url(#glow)"/>
        <ellipse cx="100" cy="64" rx="85" ry="50" fill="url(#cap)"/>
        <path d="${DOT}" fill="none" stroke="#fff" stroke-opacity="0.3" stroke-width="3"/>
        <path d="${DOT}" fill="none" stroke="url(#bounce)" stroke-width="10"/>
        <path d="${DOT}" fill="none" stroke="url(#rim)" stroke-width="7"/>
        <path d="M48 100C48 76 60 60 80 50" fill="none" stroke="#fff" stroke-opacity="0.85" stroke-width="5.5" stroke-linecap="round"/>
      </g>
      <ellipse cx="73" cy="114" rx="11.5" ry="17" fill="#16171C"/>
      <ellipse cx="127" cy="114" rx="11.5" ry="17" fill="#16171C"/>
      <ellipse cx="69" cy="107" rx="4.2" ry="5.4" fill="#fff" opacity="0.92"/>
      <ellipse cx="123" cy="107" rx="4.2" ry="5.4" fill="#fff" opacity="0.92"/>
      <path d="M89 139Q100 150 111 139" fill="none" stroke="#16171C" stroke-width="5" stroke-linecap="round"/>
    </g>
  </g>
</svg>
`;

const png = (size) => new Resvg(ICON_SVG, { fitTo: { mode: "width", value: size } }).render().asPng();

/** A Windows icon file holding each size as a PNG, which Windows Vista and later read. */
function ico(sizes) {
  const images = sizes.map((size) => ({ size, data: png(size) }));
  const header = Buffer.alloc(6 + images.length * 16);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, data }, index) => {
    const at = 6 + index * 16;
    header.writeUInt8(size === 256 ? 0 : size, at);
    header.writeUInt8(size === 256 ? 0 : size, at + 1);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(data.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...images.map((image) => image.data)]);
}

/** A macOS icon file: each entry is a four-letter size code, its length, and a PNG. */
function icns(entries) {
  const parts = entries.map(([code, size]) => {
    const data = png(size);
    const head = Buffer.alloc(8);
    head.write(code, 0, "ascii");
    head.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([head, data]);
  });
  const head = Buffer.alloc(8);
  head.write("icns", 0, "ascii");
  head.writeUInt32BE(8 + parts.reduce((sum, part) => sum + part.length, 0), 4);
  return Buffer.concat([head, ...parts]);
}

function write(path, data) {
  const file = join(ROOT, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
  console.log(`wrote ${path}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  write("build/icon.svg", ICON_SVG);
  write("public/app-icon.svg", ICON_SVG);
  write("build/icon-1024.png", png(1024));
  write("electron/resources/app-icon.png", png(1024));
  write("public/app-icon-512.png", png(512));
  write("public/app-icon-192.png", png(192));
  write("public/apple-touch-icon.png", png(180));
  for (const size of [16, 32, 64, 128, 256, 512]) {
    write(`build/icon.iconset/icon_${size}x${size}.png`, png(size));
    write(`build/icon.iconset/icon_${size}x${size}@2x.png`, png(size * 2));
  }
  write("build/icon.ico", ico([16, 24, 32, 48, 64, 128, 256]));
  write("build/icon.icns", icns([["icp4", 16], ["icp5", 32], ["icp6", 64], ["ic07", 128], ["ic08", 256], ["ic09", 512], ["ic10", 1024], ["ic11", 32], ["ic12", 64], ["ic13", 256], ["ic14", 512]]));
}

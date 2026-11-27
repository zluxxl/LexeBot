// LexeBot: this file is new, not part of OpenMausBot.
//
// Renames the upstream product to LexeBot across the tracked tree, the same way every time, so a newer upstream version
// can be renamed with one run before it is compared or merged:
//
//   node scripts/lexebot-rename.mjs           rename contents and paths
//   node scripts/lexebot-rename.mjs --check   only report what would change and what would be left
//
// Left alone on purpose: the upstream project's own addresses (they stay recognisable to the local-only guard and never
// turn into a domain or package that belongs to someone else), its license files, bundled third-party code, and the word
// German word "Maus" where it means the computer mouse.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CHECK = process.argv.includes("--check");

/** Paths never read or renamed. */
const SKIP = [
  /^LICENSE$/, /^NOTICE$/, /^LICENSING\.md$/, /^CLA\.md$/,
  /^third_party\//, /^enterprise\//, /^\.github\//, /^\.oss-scanner\//,
  /^electron\/local-only[^/]*$/,
  /^scripts\/lexebot-rename\.mjs$/,
  /^pnpm-lock\.yaml$/,
  /^src\/locales\/source-hashes\.json$/,
];

/** Text that keeps the upstream spelling: masked before the rename, restored after. */
const KEEP = [
  // this fork's own change notices, which name the project the code came from
  /changed from OpenMausBot/g,
  /not part of OpenMausBot/g,
  // the upstream company's own name, and German for the computer mouse
  /Supa[Mm]aus/g,
  /Maus- oder Tastatur/g,
  /deine Maus und Tastatur/g,
  // upstream's hosts and mail addresses
  /(?:[A-Za-z0-9*_-]+\.)*[A-Za-z0-9-]*[Mm]aus[Bb]ot\.(?:com|si|cloud|invalid)(?![A-Za-z0-9-])/g,
  /[A-Za-z0-9-]*mausbot[A-Za-z0-9-]*\.[A-Za-z0-9-]+\.workers\.dev/g,
  // upstream's repositories and container images
  /milind-soni\/[A-Za-z0-9._-]+/g,
  /ghcr\.io\/[A-Za-z0-9._/-]+/g,
  // upstream's npm package: a renamed command would name a package this project does not own
  /\b(?:npm (?:i|install|update|uninstall)(?: -{1,2}[A-Za-z-]+)*|pnpm (?:add|dlx)(?: -g)?|yarn global add|bunx?) openmausbot(?:@[\w.-]*)?/g,
];

const RULES = [
  // "npx openmausbot …" would fetch upstream's package: here the command is this build's own `lexebot`
  [/\bnpx(?: -y| --yes)? openmausbot(?:@[A-Za-z0-9_.${}-]*)?/g, "lexebot"],
  [/\b([Aa])n (?=OpenMaus(?:Bot)?(?![A-Za-z0-9_]))/g, "$1 "],
  [/\b([dD])['’](?=OpenMausBot)/g, "$1e "],
  [/com\.openmausbot\.app/g, "com.lexebot.app"],
  [/OpenMausBot/g, "LexeBot"],
  [/OPENMAUSBOT/g, "LEXEBOT"],
  [/openMausBot/g, "lexeBot"],
  [/Openmausbot/g, "Lexebot"],
  [/openmausbot/g, "lexebot"],
  [/MausBot/g, "LexeBot"],
  [/MAUSBOT/g, "LEXEBOT"],
  [/mausBot/g, "lexeBot"],
  [/Mausbot/g, "Lexebot"],
  [/mausbot/g, "lexebot"],
  [/OPENMAUS/g, "LEXEBOT"],
  [/OpenMaus(?!Bot)/g, "LexeBot"],
  [/openMaus(?!Bot)/g, "lexeBot"],
  [/openmaus(?!bot)/g, "lexebot"],
  // "Maus" alone is upstream's word for a bot and its mascot: in identifiers it becomes Lexe, and only where it is a
  // word or a part of a name of its own, never inside another word (German "Bildschirmauswahl").
  [/Mauses(?![a-z])/g, "Lexes"],
  [/(?<![a-z])mauses(?![a-z])/g, "lexes"],
  [/Maus(?![a-z])/g, "Lexe"],
  [/(?<![a-z])maus(?=team|backup|(?![a-z]))/g, "lexe"],
  // a line break written as \n directly before the word, inside a string
  [/(?<=\\n)maus(?![a-z])/g, "lexe"],
  [/(?<![A-Z])MAUS(?![A-Z])/g, "LEXE"],
];

/** In the language packs a bare "Maus" is a sentence's word for a bot. */
const LOCALE_FILE = /^src\/locales\/[a-z-]+\.json$/;
const LOCALE_RULES = [[/(?<![A-Za-z])Maus(?![A-Za-z])/g, "Bot"]];

export function rename(text, file = "") {
  const kept = [];
  let masked = text;
  for (const pattern of KEEP) {
    masked = masked.replace(pattern, (match) => {
      kept.push(match);
      return `\uE000${kept.length - 1}\uE000`;
    });
  }
  if (LOCALE_FILE.test(file)) for (const [pattern, replacement] of LOCALE_RULES) masked = masked.replace(pattern, replacement);
  for (const [pattern, replacement] of RULES) masked = masked.replace(pattern, replacement);
  return masked.replace(/\uE000(\d+)\uE000/g, (_match, index) => kept[Number(index)]);
}

const isBinary = (buffer) => buffer.subarray(0, 8000).includes(0);

function main() {
  const files = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\0").filter(Boolean);
  let contents = 0;
  let paths = 0;
  const left = new Map();
  for (const file of files) {
    if (SKIP.some((pattern) => pattern.test(file))) continue;
    const absolute = join(ROOT, file);
    if (!existsSync(absolute)) continue;
    const buffer = readFileSync(absolute);
    let target = file;
    if (!isBinary(buffer)) {
      const before = buffer.toString("utf8");
      const after = rename(before, file);
      if (after !== before) {
        contents += 1;
        if (!CHECK) writeFileSync(absolute, after);
      }
      for (const match of after.replaceAll("\0", "").matchAll(/[A-Za-z0-9_.@/-]*[Mm][Aa][Uu][Ss][A-Za-z0-9_.-]*/g)) left.set(match[0], (left.get(match[0]) ?? 0) + 1);
    }
    const renamed = rename(file);
    if (renamed !== file) {
      paths += 1;
      target = renamed;
      if (!CHECK) {
        mkdirSync(dirname(join(ROOT, target)), { recursive: true });
        renameSync(absolute, join(ROOT, target));
      }
    }
  }
  console.log(`${CHECK ? "would change" : "changed"}: ${contents} files' contents, ${paths} paths`);
  const leftover = [...left.entries()].sort((a, b) => b[1] - a[1]);
  console.log(`kept upstream spellings: ${leftover.length} distinct, ${leftover.reduce((sum, [, count]) => sum + count, 0)} in all`);
  for (const [text, count] of leftover.slice(0, 60)) console.log(`  ${String(count).padStart(5)}  ${text}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();

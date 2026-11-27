# Licensing

LexeBot is open source under the [Apache License 2.0](LICENSE).

## Where the code comes from

LexeBot is a modified version of [OpenMausBot](https://github.com/milind-soni/OpenMausBot), Copyright 2026 Milind
Soni and OpenMausBot contributors, used under the Apache License 2.0. [NOTICE](NOTICE) carries the original
notices. Files changed from the original carry a "changed from OpenMausBot" note or were renamed by
`scripts/lexebot-rename.mjs`; files that are new say so in their first line.

The original keeps a source-available layer in a folder named `enterprise/` under a separate license. That folder
is not part of this repository. Its hook point, `server/enterprise.ts`, is Apache-licensed core code and stays: it
finds no layer and reports the open-source edition.

## Contributions

Contribute under Apache 2.0. No sign-off and no contributor agreement is required. Submit only code you wrote or
have the right to contribute.

## Third-party components and trademarks

Bundled third-party software keeps its own licenses; notices, license texts and source locations are listed in
[NOTICE](NOTICE) and [`third_party/`](third_party/).

The OpenMausBot and MausBot names and the original mascot are trademarks of their owner. The Apache License does
not grant trademark rights (section 6), which is why this project has its own name, icon and figures. The same
holds for LexeBot: if you publish a build of your own, give it your own name.

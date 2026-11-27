import { describe, expect, it } from "vitest";

import {
  checkSentinelInstall, launchdPlist, sentinelCommand, sentinelLaunchdPlist, sentinelServicePlan, sentinelSystemdService, sentinelSystemdTimer,
  sentinelUnitCommand, serviceCommand, servicePlan, shippedSentinelCli, systemdUnit, unstableInstallWarning, type ServiceSpec,
} from "./service-unit.ts";

const spec: ServiceSpec = {
  node: "/usr/bin/node",
  script: "/usr/lib/node_modules/lexebot/cli.js",
  serveArgs: ["--port", "8799", "--data-dir", "/home/lexe/.lexebot", "--domain", "lexe.example.com", "--no-pair"],
  dataDir: "/home/lexe/.lexebot",
  user: "lexe",
  home: "/home/lexe",
  bindsLowPorts: true,
  label: "agentada",
};

describe("service units", () => {
  it("runs the same serve command, with strip-types only for a checkout", () => {
    expect(serviceCommand(spec)).toEqual(["/usr/bin/node", "/usr/lib/node_modules/lexebot/cli.js", "serve", ...spec.serveArgs]);
    expect(serviceCommand({ ...spec, script: "/srv/LexeBot/server/lexebot.ts" })[1]).toBe("--experimental-strip-types");
  });

  it("renders a systemd unit that restarts, runs as the user, and grants low ports only for --domain", () => {
    const unit = systemdUnit(spec);
    expect(unit).toContain("Description=LexeBot (agentada)");
    expect(unit).toContain("User=lexe");
    expect(unit).toContain("Environment=OMB_DATA_DIR=/home/lexe/.lexebot");
    expect(unit).toContain("ExecStart=/usr/bin/node /usr/lib/node_modules/lexebot/cli.js serve --port 8799 --data-dir /home/lexe/.lexebot --domain lexe.example.com --no-pair");
    expect(unit).toContain("Restart=always");
    expect(unit).toContain("AmbientCapabilities=CAP_NET_BIND_SERVICE");
    expect(unit).toContain("WantedBy=multi-user.target");
    const local = systemdUnit({ ...spec, bindsLowPorts: false, serveArgs: ["--port", "8799", "--data-dir", "/home/lexe/.lexebot"] });
    expect(local).not.toContain("CAP_NET_BIND_SERVICE");
    expect(systemdUnit({ ...spec, dataDir: "/home/lexe/My Data", serveArgs: ["--data-dir", "/home/lexe/My Data"] })).toContain('ExecStart=/usr/bin/node /usr/lib/node_modules/lexebot/cli.js serve --data-dir "/home/lexe/My Data"');
  });

  it("renders a launchd agent that keeps the server alive and logs under the data dir", () => {
    const plist = launchdPlist({ ...spec, home: "/Users/lexe", dataDir: "/Users/lexe/.lexebot" });
    expect(plist).toContain("<string>com.lexebot.serve</string>");
    expect(plist).toContain("<string>/usr/bin/node</string>");
    expect(plist).toContain("<string>serve</string>");
    expect(plist).toContain("<string>lexe.example.com</string>");
    expect(plist).toContain("<key>KeepAlive</key>");
    expect(plist).toContain("/Users/lexe/.lexebot/logs/service.log");
    expect(launchdPlist({ ...spec, serveArgs: ["--label", "a & b <c>"] })).toContain("<string>a &amp; b &lt;c&gt;</string>");
  });

  it("refuses to point a service at an npx cache, and knows where each platform's file goes", () => {
    expect(unstableInstallWarning("/home/lexe/.npm/_npx/abc123/node_modules/lexebot/cli.js")).toMatch(/npm install -g openmausbot/);
    expect(unstableInstallWarning("/usr/lib/node_modules/lexebot/cli.js")).toBeNull();
    const linux = servicePlan("linux", "/home/lexe/.lexebot");
    expect(linux?.installed).toBe("/etc/systemd/system/lexebot.service");
    expect(linux?.activate.join("\n")).toContain("systemctl enable --now lexebot");
    const mac = servicePlan("darwin", "/Users/lexe/.lexebot", "/Users/lexe");
    expect(mac?.installed).toBe("/Users/lexe/Library/LaunchAgents/com.lexebot.serve.plist");
    expect(mac?.activate.join("\n")).toContain("launchctl bootstrap gui/$(id -u)");
    expect(servicePlan("win32", "C:\\x")).toBeNull();
  });

  it("renders Sentinel as a launchd agent on an interval, under its own label, logging outside the data dir", () => {
    const out = "/Users/lexe/Library/Application Support/lexebot-sentinel";
    const sentinel = { node: "/usr/bin/node", script: "/usr/lib/node_modules/lexebot/cli.js", dataDir: "/Users/lexe/.lexebot", home: "/Users/lexe", out };
    expect(sentinelCommand(sentinel)).toEqual(["/usr/bin/node", "/usr/lib/node_modules/lexebot/cli.js", "sentinel", "--once", "--data-dir", "/Users/lexe/.lexebot", "--out", out]);
    expect(sentinelCommand({ ...sentinel, script: "/srv/LexeBot/server/lexebot.ts" })[1]).toBe("--experimental-strip-types");
    const plist = sentinelLaunchdPlist(sentinel);
    expect(plist).toContain("<string>com.lexebot.sentinel</string>");
    expect(plist).toContain("<key>StartInterval</key>\n\t<integer>120</integer>");
    expect(plist).toContain("<string>sentinel</string>");
    expect(plist).not.toContain("KeepAlive");
    expect(plist).toContain(`<string>${out}/sentinel.log</string>`);
    expect(plist).not.toContain(".lexebot/logs");
    const mac = sentinelServicePlan("darwin", out, "/Users/lexe");
    expect(mac?.files).toEqual([{ name: "com.lexebot.sentinel.plist", installed: "/Users/lexe/Library/LaunchAgents/com.lexebot.sentinel.plist" }]);
    // a path with a space is one argument in the printed commands
    expect(mac?.activate[0]).toBe("mkdir -p /Users/lexe/Library/LaunchAgents && cp '/Users/lexe/Library/Application Support/lexebot-sentinel/com.lexebot.sentinel.plist' /Users/lexe/Library/LaunchAgents/com.lexebot.sentinel.plist");
    expect(mac?.deactivate[0]).toBe("launchctl bootout gui/$(id -u)/com.lexebot.sentinel");
  });

  it("renders Sentinel as a systemd user timer, with no root", () => {
    const sentinel = { node: "/usr/bin/node", script: "/usr/lib/node_modules/lexebot/cli.js", dataDir: "/home/lexe/My Data", home: "/home/lexe", out: "/home/lexe/.local/state/lexebot-sentinel" };
    const unit = sentinelSystemdService(sentinel);
    expect(unit).toContain("Type=oneshot");
    expect(unit).toContain('ExecStart=/usr/bin/node /usr/lib/node_modules/lexebot/cli.js sentinel --once --data-dir "/home/lexe/My Data" --out /home/lexe/.local/state/lexebot-sentinel');
    expect(unit).not.toContain("User=");
    expect(sentinelSystemdTimer()).toContain("OnUnitActiveSec=120s");
    expect(sentinelSystemdTimer()).toContain("WantedBy=timers.target");
    const linux = sentinelServicePlan("linux", sentinel.out, "/home/lexe");
    expect(linux?.files.map((file) => file.installed)).toEqual(["/home/lexe/.config/systemd/user/lexebot-sentinel.service", "/home/lexe/.config/systemd/user/lexebot-sentinel.timer"]);
    expect(linux?.activate[0]).toContain("cp /home/lexe/.local/state/lexebot-sentinel/lexebot-sentinel.service");
    expect(linux?.activate.join("\n")).toContain("systemctl --user enable --now lexebot-sentinel.timer");
    expect(linux?.activate.join("\n")).not.toContain("sudo");
    expect(sentinelServicePlan("win32", "C:\\x")).toBeNull();
  });

  it("finds the CLI the installed desktop app ships, and runs it as Node", () => {
    const app = "/Applications/LexeBot.app/Contents";
    const present = new Set([`${app}/MacOS/LexeBot`, `${app}/Resources/server/lexebot.js`]);
    expect(shippedSentinelCli("darwin", "/Users/lexe", (path) => present.has(path))).toEqual({ node: `${app}/MacOS/LexeBot`, script: `${app}/Resources/server/lexebot.js` });
    const user = "/Users/lexe/Applications/LexeBot.app/Contents";
    expect(shippedSentinelCli("darwin", "/Users/lexe", (path) => path.startsWith(user))?.script).toBe(`${user}/Resources/server/lexebot.js`);
    expect(shippedSentinelCli("linux", "/home/lexe", (path) => path.startsWith("/opt/LexeBot/"))).toEqual({ node: "/opt/LexeBot/lexebot", script: "/opt/LexeBot/resources/server/lexebot.js" });
    // an app with its script missing, or one released before Sentinel, is no CLI for it
    expect(shippedSentinelCli("darwin", "/Users/lexe", (path) => path.endsWith("MacOS/LexeBot"))).toBeNull();
    expect(shippedSentinelCli("darwin", "/Users/lexe", (path) => present.has(path), () => false)).toBeNull();
    expect(shippedSentinelCli("win32", "C:\\Users\\lexe", () => true)).toBeNull();

    const spec = { node: `${app}/MacOS/LexeBot`, script: `${app}/Resources/server/lexebot.js`, dataDir: "/Users/lexe/.lexebot", home: "/Users/lexe", out: "/tmp/s", electronRunAsNode: true };
    expect(sentinelLaunchdPlist(spec)).toContain("<key>ELECTRON_RUN_AS_NODE</key>\n\t\t<string>1</string>");
    expect(sentinelSystemdService(spec)).toContain("Environment=ELECTRON_RUN_AS_NODE=1");
    expect(sentinelLaunchdPlist({ ...spec, electronRunAsNode: false })).not.toContain("ELECTRON_RUN_AS_NODE");
  });

  it("keeps every path one quoted value in the systemd unit, and refuses one no unit can hold", () => {
    const spec = { node: "/usr/bin/node", script: "/srv/omb/cli.js", dataDir: "/home/lexe/100% $HOME\\", home: "/home/my lexe", out: "/home/my lexe/.local/state/lexebot-sentinel" };
    const unit = sentinelSystemdService(spec);
    expect(unit).toContain('Environment="HOME=/home/my lexe"');
    // % is no specifier, $ no variable, and the trailing backslash no continuation
    expect(unit).toContain('"/home/lexe/100%% $$HOME\\\\"');
    expect(sentinelUnitCommand(unit)).toEqual({ node: "/usr/bin/node", script: "/srv/omb/cli.js" });
    expect(sentinelUnitCommand(sentinelSystemdService({ ...spec, script: "/srv/100% $x/cli.js" }))?.script).toBe("/srv/100% $x/cli.js");
    for (const bad of ["/home/lexe\n[Service]\nExecStartPre=/bin/true", "/home/lexe\r", "/home/\0lexe"]) {
      expect(() => sentinelSystemdService({ ...spec, home: bad })).toThrow(/line break or NUL/);
      expect(() => sentinelLaunchdPlist({ ...spec, dataDir: bad })).toThrow(/line break or NUL/);
    }
  });

  it("reads back what an installed unit runs, and calls it stale when either path is gone", () => {
    const spec = { node: "/opt/node & co/bin/node", script: "/srv/omb/cli.js", dataDir: "/home/lexe/My Data", home: "/home/lexe", out: "/home/lexe/.local/state/lexebot-sentinel" };
    expect(sentinelUnitCommand(sentinelLaunchdPlist(spec))).toEqual({ node: "/opt/node & co/bin/node", script: "/srv/omb/cli.js" });
    expect(sentinelUnitCommand(sentinelSystemdService(spec))).toEqual({ node: "/opt/node & co/bin/node", script: "/srv/omb/cli.js" });
    expect(sentinelUnitCommand("[Service]\nType=oneshot\n")).toBeNull();

    const unit = "/home/lexe/.config/systemd/user/lexebot-sentinel.service";
    const timer = "/home/lexe/.config/systemd/user/lexebot-sentinel.timer";
    const files = new Map([[unit, sentinelSystemdService(spec)]]);
    const fs = (present: string[]) => ({ exists: (path: string) => files.has(path) || present.includes(path), read: (path: string) => files.get(path)! });
    expect(checkSentinelInstall("linux", "/home/lexe", fs([spec.node, spec.script, timer]))).toMatchObject({ status: "ok", unit });
    expect(checkSentinelInstall("linux", "/home/lexe", fs([spec.node, timer]))).toMatchObject({ status: "stale", missing: ["/srv/omb/cli.js"] });
    // the service without its timer never runs
    expect(checkSentinelInstall("linux", "/home/lexe", fs([spec.node, spec.script]))).toMatchObject({ status: "stale", missing: [timer] });
    expect(checkSentinelInstall("darwin", "/Users/lexe", fs([]))).toEqual({ status: "not_installed", unit: "/Users/lexe/Library/LaunchAgents/com.lexebot.sentinel.plist" });
    files.set(unit, "garbage");
    expect(checkSentinelInstall("linux", "/home/lexe", fs([]))).toEqual({ status: "unreadable", unit });
    expect(checkSentinelInstall("win32", "C:\\Users\\lexe", fs([]))).toEqual({ status: "unsupported" });
  });
});

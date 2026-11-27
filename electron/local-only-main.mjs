// LexeBot: this file is new, not part of OpenMausBot.
//
// Security invariant: the desktop app's own network stack (its windows, session.fetch, the updater's session) resolves
// none of the blocked hosts. Chromium reads the switch at startup, so this module is imported before the app is ready.
import { app } from "electron";

import { chromiumHostRules } from "./local-only.mjs";

const SWITCH = "host-resolver-rules";

app.commandLine.appendSwitch(SWITCH, [app.commandLine.getSwitchValue(SWITCH), chromiumHostRules()].filter(Boolean).join(", "));

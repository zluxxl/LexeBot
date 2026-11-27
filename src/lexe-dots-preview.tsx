// LexeBot: this file is new, not part of OpenMausBot.
// A sheet of LexeBot's own figures, drawn by the app's real figure component: /lexe-dots-preview.html?skin=daylight
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { LexeAvatar } from "@/components/Avatar";
import { LEXE_COLOR_NAMES, type LexeColor, type LexeState } from "@/lib/mascot";
import { MASCOT_BODIES, MASCOT_BODY_IDS } from "../shared/mascot-bodies";
import "./styles.css";

const skin = new URLSearchParams(window.location.search).get("skin") ?? "midnight";
document.documentElement.dataset.skin = skin;

const LINEUP: LexeColor[] = ["yellow", "green", "orange", "coral", "silver", "blue", "teal", "red", "cyan", "purple"];
const STATES: Array<[LexeState, string]> = [["idle", "Bereit"], ["thinking", "Denkt nach"], ["working", "Arbeitet"], ["happy", "Freut sich"], ["curious", "Wartet auf dich"], ["sleeping", "Schläft"]];

function Cell({ children, label, note }: { children: React.ReactNode; label: string; note?: string }) {
  return (
    <div className="flex flex-col items-center gap-1 text-center">
      {children}
      <div className="text-[13px] font-semibold text-ink">{label}</div>
      {note && <div className="text-[11.5px] text-ink-secondary">{note}</div>}
    </div>
  );
}

function Sheet() {
  return (
    <div className="min-h-screen bg-app p-6 text-ink" style={{ width: 1160 }}>
      <div className="grid grid-cols-3 gap-4 rounded-2xl bg-panel p-6">
        <Cell label="Turnip" note="Bär"><LexeAvatar color="coral" bodyId="squircle" size={220} forward animated={false} showMouth /></Cell>
        <Cell label="LexeBot" note="Locke"><LexeAvatar color="yellow" bodyId="circle" size={220} forward animated={false} showMouth /></Cell>
        <Cell label="Pesto" note="Tropfen"><LexeAvatar color="blue" bodyId="drop" size={220} forward animated={false} showMouth /></Cell>
      </div>
      <div className="mt-6 mb-2 text-[15px] font-semibold">Die zehn Figuren</div>
      <div className="grid grid-cols-5 gap-4 rounded-2xl bg-panel p-6">
        {MASCOT_BODY_IDS.map((id, index) => (
          <Cell key={id} label={MASCOT_BODIES[id].name}><LexeAvatar color={LINEUP[index]!} bodyId={id} size={132} forward animated={false} showMouth /></Cell>
        ))}
      </div>
      <div className="mt-6 mb-2 text-[15px] font-semibold">Zwölf Farben</div>
      <div className="grid grid-cols-6 gap-4 rounded-2xl bg-panel p-6">
        {LEXE_COLOR_NAMES.map((color, index) => (
          <Cell key={color} label={color}><LexeAvatar color={color} bodyId={MASCOT_BODY_IDS[(index * 3) % MASCOT_BODY_IDS.length]} size={104} forward animated={false} showMouth /></Cell>
        ))}
      </div>
      <div className="mt-6 mb-2 text-[15px] font-semibold">Stimmungen</div>
      <div className="grid grid-cols-6 gap-4 rounded-2xl bg-panel p-6">
        {STATES.map(([state, label]) => (
          <Cell key={state} label={label}><LexeAvatar color="blue" bodyId="cursor" state={state} size={104} forward showMouth /></Cell>
        ))}
      </div>
      <div className="mt-6 mb-2 text-[15px] font-semibold">Klein, wie in der Seitenleiste</div>
      <div className="flex flex-wrap items-center gap-5 rounded-2xl bg-panel p-6">
        {MASCOT_BODY_IDS.map((id, index) => <LexeAvatar key={id} color={LINEUP[index]!} bodyId={id} size={32} forward animated={false} showMouth />)}
        {MASCOT_BODY_IDS.map((id, index) => <LexeAvatar key={`s${id}`} color={LINEUP[(index + 4) % LINEUP.length]!} bodyId={id} size={22} forward animated={false} />)}
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Sheet /></StrictMode>);

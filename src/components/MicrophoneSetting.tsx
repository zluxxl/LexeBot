// LexeBot: this file is new, not part of OpenMausBot.
import { useEffect, useRef, useState } from "react";
import { t } from "@/lib/i18n";
import { isController, listMicrophones, microphoneChoice, openMicrophone, setMicrophoneChoice, type Microphone } from "@/lib/microphone";
import { useStore } from "@/state/store";
import { Select } from "./Select";

/** Which microphone dictation and calls use, with a level so a person sees at once whether it hears them. */
export function MicrophoneSetting({ compact = false }: { compact?: boolean }) {
  const [devices, setDevices] = useState<Microphone[]>([]);
  const [choice, setChoice] = useState(() => microphoneChoice() ?? "");
  const [inUse, setInUse] = useState("");
  const [error, setError] = useState("");
  const bar = useRef<HTMLDivElement | null>(null);
  const hearsHere = useStore().state.config?.tts?.hearsHere === true;

  useEffect(() => {
    let stream: MediaStream | null = null;
    let context: AudioContext | null = null;
    let frame = 0;
    let closed = false;
    void (async () => {
      try {
        stream = await openMicrophone();
        if (closed) return void stream.getTracks().forEach((track) => track.stop());
        setError("");
        setInUse(stream.getAudioTracks()[0]?.label ?? "");
        setDevices(await listMicrophones());
        context = new AudioContext();
        const analyser = context.createAnalyser();
        context.createMediaStreamSource(stream).connect(analyser);
        const samples = new Float32Array(analyser.fftSize);
        const draw = () => {
          analyser.getFloatTimeDomainData(samples);
          let peak = 0;
          for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
          if (bar.current) bar.current.style.width = `${Math.min(100, Math.round(peak * 220))}%`;
          frame = requestAnimationFrame(draw);
        };
        draw();
      } catch {
        if (!closed) setError(t("voice.microphone.unavailable"));
      }
    })();
    return () => {
      closed = true;
      cancelAnimationFrame(frame);
      stream?.getTracks().forEach((track) => track.stop());
      void context?.close();
    };
  }, [choice]);

  const choose = (deviceId: string) => {
    setMicrophoneChoice(deviceId || null);
    setChoice(deviceId);
  };

  return (
    <div className="flex flex-col gap-1.5" data-microphone-setting="">
      <label className="flex items-center justify-between gap-2">
        <span className={compact ? "text-ink-secondary" : "text-[13px] font-medium leading-[18px] text-ink"}>{t("voice.microphone.label")}</span>
        <Select size="sm" value={choice} onChange={(event) => choose(event.target.value)} className="max-w-[190px]">
          <option value="">{t("voice.microphone.automatic")}</option>
          {devices.map((device) => <option key={device.deviceId} value={device.deviceId}>{device.label || t("voice.microphone.unnamed")}</option>)}
        </Select>
      </label>
      <div className="h-1.5 overflow-hidden rounded-full bg-inset" aria-hidden><div ref={bar} className="h-full rounded-full bg-success" style={{ width: "0%" }} /></div>
      <div className="text-[12px] leading-4 text-ink-secondary">
        {error || (inUse ? t(isController(inUse) ? "voice.microphone.controller" : "voice.microphone.listening", { name: inUse }) : t("voice.microphone.opening"))}
      </div>
      {hearsHere && !compact && <div className="text-[12px] leading-4 text-ink-secondary" data-hears-here="">{t("voice.hearsHere")}</div>}
    </div>
  );
}

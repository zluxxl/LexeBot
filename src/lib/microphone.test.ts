// LexeBot: this file is new, not part of OpenMausBot.
// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { isController, listMicrophones, microphoneChoice, openMicrophone, setMicrophoneChoice, type MicrophoneDevices } from "./microphone";

const input = (deviceId: string, label: string) => ({ kind: "audioinput", deviceId, label, groupId: "", toJSON: () => ({}) }) as MediaDeviceInfo;
const INPUTS = [input("default", "Default - Kopfhörermikrofon (Wireless Controller) (054c:09cc)"), input("communications", "Communications - Kopfhörermikrofon (Wireless Controller)"),
  input("pad", "Kopfhörermikrofon (Wireless Controller) (054c:09cc)"), input("fifine", "Mikrofon (fifine Microphone) (3142:a010)"), input("webcam", "Mikrofon (HD Pro Webcam C920)")];

function rig(inputs = INPUTS, defaultId = "pad") {
  const opened: string[] = [];
  const stopped: string[] = [];
  const devices: MicrophoneDevices = {
    enumerateDevices: async () => inputs,
    getUserMedia: async (constraints) => {
      const audio = constraints.audio as MediaTrackConstraints;
      const wanted = (audio.deviceId as { exact?: string } | undefined)?.exact ?? defaultId;
      const device = inputs.find((one) => one.deviceId === wanted);
      if (!device) throw Object.assign(new Error("gone"), { name: "OverconstrainedError" });
      opened.push(wanted);
      const track = { label: device.label, stop: () => stopped.push(wanted) };
      return { getAudioTracks: () => [track], getTracks: () => [track] } as unknown as MediaStream;
    },
  };
  return { devices, opened, stopped };
}

beforeEach(() => localStorage.clear());

describe("the microphone the app listens through", () => {
  it("knows a game controller's headset jack from a microphone", () => {
    for (const label of ["Kopfhörermikrofon (Wireless Controller) (054c:09cc)", "Headset (DualSense Wireless Controller)", "Xbox Controller"]) expect(isController(label), label).toBe(true);
    for (const label of ["Mikrofon (fifine Microphone)", "Mikrofon (PRO X)", "Microphone Array (Realtek)"]) expect(isController(label), label).toBe(false);
  });

  it("lists the real inputs without the system's aliases", async () => {
    expect((await listMicrophones(rig().devices)).map((one) => one.deviceId)).toEqual(["pad", "fifine", "webcam"]);
  });

  it("passes over a controller that is the system's default when a real microphone is attached, keeping the sound settings", async () => {
    const { devices, opened, stopped } = rig();
    const stream = await openMicrophone({ echoCancellation: true }, devices);
    expect(stream.getAudioTracks()[0]!.label).toContain("fifine");
    expect(opened).toEqual(["pad", "fifine"]);
    expect(stopped).toEqual(["pad"]);
  });

  it("keeps the system's default when it is a microphone, or when the controller is all there is", async () => {
    const real = rig(INPUTS, "webcam");
    expect((await openMicrophone({}, real.devices)).getAudioTracks()[0]!.label).toContain("C920");
    expect(real.opened).toEqual(["webcam"]);
    const only = rig([input("pad", "Kopfhörermikrofon (Wireless Controller)")]);
    expect((await openMicrophone({}, only.devices)).getAudioTracks()[0]!.label).toContain("Controller");
    expect(only.stopped).toEqual([]);
  });

  it("uses the chosen microphone, even a controller, and forgets one that is no longer attached", async () => {
    const { devices, opened } = rig();
    setMicrophoneChoice("pad");
    expect((await openMicrophone({}, devices)).getAudioTracks()[0]!.label).toContain("Controller");
    expect(opened).toEqual(["pad"]);
    setMicrophoneChoice("unplugged");
    expect((await openMicrophone({}, devices)).getAudioTracks()[0]!.label).toContain("fifine");
    expect(microphoneChoice()).toBeNull();
  });
});

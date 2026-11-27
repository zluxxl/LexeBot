// LexeBot: this file is new, not part of OpenMausBot.
//
// Which microphone dictation and calls listen through. A browser hands out the system's default input, and on a PC
// with a game controller attached that default is often the controller's headset jack, with nothing plugged in. So a
// person can choose a microphone, and without a choice a controller is passed over whenever a real microphone exists.

const KEY = "lexebot-microphone";

/** Input devices that are a game controller's headset jack rather than a microphone someone speaks into. */
const CONTROLLER = /wireless controller|dualsense|dualshock|xbox|game ?pad|controller/i;

export interface Microphone {
  deviceId: string;
  label: string;
}

export interface MicrophoneDevices {
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>;
  enumerateDevices(): Promise<MediaDeviceInfo[]>;
}

const devicesNow = (): MicrophoneDevices | null => globalThis.navigator?.mediaDevices ?? null;

export const isController = (label: string): boolean => CONTROLLER.test(label);

/** The chosen microphone's device id, or null for "let the app pick". */
export function microphoneChoice(): string | null {
  try {
    return globalThis.localStorage?.getItem(KEY) || null;
  } catch {
    return null;
  }
}

export function setMicrophoneChoice(deviceId: string | null): void {
  try {
    if (deviceId) globalThis.localStorage?.setItem(KEY, deviceId);
    else globalThis.localStorage?.removeItem(KEY);
  } catch {
  }
}

/** The real inputs, without the system's "default" and "communications" aliases; labels are empty until access is granted. */
export async function listMicrophones(devices: MicrophoneDevices | null = devicesNow()): Promise<Microphone[]> {
  if (!devices) return [];
  const all = await devices.enumerateDevices();
  return all
    .filter((device) => device.kind === "audioinput" && device.deviceId !== "default" && device.deviceId !== "communications")
    .map((device) => ({ deviceId: device.deviceId, label: device.label }));
}

const missing = (error: unknown) => error instanceof Error && (error.name === "OverconstrainedError" || error.name === "NotFoundError");
const stop = (stream: MediaStream) => stream.getTracks().forEach((track) => track.stop());

/**
 * Opens the microphone to listen through: the chosen one; with no choice the system's default, unless that is a game
 * controller and another input exists. A chosen microphone that is no longer attached is forgotten.
 */
export async function openMicrophone(audio: MediaTrackConstraints = {}, devices: MicrophoneDevices | null = devicesNow()): Promise<MediaStream> {
  if (!devices) throw new DOMException("No microphone access here", "NotSupportedError");
  const chosen = microphoneChoice();
  if (chosen) {
    try {
      return await devices.getUserMedia({ audio: { ...audio, deviceId: { exact: chosen } } });
    } catch (error) {
      if (!missing(error)) throw error;
      setMicrophoneChoice(null);
    }
  }
  const stream = await devices.getUserMedia({ audio });
  const label = stream.getAudioTracks?.()[0]?.label ?? "";
  if (!isController(label)) return stream;
  const better = (await listMicrophones(devices)).find((device) => device.label && !isController(device.label));
  if (!better) return stream;
  stop(stream);
  return devices.getUserMedia({ audio: { ...audio, deviceId: { exact: better.deviceId } } });
}

// The user's own passphrase as the mod's page takes it. AirDrop decides on the goggles
// (src/setup/code.c air_code_own); the page says the same before it saves.
import type { PanelClient } from "#tg/panel";
import contract from "../contract.json" with { type: "json" };

const { passphrase_key: KEY, passphrase_min: MIN, passphrase_max: MAX } = contract.airdrop;

const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Why AirDrop cannot use it, or null. Empty is none: a new code each time. */
export function refusal(text: string): string | null {
  if (!text) return null;
  const plain = text.replace(/[ -]/g, "");
  if (/[^A-Za-z0-9]/.test(plain)) return "it takes only letters and digits, with spaces and hyphens between them";
  if (plain.length < MIN || plain.length > MAX) return `it has ${plain.length} letters and digits, not ${MIN} to ${MAX}`;
  return null;
}

/** The saved passphrase, empty for none, or null and what to tell the user. */
export async function load(client: Pick<PanelClient, "getConfig">): Promise<{ saved: string | null; message: string }> {
  try {
    return { saved: (await client.getConfig())[KEY] ?? "", message: "" };
  } catch (e) {
    return { saved: null, message: `The passphrase could not be read: ${why(e)}.` };
  }
}

/** Saves a usable one; what to tell the user. */
export async function save(client: Pick<PanelClient, "setConfig">, text: string): Promise<string> {
  const no = refusal(text);
  if (no) return `Not saved: ${no}.`;
  try {
    await client.setConfig({ [KEY]: text });
    return "Saved.";
  } catch (e) {
    return `Not saved: ${why(e)}.`;
  }
}

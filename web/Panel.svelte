<script lang="ts">
  import { onMount } from "svelte";
  import type { PanelClient } from "#tg/panel";
  import contract from "../contract.json";
  import manifest from "../mod.json";
  import { load, save } from "./passphrase.ts";

  let { client }: { client: PanelClient } = $props();
  const { port, network_hotspot_address } = contract.airdrop;
  const { label, help } = manifest.config.passphrase;

  let text = $state("");
  let message = $state("");
  let shown = $state(false);
  let ready = $state(false);

  onMount(async () => {
    const read = await load(client);
    text = read.saved ?? "";
    message = read.message;
    ready = read.saved !== null;
  });
  async function changed() {
    ready = false;
    message = await save(client, text);
    ready = true;
  }
</script>

<section class="stack steps">
  <div class="step setting">
    <label class="small" for="airdrop-passphrase">{label}</label>
    <div class="row entry">
      <input id="airdrop-passphrase" type={shown ? "text" : "password"} bind:value={text} disabled={!ready} autocomplete="off" spellcheck="false" onchange={changed} />
      <button type="button" class="ghost" onclick={() => (shown = !shown)} aria-pressed={shown}>{shown ? "Hide" : "Show"}</button>
    </div>
    <span class="small" role="status">{message}</span>
    <span class="small muted">{help}</span>
  </div>
  <h4>How to use it</h4>
  <div class="step">
    <strong class="small">1. Set up the goggles' Wi-Fi (once)</strong>
    <span class="small muted">In the Network mod on this page, leave Mode on Hotspot and set your own password. The goggles make their own Wi-Fi: your home network is not needed.</span>
  </div>
  <div class="step">
    <strong class="small">2. On the goggles, switch Network on, then AirDrop on</strong>
    <span class="small muted">Both are under More → tinkerglass → Mods. Wait until Network is up first. AirDrop then shows an address and a code, new each time. For one that stays the same, set your own passphrase above.</span>
  </div>
  <div class="step">
    <strong class="small">3. On your computer or phone, join the goggles' Wi-Fi</strong>
    <span class="small muted">Use the hotspot name and password from step 1. The device may have no internet until you leave that Wi-Fi.</span>
  </div>
  <div class="step">
    <strong class="small">4. Open the address in a browser</strong>
    <span class="small muted">On the goggles' hotspot it is <code>http://{network_hotspot_address}:{port}</code>. Type the <code>http://</code> too, then enter the code or your passphrase.</span>
  </div>
  <div class="step">
    <strong class="small">5. Click a recording to download it</strong>
    <span class="small muted">The newest are on top. Downloads that run together share the Wi-Fi's speed.</span>
  </div>
  <div class="step">
    <strong class="small">6. When done, switch AirDrop and Network off again</strong>
    <span class="small muted">Then go back to your own Wi-Fi.</span>
  </div>
  <p class="small muted">
    Only finished recordings can be downloaded: while the goggles are recording, downloads stop. Start them again afterwards. With Network's Mode on Join, use a device on that same network and the address the goggles show. The connection is not encrypted: use a Wi-Fi you trust.
  </p>
</section>

<style>
  .steps { gap: 14px; }
  .step { display: grid; gap: 4px; max-width: 720px; }
  h4 { font-size: 15px; margin: 0; }
  strong, label { font-weight: 560; }
  .setting { max-width: 460px; }
  .entry { flex-wrap: nowrap; gap: 6px; }
  .entry input { flex: 1; min-width: 0; }
  [role="status"]:empty { display: none; }
  p { margin: 0; max-width: 720px; }
</style>

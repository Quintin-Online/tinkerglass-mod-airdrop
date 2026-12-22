<script lang="ts">
  import contract from "../contract.json";

  const { port, network_hotspot_address } = contract.airdrop;
</script>

<section class="stack steps">
  <h4>How to use it</h4>
  <div class="step">
    <strong class="small">1. Set up the goggles' Wi-Fi (once)</strong>
    <span class="small muted">In the Network mod on this page, leave Mode on Hotspot and set your own password. The goggles make their own Wi-Fi: your home network is not needed.</span>
  </div>
  <div class="step">
    <strong class="small">2. On the goggles, switch Network on, then AirDrop on</strong>
    <span class="small muted">Both are under More → tinkerglass → Mods. Wait until Network is up first. AirDrop then shows a code, new each time, and an address.</span>
  </div>
  <div class="step">
    <strong class="small">3. On your computer or phone, join the goggles' Wi-Fi</strong>
    <span class="small muted">Use the hotspot name and password from step 1. The device may have no internet until you leave that Wi-Fi.</span>
  </div>
  <div class="step">
    <strong class="small">4. Open the address in a browser</strong>
    <span class="small muted">On the goggles' hotspot it is <code>http://{network_hotspot_address}:{port}</code>. Type the <code>http://</code> too, then enter the code.</span>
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
  strong { font-weight: 560; }
  p { margin: 0; max-width: 720px; }
</style>

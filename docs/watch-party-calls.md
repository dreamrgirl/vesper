# Voice and video in a watch party

## Joining

Join a watch party, then choose **Join call**. You can listen without granting access to a microphone or camera. **Join with full mic** requests the microphone in the lobby. **Join with push to talk** starts muted during a film. The camera always starts off. Anyone with the room code can join, so share it privately.

| Control | What it does |
| --- | --- |
| Camera | Start or stop your front camera. Your preview is mirrored. A camera that is off has no tile. |
| Mic with a hand | Hold this button or **V** to speak during the film. Release, slide off the control or switch away to mute. |
| Crossed mic or green mic | In **Full mic**, tap to unmute or mute. Green means your microphone is transmitting. |
| Arrow beside the mic | Select **Push to talk** or **Full mic**. **Camera appearance** sets the initial corner, frame and camera opacity. |
| Drag | Move the camera button, arrow or a preview with a mouse or finger. Drag against either edge to tuck away the group. Hover over the remaining arrow or tap it to reopen. |
| **Leave call** | Stop your microphone and camera and close the call connections. You remain in the watch party. |

The floating controls fade after ten idle seconds. Hiding the group keeps a call going. The edge tab shows a green dot while your mic or camera is on. To stop video, turn off the camera. A microphone in push-to-talk mode can keep the system microphone indicator on between presses because Vesper keeps the device ready and sends silence. **Leave call** releases it.

The same call stays connected while switching between the catalogue, details, episodes and the player. A guest can browse during a call and choose **Back to video** to catch up. Returning from push-to-talk leaves full mic muted. Reopening a page restores only the watch party. Join the call again when ready.

## Hosting

Deploy the matching server and web client. An older party server continues to support playback with the call controls hidden. To use the Windows client, rebuild the application with the new frontend. Use the same watch party server on all devices. Use HTTPS or a loopback development origin for [microphone and camera access](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia).

The existing WebSocket handles room membership, session descriptions and network candidates. The browser creates a [WebRTC connection](https://webrtc.org/getting-started/peer-connections) per other caller. Only enrolled seats receive negotiation details. Vesper does not record the call, capture the display or send the film through a call. Direct calls can expose network addresses to participants. Use trusted rooms.

### Network configuration

For Cloudflare, the two TURN key values below are the only new settings. The existing watch party clients already understand the server response.

1. Open [Cloudflare Realtime → TURN Server](https://dash.cloudflare.com/?to=/:account/realtime/turn) and create a TURN key named `vesper`. Copy its ID and the [one-time secret](https://developers.cloudflare.com/realtime/turn/generate-credentials/). No account-wide API token is needed.
2. In the Render dashboard, open the Vesper backend and choose **Environment → Edit**. Add the first two variables in the table. Keep the secret out of Git, client settings, screenshots and chat.
3. Choose **Save only**. When rooms are empty, choose **Manual Deploy → Deploy latest commit**. A backend redeploy ends active rooms. See [Render environment variables](https://render.com/docs/configure-environment-variables).
4. Join a fresh call. The server requests a temporary credential for each caller. WebRTC still prefers a direct path. A successful direct call alone does not prove that TURN works. To verify the deployment, run `node tests/turn-live.mjs` from the project root with Chrome installed. This creates a temporary room on the live Vesper service and requests a Cloudflare relay address without sending a movie, camera or microphone feed.

| Render environment variable | Purpose |
| --- | --- |
| `TURN_KEY_ID` | Cloudflare TURN key ID (`uid`). |
| `TURN_KEY_API_TOKEN` | The full secret of that same TURN key. Only the backend needs it. |
| `PARTY_STUN_URLS` | Comma-separated STUN URLs. Defaults to `stun:stun.l.google.com:19302`. An empty value disables STUN for local tests. |
| `PARTY_TURN_URLS` | Optional comma-separated TURN or TURNS URLs for a relay that supports coturn REST credentials. |
| `PARTY_TURN_SECRET` | The matching shared secret, set only on the server. Leave unset when no relay is configured. |

The STUN service helps peers discover how to reach each other. Some mobile, school and corporate networks require a [TURN relay](https://webrtc.org/getting-started/turn-server). Without one, **Retry** can recover from a brief interruption but cannot guarantee connectivity across those networks. A call failure leaves the movie and playback controls available.

Cloudflare credentials expire after 12 hours at most. The server also requests revocation when a caller leaves, disconnects or changes sessions. A request that takes longer than 2.5 seconds or fails leaves the existing ICE configuration available. After an error, the server waits 15 seconds before trying Cloudflare again. A caller can leave and rejoin the call to try again. Missing keys leave direct calling enabled.

The server limits Cloudflare credential requests to 20 per network address per minute. Anyone who can create a room can request a temporary credential. This limit does not cap spending. Monitor usage in Cloudflare. [Realtime pricing](https://developers.cloudflare.com/realtime/sfu/platform/pricing/) includes 1,000 GB of shared monthly egress, then $0.05 per GB. Remove both key settings and redeploy to disable Cloudflare TURN. If the secret leaks, revoke the key in Cloudflare.

For self-hosted coturn instead, use `PARTY_TURN_URLS` and `PARTY_TURN_SECRET` with the [coturn shared-secret mechanism](https://github.com/coturn/coturn/wiki/turnserver). Leave those unset for Cloudflare alone.

## Performance and checks

The client requests mono audio with echo cancellation, noise suppression and automatic gain control, and asks the browser to prioritize voice. The camera target is 256 × 192 at 12 fps. The target media bitrate per peer is up to 36 kbps for audio and 160 kbps for video. In larger calls the camera budget is split among outgoing connections and the frame rate target drops to 8 fps above three other callers. Browser support for these hints varies.

A two-person local test with fake devices measured about 39 kbps each way for voice and 180 kbps each way with both cameras on. These are RTP measurements including RTP headers. Allow additional network overhead and variation with camera motion, codecs and link quality. No movie stalls occurred in the sampled 12-second sections of a generated 1080p video. The comparison cannot predict battery use or real-world connection quality on an iPad.

Direct calls work best with a few participants. Each additional caller adds another connection and media decoding work. If playback suffers, turn off cameras first. For frequent large video rooms consider a media forwarding service.

Run the full test suite after building. To repeat the comparison on Windows, run the following in PowerShell.

```powershell
$env:VESPER_CALL_BENCH='1'
npx.cmd --no-install playwright test tests/call.spec.mjs -g benchmark
Remove-Item Env:\VESPER_CALL_BENCH
```

The browser tests use generated media and fake capture devices on loopback without external STUN. The Windows integration check pairs a disposable WebView2 session with a mobile-sized Chrome session using synthetic tracks. Physical Safari, camera permissions, Bluetooth routing and cross-network TURN still need device-specific checks.

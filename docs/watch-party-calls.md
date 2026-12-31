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

| Render environment variable | Purpose |
| --- | --- |
| `PARTY_STUN_URLS` | Comma-separated STUN URLs. Defaults to `stun:stun.l.google.com:19302`. An empty value disables STUN for local tests. |
| `PARTY_TURN_URLS` | Optional comma-separated TURN or TURNS URLs for a relay that supports coturn REST credentials. |
| `PARTY_TURN_SECRET` | The matching shared secret, set only on the server. Leave unset when no relay is configured. |

The STUN service helps peers discover how to reach each other. Some mobile, school and corporate networks require a [TURN relay](https://webrtc.org/getting-started/turn-server). Without one, **Retry** can recover from a brief interruption but cannot guarantee connectivity across those networks. A call failure leaves the movie and playback controls available.

When both TURN settings are supplied the server issues per-call credentials with a 12-hour lifetime using the [coturn shared-secret mechanism](https://github.com/coturn/coturn/wiki/turnserver). Configure quotas and traffic limits on the relay. Anyone able to create a room can request temporary credentials. Keep the shared secret out of the browser, URLs and Git. A relay can incur bandwidth charges.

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

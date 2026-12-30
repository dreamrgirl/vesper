# Voice and video in Vesper watch parties

**Proposal only.** Keep the movie and its audio on each device. Let guests opt into a conversation without an account. A viewer who ignores a call or denies permission should keep watching in sync.

## Recommendation

Start with voice. Add cameras after voice works across Windows, desktop browsers and phones without disrupting Full HD playback. Keep both devices off when someone joins a watch party. Show **Join voice** in the existing party menu, then **Mute**, **Camera** and **Leave call**. Leaving the call keeps the viewer in the watch party.

Use the current Render service for room codes, playback timing and permission to join the call. Use a managed WebRTC selective forwarding unit (SFU) with TURN for audio and video. Keep the call library out of the initial player download and load it only when someone joins a call.

- A two-person call can use a [direct WebRTC connection](https://webrtc.org/getting-started/peer-connections). Some networks require a [TURN relay](https://webrtc.org/getting-started/turn-server). An eight-person mesh would require seven outgoing copies per participant. An [SFU](https://docs.livekit.io/reference/internals/livekit-sfu/) handles distribution from one upstream publication per participant, with optional layers.
- [Render web services expose one public HTTP port](https://render.com/docs/web-services). A typical [WebRTC media server needs additional UDP and TCP ports](https://docs.livekit.io/transport/self-hosting/ports-firewall/). A managed service such as LiveKit Cloud would handle those connections. Keep provider selection and spending approval separate from this plan.
- A full room in a one-hour call is 480 participant-minutes. Price that usage and the forwarded media for the target region before launch. Measure call usage separately from movie relay bandwidth. An SFU adds a media service cost even when Render only handles room control.

## Implementation order

1. **Anonymous access.** Have the server issue a short-lived [call token](https://docs.livekit.io/intro/basics/connect/) to a connected seat on request. Scope it to a unique call room and anonymous seat. Keep the signing secret server-side. Never put a call token or host token in an invitation. Revoke access on removal or party exit. End the call when the host ends the party.
2. **Listen and speak.** Let a viewer join muted and listen without camera or mic access. Request [microphone permission](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia) only on unmute and handle denial or a missing device. Request echo cancellation, recommend headphones and provide separate movie and conversation volume. Add a visible microphone indicator and a local mute for each speaker. Do not capture screen, system audio or movie tracks.
3. **Optional cameras.** Request camera permission separately. Show one active speaker or a pinned friend in a compact corner tile clear of controls and subtitles. Hide tiles on request. [Subscribe only to visible video at the displayed size](https://docs.livekit.io/transport/media/subscribe/). Start with a 320 × 180, 15 fps target. When movie buffering starts, pause incoming camera tiles and reduce or pause outgoing camera video before affecting movie resolution. Keep voice available.
4. **Privacy and exits.** Show the current participants before a viewer enables a device. Add host removal and room locking before public rollout. No recording. The host can mute or remove a participant and can never enable their devices. On camera off, leaving or loss of room membership, [stop the affected device tracks](https://developer.mozilla.org/en-US/docs/Web/API/MediaStreamTrack/stop). Rejoining after a reload starts muted with camera off. Document what the media provider receives and decide whether to require end-to-end encryption before launch.

## Release checks

- Pair the [Windows WebView2 app](https://learn.microsoft.com/en-us/dotnet/api/microsoft.web.webview2.core.corewebview2permissionkind) with Chrome, Android Chrome and iPhone Safari. Test both hosting directions, denied and ignored prompts, device changes, backgrounding, headset changes and reconnects on mobile data.
- For two, four and eight participants, measure time to first movie frame, rebuffering, decoded movie size, party drift and call data usage. Compare voice-only, camera-on and hidden-tile sessions on the same network.
- Keep movie playback and room controls usable through a call outage. Check that native phone fullscreen can hide camera tiles without blocking the movie, and that leaving the call releases device indicators. Ship cameras only after these checks pass.

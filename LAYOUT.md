# A short route to playback

Use Netflix’s top navigation, large featured title and horizontal rows. Borrow Apple TV’s direct resume action for the first row. A returning viewer can start a title in one click from Home. A new session adds the single “Ready to watch” button the brief calls for.

## What made the cut

| Finding | Reference | Evidence | Vesper |
| --- | --- | --- | --- |
| Visible navigation and compact title information make it easier to decide what to play. | [Netflix TV redesign](https://about.netflix.com/en/news/unveiling-our-innovative-new-tv-experience) | Netflix product announcement | Home, Series, Movies and My List sit above the featured artwork. Play and More Info are separate. |
| Picking an item in Continue Watching resumes immediately. | [Apple TV Home](https://support.apple.com/guide/tvapp/atvb05f2070b/web) | Apple user guide | The first row appears only after playback. Clicking any title starts or continues it. |
| Ten-second jumps, volume keys and fullscreen are familiar. Subtitle appearance is adjustable. | [Netflix shortcuts](https://help.netflix.com/en/node/24855) and [subtitle appearance](https://help.netflix.com/en/node/100267) | Netflix Help Center | Left and right skip ten seconds. White, bold captions have a dark shadow and three sizes. SRT and VTT timing can be shifted in quarter-second steps. |
| Search and captions have direct keyboard shortcuts. | [YouTube keyboard shortcuts](https://support.google.com/youtube/answer/7631406?hl=en) | YouTube Help | Press / to search and C for captions. J and L jump ten seconds. |
| Player controls can disappear during playback and stay visible on pause. | [Media Chrome’s controller](https://github.com/muxinc/media-chrome/blob/main/docs/src/pages/docs/en/components/media-controller.md) | Open-source component documentation | Controls fade after 2.4 seconds without input. Hovering the controls or opening a menu keeps them visible. |
| Screen readers need a time value on the scrubber. | [W3C media seek example](https://www.w3.org/WAI/ARIA/apg/patterns/slider/examples/slider-seek/) | Accessibility guidance | A native range input exposes the current position and duration in words. |

## Interaction counts

- From launch, Ready to watch → Play takes two clicks.
- From Home, click a card once to watch or resume. Choose the information icon for a synopsis or an episode list.
- From a series, the next episode is one click away. The picker also supports a direct season change.
- Drag a local file onto the window to bypass Browse. Select several episodes and matching subtitle files together to avoid opening them individually.

Home starts loading the catalogue while the entry button is visible. There is no profile picker, mandatory details screen, autoplaying trailer or sign-in. Audio, server and quality choices are available in the player, so a viewer can start with the first ranked source and switch later.

This is a design recommendation for this use case. The reference observations come from public documentation. I did not measure signed-in Netflix screens or test a representative sample of viewers. The Vesper interaction counts are from the implemented flows.

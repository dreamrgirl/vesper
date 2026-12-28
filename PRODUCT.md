# Vesper

Open the player, choose a title, and start watching without an account, profile picker or mandatory details screen. The Windows and browser clients share the same TypeScript interface and playback controls.

The catalogue, episodes and playback options come from a configurable API. Titles use a media type and numeric TMDB identifier. The app can also play local videos and subtitle files independently of the catalogue.

## Priorities

- One centered entry action, then one click to play or resume.
- Keep subtitles legible when controls or menus are visible.
- Load the selected season and offer Next without opening the details screen.
- Allow the viewer to choose audio, servers, quality and subtitles during playback.
- Bundle the playback engines locally, load each only when needed and use the system web runtime for the desktop app.

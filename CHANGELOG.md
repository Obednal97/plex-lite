# Changelog

All notable changes to Plex Lite. The format follows [Keep a Changelog](https://keepachangelog.com),
and versions follow [semver](https://semver.org). The version lives in `appinfo.json` and in
`PL.VERSION` (`js/core.js`), and `tools/check.mjs` fails if they differ. Tag releases `vX.Y.Z`.

While the version is `0.x`, a minor bump (0.2.0) may change behaviour or the plugin API. Patch
releases are fixes only.

## [Unreleased]

### Added

- **Home server helper: a poor-quality report keeps the file.** Poor video quality, wrong audio
  language, out of sync and burned-in subtitles no longer delete the copy first. The helper searches,
  grabs a better copy (poor quality) or another one at least as good (the rest), blocklists the old
  release, and resolves the report once Sonarr or Radarr has swapped the new file in. If nothing
  suitable is available it says so and changes nothing; a copy that never arrives (a dead torrent) is
  replaced by the next best, up to twice; if it won't import it says that too. Wrong film/episode and corrupt still delete first. `KEEP_FILE=0` brings back the
  old behaviour. See docs/HELPER.md → Keeping the file.
- **A person's page says who they are**: biography (on the TV, Up then OK opens all of it), date and
  place of birth, and death, from Plex's online catalogue. Every title shows the character they play,
  shows they only guest-starred in are listed too, and a last row has the rest of their career that
  isn't in your library (for the owner's profile only, as Plex hides titles from the others without
  saying so).
- **A page for titles that aren't in your library.** Choosing one on a person's page (or in the
  player's Cast panel) opens its page, with the summary, ratings and cast from Plex's online catalogue
  and **Request** where Play would be: it asks Overseerr when you're signed in to it (a show asks which
  seasons), else adds the title to your Plex watchlist. A title already asked for says so.
- **Who is that? while you watch.** OK (or a click or tap) on someone in the player's Cast tab opens a
  side panel over the picture, which plays on: who they are, the character they play here, and their
  films and shows. The panel fades to clear so the show stays visible. Opening one of the titles asks
  before it stops what you're watching.
- **Wrong-length files stand out.** A film or episode whose file is more than a quarter (and at
  least 5 minutes) longer or shorter than its runtime in Plex's online catalogue gets an amber
  "File 24m, expected 45m" on its page and in its season's episode list. Files that hold two
  episodes are left alone.
- **Web: stream quality.** The web player (laptop and phone) has a Quality button: Auto, Original,
  1080p 8 Mbps, 720p 4 Mbps, 480p 2 Mbps or Low 1 Mbps, kept separately for home and away. On Auto a
  stream that keeps stalling (twice in a minute, or 8 seconds at once) restarts a step lower where it
  was, so a weak mobile connection drops quality instead of buffering. The TV is unchanged.
- **Your requests** (Overseerr page): the titles you asked for, newest first, with the seasons, how
  far each has got (Pending approval, Approved, Processing, Downloading 45%, Partly available,
  Available, Declined) and when. OK opens a title in Plex once it's there, else its request sheet.
- **Trending, Popular and Upcoming** from Overseerr: films on a movie library's Recommended view and
  shows on a TV library's, placed among Plex's own rows, and Trending, Popular films and Popular
  shows on Search before anything is typed. Titles in your library open in Plex; the rest open the
  request sheet, badged Requested, Processing or Downloading as in Search. Cached for 30 minutes;
  switch them off on the Overseerr page.
- **Request seasons**: a show (or season) page and its hold-OK menu offer the seasons Overseerr says
  have aired but aren't in Plex or asked for yet.
- **Plugin API:** a `searchIdleRows` hook (Search before typing), `shelf.at` (place a row after that
  many of the library's own rows), `item.badge` (drawn on touch cards), and a bundled plugin's
  `actions` may answer with a promise (docs/PLUGINS.md). One plugin's slow answer never holds back
  the others': details pills, the hold-OK menu and Recommended's rows show what is known at once and
  add a slower plugin's when it comes, without moving the focus. A sheet or page a plugin opens after
  waiting goes only over the screen it was asked from, never over another one or a player.
  `ctx.profile()` says whether the profile is the Home's admin.
- **Home Assistant plugin: Movie mode** (`plugins/home-assistant/`, its README): tells Home Assistant
  through a webhook when a film or show starts, pauses or stops, so an automation there can dim the
  lights while it plays and bring them back afterwards. Settings → Plugins → Home Assistant: a local
  webhook URL and an optional remote one (your https address or a Nabu Casa cloudhook; the TV tries
  the local one first and remembers which worked; a browser uses the remote one only), Movie mode
  on/off, what dims the lights (Films only · Films and shows · Everything, including Live TV), how long
  a pause waits before the lights come back (at once, 5 or 15 s, so a quick pause doesn't flash them),
  Send a test, and the last event sent or the last error. Nothing is shown over the picture if Home
  Assistant can't be reached.
- **Playback events for plugins** (`onPlayback`, docs/PLUGINS.md): play, pause, resume, stop, ended
  (Up Next counts as ended, then play) and buffering, from the player and the Live TV player, with
  what is playing: type and kind (movie, series, live), title, show, season and episode, year,
  duration, content rating, up to three genres, whether it's for children, and for Live TV the channel
  and its category. Nothing that identifies the server or the account. Plugins hear about it after the
  frame, never while a key press is handled, and a slow or failing plugin can't affect playback.
  Catalogue plugins need the new `playback` permission ("See what you're watching and when it plays or
  pauses") and hear about it about 4 s later, so their sandbox never starts while a video does.
- **Home server helper** (Settings → Plugins): the address of the helper on your home server and its
  status ("Connected · Sonarr, Radarr, Bazarr"). Overseerr's "Download queue address" moves into it;
  removing the address or switching the plugin off stops Overseerr using the helper too. On the web
  it says when the browser can't reach an `http` helper. See [docs/HOME-HELPER.md](docs/HOME-HELPER.md).
- **What's coming**: "New episodes this week" on TV libraries (shows in that library as the current
  Plex Home profile sees it, "S2 E5 · Tonight 21:00", tagged New or Premiere) and "Films arriving
  soon" on movie libraries ("Digital release Friday", for the account owner only: Plex can't say yet
  whether a restricted profile may see them), from Sonarr and Radarr through the helper. A show's page
  says "3 episodes missing" and offers **Search for missing episodes**.
- **Subtitles**: **Subtitles…** on films and episodes (details and hold OK) lists the subtitles a title
  has, finds missing ones with Bazarr ("Found English subtitles") and fixes their timing; a "No English
  subtitles" badge when a language is missing. Dry runs on the helper are said as such.
- The demo server has a fake home server helper at `/helper` (`tools/demo/helper.mjs`), and the demo
  library's titles carry made-up TMDB/TVDB ids.
- **Home server helper** (`helper/`, docs/HELPER.md): a small Node service (Node 18+, no
  dependencies, systemd unit and install script for Debian 12) for the server that runs Seerr,
  Sonarr, Radarr and Bazarr. Seerr's "Issue reported" webhook makes **Report a problem** fix the file:
  it blocklists the release, deletes the file and searches again (once per download, so a season pack
  is blocklisted once), comments on the issue and resolves it; missing subtitles go to Bazarr instead.
  Whole-show and "Something else" reports wait for a person. It starts in dry run (anything but an
  explicit `DRY_RUN=0` stays dry), and never deletes when the history doesn't tie the current file to
  one grab of this title, the file isn't the one Plex played, a season in Plex isn't Sonarr's season,
  the title is already downloading, or a limit is reached (3 fixes per person a day, 10 a day, 2 per
  title a week). A fix cut short by a crash is reported on the issue at the next start. Older reports
  are handled by a one-off backfill (`--backfill-days N`, or a `BACKFILL_DAYS` file). A film or single
  episode whose file has no download history (found by a rescan) is deleted and searched again without
  a blocklist when the report names exactly that file (`NO_HISTORY_ACTION=redownload`, the default;
  `manual` leaves it for a person). It also serves the full download
  queue (`/queue`), What's coming (`/coming`, `/missing`, `/missing/search`) and Bazarr subtitles
  (`/subtitles`, search, sync, then a Plex refresh). Actions need a Plex token the server accepts.
- **Phones and tablets** (docs/WEB.md, "Phones and tablets"): the web build has its own layout under
  1100 px wide and on touch tablets: bottom tabs (Movies, TV Shows, Live TV, Search), Settings under
  the profile picture, a full-bleed hero and rows that scroll sideways, Library with sort, filters and
  an A–Z rail, Collections, Surprise Me, title and person pages, Search with the system keyboard,
  Settings and plugins as sheets, long-press or "…" for quick actions, Back chevrons and safe areas.
  Every play opens the touch player. The TV app and the laptop layout are unchanged.
- **Live TV on phones and tablets** (docs/WEB.md, "Live TV on phones and tablets"): the Live TV tab
  of the phone and tablet layer is a touch guide instead of a channel list. A time grid that scrolls
  both ways with a sticky time ruler, channel column (logo plates) and now line; chips for Favourites,
  All, On now and the categories, and the TV's Browse rail as a filter sheet with channel families;
  Last watched; tap a programme on now to watch it, a later one for its details, press and hold to
  watch, favourite or see details. On now is a feed of shelves by category; Go to channel is a number
  pad; Live TV search from the guide's header. Opens on Favourites when there are some, like the TV.
  Rows are virtualised (smooth with hundreds of channels); tablets get a roomier grid.
- **Touch player on phones and tablets** (docs/WEB.md, "The touch player"): the web build's phone and
  tablet layer plays in its own player instead of the TV's scaled one. Tap shows or hides the controls,
  double-tap left / right seeks back 10 s / ahead 30 s (more taps add more, with a ripple), drag the
  chapter-segmented bar with a time label, pull down to close, pinch to fill. Top bar with Subtitles and
  Audio sheets, AirPlay, picture in picture, full screen (the Fullscreen API with landscape lock, or
  iPhone's native player) and Lock; Chapters, Cast, Info and Episodes under the picture in portrait or
  over it in landscape. Skip Intro / Credits, Up Next and Live TV (Go live, pause buffer, channel up /
  down, channel list) as on the TV. The screen stays awake while playing. Built on the TV player's
  code, which is unchanged on the TV.
- **The player with a mouse on the web** (docs/WEB.md, "Player with a mouse"): Back [Esc] at the
  top left; play/pause, back 10 s, ahead 30 s and volume (mute, click or drag; kept per browser) under
  the bar; a full screen button with the round icons; tooltips that name the key ("Pause [Space]");
  a click on the picture plays or pauses, a double-click goes full screen; the controls, Back and the
  cursor hide after 3 s while playing (not while paused or hovered); M mutes, N plays the next episode.
  After an arrow key the TV's focus marks and key hints come back. A one-time strip of the main keys
  the first time the player opens with a mouse. Live TV gets Back, hiding, M and double-click. Remote
  mode and the TV app are unchanged.
- **New first run** (docs/FIRSTRUN.md), on the TV and the web: a poster-wall welcome screen (free-licence
  posters, credited), Plex's sign-in page in a popup with a clear "blocked" path, a plex.tv/link code
  with a QR code that fills the code in, Who's watching? for Plex Home accounts with PIN entry (PIN
  profiles now work in Settings → Profile too), an explainer before the browser's local-network prompt,
  a connecting sheet with a row per route, and error sheets for no server, an unreachable server (what
  was tried per route), no libraries and plex.tv being down. On the web it fills the window with its own
  layouts for desktops, phones (portrait and landscape) and ultrawide screens. Server discovery reports
  error codes (`err.code`, `err.routes`) instead of message strings. The web build now uses Inter
  (self-hosted) throughout.
- **Input modes on the web** (docs/WEB.md, "Input modes"): the web build tells remote, mouse and
  keyboard, and touch apart. It starts from the browser's pointer media queries (TV browsers and
  anything unclear start as remote), then follows the last input used: a touch, a real mouse move,
  or arrow keys and Enter (which bring up the focus plate and keyboard hints without changing the
  layout). Settings → Controls pins Automatic / Remote / Mouse & keyboard / Touch per browser. Key
  hints follow the mode (OK or Enter, Back or Esc, none for touch). For the rest of the web layer:
  `PL.input.mode()`, change events and `<html data-input data-nav>`. The TV app is unchanged.
- **Laptops and desktops** (docs/WEB.md, "Keyboard, mouse and window"): the web build fills the
  window with no letterbox bars (the stage is 1920 px wide and as tall as the window, 900–1440;
  the guide shows as many channels as fit). With a mouse, every screen above the tab bar has a
  Back [Esc] button top left, tooltips name their key, `/` opens Search, `M` mutes, `N` plays the
  next episode, and `?` (or Settings → Keyboard shortcuts) shows every key in one overlay.
- **Cards and rows with a mouse on the web** (docs/WEB.md, "Cards and rows with a mouse"): in the
  mouse and keyboard mode a hovered card lifts and shows ▶ (plays or resumes at once; a show plays
  its next episode) and "…" (the hold-OK quick actions, like a right-click); rows page with › and ‹
  at their edges while hovered; the Recommended hero follows the card the mouse rests on (350 ms, not
  during a sweep); the library grid gets ▶ and "…"; the details page's buttons have tooltips from their
  hints. Keys bring back the focus plate; remote and touch modes and the TV app are unchanged.
- **Overseerr on the web** (docs/OVERSEERR.md, "On the web"): in the web build the Overseerr plugin
  calls your Overseerr straight from the browser (`plugins/overseerr/seerr-web.js`, the same methods
  and messages as the TV's service, per-profile sign-in over the browser's one cookie, changes checked
  against `/auth/me` first). It needs Plex Lite served from the same site as Overseerr and CORS with
  credentials on Overseerr's proxy (Nginx / Nginx Proxy Manager and Cloudflare Worker examples); when
  either is missing, or Overseerr's CSRF protection is on, the plugin explains which in a sheet. Plugins
  can declare `web: true` to run on the web without their services. The TV app is unchanged.
- **Plex Lite on the web** (https://plexlite.vercel.app, docs/WEB.md): the same app in a desktop
  browser, built by `tools/build-web.mjs` and deployed on Vercel. Sign in with Plex (Plex's sign-in
  page in a popup, or a plex.tv/link code), https `*.plex.direct` connections only (local, Remote
  Access, relay) with Chrome's local-network permission handled, browser playback (direct play of what
  the browser decodes, H.264/AAC HLS from the Plex transcoder otherwise, through hls.js or Safari's
  own HLS) including Live TV, the 1920x1080 layout scaled to any window, keyboard and mouse
  equivalents for the remote (right-click or a long press is hold OK), the browser's Back button as
  Back, and sessions stopped when the tab closes. Overseerr is TV-only for now; web plugins run in a
  sandboxed frame page. Strict Content-Security-Policy and security headers in `vercel.json`.
  The TV app is unchanged.
- A–Z rail in the Library view (title sort): the current letter follows the focus; Right from the
  last column enters it, OK jumps to the letter's first title, and the number keys jump like a phone
  keypad (2 = A, again = B ...). Uses Plex's `firstCharacter` counts with the active filters, so a
  jump loads only the titles around the target. Z–A sorts flip it; other sorts hide it.
- The demo server answers `firstCharacter`.
- Search finds Live TV: a Channels row (by name, ignoring IPTV group prefixes like "UK - " and
  quality tags, or by number; logo, number, what's on now and its progress) and an On TV row
  (programmes on now or later in the loaded guide, matched by title). OK watches a channel or a
  programme on now, and opens the guide on a later programme's slot; hold OK for Watch, Show in
  guide and Favourites. Matched on the TV with the library search's scorer, from an index rebuilt
  when the guide changes, so typing doesn't wait. Without guide data, channel names still match.
- The demo server's `PLEXLITE_DEMO_CHANNELS=600` pads the lineup with invented IPTV-style channels.
- Search puts Channels and On TV first when the query is about channels (a channel name word or
  number starts with it, and no library title is exactly it); the order never changes under the focus.
- White channel logos get a dark plate in the guide and Search (each logo is sampled once).
- Live TV Browse (docs/LIVETV-browse-design.md): Blue, Left at the start of the guide or OK on the
  first chip open a Browse rail of Favourites, All channels, On now, categories (Entertainment,
  Movies, Sport, News, Documentaries, Kids, Music, Shopping…) and channel families found in the
  channel names (a brand shared by 3+ channels, with sub-families), each with a count. The guide
  behind previews the focused choice; the chips refine it by the other dimension (a category's
  families, a family's categories). Categories come from the guide's own genres (shows looked up 40
  at a time in the background) with a channel-name fallback, remembered per server.
- On now wall: the rail's On now shows shelves of what's on now by category, with programme art,
  the channel's logo and progress; OK watches and CH+/CH− surf that shelf.
- The mini guide and CH+/CH− follow the Browse choice; Blue over the picture opens the rail, and the
  mini guide names the choice and its size. Number entry in the player reaches every channel and
  switches to All channels when needed. The banner and mini guide get the dark plate for white logos.
- The demo server's padded lineup adds invented channel brands, and episodes carry their genres on
  their shows, as on a real Plex DVR.

### Changed

- **Live TV guide: OK after typing a channel number watches it.** The pause after typing still only
  jumps to the row.
- **TV browsing (2026-12-13 UX round).** Back on a scrolled Recommended, Library or Collections grid
  or Search goes to the top first (a grid keeps its column), then to the tab bar. A show's quick
  actions (hold OK) start its next episode ("Play S1 · E3"). With the Magic Remote the focus follows
  the pointer, so the arrows carry on from the card under it, and choosing a card cut off at the
  screen's edge pages its row. The wheel still scrolls one row from the row on screen.
- **Phones and tablets (UX review 2026-12-13).** Tapping a library tab again keeps Library or
  Collections and only scrolls to the top. The Live TV guide starts at the half hour at least 20
  minutes back, so what is on now is readable. Settings no longer shows Surprise Me's Autoplay
  countdown (the phone reveal has none). Shuffle and a show's Play from the hero open the player at
  once, inside the tap an iPhone needs to start the picture.
- **Laptop/desktop: screen readers, menus, Magic Remote, Settings, reduced motion.** On the desk
  stage, cards, tabs, chips and buttons are named buttons for VoiceOver and NVDA, and the item the
  keys move to is read out. A right-click's menu opens beside the pointer instead of the top right.
  In a TV's own browser the Magic Remote's cursor pages a row with the ‹ › arrows. Settings uses a
  tall window's full height. With reduced motion on, rows, focus and menus move at once. The TV app
  is unchanged.
- **Web: the right layout for each device.** TV and console browsers (Fire TV, Google TV, Android
  TV, Samsung, Hisense, Philips, Roku) keep the TV layout at any window size, so the remote works;
  touch-first screens (a Surface in tablet mode, a Galaxy Tab Ultra) get the phone and tablet layout
  at any width. On a touch laptop a tap works as a click: the mouse layout and the player's controls stay.
- **Web keyboard and mouse:** Tab and Shift+Tab move between titles; the arrow keys scroll the phone
  and tablet layout; a one-finger drag scrolls the laptop layout on a touch screen; a right-click on
  the playing picture opens the browser's video menu (Picture in Picture).
- **The focus shadow moves with the card.** Moving between titles, the shadow under the focused
  card slid over 447 ms while the card lifted over 326 ms, so it trailed behind and caught up. It now
  travels on the card's timing, and glides along on key repeat.
- **Seeking with Left/Right no longer waits for the stream.** On a stream the server converts
  (subtitles, DTS audio, a second audio track), presses made while the stream restarted for the
  last one were ignored, so going back a few times meant waiting after each press. Every press now
  counts at once and the stream restarts once, at the total, about 0.7 s after the last press. Back
  while it restarts puts the controls away instead of closing the player.
- **Holding Left or Right seeks faster the longer it's held, and letting go plays from there**
  (it used to stay paused until OK). Holding from paused still waits for OK.
- **Choosing an episode on a title page plays it.** A show's or season's episodes (and an episode
  page's "More in" row) start playing, resuming where they were left, instead of opening the
  episode's own page first. The page is still one step away: hold OK, right-click or long-press,
  Go to episode. On every device.
- **Web: the player reads up to 2 minutes ahead** on converted streams (was 30 s), so a short dip in
  the connection doesn't stall the picture.
- **Auto-skip waits 5 seconds, as Plex does.** With Skip intros (or credits) automatically on, the
  Skip button appears at the marker and fills with teal over 5 seconds of playback before it skips;
  OK skips at once and Back cancels. Plex's intro markers start with the theme music, which often
  comes in under the last shot before the titles, so skipping at the marker cut that shot short.
  Auto-skip credits no longer plays the next episode 30 s before the end of an episode without a
  credits marker: it waits for the end.
- **The Skip button is see-through**, so the picture shows through it, and its countdown fill is paler.
- **The web app reads like a web page on laptops and desktops.** With a mouse and keyboard the stage
  is no longer the TV's 1920 px scaled to the window's width: one stage px is 0.65 CSS px and the
  stage is as wide and tall as the window holds, so text and cards are a desktop size (body text about
  17 px on a 1440x900 laptop instead of 20), a wider window shows more cards and grid columns, and
  browser zoom works as on any site instead of being undone. The player is desk-sized too, its bar
  and tabs spanning the window. Remote mode and TV browsers keep the 10-foot view. See docs/WEB.md,
  "The window".
- **Settings → Size on this screen** (web, laptops and desktops): a slider from 77% to 131% that
  makes everything smaller or larger on this device only. Left and Right step it, the mouse clicks or
  drags it, Enter or Reset goes back to 100%; it applies as it moves.
- **The sign-in and Who's watching screens** on a laptop or desktop are drawn at their own size like
  a web page (browser zoom works; a big window no longer blows them up), follow the size setting, and
  get a sharper poster wall on high-density screens.
- **Sharp artwork in browsers.** On the web, posters, stills and the hero and details backgrounds
  are fetched at the size they are drawn on this screen (the stage's scale × the screen's pixel
  density, in a few steps), instead of the TV's size: on a Retina laptop the background was fetched
  at 1280 px wide for a 2880 px wide window, cards at about half their drawn resolution.
- **Overseerr has its own page.** Settings → Plugins → Overseerr opens a page (on the TV and on
  phones and tablets) instead of a menu: Your requests, Downloads, the Trending/Popular/Upcoming rows
  switch, who you're signed in as (and whether you can report problems), Sign in again, Sign out and
  the Overseerr address. The "Download queue address" row goes once the shared Home server helper
  setting is there; Downloading then uses the helper's address.
- **Report a problem: two subtitle reasons.** "Subtitles missing" and "Subtitles burned in" replace
  "Subtitles missing or burned in" (`reason=subs-missing` / `reason=subs-burned`), so the home server
  helper can fetch missing subtitles instead of replacing the file.
- **Browse plugins no longer lists Hello Shelf.** It was an example plugin for testing the catalogue;
  the catalogue now publishes no example or test plugins (the tests use a fixture copy instead), and
  an empty catalogue says Overseerr is built in.
- **Settings is grouped** under section headings: Account & server, This browser (web), Playback,
  Surprise Me, Plugins, Advanced and About. The headings are labels only: Up and Down skip them.
  Advanced holds Performance stats (the developer overlay: frames a second, the longest frame, JS
  heap and DOM nodes, formerly "Frame-rate meter") and Refresh search index. On phones and tablets,
  Refresh search index moves from This device to a new Advanced group.
- **Blue no longer turns on the performance overlay.** Outside Live TV (the guide, Browse and the
  live player, where it opens Browse) Blue does nothing; the overlay is Settings → Advanced →
  Performance stats.
- **Continue Watching plays at once**, on the TV, laptops and phones: choosing an episode in Continue
  Watching or Recently Released Episodes, or a film in Continue Watching, starts it (resuming where it
  was left) instead of opening its page. Hold OK, right-click, "…" or a long press still offer the
  page: an episode's menu now has Go to episode and Go to show. Other rows open the page as before.
- **Up Next starts the next episode from its own resume point**, and with the subtitles and audio
  language picked earlier in the same player (same show).
- Live TV's filter row (All, Favourites, Movies, Sports, News) is replaced by the Browse rail and its
  chips; Blue opens Browse on the Live TV tab and in the live player, and does nothing elsewhere (the
  frame-time overlay moved to Settings → Advanced → Performance stats).
- Live TV rebuilt (docs/LIVETV-v2-design.md). The tab is a two-hour guide grid of every channel in
  the DVR's lineup (channels without guide data too), with the focused programme's details, synopsis
  and artwork above it, filters (All, Favourites, Movies, Sports, News), number keys to jump to a
  channel, Favourites (hold OK or Yellow; the guide opens on Favourites once there are some), and
  Back to return to now. Programmes load in three-hour blocks for all channels, so moving never
  waits on the network.
- The live player has its own controls: a channel banner on every zap (logo, number, programme,
  progress, time left, what's next), a mini guide over the picture (Up/Down), number entry, last
  channel (an icon, or Red), and Favourite. Pausing shows how far behind live you are, with Go live.
  Changing channel releases the old tuner session before tuning the next (one-tuner setups), tries
  again while the server frees the tuner, and a refused tune says so in words. Channel keys, numbers and the mini guide also work while tuning or
  after a failed tune.
- The demo server's Live TV has 24 channels with realistic schedules, the lineup, programme details
  and playable tuning (one channel always fails, two have no guide data).
- Player rebuilt after the Apple TV app (with some Netflix): nothing on screen while watching;
  any key brings up the title, a seek bar split into chapters, the times ("−5:35 · Ends at 21:14"),
  round Subtitles / Audio / Next episode icons and Info / Chapters / Episodes tabs. They hide after
  5 seconds and stay while paused. Left/Right jump back 10 s / forward 30 s straight away (taps add
  up); holding them, or Left/Right while paused, scrubs with a large time and chapter label riding the
  target (or Plex's preview frame, on servers that make preview thumbnails); OK jumps there, Back
  returns. OK pauses.
- Subtitles and audio change from a small menu above their icon while the video keeps playing;
  picture subtitles are marked as burned in by the server. Subtitle size (Small, Medium, Large) is
  under "Size and style".
- Down from the bar opens tabs: Info (synopsis, Start from the beginning, what is playing and
  whether the server converts it), Cast (the people in it, with guest stars first on an
  episode, then the show's cast), Chapters (cards with thumbnails when Plex has them; OK seeks)
  and Episodes (the season; OK plays one).
- Skip Intro / Skip Credits is a large focused button (OK skips) with a line showing the time
  left; it returns, above the icons, whenever the controls are opened during the intro or credits.
  Fast-forward (or a keyboard's next-track key) jumps to the end of an intro or skips the credits,
  and moves forward 30 s elsewhere.
- At the end credits of an episode with a next one, an end card shows what is next with Watch
  Credits and a "Next Episode in 10" countdown (if autoplay is on). Movies and last episodes keep
  Skip Credits.
- Magic Remote: hovering focuses, clicking presses; hover the bar for the time (and preview),
  click it to seek there.
- The demo server advertises preview thumbnails and serves index frames
  (`/library/parts/<id>/indexes/sd/<ms>`).

### Fixed

- **Phone: swiping back goes back a page** instead of leaving the site. Browsers skip history entries
  added without a tap, which ours were; there is now one per step back, added by the tap that opened it.
  Swiping forward opens the page or tab again, where it was scrolled.
- **Phone: Report a problem on part-watched films.** A film with From start, Trailer, Watched and
  Audio & subs had no room left for a plugin's button, so it was only in the "…" menu. Plugin buttons
  now go on a second line.
- **Skip Intro on a converted stream no longer brings the controls up** (the stream's restart
  showed them).
- **Live TV: a stream that drops is tuned again once**, as a stall is; a converted stream that
  errors says to check the connection rather than "could not be played on the TV".
- **Live TV: Back while "Tuning…" leaves the player** on the first press (it only hid the banner).
- **Live TV: OK after a failed tune tries the channel again**; the banner's hint says "Try again".
- **Live TV: last channel survives going back to the guide.** Red and "Back to" return to the
  channel you left, even from another filter.
- **Live TV: a failed guide request no longer empties the tab.** The channels show without guide
  data and can be watched; the guide is asked for again as you move.
- **Live TV guide:** the time ruler no longer goes blank past 24 h; removing a favourite on
  Favourites keeps the focus on that row; Right at the end of the loaded hours steps on when they
  arrive; short programmes show their title cut short instead of empty boxes, and the focused one
  widens to name it; a failed channel's message no longer runs across the mini guide.
- **Title pages keep their place.** Marking a title watched keeps the focus on the watched pill
  (it used to land on whatever pill took that slot). Back from the player after Up Next moved on
  shows On Deck's season and episode, not the one you started from. Changing season focuses On Deck
  when it is in that season, and a season that fails to load puts its chip back.
- **Quick actions on a title page's episode refresh the page:** Mark watched updates the Play pill
  at once, and after a quick Play the page shows the new progress when you come back.
- A single-season show has no season row to step through; the episode row carries the season name.
- Go to show on an episode page opened from its show goes back to it instead of opening a copy.
- Surprise Me > Details takes the reveal's place (as Play does), so Back returns to the library.
- Back from a profile's PIN focuses that profile, not the one in use.
- **Up Next no longer plays the next episode while you are paused**, scrubbing, or in a menu or tab:
  the countdown waits and carries on when the video plays.
- **Leaving during the end credits counts as watched** (past a credits marker, not only past 90%),
  and finishing a title no longer leaves a resume point at the credits. Back, Skip Credits, the Next
  episode icon and the Next key now agree.
- **"Skip credits automatically" no longer closes a film or a show's last episode** in its credits;
  it only moves on to a next episode.
- **A stream that stops (or never starts) no longer spins forever**: after 20 s (45 s without data
  while starting, so a slow server conversion isn't cut off) a channel is tuned again once, a video
  shows an error. OK on a player error tries again where it stopped.
- **A long binge no longer ends after about 20 episodes** (the play queue is fetched again).
- **CH+/CH- with one channel** (one favourite) no longer retunes the channel you are watching.
- **Fast-forward or rewind with the Subtitles menu open** closes the menu instead of leaving it stuck.
- **Paused with the controls hidden, OK plays** (it only brought the controls back).
- A subtitle file that fails to load after you've left or changed track no longer shows a message.
- **Continue Watching after watching:** the focus stays on the show (its next episode) instead of
  landing on another title, and the hero follows. Hold OK > Mark as watched clears the title from the
  row at once.
- **Grids, person pages and Search** show current watch marks when you come back, and with the
  Unwatched filter on, a title you've watched drops out.
- **Hold OK on a Search result** from the library index resumes a part-watched film and offers Mark
  as unwatched for a watched one. Quick actions no longer offer the page you're on.
- **Search:** Down from the tab bar returns to the results; an extra Backspace no longer leaves the
  keyboard; a failed server search says so, with Try again, instead of "No results".
- A row of four episode cards no longer slides past the margin; under 30 s left reads "Under 1m left".
- **Phones and tablets (UX review 2026-12-13):** the A–Z rail stayed over the player and took taps
  on its right edge; a long press on a collection did nothing and swallowed the tap; Recommended
  rows jumped back to their first card after a refresh; a library opened from Settings had no Back;
  a person's page never updated watched marks; coming back to Search popped the keyboard over the
  results; Search's "Show in guide" could land on Live TV's own search page; a Library grid page that
  failed stayed grey; the Library "Clear" chip was off-screen; the guide's channel column sat under
  the notch in landscape; the player's Next episode chip had a 34 px hit area and a scrub from the
  screen's edge could close the player (Safari's swipe back); a show page's floating Back covered the
  title when scrolled.
- **Demo library: His Girl Friday plays again** (its film and trailer links had gone from Wikimedia
  Commons).
- **Web:** from the tab bar the first wheel notch scrolls the page; Ctrl+wheel and trackpad pinch
  zoom again; Size on this screen works on monitors 2560 px and wider; after resizing a window below
  1100 px with a page open, Back brings up the phone and tablet layout; Samsung's Return key goes back.
- **Phone and tablet:** Back from another tab goes to the start tab's top page (not a page left open
  there), and Back at the top leaves the site at once instead of needing a second press; with a
  mouse, rows show a thin scrollbar to move them sideways; a long-press no longer brings up iOS's
  image menu.
- **Live TV: a new tune waits for the one before it.** Changing channel during "Tuning…", or
  leaving and picking another channel, sent the new tune after at most 2.5 s (at once from a new
  player) while the old one, which takes 9 to 14 s on the server, still held the one tuner. Every
  tune now waits for the last tune and release to answer (at most 20 s), from any player, and quick
  changes tune only the last channel picked.
- **Live TV: an error lets go of the tuner and the banner says NO SIGNAL**, instead of keeping the
  tuner and reading TUNING after a stream that failed to start or stopped.
- **Live TV: the banner keeps up with the guide while you watch.** The guide stopped loading hours
  once the player covered it, so after a long evening on one channel the banner showed the title the
  tuner gave hours earlier as if it were on now. Opening the banner or the mini guide now loads the
  hours on now, and a channel the guide knows never falls back to the tune-time title.
- **Play on a finished show starts at the first regular season, not Specials**, on the TV and phone
  details pages, Surprise Me, the laptop card's play button and the phone hero (which now plays a
  finished show instead of opening its page). The TV details page keeps its Play button when opened
  from a later season or reloaded there.
- **Returning to Recommended adds new rows and drops emptied ones**: Continue Watching appears after
  a first watch without changing tab. Unchanged cards are kept, and the focus stays on its row (the
  top only when that row went).
- **The tabs show without waiting for the DVR check** (up to 6 s); Live TV joins when it answers,
  keeping the selected and focused tab, on the TV and on phones.
- **Load errors offer Try again** on Recommended, the library grid, Collections, a collection's
  titles, a title's page and a person's page, instead of a message with nothing to focus. A person's
  page whose library didn't answer says so rather than "Nothing with …". A later grid page that fails
  shows a toast instead of writing over the grid.
- **Plugin storage and ids are kept apart from bundled plugins.** An external plugin's data lives
  under its own host key (so an id like `overseerr.config` can't read or rewrite Overseerr's
  settings), a bundled plugin's id or the TV's own Luna services can't be claimed, Plex reads through
  the host scrub the server token too, and storage keys such as `constructor` or `__proto__` are the
  plugin's own.
- **Mouse and Magic Remote: dim text on a focused row stays readable.** In pointer mode the keyboard
  focus doesn't show, but a focused Settings row's value (and a sheet row's or chip's dimmer text)
  kept the white plate's dark ink on the dark ground; under the pointer a focused row now gets the
  plate. Also on the TV with the Magic Remote.
- **Mouse and Magic Remote: chips get their pill under the pointer.** In a chip row (Recommended /
  Library / Collections, Live TV's categories, seasons, sort) the chip under the pointer turned its
  text dark but got no pill, so it nearly vanished, while the keys' white capsule stayed on another
  chip. Now the chip under the pointer takes the white pill, the capsule waits for the arrow keys, and
  the chosen chip keeps its glass. Also on the TV with the Magic Remote.
- **Web: Live TV's Browse rail** no longer puts its heading under the Back [Esc] button.
- **Overseerr on the TV notices a session that ended elsewhere** (signed out in Overseerr's own
  pages): it signs in again by itself, as the web build already did, instead of failing with
  "permission" errors.
- **Web, Safari**: a resumed server stream could keep counting from the resume point twice (Safari
  starts at the segment before it, after saying `canplay` at 0), which put the reported position,
  resume point and subtitles off; embedded subtitles were shown twice (Safari's own rendition too) and
  the drawn ones ran about 4 s early. Safari's own subtitle track is now the source, kept hidden.
- Changing live channel tells Plex the old channel's session stopped (it was listed as playing for minutes).
- Focus in the player and the live controls no longer makes labels jump. On the TV's Chrome 53 a
  focused tab, card or button that scaled was drawn one way while it moved and another at rest, so
  its text shifted as the pop started and again as it landed. Labels now stay still and the focus
  travels instead, as on the tab bar: one disc for the round icons, one capsule for the tabs and
  for the end card's buttons, one plate for the subtitle and audio menus, and a still plate the mini
  guide's rows glide under. Only artwork pops, from its centre, and it is kept on its own layer
  while it is scaled. Labels switch ink as the focus arrives.

## [0.1.0] - 2026-10-27 (first public release)

### Added

- Libraries with Recommended, Library (sort, genre, decade, unwatched) and Collections views.
- Title pages: cast and crew, trailers and extras, ratings, versions, seasons and episodes. Person
  pages for cast and crew.
- Player: direct play or transcoding, resume, seeking, audio and subtitle choice, chapters, skip
  intro and credits, autoplay with Up Next.
- Typo-tolerant fuzzy search as you type, plus episodes and people from the server.
- Live TV guide and playback through Plex Live TV & DVR.
- Sign in with a plex.tv/link code, Plex Home profile switching, manual server addresses.
- Pointer (Magic Remote) support, launch deep links (`{ratingKey, action}`) and hold-OK quick
  actions.
- Design refresh: grey ground, full-bleed art, larger cards, a "lit glass" focus edge and
  spring-fitted motion.
- Surprise Me in Movies and TV Shows (and on collections): a random unwatched pick (a show's next
  episode), honouring Library filters and the Plex Home profile, revealed full-screen with an 8-second
  countdown, Spin again and Details; recent picks are remembered across restarts.
- Plugin system: bundled plugins, plus a plugin catalogue (Settings → Plugins → Browse) with
  SHA-256-pinned, sandboxed web plugins, per-permission consent (the Plex token is a "Sensitive"
  permission), up to two plugin tabs, details-page actions and badges, update and remove.
- Overseerr plugin: requests from search, a Downloading screen, shelf and title-page badge, and
  "Report a problem" (an Overseerr issue under the viewer's own account); one Overseerr session per
  Plex Home profile.
- A sign-in revoked mid-session shows one "signed out" screen (or reconnects when only the server's
  token changed) instead of failing screen by screen; error messages no longer show request URLs.
- A demo Plex server (`tools/demo/`) with openly licensed films, used for the README screenshots.
- Release preparation: MIT licence, third-party notices and trademark disclaimer, an original app
  icon (`assets/icon.svg`), a brand-teal accent and progress colour in place of Plex's amber, build-time app id (`--app-id` / `PLEXLITE_APP_ID`), and dev tools
  configured through `tools/local.env` instead of personal defaults.

# <img valign="middle" src="./etc/spotishush-logo.svg" width="32" height="32"> SpotiShush

SpotiShush is a browser extension that automatically mutes audio ads on many music streaming services, including:

- [Spotify Web Player](https://open.spotify.com/)
- [Deezer](https://www.deezer.com/)
- [IDAGIO](https://app.idagio.com/)
- [Zvuk *(Звук)*](https://zvuk.com/)

## Installation

Pick the right one for your browser:

[![Chrome Web Store](https://img.shields.io/chrome-web-store/v/dfbbfmkkafpoohlcmkndjnpohhgelgnf?label=GOOGLE+CHROME&style=for-the-badge)](https://chrome.google.com/webstore/detail/dfbbfmkkafpoohlcmkndjnpohhgelgnf)

[![Mozilla Add-on](https://img.shields.io/amo/v/spotishush?label=MOZILLA+FIREFOX&style=for-the-badge)](https://addons.mozilla.org/firefox/addon/spotishush/)

[![Edge Add-on](https://img.shields.io/badge/dynamic/json?prefix=V&query=%24.version&url=https%3A%2F%2Fmicrosoftedge.microsoft.com%2Faddons%2Fgetproductdetailsbycrxid%2Fcfohjlnnhademjaockpjlilclkiimchg&label=MICROSOFT+EDGE&style=for-the-badge)](https://microsoftedge.microsoft.com/addons/detail/cfohjlnnhademjaockpjlilclkiimchg)

No additional configuration is required! You just have to reload any existing tab that is playing music.

---

## FAQ

### Why not use an Ad Blocker instead?

While ads can sometimes be annoying (especially in audio format), I believe most music streaming websites offer an awesome service for non-paying users. And I also believe that if most people used an ad-blocker, the free modality would probably be much more limited.

### How does it work?

SpotiShush will instantly mute the browser tab once it detects an audio ad will play. After the ad finishes, SpotiShush will restore the tab's audio so you can enjoy your favorite songs again.

---

## Contributing

### Testing

**NOTE: This has been tested on Linux only!**

We'll use `web-ext` to help with the testing/debugging process a bit. It will create a temporary profile on Firefox or Chrome for us, with SpotiShush pre-installed in it. So, to begin doing your testing, run:

Firefox:

```bash
yarn start:firefox
```

Chrome/Chromium:

```bash
yarn start:chromium
```

Don't worry about having to re-run the command above every time you change something in the code, because `web-ext` supports hot-reloading. You may want to reload the tabs in your browser, however.

### Linting

SpotiShush follows the [StandardJS coding style](https://standardjs.com/).

Before you commit your changes, please run the `standard` linter to check for errors:

```bash
yarn standard:check
```

Then, proceed to run Standard's automatic code formatter:

```bash
yarn standard:fix
```

After that, feel free to send a pull request. :)

## Deezer detection and troubleshooting

The Deezer detector watches the complete `#page_content` subtree for audio media, listens for media lifecycle events, and recognizes video elements explicitly labelled as advertisements. It tolerates short gaps when Deezer replaces media nodes and restores tab audio after 900 ms without an ad signal. If `MutationObserver` is unavailable, a low-frequency polling fallback is used. It does not depend on Deezer's undocumented `window.Events.ads` events, which were removed because the start event was late and end/error events stopped firing.

The detector does not block or modify network requests, hide Deezer UI, or change DNS/filter rules. Pi-hole, AdGuard, uBlock Origin and browser shields can alter Deezer's DOM by blocking scripts. If a filter blocks the ad request before playable media appears, there is no ad audio to mute; if it allows audio but suppresses the media node or ad label, detection can still fail. The regular builds are silent. For troubleshooting, use the diagnostic build (`npm run build:diagnostic`) and inspect the Deezer tab's developer console for `[SpotiShush ...] [Deezer]` messages. Diagnostic logs include track titles to correlate playback changes; avoid sharing them without reviewing for listening-history details. Avoid broad domain allowlists; if the issue persists, compare with the blocker disabled for Deezer and report the browser, blocker and relevant console output.

The original selector-based method waited forever for a nested div and watched only direct children. The structure differed across regions and when ad scripts were filtered, and the 2023 fallback event API was no longer dependable. The current detector instead recomputes player state after relevant DOM changes and media events, so node nesting and replacement no longer have to match one exact selector.

## Local checks and builds

Run the detector unit tests with `npm test`. `npm run build` makes silent, browser-specific release packages in `web-ext-artifacts/chromium` and `web-ext-artifacts/firefox`. `npm run build:diagnostic` makes separate `-diagnostic.zip` packages with console event logs and Deezer page-title changes; use these only when troubleshooting. No extra browser permissions are needed. For local Chromium testing, extract a package, open `chrome://extensions` or `edge://extensions`, enable Developer mode, select **Load unpacked**, and choose the extracted extension directory. For a temporary Firefox install, open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select `manifest.json`; Firefox removes temporary add-ons when it closes. Permanent Firefox installs require a signed XPI.

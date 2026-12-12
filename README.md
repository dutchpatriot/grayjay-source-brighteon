# Brighteon plugin for GrayJay

Brighteon.com integration for [GrayJay](https://github.com/futo-org/grayjay-android): home feed, search (videos & channels), channel pages with pagination, and HLS playback.

## How it works

- **Home / search / channels** use Brighteon's public `api-v3` JSON endpoints (`/api-v3/search`, `/api-v3/channels/{shortUrl}/videos`, ...).
- **Video details** scrape the video page's embedded `__NEXT_DATA__` JSON, because the `api-v3/videos/{id}` endpoint requires authentication ("Role insufficient"). The page embeds the HLS (`.m3u8`) sources, thumbnails, duration, description, and WebVTT subtitles.
- Stream URLs on `video.brighteon.com` are publicly accessible (no login needed for free content).
- Premium / paid videos are rejected with a `ScriptException` (the platform requires purchase/login for those).
- Comments are not implemented: Brighteon does not expose a public comments API endpoint.

## Features

- [x] Home feed (trending / new / shorts)
- [x] Search (videos + channels, paginated)
- [x] Channel details & contents (paginated)
- [x] Video details (HLS playback, subtitles when available)
- [x] Audio-only videos (mp3 audio sources)
- [ ] Live streams (not specifically handled)
- [ ] Comments (no public API)
- [ ] Authentication / premium content

## Installation

1. Create a GitHub repository and push these files.
2. Make sure `sourceUrl` and `repositoryUrl` in `config.json` point to it.
3. In GrayJay: **Add plugins → Add by URL** and enter:

```
grayjay://plugin/<raw-url-to-config.json>
```

Or open the `config.json` raw URL directly in GrayJay.

## Testing locally

`test.js` is a Node harness that mocks the GrayJay runtime globals (`http`, `source`, `ContentPager`, ...) and runs the plugin against the **live** Brighteon API:

```bash
node test.js
```

## Files

- `config.json` — plugin manifest (id, allowUrls, packages)
- `script.js` — the plugin (plain JS, `Http` package only)
- `icon.png` — placeholder icon
- `test.js` — integration test harness (not part of the plugin)
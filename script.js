// Brighteon.com plugin for GrayJay
// Uses the public api-v3 JSON endpoints plus __NEXT_DATA__ embedded in
// video/channel/home pages (the api-v3 video details endpoint requires
// authentication, but the page embeds everything we need, incl. HLS URLs).

const PLATFORM = "Brighteon";
const BASE_URL = "https://www.brighteon.com";
const API_URL = BASE_URL + "/api-v3";
const MEDIA_URL = "https://video.brighteon.com/file/BTBucket-Prod/";
const USER_AGENT =
  "Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.230 Mobile Safari/537.36";

let config = {};

//================ SOURCE API IMPLEMENTATION ================//

source.enable = function (conf, settings, savedState) {
  config = conf ?? {};
};

source.saveState = function () {
  return "";
};

source.getHome = function () {
  try {
    const html = fetchHtml(BASE_URL + "/");
    const nextData = extractNextData(html);
    const result =
      nextData?.props?.pageProps?.initialState?.categories?.homePage?.data
        ?.result;
    if (!Array.isArray(result)) return new ContentPager([], false);

    const videos = [];
    const seen = {};
    // Prefer the curated lists the homepage ships with.
    const preferred = ["trendingVideos", "newVideos", "newShorts"];
    for (const name of preferred) {
      const entry = result.find((x) => x && x.name === name);
      if (entry && Array.isArray(entry.videos)) {
        for (const v of entry.videos) {
          if (v && v.id && !seen[v.id]) {
            seen[v.id] = true;
            videos.push(mapVideo(v));
          }
        }
      }
    }
    // Fall back to category rows if the curated lists are missing.
    if (videos.length === 0) {
      for (const entry of result) {
        if (!entry || !Array.isArray(entry.videos)) continue;
        for (const v of entry.videos) {
          if (v && v.id && !seen[v.id]) {
            seen[v.id] = true;
            videos.push(mapVideo(v));
          }
        }
        if (videos.length >= 30) break;
      }
    }
    return new ContentPager(videos, false);
  } catch (e) {
    log("Error in getHome: " + e);
    return new ContentPager([], false);
  }
};

source.searchSuggestions = function (query) {
  return [];
};

source.getSearchCapabilities = function () {
  return {
    types: [Type.Feed.Mixed],
    sorts: [Type.Order.Chronological],
    filters: [],
  };
};

source.search = function (query, type, order, filters) {
  return searchVideoPager(query, 1);
};

source.getSearchChannelContentsCapabilities = function () {
  return {
    types: [Type.Feed.Mixed],
    sorts: [Type.Order.Chronological],
    filters: [],
  };
};

source.searchChannelContents = function (
  channelUrl,
  query,
  type,
  order,
  filters
) {
  throw new ScriptException("Channel content search not supported");
};

source.searchChannels = function (query) {
  return searchChannelPager(query, 1);
};

source.isChannelUrl = function (url) {
  return /https?:\/\/(?:www\.)?brighteon\.com\/channels\/[^\/?#]+/.test(url);
};

source.getChannel = function (url) {
  const shortUrl = extractChannelShortUrl(url);
  if (!shortUrl) throw new ScriptException("Invalid channel URL");

  const data = getJson(`${API_URL}/channels/${encodeURIComponent(shortUrl)}`);
  const channel = data?.channel;
  if (!channel) throw new ScriptException("Channel not found");

  return new PlatformChannel({
    id: new PlatformID(PLATFORM, shortUrl, config.id),
    name: channel.name ?? shortUrl,
    thumbnail: channel.thumbnailUrl ?? "",
    banner: channel.mediaProfileUrl ?? "",
    subscribers: 0,
    description: channel.description ?? "",
    url: `${BASE_URL}/channels/${shortUrl}`,
  });
};

source.getChannelContents = function (url, type, order, filters) {
  const shortUrl = extractChannelShortUrl(url);
  if (!shortUrl) throw new ScriptException("Invalid channel URL");
  return channelVideoPager(shortUrl, 1);
};

source.getChannelCapabilities = function () {
  return {
    types: [Type.Feed.Videos],
    sorts: [Type.Order.Chronological],
    filters: [],
  };
};

source.isContentDetailsUrl = function (url) {
  return /https?:\/\/(?:www\.)?brighteon\.com\/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}(?:[\/?#]|$)/.test(
    url
  );
};

source.getContentDetails = function (url) {
  const match = url.match(
    /brighteon\.com\/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/
  );
  if (!match) throw new ScriptException("Invalid video URL");
  const videoId = match[1];

  const html = fetchHtml(`${BASE_URL}/${videoId}`);
  const nextData = extractNextData(html);
  const pageProps = nextData?.props?.pageProps;
  const video = pageProps?.video;
  if (!video) throw new ScriptException("Video not found");

  if (video.isPremium || video.isForSale) {
    throw new ScriptException(
      "Premium/paid content is not supported by this plugin"
    );
  }

  const durationSec = parseDuration(video);
  const sources = [];

  // Video streams (HLS).
  const videoSources = Array.isArray(video.source) ? video.source : [];
  for (const s of videoSources) {
    if (!s || !s.src) continue;
    sources.push(
      new HLSSource({
        name: "HLS",
        language: "en",
        duration: durationSec,
        priority: true,
        url: s.src,
      })
    );
  }

  // Audio-only videos / audio tracks.
  if (video.isAudio) {
    const audioSources = Array.isArray(video.audioSource)
      ? video.audioSource
      : [];
    for (const a of audioSources) {
      if (!a || !a.src) continue;
      const url = a.src.startsWith("http")
        ? a.src
        : MEDIA_URL + a.src.replace(/^\//, "");
      sources.push(
        new AudioUrlSource({
          name: "Audio",
          bitrate: 0,
          container: "mp3",
          codec: "mp3",
          duration: durationSec,
          url: url,
          language: "en",
        })
      );
    }
  }

  // Subtitles (WebVTT), when present.
  const subtitles = [];
  const rawSubtitles = Array.isArray(pageProps.subtitles)
    ? pageProps.subtitles
    : [];
  for (const s of rawSubtitles) {
    if (!s || !s.vttFileName) continue;
    // SubtitleSource requires `name` and `format` (non-optional in the
    // GrayJay V8 converter); missing them crashes GetContentDetails.
    subtitles.push({
      name: s.language ? `Brighteon (${s.language})` : "Brighteon",
      format: "text/vtt",
      url: s.vttFileName,
      language: s.language ?? "en",
    });
  }

  const channel = pageProps.channel ?? {};
  const channelShort = channel.shortUrl ?? "";
  const thumbnail =
    video.thumbnail ??
    (Array.isArray(video.thumbnailSource) && video.thumbnailSource[0]?.src) ??
    "";

  const details = {
    id: new PlatformID(PLATFORM, video.id ?? videoId, config.id),
    name: video.name ?? video.title ?? "",
    thumbnails: new Thumbnails(
      thumbnail ? [new Thumbnail(thumbnail, 0)] : []
    ),
    author: new PlatformAuthorLink(
      new PlatformID(
        PLATFORM,
        channelShort || video.channelId || videoId,
        config.id
      ),
      channel.name ?? channelShort ?? "",
      channelShort ? `${BASE_URL}/channels/${channelShort}` : BASE_URL,
      channel.thumbnailUrl ?? video.channelAvatar ?? ""
    ),
    uploadDate: parseDateSec(video.publishedAt ?? video.createdAt),
    duration: durationSec,
    viewCount: 0,
    url: url,
    shareUrl: `${BASE_URL}/${video.id ?? videoId}`,
    isLive: false,
    description: video.description ?? "",
    video: new VideoSourceDescriptor(sources),
    subtitles: subtitles,
  };
  return new PlatformVideoDetails(details);
};

source.getComments = function (url) {
  return new CommentPager([], false, {});
};

source.getSubComments = function (comment) {
  return new CommentPager([], false, {});
};

//================ PAGERS ================//

class BrighteonVideoPager extends ContentPager {
  constructor(results, hasMore, fetchNext) {
    super(results, hasMore, {});
    this._fetchNext = fetchNext;
  }

  nextPage() {
    const next = this._fetchNext();
    this.results = next.results;
    this.hasMore = next.hasMore;
    return this;
  }
}

class BrighteonChannelPager extends ChannelPager {
  constructor(results, hasMore, fetchNext) {
    super(results, hasMore, {});
    this._fetchNext = fetchNext;
  }

  nextPage() {
    const next = this._fetchNext();
    this.results = next.results;
    this.hasMore = next.hasMore;
    return this;
  }
}

function searchVideoPager(query, page) {
  const data = getJson(
    `${API_URL}/search?query=${encodeURIComponent(
      query
    )}&type=videos&page=${page}`
  );
  const results = (data?.videos ?? []).map(mapSearchVideo);
  const hasMore = page < (data?.pages ?? 1);
  return new BrighteonVideoPager(results, hasMore, () =>
    searchVideoPager(query, page + 1)
  );
}

function searchChannelPager(query, page) {
  const data = getJson(
    `${API_URL}/search?query=${encodeURIComponent(
      query
    )}&type=channels&page=${page}`
  );
  const results = (data?.channels ?? []).map(mapSearchChannel);
  const hasMore = page < (data?.channelPages ?? 1);
  return new BrighteonChannelPager(results, hasMore, () =>
    searchChannelPager(query, page + 1)
  );
}

function channelVideoPager(shortUrl, page) {
  const data = getJson(
    `${API_URL}/channels/${encodeURIComponent(shortUrl)}/videos?page=${page}`
  );
  const results = (data?.videos ?? []).map(mapVideo);
  const hasMore = page < (data?.pagination?.pages ?? 1);
  return new BrighteonVideoPager(results, hasMore, () =>
    channelVideoPager(shortUrl, page + 1)
  );
}

//================ MAPPERS ================//

function mapVideo(v) {
  const channelShort = v.channelShortUrl ?? "";
  const authorThumb = v.channelAvatar ?? "";
  return new PlatformVideo({
    id: new PlatformID(PLATFORM, v.id, config.id),
    name: v.name ?? v.title ?? "",
    thumbnails: new Thumbnails(
      v.thumbnail ? [new Thumbnail(v.thumbnail, 0)] : []
    ),
    author: new PlatformAuthorLink(
      new PlatformID(PLATFORM, channelShort || v.channelId || v.id, config.id),
      v.channelName ?? channelShort ?? "",
      channelShort ? `${BASE_URL}/channels/${channelShort}` : BASE_URL,
      authorThumb
    ),
    uploadDate: parseDateSec(v.publishedAt ?? v.createdAt),
    duration: parseDuration(v),
    viewCount: v.videoView ?? 0,
    url: `${BASE_URL}/${v.id}`,
    isLive: false,
  });
}

function mapSearchVideo(v) {
  // Search results carry most display data in `addInfo`.
  const info = v.addInfo ?? {};
  const merged = {
    id: v.id ?? info.id,
    name: v.title ?? v.titleKeyword ?? info.name ?? "",
    thumbnail: info.thumbnail ?? v.thumbnail ?? "",
    channelName: info.channelName ?? v.channelName ?? "",
    channelShortUrl: info.channelShortUrl ?? v.channelShortUrl ?? "",
    channelAvatar: info.channelAvatar ?? v.channelAvatar ?? "",
    durationMS: info.durationMS ?? v.duration ?? 0,
    publishedAt: v.createdAt ?? v.publishedAt,
    createdAt: v.createdAt,
    videoView: v.videoView ?? 0,
  };
  return mapVideo(merged);
}

function mapSearchChannel(c) {
  const shortUrl = c.shortUrl ?? "";
  return new PlatformChannel({
    id: new PlatformID(PLATFORM, shortUrl, config.id),
    name: c.name ?? shortUrl,
    thumbnail: c.thumbnailUrl ?? "",
    banner: "",
    subscribers: 0,
    description: "",
    url: `${BASE_URL}/channels/${shortUrl}`,
  });
}

//================ HELPERS ================//

function getJson(url) {
  const response = http.GET(
    url,
    { Accept: "application/json", "User-Agent": USER_AGENT },
    false
  );
  if (!response.isOk) {
    throw new ScriptException(`HTTP ${response.code} for ${url}`);
  }
  return JSON.parse(response.body);
}

function fetchHtml(url) {
  const response = http.GET(
    url,
    { Accept: "text/html", "User-Agent": USER_AGENT },
    false
  );
  if (!response.isOk) {
    throw new ScriptException(`HTTP ${response.code} for ${url}`);
  }
  return response.body;
}

function extractNextData(html) {
  const match = html.match(
    /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/
  );
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch (e) {
    log("Failed to parse __NEXT_DATA__: " + e);
    return null;
  }
}

function extractChannelShortUrl(url) {
  const match = url.match(
    /brighteon\.com\/channels\/([^\/?#]+)/
  );
  return match ? match[1] : null;
}

function parseDuration(v) {
  if (v && typeof v.durationMS === "number" && v.durationMS > 0) {
    return Math.round(v.durationMS / 1000);
  }
  const d = v?.duration;
  if (typeof d === "number") return d;
  if (typeof d === "string" && /^\d+(:\d+)+$/.test(d)) {
    const parts = d.split(":").map((x) => parseInt(x, 10));
    let seconds = 0;
    for (const p of parts) seconds = seconds * 60 + p;
    return seconds;
  }
  return 0;
}

function parseDateSec(value) {
  if (!value) return 0;
  const t = new Date(value).getTime();
  return isNaN(t) ? 0 : Math.floor(t / 1000);
}

log("LOADED");
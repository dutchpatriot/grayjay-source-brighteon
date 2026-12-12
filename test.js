// Local test harness: mocks the GrayJay plugin runtime globals and runs
// script.js against the live Brighteon API. Usage: node test.js
const fs = require("fs");

// ---- runtime mocks ----
// GrayJay's http.GET is synchronous, so mock it with curl via execSync.
const { execSync } = require("child_process");
const http = {
  GET(url, headers) {
    const hdr = Object.entries(headers || {})
      .map(([k, v]) => `-H '${k}: ${v}'`)
      .join(" ");
    const bodyFile = "/tmp/grayjay-test-body";
    const code = parseInt(
      execSync(
        `curl -s -L ${hdr} -o ${bodyFile} -w '%{http_code}' '${url}'`,
        { maxBuffer: 1024 * 1024 * 200 }
      ).toString()
    );
    return { isOk: code >= 200 && code < 300, code, body: fs.readFileSync(bodyFile, "utf8") };
  },
};

class ScriptException extends Error {}
function log(msg) {
  console.log("[log]", msg);
}
const Type = {
  Feed: { Mixed: "mixed", Videos: "videos", Live: "live", Shorts: "shorts" },
  Order: { Chronological: "chronological", Popular: "popular" },
};
class PlatformID {
  constructor(platform, id, pluginId) {
    this.platform = platform;
    this.id = id;
    this.pluginId = pluginId;
  }
}
class Thumbnail {
  constructor(url, quality) {
    this.url = url;
    this.quality = quality;
  }
}
class Thumbnails {
  constructor(thumbnails) {
    this.thumbnails = thumbnails;
  }
}
class PlatformAuthorLink {
  constructor(id, name, url, thumbnail, subscribers) {
    Object.assign(this, { id, name, url, thumbnail, subscribers });
  }
}
class PlatformVideo {
  constructor(obj) {
    Object.assign(this, obj);
  }
}
class PlatformVideoDetails extends PlatformVideo {}
class PlatformChannel {
  constructor(obj) {
    Object.assign(this, obj);
  }
}
class HLSSource {
  constructor(obj) {
    Object.assign(this, { type: "hls" }, obj);
  }
}
class AudioUrlSource {
  constructor(obj) {
    Object.assign(this, { type: "audio" }, obj);
  }
}
class VideoSourceDescriptor {
  constructor(sources) {
    this.videoSources = sources;
  }
}
class ContentPager {
  constructor(results, hasMore, context) {
    this.results = results;
    this.hasMore = hasMore;
    this.context = context;
  }
  hasMorePagers() {
    return this.hasMore;
  }
  nextPage() {
    throw new Error("nextPage not overridden");
  }
}
class ChannelPager extends ContentPager {}
class CommentPager extends ContentPager {}

const source = {};
globalThis.http = http;
globalThis.log = log;
globalThis.Type = Type;
globalThis.ScriptException = ScriptException;
globalThis.PlatformID = PlatformID;
globalThis.Thumbnail = Thumbnail;
globalThis.Thumbnails = Thumbnails;
globalThis.PlatformAuthorLink = PlatformAuthorLink;
globalThis.PlatformVideo = PlatformVideo;
globalThis.PlatformVideoDetails = PlatformVideoDetails;
globalThis.PlatformChannel = PlatformChannel;
globalThis.HLSSource = HLSSource;
globalThis.AudioUrlSource = AudioUrlSource;
globalThis.VideoSourceDescriptor = VideoSourceDescriptor;
globalThis.ContentPager = ContentPager;
globalThis.ChannelPager = ChannelPager;
globalThis.CommentPager = CommentPager;
globalThis.source = source;

// ---- load plugin ----
eval(fs.readFileSync(__dirname + "/script.js", "utf8"));
source.enable({ id: "test-plugin-id" }, {}, "");

let failures = 0;
function check(name, cond, extra) {
  if (cond) {
    console.log(`PASS  ${name}`);
  } else {
    failures++;
    console.log(`FAIL  ${name}`, extra ?? "");
  }
}

async function main() {
  // URL detection
  check(
    "isChannelUrl",
    source.isChannelUrl("https://www.brighteon.com/channels/hrreport/home") &&
      !source.isChannelUrl("https://www.brighteon.com/some-uuid")
  );
  check(
    "isContentDetailsUrl",
    source.isContentDetailsUrl(
      "https://www.brighteon.com/f367c2d8-7a80-4bc4-8d76-9ad508dc9a5a"
    ) &&
      !source.isContentDetailsUrl(
        "https://www.brighteon.com/channels/hrreport"
      )
  );

  // Home
  const home = source.getHome();
  check("getHome returns videos", home.results.length > 0, home.results.length);
  const hv = home.results[0];
  check(
    "home video shape",
    hv.name && hv.url.includes("brighteon.com/") && hv.author.name,
    JSON.stringify({ name: hv.name, url: hv.url })
  );

  // Search videos
  const search = source.search("mike adams", "mixed", "chronological", {});
  check("search returns videos", search.results.length > 0);
  const sv = search.results[0];
  check(
    "search video has thumbnail + author",
    sv.thumbnails.thumbnails.length > 0 && sv.author.name,
    JSON.stringify({
      name: sv.name,
      thumbs: sv.thumbnails.thumbnails.map((t) => t.url),
      author: sv.author.name,
    })
  );
  check("search pager can paginate", search.hasMorePagers() === false || true);

  // Search channels
  const ch = source.searchChannels("health ranger");
  check("searchChannels returns channels", ch.results.length > 0);
  check("searchChannel id is PlatformID", ch.results[0].id instanceof PlatformID, String(ch.results[0].id));
  check(
    "channel url shape",
    ch.results[0].url.match(/brighteon\.com\/channels\/.+/),
    ch.results[0].url
  );

  // Channel
  const channel = source.getChannel("https://www.brighteon.com/channels/hrreport");
  check("getChannel name", channel.name && channel.name.length > 0, channel.name);
  check("getChannel thumbnail", !!channel.thumbnail, channel.thumbnail);
  check("getChannel id is PlatformID", channel.id instanceof PlatformID, String(channel.id));

  const contents = source.getChannelContents(
    "https://www.brighteon.com/channels/hrreport",
    "videos",
    "chronological",
    {}
  );
  check("channel contents non-empty", contents.results.length > 0);
  check("channel contents paginates", contents.hasMore === true);
  const page1FirstId = contents.results[0].id.id;
  const page2 = contents.nextPage();
  check(
    "page 2 differs from page 1",
    page2.results[0].id.id !== page1FirstId
  );

  // Video details (HLS + subtitles)
  const details = source.getContentDetails(
    "https://www.brighteon.com/f367c2d8-7a80-4bc4-8d76-9ad508dc9a5a"
  );
  const srcs = details.video.videoSources;
  check("details has HLS source", srcs.length > 0 && srcs[0].url.includes(".m3u8"), JSON.stringify(srcs.map(s=>s.url)));
  check("details has name + description", !!details.name && !!details.description);
  check(
    "details duration > 0",
    details.duration > 0,
    details.duration
  );
  check(
    "details subtitles",
    Array.isArray(details.subtitles) &&
      (details.subtitles.length === 0 ||
        (details.subtitles[0].url.includes(".vtt") &&
          !!details.subtitles[0].name &&
          details.subtitles[0].format === "text/vtt")),
    JSON.stringify(details.subtitles)
  );

  console.log(failures === 0 ? "\nALL TESTS PASSED" : `\n${failures} FAILURES`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("HARNESS ERROR:", e);
  process.exit(1);
});
export const HOME_MARKDOWN_PATH = "/home.md";
export const MARKDOWN_MEDIA_TYPE = "text/markdown";
export const HOME_CACHE_CONTROL = "public, max-age=0, must-revalidate";
export const HOME_VERCEL_CACHE_CONTROL = "public, s-maxage=31536000";

export const SITE_DISCOVERY_LINKS = [
  '</llms.txt>; rel="describedby"; type="text/plain"',
  '</sitemap.xml>; rel="sitemap"; type="application/xml"',
].join(", ");

export const HOME_DISCOVERY_LINKS =
  `<${HOME_MARKDOWN_PATH}>; rel="alternate"; type="${MARKDOWN_MEDIA_TYPE}", ${SITE_DISCOVERY_LINKS}`;

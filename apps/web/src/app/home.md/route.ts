import {
  HOME_CACHE_CONTROL,
  HOME_VERCEL_CACHE_CONTROL,
  MARKDOWN_MEDIA_TYPE,
  SITE_DISCOVERY_LINKS,
} from "@/lib/home-discovery";
import { getSiteUrl } from "@/lib/seo";
import { DEFAULT_SITE_PROFILE } from "@/lib/site-profile-defaults";

export const dynamic = "force-static";

export function GET(): Response {
  const siteUrl = getSiteUrl();
  const profile = DEFAULT_SITE_PROFILE;
  const study = HOME_CASE_STUDY;
  const markdown = [
    `# ${profile.siteName}`,
    "",
    `> ${profile.credentialLine}`,
    "",
    profile.positioningHeadline,
    "",
    profile.positioningSubheadline,
    "",
    `## Case study | ${study.title}`,
    "",
    study.summary,
    "",
    study.decision,
    "",
    study.result,
    "",
    ...study.sources.map(({ name, url }) => `- [${name}](${url})`),
    "",
    "## More on this site",
    "",
    `- [About Mehdi Zare](${siteUrl}/about)`,
    `- [Consulting](${siteUrl}/consulting)`,
    `- [Writing](${siteUrl}/blog)`,
    `- [Contact](${siteUrl}/contact)`,
    `- [Site guide for AI assistants](${siteUrl}/llms.txt)`,
    "",
  ].join("\n");

  return new Response(markdown, {
    headers: {
      "Content-Type": `${MARKDOWN_MEDIA_TYPE}; charset=utf-8`,
      "Cache-Control": HOME_CACHE_CONTROL,
      "Vercel-CDN-Cache-Control": HOME_VERCEL_CACHE_CONTROL,
      Link: `<${siteUrl}/>; rel="canonical", ${SITE_DISCOVERY_LINKS}`,
      Vary: "Accept",
    },
  });
}
import { HOME_CASE_STUDY } from "@/content/home-case-study";

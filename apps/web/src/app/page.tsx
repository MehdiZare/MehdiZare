import type { Metadata } from "next";
import { Hero } from "@/components/home/Hero";
import { CredentialsStrip } from "@/components/home/CredentialsStrip";
import { HomeCaseStudy } from "@/components/home/HomeCaseStudy";
import { NarrativeSection } from "@/components/home/NarrativeSection";
import { ServicesGrid } from "@/components/home/ServicesGrid";
import { TrackRecord } from "@/components/home/TrackRecord";
import { ProofOfWork } from "@/components/home/ProofOfWork";
import { WritingSection } from "@/components/home/WritingSection";
import { AnimatedSection } from "@/components/shared/AnimatedSection";
import { JsonLd } from "@/components/seo/JsonLd";
import { buildHomeFallback } from "@/content/fallbacks";
import { HOME_CASE_STUDY } from "@/content/home-case-study";
import { isBinaPrintEnabled } from "@/lib/feature-flags";
import { HOME_MARKDOWN_PATH, MARKDOWN_MEDIA_TYPE } from "@/lib/home-discovery";
import { getSiteProfile } from "@/lib/site-profile";
import { buildPageMetadata, buildWebPageJsonLd, getSiteUrl, toPersonId } from "@/lib/seo";

export async function generateMetadata(): Promise<Metadata> {
  const siteProfile = await getSiteProfile();
  // Lead with the name so the homepage ranks for the owner's name query
  // (was authorRole-only → "mehdi zare" ranked ~p11). See MehdiZare#8.
  const homeMetadataTitle =
    `${siteProfile.siteName} | AI public equities and the AI value chain`;

  const metadata = buildPageMetadata({
    pathname: "/",
    title: homeMetadataTitle,
    description: siteProfile.siteDescription,
    type: "website",
  });

  return {
    ...metadata,
    alternates: {
      ...metadata.alternates,
      types: {
        ...metadata.alternates?.types,
        [MARKDOWN_MEDIA_TYPE]: HOME_MARKDOWN_PATH,
      },
    },
    other: { "is-agentic-site-type": "content" },
  };
}

export default async function Home() {
  const showBinaPrint = isBinaPrintEnabled();
  const siteProfile = await getSiteProfile();
  const homeData = buildHomeFallback(siteProfile);
  const study = HOME_CASE_STUDY;
  const homeSchema = buildWebPageJsonLd({
    pathname: "/",
    title: homeData.heroHeadline,
    description: homeData.heroSubheadline,
  });
  const studyUrl = new URL(`/#${study.id}`, getSiteUrl()).href;

  return (
    <>
      <JsonLd
        id="home-webpage-jsonld"
        data={{ ...homeSchema, hasPart: { "@id": studyUrl } }}
      />
      <JsonLd
        id="home-case-study-jsonld"
        data={{
          "@context": "https://schema.org",
          "@type": "CreativeWork",
          "@id": studyUrl,
          url: studyUrl,
          name: study.title,
          genre: "Case study",
          description: study.summary,
          text: [study.summary, study.decision, study.result].join("\n\n"),
          inLanguage: "en-US",
          author: { "@id": toPersonId() },
          isPartOf: { "@id": homeSchema["@id"] },
          about: { "@type": "WebPage", name: study.title, url: study.projectUrl },
          citation: study.sources.map(({ name, url }) => ({
            "@type": "CreativeWork",
            name,
            url,
          })),
        }}
      />
      <Hero
        credentialLine={siteProfile.credentialLine}
        headline={homeData.heroHeadline}
        subheadline={homeData.heroSubheadline}
        primaryCtaLabel={homeData.heroPrimaryCtaLabel}
        primaryCtaHref={homeData.heroPrimaryCtaHref}
        secondaryCtaLabel={homeData.heroSecondaryCtaLabel}
        secondaryCtaHref={homeData.heroSecondaryCtaHref}
      />

      <AnimatedSection>
        <CredentialsStrip credentialLine={siteProfile.credentialLine} />
      </AnimatedSection>

      <HomeCaseStudy />

      <AnimatedSection delay={0.1}>
        <NarrativeSection />
      </AnimatedSection>

      <AnimatedSection delay={0.1}>
        <ServicesGrid />
      </AnimatedSection>

      <AnimatedSection delay={0.1}>
        <TrackRecord />
      </AnimatedSection>

      {showBinaPrint ? (
        <AnimatedSection delay={0.1}>
          <ProofOfWork />
        </AnimatedSection>
      ) : null}

      <AnimatedSection delay={0.1}>
        <WritingSection />
      </AnimatedSection>
    </>
  );
}

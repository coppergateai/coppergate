import type { Metadata } from "next";
import { UniversityLanding } from "@/components/landing/university-landing";
import { publicPageMetadata } from "@/lib/seo";
import { loadPublicRecord, PUBLIC_UNIVERSITY_SLUG } from "@/lib/university-public";
import { JsonLd } from "./json-ld";
import { LandingFunnelBeacon } from "./landing-funnel";

export const metadata: Metadata = publicPageMetadata({
  path: "/",
  // Root layout already sets the default title/description.
});

/** Live figures are read from the database; refresh at most every 5 minutes. */
export const revalidate = 300;

export default async function HomePage() {
  const record = await loadPublicRecord();
  return (
    <>
      <LandingFunnelBeacon />
      <JsonLd />
      <UniversityLanding record={record} universitySlug={PUBLIC_UNIVERSITY_SLUG} />
    </>
  );
}

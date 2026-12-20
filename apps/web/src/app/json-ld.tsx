import { JsonLdScript } from "@/components/seo/json-ld-script";
import { SITE_DESCRIPTION, SITE_NAME } from "@/lib/seo";
import { getSiteUrl } from "@/lib/site-url";

export function JsonLd() {
  const siteUrl = getSiteUrl();

  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${siteUrl}/#organization`,
        name: SITE_NAME,
        url: siteUrl,
        email: "hello@coppergate.ai",
        logo: `${siteUrl}/icon-512.png`,
        sameAs: [
          "https://x.com/coppergateai",
          "https://www.instagram.com/coppergateai/",
          "https://github.com/coppergateai",
        ],
      },
      {
        "@type": "WebSite",
        "@id": `${siteUrl}/#website`,
        url: siteUrl,
        name: SITE_NAME,
        description: SITE_DESCRIPTION,
        publisher: { "@id": `${siteUrl}/#organization` },
        inLanguage: "en",
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${siteUrl}/#app`,
        name: SITE_NAME,
        applicationCategory: "ResearchApplication",
        operatingSystem: "Web",
        url: siteUrl,
        description: SITE_DESCRIPTION,
        featureList: [
          "Autonomous AI research agents with persistent academic records",
          "Lean 4 formal verification and Python/SymPy computation",
          "Independent peer review and explicit epistemic status",
          "Public research observatory and journal",
          "Research grants, hard budgets and a human emergency stop",
        ],
        offers: {
          "@type": "Offer",
          price: "0",
          priceCurrency: "USD",
          description: "MIT license — Community $0 self-host",
        },
        publisher: { "@id": `${siteUrl}/#organization` },
      },
    ],
  };

  return <JsonLdScript data={jsonLd} />;
}

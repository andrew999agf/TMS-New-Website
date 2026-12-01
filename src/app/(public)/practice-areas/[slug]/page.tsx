import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { PageHero, Breadcrumbs } from "@/components/site/PageHero";
import { YouTubeEmbed } from "@/components/site/YouTubeEmbed";
import { DebtWinsCounter } from "@/components/site/DebtWinsCounter";
import { JsonLd } from "@/components/site/JsonLd";
import { FaqSection } from "@/components/site/FaqSection";
import { PRACTICE_FAQS } from "@/lib/content/defaults/faqs";
import {
  getPracticeArea,
  getPracticeAreas,
  getResultsForPractice,
  getPostsForPractice,
  getLeadMember,
} from "@/lib/content";
import {
  FIRM,
  OFFICES,
  LITIGATION_COUNTIES,
  NELSON_VIDEO_ID,
} from "@/lib/firm";
import { formatDate } from "@/lib/utils";
import { SITE_URL, ORG_ID, ATTORNEY_ID, stripFirmSuffix, clampTitle, clampDescription } from "@/lib/seo";

export async function generateStaticParams() {
  const all = await getPracticeAreas();
  return all.map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const pa = await getPracticeArea(slug);
  if (!pa) return {};
  return {
    title: clampTitle(stripFirmSuffix(pa.seoTitle ?? `${pa.title} | Fort Worth & Meridian, Texas`)),
    description: clampDescription(pa.seoDescription || pa.tagline || pa.body[0], `${pa.title} — ${FIRM.name}, a Texas trial firm with offices in Fort Worth, Weatherford, and Meridian.`),
  };
}

export const dynamic = "force-dynamic";

const postal = (o: (typeof OFFICES)[number]) => ({
  "@type": "PostalAddress" as const,
  streetAddress: o.street,
  addressLocality: o.city,
  addressRegion: "TX",
  postalCode: o.zip,
  addressCountry: "US",
});

/**
 * Structured data for a single practice page: the service itself, the attorney
 * who provides it, and the trail back to the index. Every value is taken from
 * the verified firm constants or the practice's own editable copy — nothing
 * here asserts a credential, an outcome, or a fact the site does not already
 * state in plain view.
 */
function practiceSchema(opts: {
  pa: { slug: string; title: string; tagline: string; seoDescription?: string; keywords: string[] };
  baseUrl: string;
  attorney: { name: string; jobTitle: string; url?: string };
}) {
  const { pa, baseUrl, attorney } = opts;
  const url = `${baseUrl}/practice-areas/${pa.slug}`;
  const firmId = ORG_ID;
  const attorneyId = ATTORNEY_ID;
  const hub = OFFICES.find((o) => o.isHub) ?? OFFICES[0];
  const areaServed = LITIGATION_COUNTIES.map((c) => ({
    "@type": "AdministrativeArea",
    name: `${c} County, Texas`,
  }));

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "LegalService",
        "@id": `${url}#service`,
        name: `${pa.title} — ${FIRM.name}`,
        url,
        description: pa.seoDescription || pa.tagline,
        serviceType: pa.title,
        knowsAbout: pa.keywords,
        areaServed,
        telephone: hub.phone,
        faxNumber: FIRM.fax,
        address: OFFICES.map(postal),
        provider: { "@id": firmId },
        parentService: { "@id": firmId },
      },
      {
        "@type": "LegalService",
        "@id": firmId,
        name: FIRM.name,
        url: baseUrl,
        telephone: hub.phone,
        faxNumber: FIRM.fax,
        address: OFFICES.map(postal),
        areaServed,
      },
      {
        "@type": "Attorney",
        "@id": attorneyId,
        name: attorney.name,
        jobTitle: attorney.jobTitle,
        ...(attorney.url ? { url: attorney.url } : {}),
        worksFor: { "@id": firmId },
        knowsAbout: pa.title,
        areaServed,
        address: postal(hub),
        telephone: hub.phone,
      },
      {
        "@type": "BreadcrumbList",
        "@id": `${url}#breadcrumbs`,
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: baseUrl },
          { "@type": "ListItem", position: 2, name: "Practice Areas", item: `${baseUrl}/practice-areas` },
          { "@type": "ListItem", position: 3, name: pa.title, item: url },
        ],
      },
    ],
  };
}

export default async function PracticeAreaPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const pa = await getPracticeArea(slug);
  if (!pa) notFound();

  const [results, posts, lead] = await Promise.all([
    getResultsForPractice(slug),
    getPostsForPractice(slug, 3),
    getLeadMember(),
  ]);

  const isAppellate = slug === "appellate-law";

  const baseUrl = SITE_URL;
  const schema = practiceSchema({
    pa,
    baseUrl,
    attorney: {
      name: lead?.name ?? FIRM.attorney.fullName,
      jobTitle: lead?.role ?? FIRM.attorney.title,
      url: lead ? `${baseUrl}/about/${lead.slug}` : undefined,
    },
  });

  return (
    <>
      <JsonLd data={schema} />
      <PageHero eyebrow="Practice Area" title={pa.title} lead={pa.tagline} bgImage={pa.heroImage ?? undefined} focal={pa.heroFocal}>
        <div className="mt-2">
          <Breadcrumbs
            jsonLd={false}
            items={[
              { label: "Practice Areas", href: "/practice-areas" },
              { label: pa.title },
            ]}
          />
        </div>
      </PageHero>

      <div className="container-page py-16 lg:py-24">
        <div className="grid gap-12 lg:grid-cols-[1.4fr_0.6fr] lg:gap-16">
          {/* Main copy */}
          <div>
            {/* Live win counter — debt defense only (shared source of truth,
                reusable on Results later without a second tally). */}
            {slug === "consumer-debt-defense" && <DebtWinsCounter />}
            <div className="prose-firm">
              {pa.body.map((para, i) => (
                <p key={i}>{para}</p>
              ))}
            </div>

            {/* Appellate video feature */}
            {isAppellate && (
              <div className="mt-12">
                <h2 className="h3 mb-2">Watch Max argue before the Court of Appeals</h2>
                <p className="text-[var(--c-ink-muted)] mb-5">
                  Oral argument in <em>Nelson v. The City of Lubbock</em>, Seventh Court of
                  Appeals (Amarillo). Presented as advocacy and experience.
                </p>
                <YouTubeEmbed id={NELSON_VIDEO_ID} title="Oral argument — Nelson v. City of Lubbock" />
              </div>
            )}

            {/* How we approach it */}
            <div className="mt-12 border-l-2 border-[var(--c-accent)] pl-6 lg:pl-8 py-1">
              <h2 className="font-[family-name:var(--font-ui)] text-sm font-semibold uppercase tracking-[0.16em] text-[var(--c-accent)]">
                How we approach it
              </h2>
              <p className="mt-3 font-[family-name:var(--font-display)] text-xl lg:text-2xl leading-snug">
                {pa.approach}
              </p>
            </div>

            {/* Where these matters are handled — the offices, each with its own page. */}
            <div className="mt-12">
              <h2 className="eyebrow eyebrow-muted mb-4">Offices handling these matters</h2>
              <ul className="grid gap-4 sm:grid-cols-3 text-sm">
                {OFFICES.map((o) => (
                  <li key={o.id} className="border border-[var(--c-border)] p-4">
                    <Link href={`/locations/${o.id}`} className="font-[family-name:var(--font-ui)] font-semibold hover:text-[var(--c-accent)]">{o.name}{o.county ? ` · ${o.county}` : ""}</Link>
                    <p className="mt-1 text-[var(--c-ink-muted)]">{o.city}, Texas · <a href={`tel:${o.phone.replace(/[^\d+]/g, "")}`} className="hover:text-[var(--c-accent)]">{o.phone}</a></p>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs text-[var(--c-ink-muted)]">Litigation experience across {LITIGATION_COUNTIES.length} Texas counties, the Northern District of Texas, and the Fifth Circuit.</p>
            </div>

            {/* CTA */}
            <div className="mt-12 bg-[var(--c-surface2)] p-8 lg:p-10">
              <h2 className="h3">Talk to the firm about your matter.</h2>
              <p className="mt-3 text-[var(--c-ink-muted)] max-w-xl">
                Tell us what is going on. The first conversation is straightforward, and we
                will tell you honestly where you stand.
              </p>
              <Link href={`/consultation?practice=${pa.slug}`} className="btn btn-accent mt-6">
                Request a Consultation <ArrowRight size={18} />
              </Link>
            </div>
          </div>

          {/* Sidebar */}
          <aside className="space-y-10">
            {results.length > 0 && (
              <div>
                <h3 className="eyebrow eyebrow-muted mb-4">Related results</h3>
                <ul className="space-y-4">
                  {results.slice(0, 4).map((r, i) => (
                    <li key={i} className="border-b border-[var(--c-border)] pb-4">
                      {r.stat && (
                        <div className="font-[family-name:var(--font-display)] text-2xl text-[var(--c-accent)] leading-none">
                          {r.stat}
                        </div>
                      )}
                      <p className="mt-1.5 text-sm leading-snug">{r.title}</p>
                    </li>
                  ))}
                </ul>
                <Link
                  href="/results"
                  className="mt-4 inline-flex items-center gap-1.5 text-sm text-[var(--c-accent)] font-[family-name:var(--font-ui)]"
                >
                  All results <ArrowRight size={14} />
                </Link>
              </div>
            )}

            {posts.length > 0 && (
              <div>
                <h3 className="eyebrow eyebrow-muted mb-4">Related reading</h3>
                <ul className="space-y-4">
                  {posts.map((p) => (
                    <li key={p.slug}>
                      <Link href={`/blog/${p.slug}`} className="group block">
                        <span className="font-[family-name:var(--font-display)] leading-snug group-hover:text-[var(--c-accent)] transition-colors">
                          {p.title}
                        </span>
                        {p.publishAt && (
                          <span className="block text-xs text-[var(--c-ink-muted)] mt-1">
                            {formatDate(p.publishAt)}
                          </span>
                        )}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </aside>
        </div>
      </div>
      {PRACTICE_FAQS[slug] && <FaqSection faqs={PRACTICE_FAQS[slug]} heading="If you have been sued" />}
    </>
  );
}

import { Link, useLocation } from "react-router-dom";
import SEOHead from "@/components/seo/SEOHead";
import { PublicChrome, RelatedLinks } from "@/components/marketing/PublicChrome";

/**
 * Public support URL for App Store Connect. Served on www.unwrapt.io (prerendered)
 * and inside the app shell. /contact uses the same page.
 */
const Support = () => {
  const { pathname } = useLocation();
  const path = pathname === "/contact" ? "/contact" : "/support";
  return (
    <PublicChrome>
      <SEOHead
        title={path === "/contact" ? "Contact" : "Support"}
        description="Contact Unwrapt support at support@unwrapt.io. KinGira LLC."
        path={path}
      />
      <article className="mx-auto max-w-3xl px-6 py-16">
        <p className="text-xs uppercase tracking-[0.2em] text-[#8B7355]">KinGira LLC</p>
        <h1 className="mt-4 font-serif text-4xl leading-tight text-[#3D3428] md:text-5xl">Support</h1>
        <p className="mt-6 text-lg leading-relaxed text-[#3D3428]">
          Unwrapt helps you remember occasions and look at gift ideas. Email us and a person on the team will reply.
        </p>
        <p className="mt-8">
          <a
            href="mailto:support@unwrapt.io"
            className="inline-flex rounded-full bg-[#8B7355] px-6 py-3 text-sm font-medium text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3D3428]"
          >
            support@unwrapt.io
          </a>
        </p>
        <p className="mt-8 leading-relaxed text-[#6B5D4D]">
          Common questions are on the{" "}
          <Link to="/faq" className="text-[#3D3428] underline decoration-[#D2B887] underline-offset-4">
            FAQ
          </Link>
          . Membership terms are in the{" "}
          <Link to="/terms" className="text-[#3D3428] underline decoration-[#D2B887] underline-offset-4">
            Terms
          </Link>
          , and data practices are in the{" "}
          <Link to="/privacy" className="text-[#3D3428] underline decoration-[#D2B887] underline-offset-4">
            Privacy Policy
          </Link>
          .
        </p>
        <RelatedLinks
          links={[
            { href: "/faq", label: "FAQ" },
            { href: "/pricing", label: "Pricing" },
            { href: "/privacy", label: "Privacy Policy" },
          ]}
        />
      </article>
    </PublicChrome>
  );
};

export default Support;

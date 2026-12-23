import { useEffect, useState, type AnchorHTMLAttributes, type ReactNode } from "react";
import { appEntryUrl } from "@/lib/productAnalytics";
import { APP_ORIGIN } from "@/seo/site";

type AppEntryLinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & {
  children: ReactNode;
};

/** Link from the marketing site to the app, carrying UTMs and the anonymous id. */
export function AppEntryLink({ children, href = APP_ORIGIN, ...props }: AppEntryLinkProps) {
  const [resolvedHref, setResolvedHref] = useState(href);

  useEffect(() => {
    setResolvedHref(appEntryUrl(href));
  }, [href]);

  return (
    <a href={resolvedHref} {...props}>
      {children}
    </a>
  );
}

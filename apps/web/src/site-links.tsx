import { createContext, useContext, type ComponentProps, type ReactNode } from "react";
import { Link as RouterLink, NavLink as RouterNavLink, type To } from "react-router-dom";
import { readableSiteLink } from "./site-route";

type SiteName = { id: string; name: string; code: string };
const SiteLinksContext = createContext<readonly SiteName[]>([]);

export function SiteLinksProvider({ sites, children }: { sites: readonly SiteName[]; children: ReactNode }) {
  return <SiteLinksContext.Provider value={sites}>{children}</SiteLinksContext.Provider>;
}

function useSiteLink(to: To): To {
  const sites = useContext(SiteLinksContext);
  if (typeof to === "string") return readableSiteLink(to, sites);
  return to.pathname ? { ...to, pathname: readableSiteLink(to.pathname, sites) } : to;
}

export function Link({ to, ...props }: ComponentProps<typeof RouterLink>) {
  return <RouterLink {...props} to={useSiteLink(to)} />;
}

export function NavLink({ to, ...props }: ComponentProps<typeof RouterNavLink>) {
  return <RouterNavLink {...props} to={useSiteLink(to)} />;
}

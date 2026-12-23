import { useLocation } from "wouter";

/** The id of the pet whose page is open, as it stands in the address, or null on any other screen. */
export function usePagePet(): string | null {
  const [location] = useLocation();
  return /^\/pets\/(\d+)(\/|$)/.exec(location)?.[1] ?? null;
}

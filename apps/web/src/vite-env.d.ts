/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** RevenueCat Web Purchase Link with the free week (https://pay.rev.cat/...). */
  readonly VITE_REVENUECAT_WEB_LINK?: string;
  /** The same plans without the free week, for hosts who have used theirs. */
  readonly VITE_REVENUECAT_WEB_LINK_RETURNING?: string;
}

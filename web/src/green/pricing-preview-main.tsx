/// <reference types="vite/client" />
// Deliberately absent from vite.website.config.ts and all canonical navigation.
if (import.meta.env.DEV && import.meta.env.VITE_COMMUNE_PRICING_PREVIEW === '1'
  && ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)) {
  void import('./PricingPreview').then(({ mountPreview }) => mountPreview(document.getElementById('root')!));
}

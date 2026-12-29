/// <reference types="vite/client" />
declare module "virtual:map-worker" { const url: string; export default url; }
declare module "virtual:map-tiles" { const tiles: Record<string, string>; export default tiles; }

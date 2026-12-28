// Runs only for a request that matched no built file and is not a browser
// opening a page (Cloudflare answers those with the app page itself; see
// wrangler.jsonc). That leaves two cases:
//   a missing file under /assets/ (a release replaced it) or /receipt-reader/
//     (left out of the build): not found, never the app page, so the browser
//     does not read HTML as a script or style
//   anything else that asks for a page without saying it is navigating (a
//     link preview, curl): the app page
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (/^\/(assets|receipt-reader)\//.test(url.pathname)) return new Response("Not found", { status: 404 });
    return env.ASSETS.fetch(new Request(new URL("/", url), { method: request.method, headers: request.headers }));
  },
};

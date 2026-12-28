// The website's Worker. Every page is a built file and is served without
// running this (see wrangler.jsonc); it answers the operator form and nothing
// else. A Worker's main module may export only the handler.
import { enquiry, type EnquiryEnv } from './enquiry';

type Env = EnquiryEnv & { ASSETS: { fetch(request: Request): Promise<Response> } };

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    if (new URL(request.url).pathname === '/api/operator-enquiry') return enquiry(request, env);
    return env.ASSETS.fetch(request);
  },
};

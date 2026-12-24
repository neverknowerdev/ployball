import { corsHeaders } from './http';
import type { Env } from './runner';

export { BotRunner } from './runner';

const runner = (env: Env) => env.BOT_RUNNER.get(env.BOT_RUNNER.idFromName('main'));

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const headers = corsHeaders(request.headers.get('Origin'));
    const { pathname } = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (request.method === 'POST' && pathname === '/wake') {
      await runner(env).wake('hint');
      return new Response(null, { status: 204, headers });
    }
    if (request.method === 'GET' && pathname === '/health') {
      return Response.json(await runner(env).status(), { headers });
    }
    return new Response('Not found', { status: 404, headers });
  },

  async scheduled(_event: ScheduledController, env: Env): Promise<void> {
    await runner(env).wake('cron');
  },
} satisfies ExportedHandler<Env>;

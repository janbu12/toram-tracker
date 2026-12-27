import Fastify from 'fastify';

// Keep Vercel's framework import out of app.ts so it selects src/index.ts.
export { Fastify };
export type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

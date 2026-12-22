import { fromUnknown, toProblemDetails } from 'faultline';
import { getUser } from './errors';
import { fastify, type Fastify } from './frameworks';

async function teams(server: Fastify) {
  server.get('/:id', { schema: {} }, async () => getUser('1'));
}

export function createServer() {
  const server = fastify();
  server.route({ method: 'PUT', url: '/teams', handler: async () => getUser('1') });
  server.register(teams, { prefix: '/teams' });
  server.register(async (v2) => { v2.get('/teams', async () => getUser('1')); }, { prefix: '/v2' });
  addErrorHandler(server);
  return server;
}

function addErrorHandler(server: Fastify) {
  server.setErrorHandler((error, request, reply) => {
    console.error(fromUnknown(error));
    const problem = toProblemDetails(error, { instance: request.url });
    reply.status(problem.status).send(problem);
  });
}

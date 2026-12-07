import type { UserProfile } from '@agentdesk/shared-types';

declare module 'fastify' {
  interface FastifyRequest {
    user: UserProfile | null;
  }
}

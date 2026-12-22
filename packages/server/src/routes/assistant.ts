import type { FastifyPluginAsync } from 'fastify';
import type { AssistantHub } from '../assistant/hub';
import { errorResponses as errors } from '../schemas';

export interface AssistantRoutesOptions {
  assistant: AssistantHub;
}

const setBodySchema = {
  type: 'object',
  required: ['enabled'],
  additionalProperties: false,
  properties: { enabled: { type: 'boolean' } },
} as const;

export const assistantRoutes: FastifyPluginAsync<AssistantRoutesOptions> = async (app, opts) => {
  const { assistant } = opts;

  app.get(
    '/api/assistant',
    {
      schema: {
        operationId: 'getAssistant',
        summary: 'Liefert den Zustand des Assistenten: verfügbar, eingeschaltet und Verbindung.',
        tags: ['assistant'],
        response: {
          200: { description: 'Der Zustand des Assistenten', $ref: 'AssistantStatus#' },
          ...errors(401, 403),
        },
      },
    },
    async () => assistant.status(),
  );

  app.put<{ Body: { enabled: boolean } }>(
    '/api/assistant',
    {
      schema: {
        body: setBodySchema,
        operationId: 'setAssistantEnabled',
        summary: 'Schaltet den Assistenten ein oder aus.',
        tags: ['assistant'],
        response: {
          200: { description: 'Der neue Zustand des Assistenten', $ref: 'AssistantStatus#' },
          ...errors(400, 401, 403, 409),
        },
      },
    },
    async (request) => assistant.setEnabled(request.body.enabled),
  );
};

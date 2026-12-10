import { z } from 'zod';
import { type ProviderId, ProviderIdSchema } from './ids.js';

export const EVENT_ORIGINS = [
  'native',
  'hook',
  'orchestrator',
  'trigger',
  'script',
  'user',
  'core',
  'adapter',
] as const;
export type EventOrigin = (typeof EVENT_ORIGINS)[number];
export const EventOriginSchema = z.enum(EVENT_ORIGINS);

export interface HarnessEvent<P = unknown> {
  eventId: string;
  ts: string;
  projectId: string | null;
  taskId: string | null;
  runId: string | null;
  turnId: string | null;
  providerId: ProviderId | null;
  origin: EventOrigin;
  type: string;
  causationId: string | null;
  depth: number;
  payload: P;
  rawRef: string | null;
}

/** Creates a typed Zod schema for HarnessEvent with a specific payload validator. */
export function createHarnessEventSchema<P extends z.ZodType>(
  payloadSchema: P,
): z.ZodType<HarnessEvent<z.infer<P>>> {
  return z.object({
    eventId: z.string().min(1),
    ts: z.string().min(1),
    projectId: z.string().min(1).nullable(),
    taskId: z.string().min(1).nullable(),
    runId: z.string().min(1).nullable(),
    turnId: z.string().min(1).nullable(),
    providerId: ProviderIdSchema.nullable(),
    origin: EventOriginSchema,
    type: z.string().min(1),
    causationId: z.string().min(1).nullable(),
    depth: z.number().int().nonnegative(),
    payload: payloadSchema,
    rawRef: z.string().nullable(),
  }) as unknown as z.ZodType<HarnessEvent<z.infer<P>>>;
}

export const HarnessEventSchema: z.ZodType<HarnessEvent> = createHarnessEventSchema(z.unknown());

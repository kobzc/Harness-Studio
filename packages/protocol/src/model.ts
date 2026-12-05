import { z } from 'zod';
import { type ProviderId, ProviderIdSchema, type RuntimeId, RuntimeIdSchema } from './ids.js';

export const MODEL_SPEEDS = ['standard', 'fast', 'ultrafast'] as const;
export type ModelSpeed = (typeof MODEL_SPEEDS)[number];
export const ModelSpeedSchema = z.enum(MODEL_SPEEDS);

export interface ModelRef {
  providerId: ProviderId;
  runtimeId: RuntimeId;
  nativeModelId: string;
  effort: string | null;
  speed: ModelSpeed;
  displayName?: string;
}

export const ModelRefSchema: z.ZodType<ModelRef> = z.object({
  providerId: ProviderIdSchema,
  runtimeId: RuntimeIdSchema,
  nativeModelId: z.string().min(1),
  effort: z.string().min(1).nullable(),
  speed: ModelSpeedSchema,
  displayName: z.string().optional(),
});

# 02 — Contratos de Protocolo, Migrações SQLite e Exemplos Concretos

- **Escopo:** Entregável #5 do planejamento integrado (`DP-C01`..`DP-C09`).
- **Invariante de numeração de migrações:** `001_init.sql`, `002_projects_recent.sql` e **`003_provider_contexts.sql`** já existem em `v0.1-r/stabilize` (`89e46c3`). A sequência proposta é **004 planos/sessões → 005 armazenamento → 006 catálogo → 007 continuidade**; feedback recebe migração aditiva posterior no próximo número livre. Confirmar sequência e dependências no checkout de implementação. Nenhuma migração foi aplicada nesta atualização documental.

**Revisão de produto:** prevalece o [registro 08](08-decisoes-aprovadas-e-recomendacao-personalizada.md). Schemas/SQL abaixo são propostas, não contratos de runtime já aprovados ou executados. A mudança de numeração não resolve por si só dependências ou integridade.

---

## 1. Contratos Propostos em `@hs/protocol`

### 1.1 Extensibilidade de Provedor (`packages/protocol/src/ids.ts` — evolução retrocompatível)
```ts
export const BUILTIN_PROVIDER_IDS = ['codex', 'antigravity', 'claude'] as const;
export type BuiltinProviderId = (typeof BUILTIN_PROVIDER_IDS)[number];

/** Slug validado para provedores oficiais e extensões futuras homologadas (DP-C08). */
export const ProviderSlugSchema = z.string().regex(/^[a-z][a-z0-9-]{1,31}$/);
export type ProviderSlug = z.infer<typeof ProviderSlugSchema>;

/** Mantido como alias retrocompatível durante transição de v0.2 -> v0.3. */
export const PROVIDER_IDS = BUILTIN_PROVIDER_IDS;
export type ProviderId = BuiltinProviderId | ProviderSlug;
```

### 1.2 Registro Operacional, Planos, Etapas e Tentativas (`packages/protocol/src/operational-plan.ts`)
```ts
export const PlanStepStatusSchema = z.enum([
  'pending',
  'in_progress',
  'verified_done',
  'claimed_done_unverified',
  'blocked',
  'skipped',
]);

export const PlanStepSchema = z.strictObject({
  id: z.string().min(1),
  planVersionId: z.string().min(1),
  seq: z.number().int().positive(),
  title: z.string().min(1).max(200),
  description: z.string().max(4000).nullable(),
  taskClass: TaskClassSchema.nullable(),
  workNature: z.enum([
    'investigation',
    'localized_change',
    'cross_module_contract',
    'architecture_migration',
    'independent_review',
    'verification_only',
  ]),
  status: PlanStepStatusSchema,
  dependsOnStepIds: z.array(z.string().min(1)),
  acceptanceRef: z.string().nullable(),
  evidenceRef: z.string().nullable(), // verification_run_id, sha ou artifact_id
  updatedAt: z.iso.datetime(),
});

export const AttemptStopReasonSchema = z.enum([
  'completed',
  'quota_exhausted',
  'quota_floor_reached',
  'user_cancelled',
  'transient_network_error',
  'auth_invalidated',
  'permission_denied',
  'tool_or_runtime_error',
  'process_crashed',
  'superseded_by_transfer',
]);

export const TaskAttemptSchema = z.strictObject({
  id: z.string().min(1),
  taskId: z.string().min(1),
  planVersionId: z.string().nullable(),
  stepId: z.string().nullable(),
  runId: z.string().min(1),
  sessionId: z.string().nullable(),
  parentAttemptId: z.string().nullable(),
  attemptIndex: z.number().int().positive(),
  fencingToken: z.number().int().positive(),
  providerId: ProviderSlugSchema,
  accountRef: z.string().nullable(),
  providerGeneration: z.number().int().positive().nullable(),
  requestedModel: z.string().min(1),
  effectiveModel: z.string().nullable(),
  effort: z.string().nullable(),
  permissionProfile: z.enum(['read-only', 'workspace-write']),
  status: z.enum(['running', 'stopping', 'stopped', 'failed', 'completed']),
  stopReason: AttemptStopReasonSchema.nullable(),
  stopProofKind: z.enum(['rpc_confirmed', 'process_exit', 'forced_kill_reconciled']).nullable(),
  stopProvenAt: z.iso.datetime().nullable(),
  priceSnapshotId: z.string().nullable(),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().nullable(),
});
```

### 1.3 Checkpoint Durável, Fila de Continuidade e Política (`packages/protocol/src/continuity.ts`)
```ts
export const ContinuityModeSchema = z.enum([
  'manual_pause',
  'wait_for_reset',
  'propose_transfer',
  'allow_preauthorized_read_transfer',
]);

export const ContinuityPolicySchema = z.strictObject({
  mode: ContinuityModeSchema.default('manual_pause'),
  resumeAction: z.enum(['notify_and_confirm', 'auto_resume_read_only']).default('notify_and_confirm'),
  waitQueueTtlHours: z.number().int().min(1).max(168).default(24),
  preauthorizedReadTargets: z
    .array(
      z.strictObject({
        providerId: ProviderSlugSchema,
        model: z.string().min(1),
        effort: z.string().min(1).default('medium'),
      }),
    )
    .default([]),
  requireConsentOnWriteTransfer: z.literal(true).default(true),
  revalidationJitterSec: z.tuple([z.number().int().min(1), z.number().int().max(60)]).default([5, 15]),
});

export const ArtifactPointerSchema = z.strictObject({
  artifactId: z.string().min(1),
  kind: z.enum(['git_diff', 'verify_log', 'raw_ndjson', 'decision_note', 'report_md', 'checkpoint_blob']),
  label: z.string().min(1).max(120),
  sha256: z.string().length(64),
  logicalBytes: z.number().int().nonnegative(),
  storageState: z.enum(['active', 'archived', 'expired_pointer']),
  expiredAt: z.iso.datetime().nullable(),
});

export const TaskCheckpointSchema = z.strictObject({
  id: z.string().min(1),
  schemaVersion: z.literal(2),
  taskId: z.string().min(1),
  planVersionId: z.string().nullable(),
  activeStepId: z.string().nullable(),
  sourceAttemptId: z.string().min(1),
  fencingToken: z.number().int().positive(),
  reason: AttemptStopReasonSchema,
  repoState: z.strictObject({
    worktreePath: z.string().min(1),
    branch: z.string().nullable(),
    baseSha: z.string().min(1),
    headSha: z.string().min(1),
    treeStateHash: z.string().min(1),
    changedFiles: z.array(z.string()),
    untrackedFiles: z.array(z.string()),
  }),
  toolEffectState: z.enum(['clean', 'unknown_requires_reconciliation', 'reconciled_by_user']),
  unknownToolCall: z
    .strictObject({
      toolName: z.string().min(1),
      callId: z.string().nullable(),
      startedAt: z.iso.datetime(),
      note: z.string().max(400),
    })
    .nullable(),
  summary: z.strictObject({
    objective: z.string().min(1).max(400),
    completedSteps: z.array(z.string().max(160)),
    pendingSteps: z.array(z.string().max(160)),
    bindingDecisions: z.array(z.string().max(240)),
    discardedHypotheses: z.array(z.string().max(240)),
    lastVerification: z
      .strictObject({
        verificationRunId: z.string().min(1),
        status: z.enum(['passed', 'failed', 'stale', 'error']),
        at: z.iso.datetime(),
      })
      .nullable(),
  }),
  artifactPointers: z.array(ArtifactPointerSchema),
  createdAt: z.iso.datetime(),
});
```

### 1.4 Catálogo Imutável, Perfis de Modelo e Semântica Financeira (`packages/protocol/src/catalog.ts`)
```ts
// Proposta v2: separa pesquisa, preferência pessoal e verificação.
export const ModelRecommendationSchema = z.strictObject({
  schemaVersion: z.literal(2),
  providerId: ProviderSlugSchema,
  model: z.string().min(1), // alvo efetivo/versão quando disponível
  effort: z.string().nullable(), // desconhecido não vira esforço fictício
  taskType: z.string().min(1),
  taskTaxonomyVersion: z.string().min(1),
  eligibility: z.enum(['eligible', 'blocked_billing', 'blocked_quota', 'blocked_context', 'blocked_access']),
  adequacyTier: z.enum(['recommended', 'viable', 'overkill', 'underpowered', 'unassessed']),
  basis: z.enum(['research_only', 'personalized', 'insufficient_evidence']),
  research: z.strictObject({
    profileVersion: z.string().nullable(),
    catalogSnapshotId: z.string().nullable(),
    evidenceIds: z.array(z.string()),
    comparability: z.enum(['supported', 'limited', 'unknown']),
    missingEvidenceReasons: z.array(z.string()),
  }),
  personal: z.strictObject({
    enabled: z.boolean(),
    profileVersion: z.string().nullable(),
    scope: z.enum(['user', 'project']),
    positiveCount: z.number().int().nonnegative(),
    negativeCount: z.number().int().nonnegative(),
    distinctContributionCount: z.number().int().nonnegative(),
    adjustmentApplied: z.boolean(),
    // Unidade/metodo do ajuste pertence à versão do algoritmo, não ao benchmark.
    adjustmentIndex: z.number().nullable(),
  }),
  verificationEvidenceIds: z.array(z.string()), // não são votos nem amostra pública
  algorithmVersion: z.string().min(1),
  routingPolicyVersion: z.string().min(1),
  rationaleKey: z.string().min(1),
  rationaleParams: z.record(z.string(), z.union([z.string(), z.number()])),
  warmChatTiebreakApplied: z.boolean(),
  asOf: z.iso.datetime(),
});

export const TaskFinancialBreakdownSchema = z.strictObject({
  observedTokens: z.strictObject({
    input: z.number().int().nonnegative(),
    cacheRead: z.number().int().nonnegative(),
    cacheWrite: z.number().int().nonnegative(),
    output: z.number().int().nonnegative(),
    reasoning: z.number().int().nonnegative().nullable(),
    includesSubagents: z.boolean(),
    subagentTokensSeparate: z.number().int().nonnegative().nullable(),
  }),
  apiReferenceEquivalent: z.strictObject({
    usd: z.number().nonnegative().nullable(),
    priceSnapshotId: z.string().nullable(),
    effectiveFrom: z.string().nullable(),
    checkedAt: z.iso.datetime().nullable(),
    labelKind: z.literal('api_reference_not_subscription_billing'),
  }),
  providerCreditsDelta: z.number().nullable(),
  actualBilledExtraUsd: z.number().nonnegative().nullable(), // somente evidência de cobrança; política não prova zero
  actualBilledExtraState: z.enum(['observed', 'unavailable', 'not_attributable']),
  overageAnomalyDetected: z.boolean(),
  subscriptionAllocationEstimateUsd: z.number().nonnegative().nullable(), // apenas se opt-in manual
  observedAccountQuotaDelta: z.strictObject({
    window5hDeltaPct: z.number().nullable(),
    window7dDeltaPct: z.number().nullable(),
    confidence: z.enum(['observed_clean', 'weak_concurrent_session', 'unavailable']),
  }),
});
```

### 1.5 Armazenamento, Retenção e Onboarding (`packages/protocol/src/storage.ts` e `onboarding.ts`)
```ts
export const StorageClassSchema = z.enum([
  'sqlite_main_and_wal',
  'raw_ndjson_stream',
  'verification_and_script_logs',
  'handoff_and_checkpoint_blobs',
  'archived_bundles',
  'rebuildable_cache',
  'rebuildable_index',
  'app_perf_and_diagnostics',
  'unindexed_other',
]);

export const ProtectionReasonSchema = z.enum([
  'active_task',
  'pending_handoff_or_queue',
  'open_session',
  'active_architectural_decision',
  'recent_review_or_report',
  'pinned_by_user',
]);

export const ProviderReadinessSchema = z.enum([
  'not_installed',
  'installed_unauthenticated',
  'authenticating',
  'connected_unverified',
  'ready_read_only',
  'ready_write',
  'degraded',
  'blocked',
]);
```

### 1.6 Novos Métodos JSON-RPC Previstos (Aditivos sobre `packages/core/src/rpc/methods.ts`)
- **Registro & Projeções:** `plans.createVersion`, `plans.getActive`, `plans.updateStepStatus`, `tasks.attempts.list`, `tasks.checkpoints.list`, `tasks.checkpoints.get`, `chat.ask` *(enriquecido com novas intenções determinísticas de plano/pausa/armazenamento)*.
- **Continuidade & Fila:** `continuity.queue.list`, `continuity.queue.enqueue`, `continuity.queue.cancel`, `continuity.queue.revalidateNow`, `continuity.transfer.preview`, `continuity.transfer.execute`, `tasks.reconcile.inspect`, `tasks.reconcile.resolve`.
- **Recomendação & Catálogo:** `catalog.status`, `catalog.snapshots.list`, `catalog.sync.check`, `catalog.snapshot.rollback`, `routing.recommend`, `insights.financialSummary`.
- **Onboarding & Provedores:** `providers.registry.list`, `providers.readiness.list`, `providers.onboarding.start`, `providers.onboarding.cancel`, `providers.onboarding.verify`.
- **Armazenamento & Retenção:** `storage.audit`, `storage.policy.get`, `storage.policy.set`, `storage.pin.set`, `storage.archive.preview`, `storage.archive.execute`, `storage.restore`, `storage.pruneRebuildable`, `storage.sqlite.maintenancePreview`, `storage.sqlite.maintenanceRun`.

---

## 2. Migrações SQLite Propostas (`004` a `007`)

> **Regra de compatibilidade:** todas as migrações são aditivas, rodam dentro de `handle.transaction(...)`, preservam `001`–`003` intactas e evitam `ALTER TABLE` destrutivo.

### 2.1 `004_operational_plan_and_sessions.sql`
```sql
-- Sessoes reais (ADR-0018, movida de 003 porque 003 ja e 003_provider_contexts.sql)
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  task_id TEXT REFERENCES tasks(id),
  provider TEXT NOT NULL,
  runtime_id TEXT NOT NULL,
  native_session_ref TEXT,
  account_ref TEXT,
  provider_generation INTEGER,
  model TEXT NOT NULL,
  effort TEXT,
  permission_profile TEXT NOT NULL CHECK (permission_profile IN ('read-only', 'workspace-write')),
  worktree_path TEXT,
  status TEXT NOT NULL CHECK (status IN ('starting','active','idle','paused','closing','closed','error')),
  context_used_tokens INTEGER,
  context_max_tokens INTEGER,
  warmth_state TEXT NOT NULL DEFAULT 'unknown',
  warmth_expires_at TEXT,
  created_at TEXT NOT NULL,
  last_activity_at TEXT NOT NULL,
  closed_at TEXT
);
CREATE INDEX idx_sessions_project_status ON sessions (project_id, status, last_activity_at DESC);

-- Extensoes aditivas em tasks e quota_snapshots
ALTER TABLE tasks ADD COLUMN current_fencing_token INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN active_plan_version_id TEXT;
ALTER TABLE tasks ADD COLUMN active_checkpoint_id TEXT;
ALTER TABLE tasks ADD COLUMN continuity_policy_override_json TEXT;

ALTER TABLE quota_snapshots ADD COLUMN account_ref TEXT;
ALTER TABLE quota_snapshots ADD COLUMN provider_generation INTEGER;
CREATE INDEX idx_quota_provider_account ON quota_snapshots (provider, account_ref, bucket, quota_window, read_at DESC);

-- Planos versionados e etapas verificaveis (DP-C02 / ADR-0025)
CREATE TABLE plan_versions (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id),
  version INTEGER NOT NULL,
  title TEXT NOT NULL,
  goal TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('user','agent_proposal_approved','spec_import')),
  created_at TEXT NOT NULL,
  UNIQUE (task_id, version)
);

CREATE TABLE plan_steps (
  id TEXT PRIMARY KEY,
  plan_version_id TEXT NOT NULL REFERENCES plan_versions(id),
  seq INTEGER NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  task_class TEXT,
  work_nature TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN (
    'pending','in_progress','verified_done','claimed_done_unverified','blocked','skipped'
  )),
  depends_on_json TEXT NOT NULL DEFAULT '[]',
  acceptance_ref TEXT,
  evidence_ref TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (plan_version_id, seq)
);

-- Tentativas com linhagem e fencing token
CREATE TABLE task_attempts (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id),
  plan_version_id TEXT REFERENCES plan_versions(id),
  step_id TEXT REFERENCES plan_steps(id),
  run_id TEXT NOT NULL REFERENCES runs(id),
  session_id TEXT REFERENCES sessions(id),
  parent_attempt_id TEXT REFERENCES task_attempts(id),
  attempt_index INTEGER NOT NULL,
  fencing_token INTEGER NOT NULL,
  provider TEXT NOT NULL,
  account_ref TEXT,
  provider_generation INTEGER,
  requested_model TEXT NOT NULL,
  effective_model TEXT,
  effort TEXT,
  permission_profile TEXT NOT NULL CHECK (permission_profile IN ('read-only','workspace-write')),
  status TEXT NOT NULL CHECK (status IN ('running','stopping','stopped','failed','completed')),
  stop_reason TEXT,
  stop_proof_kind TEXT,
  stop_proven_at TEXT,
  price_snapshot_id TEXT,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  UNIQUE (task_id, attempt_index)
);
CREATE INDEX idx_task_attempts_task ON task_attempts (task_id, attempt_index DESC);

-- Registro de consultas Zero-Cota (fecha lacuna insights.operations.zeroCotaAnswers)
CREATE TABLE zero_cota_queries (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id),
  intent TEXT NOT NULL,
  locale TEXT NOT NULL,
  answered_deterministically INTEGER NOT NULL CHECK (answered_deterministically IN (0, 1)),
  wall_ms INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_zero_cota_created ON zero_cota_queries (created_at DESC);
```

### 2.2 `005_storage_artifacts_and_retention.sql`
```sql
CREATE TABLE storage_artifacts (
  artifact_id TEXT PRIMARY KEY,
  storage_class TEXT NOT NULL CHECK (storage_class IN (
    'sqlite_main_and_wal','raw_ndjson_stream','verification_and_script_logs',
    'handoff_and_checkpoint_blobs','archived_bundles','rebuildable_cache',
    'rebuildable_index','app_perf_and_diagnostics','unindexed_other'
  )),
  owner_scope TEXT NOT NULL CHECK (owner_scope IN ('project','shared_global')),
  project_id TEXT REFERENCES projects(id),
  session_id TEXT REFERENCES sessions(id),
  task_id TEXT REFERENCES tasks(id),
  rel_path TEXT NOT NULL UNIQUE,
  archive_rel_path TEXT,
  physical_bytes INTEGER NOT NULL CHECK (physical_bytes >= 0),
  logical_bytes INTEGER NOT NULL CHECK (logical_bytes >= 0),
  sha256 TEXT NOT NULL,
  storage_state TEXT NOT NULL CHECK (storage_state IN (
    'active','archiving','archived','restoring','expiring','expired_pointer','deleted'
  )),
  pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
  created_at TEXT NOT NULL,
  last_accessed_at TEXT NOT NULL,
  archived_at TEXT,
  expired_at TEXT,
  expired_reason TEXT,
  last_retention_op_id TEXT,
  CHECK (owner_scope = 'shared_global' OR project_id IS NOT NULL)
);
CREATE INDEX idx_artifacts_owner_state ON storage_artifacts (owner_scope, project_id, storage_state, storage_class);

-- Grafo explicito de protecao (evita apagamento/arquivamento por idade cega)
CREATE TABLE artifact_references (
  artifact_id TEXT NOT NULL REFERENCES storage_artifacts(artifact_id),
  ref_kind TEXT NOT NULL CHECK (ref_kind IN (
    'active_task','pending_handoff_or_queue','open_session',
    'active_architectural_decision','recent_review_or_report','pinned_by_user'
  )),
  ref_entity_id TEXT NOT NULL,
  ref_project_id TEXT REFERENCES projects(id),
  created_at TEXT NOT NULL,
  released_at TEXT,
  PRIMARY KEY (artifact_id, ref_kind, ref_entity_id)
);
CREATE INDEX idx_artifact_refs_active ON artifact_references (artifact_id) WHERE released_at IS NULL;

-- Politicas e orcamentos por escopo (global ou por projeto)
CREATE TABLE retention_policies (
  scope_key TEXT PRIMARY KEY, -- 'global' ou 'project:<project_id>'
  policy_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Journal crash-safe para arquivamento, restauracao e expiracao
CREATE TABLE retention_operations (
  op_id TEXT PRIMARY KEY,
  op_kind TEXT NOT NULL CHECK (op_kind IN ('archive','restore','expire','prune_rebuildable','sqlite_maintenance')),
  scope_key TEXT NOT NULL,
  trigger_kind TEXT NOT NULL CHECK (trigger_kind IN ('user_confirmed','explicit_policy')),
  status TEXT NOT NULL CHECK (status IN ('planned','running','completed','rolled_back','partial_failed')),
  planned_bytes INTEGER NOT NULL DEFAULT 0,
  reclaimed_bytes INTEGER NOT NULL DEFAULT 0,
  skipped_protected_count INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL,
  ended_at TEXT
);

CREATE TABLE retention_operation_items (
  op_id TEXT NOT NULL REFERENCES retention_operations(op_id),
  artifact_id TEXT NOT NULL REFERENCES storage_artifacts(artifact_id),
  from_state TEXT NOT NULL,
  to_state TEXT NOT NULL,
  item_status TEXT NOT NULL CHECK (item_status IN (
    'pending','temp_written','committed','skipped_now_protected','rolled_back','failed'
  )),
  temp_path TEXT,
  target_path TEXT,
  expected_sha256 TEXT NOT NULL,
  bytes_before INTEGER NOT NULL,
  bytes_after INTEGER,
  error_detail TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (op_id, artifact_id)
);
```

---

### 2.3 `006_catalog_snapshots_and_profiles.sql` — pesquisa pública e feedback separado

O DDL resumido abaixo preserva a primeira proposta estrutural e não substitui os contratos do [registro 08 §5](08-decisoes-aprovadas-e-recomendacao-personalizada.md#5-contratos-e-persistência-a-planejar). C1a deve acrescentar `taskType` com taxonomia própria (separado de `task_class/work_nature`) e representar esforço desconhecido sem inventar esforço; rever a chave de unicidade ao admitir valor ausente. C1a/C1b devem completar a integridade entre os registros, sem guardar votos em snapshots públicos:

| Entidade proposta | Persistência e invariantes |
|---|---|
| `benchmark_evidence` | Imutável por snapshot/ID; fonte, benchmark/versão, categoria, métrica/valor/unidade/direção, modelo/configuração/esforço, datas, amostra e limitações. Campos não publicados permanecem ausentes. |
| `task_research_profiles` / `catalog_model_profiles` | Mapeamento explícito por tipo de tarefa e versão da taxonomia/método; referências verificadas às evidências. Sem média automática entre escalas incompatíveis. |
| `personal_preference_profiles` | Identidade local de usuário, escopo opcional de projeto, habilitação, versão/generation de reset. Sem credenciais do provedor. |
| `task_feedback` e revisões | Modelo/harness/esforço efetivos, tarefa/contribuição/entrega/tentativa, tipo/taxonomia, voto/motivo, escopo e revisão. Uma linha ativa por perfil+tarefa+contribuição lógica; idempotência e concorrência. Voto de fluxo sem atribuição não entra em score de modelo. |
| `recommendation_decisions` | Snapshot dos motivos, catálogo, perfil pessoal/contagens aplicadas, algoritmo, política e asOf usados; separado do agregado atual. |

A migração pública proposta `006` prepara catálogo e pesquisa; feedback usa migração aditiva no próximo número livre em C1b. Verificar ordem real: não criar dependência futura sem teste de banco novo, upgrade e rollback aplicável. Dados legados não geram votos fictícios. Remoção/reset deve invalidar agregados e impedir replay antigo; não reaplicar uma preferência removida a partir de decisões históricas.

`ModelRecommendationSchema` substitui o único `confidence/sampleSize` da proposta anterior. Ao faltar pesquisa, `basis='insufficient_evidence'`; o histórico pessoal pode ser mostrado separadamente sem inventar baseline. `adjustmentIndex` é um índice interno com método/unidade versionados, nunca a pontuação publicada. Autorização de feedback depende de identidade/canal confiável do usuário e não de um campo autodeclarado pelo chamador; sessões de agentes/bridge não recebem essa permissão.

```sql
CREATE TABLE catalog_snapshots (
  snapshot_id TEXT PRIMARY KEY,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('bundled_seed','official_sync','user_imported')),
  effective_from TEXT NOT NULL,
  checked_at TEXT NOT NULL,
  content_sha256 TEXT NOT NULL,
  sources_json TEXT NOT NULL,
  diff_summary_json TEXT,
  status TEXT NOT NULL CHECK (status IN ('active','superseded','rolled_back','failed_validation')),
  created_at TEXT NOT NULL
);
-- Garante no maximo um snapshot ativo por vez
CREATE UNIQUE INDEX idx_catalog_single_active
  ON catalog_snapshots (status) WHERE status = 'active';

-- Tarifas IMUTAVEIS por snapshot_id (elimina bug de sobrescrita de PricingRepo.upsertRates)
CREATE TABLE catalog_price_rates (
  snapshot_id TEXT NOT NULL REFERENCES catalog_snapshots(snapshot_id),
  provider TEXT NOT NULL,
  native_model_id TEXT NOT NULL,
  context_tier TEXT NOT NULL,
  tier_max_tokens INTEGER,
  op_type TEXT NOT NULL,
  unit TEXT NOT NULL CHECK (unit IN ('usd_per_mtok','credits_per_mtok')),
  price REAL NOT NULL CHECK (price >= 0),
  source_url TEXT NOT NULL,
  PRIMARY KEY (snapshot_id, provider, native_model_id, context_tier, op_type, unit)
);

-- Perfis publicos pesquisados de adequacao (DP-C04); votos ficam separados
CREATE TABLE catalog_model_profiles (
  snapshot_id TEXT NOT NULL REFERENCES catalog_snapshots(snapshot_id),
  profile_version TEXT NOT NULL,
  taxonomy_version TEXT NOT NULL,
  ranking_method_version TEXT NOT NULL,
  benchmark_evidence_ids_json TEXT NOT NULL,
  comparability TEXT NOT NULL CHECK (comparability IN ('supported','limited','unknown')),
  provider TEXT NOT NULL,
  native_model_id TEXT NOT NULL,
  effort TEXT NOT NULL,
  task_class TEXT NOT NULL,
  work_nature TEXT NOT NULL,
  adequacy_tier TEXT NOT NULL CHECK (adequacy_tier IN ('recommended','viable','overkill','underpowered','unassessed')),
  bucket_name TEXT NOT NULL,
  required_windows_json TEXT NOT NULL,
  rationale_key TEXT NOT NULL,
  PRIMARY KEY (snapshot_id, provider, native_model_id, effort, task_class, work_nature)
);

CREATE TABLE catalog_sync_runs (
  id TEXT PRIMARY KEY,
  trigger_kind TEXT NOT NULL CHECK (trigger_kind IN ('manual','scheduled')),
  status TEXT NOT NULL CHECK (status IN ('no_change','updated','failed_network','failed_validation','offline_skipped')),
  produced_snapshot_id TEXT REFERENCES catalog_snapshots(snapshot_id),
  error_code TEXT,
  error_detail TEXT,
  started_at TEXT NOT NULL,
  ended_at TEXT NOT NULL
);

-- Vinculo historico imutavel no ledger de tokens
ALTER TABLE token_ledger ADD COLUMN attempt_id TEXT;
ALTER TABLE token_ledger ADD COLUMN price_snapshot_id TEXT;
CREATE INDEX idx_token_ledger_attempt ON token_ledger (attempt_id);
```


### 2.4 `007_continuity_queue_and_checkpoints.sql`
```sql
CREATE TABLE task_checkpoints (
  id TEXT PRIMARY KEY,
  schema_version INTEGER NOT NULL DEFAULT 2,
  task_id TEXT NOT NULL REFERENCES tasks(id),
  plan_version_id TEXT REFERENCES plan_versions(id),
  active_step_id TEXT REFERENCES plan_steps(id),
  source_attempt_id TEXT NOT NULL REFERENCES task_attempts(id),
  fencing_token INTEGER NOT NULL,
  reason TEXT NOT NULL,
  worktree_path TEXT NOT NULL,
  base_sha TEXT NOT NULL,
  head_sha TEXT NOT NULL,
  tree_state_hash TEXT NOT NULL,
  tool_effect_state TEXT NOT NULL CHECK (
    tool_effect_state IN ('clean','unknown_requires_reconciliation','reconciled_by_user')
  ),
  checkpoint_json TEXT NOT NULL,
  capsule_v2_json TEXT NOT NULL,
  capsule_char_count INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_checkpoints_task ON task_checkpoints (task_id, created_at DESC);

CREATE TABLE continuity_queue (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id),
  checkpoint_id TEXT NOT NULL REFERENCES task_checkpoints(id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  target_provider TEXT NOT NULL,
  expected_account_ref TEXT NOT NULL,
  expected_generation INTEGER NOT NULL,
  target_bucket TEXT NOT NULL,
  required_windows_json TEXT NOT NULL,
  resume_action TEXT NOT NULL CHECK (resume_action IN ('notify_and_confirm','auto_resume_read_only')),
  status TEXT NOT NULL CHECK (status IN (
    'waiting','revalidating','ready_to_confirm','dispatched',
    'blocked_account_changed','blocked_policy','expired_needs_review','cancelled'
  )),
  cancel_requested INTEGER NOT NULL DEFAULT 0,
  earliest_revalidate_at TEXT NOT NULL,
  last_revalidated_at TEXT,
  blocked_window TEXT,
  blocked_reason TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_continuity_queue_due ON continuity_queue (status, earliest_revalidate_at ASC);

CREATE TABLE transfer_records (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id),
  checkpoint_id TEXT NOT NULL REFERENCES task_checkpoints(id),
  from_attempt_id TEXT NOT NULL REFERENCES task_attempts(id),
  to_attempt_id TEXT REFERENCES task_attempts(id),
  from_provider TEXT NOT NULL,
  to_provider TEXT NOT NULL,
  to_model TEXT NOT NULL,
  to_effort TEXT,
  permission_profile TEXT NOT NULL CHECK (permission_profile IN ('read-only','workspace-write')),
  authorization_mode TEXT NOT NULL CHECK (
    authorization_mode IN ('explicit_user_confirm','preauthorized_read_only_policy')
  ),
  status TEXT NOT NULL CHECK (status IN ('proposed','approved','launched','aborted','rejected')),
  abort_reason TEXT,
  created_at TEXT NOT NULL,
  launched_at TEXT
);

-- Fencing token explicito em worktree_locks para v0.3 single-writer
ALTER TABLE worktree_locks ADD COLUMN fencing_token INTEGER NOT NULL DEFAULT 1;
```


## 3. Reconciliação: `TaskCheckpoint` Completo × `HandoffCapsule v1` (2.500 chars) → `HandoffCapsule v2`

| Aspecto | `HandoffCapsule v1` (Plano v2/v3) | `TaskCheckpoint` (Durável no SQLite) | `HandoffCapsule v2` (Enviada ao Sucessor) |
|---|---|---|---|
| **Tamanho** | ≤ 2.500 chars rígidos | Sem teto artificial no resumo estruturado; corpos pesados ficam em `storage_artifacts` | **≤ 2.500 chars padrão** (configurável até 4.000 chars por projeto se desejado) |
| **Propósito** | Passagem enxuta de contexto | Verdade durável completa para retomada, auditoria e reconstrução | Ponto de entrada econômico em contexto + mapa de ponteiros verificados |
| **Evidências extensas** | Não cabiam no limite | Referenciadas por `artifact_id` + `sha256` | Listadas como ponteiros compactos (`id`, tipo, tamanho, estado); agente lê sob demanda via **`hs_artifact_fetch`** no `harness-bridge` |
| **Segurança de acesso** | — | Governado pelo `harness-core` | `hs_artifact_fetch(taskId, checkpointId, artifactId, byteRange)` valida que o `artifactId` pertence ao `checkpointId` daquela tarefa, recusa path traversal, recusa fora do projeto e retorna aviso explícito se o artefato estiver `archived` (oferece resumo/restaurar) ou `expired_pointer`. |

---

## 4. Exemplos Concretos de Ponta a Ponta

### 4.1 Exemplo A — Interrupção no Meio de uma `tool_call` com Efeito Desconhecido
Cenário: numa tarefa futura de escrita (`v0.3`), o CLI cai enquanto executa `apply_patch` em `packages/core/src/routing/decision.ts`. O processo filho morre sem emitir `tool_result`.

```json
{
  "id": "chk_01JFK9A1M7X9T2Q8P4V6W0YZ1A",
  "schemaVersion": 2,
  "taskId": "tsk_01JFK8Z0000000000000000001",
  "activeStepId": "step_01JFK8Z100000000000000002",
  "sourceAttemptId": "att_01JFK8Z900000000000000001",
  "fencingToken": 3,
  "reason": "process_crashed",
  "repoState": {
    "worktreePath": "C:/Users/PrgLu/Projetos/Harness-Studio-wt-tsk01",
    "branch": "task/routing-3p-bucket",
    "baseSha": "89e46c3aef01708150c56722621a855198d90551",
    "headSha": "89e46c3aef01708150c56722621a855198d90551",
    "treeStateHash": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    "changedFiles": ["packages/core/src/routing/decision.ts"],
    "untrackedFiles": []
  },
  "toolEffectState": "unknown_requires_reconciliation",
  "unknownToolCall": {
    "toolName": "fileChange",
    "callId": "call_9941",
    "startedAt": "2026-12-09T15:10:02Z",
    "note": "Processo encerrado sem tool_result; tree_state_hash divergiu em 1 arquivo."
  },
  "artifactPointers": [
    {
      "artifactId": "art_01JFK9A2DIFF00000000000001",
      "kind": "git_diff",
      "label": "Diff real capturado apos parada do predecessor",
      "sha256": "7b2f8d4e91a0c3b6d5e8f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2",
      "logicalBytes": 1842,
      "storageState": "active",
      "expiredAt": null
    }
  ],
  "createdAt": "2026-12-09T15:10:05Z"
}
```
**Ação do core:** a tarefa entra em `reconciliation_required`, **não** transfere nem retoma automaticamente, mostra o diff real na UI com 3 ações explícitas: *(1) Aceitar alterações e gerar checkpoint limpo*, *(2) Reverter arquivo no worktree e retomar etapa*, *(3) Cancelar tarefa*.

### 4.2 Exemplo B — Transferência Antigravity (`gemini:5h` esgotado) → Codex (`read-only`, v0.2)
Cenário: usuário analisa regressão de roteamento no Antigravity (`gemini-4-neon`, `read-only`). Na etapa 2 de 3, `agy` retorna erro de cota e `/usage` confirma `gemini:5h = 0%` (reset em 2h14m), `gemini:7d = 61%`. Política do projeto: `propose_transfer`.

1. **Parada provada:** ACP `session/cancel` retorna `cancelled` em 34 ms → `stopProofKind: "rpc_confirmed"`.
2. **Checkpoint criado:** `toolEffectState: "clean"` (read-only), `artifactPointers` inclui o log da investigação da etapa 1 (`art_...`).
3. **Candidato escolhido por `decideRoute`:** `codex` (`gpt-6.1-terra`, `high`), elegível (`codex:5h = 84%`, `codex:7d = 91%`), `allow_additional_billing=false` verificado, `permissionProfile = 'read-only'`.
4. **Prévia exibida ao usuário:** mostra destino (`Codex · gpt-6.1-terra high`), motivo (`Antigravity gemini:5h esgotado; reset 17:30`), escopo (`somente leitura`), e prévia da **`HandoffCapsule v2`** (1.180 chars):

```markdown
# HandoffCapsule v2 (task=tsk_01JFK8Z1, checkpoint=chk_01JFK9B5, mode=read-only)
- Repo: Harness Studio @ 89e46c3 (tree limpo)
- Objetivo: Auditar resolucao de bucket 3p em packages/core/src/routing/decision.ts
- Concluido (verificado):
  1. [verified_done] Mapear todos os buckets retornados por AntigravityQuotaReader (gemini:5h, gemini:7d, 3p:5h, 3p:7d).
- Pendente:
  2. [in_progress] Propor contrato de mapeamento modelo -> (bucket, windows) sem quebrar Codex Pro (5h not_applicable).
  3. [pending] Listar testes unitarios de regressao para decision.test.ts.
- Decisoes vinculantes:
  - ADR-0024: nao relaxar fail-closed de ProviderContext.
  - Manter fallback explicito quando bucket nao observado.
- Hipoteses descartadas:
  - Assumir bucket=providerId (falha para Antigravity 3p e modelos parceiros).
- Artefatos recuperaveis via hs_artifact_fetch:
  - art_01JFK9B1 | decision_note | 3.4 KB | active | sha256:9a4c...e1f0
```
5. Usuário clica **"Aprovar e continuar no Codex"** → core revalida `ProviderContext` + cota do Codex no instante do lançamento, incrementa `fencing_token`, grava `transfer_records(status='launched')` e inicia `att_2` sem perder nem duplicar tokens de `att_1`.

### 4.3 Exemplo C — Arquivamento de Fase Concluída Preservando Decisão Ainda Referenciada
Cenário: Fase `v0.1-R` foi encerrada há 21 dias e o usuário roda `storage.archive.preview` com limite de 14 dias para NDJSON de tarefas encerradas.
- `art_raw_01` (NDJSON bruto de sessão encerrada, 18 MB): sem referências ativas → **elegível para `archived`** (`18 MB → 1.9 MB gzip`, restaurável em 1 clique).
- `art_dec_02` (nota/evidência de ADR-0024 referenciada em `artifact_references` com `ref_kind = 'active_architectural_decision'`, `released_at = NULL`, 24 KB): **protegido** → aparece na prévia com badge *"Protegido: decisão arquitetural ativa (ADR-0024)"* e não é movido.

### 4.4 Exemplo D — Consulta a Ponteiro Expirado (`expired_pointer`)
Cenário: após 90 dias, o usuário ativou explicitamente expiração de NDJSON arquivado sem proteção e confirmou a execução. Posteriormente, um agente chama `hs_artifact_fetch` ou o usuário clica no link do log bruto no relatório antigo:
```json
{
  "artifactId": "art_raw_01",
  "storageState": "expired_pointer",
  "available": false,
  "messageCode": "artifact_body_expired",
  "summary": "Corpo bruto expirado em 2027-03-10 conforme politica explicita de retencao (op_id=retop_01...).",
  "preservedMetadata": {
    "sha256": "4f9d2c...88a1",
    "logicalBytesBefore": 18874368,
    "relatedVerificationRunId": "ver_01JFK002",
    "relatedReportPreserved": true
  }
}
```
O relatório final, o SHA, os totais de tokens e o veredito de verificação continuam 100% intactos; o sistema informa com transparência que apenas o stream bruto expirou naquela data.

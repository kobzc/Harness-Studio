import type { DatabaseHandle } from '../sqlite.js';
import { AttestationsRepo } from './attestations.js';
import { CapabilitiesRepo } from './capabilities.js';
import { DraftsRepo } from './drafts.js';
import { EventsRepo } from './events.js';
import { FixtureRunsRepo } from './fixture-runs.js';
import { PricingRepo } from './pricing.js';
import { ProductRecordsRepo } from './product-records.js';
import { ProjectContextRepo } from './project-context.js';
import { ProjectsRepo, type RoutingPoliciesRepo } from './projects.js';
import { ProviderContextsRepo } from './provider-contexts.js';
import { QuotaRepo } from './quota.js';
import { ScriptsRepo } from './scripts.js';
import { SessionsRepo } from './sessions.js';
import { SettingsRepo } from './settings.js';
import { TaskPlansRepo } from './task-plans.js';
import { TasksRepo } from './tasks.js';
import { VerificationRepo } from './verification.js';

export * from './attestations.js';
export * from './capabilities.js';
export * from './drafts.js';
export * from './events.js';
export * from './pricing.js';
export * from './projects.js';
export * from './quota.js';
export * from './scripts.js';
export * from './settings.js';
export * from './tasks.js';
export * from './verification.js';

export interface Repositories {
  projects: ProjectsRepo;
  routingPolicies: RoutingPoliciesRepo;
  quota: QuotaRepo;
  pricing: PricingRepo;
  projectContext: ProjectContextRepo;
  productRecords: ProductRecordsRepo;
  verification: VerificationRepo;
  tasks: TasksRepo;
  taskPlans: TaskPlansRepo;
  settings: SettingsRepo;
  attestations: AttestationsRepo;
  events: EventsRepo;
  fixtureRuns: FixtureRunsRepo;
  capabilities: CapabilitiesRepo;
  providerContexts: ProviderContextsRepo;
  drafts: DraftsRepo;
  scripts: ScriptsRepo;
  sessions: SessionsRepo;
}

/** Instantiates all database repositories bound to a single `DatabaseHandle`. */
export function createRepositories(handle: DatabaseHandle): Repositories {
  const projects = new ProjectsRepo(handle);
  return {
    projects,
    routingPolicies: projects.routingPolicies,
    quota: new QuotaRepo(handle),
    pricing: new PricingRepo(handle),
    projectContext: new ProjectContextRepo(handle),
    productRecords: new ProductRecordsRepo(handle),
    verification: new VerificationRepo(handle),
    tasks: new TasksRepo(handle),
    taskPlans: new TaskPlansRepo(handle),
    settings: new SettingsRepo(handle),
    attestations: new AttestationsRepo(handle),
    events: new EventsRepo(handle),
    fixtureRuns: new FixtureRunsRepo(handle),
    capabilities: new CapabilitiesRepo(handle),
    providerContexts: new ProviderContextsRepo(handle),
    drafts: new DraftsRepo(handle),
    scripts: new ScriptsRepo(handle),
    sessions: new SessionsRepo(handle),
  };
}

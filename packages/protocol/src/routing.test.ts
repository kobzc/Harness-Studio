import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import yaml from 'yaml';
import { DEFAULT_POLICY_YAML, RoutingPolicySchema } from './index.js';
import {
  RoutingPolicySchema as DirectRoutingPolicySchema,
  DEFAULT_POLICY_YAML as ROUTING_DEFAULT_POLICY_YAML,
} from './routing.js';
import { DEFAULT_POLICY_YAML as defaults } from './routing-default.js';
import { activeCoordinator as coordinator, migrateRoutingPolicy as migrate } from './routing-v2.js';

test('DEFAULT_POLICY_YAML matches routing.default.yaml verbatim', () => {
  expect(ROUTING_DEFAULT_POLICY_YAML).toBe(DEFAULT_POLICY_YAML);
  expect(DirectRoutingPolicySchema).toBe(RoutingPolicySchema);
  const fileYaml = readFileSync(new URL('./routing.default.yaml', import.meta.url), 'utf8');
  expect(DEFAULT_POLICY_YAML.trim()).toBe(fileYaml.trim());
});

test('routing: default policy (D.5) parses; unknown provider rejected', () => {
  const p = RoutingPolicySchema.parse(yaml.parse(DEFAULT_POLICY_YAML));
  expect(p.classes['N2+'].codex).toHaveProperty('cross_module');
  expect(p.classes['N3+'].codex?.requires_justification).toBe(true);
  expect(p.classes.EXC.claude?.requires_confirmation).toBe(true);
  expect(p.orchestrator.mode).toBe('copilot');

  expect(() => RoutingPolicySchema.parse({ ...p, allowed_providers: ['codex', 'x'] })).toThrow();
  expect(() => RoutingPolicySchema.parse({ ...p, preference: ['codex', 'unknown'] })).toThrow();
  expect(() =>
    RoutingPolicySchema.parse({
      ...p,
      plans: { ...p.plans, unknown: 'codex:plus' },
    }),
  ).toThrow();
  expect(() =>
    RoutingPolicySchema.parse({
      ...p,
      plans: { ...p.plans, codex: 'codex:enterprise' },
    }),
  ).toThrow();
  expect(() =>
    RoutingPolicySchema.parse({
      ...p,
      orchestrator: { ...p.orchestrator, mode: 'autonomous' },
    }),
  ).toThrow();
});

test('routing: supports optional N1+ and single-route N2+ codex', () => {
  const base = RoutingPolicySchema.parse(yaml.parse(DEFAULT_POLICY_YAML));
  const updated = RoutingPolicySchema.parse({
    ...base,
    orchestrator: { ...base.orchestrator, mode: 'semi_autonomous' },
    classes: {
      ...base.classes,
      'N1+': {
        codex: { model: 'gpt-6.1-terra', effort: 'medium' },
      },
      'N2+': {
        ...base.classes['N2+'],
        codex: { model: 'gpt-6.2-sol', effort: 'medium' },
      },
    },
  });

  expect(updated.orchestrator.mode).toBe('semi_autonomous');
  expect(updated.classes['N1+']?.codex?.model).toBe('gpt-6.1-terra');
  expect(updated.classes['N2+'].codex).toEqual({ model: 'gpt-6.2-sol', effort: 'medium' });
});

test('coordination activates only the requested scope and retains inactive profiles', () => {
  const policy = migrate(RoutingPolicySchema.parse(yaml.parse(defaults)));
  const global = policy.orchestrator;
  policy.individual = { claude: { model: 'claude-sonnet-5-5', effort: 'low', mode: 'copilot' } };
  policy.coordination = 'none';
  expect(coordinator(policy, 'claude')).toBeUndefined();
  policy.coordination = 'individual';
  expect(coordinator(policy, 'claude')?.provider).toBe('claude');
  expect(coordinator(policy, 'codex')).toBeUndefined();
  policy.coordination = 'global';
  expect(coordinator(policy, 'claude')).toEqual(global);
  expect(policy.individual.claude?.model).toBe('claude-sonnet-5-5');
});

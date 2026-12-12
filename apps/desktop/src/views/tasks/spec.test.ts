import { expect, it } from 'vitest';
import { blank, compilePlan, parseSpec, renderSpec, validSteps } from './spec';

it('round trips partial drafts, multiline markdown and CRLF', () => {
  const draft = { ...blank, needs: 'A\n\n## B', steps: 'API\nUI' };
  expect(parseSpec(renderSpec(draft, (key) => key).replaceAll('\n', '\r\n'))).toEqual(draft);
  expect(parseSpec('# Unrelated')).toBeNull();
  expect(
    parseSpec(renderSpec({ ...draft, accept: '\n\n<!-- hs:name -->' }, (key) => key)),
  ).toBeNull();
  const plan = compilePlan(draft);
  expect(plan[1]?.dependencies).toEqual([plan[0]?.id]);
  expect(plan[1]?.state).toBe('pending');
  expect(validSteps({ ...draft, steps: 'x\n'.repeat(25) })).toBe(false);
});

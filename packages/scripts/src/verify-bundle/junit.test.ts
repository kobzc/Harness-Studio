import { describe, expect, it } from 'vitest';
import { mergeJunitTotals, parseJunitXml } from './junit.js';

describe('verify-bundle/junit', () => {
  it('parses <testsuite> with passed, failed, errored, and <skipped/> (self-closing and paired)', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="unit" tests="5" failures="1" errors="1" skipped="2">
  <testcase classname="auth.test.ts" name="logs in successfully" time="0.012" />
  <testcase name="rejects expired token" classname="auth.test.ts" time="0.005">
    <failure message="expected 401">AssertionError</failure>
  </testcase>
  <testcase classname="db.test.ts" name="connects to sqlite">
    <error message="boom">Error: boom</error>
  </testcase>
  <testcase classname="quota.test.ts" name="skips live probe">
    <skipped/>
  </testcase>
  <testcase classname='quota.test.ts' name='skips paid billing'>
    <skipped type="skipped" message="requires opt-in">Disabled in CI</skipped>
  </testcase>
</testsuite>`;

    const parsed = parseJunitXml(xml, 'unit');

    expect(parsed.totals).toEqual({
      tests: 5,
      failures: 1,
      errors: 1,
      skipped: 2,
    });
    expect(parsed.skipped).toEqual([
      { step: 'unit', name: 'quota.test.ts > skips live probe' },
      { step: 'unit', name: 'quota.test.ts > skips paid billing' },
    ]);
  });

  it('aggregates across multiple <testsuite> nodes inside <testsuites> and merges totals', () => {
    const xmlA = `<testsuites>
  <testsuite name="suite-a">
    <testcase classname="a.test.ts" name="passes" />
    <testcase classname="a.test.ts" name="pending feature"><skipped message="todo" /></testcase>
  </testsuite>
  <testsuite name="suite-b">
    <testcase name="standalone skipped"><skipped /></testcase>
    <testcase classname="b.test.ts" name="b.test.ts > already prefixed"><skipped /></testcase>
  </testsuite>
</testsuites>`;

    const xmlB = `<testsuite name="summary-only" tests="3" failures="1" errors="0" skipped="0" />`;

    const parsedA = parseJunitXml(xmlA, 'unit');
    const parsedB = parseJunitXml(xmlB, 'integration');

    expect(parsedA.totals).toEqual({ tests: 4, failures: 0, errors: 0, skipped: 3 });
    expect(parsedA.skipped).toEqual([
      { step: 'unit', name: 'a.test.ts > pending feature' },
      { step: 'unit', name: 'standalone skipped' },
      { step: 'unit', name: 'b.test.ts > already prefixed' },
    ]);

    expect(parsedB.totals).toEqual({ tests: 3, failures: 1, errors: 0, skipped: 0 });
    expect(parsedB.skipped).toEqual([]);

    expect(mergeJunitTotals(parsedA.totals, parsedB.totals)).toEqual({
      tests: 7,
      failures: 1,
      errors: 0,
      skipped: 3,
    });
  });

  it('decodes XML entities accurately without double-decoding and ignores comments/CDATA', () => {
    const xml = `\uFEFF<?xml version="1.0" encoding="utf-8"?>
<!-- <testcase name="ghost"><skipped/></testcase> -->
<testsuites>
  <testsuite name="entities">
    <testcase classname="parser&amp;xml" name="handles &lt;tag&gt; &quot;quoted&quot; &apos;single&apos; &amp;lt;literal&amp;gt; &#39;num&#x21;">
      <skipped />
    </testcase>
    <testcase classname="cdata.test.ts" name="logs xml snippet">
      <system-out><![CDATA[<testcase name="fake"><skipped/></testcase>]]></system-out>
    </testcase>
  </testsuite>
</testsuites>`;

    const parsed = parseJunitXml(xml, 'lint');

    expect(parsed.totals).toEqual({ tests: 2, failures: 0, errors: 0, skipped: 1 });
    expect(parsed.skipped).toEqual([
      {
        step: 'lint',
        name: `parser&xml > handles <tag> "quoted" 'single' &lt;literal&gt; 'num!`,
      },
    ]);
  });

  it('handles empty and malformed XML gracefully without throwing', () => {
    expect(parseJunitXml('', 'unit')).toEqual({
      skipped: [],
      totals: { tests: 0, failures: 0, errors: 0, skipped: 0 },
    });
    expect(parseJunitXml('   \n\t  ', 'unit')).toEqual({
      skipped: [],
      totals: { tests: 0, failures: 0, errors: 0, skipped: 0 },
    });
    expect(parseJunitXml('<not-valid-xml <<<<', 'unit')).toEqual({
      skipped: [],
      totals: { tests: 0, failures: 0, errors: 0, skipped: 0 },
    });
  });
});

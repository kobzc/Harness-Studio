export interface JunitSkippedCase {
  step: string;
  name: string;
}

export interface JunitTotals {
  tests: number;
  failures: number;
  errors: number;
  skipped: number;
}

export interface ParsedJunitReport {
  skipped: JunitSkippedCase[];
  totals: JunitTotals;
}

const XML_ENTITY_REGEX = /&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g;
const ATTR_REGEX = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const TAG_ATTRS_PATTERN = `(?:[^>"'/]|/(?!>)|"[^"]*"|'[^']*')*`;
const TESTSUITE_BLOCK_REGEX = new RegExp(
  `<testsuite\\b(${TAG_ATTRS_PATTERN})(?:\\/>|>([\\s\\S]*?)<\\/testsuite>)`,
  'gi',
);
const TESTCASE_REGEX = new RegExp(
  `<testcase\\b(${TAG_ATTRS_PATTERN})(?:\\/>|>([\\s\\S]*?)<\\/testcase>)`,
  'gi',
);
const SKIPPED_TAG_REGEX = /<skipped\b/i;
const FAILURE_TAG_REGEX = /<failure\b/i;
const ERROR_TAG_REGEX = /<error\b/i;

function decodeXmlEntities(input: string): string {
  return input.replace(XML_ENTITY_REGEX, (match, token: string) => {
    switch (token) {
      case 'amp':
        return '&';
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      default: {
        if (token.startsWith('#x') || token.startsWith('#X')) {
          const codePoint = Number.parseInt(token.slice(2), 16);
          return Number.isFinite(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff
            ? String.fromCodePoint(codePoint)
            : match;
        }
        if (token.startsWith('#')) {
          const codePoint = Number.parseInt(token.slice(1), 10);
          return Number.isFinite(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff
            ? String.fromCodePoint(codePoint)
            : match;
        }
        return match;
      }
    }
  });
}

function parseAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  ATTR_REGEX.lastIndex = 0;
  let match = ATTR_REGEX.exec(attrText);
  while (match !== null) {
    const key = match[1];
    const value = match[2] ?? match[3] ?? '';
    if (key !== undefined) {
      attrs[key.toLowerCase()] = decodeXmlEntities(value);
    }
    match = ATTR_REGEX.exec(attrText);
  }
  return attrs;
}

function parseCountAttr(attrs: Record<string, string>, key: string): number {
  const raw = attrs[key];
  if (raw === undefined) {
    return 0;
  }
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function stripXmlNonMarkup(xml: string): string {
  return xml
    .replace(/^\uFEFF/, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '')
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '');
}

function formatTestCaseName(classname: string | undefined, name: string | undefined): string {
  const cleanClass = classname?.trim() ?? '';
  const cleanName = name?.trim() ?? '';

  if (cleanClass.length > 0 && cleanName.length > 0) {
    if (cleanName.startsWith(cleanClass)) {
      return cleanName;
    }
    return `${cleanClass} > ${cleanName}`;
  }
  if (cleanName.length > 0) {
    return cleanName;
  }
  if (cleanClass.length > 0) {
    return cleanClass;
  }
  return '(unnamed testcase)';
}

function parseTestCasesInFragment(
  fragment: string,
  stepId: string,
  totals: JunitTotals,
  skipped: JunitSkippedCase[],
): number {
  let count = 0;
  TESTCASE_REGEX.lastIndex = 0;
  let match = TESTCASE_REGEX.exec(fragment);

  while (match !== null) {
    count += 1;
    totals.tests += 1;

    const attrText = match[1] ?? '';
    const innerBody = match[2] ?? '';
    const attrs = parseAttributes(attrText);

    if (innerBody.length > 0) {
      if (SKIPPED_TAG_REGEX.test(innerBody)) {
        totals.skipped += 1;
        skipped.push({
          step: stepId,
          name: formatTestCaseName(attrs.classname, attrs.name),
        });
      }
      if (FAILURE_TAG_REGEX.test(innerBody)) {
        totals.failures += 1;
      }
      if (ERROR_TAG_REGEX.test(innerBody)) {
        totals.errors += 1;
      }
    }

    match = TESTCASE_REGEX.exec(fragment);
  }

  return count;
}

/** Merges two `JunitTotals` records by summing each counter. */
export function mergeJunitTotals(a: JunitTotals, b: JunitTotals): JunitTotals {
  return {
    tests: a.tests + b.tests,
    failures: a.failures + b.failures,
    errors: a.errors + b.errors,
    skipped: a.skipped + b.skipped,
  };
}

/**
 * Parses a JUnit XML report string into skipped testcases (tagged with `stepId`)
 * and aggregated totals (`tests`, `failures`, `errors`, `skipped`).
 */
export function parseJunitXml(xml: string, stepId: string): ParsedJunitReport {
  const totals: JunitTotals = {
    tests: 0,
    failures: 0,
    errors: 0,
    skipped: 0,
  };
  const skipped: JunitSkippedCase[] = [];

  if (xml.trim().length === 0) {
    return { skipped, totals };
  }

  const cleaned = stripXmlNonMarkup(xml);
  let foundSuites = false;

  TESTSUITE_BLOCK_REGEX.lastIndex = 0;
  let suiteMatch = TESTSUITE_BLOCK_REGEX.exec(cleaned);
  while (suiteMatch !== null) {
    foundSuites = true;
    const suiteAttrText = suiteMatch[1] ?? '';
    const suiteBody = suiteMatch[2] ?? '';

    const caseCount =
      suiteBody.length > 0 ? parseTestCasesInFragment(suiteBody, stepId, totals, skipped) : 0;

    if (caseCount === 0) {
      const attrs = parseAttributes(suiteAttrText);
      totals.tests += parseCountAttr(attrs, 'tests');
      totals.failures += parseCountAttr(attrs, 'failures');
      totals.errors += parseCountAttr(attrs, 'errors');
      totals.skipped +=
        attrs.skipped !== undefined
          ? parseCountAttr(attrs, 'skipped')
          : parseCountAttr(attrs, 'disabled');
    }

    suiteMatch = TESTSUITE_BLOCK_REGEX.exec(cleaned);
  }

  if (!foundSuites) {
    parseTestCasesInFragment(cleaned, stepId, totals, skipped);
  }

  return { skipped, totals };
}

import { prompts } from '../../prisma/seed';

/**
 * `detail-extraction-plan` moved here from opuspopuli's
 * `DetailCrawlerService.deriveExtractionPlan` (opuspopuli#1644). The move must
 * not change one byte of what the model is sent, so this spec keeps the
 * crawler's inline builder, VERBATIM, as the legacy reference, and renders the
 * seeded templates the way `@opuspopuli/prompt-client`'s
 * `composeDetailExtractionPlan` does:
 *
 *   - fields template `detail-extraction-plan-fields-<dataType>`, falling back
 *     to `detail-extraction-plan-fields-default`
 *   - one regex pass over `{{UPPER_SNAKE}}` placeholders (no re-expansion), so
 *     placeholder syntax inside the page's HTML stays literal
 *
 * If either side changes, the matching side here must change with it, and
 * the diff is the review: a deliberate prompt revision bumps `version`.
 */

interface LegacySource {
  dataType: string;
  contentGoal: string;
}

// ---- legacy reference: copied from detail-crawler.service.ts at 6baa9a8d ----
function legacyPrompt(source: LegacySource, truncated: string): string {
  const fieldGuide = legacyDetailFieldGuide(source.dataType);

  return `You are a civic data extraction specialist. Given a detail page from a government website, create a CSS-selector extraction plan.

## Source Data Type
${source.dataType}

## Content Goal
${source.contentGoal}

## Available Fields
${fieldGuide}

## HTML
${truncated}

## Instructions
Return a JSON object mapping field names to CSS selectors. Each selector should target the specific element containing that field's content.

For nested fields like contactInfo, use dot notation: "contactInfo.phone", "contactInfo.address", "contactInfo.website".

Only include fields where the page actually contains that content. Prefer specific CSS classes/IDs over generic tag selectors.

Respond with ONLY valid JSON, no explanation. Example:
{"bio": ".member-bio", "contactInfo.phone": ".phone-number", "contactInfo.website": "a.website-link"}`;
}

/**
 * Field guide per data type to help the AI identify relevant content.
 */
function legacyDetailFieldGuide(dataType: string): string {
  switch (dataType) {
    case 'representatives':
      return `- bio: Biography or "about" paragraph for the representative
- contactInfo.phone: Phone number (Capitol or district office)
- contactInfo.address: Office address (Capitol or district)
- contactInfo.website: Official website URL
- contactInfo.email: Email address
- committees: Committee memberships and roles`;
    case 'propositions':
      return `- fullText: Full text of the bill or measure
- summary: Brief description or summary`;
    case 'meetings':
      return `- minutes: Meeting minutes or notes
- agendaItems: Agenda topics`;
    default:
      return `- fullText: Main content of the page`;
  }
}
// ---- end legacy reference ----

const byName = (name: string) => prompts.find((p) => p.name === name);

const interpolate = (template: string, vars: Record<string, string>) =>
  template.replace(/\{\{([A-Z0-9_]+)\}\}/g, (match, name: string) =>
    name in vars ? vars[name] : match,
  );

function composed(source: LegacySource, html: string): string {
  const main = byName('detail-extraction-plan');
  const fields =
    byName(`detail-extraction-plan-fields-${source.dataType}`) ??
    byName('detail-extraction-plan-fields-default');
  if (!main || !fields) {
    throw new Error('detail-extraction-plan templates not seeded');
  }
  return interpolate(main.templateText, {
    DATA_TYPE: source.dataType,
    CONTENT_GOAL: source.contentGoal,
    FIELD_GUIDE: fields.templateText,
    HTML: html,
  });
}

const HTML = [
  '<html><body><div class="member-bio"><p>Supervisor since 2021.</p></div>',
  // A page that happens to contain placeholder syntax must stay literal.
  '<p>Template engines print {{FIELD_GUIDE}} and ${dataType} as text</p>',
  '</body></html>',
  '<!-- truncated -->',
].join('\n');

describe('detail-extraction-plan is byte-identical to the inline builder it replaces (opuspopuli#1644)', () => {
  const cases: [string, LegacySource][] = [
    [
      'representatives',
      {
        dataType: 'representatives',
        contentGoal: 'Extract each supervisor',
      },
    ],
    [
      'propositions',
      { dataType: 'propositions', contentGoal: 'Extract measures' },
    ],
    ['meetings', { dataType: 'meetings', contentGoal: 'Extract meetings' }],
    [
      'an unlisted type (default fields)',
      { dataType: 'election_dates', contentGoal: 'Extract election dates' },
    ],
  ];

  it.each(cases)('%s', (_label, source) => {
    expect(composed(source, HTML)).toBe(legacyPrompt(source, HTML));
  });

  it('keeps placeholder syntax in the page literal', () => {
    expect(
      composed({ dataType: 'meetings', contentGoal: 'g' }, HTML),
    ).toContain('Template engines print {{FIELD_GUIDE}} and ${dataType}');
  });

  it('declares exactly the variables its text uses', () => {
    for (const p of prompts.filter((t) =>
      t.name.startsWith('detail-extraction-plan'),
    )) {
      const used = [
        ...new Set(
          [...p.templateText.matchAll(/\{\{([A-Z0-9_]+)\}\}/g)].map(
            (m) => m[1],
          ),
        ),
      ].sort();
      expect({ name: p.name, variables: [...p.variables].sort() }).toEqual({
        name: p.name,
        variables: used,
      });
    }
  });
});

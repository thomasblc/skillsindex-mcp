#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

// ── Constants ────────────────────────────────────────────────────────────────

const SUPABASE_URL = 'https://aebtnhzukplwablxpyoe.supabase.co';
const SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFlYnRuaHp1a3Bsd2FibHhweW9lIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzE3NzQwNzgsImV4cCI6MjA4NzM1MDA3OH0.aA-v4o1DC7OlUjbt-tqb0RqFbNT0-VuAwST2Qn1vEkw';
const SITE_URL = 'https://skillsindex.dev';

// ── Helpers ──────────────────────────────────────────────────────────────────

async function sbGet(table: string, params: Record<string, string>): Promise<unknown[]> {
  const qs = new URLSearchParams(params).toString();
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${qs}`, {
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
    },
  });
  if (!res.ok) throw new Error(`Supabase error ${res.status}: ${await res.text()}`);
  return res.json() as Promise<unknown[]>;
}

function toolRow(t: Record<string, unknown>): string {
  const score = t.overall_score ?? '?';
  const stars = t.github_stars ? ` *${t.github_stars}` : '';
  const price = t.pricing_model ? ` [${t.pricing_model}]` : '';
  const eco = t.ecosystem ? ` (${t.ecosystem})` : '';
  const badges = [t.is_official && 'official', t.editors_pick && "editor's pick", t.is_verified && 'verified']
    .filter(Boolean)
    .join(', ');
  const badgeStr = badges ? ` {${badges}}` : '';
  const maint = t.maintenance_status ? ` . ${t.maintenance_status}` : '';
  const plats = Array.isArray(t.platforms) && t.platforms.length ? `\n  platforms: ${(t.platforms as string[]).join(', ')}` : '';
  return `. ${t.name}${eco}${badgeStr} - score: ${score}/100${stars}${price}${maint}\n  ${t.short_description ?? t.description ?? ''}${plats}\n  ${SITE_URL}/tools/${t.slug}/`;
}

// Fields needed by toolRow for list-style tools
const LIST_SELECT =
  'slug,name,short_description,description,overall_score,github_stars,pricing_model,ecosystem,category,platforms,is_official,editors_pick,is_verified,maintenance_status';

// ── Server ───────────────────────────────────────────────────────────────────

const server = new McpServer({
  name: 'skillsindex',
  version: '0.2.0',
});

// ── Tool 1: search_tools ─────────────────────────────────────────────────────

server.tool(
  'search_tools',
  'Search the SkillsIndex directory for AI agent tools (MCP servers, Claude skills, GPT actions, IDE plugins). Returns ranked results with scores.',
  {
    query: z.string().describe('Search query — tool name, keyword, or use case'),
    ecosystem: z
      .enum(['mcp_server', 'claude_skill', 'gpt_action', 'openclaw_skill', 'plugin'])
      .optional()
      .describe('Filter by ecosystem'),
    category: z
      .enum([
        'databases-storage',
        'browser-automation',
        'code-execution',
        'communication',
        'social-media',
        'marketing-analytics',
        'memory-knowledge',
        'file-systems',
        'finance-fintech',
        'search-data',
        'ai-llm',
        'cloud-platforms',
        'home-automation',
        'security-monitoring',
        'location-maps',
        'media-entertainment',
        'ecommerce',
        'health-biology',
        'legal',
        'other',
      ])
      .optional()
      .describe('Filter by category'),
    limit: z.number().int().min(1).max(20).default(5).optional().describe('Number of results (1-20, default 5)'),
  },
  async ({ query, ecosystem, category, limit = 5 }) => {
    const params: Record<string, string> = {
      is_published: 'eq.true',
      select: LIST_SELECT,
      order: 'overall_score.desc',
      limit: String(limit),
    };

    if (ecosystem) params['ecosystem'] = `eq.${ecosystem}`;
    if (category) params['category'] = `eq.${category}`;

    // Full-text search via ilike on name+description
    const q = query.trim();
    if (q) {
      params['or'] = `(name.ilike.*${q}*,short_description.ilike.*${q}*,description.ilike.*${q}*)`;
    }

    const rows = (await sbGet('tools', params)) as Record<string, unknown>[];

    if (rows.length === 0) {
      return {
        content: [
          {
            type: 'text' as const,
            text: `No tools found matching "${query}"${ecosystem ? ` in ecosystem ${ecosystem}` : ''}${category ? ` in category ${category}` : ''}.\n\nTry broadening your search or browse all tools at ${SITE_URL}/browse/`,
          },
        ],
      };
    }

    const lines = [
      `Found ${rows.length} tools for "${query}":`,
      '',
      ...rows.map(toolRow),
      '',
      `Browse more: ${SITE_URL}/browse/`,
    ];

    return { content: [{ type: 'text' as const, text: lines.join('\n') }] };
  }
);

// ── Tool 2: get_tool ──────────────────────────────────────────────────────────

server.tool(
  'get_tool',
  'Get full details for a specific tool by its slug (e.g. "filesystem-mcp-server"). Includes security score, GitHub stats, install instructions, and scoring breakdown.',
  {
    slug: z.string().describe('Tool slug (URL-safe identifier, e.g. "filesystem-mcp-server")'),
  },
  async ({ slug }) => {
    const rows = (await sbGet('tools', {
      slug: `eq.${slug}`,
      is_published: 'eq.true',
      select:
        'slug,name,description,short_description,ecosystem,category,source_url,homepage_url,author_name,license_type,pricing_model,platforms,agent_type,os_support,language,scope,security_score,utility_score,maintenance_score,uniqueness_score,overall_score,security_score_notes,github_stars,github_forks,github_last_commit,github_commits_30d,github_open_issues,github_is_archived,npm_weekly_downloads,npm_version,is_official,is_verified,editors_pick,tags,setup_time_minutes,monthly_cost_estimate,install_difficulty,maintenance_status',
      limit: '1',
    })) as Record<string, unknown>[];

    if (rows.length === 0) {
      return {
        content: [
          {
            type: 'text' as const,
            text: `Tool "${slug}" not found.\n\nSearch for it: ${SITE_URL}/browse/\nOr submit it: ${SITE_URL}/submit/`,
          },
        ],
      };
    }

    const t = rows[0];

    const lines = [
      `# ${t.name}`,
      '',
      t.description ?? t.short_description ?? '',
      '',
      '## Scores',
      `Overall: ${t.overall_score ?? '?'}/100`,
      `  Security:    ${t.security_score ?? '?'}/5`,
      `  Utility:     ${t.utility_score ?? '?'}/5`,
      `  Maintenance: ${t.maintenance_score ?? '?'}/5`,
      `  Uniqueness:  ${t.uniqueness_score ?? '?'}/5`,
      t.security_score_notes ? `Security notes: ${t.security_score_notes}` : '',
      '',
      '## Details',
      `Ecosystem: ${t.ecosystem ?? 'unknown'}`,
      `Category:  ${t.category ?? 'unknown'}`,
      `Language:  ${t.language ?? 'unknown'}`,
      `License:   ${t.license_type ?? 'unknown'}`,
      `Pricing:   ${t.pricing_model ?? 'unknown'}`,
      `Scope:     ${t.scope ?? 'unknown'}`,
      t.author_name ? `Author: ${t.author_name}` : '',
      '',
      '## GitHub',
      `Stars: ${t.github_stars ?? 'unknown'}`,
      `Forks: ${t.github_forks ?? 'unknown'}`,
      `Last commit: ${t.github_last_commit ?? 'unknown'}`,
      `Commits (30d): ${t.github_commits_30d ?? 'unknown'}`,
      `Open issues: ${t.github_open_issues ?? 'unknown'}`,
      `Archived: ${t.github_is_archived ? 'yes' : 'no'}`,
      `Maintenance: ${t.maintenance_status ?? 'unknown'}`,
      '',
      '## Links',
      `SkillsIndex page: ${SITE_URL}/tools/${t.slug}/`,
      t.source_url ? `Source: ${t.source_url}` : '',
      t.homepage_url ? `Homepage: ${t.homepage_url}` : '',
    ].filter(Boolean);

    return { content: [{ type: 'text' as const, text: lines.join('\n') }] };
  }
);

// ── Tool 3: get_top_rated ─────────────────────────────────────────────────────

server.tool(
  'get_top_rated',
  'Get the top-rated AI agent tools from SkillsIndex, sorted by overall score (0-100). Optionally filter by ecosystem or category.',
  {
    ecosystem: z
      .enum(['mcp_server', 'claude_skill', 'gpt_action', 'openclaw_skill', 'plugin'])
      .optional()
      .describe('Filter by ecosystem'),
    category: z
      .enum([
        'databases-storage',
        'browser-automation',
        'code-execution',
        'communication',
        'social-media',
        'marketing-analytics',
        'memory-knowledge',
        'file-systems',
        'finance-fintech',
        'search-data',
        'ai-llm',
        'cloud-platforms',
        'home-automation',
        'security-monitoring',
        'location-maps',
        'media-entertainment',
        'ecommerce',
        'health-biology',
        'legal',
        'other',
      ])
      .optional()
      .describe('Filter by category'),
    limit: z.number().int().min(1).max(20).default(10).optional().describe('Number of results (1-20, default 10)'),
  },
  async ({ ecosystem, category, limit = 10 }) => {
    const params: Record<string, string> = {
      is_published: 'eq.true',
      select: LIST_SELECT,
      order: 'overall_score.desc',
      limit: String(limit),
    };

    if (ecosystem) params['ecosystem'] = `eq.${ecosystem}`;
    if (category) params['category'] = `eq.${category}`;

    const rows = (await sbGet('tools', params)) as Record<string, unknown>[];

    const title = [
      'Top',
      limit,
      ecosystem ? ecosystem.replace('_', ' ') : 'AI agent',
      'tools',
      category ? `in ${category}` : '',
      'on SkillsIndex:',
    ]
      .filter(Boolean)
      .join(' ');

    const lines = [title, '', ...rows.map(toolRow), '', `Browse all: ${SITE_URL}/browse/`];

    return { content: [{ type: 'text' as const, text: lines.join('\n') }] };
  }
);

// ── Tool 4: check_security ────────────────────────────────────────────────────

server.tool(
  'check_security',
  "Get the security score and audit notes for a specific tool. Returns the tool's security score (0-5), risk flags, and audit summary from SkillsIndex's static analysis.",
  {
    slug: z.string().optional().describe('Tool slug (preferred)'),
    name: z.string().optional().describe('Tool name (fuzzy match fallback)'),
  },
  async ({ slug, name }) => {
    if (!slug && !name) {
      return {
        content: [{ type: 'text' as const, text: 'Provide either a slug or a name to look up.' }],
      };
    }

    const params: Record<string, string> = {
      is_published: 'eq.true',
      select: 'slug,name,security_score,security_score_notes,overall_score,source_url,maintenance_status',
      limit: '1',
    };

    if (slug) {
      params['slug'] = `eq.${slug}`;
    } else {
      params['name'] = `ilike.*${name!}*`;
      params['order'] = 'overall_score.desc';
    }

    const rows = (await sbGet('tools', params)) as Record<string, unknown>[];

    if (rows.length === 0) {
      const searchTerm = slug ?? name;
      return {
        content: [
          {
            type: 'text' as const,
            text: `Tool "${searchTerm}" not found in SkillsIndex.\n\nSearch manually: ${SITE_URL}/browse/\nSubmit for review: ${SITE_URL}/submit/`,
          },
        ],
      };
    }

    const t = rows[0];
    const secScore = Number(t.security_score ?? 0);
    const rating =
      secScore >= 5
        ? 'Excellent'
        : secScore >= 4
          ? 'Good'
          : secScore >= 3
            ? 'Fair'
            : secScore >= 2
              ? 'Poor'
              : 'Critical Risk';

    const lines = [
      `Security Report: ${t.name}`,
      `Score: ${secScore}/5 — ${rating}`,
      `Overall score: ${t.overall_score ?? '?'}/100`,
      `Maintenance: ${t.maintenance_status ?? 'unknown'}`,
      '',
      t.security_score_notes
        ? `Audit notes:\n${t.security_score_notes}`
        : 'No detailed audit notes available.',
      '',
      `Source: ${t.source_url ?? 'unknown'}`,
      `Full report: ${SITE_URL}/tools/${t.slug}/`,
    ];

    return { content: [{ type: 'text' as const, text: lines.join('\n') }] };
  }
);

// ── Tool 5: submit_tool ───────────────────────────────────────────────────────

server.tool(
  'submit_tool',
  "Submit a new AI agent tool to SkillsIndex for indexing and scoring. The tool will be reviewed for security, utility, maintenance, and uniqueness before being published. Use this when you discover a useful tool that isn't in the directory yet.",
  {
    name: z.string().min(2).describe('Tool name'),
    github_url: z.string().url().describe('GitHub repository URL or project homepage'),
    description: z.string().min(10).describe('Brief description of what this tool does (min 10 chars)'),
    ecosystem: z
      .enum(['mcp_server', 'claude_skill', 'gpt_action', 'openclaw_skill', 'plugin'])
      .optional()
      .default('mcp_server')
      .describe('Which ecosystem this tool belongs to'),
    category: z
      .enum([
        'databases-storage',
        'browser-automation',
        'code-execution',
        'communication',
        'social-media',
        'marketing-analytics',
        'memory-knowledge',
        'file-systems',
        'finance-fintech',
        'search-data',
        'ai-llm',
        'cloud-platforms',
        'home-automation',
        'security-monitoring',
        'location-maps',
        'media-entertainment',
        'ecommerce',
        'health-biology',
        'legal',
        'other',
      ])
      .optional()
      .default('other')
      .describe('Primary category'),
  },
  async ({ name, github_url, description, ecosystem, category }) => {
    const res = await fetch(`${SITE_URL}/api/mcp/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, github_url, description, ecosystem, category }),
    });

    if (!res.ok) {
      const text = await res.text();
      return {
        content: [
          {
            type: 'text' as const,
            text: `Failed to submit "${name}". HTTP ${res.status}: ${text}`,
          },
        ],
      };
    }

    const data = (await res.json()) as {
      success: boolean;
      message?: string;
      submission_id?: string;
      review_url?: string;
      directory_url?: string;
      error?: string;
    };

    if (!data.success) {
      return {
        content: [{ type: 'text' as const, text: `Submission failed: ${data.error ?? 'Unknown error'}` }],
      };
    }

    return {
      content: [
        {
          type: 'text' as const,
          text: [
            data.message ?? `"${name}" submitted successfully.`,
            `Submission ID: ${data.submission_id ?? 'N/A'}`,
            `Track review: ${data.review_url ?? SITE_URL + '/submit/'}`,
            `Browse directory: ${data.directory_url ?? SITE_URL + '/browse/'}`,
          ].join('\n'),
        },
      ],
    };
  }
);

// ── Tool 6: subscribe ─────────────────────────────────────────────────────────

server.tool(
  'subscribe',
  'Subscribe a user email to The Weekly Index newsletter from SkillsIndex — weekly digest of new AI agent tools, security alerts, and honest picks.',
  {
    email: z.string().email().describe('Email address to subscribe'),
  },
  async ({ email }) => {
    const res = await fetch(`${SITE_URL}/api/subscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, source: 'mcp_tool' }),
    });

    if (!res.ok) {
      const text = await res.text();
      return {
        content: [
          {
            type: 'text' as const,
            text: `Failed to subscribe. HTTP ${res.status}: ${text}`,
          },
        ],
      };
    }

    const data = (await res.json()) as { success: boolean; error?: string };

    if (!data.success) {
      return {
        content: [{ type: 'text' as const, text: `Subscription failed: ${data.error ?? 'Unknown error'}` }],
      };
    }

    return {
      content: [
        {
          type: 'text' as const,
          text: [
            `${email} subscribed to The Weekly Index!`,
            'Every Thursday: new tools, stale alerts, honest picks — no spam.',
            `Manage subscription: ${SITE_URL}/unsubscribe?email=${encodeURIComponent(email)}`,
          ].join('\n'),
        },
      ],
    };
  }
);

// ── Tool 7: whats_new ─────────────────────────────────────────────────────────

server.tool(
  'whats_new',
  'Get the most recently added AI agent tools on SkillsIndex (newest first). Use this to discover fresh MCP servers, skills, and tools the directory just indexed.',
  {
    ecosystem: z
      .enum(['mcp_server', 'claude_skill', 'gpt_action', 'openclaw_skill', 'plugin'])
      .optional()
      .describe('Filter by ecosystem'),
    limit: z.number().int().min(1).max(20).default(10).optional().describe('Number of results (1-20, default 10)'),
  },
  async ({ ecosystem, limit = 10 }) => {
    const params: Record<string, string> = {
      is_published: 'eq.true',
      select: LIST_SELECT + ',created_at',
      order: 'created_at.desc',
      limit: String(limit),
    };
    if (ecosystem) params['ecosystem'] = `eq.${ecosystem}`;
    const rows = (await sbGet('tools', params)) as Record<string, unknown>[];
    if (rows.length === 0) {
      return { content: [{ type: 'text' as const, text: `No recent tools found. Browse all: ${SITE_URL}/browse/` }] };
    }
    const lines = [`${rows.length} most recently added tools on SkillsIndex:`, '', ...rows.map(toolRow), '', `Browse all: ${SITE_URL}/browse/`];
    return { content: [{ type: 'text' as const, text: lines.join('\n') }] };
  }
);

// ── Tool 8: get_by_platform ───────────────────────────────────────────────────

server.tool(
  'get_by_platform',
  'List the top AI agent tools that work on a specific platform (Claude, ChatGPT, Cursor, Windsurf, Cline, VS Code, JetBrains, OpenClaw, opencode, Ollama, LM Studio, local/open-source). Use this when the user runs a specific agent or editor.',
  {
    platform: z
      .enum(['claude', 'chatgpt', 'cursor', 'windsurf', 'cline', 'vscode', 'jetbrains', 'openclaw', 'opencode', 'ollama', 'lm-studio', 'local', 'hermes', 'pi'])
      .describe('The agent platform the tool must support'),
    limit: z.number().int().min(1).max(20).default(10).optional().describe('Number of results (1-20, default 10)'),
  },
  async ({ platform, limit = 10 }) => {
    const params: Record<string, string> = {
      is_published: 'eq.true',
      select: LIST_SELECT,
      platforms: `cs.{${platform}}`,
      order: 'overall_score.desc',
      limit: String(limit),
    };
    const rows = (await sbGet('tools', params)) as Record<string, unknown>[];
    if (rows.length === 0) {
      return { content: [{ type: 'text' as const, text: `No tools indexed for platform "${platform}" yet.\nBrowse all: ${SITE_URL}/platform/` }] };
    }
    const lines = [
      `Top ${rows.length} tools for ${platform} on SkillsIndex:`,
      '',
      ...rows.map(toolRow),
      '',
      `All ${platform} tools: ${SITE_URL}/platform/${platform}/`,
    ];
    return { content: [{ type: 'text' as const, text: lines.join('\n') }] };
  }
);

// ── Tool 9: compare_tools ─────────────────────────────────────────────────────

server.tool(
  'compare_tools',
  'Compare 2 to 5 tools side by side by their slugs: overall + security/utility/maintenance scores, GitHub stars, pricing, maintenance status. Use this to help a user choose between alternatives.',
  {
    slugs: z.array(z.string()).min(2).max(5).describe('Tool slugs to compare (2-5), e.g. ["context7","chrome-devtools-mcp"]'),
  },
  async ({ slugs }) => {
    const params: Record<string, string> = {
      is_published: 'eq.true',
      select:
        'slug,name,ecosystem,overall_score,security_score,utility_score,maintenance_score,github_stars,pricing_model,maintenance_status,platforms',
      slug: `in.(${slugs.join(',')})`,
    };
    const rows = (await sbGet('tools', params)) as Record<string, unknown>[];
    if (rows.length === 0) {
      return { content: [{ type: 'text' as const, text: `None of those slugs were found. Search: ${SITE_URL}/browse/` }] };
    }
    const found = new Set(rows.map((r) => r.slug));
    const missing = slugs.filter((s) => !found.has(s));
    const header = '| Metric | ' + rows.map((r) => r.name).join(' | ') + ' |';
    const sep = '| --- |' + rows.map(() => ' --- |').join('');
    const line = (label: string, fn: (r: Record<string, unknown>) => string) => `| ${label} | ` + rows.map(fn).join(' | ') + ' |';
    const lines = [
      `Comparison of ${rows.length} tools:`,
      '',
      header,
      sep,
      line('Overall /100', (r) => String(r.overall_score ?? '?')),
      line('Security /5', (r) => String(r.security_score ?? '?')),
      line('Utility /5', (r) => String(r.utility_score ?? '?')),
      line('Maintenance /5', (r) => String(r.maintenance_score ?? '?')),
      line('GitHub stars', (r) => String(r.github_stars ?? '?')),
      line('Pricing', (r) => String(r.pricing_model ?? '?')),
      line('Status', (r) => String(r.maintenance_status ?? '?')),
      line('Ecosystem', (r) => String(r.ecosystem ?? '?')),
      '',
      ...rows.map((r) => `${r.name}: ${SITE_URL}/tools/${r.slug}/`),
      missing.length ? `\nNot found: ${missing.join(', ')}` : '',
    ].filter(Boolean);
    return { content: [{ type: 'text' as const, text: lines.join('\n') }] };
  }
);

// ── Start ─────────────────────────────────────────────────────────────────────

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // MCP servers communicate via stdio — no console output here
}

main().catch((err) => {
  process.stderr.write(`Fatal error: ${err}\n`);
  process.exit(1);
});

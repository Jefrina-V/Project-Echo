export interface GitHubRepoSummary {
  fullName: string;
  defaultBranch: string;
  description: string;
  isPrivate: boolean;
  updatedAt: string;
  mode: 'live' | 'demo';
}

export async function fetchGitHubRepos(tokenOverride?: string): Promise<{
  mode: 'live' | 'demo';
  repos: GitHubRepoSummary[];
  note: string;
}> {
  const token = tokenOverride || process.env.GITHUB_TOKEN;
  if (token && token.length > 10) {
    try {
      const res = await fetch('https://api.github.com/user/repos?per_page=15&sort=updated', {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'Project-Echo-Platform',
        },
      });
      if (res.ok) {
        const data = (await res.json()) as Array<{
          full_name: string;
          default_branch: string;
          description: string | null;
          private: boolean;
          updated_at: string;
        }>;
        return {
          mode: 'live',
          repos: data.map((r) => ({
            fullName: r.full_name,
            defaultBranch: r.default_branch,
            description: r.description || 'Connected GitHub repository',
            isPrivate: r.private,
            updatedAt: r.updated_at,
            mode: 'live',
          })),
          note: 'Fetched live repositories from GitHub REST API.',
        };
      }
      return {
        mode: 'demo',
        repos: DEMO_REPOS,
        note: `GitHub API responded with HTTP ${res.status}. Showing clearly labeled demo repositories.`,
      };
    } catch {
      return {
        mode: 'demo',
        repos: DEMO_REPOS,
        note: 'Unable to reach GitHub API. Showing clearly labeled demo repositories.',
      };
    }
  }

  return {
    mode: 'demo',
    repos: DEMO_REPOS,
    note: 'Connect your GitHub account via OAuth below (or optionally set GITHUB_TOKEN in Settings > Secrets) to load live repositories. Showing clearly labeled demo sandbox repositories.',
  };
}

export async function fetchGitHubCommits(
  repoFullName: string,
  branch: string,
  tokenOverride?: string
): Promise<Array<{ sha: string; message: string; author: string; date: string; branch: string }>> {
  const token = tokenOverride || process.env.GITHUB_TOKEN;
  if (token && token.length > 10 && repoFullName.includes('/')) {
    try {
      const res = await fetch(
        `https://api.github.com/repos/${repoFullName}/commits?sha=${encodeURIComponent(branch)}&per_page=8`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json',
            'User-Agent': 'Project-Echo-Platform',
          },
        }
      );
      if (res.ok) {
        const rows = (await res.json()) as Array<{
          sha: string;
          commit: { message: string; author: { name: string; date: string } };
        }>;
        return rows.map((c) => ({
          sha: c.sha.slice(0, 7),
          message: c.commit.message.split('\n')[0],
          author: c.commit.author.name,
          date: c.commit.author.date,
          branch,
        }));
      }
    } catch {
      // fall through to demo commits
    }
  }

  const now = Date.now();
  return [
    { sha: '9f3c2a1', message: 'chore(telemetry): export p95 histogram buckets', author: 'Maya Patel', date: new Date(now - 2 * 3600_000).toISOString(), branch },
    { sha: '4e18b7d', message: 'fix(checkout): retry idempotent payment intents', author: 'Alex Rivera', date: new Date(now - 9 * 3600_000).toISOString(), branch },
    { sha: 'c209f11', message: 'feat(cache): warm catalog keys on startup', author: 'Samir Rao', date: new Date(now - 22 * 3600_000).toISOString(), branch },
    { sha: '7a81e0c', message: 'refactor(pool): migrate db config to env loader', author: 'Elena Chen', date: new Date(now - 38 * 3600_000).toISOString(), branch },
  ];
}

export interface GitHubRepoContext {
  repoFullName: string;
  branch: string;
  description: string;
  primaryLanguage: string;
  filePaths: string[];
  recentCommits: Array<{ sha: string; message: string; author: string; date: string }>;
  files: Array<{ path: string; content: string }>;
}

const IGNORED_PATH_RE =
  /(^|\/)(node_modules|\.git|dist|build|coverage|__pycache__|\.venv|venv|target|vendor)(\/|$)|\.(png|jpg|jpeg|gif|svg|ico|webp|pdf|zip|gz|tar|woff2?|ttf|eot|mp4|mp3|lock)$/i;

const CODE_EXT_RE = /\.(ts|tsx|js|jsx|mjs|cjs|py|go|java|rb|rs|php|cs|kt|swift|sql|yml|yaml|json|toml)$/i;

function scoreCandidateFile(filePath: string): number {
  const lower = filePath.toLowerCase();
  if (lower === 'readme.md') return 100;
  if (lower === 'package.json' || lower === 'requirements.txt' || lower === 'pyproject.toml' || lower === 'go.mod') return 95;
  if (/^(server|app|main|index)\.(ts|js|py|go)$/.test(lower)) return 90;
  if (/^src\/(app|main|index|server)\.(ts|tsx|js|jsx|py)$/.test(lower)) return 88;
  if (/^backend\/(app|main|server)\.(py|ts|js)$/.test(lower)) return 86;
  if (lower.includes('api') || lower.includes('route') || lower.includes('service') || lower.includes('model') || lower.includes('detect')) return 75;
  if (CODE_EXT_RE.test(lower) && filePath.split('/').length <= 3) return 60;
  if (CODE_EXT_RE.test(lower)) return 40;
  return 0;
}

export async function fetchGitHubRepoContext(
  repoFullName: string,
  branch: string,
  tokenOverride?: string
): Promise<GitHubRepoContext | null> {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repoFullName)) {
    return null;
  }
  const token = tokenOverride || process.env.GITHUB_TOKEN;
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Project-Echo-Platform',
  };
  if (token && token.length > 10) {
    headers.Authorization = `Bearer ${token}`;
  }

  try {
    const metaRes = await fetch(`https://api.github.com/repos/${repoFullName}`, { headers });
    if (!metaRes.ok) {
      return null;
    }
    const meta = (await metaRes.json()) as {
      description?: string | null;
      language?: string | null;
      default_branch?: string;
    };
    const resolvedBranch = branch || meta.default_branch || 'main';

    const [treeRes, commitsRes] = await Promise.all([
      fetch(
        `https://api.github.com/repos/${repoFullName}/git/trees/${encodeURIComponent(resolvedBranch)}?recursive=1`,
        { headers }
      ),
      fetch(
        `https://api.github.com/repos/${repoFullName}/commits?sha=${encodeURIComponent(resolvedBranch)}&per_page=8`,
        { headers }
      ),
    ]);

    let allPaths: string[] = [];
    if (treeRes.ok) {
      const treeData = (await treeRes.json()) as {
        tree?: Array<{ path: string; type: string; size?: number }>;
      };
      allPaths = (treeData.tree || [])
        .filter((item) => item.type === 'blob' && !IGNORED_PATH_RE.test(item.path) && (item.size ?? 0) < 120_000)
        .map((item) => item.path);
    }

    let recentCommits: GitHubRepoContext['recentCommits'] = [];
    if (commitsRes.ok) {
      const rows = (await commitsRes.json()) as Array<{
        sha: string;
        commit: { message: string; author: { name: string; date: string } };
      }>;
      recentCommits = rows.map((c) => ({
        sha: c.sha.slice(0, 7),
        message: c.commit.message.split('\n')[0],
        author: c.commit.author.name,
        date: c.commit.author.date,
      }));
    }

    const candidates = allPaths
      .map((p) => ({ path: p, score: scoreCandidateFile(p) }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 5)
      .map((item) => item.path);

    const files: Array<{ path: string; content: string }> = [];
    await Promise.all(
      candidates.map(async (filePath) => {
        try {
          const encodedPath = filePath
            .split('/')
            .map((seg) => encodeURIComponent(seg))
            .join('/');
          const fileRes = await fetch(
            `https://api.github.com/repos/${repoFullName}/contents/${encodedPath}?ref=${encodeURIComponent(resolvedBranch)}`,
            { headers }
          );
          if (!fileRes.ok) return;
          const fileJson = (await fileRes.json()) as { content?: string; encoding?: string };
          if (fileJson.content && fileJson.encoding === 'base64') {
            const decoded = Buffer.from(fileJson.content.replace(/\n/g, ''), 'base64').toString('utf8');
            files.push({ path: filePath, content: decoded.slice(0, 2500) });
          }
        } catch {
          // Skip unreadable individual files
        }
      })
    );

    // Keep deterministic ordering matching candidate priority
    files.sort((a, b) => candidates.indexOf(a.path) - candidates.indexOf(b.path));

    return {
      repoFullName,
      branch: resolvedBranch,
      description: meta.description || `Connected GitHub repository ${repoFullName}`,
      primaryLanguage: meta.language || 'Unknown',
      filePaths: allPaths.slice(0, 80),
      recentCommits,
      files,
    };
  } catch {
    return null;
  }
}

const DEMO_REPOS: GitHubRepoSummary[] = [
  {
    fullName: 'echo-labs/aurora-commerce-api',
    defaultBranch: 'main',
    description: 'High-throughput Node.js & PostgreSQL commerce gateway (demo sandbox).',
    isPrivate: true,
    updatedAt: new Date().toISOString(),
    mode: 'demo',
  },
  {
    fullName: 'echo-labs/pulse-ledger-service',
    defaultBranch: 'main',
    description: 'Idempotent payments & reconciliation microservice (demo sandbox).',
    isPrivate: true,
    updatedAt: new Date(Date.now() - 86400_000).toISOString(),
    mode: 'demo',
  },
  {
    fullName: 'echo-labs/nimbus-web-client',
    defaultBranch: 'main',
    description: 'React + Vite customer storefront and checkout UI (demo sandbox).',
    isPrivate: false,
    updatedAt: new Date(Date.now() - 172800_000).toISOString(),
    mode: 'demo',
  },
];

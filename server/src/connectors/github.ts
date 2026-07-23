import { Octokit } from 'octokit';
import { query } from '../db/index.js';
import { loadToken } from '../auth/oauthStore.js';

export interface GitHubRepo {
  id: number;
  name: string;
  full_name: string;
  html_url: string;
  description: string | null;
  stargazers_count: number;
  language: string | null;
  created_at: string | null;
  updated_at: string | null;
}

// Reads the stored PAT (set via POST /api/setup/credentials/github) and pulls
// the authenticated user's starred repos. Stars are subscriptions → kind='following'.
export async function importStars(): Promise<number> {
  const creds = await loadToken('github');
  const token = creds?.token;
  if (typeof token !== 'string' || !token) {
    throw new Error('GitHub not configured — save a token in Setup first');
  }

  const octokit = new Octokit({
    auth: token,
    throttle: {
      onRateLimit: (retryAfter: number, options: { method: string; url: string }) => {
        console.warn(`Rate limit exceeded for ${options.method} ${options.url}. Retrying after ${retryAfter}s`);
        return true;
      },
      onSecondaryRateLimit: (retryAfter: number, options: { method: string; url: string }) => {
        console.warn(`Secondary rate limit exceeded for ${options.method} ${options.url}. Retrying after ${retryAfter}s`);
        return true;
      },
    },
  });

  let imported = 0;

  for await (const response of octokit.paginate.iterator(
    octokit.rest.activity.listReposStarredByAuthenticatedUser,
    { per_page: 100 }
  )) {
    const repos: GitHubRepo[] = response.data;

    for (const repo of repos) {
      try {
        await query(
          `INSERT INTO items (title, url, source_type, source_id, description, metadata, kind)
           VALUES ($1, $2, $3, $4, $5, $6, 'following')
           ON CONFLICT (source_type, source_id) DO UPDATE SET
             title = EXCLUDED.title,
             url = EXCLUDED.url,
             description = EXCLUDED.description,
             metadata = EXCLUDED.metadata,
             kind = EXCLUDED.kind,
             updated_at = NOW()
           RETURNING id`,
          [
            repo.name,
            repo.html_url,
            'github_star',
            String(repo.id),
            repo.description,
            JSON.stringify({
              full_name: repo.full_name,
              stargazers_count: repo.stargazers_count,
              language: repo.language,
              created_at: repo.created_at ?? null,
              updated_at: repo.updated_at ?? null,
            }),
          ]
        );
        imported++;
      } catch (error) {
        console.error(`Error importing repo ${repo.name}:`, error);
      }
    }
  }

  return imported;
}

export async function getRateLimitStatus(token: string) {
  const octokit = new Octokit({ auth: token });

  const [rateLimit, coreRate] = await Promise.all([
    octokit.rest.rateLimit.get(),
    octokit.request('GET /rate_limit'),
  ]);

  return {
    limit: rateLimit.data.resources.core.limit,
    remaining: rateLimit.data.resources.core.remaining,
    reset: new Date(rateLimit.data.resources.core.reset * 1000).toISOString(),
    used: rateLimit.data.resources.core.used,
  };
}

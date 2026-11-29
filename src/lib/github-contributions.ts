/**
 * src/lib/github-contributions.ts
 * ──────────────────────────────────────────────────────────────────────────────
 * GitHub 贡献热力图数据加载与类型定义。
 *
 * 三层数据保障：
 *   1. 构建时优先使用 GITHUB_TOKEN 调用 GitHub 官方 GraphQL API 拉取实时数据
 *      （GitHub Actions 部署时自动注入 secrets.GITHUB_TOKEN，零额外配置）
 *   2. 无 Token 时尝试调用公开贡献 API（github-contributions-api.jogruber.de）
 *   3. 离线 / 网络受限时无缝回退到本地快照 src/data/github-contributions.json，
 *      确保构建永不失败、首屏 SSR 即刻呈现完整热力图
 */
import fallbackSnapshot from "../data/github-contributions.json";

export type ContributionLevel = 0 | 1 | 2 | 3 | 4;

export interface GitHubContributionDay {
  /** ISO 日期字符串 "YYYY-MM-DD" */
  date: string;
  /** 当日贡献次数 */
  count: number;
  /** GitHub 贡献强度等级（0–4） */
  level: ContributionLevel;
}

export interface GitHubYearData {
  /** 该时间范围的总贡献次数 */
  total: number;
  /** 按日期升序排列的每日贡献记录 */
  days: GitHubContributionDay[];
}

export interface GitHubContributionsPayload {
  /** GitHub 用户名（如 "r-y-ren"） */
  username: string;
  /** GitHub 个人主页 URL */
  profileUrl: string;
  /** 数据获取时间（ISO 字符串） */
  fetchedAt: string;
  /** 可切换的年份列表（降序，如 [2026, 2025, 2024]） */
  years: number[];
  /** 各范围数据："last"（过去一年）及各具体年份（如 "2026"） */
  byYear: Record<string, GitHubYearData>;
  /** 数据来源标记，便于构建期排障与前端展示 */
  source?: "graphql" | "public-api" | "snapshot";
}

const PUBLIC_API_BASE = "https://github-contributions-api.jogruber.de/v4";
const MAX_DISPLAY_YEARS = 5;

const GRAPHQL_LEVEL_MAP: Record<string, ContributionLevel> = {
  NONE: 0,
  FIRST_QUARTILE: 1,
  SECOND_QUARTILE: 2,
  THIRD_QUARTILE: 3,
  FOURTH_QUARTILE: 4,
};

function clampLevel(val: unknown): ContributionLevel {
  const n = Number(val);
  if (n <= 0 || Number.isNaN(n)) return 0;
  if (n >= 4) return 4;
  return Math.round(n) as ContributionLevel;
}

/** 从站点社交链接中提取 GitHub 用户名 */
export function extractGitHubUsername(
  links: ReadonlyArray<{ label: string; href: string }>,
  fallback = "r-y-ren",
): string {
  for (const link of links) {
    const match = link.href.match(
      /^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?)\/?(?:$|[?#])/i,
    );
    if (match?.[1]) return match[1];
  }
  return fallback;
}

/** 解析公开 API 单范围响应（供服务端与浏览器端共用） */
export function parsePublicRangeResponse(
  raw: unknown,
  rangeKey: string,
): GitHubYearData | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as {
    total?: Record<string, unknown>;
    contributions?: unknown;
  };
  if (!Array.isArray(obj.contributions) || obj.contributions.length === 0) {
    return null;
  }

  const days: GitHubContributionDay[] = [];
  for (const item of obj.contributions) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(rec.date)) {
      continue;
    }
    const count = Math.max(0, Math.floor(Number(rec.count) || 0));
    days.push({
      date: rec.date,
      count,
      level: clampLevel(rec.level),
    });
  }
  if (days.length === 0) return null;

  days.sort((a, b) => a.date.localeCompare(b.date));

  const totalKey = rangeKey === "last" ? "lastYear" : rangeKey;
  const apiTotal = obj.total?.[totalKey];
  const computedTotal = days.reduce((sum, d) => sum + d.count, 0);
  const total =
    typeof apiTotal === "number" && Number.isFinite(apiTotal)
      ? apiTotal
      : computedTotal;

  return { total, days };
}

interface GraphQLCalendarNode {
  totalContributions: number;
  weeks: Array<{
    contributionDays: Array<{
      date: string;
      contributionCount: number;
      contributionLevel: string;
    }>;
  }>;
}

function mapGraphQLCalendar(cal: GraphQLCalendarNode): GitHubYearData {
  const days: GitHubContributionDay[] = [];
  for (const week of cal.weeks) {
    for (const d of week.contributionDays) {
      days.push({
        date: d.date,
        count: Math.max(0, d.contributionCount),
        level: GRAPHQL_LEVEL_MAP[d.contributionLevel] ?? 0,
      });
    }
  }
  days.sort((a, b) => a.date.localeCompare(b.date));
  return {
    total: cal.totalContributions,
    days,
  };
}

async function fetchFromGitHubGraphQL(
  username: string,
  token: string,
): Promise<GitHubContributionsPayload | null> {
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    "User-Agent": "renyxin-astro-site",
  };

  // 第 1 次查询：获取滚动过去一年数据与有贡献的年份列表
  const initQuery = `
    query($login: String!) {
      user(login: $login) {
        login
        url
        contributionsCollection {
          contributionYears
          contributionCalendar {
            totalContributions
            weeks {
              contributionDays {
                date
                contributionCount
                contributionLevel
              }
            }
          }
        }
      }
    }
  `;

  const initRes = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers,
    body: JSON.stringify({ query: initQuery, variables: { login: username } }),
    signal: AbortSignal.timeout(8000),
  });
  if (!initRes.ok) return null;

  const initJson = (await initRes.json()) as {
    data?: {
      user?: {
        login: string;
        url: string;
        contributionsCollection: {
          contributionYears: number[];
          contributionCalendar: GraphQLCalendarNode;
        };
      };
    };
  };

  const user = initJson.data?.user;
  if (!user) return null;

  const years = (user.contributionsCollection.contributionYears ?? [])
    .filter((y) => Number.isInteger(y) && y >= 2008 && y <= 2100)
    .sort((a, b) => b - a)
    .slice(0, MAX_DISPLAY_YEARS);

  const byYear: Record<string, GitHubYearData> = {
    last: mapGraphQLCalendar(user.contributionsCollection.contributionCalendar),
  };

  // 第 2 次查询：用别名一次拉取所有年份的日历
  if (years.length > 0) {
    const yearFragments = years
      .map(
        (y) => `
        y${y}: contributionsCollection(from: "${y}-01-01T00:00:00Z", to: "${y}-12-31T23:59:59Z") {
          contributionCalendar {
            totalContributions
            weeks {
              contributionDays {
                date
                contributionCount
                contributionLevel
              }
            }
          }
        }`,
      )
      .join("\n");

    const yearsQuery = `
      query($login: String!) {
        user(login: $login) {
          ${yearFragments}
        }
      }
    `;

    const yearsRes = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers,
      body: JSON.stringify({
        query: yearsQuery,
        variables: { login: username },
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (yearsRes.ok) {
      const yearsJson = (await yearsRes.json()) as {
        data?: {
          user?: Record<string, { contributionCalendar?: GraphQLCalendarNode }>;
        };
      };
      const yearNodes = yearsJson.data?.user ?? {};
      for (const y of years) {
        const cal = yearNodes[`y${y}`]?.contributionCalendar;
        if (cal) byYear[String(y)] = mapGraphQLCalendar(cal);
      }
    }
  }

  return {
    username: user.login,
    profileUrl: user.url,
    fetchedAt: new Date().toISOString(),
    years,
    byYear,
    source: "graphql",
  };
}

async function fetchFromPublicApi(
  username: string,
): Promise<GitHubContributionsPayload | null> {
  const encoded = encodeURIComponent(username);
  const [lastRes, allRes] = await Promise.all([
    fetch(`${PUBLIC_API_BASE}/${encoded}?y=last`, {
      signal: AbortSignal.timeout(5000),
    }),
    fetch(`${PUBLIC_API_BASE}/${encoded}`, {
      signal: AbortSignal.timeout(5000),
    }),
  ]);
  if (!lastRes.ok) return null;

  const lastData = parsePublicRangeResponse(await lastRes.json(), "last");
  if (!lastData) return null;

  const byYear: Record<string, GitHubYearData> = { last: lastData };
  let years: number[] = [];

  if (allRes.ok) {
    const allJson = (await allRes.json()) as {
      total?: Record<string, unknown>;
      contributions?: Array<{ date: string; count: number; level: number }>;
    };
    years = Object.keys(allJson.total ?? {})
      .map(Number)
      .filter((y) => Number.isInteger(y) && y >= 2008 && y <= 2100)
      .sort((a, b) => b - a)
      .slice(0, MAX_DISPLAY_YEARS);

    const allDays = Array.isArray(allJson.contributions)
      ? allJson.contributions
      : [];
    for (const y of years) {
      const prefix = `${y}-`;
      const days = allDays
        .filter((d) => typeof d.date === "string" && d.date.startsWith(prefix))
        .map((d) => ({
          date: d.date,
          count: Math.max(0, Math.floor(Number(d.count) || 0)),
          level: clampLevel(d.level),
        }))
        .sort((a, b) => a.date.localeCompare(b.date));
      if (days.length > 0) {
        const apiTotal = allJson.total?.[String(y)];
        const total =
          typeof apiTotal === "number" && Number.isFinite(apiTotal)
            ? apiTotal
            : days.reduce((s, d) => s + d.count, 0);
        byYear[String(y)] = { total, days };
      }
    }
  }

  return {
    username,
    profileUrl: `https://github.com/${username}`,
    fetchedAt: new Date().toISOString(),
    years,
    byYear,
    source: "public-api",
  };
}

/**
 * 在 Astro 构建期加载指定用户的 GitHub 贡献数据（GraphQL → 公开 API → 本地快照）。
 */
export async function loadGitHubContributions(
  username: string,
): Promise<GitHubContributionsPayload> {
  const nodeEnv = (
    globalThis as { process?: { env?: Record<string, string | undefined> } }
  ).process?.env;
  const token = nodeEnv?.GITHUB_TOKEN || import.meta.env.GITHUB_TOKEN;

  if (token) {
    try {
      const data = await fetchFromGitHubGraphQL(username, token);
      if (data) return data;
    } catch {
      // 静默降级到下一数据源
    }
  }

  try {
    const data = await fetchFromPublicApi(username);
    if (data) return data;
  } catch {
    // 静默降级到本地快照
  }

  const snap = fallbackSnapshot as unknown as GitHubContributionsPayload;
  if (snap.username.toLowerCase() === username.toLowerCase()) {
    return { ...snap, source: "snapshot" };
  }

  return {
    username,
    profileUrl: `https://github.com/${username}`,
    fetchedAt: new Date().toISOString(),
    years: [],
    byYear: { last: { total: 0, days: [] } },
    source: "snapshot",
  };
}

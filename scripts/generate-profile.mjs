#!/usr/bin/env node
/**
 * jsongmax GitHub Profile Live SVG & Telemetry Generator
 * Zero external dependencies (Node.js 20+ built-in fetch & fs)
 *
 * Usage:
 *   node scripts/generate-profile.mjs            # Fetch live GitHub data & generate all SVGs
 *   node scripts/generate-profile.mjs --offline  # Regenerate SVGs from cached data/profile-data.json
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const ASSETS_DIR = path.join(ROOT_DIR, 'assets');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const DATA_FILE = path.join(DATA_DIR, 'profile-data.json');

const USERNAME = process.env.GITHUB_USER || 'jsongmax';
function resolveGitHubToken() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN.trim();
  try {
    return execFileSync('gh', ['auth', 'token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}
const GITHUB_TOKEN = resolveGitHubToken();
const OFFLINE = process.argv.includes('--offline');

const SANS_FONT = "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif";
const MONO_FONT = "'JetBrains Mono', 'Fira Code', 'Cascadia Code', Consolas, 'SFMono-Regular', monospace";

const LANG_COLORS = {
  Go: '#00ADD8',
  TypeScript: '#38BDF8',
  Vue: '#34D399',
  JavaScript: '#FACC15',
  CSS: '#C084FC',
  Kotlin: '#FB923C',
  Python: '#60A5FA',
  HTML: '#F472B6',
  Dockerfile: '#2DD4BF',
  Shell: '#94A3B8',
};

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtNum(n) {
  return Number(n || 0).toLocaleString('en-US');
}

function formatRepoLangs(repo, suffix = '') {
  const langs = repo?.languages || {};
  const total = Object.values(langs).reduce((a, b) => a + b, 0);
  if (!total) return suffix;
  const top = Object.entries(langs)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([k, v]) => `${k.toUpperCase()} ${((v / total) * 100).toFixed(1)}%`);
  if (suffix) top.push(suffix);
  return top.join(' · ');
}

function formatDate(d = new Date()) {
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

async function ghJson(url) {
  const headers = {
    'User-Agent': 'jsongmax-profile-generator',
    Accept: 'application/vnd.github+json',
  };
  if (GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${GITHUB_TOKEN}`;
  }
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
  if (!res.ok) {
    throw new Error(`GitHub API ${res.status} for ${url}`);
  }
  return res.json();
}

async function fetchContributionsViaGraphQL(username) {
  if (!GITHUB_TOKEN) throw new Error('No token for GraphQL');
  const query = `
    query($login: String!) {
      user(login: $login) {
        contributionsCollection {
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
    }`;
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      'User-Agent': 'jsongmax-profile-generator',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${GITHUB_TOKEN}`,
    },
    body: JSON.stringify({ query, variables: { login: username } }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`GraphQL ${res.status}`);
  const json = await res.json();
  const cal = json?.data?.user?.contributionsCollection?.contributionCalendar;
  if (!cal) throw new Error('Empty GraphQL contributionCalendar');

  const levelMap = {
    NONE: 0,
    FIRST_QUARTILE: 1,
    SECOND_QUARTILE: 2,
    THIRD_QUARTILE: 3,
    FOURTH_QUARTILE: 4,
  };
  const days = [];
  const monthMap = new Map();
  for (const w of cal.weeks || []) {
    for (const d of w.contributionDays || []) {
      const level = levelMap[d.contributionLevel] ?? 0;
      const count = d.contributionCount || 0;
      days.push({ date: d.date, level, count });
      const ym = d.date.slice(0, 7);
      monthMap.set(ym, (monthMap.get(ym) || 0) + count);
    }
  }
  days.sort((a, b) => a.date.localeCompare(b.date));
  const activeDays = days.filter((d) => d.count > 0 || d.level > 0).length;
  const monthlySeries = Array.from(monthMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-12)
    .map(([month, score]) => ({ month, score }));

  return {
    totalLastYear: cal.totalContributions || 0,
    activeDays,
    days,
    monthlySeries,
  };
}

async function fetchContributions(username) {
  try {
    return await fetchContributionsViaGraphQL(username);
  } catch (gqlErr) {
    if (GITHUB_TOKEN) {
      console.warn(`[warn] GraphQL contributions failed (${gqlErr.message}), trying HTML fallback...`);
    }
  }
  const res = await fetch(`https://github.com/users/${username}/contributions`, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; jsongmax-profile-generator)' },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Contributions fetch ${res.status}`);
  const html = await res.text();

  const totalMatch = html.match(/([0-9,]+)\s+contributions\s+in\s+the\s+last\s+year/i);
  const totalLastYear = totalMatch ? Number(totalMatch[1].replace(/,/g, '')) : 0;

  const dayRegex = /data-date="(\d{4}-\d{2}-\d{2})"[^>]*data-level="(\d)"/g;
  const days = [];
  let match;
  while ((match = dayRegex.exec(html)) !== null) {
    days.push({ date: match[1], level: Number(match[2]) });
  }
  days.sort((a, b) => a.date.localeCompare(b.date));

  const activeDays = days.filter((d) => d.level > 0).length;

  // Build 12 monthly intensity buckets from levels
  const monthMap = new Map();
  for (const d of days) {
    const ym = d.date.slice(0, 7);
    const weight = [0, 1, 3, 6, 10][d.level] || 0;
    monthMap.set(ym, (monthMap.get(ym) || 0) + weight);
  }
  const monthlySeries = Array.from(monthMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-12)
    .map(([month, score]) => ({ month, score }));

  return { totalLastYear, activeDays, days, monthlySeries };
}

async function collectLiveData() {
  console.log(`[sync] Fetching live GitHub data for @${USERNAME}...`);
  const [user, repos] = await Promise.all([
    ghJson(`https://api.github.com/users/${USERNAME}`),
    ghJson(`https://api.github.com/users/${USERNAME}/repos?per_page=100&sort=updated`),
  ]);

  const ownRepos = repos.filter((r) => !r.fork);
  const repoMap = {};
  for (const r of ownRepos) {
    repoMap[r.name] = {
      name: r.name,
      description: r.description || '',
      html_url: r.html_url,
      homepage: r.homepage || '',
      language: r.language || '',
      stars: r.stargazers_count || 0,
      forks: r.forks_count || 0,
      open_issues: r.open_issues_count || 0,
      topics: r.topics || [],
      pushed_at: r.pushed_at,
      created_at: r.created_at,
      size: r.size || 0,
      languages: {},
      latest_release: null,
      release_count: 0,
      downloads: 0,
    };
  }

  // Fetch languages for own repos
  const langTotals = {};
  await Promise.all(
    ownRepos.map(async (r) => {
      try {
        const langs = await ghJson(r.languages_url);
        repoMap[r.name].languages = langs;
        for (const [k, v] of Object.entries(langs)) {
          langTotals[k] = (langTotals[k] || 0) + v;
        }
      } catch (e) {
        console.warn(`[warn] languages failed for ${r.name}: ${e.message}`);
      }
    })
  );

  // Fetch releases & download counts for key repos
  const releaseRepos = [
    'oci-core',
    'instaDeck',
    'trilium-nova',
    'terraMaster-CVE-2022-24990',
    'F5-BIG-IP-TOOLS',
    'Fortinet-CVE-2022-40684',
    'hex-mail',
    'moemail-go',
    'replit2api',
  ];
  let totalDownloads = 0;
  let totalReleases = 0;
  await Promise.all(
    releaseRepos.map(async (name) => {
      if (!repoMap[name]) return;
      try {
        const rels = await ghJson(`https://api.github.com/repos/${USERNAME}/${name}/releases?per_page=100`);
        if (Array.isArray(rels) && rels.length > 0) {
          let dl = 0;
          for (const rel of rels) {
            for (const asset of rel.assets || []) {
              dl += asset.download_count || 0;
            }
          }
          repoMap[name].release_count = rels.length;
          repoMap[name].latest_release = rels[0].tag_name;
          repoMap[name].downloads = dl;
          totalDownloads += dl;
          totalReleases += rels.length;
        }
      } catch (e) {
        console.warn(`[warn] releases failed for ${name}: ${e.message}`);
      }
    })
  );

  let prevData = null;
  if (fs.existsSync(DATA_FILE)) {
    try { prevData = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch {}
  }

  let contributions = prevData?.contributions?.days?.length
    ? prevData.contributions
    : { totalLastYear: 226, activeDays: 48, days: [], monthlySeries: [] };
  try {
    const freshContrib = await fetchContributions(USERNAME);
    if (freshContrib.days && freshContrib.days.length > 0) {
      contributions = freshContrib;
    }
  } catch (e) {
    console.warn(`[warn] contributions fetch failed: ${e.message}`);
  }

  const ownStars = ownRepos.reduce((s, r) => s + (r.stargazers_count || 0), 0);
  const ownForks = ownRepos.reduce((s, r) => s + (r.forks_count || 0), 0);
  const totalBytes = Object.values(langTotals).reduce((a, b) => a + b, 0);

  const joinedYear = new Date(user.created_at).getUTCFullYear();
  const yearsOnGitHub = Math.max(1, new Date().getUTCFullYear() - joinedYear);

  const languagesRanked = Object.entries(langTotals)
    .sort((a, b) => b[1] - a[1])
    .map(([name, bytes]) => ({
      name,
      bytes,
      pct: totalBytes > 0 ? Number(((bytes / totalBytes) * 100).toFixed(1)) : 0,
      color: LANG_COLORS[name] || '#94A3B8',
    }));

  const data = {
    generatedAt: formatDate(new Date()),
    user: {
      login: user.login,
      name: user.name || 'Json Mar',
      avatar_url: user.avatar_url,
      public_repos: user.public_repos,
      original_repos: ownRepos.length,
      forked_repos: Math.max(0, user.public_repos - ownRepos.length),
      followers: user.followers,
      following: user.following,
      created_at: user.created_at,
      joinedYear,
      yearsOnGitHub,
      blog: 'https://jsongmax.github.io/',
    },
    totals: {
      stars: ownStars,
      forks: ownForks,
      downloads: totalDownloads,
      releases: totalReleases,
      codeBytes: totalBytes,
      codeMB: Number((totalBytes / (1024 * 1024)).toFixed(2)),
    },
    languages: languagesRanked,
    contributions,
    repos: repoMap,
  };

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), 'utf8');
  console.log(`[sync] Saved snapshot to ${path.relative(ROOT_DIR, DATA_FILE)}`);
  return data;
}

// ============================================================================
// 1. HERO BANNER SVG (1000 x 330)
// ============================================================================
function renderHeroBanner(d) {
  const oci = d.repos['oci-core'] || { stars: 105, latest_release: 'v0.8.0' };
  const topLangs = d.languages.slice(0, 4).map((l) => `${l.name} ${l.pct}%`).join(' · ');

  // Perspective grid lines at bottom
  const gridLines = [];
  for (let i = -8; i <= 8; i++) {
    const x1 = 500 + i * 38;
    const x2 = 500 + i * 110;
    gridLines.push(`<line x1="${x1}" y1="248" x2="${x2}" y2="330" stroke="#00F0FF" stroke-opacity="0.11" stroke-width="1"/>`);
  }
  for (const y of [258, 272, 290, 312]) {
    gridLines.push(`<line x1="12" y1="${y}" x2="988" y2="${y}" stroke="#00F0FF" stroke-opacity="0.09" stroke-width="1"/>`);
  }

  // Floating particles
  const particles = [
    { x: 92, y: 270, r: 2.0, c: '#00F0FF', dur: '7.5s', del: '0s' },
    { x: 184, y: 295, r: 1.5, c: '#38BDF8', dur: '9.2s', del: '-2.1s' },
    { x: 276, y: 280, r: 2.2, c: '#10B981', dur: '8.4s', del: '-4.2s' },
    { x: 390, y: 305, r: 1.4, c: '#818CF8', dur: '10.6s', del: '-1.3s' },
    { x: 488, y: 288, r: 2.0, c: '#00F0FF', dur: '7.8s', del: '-5.0s' },
    { x: 575, y: 310, r: 1.6, c: '#F59E0B', dur: '9.8s', del: '-3.4s' },
    { x: 662, y: 276, r: 1.8, c: '#10B981', dur: '8.2s', del: '-6.2s' },
    { x: 744, y: 302, r: 1.5, c: '#38BDF8', dur: '11.0s', del: '-0.8s' },
    { x: 896, y: 284, r: 2.1, c: '#8B5CF6', dur: '8.8s', del: '-2.7s' },
    { x: 942, y: 266, r: 1.4, c: '#00F0FF', dur: '7.2s', del: '-4.9s' },
  ]
    .map(
      (p) =>
        `<circle cx="${p.x}" cy="${p.y}" r="${p.r}" fill="${p.c}" class="particle" style="animation-duration:${p.dur};animation-delay:${p.del}"/>`
    )
    .join('\n    ');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="330" viewBox="0 0 1000 330" role="img" aria-label="Json Mar GitHub Profile Command Deck">
  <defs>
    <linearGradient id="hb-bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#050814"/>
      <stop offset="52%" stop-color="#0A1224"/>
      <stop offset="100%" stop-color="#070D1C"/>
    </linearGradient>
    <radialGradient id="hb-glow-cyan" cx="24%" cy="30%" r="48%">
      <stop offset="0%" stop-color="#00F0FF" stop-opacity="0.22"/>
      <stop offset="55%" stop-color="#0EA5E9" stop-opacity="0.06"/>
      <stop offset="100%" stop-color="#00F0FF" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="hb-glow-indigo" cx="82%" cy="48%" r="40%">
      <stop offset="0%" stop-color="#6366F1" stop-opacity="0.28"/>
      <stop offset="55%" stop-color="#06B6D4" stop-opacity="0.10"/>
      <stop offset="100%" stop-color="#6366F1" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="hb-glow-emerald" cx="56%" cy="88%" r="36%">
      <stop offset="0%" stop-color="#10B981" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="#10B981" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="hb-title-grad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#FFFFFF"/>
      <stop offset="35%" stop-color="#7DD3FC"/>
      <stop offset="68%" stop-color="#00F0FF"/>
      <stop offset="100%" stop-color="#A78BFA"/>
    </linearGradient>
    <linearGradient id="hb-border-grad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#00F0FF" stop-opacity="0.65"/>
      <stop offset="50%" stop-color="#6366F1" stop-opacity="0.35"/>
      <stop offset="100%" stop-color="#10B981" stop-opacity="0.6"/>
    </linearGradient>
    <linearGradient id="hb-scan-beam" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#00F0FF" stop-opacity="0"/>
      <stop offset="50%" stop-color="#00F0FF" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="#00F0FF" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="hb-radar-cone" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#00F0FF" stop-opacity="0.45"/>
      <stop offset="100%" stop-color="#00F0FF" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="hb-orbit-stroke" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#00F0FF"/>
      <stop offset="50%" stop-color="#818CF8"/>
      <stop offset="100%" stop-color="#10B981"/>
    </linearGradient>
    <pattern id="hb-scanlines" width="4" height="4" patternUnits="userSpaceOnUse">
      <rect width="4" height="1" fill="#FFFFFF" fill-opacity="0.035"/>
    </pattern>
    <pattern id="hb-dots" width="24" height="24" patternUnits="userSpaceOnUse">
      <circle cx="2" cy="2" r="0.8" fill="#94A3B8" fill-opacity="0.16"/>
    </pattern>
    <filter id="hb-glow" x="-30%" y="-30%" width="160%" height="160%">
      <feGaussianBlur stdDeviation="4" result="blur"/>
      <feMerge>
        <feMergeNode in="blur"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>
    <clipPath id="hb-clip">
      <rect x="2" y="2" width="996" height="326" rx="18"/>
    </clipPath>
  </defs>

  <style>
    .sans { font-family: ${SANS_FONT}; }
    .mono { font-family: ${MONO_FONT}; }
    @keyframes scanDown {
      0% { transform: translateY(-48px); opacity: 0; }
      10% { opacity: 1; }
      90% { opacity: 1; }
      100% { transform: translateY(340px); opacity: 0; }
    }
    @keyframes floatUp {
      0% { transform: translateY(0px); opacity: 0; }
      15% { opacity: 0.85; }
      85% { opacity: 0.5; }
      100% { transform: translateY(-230px); opacity: 0; }
    }
    @keyframes spinCW {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }
    @keyframes spinCCW {
      from { transform: rotate(360deg); }
      to { transform: rotate(0deg); }
    }
    @keyframes sonar {
      0% { r: 22px; opacity: 0.7; stroke-width: 2px; }
      100% { r: 102px; opacity: 0; stroke-width: 0.4px; }
    }
    @keyframes blink {
      0%, 49% { opacity: 1; }
      50%, 100% { opacity: 0; }
    }
    @keyframes pulseLed {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.35; }
    }
    @keyframes borderRunner {
      0% { stroke-dashoffset: 2660; }
      100% { stroke-dashoffset: 0; }
    }
    @keyframes glitchA {
      0%, 88%, 100% { transform: translate(0, 0); opacity: 0; }
      90% { transform: translate(-2.5px, 0.5px); opacity: 0.55; }
      93% { transform: translate(2px, -0.5px); opacity: 0.45; }
      96% { transform: translate(0, 0); opacity: 0; }
    }
    @keyframes glitchB {
      0%, 89%, 100% { transform: translate(0, 0); opacity: 0; }
      91% { transform: translate(2.5px, -0.5px); opacity: 0.5; }
      94% { transform: translate(-1.5px, 0.5px); opacity: 0.4; }
      97% { transform: translate(0, 0); opacity: 0; }
    }
    @keyframes aurora {
      0%, 100% { opacity: 0.85; }
      50% { opacity: 1; }
    }
    /* 4-line rotating terminal typewriter deck (16s cycle, crisp quick cross-fade) */
    @keyframes line1 {
      0%, 23.5% { opacity: 1; transform: translateY(0px); }
      25%, 98.5% { opacity: 0; transform: translateY(-5px); }
      100% { opacity: 1; transform: translateY(0px); }
    }
    @keyframes line2 {
      0%, 24.5% { opacity: 0; transform: translateY(5px); }
      26%, 48.5% { opacity: 1; transform: translateY(0px); }
      50%, 100% { opacity: 0; transform: translateY(-5px); }
    }
    @keyframes line3 {
      0%, 49.5% { opacity: 0; transform: translateY(5px); }
      51%, 73.5% { opacity: 1; transform: translateY(0px); }
      75%, 100% { opacity: 0; transform: translateY(-5px); }
    }
    @keyframes line4 {
      0%, 74.5% { opacity: 0; transform: translateY(5px); }
      76%, 98% { opacity: 1; transform: translateY(0px); }
      100% { opacity: 0; transform: translateY(-5px); }
    }
    .scan-beam { animation: scanDown 6.5s linear infinite; }
    .particle { animation: floatUp 8s linear infinite; }
    .spin-cw { transform-origin: 812px 168px; animation: spinCW 28s linear infinite; }
    .spin-ccw { transform-origin: 812px 168px; animation: spinCCW 18s linear infinite; }
    .radar-sweep { transform-origin: 812px 168px; animation: spinCW 5.2s linear infinite; }
    .sat-orbit { transform-origin: 812px 168px; animation: spinCW 16s linear infinite; }
    .sonar-1 { animation: sonar 3.6s ease-out infinite; }
    .sonar-2 { animation: sonar 3.6s ease-out 1.8s infinite; }
    .cursor-blink { animation: blink 1s step-end infinite; }
    .led-pulse { animation: pulseLed 2.2s ease-in-out infinite; }
    .border-runner { stroke-dasharray: 210 2450; animation: borderRunner 8.5s linear infinite; }
    .glitch-cyan { animation: glitchA 5.5s ease-in-out infinite; }
    .glitch-violet { animation: glitchB 5.5s ease-in-out infinite; }
    .aurora-layer { animation: aurora 6s ease-in-out infinite; }
    .term-l1 { animation: line1 16s ease-in-out infinite; }
    .term-l2 { animation: line2 16s ease-in-out infinite; }
    .term-l3 { animation: line3 16s ease-in-out infinite; }
    .term-l4 { animation: line4 16s ease-in-out infinite; }
  </style>

  <!-- Outer Obsidian Chassis -->
  <rect x="2" y="2" width="996" height="326" rx="18" fill="url(#hb-bg)"/>

  <g clip-path="url(#hb-clip)">
    <!-- Ambient Nebula Glows -->
    <g class="aurora-layer">
      <rect x="0" y="0" width="1000" height="330" fill="url(#hb-glow-cyan)"/>
      <rect x="0" y="0" width="1000" height="330" fill="url(#hb-glow-indigo)"/>
      <rect x="0" y="0" width="1000" height="330" fill="url(#hb-glow-emerald)"/>
    </g>

    <!-- Subtle Dot Matrix + Perspective Cyber Floor -->
    <rect x="0" y="0" width="1000" height="330" fill="url(#hb-dots)"/>
    <line x1="12" y1="248" x2="988" y2="248" stroke="#00F0FF" stroke-opacity="0.22" stroke-width="1"/>
    ${gridLines.join('\n    ')}

    <!-- Floating Particles -->
    ${particles}

    <!-- Holographic Orbital Telemetry Core (Right) -->
    <g>
      <!-- Sonar Ripples -->
      <circle cx="812" cy="168" r="22" fill="none" stroke="#00F0FF" class="sonar-1"/>
      <circle cx="812" cy="168" r="22" fill="none" stroke="#818CF8" class="sonar-2"/>

      <!-- Static Reference Rings -->
      <circle cx="812" cy="168" r="118" fill="none" stroke="#38BDF8" stroke-opacity="0.14" stroke-width="1"/>
      <circle cx="812" cy="168" r="88" fill="none" stroke="#818CF8" stroke-opacity="0.18" stroke-width="1" stroke-dasharray="3 6"/>
      <circle cx="812" cy="168" r="56" fill="none" stroke="#10B981" stroke-opacity="0.22" stroke-width="1"/>

      <!-- Crosshair Axes -->
      <line x1="680" y1="168" x2="944" y2="168" stroke="#00F0FF" stroke-opacity="0.14" stroke-width="1" stroke-dasharray="4 6"/>
      <line x1="812" y1="36" x2="812" y2="300" stroke="#00F0FF" stroke-opacity="0.14" stroke-width="1" stroke-dasharray="4 6"/>

      <!-- Rotating Radar Sweep Cone -->
      <g class="radar-sweep">
        <path d="M 812 168 L 812 56 A 112 112 0 0 1 908 112 Z" fill="url(#hb-radar-cone)"/>
        <line x1="812" y1="168" x2="812" y2="56" stroke="#00F0FF" stroke-width="1.6" stroke-opacity="0.85" filter="url(#hb-glow)"/>
      </g>

      <!-- Outer Rotating Dashed Compass Ring -->
      <g class="spin-cw">
        <circle cx="812" cy="168" r="108" fill="none" stroke="url(#hb-orbit-stroke)" stroke-width="2" stroke-dasharray="32 16 8 16 52 24" stroke-linecap="round"/>
        <circle cx="812" cy="60" r="3.2" fill="#00F0FF" filter="url(#hb-glow)"/>
        <circle cx="920" cy="168" r="2.6" fill="#10B981"/>
        <circle cx="812" cy="276" r="3.0" fill="#818CF8"/>
      </g>

      <!-- Inner Counter-Rotating Precision Arcs -->
      <g class="spin-ccw">
        <circle cx="812" cy="168" r="76" fill="none" stroke="#38BDF8" stroke-width="2.2" stroke-dasharray="46 34 18 34" stroke-linecap="round" stroke-opacity="0.75"/>
        <circle cx="812" cy="168" r="44" fill="none" stroke="#10B981" stroke-width="1.5" stroke-dasharray="14 14" stroke-opacity="0.7"/>
      </g>

      <!-- Orbiting Domain Satellites -->
      <g class="sat-orbit">
        <g transform="translate(812, 80)">
          <rect x="-18" y="-10" width="36" height="20" rx="6" fill="#071324" stroke="#00F0FF" stroke-width="1"/>
          <text x="0" y="3.5" text-anchor="middle" fill="#7DD3FC" font-size="9.5" font-weight="700" class="mono">GO</text>
        </g>
        <g transform="translate(900, 168)">
          <rect x="-18" y="-10" width="36" height="20" rx="6" fill="#0F1028" stroke="#A78BFA" stroke-width="1"/>
          <text x="0" y="3.5" text-anchor="middle" fill="#DDD6FE" font-size="9.5" font-weight="700" class="mono">AI</text>
        </g>
        <g transform="translate(812, 256)">
          <rect x="-20" y="-10" width="40" height="20" rx="6" fill="#061B17" stroke="#10B981" stroke-width="1"/>
          <text x="0" y="3.5" text-anchor="middle" fill="#6EE7B7" font-size="9.5" font-weight="700" class="mono">OCI</text>
        </g>
        <g transform="translate(724, 168)">
          <rect x="-20" y="-10" width="40" height="20" rx="6" fill="#1F1508" stroke="#F59E0B" stroke-width="1"/>
          <text x="0" y="3.5" text-anchor="middle" fill="#FDE68A" font-size="9.5" font-weight="700" class="mono">SEC</text>
        </g>
      </g>

      <!-- Central Hexagonal Core -->
      <polygon points="812,138 838,153 838,183 812,198 786,183 786,153" fill="#081428" stroke="#00F0FF" stroke-width="1.8" filter="url(#hb-glow)"/>
      <polygon points="812,146 831,157 831,179 812,190 793,179 793,157" fill="#0E223D" stroke="#38BDF8" stroke-opacity="0.5" stroke-width="1"/>
      <text x="812" y="166" text-anchor="middle" fill="#FFFFFF" font-size="11" font-weight="800" letter-spacing="1.2" class="mono">CORE</text>
      <text x="812" y="180" text-anchor="middle" fill="#00F0FF" font-size="8.5" font-weight="600" class="mono">ONLINE</text>
    </g>

    <!-- Left Content Deck -->
    <!-- Top Live Telemetry Status Bar -->
    <g transform="translate(42, 30)">
      <rect x="0" y="0" width="296" height="26" rx="13" fill="#091529" fill-opacity="0.9" stroke="#10B981" stroke-opacity="0.45" stroke-width="1"/>
      <circle cx="15" cy="13" r="4" fill="#10B981" class="led-pulse" filter="url(#hb-glow)"/>
      <text x="27" y="16.5" fill="#6EE7B7" font-size="10.5" font-weight="600" letter-spacing="0.8" class="mono">SYS::ONLINE // SYNC ${esc(d.generatedAt)}</text>

      <rect x="308" y="0" width="232" height="26" rx="13" fill="#0B1326" fill-opacity="0.9" stroke="#38BDF8" stroke-opacity="0.35" stroke-width="1"/>
      <text x="322" y="16.5" fill="#93C5FD" font-size="10.5" font-weight="600" letter-spacing="0.5" class="mono">ACTIVE: oci-core ${esc(oci.latest_release || 'v0.8.0')}</text>
    </g>

    <!-- Main Cyber Glitch Hero Title -->
    <g transform="translate(42, 118)">
      <!-- Chromatic Glitch Ghost Layers -->
      <text x="0" y="0" fill="#00F0FF" font-size="52" font-weight="900" letter-spacing="2.5" class="sans glitch-cyan">JSON MAR</text>
      <text x="0" y="0" fill="#C084FC" font-size="52" font-weight="900" letter-spacing="2.5" class="sans glitch-violet">JSON MAR</text>
      <!-- Primary Sharp Title -->
      <text x="0" y="0" fill="url(#hb-title-grad)" font-size="52" font-weight="900" letter-spacing="2.5" class="sans">JSON MAR</text>

      <!-- @jsongmax Handle Pill -->
      <rect x="336" y="-34" width="136" height="30" rx="8" fill="#0B1830" stroke="#00F0FF" stroke-opacity="0.55" stroke-width="1.2"/>
      <text x="404" y="-14" text-anchor="middle" fill="#00F0FF" font-size="14" font-weight="700" letter-spacing="0.8" class="mono">@jsongmax</text>
    </g>

    <!-- Role Subtitle -->
    <g transform="translate(44, 152)">
      <text x="0" y="0" fill="#E2E8F0" font-size="17" font-weight="600" letter-spacing="0.8" class="sans">AI 开发工程师</text>
      <text x="122" y="0" fill="#00F0FF" font-size="17" font-weight="700" class="mono">/</text>
      <text x="142" y="0" fill="#CBD5E1" font-size="17" font-weight="600" letter-spacing="0.8" class="sans">自托管工具建造者</text>
      <text x="296" y="0" fill="#10B981" font-size="17" font-weight="700" class="mono">/</text>
      <text x="316" y="0" fill="#CBD5E1" font-size="17" font-weight="600" letter-spacing="0.8" class="sans">网络安全爱好者</text>
    </g>

    <!-- Core Philosophy Line -->
    <text x="44" y="181" fill="#94A3B8" font-size="12.5" class="sans">专注将复杂的云运维、AI 路由与边缘服务，打磨成开箱即用的单二进制与零漂移自托管系统。</text>

    <!-- Animated Multi-Line Live Terminal Box -->
    <g transform="translate(42, 200)">
      <rect x="0" y="0" width="596" height="44" rx="10" fill="#040812" fill-opacity="0.92" stroke="#1E3A5F" stroke-width="1.2"/>
      <rect x="0" y="0" width="5" height="44" rx="2.5" fill="#00F0FF"/>
      <!-- Terminal Line 1 -->
      <g class="term-l1">
        <text x="18" y="27" fill="#10B981" font-size="12.5" font-weight="700" class="mono">$</text>
        <text x="32" y="27" fill="#38BDF8" font-size="12.5" font-weight="700" class="mono">whoami</text>
        <text x="92" y="27" fill="#64748B" font-size="12.5" class="mono">→</text>
        <text x="112" y="27" fill="#E2E8F0" font-size="12.5" class="mono">AI Engineer · Self-Hosted Infrastructure Architect</text>
      </g>
      <!-- Terminal Line 2 -->
      <g class="term-l2">
        <text x="18" y="27" fill="#10B981" font-size="12.5" font-weight="700" class="mono">$</text>
        <text x="32" y="27" fill="#A78BFA" font-size="12.5" font-weight="700" class="mono">stack</text>
        <text x="86" y="27" fill="#64748B" font-size="12.5" class="mono">→</text>
        <text x="106" y="27" fill="#E2E8F0" font-size="12.5" class="mono">${esc(topLangs)}</text>
      </g>
      <!-- Terminal Line 3 -->
      <g class="term-l3">
        <text x="18" y="27" fill="#10B981" font-size="12.5" font-weight="700" class="mono">$</text>
        <text x="32" y="27" fill="#F59E0B" font-size="12.5" font-weight="700" class="mono">ship</text>
        <text x="80" y="27" fill="#64748B" font-size="12.5" class="mono">→</text>
        <text x="100" y="27" fill="#E2E8F0" font-size="12.5" class="mono">Single-Binary Go Panels · CF Workers · AI Gateways</text>
      </g>
      <!-- Terminal Line 4 -->
      <g class="term-l4">
        <text x="18" y="27" fill="#10B981" font-size="12.5" font-weight="700" class="mono">$</text>
        <text x="32" y="27" fill="#00F0FF" font-size="12.5" font-weight="700" class="mono">projects</text>
        <text x="104" y="27" fill="#64748B" font-size="12.5" class="mono">→</text>
        <text x="124" y="27" fill="#E2E8F0" font-size="12.5" class="mono">oci-core (${oci.stars}★) · instaDeck · hex-mail · replit2api</text>
      </g>
      <!-- Blinking Phosphor Block Cursor -->
      <rect x="572" y="15" width="9" height="15" rx="1.5" fill="#10B981" class="cursor-blink" filter="url(#hb-glow)"/>
    </g>

    <!-- Bottom Telemetry Chips -->
    <g transform="translate(42, 264)">
      <rect x="0" y="0" width="166" height="32" rx="8" fill="#0B1528" fill-opacity="0.88" stroke="#1E293B" stroke-width="1"/>
      <text x="14" y="20" fill="#7DD3FC" font-size="11.5" font-weight="700" class="mono">SINCE ${d.user.joinedYear}</text>
      <text x="102" y="20" fill="#94A3B8" font-size="11" class="mono">· ${d.user.yearsOnGitHub}+ YRS</text>

      <rect x="178" y="0" width="174" height="32" rx="8" fill="#0B1528" fill-opacity="0.88" stroke="#1E293B" stroke-width="1"/>
      <text x="192" y="20" fill="#FBBF24" font-size="11.5" font-weight="700" class="mono">★ ${fmtNum(d.totals.stars)}</text>
      <text x="248" y="20" fill="#94A3B8" font-size="11" class="mono">OWN STARS</text>

      <rect x="364" y="0" width="206" height="32" rx="8" fill="#0B1528" fill-opacity="0.88" stroke="#1E293B" stroke-width="1"/>
      <text x="378" y="20" fill="#34D399" font-size="11.5" font-weight="700" class="mono">↓ ${fmtNum(d.totals.downloads)}+</text>
      <text x="454" y="20" fill="#94A3B8" font-size="11" class="mono">RELEASE DL</text>
    </g>

    <!-- Gliding Laser Scan Beam -->
    <rect x="0" y="0" width="1000" height="44" fill="url(#hb-scan-beam)" class="scan-beam"/>
    <!-- Subtle CRT Scanlines -->
    <rect x="0" y="0" width="1000" height="330" fill="url(#hb-scanlines)"/>
  </g>

  <!-- Crisp Glass Border + Animated Perimeter Energy Beam -->
  <rect x="2" y="2" width="996" height="326" rx="18" fill="none" stroke="url(#hb-border-grad)" stroke-width="1.4"/>
  <rect x="2" y="2" width="996" height="326" rx="18" fill="none" stroke="#00F0FF" stroke-width="2.2" stroke-linecap="round" class="border-runner" filter="url(#hb-glow)"/>

  <!-- HUD Corner Targeting Brackets -->
  <path d="M 16 32 L 16 16 L 32 16" fill="none" stroke="#00F0FF" stroke-width="2" stroke-linecap="round"/>
  <path d="M 968 16 L 984 16 L 984 32" fill="none" stroke="#00F0FF" stroke-width="2" stroke-linecap="round"/>
  <path d="M 16 298 L 16 314 L 32 314" fill="none" stroke="#10B981" stroke-width="2" stroke-linecap="round"/>
  <path d="M 968 314 L 984 314 L 984 298" fill="none" stroke="#10B981" stroke-width="2" stroke-linecap="round"/>
</svg>`;
}

// ============================================================================
// 2. LIVE TELEMETRY KPI COMMAND BAR (1000 x 146)
// ============================================================================
function renderStatsHud(d) {
  const ociStars = d.repos['oci-core']?.stars ?? 105;
  const pods = [
    {
      label: 'ORIGINAL STARS',
      value: `${fmtNum(d.totals.stars)}`,
      suffix: '★',
      sub: `oci-core ${ociStars}★ 领跑`,
      accent: '#00F0FF',
      accentSoft: '#083344',
      fillPct: 86,
      delay: '0s',
    },
    {
      label: 'RELEASE DOWNLOADS',
      value: `${fmtNum(d.totals.downloads)}`,
      suffix: '+',
      sub: `${d.totals.releases} 个正式发行版本`,
      accent: '#10B981',
      accentSoft: '#064E3B',
      fillPct: 92,
      delay: '0.6s',
    },
    {
      label: 'PUBLIC REPOS',
      value: `${d.user.public_repos}`,
      suffix: '',
      sub: `${d.user.original_repos} 原创 · ${d.user.forked_repos} 精选`,
      accent: '#A78BFA',
      accentSoft: '#2E1065',
      fillPct: 74,
      delay: '1.2s',
    },
    {
      label: 'YEAR CONTRIBUTIONS',
      value: `${fmtNum(d.contributions.totalLastYear)}`,
      suffix: '',
      sub: `近一年 ${d.contributions.activeDays} 个活跃日`,
      accent: '#F59E0B',
      accentSoft: '#451A03',
      fillPct: 78,
      delay: '1.8s',
    },
    {
      label: 'ORIGINAL CODEBASE',
      value: `${d.totals.codeMB}`,
      suffix: 'MB',
      sub: `${d.user.joinedYear} 至今 · ${d.user.yearsOnGitHub}+ 年`,
      accent: '#38BDF8',
      accentSoft: '#0C4A6E',
      fillPct: 84,
      delay: '2.4s',
    },
  ];

  const cardW = 188;
  const gap = 12;
  const startX = 6;

  const podSvgs = pods
    .map((p, idx) => {
      const x = startX + idx * (cardW + gap);
      const barW = Math.round((cardW - 36) * (p.fillPct / 100));
      return `
  <g transform="translate(${x}, 10)">
    <rect x="0" y="0" width="${cardW}" height="126" rx="14" fill="url(#sh-card)" stroke="${p.accent}" stroke-opacity="0.28" stroke-width="1.2"/>
    <!-- Top Glowing Accent Rail -->
    <rect x="16" y="0" width="64" height="2.6" rx="1.3" fill="${p.accent}" filter="url(#sh-glow)"/>
    <!-- Pulsing Corner Beacon -->
    <circle cx="${cardW - 18}" cy="20" r="3.5" fill="${p.accent}" class="pulse" style="animation-delay:${p.delay}"/>
    <!-- Label -->
    <text x="18" y="24" fill="#94A3B8" font-size="9.5" font-weight="700" letter-spacing="1.0" class="mono">${esc(p.label)}</text>
    <!-- Main Big KPI Value -->
    <text x="18" y="68" fill="#F8FAFC" font-size="31" font-weight="800" class="mono">${esc(p.value)}<tspan fill="${p.accent}" font-size="18" font-weight="700" dx="3">${esc(p.suffix)}</tspan></text>
    <!-- Subtitle -->
    <text x="18" y="90" fill="#CBD5E1" font-size="11.2" class="sans">${esc(p.sub)}</text>
    <!-- Animated Energy Bar -->
    <rect x="18" y="104" width="${cardW - 36}" height="5" rx="2.5" fill="#111C33"/>
    <rect x="18" y="104" width="${barW}" height="5" rx="2.5" fill="${p.accent}" fill-opacity="0.85"/>
    <rect x="18" y="104" width="28" height="5" rx="2.5" fill="#FFFFFF" fill-opacity="0.7" class="sheen" style="animation-delay:${p.delay}"/>
  </g>`;
    })
    .join('\n');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="146" viewBox="0 0 1000 146" role="img" aria-label="GitHub Live Telemetry Stats">
  <defs>
    <linearGradient id="sh-card" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0A1122"/>
      <stop offset="100%" stop-color="#060A15"/>
    </linearGradient>
    <filter id="sh-glow" x="-40%" y="-40%" width="180%" height="180%">
      <feGaussianBlur stdDeviation="2.5" result="b"/>
      <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
  </defs>
  <style>
    .sans { font-family: ${SANS_FONT}; }
    .mono { font-family: ${MONO_FONT}; }
    @keyframes pulseDot {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.25; }
    }
    @keyframes slideSheen {
      0% { transform: translateX(0px); opacity: 0; }
      18% { opacity: 0.75; }
      82% { opacity: 0.75; }
      100% { transform: translateX(118px); opacity: 0; }
    }
    .pulse { animation: pulseDot 2.4s ease-in-out infinite; }
    .sheen { animation: slideSheen 3.8s ease-in-out infinite; }
  </style>
  ${podSvgs}
</svg>`;
}

// ============================================================================
// 3. FLAGSHIP PROJECT SPOTLIGHT — oci-core (1000 x 296)
// ============================================================================
function renderProjectOciCore(d) {
  const r = d.repos['oci-core'] || {
    stars: 105,
    forks: 9,
    downloads: 1160,
    release_count: 36,
    latest_release: 'v0.8.0',
    languages: { Go: 1766499, Vue: 732009, TypeScript: 586758 },
  };
  const langs = r.languages || {};
  const totalL = Object.values(langs).reduce((a, b) => a + b, 0) || 1;
  const goPct = ((langs.Go || 0) / totalL * 100).toFixed(1);
  const vuePct = ((langs.Vue || 0) / totalL * 100).toFixed(1);
  const tsPct = ((langs.TypeScript || 0) / totalL * 100).toFixed(1);

  const barTotal = 524;
  const goW = Math.round(barTotal * ((langs.Go || 0) / totalL));
  const vueW = Math.round(barTotal * ((langs.Vue || 0) / totalL));
  const tsW = Math.max(20, barTotal - goW - vueW);

  const chips = [
    { x: 0, y: 0, text: '单二进制 go:embed + Docker', dot: '#00F0FF' },
    { x: 180, y: 0, text: '自研 RSA-SHA256 零 SDK', dot: '#38BDF8' },
    { x: 360, y: 0, text: '容量监控 & 自动守候', dot: '#10B981' },
    { x: 0, y: 32, text: '多租户聚合 + SSE 实时推送', dot: '#818CF8' },
    { x: 180, y: 32, text: 'Argon2id + TOTP + 双审计', dot: '#F59E0B' },
    { x: 360, y: 32, text: '账单分析 & 引导卷救援', dot: '#F472B6' },
  ]
    .map(
      (c) => `
      <g transform="translate(${c.x}, ${c.y})">
        <rect x="0" y="0" width="172" height="25" rx="6" fill="#0B162C" stroke="#1E3A5F" stroke-width="1"/>
        <circle cx="11" cy="12.5" r="3" fill="${c.dot}"/>
        <text x="21" y="16" fill="#E2E8F0" font-size="10.8" font-weight="500" class="sans">${esc(c.text)}</text>
      </g>`
    )
    .join('');

  // Equalizer bars for live telemetry mini-chart
  const eqBars = [14, 24, 18, 30, 22, 34, 26, 20, 32, 28, 16, 29, 24, 19, 27, 21]
    .map((h, i) => {
      const bx = 18 + i * 21;
      const dur = (1.6 + (i % 5) * 0.35).toFixed(2);
      const minH = Math.max(6, Math.round(h * 0.42));
      return `<rect x="${bx}" y="${224 - h}" width="11" height="${h}" rx="2.5" fill="url(#oci-eq-grad)">
          <animate attributeName="height" values="${h};${minH};${h}" dur="${dur}s" repeatCount="indefinite"/>
          <animate attributeName="y" values="${224 - h};${224 - minH};${224 - h}" dur="${dur}s" repeatCount="indefinite"/>
        </rect>`;
    })
    .join('\n        ');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="296" viewBox="0 0 1000 296" role="img" aria-label="Flagship Project: oci-core">
  <defs>
    <linearGradient id="oci-bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#071022"/>
      <stop offset="55%" stop-color="#0B152C"/>
      <stop offset="100%" stop-color="#060C1A"/>
    </linearGradient>
    <radialGradient id="oci-glow" cx="76%" cy="46%" r="48%">
      <stop offset="0%" stop-color="#00F0FF" stop-opacity="0.18"/>
      <stop offset="55%" stop-color="#6366F1" stop-opacity="0.08"/>
      <stop offset="100%" stop-color="#00F0FF" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="oci-title" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#FFFFFF"/>
      <stop offset="55%" stop-color="#38BDF8"/>
      <stop offset="100%" stop-color="#00F0FF"/>
    </linearGradient>
    <linearGradient id="oci-eq-grad" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#00F0FF"/>
      <stop offset="100%" stop-color="#1D4ED8" stop-opacity="0.45"/>
    </linearGradient>
    <pattern id="oci-dots" width="16" height="16" patternUnits="userSpaceOnUse">
      <circle cx="1.5" cy="1.5" r="0.7" fill="#38BDF8" fill-opacity="0.18"/>
    </pattern>
    <filter id="oci-neon" x="-30%" y="-30%" width="160%" height="160%">
      <feGaussianBlur stdDeviation="3" result="blur"/>
      <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
  </defs>
  <style>
    .sans { font-family: ${SANS_FONT}; }
    .mono { font-family: ${MONO_FONT}; }
    @keyframes traceBorder {
      0% { stroke-dashoffset: 2580; }
      100% { stroke-dashoffset: 0; }
    }
    @keyframes packetFlow {
      0% { stroke-dashoffset: 48; }
      100% { stroke-dashoffset: 0; }
    }
    @keyframes corePulse {
      0%, 100% { opacity: 0.9; }
      50% { opacity: 0.45; }
    }
    .runner { stroke-dasharray: 180 2400; animation: traceBorder 7s linear infinite; }
    .flow { stroke-dasharray: 8 16; animation: packetFlow 1.5s linear infinite; }
    .flow-slow { stroke-dasharray: 7 17; animation: packetFlow 2.1s linear infinite; }
    .pulse-ring { animation: corePulse 2.4s ease-in-out infinite; }
  </style>

  <!-- Main Panel -->
  <rect x="2" y="2" width="996" height="292" rx="18" fill="url(#oci-bg)" stroke="#1E3A5F" stroke-width="1.3"/>
  <rect x="2" y="2" width="996" height="292" rx="18" fill="url(#oci-glow)"/>
  <rect x="2" y="2" width="996" height="292" rx="18" fill="none" stroke="#00F0FF" stroke-width="2" stroke-linecap="round" class="runner" filter="url(#oci-neon)"/>

  <!-- LEFT: Project Story, Metrics & Features -->
  <g transform="translate(32, 26)">
    <!-- Eyebrow Badges -->
    <rect x="0" y="0" width="154" height="24" rx="12" fill="#082F49" stroke="#00F0FF" stroke-opacity="0.55" stroke-width="1"/>
    <text x="13" y="15.5" fill="#7DD3FC" font-size="10" font-weight="700" letter-spacing="0.9" class="mono">★ FEATURED // 01</text>

    <rect x="164" y="0" width="114" height="24" rx="12" fill="#064E3B" stroke="#10B981" stroke-opacity="0.6" stroke-width="1"/>
    <circle cx="178" cy="12" r="3.5" fill="#34D399" class="pulse-ring"/>
    <text x="188" y="15.5" fill="#6EE7B7" font-size="10.5" font-weight="700" class="mono">LIVE ${esc(r.latest_release || 'v0.8.0')}</text>

    <rect x="288" y="0" width="136" height="24" rx="12" fill="#1E1B4B" stroke="#818CF8" stroke-opacity="0.5" stroke-width="1"/>
    <text x="356" y="15.5" text-anchor="middle" fill="#C7D2FE" font-size="10" font-weight="600" class="mono">ONLINE DEMO READY</text>

    <!-- Title -->
    <text x="0" y="64" fill="url(#oci-title)" font-size="34" font-weight="900" letter-spacing="0.6" class="sans">oci-core</text>
    <text x="148" y="60" fill="#94A3B8" font-size="14" font-weight="600" class="sans">Oracle Cloud 多账号自托管控制面板</text>

    <!-- Live Metric Chips -->
    <g transform="translate(0, 78)">
      <rect x="0" y="0" width="108" height="26" rx="7" fill="#1A1609" stroke="#F59E0B" stroke-opacity="0.55" stroke-width="1"/>
      <text x="54" y="17" text-anchor="middle" fill="#FDE68A" font-size="11.5" font-weight="700" class="mono">★ ${fmtNum(r.stars)} Stars</text>

      <rect x="118" y="0" width="96" height="26" rx="7" fill="#0A1B2E" stroke="#38BDF8" stroke-opacity="0.45" stroke-width="1"/>
      <text x="166" y="17" text-anchor="middle" fill="#BAE6FD" font-size="11.5" font-weight="700" class="mono">⑂ ${fmtNum(r.forks)} Forks</text>

      <rect x="224" y="0" width="132" height="26" rx="7" fill="#06201B" stroke="#10B981" stroke-opacity="0.5" stroke-width="1"/>
      <text x="290" y="17" text-anchor="middle" fill="#6EE7B7" font-size="11.5" font-weight="700" class="mono">↓ ${fmtNum(r.downloads)}+ DL</text>

      <rect x="366" y="0" width="124" height="26" rx="7" fill="#18122E" stroke="#A78BFA" stroke-opacity="0.5" stroke-width="1"/>
      <text x="428" y="17" text-anchor="middle" fill="#DDD6FE" font-size="11.5" font-weight="700" class="mono">◈ ${r.release_count || 36} Releases</text>
    </g>

    <!-- Concise Value Pitch -->
    <text x="0" y="128" fill="#CBD5E1" font-size="12.5" class="sans">将多租户、多区域的 OCI 计算、网络、存储、账单与审计统一收拢至单一轻量控制台，</text>
    <text x="0" y="147" fill="#94A3B8" font-size="12.2" class="sans">纯 Go SQLite 本地加密留存凭据，无第三方上报，开箱支持只读容量监控与自动守候。</text>

    <!-- 6 Feature Matrix Chips -->
    <g transform="translate(0, 162)">
      ${chips}
    </g>

    <!-- Language Composition Bar -->
    <g transform="translate(0, 232)">
      <rect x="0" y="0" width="${goW}" height="6" rx="3" fill="#00ADD8"/>
      <rect x="${goW + 3}" y="0" width="${Math.max(8, vueW - 3)}" height="6" rx="3" fill="#34D399"/>
      <rect x="${goW + vueW + 3}" y="0" width="${Math.max(8, tsW - 3)}" height="6" rx="3" fill="#38BDF8"/>
      <text x="0" y="21" fill="#7DD3FC" font-size="10.5" font-weight="600" class="mono">Go ${goPct}%</text>
      <text x="86" y="21" fill="#6EE7B7" font-size="10.5" font-weight="600" class="mono">Vue 3 ${vuePct}%</text>
      <text x="192" y="21" fill="#93C5FD" font-size="10.5" font-weight="600" class="mono">TypeScript ${tsPct}%</text>
      <text x="524" y="21" text-anchor="end" fill="#00F0FF" font-size="10.5" font-weight="700" class="mono">OPEN REPOSITORY ↗</text>
    </g>
  </g>

  <!-- RIGHT: Animated Live Architecture Topology Diagram -->
  <g transform="translate(592, 22)">
    <rect x="0" y="0" width="378" height="252" rx="14" fill="#040814" stroke="#1E3A5F" stroke-width="1.2"/>
    <rect x="0" y="0" width="378" height="252" rx="14" fill="url(#oci-dots)"/>

    <!-- Header bar of Topology -->
    <rect x="0" y="0" width="378" height="30" rx="14" fill="#0A1428"/>
    <rect x="0" y="16" width="378" height="14" fill="#0A1428"/>
    <circle cx="16" cy="15" r="3.5" fill="#F43F5E"/>
    <circle cx="29" cy="15" r="3.5" fill="#F59E0B"/>
    <circle cx="42" cy="15" r="3.5" fill="#10B981"/>
    <text x="60" y="18.5" fill="#7DD3FC" font-size="10" font-weight="700" letter-spacing="0.8" class="mono">ARCHITECTURE OVERVIEW</text>

    <!-- Animated Circuit Paths -->
    <!-- Input paths -> Center Core -->
    <path d="M 108 66 C 138 66, 134 106, 152 106" fill="none" stroke="#1E3A5F" stroke-width="1.8"/>
    <path d="M 108 66 C 138 66, 134 106, 152 106" fill="none" stroke="#00F0FF" stroke-width="2" class="flow" filter="url(#oci-neon)"/>

    <path d="M 108 110 L 152 110" fill="none" stroke="#1E3A5F" stroke-width="1.8"/>
    <path d="M 108 110 L 152 110" fill="none" stroke="#10B981" stroke-width="2" class="flow-slow" filter="url(#oci-neon)"/>

    <path d="M 108 154 C 138 154, 134 114, 152 114" fill="none" stroke="#1E3A5F" stroke-width="1.8"/>
    <path d="M 108 154 C 138 154, 134 114, 152 114" fill="none" stroke="#A78BFA" stroke-width="2" class="flow" filter="url(#oci-neon)"/>

    <!-- Center Core -> Output paths -->
    <path d="M 232 102 C 254 102, 250 76, 268 76" fill="none" stroke="#1E3A5F" stroke-width="1.8"/>
    <path d="M 232 102 C 254 102, 250 76, 268 76" fill="none" stroke="#38BDF8" stroke-width="2" class="flow" filter="url(#oci-neon)"/>

    <path d="M 232 118 C 254 118, 250 144, 268 144" fill="none" stroke="#1E3A5F" stroke-width="1.8"/>
    <path d="M 232 118 C 254 118, 250 144, 268 144" fill="none" stroke="#F59E0B" stroke-width="2" class="flow-slow" filter="url(#oci-neon)"/>

    <!-- Left Input Nodes -->
    <g transform="translate(14, 50)">
      <rect width="94" height="32" rx="7" fill="#0B1930" stroke="#00F0FF" stroke-opacity="0.55" stroke-width="1"/>
      <text x="47" y="14" text-anchor="middle" fill="#7DD3FC" font-size="9" font-weight="700" class="mono">OCI TENANTS</text>
      <text x="47" y="25" text-anchor="middle" fill="#94A3B8" font-size="8" class="mono">Multi-Region</text>
    </g>
    <g transform="translate(14, 94)">
      <rect width="94" height="32" rx="7" fill="#07221B" stroke="#10B981" stroke-opacity="0.55" stroke-width="1"/>
      <text x="47" y="14" text-anchor="middle" fill="#6EE7B7" font-size="9" font-weight="700" class="mono">CAPACITY API</text>
      <text x="47" y="25" text-anchor="middle" fill="#94A3B8" font-size="8" class="mono">Read-Only Poll</text>
    </g>
    <g transform="translate(14, 138)">
      <rect width="94" height="32" rx="7" fill="#1A1230" stroke="#A78BFA" stroke-opacity="0.55" stroke-width="1"/>
      <text x="47" y="14" text-anchor="middle" fill="#DDD6FE" font-size="9" font-weight="700" class="mono">USAGE &amp; AUDIT</text>
      <text x="47" y="25" text-anchor="middle" fill="#94A3B8" font-size="8" class="mono">VCN / Billing</text>
    </g>

    <!-- Central Core Binary Engine -->
    <g transform="translate(152, 76)">
      <rect width="80" height="68" rx="12" fill="#0B1D3A" stroke="#00F0FF" stroke-width="1.8" filter="url(#oci-neon)"/>
      <text x="40" y="23" text-anchor="middle" fill="#FFFFFF" font-size="10.5" font-weight="800" class="mono">OCI-CORE</text>
      <text x="40" y="38" text-anchor="middle" fill="#00F0FF" font-size="8.5" font-weight="700" class="mono">Go Binary</text>
      <text x="40" y="51" text-anchor="middle" fill="#94A3B8" font-size="8" class="mono">RSA-SHA256</text>
      <text x="40" y="62" text-anchor="middle" fill="#34D399" font-size="7.5" class="mono">SQLite Vault</text>
    </g>

    <!-- Right Output Nodes -->
    <g transform="translate(268, 56)">
      <rect width="96" height="40" rx="8" fill="#0B1930" stroke="#38BDF8" stroke-opacity="0.6" stroke-width="1"/>
      <text x="48" y="17" text-anchor="middle" fill="#BAE6FD" font-size="9.2" font-weight="700" class="mono">VUE 3 UI</text>
      <text x="48" y="30" text-anchor="middle" fill="#94A3B8" font-size="8" class="mono">SSE Live Push</text>
    </g>
    <g transform="translate(268, 124)">
      <rect width="96" height="40" rx="8" fill="#1F1507" stroke="#F59E0B" stroke-opacity="0.6" stroke-width="1"/>
      <text x="48" y="17" text-anchor="middle" fill="#FDE68A" font-size="9.2" font-weight="700" class="mono">AUTO WATCH</text>
      <text x="48" y="30" text-anchor="middle" fill="#94A3B8" font-size="8" class="mono">Stock &amp; Alerts</text>
    </g>

    <!-- Bottom Real-Time Telemetry Bar Graph -->
    <line x1="14" y1="182" x2="364" y2="182" stroke="#1E293B" stroke-width="1"/>
    ${eqBars}
    <text x="18" y="241" fill="#64748B" font-size="8.8" font-weight="600" class="mono">SSE LIVE UPDATES · ZERO OFFICIAL SDK OVERHEAD</text>
    <circle cx="356" cy="238" r="3.5" fill="#10B981" class="pulse-ring"/>
  </g>
</svg>`;
}

// ============================================================================
// 4. BENTO PROJECT CARDS (490 x 244 each, clickable individually in README)
// ============================================================================
function renderBentoCard({
  id,
  eyebrow,
  badge,
  title,
  subtitle,
  accent,
  accentDim,
  stats,
  descLine1,
  descLine2,
  pills,
  langText,
  miniVisual,
}) {
  const pillSvgs = pills
    .map((p, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const px = col * 222;
      const py = row * 29;
      return `
      <g transform="translate(${px}, ${py})">
        <rect width="214" height="23" rx="6" fill="#0B1529" stroke="#1E3354" stroke-width="1"/>
        <circle cx="10" cy="11.5" r="2.6" fill="${accent}"/>
        <text x="19" y="15" fill="#E2E8F0" font-size="10.4" class="sans">${esc(p)}</text>
      </g>`;
    })
    .join('');

  const statSvgs = stats
    .map((s, idx) => {
      const sx = idx * 106;
      return `
      <g transform="translate(${sx}, 0)">
        <rect width="98" height="22" rx="6" fill="${accentDim}" stroke="${accent}" stroke-opacity="0.45" stroke-width="1"/>
        <text x="49" y="14.5" text-anchor="middle" fill="#F1F5F9" font-size="10.2" font-weight="700" class="mono">${esc(s)}</text>
      </g>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="490" height="244" viewBox="0 0 490 244" role="img" aria-label="${esc(title)}">
  <defs>
    <linearGradient id="${id}-bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#091122"/>
      <stop offset="100%" stop-color="#050914"/>
    </linearGradient>
    <radialGradient id="${id}-glow" cx="88%" cy="18%" r="48%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="${accent}" stop-opacity="0"/>
    </radialGradient>
    <filter id="${id}-neon" x="-30%" y="-30%" width="160%" height="160%">
      <feGaussianBlur stdDeviation="2.5" result="b"/>
      <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
  </defs>
  <style>
    .sans { font-family: ${SANS_FONT}; }
    .mono { font-family: ${MONO_FONT}; }
    @keyframes beam-${id} {
      0% { stroke-dashoffset: 1460; }
      100% { stroke-dashoffset: 0; }
    }
    @keyframes blink-${id} {
      0%, 49% { opacity: 1; }
      50%, 100% { opacity: 0.2; }
    }
    @keyframes flow-${id} {
      0% { stroke-dashoffset: 36; }
      100% { stroke-dashoffset: 0; }
    }
    .runner { stroke-dasharray: 110 1350; animation: beam-${id} 6.8s linear infinite; }
    .blink { animation: blink-${id} 1.4s ease-in-out infinite; }
    .flow { stroke-dasharray: 6 12; animation: flow-${id} 1.6s linear infinite; }
  </style>

  <!-- Card Frame -->
  <rect x="2" y="2" width="486" height="240" rx="16" fill="url(#${id}-bg)" stroke="${accent}" stroke-opacity="0.3" stroke-width="1.2"/>
  <rect x="2" y="2" width="486" height="240" rx="16" fill="url(#${id}-glow)"/>
  <rect x="2" y="2" width="486" height="240" rx="16" fill="none" stroke="${accent}" stroke-width="1.8" stroke-linecap="round" class="runner" filter="url(#${id}-neon)"/>

  <!-- Header Eyebrow -->
  <g transform="translate(24, 20)">
    <text x="0" y="13" fill="${accent}" font-size="9.5" font-weight="700" letter-spacing="1.1" class="mono">${esc(eyebrow)}</text>
    <rect x="172" y="0" width="84" height="19" rx="9.5" fill="${accentDim}" stroke="${accent}" stroke-opacity="0.55" stroke-width="1"/>
    <text x="214" y="12.5" text-anchor="middle" fill="#F8FAFC" font-size="9.5" font-weight="700" class="mono">${esc(badge)}</text>
  </g>

  <!-- Mini Animated Visual Icon (Top Right) -->
  <g transform="translate(344, 16)">
    ${miniVisual}
  </g>

  <!-- Title & Subtitle -->
  <text x="24" y="68" fill="#FFFFFF" font-size="25" font-weight="800" letter-spacing="0.4" class="sans">${esc(title)}</text>
  <text x="24" y="88" fill="#94A3B8" font-size="11.5" font-weight="600" class="sans">${esc(subtitle)}</text>

  <!-- Stat Chips -->
  <g transform="translate(24, 99)">
    ${statSvgs}
  </g>

  <!-- Description -->
  <text x="24" y="140" fill="#CBD5E1" font-size="11.4" class="sans">${esc(descLine1)}</text>
  <text x="24" y="156" fill="#94A3B8" font-size="11.2" class="sans">${esc(descLine2)}</text>

  <!-- 2x2 Feature Pills -->
  <g transform="translate(24, 167)">
    ${pillSvgs}
  </g>

  <!-- Footer -->
  <text x="24" y="233" fill="${accent}" font-size="9.5" font-weight="700" class="mono">${esc(langText)}</text>
  <text x="466" y="233" text-anchor="end" fill="#64748B" font-size="9.5" font-weight="700" class="mono">VIEW PROJECT ↗</text>
</svg>`;
}

function renderProjectInstaDeck(d) {
  const r = d.repos.instaDeck || { stars: 1, downloads: 33, latest_release: 'v2.1.0' };
  return renderBentoCard({
    id: 'idck',
    eyebrow: 'CLOUD PANEL // 02',
    badge: r.latest_release || 'v2.1.0',
    title: 'instaDeck',
    subtitle: 'InstaBox 多账号自托管控制面板',
    accent: '#06B6D4',
    accentDim: '#082F49',
    stats: [`★ ${r.stars} Star`, `↓ ${r.downloads} DL`, 'Go + React'],
    descLine1: '单页统一管理多账号云端 Linux 机器，单账号异常隔离，',
    descLine2: '内置多窗口网页终端、远程图形桌面与零配置网页向导。',
    pills: [
      '多窗口 Web Terminal & 桌面',
      '20 GiB 文件管理 & 跨号快照',
      'HTTP/TCP 端口令牌轮换',
      'TOTP 2FA & Webhook 告警',
    ],
    langText: formatRepoLangs(r, 'DOCKER') || 'GO · TYPESCRIPT · DOCKER',
    miniVisual: `
      <rect width="126" height="74" rx="10" fill="#040A16" stroke="#06B6D4" stroke-opacity="0.45" stroke-width="1"/>
      <rect width="126" height="16" rx="10" fill="#0B1E33"/>
      <rect y="8" width="126" height="8" fill="#0B1E33"/>
      <circle cx="11" cy="8" r="2.2" fill="#F43F5E"/>
      <circle cx="19" cy="8" r="2.2" fill="#F59E0B"/>
      <circle cx="27" cy="8" r="2.2" fill="#10B981"/>
      <text x="40" y="11" fill="#7DD3FC" font-size="7.5" class="mono">web-tty x3</text>
      <text x="10" y="31" fill="#10B981" font-size="8.5" class="mono">$ ssh node-01</text>
      <text x="10" y="44" fill="#94A3B8" font-size="8" class="mono">port:443 [OK]</text>
      <text x="10" y="57" fill="#38BDF8" font-size="8" class="mono">snap:synced</text>
      <rect x="74" y="50" width="6" height="9" fill="#06B6D4" class="blink"/>
      <circle cx="112" cy="30" r="3" fill="#10B981" class="blink"/>
      <circle cx="112" cy="43" r="3" fill="#06B6D4"/>
      <circle cx="112" cy="56" r="3" fill="#38BDF8"/>
    `,
  });
}

function renderProjectHexMail(d) {
  const r = d.repos['hex-mail'] || { stars: 1 };
  return renderBentoCard({
    id: 'hxm',
    eyebrow: 'TEMP MAIL // 03',
    badge: '160 TESTS',
    title: 'hex-mail',
    subtitle: 'Cloudflare Workers 自托管临时邮箱',
    accent: '#10B981',
    accentDim: '#064E3B',
    stats: [`★ ${r.stars} Star`, 'CF Workers', 'TS 7 + React'],
    descLine1: '前端资源、API、email() 收信与定时清理合于单一 Worker，',
    descLine2: '零版本漂移；原始 .eml 落 R2 容错，自动提取 4–8 位验证码。',
    pills: [
      'Catch-all 整域收信 + R2 容错',
      'SPF / DKIM / DMARC 校验横幅',
      '验证码高亮复制 + 追踪拦截',
      'Terminal/Modern 双皮肤 + ⌘K',
    ],
    langText: formatRepoLangs(r, 'CLOUDFLARE R2') || 'TYPESCRIPT · CLOUDFLARE R2',
    miniVisual: `
      <rect width="126" height="74" rx="10" fill="#03120D" stroke="#10B981" stroke-opacity="0.55" stroke-width="1"/>
      <text x="10" y="17" fill="#34D399" font-size="8" font-weight="700" class="mono">TERM::INBOX_LIVE</text>
      <line x1="8" y1="22" x2="118" y2="22" stroke="#10B981" stroke-opacity="0.3" stroke-width="1"/>
      <rect x="10" y="28" width="106" height="20" rx="4" fill="#06291E" stroke="#F59E0B" stroke-opacity="0.65" stroke-width="1"/>
      <text x="63" y="41" text-anchor="middle" fill="#FDE68A" font-size="10.5" font-weight="800" letter-spacing="1.4" class="mono">OTP: 849201</text>
      <rect x="10" y="54" width="32" height="13" rx="3" fill="#064E3B" stroke="#10B981" stroke-opacity="0.6" stroke-width="0.8"/>
      <text x="26" y="63" text-anchor="middle" fill="#6EE7B7" font-size="7" font-weight="700" class="mono">SPF</text>
      <rect x="46" y="54" width="34" height="13" rx="3" fill="#064E3B" stroke="#10B981" stroke-opacity="0.6" stroke-width="0.8"/>
      <text x="63" y="63" text-anchor="middle" fill="#6EE7B7" font-size="7" font-weight="700" class="mono">DKIM</text>
      <rect x="84" y="54" width="32" height="13" rx="3" fill="#064E3B" stroke="#10B981" stroke-opacity="0.6" stroke-width="0.8"/>
      <text x="100" y="63" text-anchor="middle" fill="#6EE7B7" font-size="7" font-weight="700" class="mono">DMARC</text>
      <circle cx="114" cy="14" r="3" fill="#10B981" class="blink"/>
    `,
  });
}

function renderProjectReplit2Api(d) {
  const r = d.repos.replit2api || { forks: 3 };
  return renderBentoCard({
    id: 'r2a',
    eyebrow: 'AI PROXY // 04',
    badge: 'v1.1.7',
    title: 'replit2api',
    subtitle: '多模型统一 OpenAI 兼容代理网关',
    accent: '#A78BFA',
    accentDim: '#2E1065',
    stats: [`⑂ ${r.forks} Forks`, '4 Providers', 'Hot Update'],
    descLine1: '将 OpenAI、Claude、Gemini、OpenRouter 聚合成单一标准端点，',
    descLine2: '适配主流 AI 客户端，支持扩展思考、工具调用与多节点舰队。',
    pills: [
      '四大主流 AI 服务商统一路由',
      'Extended Thinking & Tool Call',
      'Fleet Manager 多节点管理',
      'Replit Remix 一键部署 + 热更',
    ],
    langText: formatRepoLangs(r, 'OPENAI API') || 'TYPESCRIPT · AI GATEWAY',
    miniVisual: `
      <rect width="126" height="74" rx="10" fill="#0D081C" stroke="#A78BFA" stroke-opacity="0.5" stroke-width="1"/>
      <path d="M 38 18 L 76 37 M 38 37 L 76 37 M 38 56 L 76 37" stroke="#A78BFA" stroke-width="1.5" class="flow"/>
      <rect x="8" y="11" width="32" height="14" rx="3.5" fill="#1E1B4B" stroke="#60A5FA" stroke-width="0.9"/>
      <text x="24" y="20.5" text-anchor="middle" fill="#BFDBFE" font-size="7" font-weight="700" class="mono">GPT</text>
      <rect x="8" y="30" width="32" height="14" rx="3.5" fill="#2E1065" stroke="#C084FC" stroke-width="0.9"/>
      <text x="24" y="39.5" text-anchor="middle" fill="#E9D5FF" font-size="7" font-weight="700" class="mono">CLD</text>
      <rect x="8" y="49" width="32" height="14" rx="3.5" fill="#082F49" stroke="#38BDF8" stroke-width="0.9"/>
      <text x="24" y="58.5" text-anchor="middle" fill="#BAE6FD" font-size="7" font-weight="700" class="mono">GEM</text>
      <rect x="76" y="22" width="42" height="30" rx="7" fill="#3B0764" stroke="#C084FC" stroke-width="1.4" filter="url(#r2a-neon)"/>
      <text x="97" y="35" text-anchor="middle" fill="#FFFFFF" font-size="8" font-weight="800" class="mono">UNIFIED</text>
      <text x="97" y="45.5" text-anchor="middle" fill="#DDD6FE" font-size="7" class="mono">/v1/chat</text>
    `,
  });
}

function renderProjectTriliumNova(d) {
  const r = d.repos['trilium-nova'] || { stars: 2, latest_release: 'v0.1.0' };
  return renderBentoCard({
    id: 'tnv',
    eyebrow: 'ANDROID CLIENT // 05',
    badge: r.latest_release || 'v0.1.0',
    title: 'trilium-nova',
    subtitle: 'TriliumNext 现代 Android 知识客户端',
    accent: '#F59E0B',
    accentDim: '#451A03',
    stats: [`★ ${r.stars} Stars`, 'Compose M3', 'ETAPI + 2FA'],
    descLine1: '采用在线优先 + 本地缓存架构，基于 Kotlin 与 Jetpack Compose，',
    descLine2: '支持懒加载笔记树、日历笔记、加固 WebView 阅读与内联编辑。',
    pills: [
      'ETAPI Token / 密码 + 2FA 登录',
      'Room 本地离线缓存 & 懒加载树',
      'Android Keystore 加密存储',
      'Material 3 双主题 & 中英切换',
    ],
    langText: formatRepoLangs(r, 'JETPACK COMPOSE') || 'KOTLIN 100% · JETPACK COMPOSE',
    miniVisual: `
      <rect width="126" height="74" rx="10" fill="#170E05" stroke="#F59E0B" stroke-opacity="0.5" stroke-width="1"/>
      <rect x="12" y="10" width="38" height="54" rx="7" fill="#0B0F1A" stroke="#FB923C" stroke-width="1.2"/>
      <rect x="18" y="18" width="26" height="5" rx="2" fill="#F59E0B" fill-opacity="0.8"/>
      <rect x="18" y="28" width="20" height="4" rx="2" fill="#94A3B8" fill-opacity="0.5"/>
      <rect x="18" y="36" width="24" height="4" rx="2" fill="#94A3B8" fill-opacity="0.35"/>
      <rect x="18" y="48" width="26" height="10" rx="3" fill="#451A03" stroke="#F59E0B" stroke-width="0.8"/>
      <path d="M 56 20 L 72 20 M 64 20 L 64 52 L 76 52 M 64 36 L 76 36" stroke="#F59E0B" stroke-opacity="0.7" stroke-width="1.3" fill="none"/>
      <circle cx="80" cy="20" r="4" fill="#F59E0B" class="blink"/>
      <circle cx="80" cy="36" r="3.5" fill="#FBBF24"/>
      <circle cx="80" cy="52" r="3.5" fill="#34D399"/>
      <text x="90" y="23" fill="#FDE68A" font-size="7.5" class="mono">Root</text>
      <text x="90" y="39" fill="#CBD5E1" font-size="7.5" class="mono">Daily</text>
      <text x="90" y="55" fill="#6EE7B7" font-size="7.5" class="mono">Cache</text>
    `,
  });
}

// ============================================================================
// 5. COMPACT ARMORY STRIP (Two 490 x 136 clickable SVG cards)
// ============================================================================
function renderProjectMoemailGo(d) {
  const r = d.repos['moemail-go'] || { stars: 1 };
  return `<svg xmlns="http://www.w3.org/2000/svg" width="490" height="136" viewBox="0 0 490 136" role="img" aria-label="moemail-go SDK">
  <defs>
    <linearGradient id="mg-bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#081326"/>
      <stop offset="100%" stop-color="#050914"/>
    </linearGradient>
  </defs>
  <style>
    .sans { font-family: ${SANS_FONT}; }
    .mono { font-family: ${MONO_FONT}; }
    @keyframes mgPulse { 0%,100%{opacity:1;} 50%{opacity:0.3;} }
    .dot { animation: mgPulse 2s ease-in-out infinite; }
  </style>
  <rect x="2" y="2" width="486" height="132" rx="14" fill="url(#mg-bg)" stroke="#00ADD8" stroke-opacity="0.38" stroke-width="1.2"/>
  <rect x="2" y="24" width="4" height="88" rx="2" fill="#00ADD8"/>
  <text x="22" y="27" fill="#38BDF8" font-size="9.5" font-weight="700" letter-spacing="1" class="mono">GO SDK // ZERO EXTERNAL DEPENDENCIES</text>
  <rect x="372" y="13" width="96" height="20" rx="10" fill="#082F49" stroke="#00ADD8" stroke-opacity="0.55" stroke-width="1"/>
  <text x="420" y="26.5" text-anchor="middle" fill="#BAE6FD" font-size="9.8" font-weight="700" class="mono">★ ${r.stars} · STDLIB</text>
  <text x="22" y="58" fill="#FFFFFF" font-size="21" font-weight="800" class="sans">moemail-go</text>
  <text x="160" y="56" fill="#94A3B8" font-size="11.5" class="sans">MoeMail 临时邮箱 Go 客户端</text>
  <text x="22" y="80" fill="#CBD5E1" font-size="11.2" class="sans">纯 Go 标准库零依赖实现 · 函数式选项配置 · 内置 WaitForMessage 轮询等待。</text>
  <rect x="22" y="94" width="336" height="24" rx="6" fill="#040812" stroke="#1E3A5F" stroke-width="1"/>
  <circle cx="34" cy="106" r="3" fill="#00ADD8" class="dot"/>
  <text x="45" y="110" fill="#7DD3FC" font-size="10.2" class="mono">$ go get github.com/jsongmax/moemail-go</text>
  <text x="468" y="110" text-anchor="end" fill="#38BDF8" font-size="9.5" font-weight="700" class="mono">GO PKG ↗</text>
</svg>`;
}

function renderProjectSecuritySuite(d) {
  const tm = d.repos['terraMaster-CVE-2022-24990'] || { stars: 4, downloads: 57 };
  const f5 = d.repos['F5-BIG-IP-TOOLS'] || { stars: 2, downloads: 62 };
  const ft = d.repos['Fortinet-CVE-2022-40684'] || { stars: 2, downloads: 85 };
  const secStars = tm.stars + f5.stars + ft.stars;
  const secDl = (tm.downloads || 0) + (f5.downloads || 0) + (ft.downloads || 0);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="490" height="136" viewBox="0 0 490 136" role="img" aria-label="Security Research CLI Suite">
  <defs>
    <linearGradient id="sec-bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#190B16"/>
      <stop offset="100%" stop-color="#070914"/>
    </linearGradient>
  </defs>
  <style>
    .sans { font-family: ${SANS_FONT}; }
    .mono { font-family: ${MONO_FONT}; }
    @keyframes secPulse { 0%,100%{opacity:1;} 50%{opacity:0.28;} }
    .dot { animation: secPulse 1.8s ease-in-out infinite; }
  </style>
  <rect x="2" y="2" width="486" height="132" rx="14" fill="url(#sec-bg)" stroke="#F43F5E" stroke-opacity="0.38" stroke-width="1.2"/>
  <rect x="2" y="24" width="4" height="88" rx="2" fill="#F43F5E"/>
  <text x="22" y="27" fill="#FB7185" font-size="9.5" font-weight="700" letter-spacing="1" class="mono">SECURITY TOOLS // GO CLI</text>
  <rect x="344" y="13" width="124" height="20" rx="10" fill="#4C0519" stroke="#F43F5E" stroke-opacity="0.55" stroke-width="1"/>
  <text x="406" y="26.5" text-anchor="middle" fill="#FECDD3" font-size="9.8" font-weight="700" class="mono">★ ${secStars} · ↓ ${secDl} DL</text>
  <text x="22" y="58" fill="#FFFFFF" font-size="20" font-weight="800" class="sans">Security CLI Tools</text>
  <text x="218" y="56" fill="#94A3B8" font-size="11.2" class="sans">授权安全验证工具集</text>
  <g transform="translate(22, 70)">
    <rect x="0" y="0" width="144" height="22" rx="5" fill="#1C0C1A" stroke="#F43F5E" stroke-opacity="0.35" stroke-width="1"/>
    <text x="72" y="14.5" text-anchor="middle" fill="#FDA4AF" font-size="9.2" font-weight="600" class="mono">TerraMaster (${tm.stars}★)</text>

    <rect x="152" y="0" width="140" height="22" rx="5" fill="#1C0C1A" stroke="#FB923C" stroke-opacity="0.35" stroke-width="1"/>
    <text x="222" y="14.5" text-anchor="middle" fill="#FDBA74" font-size="9.2" font-weight="600" class="mono">Fortinet (${ft.stars}★)</text>

    <rect x="300" y="0" width="146" height="22" rx="5" fill="#1C0C1A" stroke="#C084FC" stroke-opacity="0.35" stroke-width="1"/>
    <text x="373" y="14.5" text-anchor="middle" fill="#E9D5FF" font-size="9.2" font-weight="600" class="mono">F5 BIG-IP (${f5.stars}★)</text>
  </g>
  <circle cx="28" cy="110" r="3" fill="#F43F5E" class="dot"/>
  <text x="39" y="113.5" fill="#94A3B8" font-size="10.4" class="sans">面向企业合法授权攻防演练与漏洞复测的 Go 语言 PoC / 验证工具。</text>
  <text x="468" y="113.5" text-anchor="end" fill="#FB7185" font-size="9.5" font-weight="700" class="mono">ALL TOOLS ↗</text>
</svg>`;
}

// ============================================================================
// 6. ANALYTICS DECK: LANGUAGE DNA + 52-WEEK CONTRIBUTION MATRIX (1000 x 320)
// ============================================================================
function renderAnalyticsDeck(d) {
  // Top 6 languages + Other
  const top6 = d.languages.slice(0, 6);
  const restPct = Number(
    Math.max(0, 100 - top6.reduce((s, l) => s + l.pct, 0)).toFixed(1)
  );
  const displayLangs =
    restPct >= 0.5
      ? [...top6, { name: 'Infra/Other', pct: restPct, color: '#64748B' }]
      : top6;

  // Build SVG Donut arcs (radius 60, circumference ~ 376.99)
  const r = 60;
  const circ = 2 * Math.PI * r;
  let offset = 0;
  const donutArcs = displayLangs
    .map((l) => {
      const segLen = Math.max(2, (l.pct / 100) * circ - 3);
      const dashOffset = -offset;
      offset += (l.pct / 100) * circ;
      return `<circle cx="116" cy="176" r="${r}" fill="none" stroke="${l.color}" stroke-width="13" stroke-dasharray="${segLen.toFixed(1)} ${(circ - segLen).toFixed(1)}" stroke-dashoffset="${dashOffset.toFixed(1)}" stroke-linecap="butt" transform="rotate(-90 116 176)"/>`;
    })
    .join('\n      ');

  const topTwoSum = ((d.languages[0]?.pct || 0) + (d.languages[1]?.pct || 0)).toFixed(1);

  // Language bars (right of donut)
  const langRows = displayLangs
    .slice(0, 6)
    .map((l, i) => {
      const y = 76 + i * 36;
      const maxBarW = 198;
      const barW = Math.max(8, Math.round((l.pct / 45) * maxBarW));
      const cappedW = Math.min(maxBarW, barW);
      return `
      <g transform="translate(216, ${y})">
        <circle cx="5" cy="5" r="4" fill="${l.color}"/>
        <text x="16" y="9" fill="#E2E8F0" font-size="11.5" font-weight="600" class="mono">${esc(l.name)}</text>
        <text x="210" y="9" text-anchor="end" fill="${l.color}" font-size="11.5" font-weight="700" class="mono">${l.pct}%</text>
        <rect x="0" y="16" width="210" height="6" rx="3" fill="#0F1C33"/>
        <rect x="0" y="16" width="${cappedW}" height="6" rx="3" fill="${l.color}"/>
      </g>`;
    })
    .join('');

  // Right Panel: Real 53x7 Contribution Heatmap
  const levelColors = ['#0D1729', '#0E445A', '#0284C7', '#06B6D4', '#10B981'];
  const days = d.contributions.days || [];
  // Organize into columns of 7 days (up to 53 weeks)
  const gridCells = [];
  const totalDays = days.length;
  const startIdx = Math.max(0, totalDays - 371);
  const sliced = days.slice(startIdx);
  for (let i = 0; i < sliced.length; i++) {
    const week = Math.floor(i / 7);
    const dow = i % 7;
    const cx = 496 + week * 9.0;
    const cy = 76 + dow * 11.5;
    const lv = sliced[i].level || 0;
    const fill = levelColors[lv] || levelColors[0];
    const extra = lv >= 3 ? ' filter="url(#ad-cell-glow)"' : '';
    gridCells.push(
      `<rect x="${cx.toFixed(1)}" y="${cy.toFixed(1)}" width="6.8" height="8.8" rx="1.8" fill="${fill}"${extra}/>`
    );
  }

  // Monthly Activity Oscilloscope Curve
  const series =
    d.contributions.monthlySeries && d.contributions.monthlySeries.length >= 2
      ? d.contributions.monthlySeries
      : [
          { month: '2026-01', score: 2 },
          { month: '2026-02', score: 6 },
          { month: '2026-03', score: 10 },
          { month: '2026-04', score: 8 },
          { month: '2026-05', score: 12 },
          { month: '2026-06', score: 5 },
          { month: '2026-07', score: 7 },
          { month: '2026-08', score: 18 },
          { month: '2026-09', score: 14 },
          { month: '2026-10', score: 24 },
          { month: '2026-11', score: 34 },
          { month: '2026-12', score: 42 },
        ];
  const maxScore = Math.max(10, ...series.map((s) => s.score));
  const waveX0 = 498;
  const waveW = 472;
  const waveYBase = 278;
  const waveH = 74;

  const pts = series.map((s, idx) => {
    const px = waveX0 + (idx / Math.max(1, series.length - 1)) * waveW;
    const py = waveYBase - Math.max(4, (s.score / maxScore) * waveH);
    return { x: Number(px.toFixed(1)), y: Number(py.toFixed(1)), label: s.month.slice(5) };
  });

  let curveD = `M ${pts[0].x} ${pts[0].y}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const mx = ((pts[i].x + pts[i + 1].x) / 2).toFixed(1);
    curveD += ` C ${mx} ${pts[i].y}, ${mx} ${pts[i + 1].y}, ${pts[i + 1].x} ${pts[i + 1].y}`;
  }
  const areaD = `${curveD} L ${pts[pts.length - 1].x} ${waveYBase} L ${pts[0].x} ${waveYBase} Z`;

  const waveDots = pts
    .map(
      (p, i) => `
      <circle cx="${p.x}" cy="${p.y}" r="${i === pts.length - 1 ? 4 : 2.6}" fill="${i === pts.length - 1 ? '#10B981' : '#00F0FF'}"/>
      <text x="${p.x}" y="295" text-anchor="middle" fill="#64748B" font-size="8.5" class="mono">${p.label}M</text>`
    )
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="320" viewBox="0 0 1000 320" role="img" aria-label="Language DNA and Contribution Pulse">
  <defs>
    <linearGradient id="ad-panel" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#091122"/>
      <stop offset="100%" stop-color="#050914"/>
    </linearGradient>
    <linearGradient id="ad-wave-area" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#00F0FF" stop-opacity="0.34"/>
      <stop offset="100%" stop-color="#00F0FF" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="ad-wave-stroke" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#6366F1"/>
      <stop offset="55%" stop-color="#00F0FF"/>
      <stop offset="100%" stop-color="#10B981"/>
    </linearGradient>
    <linearGradient id="ad-radar-sweep" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#00F0FF" stop-opacity="0"/>
      <stop offset="50%" stop-color="#00F0FF" stop-opacity="0.28"/>
      <stop offset="100%" stop-color="#00F0FF" stop-opacity="0"/>
    </linearGradient>
    <filter id="ad-cell-glow" x="-50%" y="-50%" width="200%" height="200%">
      <feGaussianBlur stdDeviation="1.6" result="b"/>
      <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
    <filter id="ad-line-glow" x="-10%" y="-40%" width="120%" height="180%">
      <feGaussianBlur stdDeviation="2.8" result="b"/>
      <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
    <clipPath id="ad-heat-clip">
      <rect x="492" y="72" width="484" height="88" rx="6"/>
    </clipPath>
  </defs>
  <style>
    .sans { font-family: ${SANS_FONT}; }
    .mono { font-family: ${MONO_FONT}; }
    @keyframes spinRing {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }
    @keyframes sweepX {
      0% { transform: translateX(-60px); }
      100% { transform: translateX(520px); }
    }
    @keyframes traceWave {
      0% { stroke-dashoffset: 620; }
      100% { stroke-dashoffset: 0; }
    }
    .donut-orbit { transform-origin: 116px 176px; animation: spinRing 26s linear infinite; }
    .heat-beam { animation: sweepX 6.5s linear infinite; }
    .wave-pulse { stroke-dasharray: 90 530; animation: traceWave 4.5s linear infinite; }
  </style>

  <!-- LEFT PANEL: LANGUAGE DNA -->
  <rect x="4" y="6" width="452" height="308" rx="16" fill="url(#ad-panel)" stroke="#1E3A5F" stroke-width="1.2"/>
  <rect x="24" y="6" width="90" height="2.6" rx="1.3" fill="#00ADD8"/>
  <text x="24" y="34" fill="#38BDF8" font-size="10" font-weight="700" letter-spacing="1.0" class="mono">LANGUAGES · 常用语言占比</text>
  <text x="434" y="34" text-anchor="end" fill="#94A3B8" font-size="10" font-weight="600" class="mono">${d.totals.codeMB} MB ORIGINAL</text>
  <line x1="24" y1="48" x2="434" y2="48" stroke="#162542" stroke-width="1"/>

  <!-- Orbital Ring Donut -->
  <g>
    <circle cx="116" cy="176" r="78" fill="none" stroke="#38BDF8" stroke-opacity="0.22" stroke-width="1.2" stroke-dasharray="12 10 3 10" class="donut-orbit"/>
    <circle cx="116" cy="176" r="60" fill="none" stroke="#0F1C33" stroke-width="13"/>
    ${donutArcs}
    <circle cx="116" cy="176" r="44" fill="#060C1A" stroke="#1E3A5F" stroke-width="1"/>
    <text x="116" y="170" text-anchor="middle" fill="#FFFFFF" font-size="18" font-weight="800" class="mono">${topTwoSum}%</text>
    <text x="116" y="187" text-anchor="middle" fill="#38BDF8" font-size="9.5" font-weight="700" class="mono">GO + TS CORE</text>
  </g>

  <!-- Language Legend & Progress Bars -->
  ${langRows}

  <!-- Bottom note -->
  <text x="24" y="295" fill="#64748B" font-size="9.5" class="mono">COMPUTED FROM ${d.user.original_repos} NON-FORK REPOSITORIES VIA GITHUB API</text>

  <!-- RIGHT PANEL: 52-WEEK CONTRIBUTION MATRIX & WAVEFORM -->
  <rect x="470" y="6" width="526" height="308" rx="16" fill="url(#ad-panel)" stroke="#1E3A5F" stroke-width="1.2"/>
  <rect x="492" y="6" width="90" height="2.6" rx="1.3" fill="#10B981"/>
  <text x="492" y="34" fill="#34D399" font-size="10" font-weight="700" letter-spacing="1.0" class="mono">CONTRIBUTIONS · 近一年提交记录</text>
  <text x="976" y="34" text-anchor="end" fill="#E2E8F0" font-size="10.5" font-weight="700" class="mono">${fmtNum(d.contributions.totalLastYear)} COMMITS · ${d.contributions.activeDays}D</text>
  <line x1="492" y1="48" x2="976" y2="48" stroke="#162542" stroke-width="1"/>

  <!-- Heatmap Label Row -->
  <text x="496" y="65" fill="#64748B" font-size="9" class="mono">REAL GITHUB CALENDAR HEATMAP (LAST 365 DAYS)</text>
  <!-- Intensity Legend -->
  <g transform="translate(882, 56)">
    <text x="-26" y="8" fill="#64748B" font-size="8.2" class="mono">Less</text>
    <rect x="0" y="0" width="8" height="8" rx="1.5" fill="#0D1729"/>
    <rect x="11" y="0" width="8" height="8" rx="1.5" fill="#0E445A"/>
    <rect x="22" y="0" width="8" height="8" rx="1.5" fill="#0284C7"/>
    <rect x="33" y="0" width="8" height="8" rx="1.5" fill="#06B6D4"/>
    <rect x="44" y="0" width="8" height="8" rx="1.5" fill="#10B981"/>
    <text x="58" y="8" fill="#64748B" font-size="8.2" class="mono">More</text>
  </g>

  <!-- Heatmap Container + Animated Radar Beam -->
  <rect x="492" y="72" width="484" height="88" rx="8" fill="#040812" stroke="#13233E" stroke-width="1"/>
  <g clip-path="url(#ad-heat-clip)">
    ${gridCells.join('\n    ')}
    <rect x="492" y="72" width="52" height="88" fill="url(#ad-radar-sweep)" class="heat-beam"/>
  </g>

  <!-- Activity Energy Oscilloscope -->
  <text x="496" y="182" fill="#94A3B8" font-size="9.2" font-weight="700" letter-spacing="0.8" class="mono">MONTHLY ACTIVITY (LAST 12 MONTHS)</text>
  <line x1="496" y1="226" x2="972" y2="226" stroke="#13233E" stroke-width="1" stroke-dasharray="3 5"/>
  <line x1="496" y1="252" x2="972" y2="252" stroke="#13233E" stroke-width="1" stroke-dasharray="3 5"/>
  <line x1="496" y1="278" x2="972" y2="278" stroke="#1E3A5F" stroke-width="1"/>

  <path d="${areaD}" fill="url(#ad-wave-area)"/>
  <path d="${curveD}" fill="none" stroke="url(#ad-wave-stroke)" stroke-width="2.4" stroke-linecap="round"/>
  <path d="${curveD}" fill="none" stroke="#FFFFFF" stroke-width="2.6" stroke-linecap="round" class="wave-pulse" filter="url(#ad-line-glow)"/>
  ${waveDots}
</svg>`;
}

// ============================================================================
// 7. TECH ARSENAL & ENGINEERING MATRIX (1000 x 198)
// ============================================================================
function renderTechArsenal() {
  const pillars = [
    {
      idx: '01',
      title: 'SYSTEMS & BACKEND',
      accent: '#00ADD8',
      items: ['Go 1.26', 'Python', 'SQLite', 'REST / SSE', 'Single Binary', 'Zero-Dep SDK'],
    },
    {
      idx: '02',
      title: 'FRONTEND & MOBILE',
      accent: '#34D399',
      items: ['TypeScript', 'Vue 3', 'React 19', 'Kotlin', 'Compose M3', 'Dual-Skin UI'],
    },
    {
      idx: '03',
      title: 'CLOUD & SELF-HOST',
      accent: '#F59E0B',
      items: ['Oracle Cloud', 'CF Workers', 'Docker / GHCR', 'Linux Ops', 'R2 / Cron', 'Web Terminal'],
    },
    {
      idx: '04',
      title: 'AI & SECURITY OPS',
      accent: '#A78BFA',
      items: ['AI Gateways', 'LLM Routing', 'Argon2id/TOTP', 'Dual Audit', 'RSA-SHA256', 'CVE Research'],
    },
  ];

  const colW = 228;
  const gap = 14;
  const startX = 23;

  const cards = pillars
    .map((p, i) => {
      const x = startX + i * (colW + gap);
      const tags = p.items
        .map((t, j) => {
          const tx = 13 + (j % 2) * 103;
          const ty = 48 + Math.floor(j / 2) * 28;
          return `
        <rect x="${tx}" y="${ty}" width="99" height="22" rx="6" fill="#0B1529" stroke="${p.accent}" stroke-opacity="0.34" stroke-width="1"/>
        <text x="${tx + 49.5}" y="${ty + 14.5}" text-anchor="middle" fill="#E2E8F0" font-size="10" font-weight="600" class="mono">${esc(t)}</text>`;
        })
        .join('');

      return `
  <g transform="translate(${x}, 18)">
    <rect width="${colW}" height="136" rx="13" fill="url(#ta-card)" stroke="${p.accent}" stroke-opacity="0.36" stroke-width="1.2"/>
    <rect x="14" y="0" width="52" height="2.4" rx="1.2" fill="${p.accent}"/>
    <text x="14" y="27" fill="${p.accent}" font-size="9.8" font-weight="800" letter-spacing="0.7" class="mono">${p.idx} // ${esc(p.title)}</text>
    <line x1="14" y1="36" x2="${colW - 14}" y2="36" stroke="#162542" stroke-width="1"/>
    ${tags}
  </g>`;
    })
    .join('\n');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="214" viewBox="0 0 1000 214" role="img" aria-label="Tech Arsenal Matrix">
  <defs>
    <linearGradient id="ta-chassis" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#060B18"/>
      <stop offset="100%" stop-color="#040812"/>
    </linearGradient>
    <linearGradient id="ta-card" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0B152A"/>
      <stop offset="100%" stop-color="#070E1E"/>
    </linearGradient>
    <linearGradient id="ta-rail" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#00ADD8"/>
      <stop offset="33%" stop-color="#34D399"/>
      <stop offset="66%" stop-color="#F59E0B"/>
      <stop offset="100%" stop-color="#A78BFA"/>
    </linearGradient>
  </defs>
  <style>
    .mono { font-family: ${MONO_FONT}; }
    @keyframes circuitFlow {
      0% { stroke-dashoffset: 64; }
      100% { stroke-dashoffset: 0; }
    }
    .pulse-bus { stroke-dasharray: 14 50; animation: circuitFlow 2.2s linear infinite; }
  </style>

  <!-- Unified Obsidian Outer Chassis (Crisp in Dark & Light GitHub Themes) -->
  <rect x="2" y="2" width="996" height="210" rx="16" fill="url(#ta-chassis)" stroke="#1E3A5F" stroke-width="1.2"/>

  <!-- Vertical Connectors to Philosophy Bus -->
  <path d="M 137 154 L 137 170 M 379 154 L 379 170 M 621 154 L 621 170 M 863 154 L 863 170" stroke="#1E3A5F" stroke-width="1.8"/>
  <path d="M 137 154 L 137 170 M 379 154 L 379 170 M 621 154 L 621 170 M 863 154 L 863 170" stroke="#00F0FF" stroke-width="1.8" class="pulse-bus"/>

  ${cards}

  <!-- Bottom Engineering Philosophy Bus -->
  <rect x="23" y="168" width="954" height="29" rx="8" fill="#081224" stroke="#1E3A5F" stroke-width="1.2"/>
  <line x1="30" y1="168" x2="970" y2="168" stroke="url(#ta-rail)" stroke-width="1.8" stroke-opacity="0.75"/>
  <text x="500" y="186.5" text-anchor="middle" fill="#CBD5E1" font-size="10.5" font-weight="700" letter-spacing="1.4" class="mono">FOCUS  ·  SINGLE-BINARY  ·  SELF-HOSTED  ·  LOCAL-FIRST  ·  OPEN-SOURCE</text>
</svg>`;
}

// ============================================================================
// 8. ANIMATED NEON PLASMA WAVE FOOTER (1000 x 122)
// ============================================================================
function renderFooterWave(d) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="122" viewBox="0 0 1000 122" role="img" aria-label="Footer Wave">
  <defs>
    <linearGradient id="fw-bg" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#050814"/>
      <stop offset="50%" stop-color="#0A1328"/>
      <stop offset="100%" stop-color="#050814"/>
    </linearGradient>
    <linearGradient id="fw-wave1" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#00F0FF" stop-opacity="0.35"/>
      <stop offset="50%" stop-color="#6366F1" stop-opacity="0.45"/>
      <stop offset="100%" stop-color="#10B981" stop-opacity="0.35"/>
    </linearGradient>
    <linearGradient id="fw-wave2" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#10B981" stop-opacity="0.25"/>
      <stop offset="50%" stop-color="#00F0FF" stop-opacity="0.35"/>
      <stop offset="100%" stop-color="#8B5CF6" stop-opacity="0.25"/>
    </linearGradient>
    <clipPath id="fw-clip">
      <rect x="2" y="2" width="996" height="118" rx="16"/>
    </clipPath>
  </defs>
  <style>
    .sans { font-family: ${SANS_FONT}; }
    .mono { font-family: ${MONO_FONT}; }
    @keyframes waveSlideA {
      0% { transform: translateX(0px); }
      100% { transform: translateX(-500px); }
    }
    @keyframes waveSlideB {
      0% { transform: translateX(-500px); }
      100% { transform: translateX(0px); }
    }
    @keyframes twinkle {
      0%, 100% { opacity: 0.9; }
      50% { opacity: 0.2; }
    }
    .wave-a { animation: waveSlideA 11s linear infinite; }
    .wave-b { animation: waveSlideB 15s linear infinite; }
    .star { animation: twinkle 2.6s ease-in-out infinite; }
  </style>

  <rect x="2" y="2" width="996" height="118" rx="16" fill="url(#fw-bg)" stroke="#1E3A5F" stroke-width="1.2"/>

  <g clip-path="url(#fw-clip)">
    <!-- Layered Smooth Plasma Waves (Cleanly framed beneath text sky) -->
    <g class="wave-a">
      <path d="M 0 88 Q 125 66 250 88 T 500 88 T 750 88 T 1000 88 T 1250 88 T 1500 88 L 1500 124 L 0 124 Z" fill="url(#fw-wave1)"/>
      <path d="M 0 88 Q 125 66 250 88 T 500 88 T 750 88 T 1000 88 T 1250 88 T 1500 88" fill="none" stroke="#00F0FF" stroke-opacity="0.7" stroke-width="1.5"/>
    </g>
    <g class="wave-b">
      <path d="M 0 98 Q 125 78 250 98 T 500 98 T 750 98 T 1000 98 T 1250 98 T 1500 98 L 1500 124 L 0 124 Z" fill="url(#fw-wave2)"/>
      <path d="M 0 98 Q 125 78 250 98 T 500 98 T 750 98 T 1000 98 T 1250 98 T 1500 98" fill="none" stroke="#10B981" stroke-opacity="0.6" stroke-width="1.2"/>
    </g>

    <!-- Twinkling Stars -->
    <circle cx="88" cy="24" r="1.5" fill="#00F0FF" class="star"/>
    <circle cx="240" cy="18" r="1.3" fill="#A78BFA" class="star" style="animation-delay:0.8s"/>
    <circle cx="760" cy="20" r="1.6" fill="#34D399" class="star" style="animation-delay:1.4s"/>
    <circle cx="912" cy="26" r="1.4" fill="#38BDF8" class="star" style="animation-delay:0.4s"/>

    <!-- Sign-off Copy (High contrast in dark sky above wave crests) -->
    <text x="500" y="34" text-anchor="middle" fill="#FFFFFF" font-size="14.5" font-weight="700" letter-spacing="0.8" class="sans">Thanks for visiting · Json Mar (@jsongmax)</text>
    <text x="500" y="57" text-anchor="middle" fill="#7DD3FC" font-size="11" font-weight="600" letter-spacing="0.6" class="mono">github.com/jsongmax  ·  Auto-updated via GitHub Actions  ·  Synced ${esc(d.generatedAt)}</text>
  </g>
</svg>`;
}

// ============================================================================
// MAIN
// ============================================================================
async function main() {
  let data;
  if (OFFLINE && fs.existsSync(DATA_FILE)) {
    console.log(`[offline] Loading cached data from ${path.relative(ROOT_DIR, DATA_FILE)}`);
    data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } else {
    try {
      data = await collectLiveData();
    } catch (err) {
      if (fs.existsSync(DATA_FILE)) {
        console.warn(`[warn] Live fetch failed (${err.message}), falling back to cached snapshot.`);
        data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
      } else {
        throw err;
      }
    }
  }

  fs.mkdirSync(ASSETS_DIR, { recursive: true });

  const files = {
    'hero-banner.svg': renderHeroBanner(data),
    'stats-hud.svg': renderStatsHud(data),
    'project-oci-core.svg': renderProjectOciCore(data),
    'project-instadeck.svg': renderProjectInstaDeck(data),
    'project-hex-mail.svg': renderProjectHexMail(data),
    'project-replit2api.svg': renderProjectReplit2Api(data),
    'project-trilium-nova.svg': renderProjectTriliumNova(data),
    'project-moemail-go.svg': renderProjectMoemailGo(data),
    'project-security-suite.svg': renderProjectSecuritySuite(data),
    'analytics-deck.svg': renderAnalyticsDeck(data),
    'tech-arsenal.svg': renderTechArsenal(),
    'footer-wave.svg': renderFooterWave(data),
  };

  for (const [name, svg] of Object.entries(files)) {
    const outPath = path.join(ASSETS_DIR, name);
    fs.writeFileSync(outPath, svg, 'utf8');
    console.log(`[svg] Generated assets/${name} (${Buffer.byteLength(svg, 'utf8')} bytes)`);
  }

  console.log(`\n[done] Generated ${Object.keys(files).length} animated SVGs with live GitHub telemetry!`);
}

main().catch((err) => {
  console.error('[error]', err);
  process.exit(1);
});

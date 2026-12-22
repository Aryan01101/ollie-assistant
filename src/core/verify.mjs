// Automatic claim checks (proof level "auto"): each is a small pure parser for the proof, the public API URL to ask, and a
// pure judge of the reply. fetch is injected, so tests never touch the network. "auto" only adds a check mark: Rank counts
// it the same as "evidence" (core/levels.mjs rankOf).
const GH = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/(releases\/tag\/([^\s?#]+)|pull\/(\d+))\/?(?:[?#].*)?$/i;
const CVE = /^CVE-\d{4}-\d{4,}$/i, DOI = /^10\.\d{4,9}\/\S+$/;
const same = (a, b) => !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase();

// The claim -> what to check, or null (no verifier for this kind or proof). Kind and proof must agree: a PR link claimed as a
// talk is not checked.
export function target(claim) {
  const v = String(claim?.proof?.value || '').trim(), gh = v.match(GH);
  switch (claim?.kind) {
    case 'cve': return CVE.test(v) ? { type: 'cve', id: v.toUpperCase() } : null;
    case 'release': return gh?.[4] ? { type: 'release', owner: gh[1], repo: gh[2], tag: decodeURIComponent(gh[4]) } : null;
    case 'pr': return gh?.[5] ? { type: 'pr', owner: gh[1], repo: gh[2], n: Number(gh[5]) } : null;
    case 'paper': {
      const doi = v.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '').replace(/^doi:/i, '');
      return DOI.test(doi) ? { type: 'paper', doi } : null;
    }
    default: return null;
  }
}

const enc = encodeURIComponent;
export function apiUrl(t) {
  return {
    cve: () => `https://cveawg.mitre.org/api/cve/${t.id}`, // the CVE Program's record (cve.org), with the CNA's credits
    release: () => `https://api.github.com/repos/${enc(t.owner)}/${enc(t.repo)}/releases/tags/${enc(t.tag)}`,
    pr: () => `https://api.github.com/repos/${enc(t.owner)}/${enc(t.repo)}/pulls/${t.n}`,
    paper: () => `https://doi.org/api/handles/${t.doi.split('/').map(enc).join('/')}`, // every registration agency, not only Crossref
  }[t.type]();
}

// The API reply (parsed JSON of a 200) -> verified or not. owner: { github, name } from settings.
export function judge(t, j, owner = {}) {
  if (!j || typeof j !== 'object') return false;
  if (t.type === 'cve') {
    const credits = [j.containers?.cna?.credits, ...(j.containers?.adp || []).map((a) => a.credits)].flat().filter(Boolean);
    const who = [owner.github, owner.name].filter((x) => String(x || '').trim().length >= 3).map((x) => String(x).toLowerCase());
    return j.cveMetadata?.state === 'PUBLISHED' && credits.some((c) => who.some((w) => String(c.value || c.user || '').toLowerCase().includes(w)));
  }
  if (t.type === 'release') return !j.draft && same(j.tag_name, t.tag);
  if (t.type === 'pr') return !!j.merged_at && same(j.user?.login, owner.github);
  if (t.type === 'paper') return j.responseCode === 1;
  return false;
}

// -> true (verified), false (looked, not a match: stays "evidence"), null (no verifier). Throws on a network failure or an odd
// status (rate limit, 5xx), so the caller leaves the claim as it is and tries again tomorrow.
export async function verifyClaim(claim, { fetch, owner = {} }) {
  const t = target(claim);
  if (!t) return null;
  const r = await fetch(apiUrl(t), { headers: { Accept: 'application/json', 'User-Agent': 'Ollie' } });
  if (r.status === 404) return false;
  if (!r.ok) throw new Error(`${t.type} check: HTTP ${r.status}`);
  return judge(t, await r.json(), owner);
}

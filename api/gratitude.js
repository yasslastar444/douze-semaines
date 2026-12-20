// GET  /api/gratitude?who=f|y&tz=Europe/Brussels : l’état du défi « 3 choses positives » pour la personne qui regarde
// POST /api/gratitude : { who, tz, date, items:[{a,b,c} x3] } enregistre une journée (si la case est encore ouverte)
// Les données sont dans gratitude.json (dépôt GitHub). Les règles sont vérifiées ICI, avec l’horloge du serveur.
const REPO = process.env.GH_REPO;
const BRANCH = process.env.GH_BRANCH || "main";
const FILE = "gratitude.json";
const START = "2026-12-21", END = "2026-12-27";       // lundi 21 au dimanche 27 décembre
const CUTOFF_HOUR = 2;                                  // case ouverte jusqu’à 2 h du matin le lendemain
const DEFAULT_TZ = { f: "Europe/Brussels", y: "Asia/Tokyo" };

const url = () => "https://api.github.com/repos/" + REPO + "/contents/" + FILE;
const headers = (accept) => ({
  Authorization: "Bearer " + process.env.GH_TOKEN,
  Accept: accept || "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "douze-semaines"
});

function nextDay(d) { const t = new Date(d + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() + 1); return t.toISOString().slice(0, 10); }
function programDays() { const out = []; for (let d = START; d <= END; d = nextDay(d)) out.push(d); return out; }
function validTz(tz) { try { new Intl.DateTimeFormat("en-CA", { timeZone: tz }); return tz; } catch (e) { return null; } }
function localParts(ms, tz) {
  const p = {};
  new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(ms)).forEach((x) => { p[x.type] = x.value; });
  return { date: p.year + "-" + p.month + "-" + p.day, hour: +p.hour };
}
function status(date, ms, tz) {
  const l = localParts(ms, tz);
  if (l.date === date || (l.date === nextDay(date) && l.hour < CUTOFF_HOUR)) return "open";
  return l.date < date ? "future" : "locked";
}
function valid(entry) {
  return !!entry && Array.isArray(entry.items) && entry.items.length === 3 &&
    entry.items.every((i) => ["a", "b", "c"].every((k) => typeof i[k] === "string" && i[k].trim().length >= 3));
}
async function read() {
  const r = await fetch(url() + "?ref=" + BRANCH, { headers: headers() });
  if (!r.ok) return { data: {}, sha: undefined };
  const j = await r.json();
  let data = {};
  try { data = JSON.parse(Buffer.from(j.content || "", "base64").toString("utf8")) || {}; } catch (e) { data = {}; }
  return { data, sha: j.sha };
}
function view(data, who, tz, ms) {
  const other = who === "f" ? "y" : "f", days = {};
  let completed = 0;
  programDays().forEach((date) => {
    const e = data[date] || {}, mine = e[who] || null, theirs = e[other] || null;
    if (valid(mine)) completed++;
    days[date] = { status: status(date, ms, tz), mine, other: theirs ? (mine ? theirs : { hidden: true }) : null };
  });
  const total = programDays().length;
  return { now: ms, start: START, end: END, total, completed, surprise: completed === total, days };
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json");
  const ms = Date.now();
  if (req.method === "GET") {
    const who = req.query && req.query.who === "y" ? "y" : "f";
    const tz = validTz(req.query && req.query.tz) || DEFAULT_TZ[who];
    const { data } = await read();
    return res.status(200).json(view(data, who, tz, ms));
  }
  if (req.method !== "POST") return res.status(405).end();
  const b = req.body || {};
  const who = b.who === "y" ? "y" : b.who === "f" ? "f" : null;
  const tz = validTz(b.tz) || (who && DEFAULT_TZ[who]);
  if (!who || !programDays().includes(b.date)) return res.status(400).json({ error: "requête invalide" });
  const items = Array.isArray(b.items) ? b.items.slice(0, 3).map((i) => ({
    a: String((i && i.a) || "").trim().slice(0, 400), b: String((i && i.b) || "").trim().slice(0, 600), c: String((i && i.c) || "").trim().slice(0, 600)
  })) : [];
  if (!valid({ items })) return res.status(400).json({ error: "incomplet" });
  const st = status(b.date, ms, tz);
  if (st !== "open") return res.status(403).json({ error: st === "future" ? "future" : "locked" });
  const { data, sha } = await read();
  data[b.date] = data[b.date] || {};
  data[b.date][who] = { items, t: ms, tz };
  const put = await fetch(url(), {
    method: "PUT", headers: headers(),
    body: JSON.stringify({ message: "[skip ci] défi 3 choses positives", content: Buffer.from(JSON.stringify(data, null, 2)).toString("base64"), branch: BRANCH, sha })
  });
  if (!put.ok) return res.status(502).json({ error: "github" });
  return res.status(200).json(view(data, who, tz, ms));
};
module.exports._test = { status, nextDay, localParts, view, programDays, valid };

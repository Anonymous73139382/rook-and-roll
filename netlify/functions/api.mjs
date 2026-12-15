import { getStore } from "@netlify/blobs";
const S = () => getStore("rook");
const J = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { "content-type": "application/json" } });
const rnd = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, "0")).join("");
const U = (u) => String(u || "").toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 40);
const UA = { headers: { "User-Agent": "RookAndRoll/1.0 (Netlify site)" } };
const MODES = ["rapid", "blitz", "bullet", "daily"];

async function cc(path) {
  try { const r = await fetch("https://api.chess.com/pub/player/" + path, UA); return r.ok ? r.json() : null; } catch { return null; }
}
// Ratings and records come only from chess.com. Cached 5 minutes.
async function stats(u) {
  const s = S(), k = "stats/" + u, c = await s.get(k, { type: "json" });
  if (c && Date.now() - c.t < 300000) return c.d;
  const raw = await cc(u + "/stats");
  if (!raw) return c ? c.d : null;
  const d = { ratings: {}, w: 0, l: 0, d: 0 };
  for (const m of MODES) {
    const x = raw["chess_" + m]; if (!x) continue;
    d.ratings[m] = x.last?.rating ?? null;
    const r = x.record || {}; d.w += r.win || 0; d.l += r.loss || 0; d.d += r.draw || 0;
  }
  await s.setJSON(k, { t: Date.now(), d });
  return d;
}
async function me(req) {
  const t = (req.headers.get("authorization") || "").replace("Bearer ", "");
  if (!t) return null;
  const r = await S().get("tok/" + t, { type: "json" });
  return r ? r.u : null;
}
async function addMember(room, u) {
  const b = (await stats(u)) || { w: 0, l: 0, d: 0 };
  if (!room.members[u]) room.members[u] = { base: { w: b.w, l: b.l, d: b.d }, at: Date.now() };
}
async function allRooms() {
  const s = S(), { blobs } = await s.list({ prefix: "rooms/" });
  return (await Promise.all(blobs.map(b => s.get(b.key, { type: "json" })))).filter(Boolean);
}

export default async (req) => {
  const url = new URL(req.url), p = url.pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean);
  const s = S(), body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
  const route = req.method + " " + (p[0] || "");

  if (route === "POST claim") {
    const u = U(body.username);
    if (!u || !(await cc(u))) return J({ error: "No chess.com account with that username." }, 404);
    const code = "RR-" + rnd(3).toUpperCase();
    await s.setJSON("pending/" + u, { code, t: Date.now() });
    return J({ code });
  }
  if (route === "POST verify") {
    const u = U(body.username), pend = await s.get("pending/" + u, { type: "json" });
    if (!pend || Date.now() - pend.t > 3600000) return J({ error: "Code expired. Start again." }, 400);
    const prof = await cc(u);
    if (!prof || !String(prof.location || "").includes(pend.code))
      return J({ error: "Code not found in your chess.com location yet. It can take a minute to appear." }, 400);
    const token = rnd(24);
    await s.setJSON("tok/" + token, { u });
    await s.setJSON("users/" + u, { u, name: prof.username, avatar: prof.avatar || "", at: Date.now() });
    await s.delete("pending/" + u);
    return J({ token, username: prof.username });
  }
  const u = await me(req);
  if (route === "GET me") return u ? J({ username: u }) : J({ error: "Not signed in" }, 401);

  if (route === "GET global") {
    const { blobs } = await s.list({ prefix: "users/" });
    const rows = await Promise.all(blobs.slice(0, 60).map(async b => {
      const usr = await s.get(b.key, { type: "json" }); if (!usr) return null;
      const st = await stats(usr.u); return st ? { u: usr.name, ...st } : null;
    }));
    return J({ rows: rows.filter(Boolean) });
  }
  if (!u) return J({ error: "Sign in with chess.com first." }, 401);

  if (route === "GET rooms" && !p[1]) {
    const rooms = await allRooms();
    return J({ rooms: rooms.filter(r => r.pub || r.members[u]).map(r => ({ id: r.id, name: r.name, pub: r.pub, n: Object.keys(r.members).length, mine: !!r.members[u] })) });
  }
  if (route === "POST rooms") {
    const name = String(body.name || "").trim().slice(0, 50);
    if (!name) return J({ error: "Name the room." }, 400);
    const room = { id: rnd(4), name, pub: !!body.pub, code: rnd(3).toUpperCase(), owner: u, members: {} };
    await addMember(room, u); await s.setJSON("rooms/" + room.id, room);
    return J({ id: room.id });
  }
  if (route === "POST join") {
    const rooms = await allRooms();
    const room = rooms.find(r => (body.id && r.id === body.id && r.pub) || (body.code && !r.pub && r.code === String(body.code).toUpperCase().trim()));
    if (!room) return J({ error: "No room found." }, 404);
    await addMember(room, u); await s.setJSON("rooms/" + room.id, room);
    return J({ id: room.id });
  }
  if (route === "GET rooms" && p[1]) {
    const room = await s.get("rooms/" + p[1].replace(/[^a-z0-9]/g, ""), { type: "json" });
    if (!room || (!room.pub && !room.members[u])) return J({ error: "Room not found." }, 404);
    const rows = await Promise.all(Object.entries(room.members).map(async ([m, v]) => {
      const st = (await stats(m)) || { ratings: {}, w: 0, l: 0, d: 0 };
      return { u: m, ratings: st.ratings, w: st.w, l: st.l, d: st.d, gw: Math.max(0, st.w - v.base.w), gl: Math.max(0, st.l - v.base.l), gd: Math.max(0, st.d - v.base.d) };
    }));
    return J({ name: room.name, pub: room.pub, code: room.members[u] ? room.code : null, joined: !!room.members[u], rows });
  }
  return J({ error: "Not found" }, 404);
};
export const config = { path: "/api/*" };

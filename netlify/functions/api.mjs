import { getStore } from "@netlify/blobs";
const S = () => getStore("rook");
const J = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { "content-type": "application/json" } });
const rnd = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, "0")).join("");
const U = (u) => String(u || "").toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 40);
const UA = { headers: { "User-Agent": "RookAndRoll/1.0 (Netlify site)" } };
const MODES = ["rapid", "blitz", "bullet", "daily"];
const Z = () => ({ w: 0, l: 0, d: 0 });
const EMPTY = () => ({ ratings: {}, rec: Object.fromEntries(MODES.map(m => [m, Z()])) });
const clone = (x) => JSON.parse(JSON.stringify(x));
const okLink = (l) => (/^https:\/\/(www\.)?chess\.com\//.test(String(l || "")) ? l : "");
const clip = (t, n) => String(t || "").trim().slice(0, n);
const pick = (arr) => [...new Set((Array.isArray(arr) ? arr : []).map(U))].filter(Boolean).slice(0, 10);
const ADMIN = () => "oghotdogking";
const banned = (u) => S().get("bans/" + u, { type: "json" });
const banSet = async () => new Set((await S().list({ prefix: "bans/" })).blobs.map(x => x.key.slice(5)));
// Scores the admin has covered up, per player and game type: { rapid: { r: hide rating, s: hide W/L/D } }
async function hidesAll() {
  const s = S(), { blobs } = await s.list({ prefix: "hides/" }), o = {};
  await Promise.all(blobs.map(async b => { o[b.key.slice(6)] = await s.get(b.key, { type: "json" }); }));
  return o;
}
function mask(row, h, adm) {
  if (!h) return row;
  row.hid = h;
  if (adm) return row;
  for (const m of MODES) {
    if (h[m] && h[m].r) row.ratings[m] = null;
    if (h[m] && h[m].s) { row.rec[m] = null; if (row.gain) row.gain[m] = null; }
  }
  return row;
}

async function cc(path) {
  try { const r = await fetch("https://api.chess.com/pub/player/" + path, UA); return r.ok ? r.json() : null; } catch { return null; }
}
async function stats(u) {
  const s = S(), k = "stats/" + u, c = await s.get(k, { type: "json" });
  if (c && c.d.rec && Date.now() - c.t < 300000) return c.d;
  const raw = await cc(u + "/stats");
  if (!raw) return c && c.d.rec ? c.d : null;
  const d = { ratings: {}, rec: {} };
  for (const m of MODES) {
    const x = raw["chess_" + m], r = x?.record || {};
    d.ratings[m] = x?.last?.rating ?? null;
    d.rec[m] = { w: r.win || 0, l: r.loss || 0, d: r.draw || 0 };
  }
  await s.setJSON(k, { t: Date.now(), d });
  return d;
}
async function prof(u) {
  const s = S(), k = "prof/" + u, c = await s.get(k, { type: "json" });
  if (c && Date.now() - c.t < 120000) return c.d;
  const p = await cc(u);
  if (!p) return c ? c.d : null;
  const d = { last: (p.last_online || 0) * 1000 };
  await s.setJSON(k, { t: Date.now(), d });
  return d;
}
async function daily(u) {
  const s = S(), k = "daily/" + u, c = await s.get(k, { type: "json" });
  if (c && Date.now() - c.t < 120000) return c.g;
  const raw = await cc(u + "/games");
  if (!raw) return c ? c.g : [];
  const nm = (x) => String(x || "").split("/").pop().toLowerCase();
  const g = (raw.games || []).map(x => ({ url: x.url, w: nm(x.white), b: nm(x.black), turn: x.turn, by: (x.move_by || 0) * 1000 }));
  await s.setJSON(k, { t: Date.now(), g });
  return g;
}
async function me(req) {
  const t = (req.headers.get("authorization") || "").replace("Bearer ", "");
  if (!t) return null;
  const r = await S().get("tok/" + t, { type: "json" });
  return r ? r.u : null;
}
async function addMember(room, u) {
  if (!room.members[u]) { const st = (await stats(u)) || EMPTY(); room.members[u] = { base: clone(st.rec), at: Date.now() }; }
}
const loadRoom = (id) => S().get("rooms/" + String(id || "").replace(/[^a-z0-9]/g, ""), { type: "json" });
const save = (r) => S().setJSON("rooms/" + r.id, r);
async function allRooms() {
  const s = S(), { blobs } = await s.list({ prefix: "rooms/" });
  return (await Promise.all(blobs.map(b => s.get(b.key, { type: "json" })))).filter(Boolean);
}
async function purge(t) {
  for (const r of await allRooms()) {
    if (!r.members[t]) continue;
    delete r.members[t]; (r.tours || []).forEach(x => { x.players = x.players.filter(q => q !== t); });
    await save(r);
  }
}
async function monthGames(u, y, m) {
  const s = S(), k = `arch/${u}/${y}-${m}`, c = await s.get(k, { type: "json" });
  if (c && Date.now() - c.t < 300000) return c.g;
  const raw = await cc(`${u}/games/${y}/${String(m).padStart(2, "0")}`);
  if (!raw) return c ? c.g : [];
  const g = (raw.games || []).filter(x => x.rules === "chess").map(x => ({
    url: x.url, w: x.white.username.toLowerCase(), b: x.black.username.toLowerCase(),
    wr: x.white.result, br: x.black.result, tc: x.time_class, t: x.end_time * 1000 }));
  await s.setJSON(k, { t: Date.now(), g });
  return g;
}

export default async (req) => {
  const p = new URL(req.url).pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean);
  const s = S(), M = req.method, body = M === "POST" ? await req.json().catch(() => ({})) : {};
  const [a, b, c, d, e] = p, route = M + " " + (a || "");

  if (route === "POST claim") {
    const u = U(body.username);
    if (!u || !(await cc(u))) return J({ error: "No chess.com account with that username." }, 404);
    if (await banned(u)) return J({ error: "This account has been banned." }, 403);
    const code = "RR-" + rnd(3).toUpperCase();
    await s.setJSON("pending/" + u, { code, t: Date.now() });
    return J({ code });
  }
  if (route === "POST verify") {
    const u = U(body.username), pend = await s.get("pending/" + u, { type: "json" });
    if (await banned(u)) return J({ error: "This account has been banned." }, 403);
    if (!pend || Date.now() - pend.t > 3600000) return J({ error: "Code expired. Start again." }, 400);
    let pr = null, rl = false;
    try {
      const r = await fetch("https://api.chess.com/pub/player/" + u + "?_=" + Date.now(), { ...UA, cache: "no-store" });
      if (r.status === 429) rl = true; else if (r.ok) pr = await r.json();
    } catch {}
    if (rl) return J({ error: "Chess.com is busy right now. Keep waiting, we'll retry." }, 429);
    if (!pr || !String(pr.location || "").toLowerCase().includes(pend.code.toLowerCase()))
      return J({ error: "Code not found in your chess.com location yet. It can take a few minutes to appear." }, 400);
    const token = rnd(24);
    await s.setJSON("tok/" + token, { u });
    await s.setJSON("users/" + u, { u, name: pr.username, at: Date.now() });
    await s.delete("pending/" + u);
    return J({ token, username: pr.username });
  }
  const u = await me(req);
  if (u && (await banned(u))) return J({ error: "Your account has been banned.", banned: 1 }, 403);
  if (route === "GET me") return u ? J({ username: u, admin: !!ADMIN() && u === ADMIN() }) : J({ error: "Not signed in" }, 401);

  if (route === "GET global") {
    const [{ blobs }, bn, hs] = await Promise.all([s.list({ prefix: "users/" }), banSet(), hidesAll()]);
    const adm = !!u && u === ADMIN();
    const rows = await Promise.all(blobs.slice(0, 60).map(async x => {
      const usr = await s.get(x.key, { type: "json" }); if (!usr || bn.has(usr.u)) return null;
      const st = await stats(usr.u); return st ? mask({ u: usr.name, ratings: st.ratings, rec: st.rec }, hs[usr.u], adm) : null;
    }));
    return J({ rows: rows.filter(Boolean) });
  }
  if (!u) return J({ error: "Sign in with chess.com first." }, 401);

  if (route === "GET users") {
    const [{ blobs }, bn] = await Promise.all([s.list({ prefix: "users/" }), banSet()]);
    const us = await Promise.all(blobs.slice(0, 200).map(x => s.get(x.key, { type: "json" })));
    return J({ users: us.filter(x => x && x.u !== u && !bn.has(x.u)).map(x => x.u).sort() });
  }

  // Suggestions, bug reports and player reports
  if (route === "POST report") {
    const kind = ["suggestion", "bug", "player"].includes(body.kind) ? body.kind : "suggestion";
    const text = clip(body.text, 1000), target = kind === "player" ? U(body.target) : "";
    if (!text || (kind === "player" && !target)) return J({ error: "Fill in the details first." }, 400);
    const rk = "rl/" + u, arr = ((await s.get(rk, { type: "json" })) || []).filter(t => Date.now() - t < 36e5);
    if (arr.length >= 5) return J({ error: "You've sent a few already. Try again in a bit." }, 429);
    arr.push(Date.now()); await s.setJSON(rk, arr);
    const id = rnd(4);
    await s.setJSON("reports/" + id, { id, kind, from: u, target, text, t: Date.now(), status: "open" });
    return J({ ok: 1 });
  }

  // Admin panel (only the account named in ADMIN)
  if (a === "admin") {
    if (!ADMIN() || u !== ADMIN()) return J({ error: "Not allowed." }, 403);
    if (M === "GET" && b === "overview") {
      const [us, rl, rp, bn, hides] = await Promise.all([s.list({ prefix: "users/" }), allRooms(), s.list({ prefix: "reports/" }), s.list({ prefix: "bans/" }), hidesAll()]);
      const bset = new Set(bn.blobs.map(x => x.key.slice(5)));
      const users = (await Promise.all(us.blobs.slice(0, 300).map(x => s.get(x.key, { type: "json" })))).filter(Boolean).map(x => ({ u: x.u, at: x.at, banned: bset.has(x.u) }));
      const reports = (await Promise.all(rp.blobs.slice(0, 300).map(x => s.get(x.key, { type: "json" })))).filter(Boolean).sort((x, y) => y.t - x.t);
      const bans = await Promise.all(bn.blobs.map(async x => ({ u: x.key.slice(5), ...((await s.get(x.key, { type: "json" })) || {}) })));
      return J({ users, reports, bans, hides, rooms: rl.map(r => ({ id: r.id, name: r.name, pub: r.pub, n: Object.keys(r.members).length, owner: r.owner })) });
    }
    // Cover up or show a player's scores: mode = a game type or "all", what = "r" (rating), "s" (W/L/D) or "both"
    if (M === "POST" && b === "hide") {
      const t = U(body.u), on = !!body.on, what = ["r", "s", "both"].includes(body.what) ? body.what : "both";
      const modes = body.mode === "all" ? MODES : MODES.includes(body.mode) ? [body.mode] : [];
      if (!t || !modes.length) return J({ error: "Pick a player and a game type." }, 400);
      const h = (await s.get("hides/" + t, { type: "json" })) || {};
      for (const m of modes) {
        h[m] = h[m] || {};
        if (what !== "s") h[m].r = on;
        if (what !== "r") h[m].s = on;
        if (!h[m].r && !h[m].s) delete h[m];
      }
      if (Object.keys(h).length) await s.setJSON("hides/" + t, h); else await s.delete("hides/" + t);
      return J({ ok: 1 });
    }
    if (M === "POST" && b === "ban") {
      const t = U(body.u);
      if (!t || t === ADMIN()) return J({ error: "Can't ban that account." }, 400);
      await s.setJSON("bans/" + t, { t: Date.now(), reason: clip(body.reason, 200) });
      await purge(t); return J({ ok: 1 });
    }
    if (M === "POST" && b === "unban") { await s.delete("bans/" + U(body.u)); return J({ ok: 1 }); }
    if (M === "POST" && b === "report") {
      const id = String(body.id || "").replace(/[^a-z0-9]/g, "");
      if (body.act === "delete") { await s.delete("reports/" + id); return J({ ok: 1 }); }
      const r = await s.get("reports/" + id, { type: "json" });
      if (r) { r.status = "done"; await s.setJSON("reports/" + id, r); }
      return J({ ok: 1 });
    }
    if (M === "POST" && b === "roomdelete") {
      const id = String(body.id || "").replace(/[^a-z0-9]/g, "");
      await s.delete("rooms/" + id); await s.delete("chat/" + id); return J({ ok: 1 });
    }
    if (M === "GET" && b === "chat") {
      const all = (await s.get("chat/" + String(c || "").replace(/[^a-z0-9]/g, ""), { type: "json" })) || [];
      return J({ msgs: all.filter(x => !x.to || !x.to.length).slice(-100) });
    }
    if (M === "POST" && b === "chatdelete") {
      const k = "chat/" + String(body.room || "").replace(/[^a-z0-9]/g, "");
      const all = (await s.get(k, { type: "json" })) || [];
      await s.setJSON(k, all.filter(x => x.id !== body.id)); return J({ ok: 1 });
    }
    return J({ error: "Not found" }, 404);
  }

  // Mailbox
  if (a === "mail") {
    const k = "mail/" + u, box = (await s.get(k, { type: "json" })) || [];
    if (M === "GET") return J({ msgs: box.slice().reverse(), unread: box.filter(x => !x.read).length });
    if (M === "POST" && b === "send") {
      const text = clip(body.text, 1000), to = pick(body.to).filter(x => x !== u);
      if (!text || !to.length) return J({ error: "Pick at least one person and write a message." }, 400);
      const bn = await banSet(), sent = [];
      for (const r of to) {
        if (bn.has(r) || !(await s.get("users/" + r, { type: "json" }))) continue;
        const kk = "mail/" + r, bx = (await s.get(kk, { type: "json" })) || [];
        bx.push({ id: rnd(4), from: u, to, text, t: Date.now(), read: false });
        await s.setJSON(kk, bx.slice(-100)); sent.push(r);
      }
      if (!sent.length) return J({ error: "Those people haven't signed in here yet." }, 400);
      return J({ sent });
    }
    if (M === "POST" && b === "read") { box.forEach(x => { x.read = true; }); await s.setJSON(k, box); return J({ ok: 1 }); }
    if (M === "POST" && b === "delete") { await s.setJSON(k, box.filter(x => x.id !== body.id)); return J({ ok: 1 }); }
    return J({ error: "Not found" }, 404);
  }

  if (route === "GET rooms" && !b) {
    const rooms = await allRooms();
    return J({ rooms: rooms.filter(r => r.pub || r.members[u]).map(r => ({ id: r.id, name: r.name, pub: r.pub, n: Object.keys(r.members).length, mine: !!r.members[u] })) });
  }
  if (route === "POST rooms" && !b) {
    const name = String(body.name || "").trim().slice(0, 50);
    if (!name) return J({ error: "Name the room." }, 400);
    const room = { id: rnd(4), name, pub: !!body.pub, code: rnd(3).toUpperCase(), owner: u, members: {}, tours: [] };
    await addMember(room, u); await save(room);
    return J({ id: room.id });
  }
  if (route === "POST join") {
    const rooms = await allRooms();
    const room = rooms.find(r => (body.id && r.id === body.id && r.pub) || (body.code && !r.pub && r.code === String(body.code).toUpperCase().trim()));
    if (!room) return J({ error: "No room found." }, 404);
    await addMember(room, u); await save(room);
    return J({ id: room.id });
  }

  if (a === "rooms" && b) {
    const room = await loadRoom(b);
    if (!room || (!room.pub && !room.members[u])) return J({ error: "Room not found." }, 404);
    room.tours = room.tours || [];
    const owner = room.owner === u, member = !!room.members[u];
    const drop = (t) => room.tours.forEach(x => { x.players = x.players.filter(q => q !== t); });
    const deny = () => J({ error: "Only the room owner can do that." }, 403);

    if (M === "POST" && c === "delete") { if (!owner) return deny(); await s.delete("rooms/" + room.id); await s.delete("chat/" + room.id); return J({ ok: 1 }); }
    if (M === "POST" && c === "kick") {
      const t = U(body.u);
      if (!owner) return deny();
      if (t === room.owner || !room.members[t]) return J({ error: "Can't remove that player." }, 400);
      delete room.members[t]; drop(t); await save(room); return J({ ok: 1 });
    }
    if (M === "POST" && c === "leave") {
      if (owner || !member) return J({ error: "Owners must delete the room instead." }, 400);
      delete room.members[u]; drop(u); await save(room); return J({ ok: 1 });
    }
    if (c === "chat") {
      if (!member) return J({ error: "Join the room first." }, 403);
      const k = "chat/" + room.id, all = (await s.get(k, { type: "json" })) || [];
      if (M === "POST") {
        const text = clip(body.text, 500);
        if (!text) return J({ error: "Write something." }, 400);
        const to = pick(body.to).filter(x => room.members[x] && x !== u);
        all.push({ id: rnd(4), from: u, to, text, t: Date.now() });
        await s.setJSON(k, all.slice(-200)); return J({ ok: 1 });
      }
      return J({
        msgs: all.filter(x => !x.to || !x.to.length || x.from === u || x.to.includes(u)).slice(-100),
        members: Object.keys(room.members).filter(x => x !== u)
      });
    }
    if (c === "tournaments") {
      if (M === "POST" && !d) {
        if (!owner) return deny();
        const name = String(body.name || "").trim().slice(0, 60), start = +body.start, end = +body.end;
        const tc = ["any", ...MODES].includes(body.tc) ? body.tc : "any";
        if (!name || !start || !end || end <= start) return J({ error: "Give a name and a valid start and end." }, 400);
        if (end - start > 31 * 864e5) return J({ error: "Tournaments can last up to 31 days." }, 400);
        const t = { id: rnd(3), name, tc, start, end, link: okLink(body.link), players: [u] };
        room.tours.push(t); await save(room); return J({ id: t.id });
      }
      const t = room.tours.find(x => x.id === d);
      if (!t) return J({ error: "Tournament not found." }, 404);
      if (M === "POST" && e === "join") {
        if (!member) return J({ error: "Join the room first." }, 403);
        if (!t.players.includes(u)) { if (t.players.length >= 16) return J({ error: "Tournament is full (16 players)." }, 400); t.players.push(u); }
        await save(room); return J({ ok: 1 });
      }
      if (M === "POST" && e === "leave") { t.players = t.players.filter(q => q !== u); await save(room); return J({ ok: 1 }); }
      if (M === "POST" && e === "delete") { if (!owner) return deny(); room.tours = room.tours.filter(x => x !== t); await save(room); return J({ ok: 1 }); }
      if (M === "GET") {
        const set = new Set(t.players), tab = {}, seen = new Set(), list = [];
        t.players.forEach(q => { tab[q] = { u: q, w: 0, l: 0, d: 0, pts: 0 }; });
        const months = [];
        for (let x = new Date(Date.UTC(new Date(t.start).getUTCFullYear(), new Date(t.start).getUTCMonth(), 1)); x.getTime() <= t.end; x.setUTCMonth(x.getUTCMonth() + 1))
          months.push([x.getUTCFullYear(), x.getUTCMonth() + 1]);
        const batches = await Promise.all(t.players.flatMap(q => months.map(([y, m]) => monthGames(q, y, m))));
        for (const g of batches.flat()) {
          if (seen.has(g.url) || !set.has(g.w) || !set.has(g.b) || g.w === g.b) continue;
          if (g.t < t.start || g.t > t.end || (t.tc !== "any" && g.tc !== t.tc)) continue;
          seen.add(g.url);
          const res = g.wr === "win" ? "1-0" : g.br === "win" ? "0-1" : "½-½";
          if (res === "1-0") { tab[g.w].w++; tab[g.w].pts++; tab[g.b].l++; }
          else if (res === "0-1") { tab[g.b].w++; tab[g.b].pts++; tab[g.w].l++; }
          else { tab[g.w].d++; tab[g.b].d++; tab[g.w].pts += .5; tab[g.b].pts += .5; }
          list.push({ w: g.w, b: g.b, res, url: g.url, t: g.t });
        }
        const rows = Object.values(tab).sort((x, y) => y.pts - x.pts || y.w - x.w);
        return J({ t: { id: t.id, name: t.name, tc: t.tc, start: t.start, end: t.end, link: t.link }, rows, games: list.sort((x, y) => y.t - x.t).slice(0, 15), owner, joined: t.players.includes(u), member, roomName: room.name });
      }
    }
    if (M === "GET" && c === "activity") {
      const names = Object.keys(room.members).slice(0, 20), now = new Date(), seen = new Set(), recent = [];
      const months = [[now.getUTCFullYear(), now.getUTCMonth() + 1]];
      if (now.getUTCDate() <= 1) { const pm = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)); months.push([pm.getUTCFullYear(), pm.getUTCMonth() + 1]); }
      const rows = await Promise.all(names.map(async q => {
        const [pf, dg, ...ms] = await Promise.all([prof(q), daily(q), ...months.map(([y, m]) => monthGames(q, y, m))]);
        ms.flat().forEach(g => {
          if (g.t < Date.now() - 864e5 || seen.has(g.url)) return;
          seen.add(g.url);
          recent.push({ url: g.url, w: g.w, b: g.b, res: g.wr === "win" ? "1-0" : g.br === "win" ? "0-1" : "½-½", tc: g.tc, t: g.t });
        });
        return { u: q, last: pf ? pf.last : 0, daily: dg.map(x => ({ url: x.url, opp: x.w === q ? x.b : x.w, mine: x.turn === (x.w === q ? "white" : "black"), by: x.by })) };
      }));
      return J({ rows, recent: recent.sort((x, y) => y.t - x.t).slice(0, 20) });
    }
    if (M === "GET" && !c) {
      let dirty = false;
      const hs = await hidesAll(), adm = u === ADMIN();
      const rows = await Promise.all(Object.entries(room.members).map(async ([m, v]) => {
        const st = (await stats(m)) || EMPTY();
        if (!v.base || !v.base.rapid) { v.base = clone(st.rec); dirty = true; }
        const gain = {};
        for (const md of MODES) { const q = v.base[md] || Z(), r = st.rec[md]; gain[md] = { w: Math.max(0, r.w - q.w), l: Math.max(0, r.l - q.l), d: Math.max(0, r.d - q.d) }; }
        return mask({ u: m, ratings: st.ratings, rec: st.rec, gain }, hs[m], adm);
      }));
      if (dirty) await save(room);
      return J({ name: room.name, pub: room.pub, owner: room.owner, isOwner: owner, code: member ? room.code : null, joined: member, rows,
        tours: room.tours.map(t => ({ id: t.id, name: t.name, tc: t.tc, start: t.start, end: t.end, n: t.players.length })) });
    }
  }
  return J({ error: "Not found" }, 404);
};
export const config = { path: "/api/*" };

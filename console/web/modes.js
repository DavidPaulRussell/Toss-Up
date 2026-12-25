// TOSS UP / QUALIA — game modes built from four JSON ruleset pillars (tu-modes/1).
//   1. Team & Roster Split : 2-team | 4-team | free-for-all | asymmetric (sizes), roster size, AI fill
//   2. Tag Consequence     : what a completed tag (shields to 0) does: score | freeze | infect | eliminate | champ
//   3. Respawn & Escalation: respawn timer (or none), escalation over time, rounds (gauntlet / bracket)
//   4. Win Condition       : score | time | last-standing | turf | champ | rounds | bracket
// Every preset is plain JSON (web/modes.json mirrors these). ?gm=<id> selects a mode; ?gm=fun&rules=<json|base64url json>
// overrides pillars for Fun Mode. Without ?gm (and without ?mode=29v29) nothing here runs: classic and 29 v 29 are unchanged.
// Everything is deterministic: seeded rnd() only, fixed 1/60 s steps, state kept in S.gm (snapshotted + hashed by netplay).
export const TEAM_COLORS = ["#2f7fd8", "#e0479a", "#3fbf6a", "#f2a71b", "#9b59ff", "#ff5a36"];
export const TEAM_NAMES = ["A", "B", "C", "D", "E", "F"];
const P = (id, group, name, split, tag, respawn, win, extra = {}) => ({ id, group, name, label: group + " · " + name, pillars: { split, tag, respawn, win }, ...extra });
export const MODES = {
  core: P("core", "Party Mode", "Toss-Up Core", { kind: "2team", roster: "classic" }, { kind: "score" }, { kind: "timer", seconds: 2.5 }, { kind: "score", target: 15, seconds: 180 }, { builtin: "classic" }),
  clash29: P("clash29", "Exciting Mode", "29 v 29 Full-Roster Clash", { kind: "2team", roster: 58, sizes: [29, 29] }, { kind: "score" }, { kind: "timer", seconds: 2.5 }, { kind: "score", target: 150, seconds: 180 }, { builtin: "29v29" }),
  fun: P("fun", "Fun Mode", "Custom Rules", { kind: "2team", roster: 8 }, { kind: "score", shields: 3, points: 1 }, { kind: "timer", seconds: 2.5 }, { kind: "score", target: 15, seconds: 180 }),
  gauntlet: P("gauntlet", "Exciting Mode", "Gauntlet", { kind: "2team", roster: 58, sizes: [29, 29] }, { kind: "eliminate" }, { kind: "none", rounds: { count: 5, seconds: 60, breakSeconds: 4 } }, { kind: "rounds", seconds: 60 }),
  turf4: P("turf4", "Party Mode", "4-Way Turf War", { kind: "4team", roster: 16 }, { kind: "score", shields: 3, points: 1 }, { kind: "timer", seconds: 3 }, { kind: "turf", target: 150, seconds: 180, zoneRadius: 7, tickSeconds: 1 }),
  freeze: P("freeze", "Party Mode", "Laser Freeze Tag", { kind: "2team", roster: 8 }, { kind: "freeze", shields: 1, thawSeconds: 1.5, thawRadius: 1.8 }, { kind: "none" }, { kind: "last-standing", seconds: 180 }),
  infect: P("infect", "Party Mode", "Neon Infection", { kind: "asymmetric", roster: 16, sizes: [15, 1], names: ["Survivors", "Infected"] }, { kind: "infect", shields: 1 }, { kind: "none" }, { kind: "last-standing", seconds: 180, survivorTeam: 0, infectedTeam: 1 }),
  champ: P("champ", "Party Mode", "Protect the Champ", { kind: "2team", roster: 8 }, { kind: "champ", shields: 3, champShields: 6, points: 1, champPoints: 5 }, { kind: "timer", seconds: 3 }, { kind: "champ", seconds: 180 }),
  bracket: P("bracket", "Party Mode", "58-Player Arena Bracket", { kind: "ffa", roster: 58 }, { kind: "eliminate" }, { kind: "none", rounds: { seconds: 45, breakSeconds: 4 } }, { kind: "bracket", seconds: 45 }),
};
export const MODE_ORDER = ["core", "clash29", "fun", "gauntlet", "turf4", "freeze", "infect", "champ", "bracket"];
const B64 = (s) => { s = s.replace(/-/g, "+").replace(/_/g, "/"); return decodeURIComponent(escape(atob(s + "===".slice((s.length + 3) % 4)))); };
export function rulesFromParam(v) { if (!v) return null; try { return JSON.parse(v.trim().startsWith("{") ? v : B64(v)); } catch { try { return JSON.parse(B64(v)); } catch { return null; } } }
const deepMerge = (a, b) => { const o = Array.isArray(a) ? a.slice() : { ...a }; for (const k of Object.keys(b || {})) o[k] = b[k] && typeof b[k] === "object" && !Array.isArray(b[k]) && a && typeof a[k] === "object" ? deepMerge(a[k], b[k]) : b[k]; return o; };
// resolve ?gm= (and ?mode=29v29) -> ruleset or null (= classic behaviour, untouched code paths)
export function resolveMode(qs, custom) { let id = qs.get("gm"); if (!id && qs.get("mode") === "29v29") return null; if (!id) return null; if (id === "29v29") id = "clash29";
  const base = MODES[id]; if (!base) return null; let R = JSON.parse(JSON.stringify(base)); const ov = custom || rulesFromParam(qs.get("rules")); if (ov) R = deepMerge(R, ov.pillars ? ov : { pillars: ov });
  const sp = R.pillars.split; sp.teams = sp.kind === "4team" ? 4 : sp.kind === "ffa" ? Math.min(58, sp.roster | 0 || 58) : sp.kind === "asymmetric" ? (sp.sizes ? sp.sizes.length : 2) : 2;
  if (!sp.sizes || sp.sizes.length !== sp.teams) { const n = Math.min(58, Math.max(sp.teams, sp.roster | 0 || 8)); sp.sizes = Array.from({ length: sp.teams }, (_, t) => Math.floor(n / sp.teams) + (t < n % sp.teams ? 1 : 0)); }
  sp.roster = sp.sizes.reduce((a, b) => a + b, 0); R.names = sp.names || (sp.kind === "ffa" ? null : TEAM_NAMES); return R; }
export function modeKey(R) { return R ? R.id + ":" + JSON.stringify(R.pillars) : ""; }

// ---------------------------------------------------------------- runtime. H = host game internals (match.js passes them in)
export function createModes(H) {
  const { S, actors, balls, orbs, MAP, rnd, makeActor, throwBall, sfx, aiGrid, SPAWN_A, SPAWN_B, LIM } = H;
  let R = null; const G = () => S.gm;
  const nm = (a) => (H.CAST()[a.charId - 1] || { name: "?" }).name;
  const feed = (txt, team) => { S.feed.unshift({ t: S.t, txt, team: team & 1 }); if (S.feed.length > 12) S.feed.length = 12; };
  const active = (a) => a.down <= 0 && !a.gone;
  function enemiesOf(a) { const o = []; for (const e of actors) if (e !== a && active(e) && hostile(a, e)) o.push(e); return o; }
  function hostile(a, b) { const g = G(); if (g.pair) { const i = actors.indexOf(a), j = actors.indexOf(b); return g.pair[i] === j; } return a.team !== b.team; }
  function matesOf(a) { return actors.filter((m) => m !== a && m.team === a.team); }
  // ---- team split for joining players: coin toss per player (bits from the shared seed), respecting the mode's team sizes
  function assignTeams(bits, n, sizes) { const T = sizes.length, cnt = new Array(T).fill(0), teams = [], coins = [];
    for (let i = 0; i < n; i++) { const c = ((bits[(i * 3) >> 3] >> ((i * 3) & 7)) & 7) % T; coins.push(c); let t = c; for (let k = 0; k < T && cnt[t] >= sizes[t]; k++) t = (t + 1) % T; teams.push(t); cnt[t]++; }
    return { teams, coins }; }
  function spawnPoint(t, j, teams) { if (R.pillars.split.roster >= 58 && teams === 2) { const sl = aiGrid().slots[t & 1]; const p = sl[j % sl.length]; return [p[0] + (t > 1 ? 3 : 0), p[1]]; }
    if (teams === 2) { const sp = t ? SPAWN_B : SPAWN_A; return [sp[0] + (t ? -2 : 2) + (j % 6) * 2.2, sp[1] + 3 + Math.floor(j / 6) * 2.2]; }
    const ang = (t / teams) * Math.PI * 2 + Math.PI, rx = LIM[0] * .62, rz = LIM[1] * .62; return [Math.cos(ang) * rx + ((j % 4) - 1.5) * 1.8, Math.sin(ang) * rz + (Math.floor(j / 4) - 1) * 1.8]; }
  function place(a, t, j, teams) { const [x, z] = spawnPoint(t, j, teams); a.x = x; a.z = z; a.vx = a.vz = 0; a.y = 0; a.vy = 0; a.climbing = 0; }
  // ---- setup
  function setupCommon(chars) { const sp = R.pillars.split, T = sp.teams; S.gm = { id: R.id, teams: T, score: new Array(T).fill(0), round: 1, phase: "play", brk: 0, roundWins: new Array(T).fill(0), elim: 0, esc: 0, zt: 0, champ: [], bracket: null, pair: null, log: [] };
    return { sp, T }; }
  function initActor(a) { const tg = R.pillars.tag; a.shields = tg.shields || 3; a.gone = 0; a.frozen = 0; a.thaw = 0; a.tags = 0; a.champ = 0; a.deaths = 0; }
  function setupSolo(sel) { const { sp, T } = setupCommon(); actors.length = 0; balls.length = 0; const n = sp.roster, ids = [sel + 1, ...Array.from({ length: 58 }, (_, i) => i + 1).filter((i) => i !== sel + 1)].slice(0, n);
    // solo: the player is team A (survivors / a champ's team); the rest fill teams in roster order
    const cnt = new Array(T).fill(0); for (let i = 0; i < n; i++) { let t = 0; if (i > 0) { t = sp.kind === "ffa" ? i : cnt.indexOf(Math.min(...cnt.map((c, k) => c - (k === 0 && cnt[0] >= sp.sizes[0] ? -99 : 0)))); if (sp.kind !== "ffa") { for (let k = 0; k < T; k++) if (cnt[t] >= sp.sizes[t]) t = (t + 1) % T; } }
      if (sp.kind === "ffa") t = i; cnt[t]++; const a = i === 0 ? H.player0(ids[0]) : makeActor(ids[i], t, 0, 0); a.team = t; initActor(a); place(a, t, cnt[t] - 1, T); if (i) actors.push(a); }
    afterSetup(); }
  function setupNet(cfg, netIdx) { const { sp, T } = setupCommon(); actors.length = 0; balls.length = 0; const Hh = cfg.chars, n = sp.roster;
    const ids = [...Hh, ...Array.from({ length: 58 }, (_, i) => i + 1).filter((i) => !Hh.includes(i))].slice(0, Math.max(n, Hh.length));
    const A = assignTeams(cfg.tossBits, Hh.length, sp.sizes), cnt = new Array(T).fill(0); for (const t of A.teams) cnt[t]++;
    const all = A.teams.slice(); for (let i = Hh.length; i < ids.length; i++) { let t = 0; if (sp.kind === "ffa") t = i; else { t = cnt.indexOf(Math.min(...cnt)); } cnt[t]++; all.push(t); }
    const cc = new Array(T).fill(0); for (let i = 0; i < ids.length; i++) { const t = all[i], j = cc[t]++; const a = makeActor(ids[i], t, 0, 0); initActor(a); place(a, t, j, T); actors.push(a); }
    cfg.teams = all.slice(0, Hh.length); cfg.coins = A.coins; cfg.modeTeams = all;
    for (let k = cfg.peers - 1; k >= 0; k--) if (k < Hh.length) S.feed.unshift({ t: 0, txt: "TOSS-UP  " + nm(actors[k]) + " (P" + (k + 1) + ")  ->  " + teamLabel(all[k]), team: all[k] & 1 });
    for (let k = 0; k < cfg.peers; k++) if (actors[k]) actors[k].net = k;
    afterSetup(); }
  function teamLabel(t) { return R.pillars.split.kind === "ffa" ? "SOLO" : (R.names ? R.names[t] : "TEAM " + TEAM_NAMES[t]).toUpperCase().startsWith("TEAM") ? R.names[t].toUpperCase() : "TEAM " + R.names[t].toUpperCase(); }
  function afterSetup() { const g = G(), tg = R.pillars.tag; for (const o of orbs) { o.alive = MAP !== "map03" && tg.kind === "score" && R.pillars.win.kind !== "turf" && g.teams === 2; o.off = !o.alive; o.t = 0; }
    if (tg.kind === "champ") for (let t = 0; t < g.teams; t++) { const c = actors.find((a) => a.team === t); if (c) { c.champ = 1; c.shields = tg.champShields || 6; g.champ.push(actors.indexOf(c)); } }
    if (R.pillars.win.kind === "bracket") bracketStart();
    if (R.pillars.win.kind === "turf") { g.zones = ORBZ().map(([x, z]) => ({ x, z, owner: -1 })); }
    S.timeLeft = R.pillars.respawn.rounds ? R.pillars.respawn.rounds.seconds : R.pillars.win.seconds || 180; S.score = [g.score[0] || 0, g.score[1] || 0]; }
  const ORBZ = () => H.ORB_PADS();
  // ---- bracket
  function bracketStart() { const g = G(); g.bracket = { alive: actors.map((_, i) => i), roundNo: 1, history: [] }; bracketPair(); }
  function bracketPair() { const g = G(), b = g.bracket, al = b.alive.slice(); b.pairs = []; g.pair = new Array(actors.length).fill(-1);
    for (let k = 0; k + 1 < al.length; k += 2) { b.pairs.push([al[k], al[k + 1]]); g.pair[al[k]] = al[k + 1]; g.pair[al[k + 1]] = al[k]; }
    b.bye = al.length % 2 ? al[al.length - 1] : -1; b.pending = b.pairs.map(() => -1); b.hits = actors.map(() => 0);
    b.pairs.forEach(([i, j], k) => { for (const [x, o] of [[i, -1], [j, 1]]) { const a = actors[x]; a.gone = 0; a.down = 0; a.shields = R.pillars.tag.shields || 3; const px = ((k % 6) - 2.5) * (LIM[0] * .3), pz = (Math.floor(k / 6) - 2) * (LIM[1] * .3); a.x = px + o * 3; a.z = pz; a.vx = a.vz = 0; } });
    for (let i = 0; i < actors.length; i++) if (!al.includes(i)) actors[i].gone = 1;
    feed("BRACKET ROUND " + b.roundNo + ": " + al.length + " fighters, " + b.pairs.length + " duels", 0); }
  // ---- tag consequence
  function onTag(victim, by) { const g = G(), tg = R.pillars.tag, rs = R.pillars.respawn; by.tags = (by.tags || 0) + 1; if (by.m) by.m.hits++; victim.flash = .25; sfx("hit");
    const shields = victim.champ ? tg.champShields || 6 : tg.shields || 3;
    if (tg.kind === "freeze" || tg.kind === "infect") { /* one hit */ } else { victim.shields--; if (victim.shields > 0) return; }
    victim.shields = shields; if (victim.m) victim.m.deaths++; if (by.m) by.m.tags++; victim.deaths = (victim.deaths || 0) + 1;
    const base = rs.seconds || 2.5, esc = rs.escalate ? 1 + rs.escalate * (S.t / 60) : 1;
    if (tg.kind === "score" || tg.kind === "champ") { victim.down = rs.kind === "none" ? 1e9 : base * esc * (rs.grow ? 1 + rs.grow * (victim.deaths - 1) : 1); const pts = tg.kind === "champ" ? (victim.champ ? tg.champPoints || 5 : tg.points || 1) : tg.points || 1;
      addScore(by.team, pts); feed(nm(by) + (victim.champ ? "  hit the CHAMP  " : "  tagged  ") + nm(victim) + "  +" + pts, by.team);
      if (tg.kind === "champ" && victim.champ) { g.champDown = (g.champDown || 0) + 1; } }
    else if (tg.kind === "freeze") { victim.down = 1e9; victim.frozen = 1; victim.thaw = 0; feed(nm(by) + "  froze  " + nm(victim), by.team); }
    else if (tg.kind === "infect") { const inf = R.pillars.win.infectedTeam ?? 1; if (by.team === inf && victim.team !== inf) { victim.team = inf; feed(nm(by) + "  infected  " + nm(victim), 1); } else { victim.down = 1.5; } }
    else if (tg.kind === "eliminate") { victim.down = 1e9; victim.gone = 1; g.elim++; feed(nm(by) + "  knocked out  " + nm(victim), by.team);
      if (g.bracket && g.pair) { const i = actors.indexOf(victim), j = actors.indexOf(by); const k = g.bracket.pairs.findIndex((p) => p.includes(i)); if (k >= 0) g.bracket.pending[k] = j; } }
    sfx("tag"); }
  function addScore(t, p) { const g = G(); g.score[t] = (g.score[t] || 0) + p; S.score[0] = g.score[0] || 0; S.score[1] = g.score[1] || 0; }
  function respawn(a) { const T = G().teams; if (a.gone) return; const j = actors.filter((x) => x.team === a.team).indexOf(a); place(a, a.team, Math.max(0, j), T); a.shields = a.champ ? R.pillars.tag.champShields || 6 : R.pillars.tag.shields || 3; a.frozen = 0; a.goal = null; a.mem = null; a.tgt = null; }
  // ---- per-step hooks (called from step)
  function beforeActors() { const g = G(); if (g.phase === "break") { g.brk -= H.DT; if (g.brk <= 0) nextRound(); return false; } return true; }
  function afterStep() { const g = G(), tg = R.pillars.tag, w = R.pillars.win;
    // frozen players: a free teammate standing next to them for thawSeconds frees them
    if (tg.kind === "freeze") for (const a of actors) if (a.frozen) { const mate = actors.find((m) => m !== a && m.team === a.team && active(m) && Math.hypot(m.x - a.x, m.z - a.z) < (tg.thawRadius || 1.8));
      if (mate) { a.thaw += H.DT; if (a.thaw >= (tg.thawSeconds || 1.5)) { a.frozen = 0; a.down = 0; a.thaw = 0; a.shields = tg.shields || 1; feed(nm(mate) + "  thawed  " + nm(a), a.team); } } else a.thaw = 0; }
    // turf: every tickSeconds each zone scores for the team with the most players inside (ties keep the owner)
    if (w.kind === "turf") { g.zt += H.DT; if (g.zt >= (w.tickSeconds || 1)) { g.zt -= w.tickSeconds || 1; for (const z of g.zones) { const c = new Array(g.teams).fill(0); for (const a of actors) if (active(a) && Math.hypot(a.x - z.x, a.z - z.z) < (w.zoneRadius || 7)) c[a.team]++;
        let best = -1, bc = 0, tie = false; c.forEach((v, t) => { if (v > bc) { bc = v; best = t; tie = false; } else if (v === bc && v > 0) tie = true; }); if (best >= 0 && !tie) z.owner = best; if (z.owner >= 0) addScore(z.owner, 1); } } }
    checkWin(); }
  function aliveTeams() { const g = G(), out = []; for (let t = 0; t < g.teams; t++) if (actors.some((a) => a.team === t && active(a))) out.push(t); return out; }
  function end(win, why) { S.scene = "results"; S.over = { win, why, mode: R.id }; sfx("end"); }
  function bestTeam(vals) { let b = 0; for (let t = 1; t < vals.length; t++) if (vals[t] > vals[b]) b = t; return vals.filter((v) => v === vals[b]).length > 1 ? -1 : b; }
  function checkWin() { const g = G(), w = R.pillars.win; if (S.scene !== "play" || g.phase === "break") return; const timeUp = S.timeLeft <= 0;
    if (w.kind === "score" || w.kind === "turf") { const tgt = w.target || 15; if (timeUp || g.score.some((s) => s >= tgt)) return end(bestTeam(g.score), "score"); return; }
    if (w.kind === "champ") { const dead = g.champ.filter((i) => actors[i].gone); for (const i of g.champ) { const c = actors[i]; if (!c.gone && c.champKO) { c.gone = 1; } }
      const alive = g.champ.filter((i) => !actors[i].gone).map((i) => actors[i].team); if (alive.length < g.champ.length) return end(alive.length === 1 ? alive[0] : -1, "champ"); if (timeUp) return end(bestTeam(g.score), "time"); return; }
    if (w.kind === "last-standing") { if (w.infectedTeam !== undefined) { const surv = actors.filter((a) => a.team === w.survivorTeam).length; g.score[0] = surv; g.score[1] = actors.length - surv; S.score = [surv, actors.length - surv];
        if (surv === 0) return end(w.infectedTeam, "infected"); if (timeUp) return end(w.survivorTeam, "survived"); return; }
      const al = aliveTeams(); if (al.length <= 1) return end(al.length === 1 ? al[0] : -1, "last"); if (timeUp) return end(bestTeam(countActive()), "time"); return; }
    if (w.kind === "rounds") { const al = [0, 1].map((t) => actors.filter((a) => a.team === t && !a.gone).length); if (al[0] === 0 || al[1] === 0 || timeUp) { const r = al[0] > al[1] ? 0 : al[1] > al[0] ? 1 : -1; if (r >= 0) g.roundWins[r]++; g.roundResult = r; feed("ROUND " + g.round + ": " + (r < 0 ? "draw" : "team " + TEAM_NAMES[r] + " wins") + "  (" + al.join(" vs ") + " left)", r & 1);
        if (g.round >= (R.pillars.respawn.rounds.count || 5)) return end(bestTeam(g.roundWins), "rounds"); g.phase = "break"; g.brk = R.pillars.respawn.rounds.breakSeconds || 4; } return; }
    if (w.kind === "bracket") { const b = g.bracket; let done = true; b.pairs.forEach(([i, j], k) => { if (b.pending[k] < 0) { if (timeUp) { const hi = b.hits[i] || 0, hj = b.hits[j] || 0; b.pending[k] = hi === hj ? Math.min(i, j) : hi > hj ? i : j; actors[b.pending[k] === i ? j : i].gone = 1; } else done = false; } });
      if (!done) return; const winners = b.pending.slice(); if (b.bye >= 0) winners.push(b.bye); b.history.push({ round: b.roundNo, winners: winners.slice() });
      if (winners.length <= 1) { g.champion = winners[0]; return end(winners.length ? actors[winners[0]].team : -1, "bracket"); }
      b.alive = winners; b.roundNo++; bracketPair(); S.timeLeft = R.pillars.respawn.rounds.seconds || 45; return; } }
  function countActive() { const g = G(), c = new Array(g.teams).fill(0); for (const a of actors) if (active(a)) c[a.team]++; return c; }
  function nextRound() { const g = G(); g.round++; g.phase = "play"; const T = g.teams, cc = new Array(T).fill(0); for (const a of actors) { a.gone = 0; a.down = 0; a.frozen = 0; a.shields = R.pillars.tag.shields || 3; place(a, a.team, cc[a.team]++, T); } balls.length = 0; S.timeLeft = R.pillars.respawn.rounds.seconds || 60; feed("ROUND " + g.round, 0); }
  // count hits in bracket duels for the time-out decision
  function noteHit(victim, by) { const g = G(); if (g.bracket) { const i = actors.indexOf(by); g.bracket.hits[i] = (g.bracket.hits[i] || 0) + 1; } if (R.pillars.tag.kind === "champ" && victim.champ && victim.shields <= 1) victim.champKO = 1; }
  // ---- AI helpers used by the mode AI (simple deterministic steering)
  function aiTarget(a) { const g = G(), tg = R.pillars.tag; let best = null, bd = 1e9;
    if (tg.kind === "freeze") { const fr = matesOf(a).find((m) => m.frozen); if (fr && !enemiesNear(a, 9)) return { e: fr, thaw: true }; }
    for (const e of enemiesOf(a)) { let d = Math.hypot(e.x - a.x, e.z - a.z); if (e.champ) d *= .6; if (d < bd) { bd = d; best = e; } }
    if (g.zones && (!best || bd > 30)) { const z = g.zones.find((z) => z.owner !== a.team) || g.zones[0]; if (z) return { e: { x: z.x, z: z.z, down: 0 }, zone: true }; }
    return best ? { e: best } : null; }
  function enemiesNear(a, r) { return enemiesOf(a).some((e) => Math.hypot(e.x - a.x, e.z - a.z) < r); }
  return { addScore, setRules: (x) => { R = x; }, rules: () => R, hostile, enemiesOf, matesOf, active, onTag, noteHit, respawn, beforeActors, afterStep, setupSolo, setupNet, aiTarget, teamLabel, assignTeams,
    hashInto: (mix) => { const g = S.gm; if (!g) return; mix(g.round); mix(g.phase === "break" ? 1 : 0); mix(g.brk); for (const s of g.score) mix(s); for (const s of g.roundWins) mix(s);
      for (const a of actors) { mix(a.gone || 0); mix(a.frozen || 0); mix(a.thaw || 0); mix(a.champ || 0); }
      if (g.zones) for (const z of g.zones) mix(z.owner); if (g.bracket) { mix(g.bracket.roundNo); for (const p of g.bracket.pending) mix(p); } },
    resultsText: () => { const g = G(); if (!g) return ""; return g.score.map((s, t) => teamLabel(t) + " " + s).join("   "); } };
}
